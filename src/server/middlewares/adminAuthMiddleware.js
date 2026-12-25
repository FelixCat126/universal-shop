import jwt from 'jsonwebtoken'
import { LRUCache } from 'lru-cache'
import Administrator from '../models/Administrator.js'
import { JWT_ADMIN_SECRET } from '../config/jwtSecret.js'
import { logger } from '../utils/logger.js'
import { prepareAuditData, stripCredentials } from '../utils/auditData.js'

/**
 * 管理员状态/权限短缓存（key: adminId，TTL 5s，仿 authMiddleware 用户态缓存）：
 * authenticateAdmin 与 requirePermission 原来每请求各查一次 DB，现共用同一份缓存，
 * 命中时整条鉴权链零查询。
 * permissions 直接缓存绑定到模型实例的 hasPermission 判定函数——完整保留
 * super_admin 的 '*' 通配语义（退化为静态权限数组会丢失通配与未来资源扩展）。
 * 失效矩阵：
 *   - 管理端改角色/禁用/删号/改密 → administratorController 调 invalidateAdminAuthCache 立即失效
 *   - 绕过控制器直改库 → 最长 5s 生效（与 authMiddleware 用户态同一约定，业务可接受）
 * 测试环境旁路：测试库 beforeEach TRUNCATE 复用 id，缓存会跨用例泄漏。
 */
const adminStatusCache = new LRUCache({ max: 1000, ttl: 5_000 })
const isTestEnv = process.env.NODE_ENV === 'test'

/** 管理端变更管理员（角色/禁用/删号/改密）后调一次，使缓存中的状态立即失效 */
export function invalidateAdminAuthCache (adminId) {
  adminStatusCache.delete(adminId)
}

export function _clearAdminAuthCacheForTests () {
  adminStatusCache.clear()
}

async function loadAdminStatus (adminId) {
  if (!isTestEnv) {
    const cached = adminStatusCache.get(adminId)
    if (cached) return cached
  }
  const admin = await Administrator.findByPk(adminId, {
    attributes: ['id', 'username', 'email', 'role', 'is_active', 'token_version', 'must_reset_password']
  })
  const status = admin
    ? {
      exists: true,
      isActive: admin.is_active !== false,
      username: admin.username,
      email: admin.email,
      role: admin.role,
      tokenVersion: Number(admin.token_version) || 0,
      mustResetPassword: admin.must_reset_password === true,
      permissions: admin.hasPermission.bind(admin)
    }
    : { exists: false, isActive: false, username: null, email: null, role: null, tokenVersion: 0, mustResetPassword: false, permissions: () => false }
  if (!isTestEnv) adminStatusCache.set(adminId, status)
  return status
}

/**
 * 可选：请求中带合法管理员 Bearer 时设置 req.admin，否则 req.admin 为 null（不返回 401）
 * 用于 /api/products 等同一路由需区分前台与管理后台行为的场景。
 */
export const optionalAuthenticateAdmin = async (req, res, next) => {
  req.admin = null
  try {
    const authHeader = req.headers['authorization']
    const token = authHeader && authHeader.split(' ')[1]
    if (!token) {
      return next()
    }

    const decoded = jwt.verify(token, JWT_ADMIN_SECRET, { algorithms: ['HS256'] })
    if (decoded.type !== 'admin') {
      return next()
    }

    const status = await loadAdminStatus(decoded.adminId)
    if (!status.exists || !status.isActive) {
      return next()
    }
    if (Number(decoded.tv ?? 0) !== status.tokenVersion) {
      return next()
    }

    req.admin = {
      id: decoded.adminId,
      username: status.username,
      role: status.role,
      email: status.email
    }
  } catch (_) {
    // 无效或过期的 token：按未登录管理员处理
  }
  next()
}

/**
 * 强制改密期间允许走的路径（白名单）。
 *
 * 只有"改自己的密码"和"登出"必须放行 ——
 * 其余（看数据、改数据、导出…）一律先改密。
 */
const PASSWORD_CHANGE_ALLOWED = [
  { method: 'PUT', pattern: /^\/api\/admin\/me\/password$/ },
  { method: 'POST', pattern: /^\/api\/admin\/logout$/ },
  { method: 'GET', pattern: /^\/api\/admin\/me$/ }
]

