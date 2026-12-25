import jwt from 'jsonwebtoken'
import User from '../models/User.js'
import { JWT_SECRET, JWT_ADMIN_SECRET, JWT_PARTNER_SECRET } from '../config/jwtSecret.js'
import { createSharedStore } from '../utils/sharedState.js'
import { logger } from '../utils/logger.js'

/**
 * 用户存活/启用状态短缓存：
 *   - key: userId
 *   - value: { exists, isActive, tokenVersion }
 *   - TTL 5s：保护 DB；配置 REDIS_URL 后跨实例共享
 */

const userStatusCache = createSharedStore('user-status')
/** delete 缓存失败时的进程内待失效标记：TTL 窗口内强制回源 DB，不让旧 token_version 缓存继续放行旧 JWT */
const pendingInvalidation = new Map()
const PENDING_INVALIDATION_TTL_MS = 30_000

export function _clearAuthCacheForTests () {
  pendingInvalidation.clear()
  return userStatusCache.clear().catch(() => {})
}

/** 当管理端禁用/启用用户、删用户、改密后调一次，使缓存中的状态立即失效 */
export async function invalidateAuthCache (userId) {
  try {
    await userStatusCache.delete(userId)
    pendingInvalidation.delete(String(userId))
  } catch {
    // 缓存故障不能抛出（DB 已提交），登记进程内待失效标记让后续请求强制读 DB。
    pendingInvalidation.set(String(userId), Date.now() + PENDING_INVALIDATION_TTL_MS)
    logger.warn('用户状态缓存删除失败，已标记回源数据库')
  }
}

async function loadUserStatus (userId) {
  const key = String(userId)
  const forcedAt = pendingInvalidation.get(key)
  if (forcedAt && forcedAt > Date.now()) {
    // 跳过缓存直读 DB，并顺带尝试清理残留旧缓存
    await userStatusCache.delete(userId).catch(() => {})
  } else {
    pendingInvalidation.delete(key)
    let cached = null
    try {
      cached = await userStatusCache.get(userId)
    } catch {
      // Redis/共享缓存抖动时回源数据库，绝不能把缓存错误抛给外层 catch 变成 401
    }
    if (cached) return cached
  }
  const user = await User.findByPk(userId, { attributes: ['id', 'is_active', 'token_version'] })
  const status = user
    ? { exists: true, isActive: user.is_active !== false, tokenVersion: Number(user.token_version) || 0 }
    : { exists: false, isActive: false, tokenVersion: 0 }
  try {
    await userStatusCache.set(userId, status, 5_000)
    if (!pendingInvalidation.has(key)) pendingInvalidation.delete(key)
  } catch { /* 写缓存失败不影响本次鉴权结果 */ }
  return status
}

// 验证JWT token
export const authenticateToken = async (req, res, next) => {
  try {
    const authHeader = req.headers['authorization']
    const token = authHeader && authHeader.split(' ')[1] // Bearer TOKEN

    if (!token) {
      return res.status(401).json({
        success: false,
        message: '访问被拒绝，缺少认证令牌'
      })
    }

    const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] })
    // 三套身份分桶校验：拒绝 admin/partner token 进入用户接口
    if (decoded.type && decoded.type !== 'user') {
      return res.status(401).json({
        success: false,
        message: '无效的认证令牌'
      })
    }
    const status = await loadUserStatus(decoded.userId)
    if (!status.exists) {
      return res.status(401).json({ success: false, message: '无效的认证令牌' })
    }
    if (!status.isActive) {
      return res.status(403).json({ success: false, message: '账户已被禁用，请联系管理员' })
    }
    if (Number(decoded.tv ?? 0) !== status.tokenVersion) {
      return res.status(401).json({ success: false, message: '登录状态已失效，请重新登录' })
    }

    req.user = decoded
    next()
  } catch (error) {
    logger.error('Token验证失败', { err: error?.message, stack: error?.stack })
    return res.status(401).json({
      success: false,
      message: '无效的认证令牌'
    })
  }
}

/**
 * 可选认证：若头部带 token 但无效/过期/账号停用，应返回 401 而非静默放行。
 */
export const optionalAuth = async (req, res, next) => {
  const authHeader = req.headers['authorization']
  const token = authHeader && authHeader.split(' ')[1]
  if (!token) return next()

  try {
    /**
     * 不用 jwt.decode 的未验签载荷做身份分流 —— 那是攻击者可控的数据。
     * 改为依次用三把密钥验签：
     *   - 用户密钥验签成功 → 走用户态校验
     *   - 管理端/合作方密钥验签成功 → 这两类在可选认证中按匿名处理
     *   - 全部失败 → 401
     */
    let decoded = null
    let isStaffToken = false
    try {
      decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] })
    } catch {
      for (const secret of [JWT_ADMIN_SECRET, JWT_PARTNER_SECRET]) {
        try {
          decoded = jwt.verify(token, secret, { algorithms: ['HS256'] })
          isStaffToken = true
          break
        } catch { /* 换下一把密钥试 */ }
      }
    }
    if (!decoded) {
      return res.status(401).json({ success: false, message: '认证令牌无效或已过期' })
    }
    if (isStaffToken || decoded?.type === 'admin' || decoded?.type === 'partner') {
      // 不是普通用户态：当作未登录处理
      return next()
    }
    const status = await loadUserStatus(decoded.userId)
    if (!status.exists) return res.status(401).json({ success: false, message: '无效的认证令牌' })
    if (!status.isActive) return res.status(403).json({ success: false, message: '账户已被禁用' })
    if (Number(decoded.tv ?? 0) !== status.tokenVersion) {
      return res.status(401).json({ success: false, message: '登录状态已失效，请重新登录' })
    }
    req.user = decoded
    return next()
  } catch (error) {
    return res.status(401).json({ success: false, message: '认证令牌无效或已过期' })
  }
}