function isPasswordChangePath (req) {
  const path = String(req.originalUrl || req.path || '').split('?')[0].replace(/\/+$/, '') || '/'
  return PASSWORD_CHANGE_ALLOWED.some(rule =>
    rule.method === req.method && rule.pattern.test(path))
}

// 验证管理员JWT token
export const authenticateAdmin = async (req, res, next) => {
  try {
    const authHeader = req.headers['authorization']
    const token = authHeader && authHeader.split(' ')[1] // Bearer TOKEN

    if (!token) {
      return res.status(401).json({
        success: false,
        message: '访问被拒绝，缺少认证令牌'
      })
    }

    const decoded = jwt.verify(token, JWT_ADMIN_SECRET, { algorithms: ['HS256'] })

    // 验证是否为管理员token
    if (decoded.type !== 'admin') {
      return res.status(401).json({
        success: false,
        message: '无效的管理员令牌'
      })
    }

    // 验证管理员是否存在且启用（5s 短缓存，见文件头注释）
    const status = await loadAdminStatus(decoded.adminId)

    if (!status.exists || !status.isActive) {
      return res.status(401).json({
        success: false,
        message: '管理员账户不存在或已被禁用'
      })
    }
    if (Number(decoded.tv ?? 0) !== status.tokenVersion) {
      return res.status(401).json({ success: false, message: '登录状态已失效，请重新登录' })
    }

    /**
     * 强制改密拦截：被标记 must_reset_password 的管理员，
     * **除改密与登出外**的所有后台接口都拒绝。
     *
     * 为什么放在鉴权中间件里（而不是只在前端拦）：
     * 前端拦截只是"不让你点到"，令牌本身仍然有效 —— 拿到 token 的人
     * 仍能直接调 API。真正的强制必须在服务端。
     */
    if (status.mustResetPassword && !isPasswordChangePath(req)) {
      return res.status(403).json({
        success: false,
        code: 'PASSWORD_CHANGE_REQUIRED',
        message: '请先修改初始密码后再使用后台'
      })
    }

    // 将管理员信息附加到请求对象
    req.admin = {
      id: decoded.adminId,
      username: status.username,
      role: status.role,
      email: status.email,
      mustResetPassword: status.mustResetPassword
    }

    next()
  } catch (error) {
    /**
     * 令牌过期/无效是**用户常态**（管理员 8 小时不登录就过期了），
     * 不是系统故障 —— 记成 error + 完整 stack 会把真正的错误淹没。
     *
     * 实证：生产日志里最近仅有的两条"错误"全是这个
     * （管理员 token 过期、扫描器打的畸形 URL），真问题反而看不见。
     */
    const isTokenProblem = error?.name === 'TokenExpiredError' || error?.name === 'JsonWebTokenError'
    if (isTokenProblem) {
      logger.warn('管理员令牌已失效（需重新登录）', { err: error?.message, url: req.originalUrl })
    } else {
      logger.error('管理员Token验证失败', { err: error?.message, stack: error?.stack, url: req.originalUrl })
    }
    return res.status(401).json({
      success: false,
      message: '无效的认证令牌'
    })
  }
}

// 验证管理员权限
export const requirePermission = (resource) => {
  return async (req, res, next) => {
    try {
      // 与 authenticateAdmin 共用 5s 短缓存，命中时零 DB 查询；
      // permissions 即模型 hasPermission（super_admin '*' 通配语义原样保留）
      const status = await loadAdminStatus(req.admin.id)

      if (!status.exists || !status.permissions(resource)) {
        return res.status(403).json({
          success: false,
          message: '权限不足'
        })
      }

      next()
    } catch (error) {
      logger.error('权限验证失败', { err: error?.message, stack: error?.stack })
      return res.status(500).json({
        success: false,
        message: '权限验证失败'
      })
    }
  }
}

/**
 * 要求 admin 或 super_admin（operator 一律拒绝 403）。
 * 与券/积分/售后资损写接口同一口径，供商品、分类、促销、组合包、图片写路由复用。
 */
export const requireAdminOnly = (req, res, next) => {
  const role = req.admin?.role
  if (role === 'super_admin' || role === 'admin') return next()
  return res.status(403).json({
    success: false,
    message: '需要管理员权限（操作员不能执行该操作）'
  })
}

// 验证超级管理员权限
export const requireSuperAdmin = async (req, res, next) => {  try {
  if (req.admin.role !== 'super_admin') {
    return res.status(403).json({
      success: false,
      message: '需要超级管理员权限'
    })
  }

  next()
} catch (error) {
  logger.error('超级管理员权限验证失败', { err: error?.message, stack: error?.stack })
  return res.status(500).json({
    success: false,
    message: '权限验证失败'
  })
}
}

/**
 * 审计快照：资源名 → 模型名。
 *
 * 只有这张表里的资源会在写操作前拍一张「改之前」的快照（落 operation_logs.old_data）。
 * 没在表里的资源（比如上传的横幅/收款码）本来就没有行快照可言，跳过。
 */
const SNAPSHOT_MODELS = {
  administrator: 'Administrator',
  bundle: 'Bundle',
  coupon_template: 'CouponTemplate',
  // 券实例（作废券）：拍下作废前的状态，才能看出"这张券本来是能用还是已用"
  coupon_instance: 'UserCoupon',
  partner: 'Partner',
  partner_order: 'PartnerOrder',
  /**
   * 商品：第 60 轮给商品写操作挂了 logOperation，但漏了这一条 ——
   * 于是 product 的 old_data 恒为 null（改价/上下架都记不到「改之前的值」）。
   */
  product: 'Product',
  product_category: 'ProductCategory',
  promotion: 'Promotion',
  order: 'Order',
  user: 'User',
  after_sale: 'AfterSale',
  export: 'ExportJob'
}

/**
 * 快照要排除的字段：凭证类一律不进审计表。
 * （new_data 记的是响应体，本来就不含密码；这里额外兜住模型行里的哈希与令牌。）
 */
const SNAPSHOT_EXCLUDE = new Set([
  'password', 'password_hash', 'token_version',
  'reset_token', 'reset_token_expires_at', 'reset_code',
  'two_factor_secret', 'secret',
  // 状态标志，不是凭证 —— 但名字里带 "password"，
  // 留在快照里会让"快照不含 password 字样"的检查误报
  'must_reset_password'
])

/**
 * 写操作前拍一张原行快照。
 *
 * 目的：操作日志原来只记「改成了什么」（old_data 恒为 null），
 * 事后无法 diff、无法回滚、也说不清「这数据怎么变成这样的」。
 * 记上原值后，审计日志才真的能当证据用。
 *
 * 拍不到就返回 null（不阻断业务）—— 审计是辅助能力，不能反过来拖垮主流程。
 */
async function snapshotRowBeforeWrite (resource, req) {
  const modelName = SNAPSHOT_MODELS[resource]
  if (!modelName) return null
  const id = req.params?.id ?? req.params?.key ?? req.body?.id
  if (id === undefined || id === null || id === '') return null
  try {
    const sequelize = (await import('../config/database.js')).default
    const model = sequelize.models[modelName]
    if (!model) return null
    const row = await model.findByPk(id, { raw: true })
    if (!row) return null
    const out = {}
    for (const [k, v] of Object.entries(row)) {
      if (SNAPSHOT_EXCLUDE.has(k)) continue
      out[k] = v instanceof Date ? v.toISOString() : v
    }
    return out
  } catch (err) {
    logger.warn('审计快照失败（不阻断业务）', { resource, id, err: err?.message })
    return null
  }
}

// 操作日志中间件
// 同时拦截 res.json 与 res.send：
//   - JSON 响应（CRUD/状态变更）通过 data.success 判断
//   - Buffer 响应（xlsx 等导出）通过 res.statusCode<400 判断
// 用 logged 标志位防止两种路径同时触发（res.json 内部也会调 res.send）
export const logOperation = (action, resource, options = {}) => {
  /**
   * 路由可以指定"这条操作日志记什么"（options.summarize）。
   *
   * 为什么需要：有些接口的响应体里带**一次性凭证**
   * （批量导入的 initialPassword、重置密码的 temporaryPassword、
   * 一次性改密链接的 url），这些既不该进审计表，也不该被逐条复制。
   * 这类路由给出自己的摘要（如 {createdCount, updatedCount, failedCount}），
   * 审计里留下的仍是"做了什么"，但不含任何可用的凭证。
   *
   * @param {unknown} detail 响应体的 data 字段
   * @param {object} req
   * @param {object} res 完整响应体
   * @returns {unknown} 要写进 new_data 的内容（null = 不记明细）
   */
  const summarize = typeof options.summarize === 'function' ? options.summarize : null

  return async (req, res, next) => {
    let logged = false

    const writeLog = async (extractedId, newData) => {
      if (logged) return
      logged = true
      try {
        const OperationLog = (await import('../models/OperationLog.js')).default
        const description = `${action}: ${resource}`
        const resourceId = extractedId ?? (req.params?.id ?? null)
        await OperationLog.logOperation({
          adminId: req.admin?.id,
          adminUsername: req.admin?.username,
          action,
          resource,
          resourceId,
          description,
          // old_data 也脱敏：SNAPSHOT_EXCLUDE 只按**列名**挡，
          // 将来新增一个敏感列就会漏出去 —— 统一再过一道键名规则更稳。
          oldData: stripCredentials(oldData),
          newData,
          ipAddress: req.ip,
          userAgent: req.get('User-Agent')
        })
      } catch (error) {
        logger.error('记录操作日志失败', { err: error?.message, stack: error?.stack })
      }
    }

    const originalJson = res.json
    res.json = function (data) {
      if (data && data.success) {
        const id = data.data?.id ?? null
        const detail = data.data ?? null
        /**
         * 落库前两道闸（口径见 utils/auditData.js）：
         *
         *   1. **截断**：只记「小体量」的响应体明细。
         *      列表/导出类响应可能包含上万条记录（含手机号、地址等 PII），
         *      整体落进 operation_logs.new_data 会造成表膨胀 + 形成 PII 副本。
         *      判定不再靠"有没有 detail.items" —— 真实列表响应的键名是
         *      users / orders / partners / jobs / created 这类，
         *      旧判定等于没生效。现在：**含数组字段**或**序列化后超过 8KB**
         *      一律只记摘要。
         *
         *   2. **脱敏**：凭证类键（password / token / secret / url / code 等）
         *      递归剔除，数组逐项处理。
         *      原来只有 old_data 做了这件事，new_data 是响应体原样 ——
         *      于是批量导入的初始密码、重置密码的临时密码、
         *      一次性改密链接（含令牌）全都明文躺在审计表里（保留期 730 天）。
         */
        const raw = summarize ? summarize(detail, req, data) : detail
        const newData = prepareAuditData(raw)
        setImmediate(() => {
          writeLog(id, newData, oldData)
        })
      }
      return originalJson.call(this, data)
    }

    const originalSend = res.send
    res.send = function (body) {
      // 仅对成功响应记录；对 Buffer/text 也覆盖（如 xlsx 导出）
      // res.json 内部也会调 res.send，由 logged 标志防止重复
      if (!logged && res.statusCode < 400) {
        setImmediate(() => { writeLog(null, null, oldData) })
      }
      return originalSend.call(this, body)
    }

    /**
     * 流式导出的日志钩子。
     * 导出改为直接 pipe 到响应（res.write + res.end），**不会调用 res.send** ——
     * 只挂 send 会让流式导出完全不写操作日志（EX-4 回归）。
     *
     * 挂在 res.end 上而不是 res.write：end 是所有响应路径的终点
     * （res.json / res.send / 流式 pipe 最终都会走它），
     * 且在 supertest 等会包装 write 的环境下也一定触发。
     */
    const originalEnd = res.end
    res.end = function (chunk, encoding, callback) {
      // 注意：这里不能设 logged = true —— writeLog 内部靠它做一次性守卫，
      // 提前置位会让 writeLog 直接 return，日志永远不写。
      if (!logged && res.statusCode < 400) {
        setImmediate(() => { writeLog(null, null, oldData) })
      }
      return originalEnd.call(this, chunk, encoding, callback)
    }

    // 写操作：先拍原行快照（改之前的值），等响应出来再连同新值一起落库
    const oldData = await snapshotRowBeforeWrite(resource, req)

    next()
  }
}

// 默认导出主要的认证中间件
export default authenticateAdmin
