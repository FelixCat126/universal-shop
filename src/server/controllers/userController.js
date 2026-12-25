import User from '../models/User.js'
import { anonymizeUserAccount } from '../services/userAccountService.js'
import { withDeadlockRetry } from '../utils/dbRetry.js'
import sequelize from '../config/database.js'
import jwt from 'jsonwebtoken'
import { Op } from 'sequelize'
import crypto from 'crypto'
import Order from '../models/Order.js'
import { JWT_SECRET } from '../config/jwtSecret.js'
import * as pointsService from '../services/pointsService.js'
import { assertPasswordPolicy } from '../utils/passwordPolicy.js'
import { revenueWhere } from '../constants/revenueStatus.js'
import AuditLog from '../models/AuditLog.js'
import { recordLoginFailure, clearLoginFailures } from '../middlewares/loginGuard.js'
import { grantRegisterGiftCoupons } from '../services/couponService.js'
import { logger } from '../utils/logger.js'
import { parseId } from '../utils/params.js'
import { invalidateAuthCache } from '../middlewares/authMiddleware.js'
import { generateTemporaryPassword } from '../utils/temporaryPassword.js'
import { invalidateResetFlagCache } from '../middlewares/passwordChangeGuard.js'
import { resolvePagination } from '../utils/pagination.js'
import { likeContains } from '../utils/likeSearch.js'
import { getBusinessTimezone, startOfBusinessDay, businessDayStartDaysAgo } from '../utils/businessTimezone.js'

/**
 * 带**机器可读 code** 的业务错误（第 84 轮）。
 *
 * 为什么：以前只有中文 message，调用方只能靠**正则匹配中文**来分流
 * （`orderController.js` 就是这么做的），而前端在非中文界面会把那句中文
 * 降级掉（`serverMessageLocale` 会删掉 message、原文挪进 messageRaw）——
 * 一旦服务端也按文案分流，判断就会失明。code 让分流不再依赖文案。
 */
const businessError = (message, code) => {
  const err = new Error(message)
  err.code = code
  return err
}

/**
 * 用户名掩码（ab***yz）。
 *
 * 为什么：推荐码校验是**公开**接口，拿到码的人不该顺便看到推荐人的
 * 完整用户名（昵称/手机号拼接的用户名常含个人信息）。
 * 保留首尾各两个字符，是为了让本人还能认出"这是我推荐的"。
 */
function maskUsername (name) {
  const s = String(name == null ? '' : name)
  if (!s) return ''
  if (s.length <= 2) return s[0] + '***'
  if (s.length <= 4) return s[0] + '***' + s[s.length - 1]
  return s.slice(0, 2) + '***' + s.slice(-2)
}

class UserController {
  // 用户注册
  static async register(req, res) {
    try {
      // terms_accepted / age_confirmed（第 54 轮）：条款与年龄的**自我声明**。
      // 系统无法核实身份/年龄，所以这里只做"用户确认过"的留痕。
      // Joi 层已强制这两个字段为 true（防 curl 绕过），这里只是把它们带进建号。
      const { nickname, country_code = '+66', phone, email, password, referral_code, terms_accepted, age_confirmed } = req.body

      // 验证必填字段
      if (!nickname || !phone || !password) {
        return res.status(400).json({
          success: false,
          message: '昵称、手机号和密码为必填项'
        })
      }

      // 验证国家区号
      const supportedCountries = ['+86', '+66', '+60']
      if (!supportedCountries.includes(country_code)) {
        return res.status(400).json({
          success: false,
          message: '不支持的国家区号'
        })
      }

      // 验证手机号格式（静态方法作路由回调时 this 非类实例，须显式用类名）
      const phoneValidation = UserController._validatePhoneNumber(phone, country_code)
      if (!phoneValidation.isValid) {
        return res.status(400).json({
          success: false,
          message: phoneValidation.message
        })
      }

      // 检查国家区号+手机号组合是否已存在（新的唯一性检查）
      const existingPhone = await User.findOne({ 
        where: { 
          country_code: country_code,
          phone: phone 
        } 
      })
      if (existingPhone) {
        if (!existingPhone.is_active) {
          return res.status(403).json({
            success: false,
            message: '该手机号关联的账户已被禁用，请联系管理员'
          })
        }
        return res.status(400).json({
          success: false,
          // 结构化 code：前端按 code 分流，不靠中文文案（第 85 轮补）
          code: 'PHONE_ALREADY_REGISTERED',
          message: '该手机号已被注册'
        })
      }

      // 如果提供了邮箱，检查邮箱是否已存在
      if (email) {
        const existingEmail = await User.findOne({ 
          where: { 
            [Op.or]: [
              { email: email },
              { username: email }
            ]
          }
        })
        if (existingEmail) {
          return res.status(400).json({
            success: false,
            // 结构化 code：前端按 code 分流，不靠中文文案（第 85 轮补）
            code: 'EMAIL_ALREADY_REGISTERED',
            message: '该邮箱已被注册'
          })
        }
      }

      const pol = assertPasswordPolicy(password)
      if (!pol.ok) {
        return res.status(400).json({
          success: false,
          message: pol.message
        })
      }

      // 使用统一的核心创建逻辑
      const user = await UserController._createUserCore({
        nickname,
        country_code,
        phone,
        password,
        email,
        referral_code,
        terms_accepted,
        age_confirmed
      }, false) // false表示是正常注册

      // 注册赠券：仅在注册真正成功后发放（失败只记日志，不影响注册主流程）
      if (user?.__created) {
        try {
          await grantRegisterGiftCoupons(user.id)
        } catch (giftError) {
          logger.error('注册赠券发放失败（不影响注册）', {
            userId: user.id,
            err: giftError?.message,
            stack: giftError?.stack
          })
        }
      }

      // 生成JWT token
      const token = jwt.sign(
        { userId: user.id, username: user.username, type: 'user', tv: Number(user.token_version) || 0 },
        JWT_SECRET,
        { expiresIn: '7d', algorithm: 'HS256' }
      )

      AuditLog.logUser({
        user,
        event: 'user.register.success',
        detail: { has_referral: Boolean(referral_code) },
        req
      }).catch(() => {})

      res.status(201).json({
        success: true,
        message: '注册成功',
        data: {
          user: user.toSafeJSON(),
          token
        }
      })
    } catch (error) {
      /**
       * 并发注册同一手机号：预检（findOne）与插入之间有竞态窗口，
       * 两个请求都通过预检 → 后到的那个撞 (country_code, phone) 唯一约束（23505）。
       *
       * 原来这条路径**不做兜底**（只有游客自动注册路径有），
       * 结果是：并发自助注册时，失败的那一方收到 **500「注册失败」** ——
       * 明明是"手机号已被注册"这种业务结果，却报内部错误（还会往错误日志里堆栈）。
       *
       * 现在统一按业务语义处理：撞唯一约束 → 400 + 稳定的中文提示。
       */
      const isUniqueViolation =
        error?.name === 'SequelizeUniqueConstraintError' ||
        error?.parent?.code === '23505' ||
        error?.original?.code === '23505'
      if (isUniqueViolation) {
        // 并发撞唯一约束：按具体字段给出与预检一致的稳定 code，前端多语言可精准映射
        const fieldInfo = (Object.keys(error?.fields || {}).join(' ') + ' ' + String(error?.parent?.constraint || '') + ' ' + String(error?.parent?.detail || '')).toLowerCase()
        const isEmailConflict = fieldInfo.includes('email')
        return res.status(400).json({
          success: false,
          code: isEmailConflict ? 'EMAIL_ALREADY_REGISTERED' : 'PHONE_ALREADY_REGISTERED',
          message: isEmailConflict ? '该邮箱已被注册' : '该手机号已被注册'
        })
      }
      logger.error('用户注册失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({
        success: false,
        message: '注册失败',
        code: 'INTERNAL_SERVER_ERROR'
      })
    }
  }

  // 更新当前用户资料（昵称、邮箱）
  static async updateProfile(req, res) {
    try {
      const userId = req.user?.userId
      if (!userId) {
        return res.status(401).json({ success: false, message: '未登录' })
      }

      const { nickname, email, avatar_url } = req.body
      let nextAvatarUrl
      const avatarKeyPresent = Object.prototype.hasOwnProperty.call(req.body, 'avatar_url')

      /**
       * 昵称（第 45 轮）：**不传 = 保持原值**，传了才校验。
       *
       * 之前这里是"必填"（`!nickname` 直接 400），而路由层的 Joi 校验
       * 又把它标成了 optional —— **两份契约自相矛盾**：
       * 只改头像 / 只移除头像的请求（不带昵称）会被 400 拒掉。
       *
       * DB 列是 NOT NULL，所以"不传"只能理解为"不改"，不能理解成"清空"。
       */
      const nicknameProvided = nickname !== undefined && nickname !== null
      if (nicknameProvided) {
        const trimmedNickname = String(nickname).trim()
        if (!trimmedNickname || trimmedNickname.length > 50) {
          return res.status(400).json({ success: false, message: '昵称不能为空且不超过50个字符' })
        }
      }

      if (avatarKeyPresent) {
        if (avatar_url == null || avatar_url === '') {
          nextAvatarUrl = null
        } else {
          const s = String(avatar_url).trim()
          if (s.length > 512) {
            return res.status(400).json({ success: false, message: '头像地址无效' })
          }
          if (!s.startsWith('/uploads/avatars/')) {
            return res.status(400).json({ success: false, message: '头像地址无效' })
          }
          /**
           * 白名单校验：前缀之后只允许「纯文件名 + 图片扩展名」。
           * 早期只检查字面 '..' 与 '\\'，百分号编码（%2e%2e）能绕过字面检查 ——
           * 虽然最终由静态服务的路径处理兜底，但校验本身不该依赖下游实现细节。
           */
          if (!/^\/uploads\/avatars\/[A-Za-z0-9_-]+\.(jpg|jpeg|png|gif|webp)$/i.test(s)) {
            return res.status(400).json({ success: false, message: '头像地址无效' })
          }
          nextAvatarUrl = s
        }
      }

      // 邮箱可选；如果传入则校验唯一
      if (email) {
        const exists = await User.findOne({
          where: {
            [Op.or]: [
              { email },
              { username: email }
            ],
            id: { [Op.ne]: userId }
          }
        })
        if (exists) {
          return res.status(400).json({ success: false, message: '该邮箱已被占用' })
        }
      }

      const user = await User.findByPk(userId)
      if (!user) {
        return res.status(404).json({ success: false, message: '用户不存在' })
      }

      if (nicknameProvided) {
        user.nickname = String(nickname).trim()
      }
      /**
       * 邮箱：与昵称同一口径 —— **不传 = 保持原值**，传了才改。
       *
       * 之前是 `user.email = email || null`（无条件覆盖）：
       * 只改头像的请求（不带 email）会把邮箱**清空** → 邮箱即用户名的老账号直接登不上。
       * 而昵称改成"不传=保持"之后，这种部分更新就更容易发生了 —— 两处必须同一口径。
       *
       * 传空串仍然表示"清空邮箱"（客户端把空输入框传成 ''）。
       */
      if (email !== undefined) {
        user.email = email || null
        // 同步email与username（兼容旧逻辑用户名即邮箱）
        user.username = email || null
      }
      if (avatarKeyPresent) {
        user.avatar_url = nextAvatarUrl
      }
      await user.save()

      return res.json({ success: true, message: '资料更新成功', data: user.toSafeJSON() })
    } catch (error) {
      logger.error('更新用户资料失败', { err: error?.message, stack: error?.stack })
      return res.status(500).json({ success: false, message: '更新失败', code: 'INTERNAL_SERVER_ERROR' })
    }
  }

  /** 已登录用户修改登录密码（需校验旧密码） */
  static async changePassword(req, res) {
    try {
      const userId = req.user?.userId
      if (!userId) {
        return res.status(401).json({ success: false, message: '未登录' })
      }

      const { old_password: oldPassword, new_password: newPassword } = req.body

      if (oldPassword == null || newPassword == null ||
          String(oldPassword).length === 0 || String(newPassword).length === 0) {
        return res.status(400).json({
          success: false,
          message: '请输入当前密码和新密码'
        })
      }

      const next = String(newPassword)
      const pol = assertPasswordPolicy(next)
      if (!pol.ok) {
        return res.status(400).json({
          success: false,
          message: pol.message
        })
      }

      const user = await User.findByPk(userId)
      if (!user) {
        return res.status(404).json({ success: false, message: '用户不存在' })
      }

      const ok = await user.validatePassword(String(oldPassword))
      if (!ok) {
        return res.status(400).json({
          success: false,
          message: '当前密码不正确'
        })
      }

      const sequelizeInstance = User.sequelize
      await sequelizeInstance.transaction(async (t) => {
        user.password = next
        user.must_reset_password = false
        await user.save({ transaction: t })
        await User.update(
          { token_version: sequelize.literal('token_version + 1') },
          { where: { id: user.id }, transaction: t }
        )
      })
      // 缓存与链接吊销全部不抛错，放在密码 + token_version 已原子提交之后
      const { revokePasswordResetLinks } = await import('../services/passwordResetService.js')
      await invalidateResetFlagCache(userId)
      await revokePasswordResetLinks(userId)
      const { invalidateAuthCache } = await import('../middlewares/authMiddleware.js')
      await invalidateAuthCache(user.id)

      return res.json({
        success: true,
        // 第 48 轮：说清楚"接下来要做什么"——
        // token_version 已自增（当前会话已失效），不提示的话用户会被静默踢回登录页。
        message: '密码已更新，请重新登录'
      })
    } catch (error) {
      logger.error('修改密码失败', { err: error?.message, stack: error?.stack })
      return res.status(500).json({
        success: false,
        message: '修改密码失败',
        code: 'INTERNAL_SERVER_ERROR'
      })
    }
  }

  // 用户登录
  static async login(req, res) {
    try {
      const { email, country_code, phone, password } = req.body

      // 支持两种登录方式：
      // 1. 新方式：country_code + phone + password
      // 2. 兼容旧方式：email + password
      
      let user
      
      if (country_code && phone) {
        // 新的手机号登录方式
        if (!password) {
          return res.status(400).json({
            success: false,
            message: '密码不能为空'
          })
        }

        // 验证国家区号
        const supportedCountries = ['+86', '+66', '+60']
        if (!supportedCountries.includes(country_code)) {
          return res.status(400).json({
            success: false,
            message: '不支持的国家区号'
          })
        }

        // 根据国家区号+手机号查找用户
        user = await User.findByCountryAndPhone(country_code, phone)
      } else if (email) {
        // 兼容旧的邮箱登录方式
        const identifier = email.trim()

        if (!identifier || !password) {
          return res.status(400).json({
            success: false,
            message: '账号和密码为必填项'
          })
        }

        // 查找用户（支持邮箱/用户名）
        user = await User.findOne({
          where: {
            [Op.or]: [
              { email: identifier },
              { username: identifier }
            ]
          }
        })
      } else {
        return res.status(400).json({
          success: false,
          message: '请提供手机号或邮箱进行登录'
        })
      }

      if (!user) {
        await recordLoginFailure(req, phone || email)
        AuditLog.logUser({
          event: 'user.login.fail',
          success: false,
          detail: { reason: 'user_not_found', identifier: email || phone || null },
          req
        }).catch(() => {})
        return res.status(401).json({
          success: false,
          message: '用户名或密码错误'
        })
      }

      // 检查用户是否被禁用
      if (!user.is_active) {
        AuditLog.logUser({
          user,
          event: 'user.login.fail',
          success: false,
          detail: { reason: 'inactive' },
          req
        }).catch(() => {})
        return res.status(403).json({
          success: false,
          message: '账户已被禁用，请联系管理员'
        })
      }

      // 验证密码
      const isValidPassword = await user.validatePassword(password)
      if (!isValidPassword) {
        await recordLoginFailure(req, phone || email)
        AuditLog.logUser({
          user,
          event: 'user.login.fail',
          success: false,
          detail: { reason: 'bad_password' },
          req
        }).catch(() => {})
        return res.status(401).json({
          success: false,
          message: '用户名或密码错误'
        })
      }

      // 更新最后登录时间
      user.last_login_at = new Date()
      await user.save()
      await clearLoginFailures(req, phone || email)
      AuditLog.logUser({ user, event: 'user.login.success', req }).catch(() => {})

      // 生成JWT token
      const token = jwt.sign(
        { userId: user.id, username: user.username, type: 'user', tv: Number(user.token_version) || 0 },
        JWT_SECRET,
        { expiresIn: '7d', algorithm: 'HS256' }
      )

      res.json({
        success: true,
        message: '登录成功',
        data: {
          user: user.toSafeJSON(),
          token
        }
      })
    } catch (error) {
      logger.error('用户登录失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({
        success: false,
        message: '登录失败',
        code: 'INTERNAL_SERVER_ERROR'
      })
    }
  }

  // 获取用户列表（管理端）
  /**
   * 管理端辅助重置客户密码。
   *
   * 为什么需要：客户忘记密码时的自助重置依赖**短信通道**
   * （SMS_WEBHOOK_URL），而线上没配短信 → forgot-password 直接返回 503。
   * 结果就是：客户忘了密码，**永远回不来**，运营还帮不上（原来只有
   * 管理员账号能重置密码，客户账号没有这条路径）。
   *
   * 这里补上运营侧的兜底：生成一个随机临时密码 + 标记"必须改密"，
   * 临时密码**只在这里显示一次**，运营线下告知客户，客户登录后被强制改密。
   * 同时递增 token_version → 客户原有的会话全部失效（防止密码泄露后旧会话还在用）。
   */
  static async resetUserPassword (req, res) {
    try {
      const id = parseId(req.params.id)
      if (!id) {
        return res.status(400).json({ success: false, message: '无效的用户 ID' })
      }

      const user = await User.findByPk(id)
      if (!user) {
        return res.status(404).json({ success: false, message: '用户不存在' })
      }
      if (user.is_active === false) {
        return res.status(400).json({ success: false, message: '该账号已被禁用，无法重置密码' })
      }

      const temporaryPassword = generateTemporaryPassword()
      /**
       * 静态 User.update() **不触发**模型的 beforeUpdate 钩子 ——
       * 密码必须自己哈希后再写，否则存进去的是明文，登录时比对不上。
       */
      const bcrypt = (await import('bcrypt')).default
      const hashedPassword = await bcrypt.hash(temporaryPassword, 10)

      await User.update(
        {
          password: hashedPassword,
          // 首次登录必须改密 —— 临时密码是运营告知的，不该长期有效
          must_reset_password: true,
          // 旧会话全部失效（密码重置的标准做法）
          token_version: sequelize.literal('token_version + 1')
        },
        { where: { id } }
      )

      // 认证状态缓存要失效（否则旧 token 还能用一小会儿）
      await invalidateAuthCache(id)
      const { revokePasswordResetLinks } = await import('../services/passwordResetService.js')
      await revokePasswordResetLinks(id)

      // 审计写失败不影响主流程（logAdmin 返回 promise，同步抛错与异步拒绝都要兜住）
      try {
        await AuditLog.logAdmin({
          admin: req.admin,
          event: 'user.password.reset',
          resource: 'user',
          resourceId: id,
          req
        })
      } catch (_) { /* ignore audit failure */ }

      logger.info('管理端重置用户密码', { userId: id, admin: req.admin?.username })

      return res.json({
        success: true,
        message: '临时密码已生成，请线下告知用户（用户首次登录后需自行修改）',
        data: {
          temporaryPassword,
          mustChangePassword: true
        }
      })
    } catch (error) {
      logger.error('管理端重置用户密码失败', { err: error?.message, stack: error?.stack })
      return res.status(500).json({ success: false, message: '重置密码失败' })
    }
  }

  static async getAllUsers(req, res) {
    try {
      const {
        email = '',
        phone = '',
        referral_code = '',
        name = '',
        id: userIdParam = ''
      } = req.query

      // 分页参数统一 clamp（下限 1、上限 100、非法回退默认）
      const { page, pageSize, limit, offset } = resolvePagination(req.query, { defaultPageSize: 10 })

      // 构建查询条件
      const whereConditions = []
      if (userIdParam !== undefined && userIdParam !== null && String(userIdParam).trim() !== '') {
        const uid = parseInt(String(userIdParam), 10)
        if (Number.isFinite(uid) && uid > 0) {
          whereConditions.push({ id: uid })
        }
      }
      const nameTrim = typeof name === 'string' ? name.trim() : ''
      if (nameTrim) {
        const q = likeContains(nameTrim)
        whereConditions.push({
          [Op.or]: [
            { nickname: { [Op.like]: q } },
            { username: { [Op.like]: q } },
            { phone: { [Op.like]: q } }
          ]
        })
      }
      if (email) {
        whereConditions.push({
          [Op.or]: [
            { email: { [Op.like]: likeContains(email) } },
            { username: { [Op.like]: likeContains(email) } }
          ]
        })
      }
      if (phone) {
        whereConditions.push({ phone: { [Op.like]: likeContains(phone) } })
      }
      if (referral_code) {
        whereConditions.push({
          [Op.or]: [
            { referral_code: { [Op.like]: likeContains(referral_code) } },
            { referred_by_code: { [Op.like]: likeContains(referral_code) } }
          ]
        })
      }

      const finalWhereCondition = whereConditions.length > 0 ? { [Op.and]: whereConditions } : {}

      /**
       * 列表与统计互不依赖（统计只看 created_at，不看本页行）→ 并发发出。
       * 之前是"先等列表，再发 3 条统计"，两次往返；现在一次。
       */
      // "今日新增 / 近 7 天 / 近 30 天"按**业务时区**切（business_timezone 配置），
      // 不再依赖服务器本地时区 —— 服务器换时区，这些数字不该跟着变。
      const tz = await getBusinessTimezone()
      const startOfToday = startOfBusinessDay(tz)
      const startOfWeek = businessDayStartDaysAgo(tz, new Date(), 6)
      const startOfMonth = businessDayStartDaysAgo(tz, new Date(), 29)
      const statsPromise = Promise.all([
        User.count({ where: { created_at: { [Op.gte]: startOfToday } } }),
        User.count({ where: { created_at: { [Op.gte]: startOfWeek } } }),
        User.count({ where: { created_at: { [Op.gte]: startOfMonth } } })
      ])

      const { count, rows } = await User.findAndCountAll({
        where: finalWhereCondition,
        limit,
        offset,
        order: [['created_at', 'DESC']],
        attributes: { exclude: ['password'] } // 排除密码字段
      })

      const totalPages = Math.ceil(count / pageSize)

      // 服务端统计：今日/近7日/近30日新增用户数（按 created_at，不受分页与筛选影响）
      const [today, week, month] = await statsPromise

      res.json({
        success: true,
        data: {
          users: rows,
          pagination: {
            currentPage: page,
            pageSize,
            totalPages,
            total: count
          },
          stats: {
            today: Number(today) || 0,
            week: Number(week) || 0,
            month: Number(month) || 0
          }
        }
      })
    } catch (error) {
      logger.error('获取用户列表失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({
        success: false,
        message: '获取用户列表失败',
        code: 'INTERNAL_SERVER_ERROR'
      })
    }
  }

  // 验证推荐码
  static async verifyReferralCode(req, res) {
    try {
      const { code } = req.params

      const user = await User.findByReferralCode(code)
      
      if (user) {
        res.json({
          success: true,
          message: '推荐码有效',
          data: {
            referrer: {
              // 用户名做掩码：这是**公开**端点，拿到推荐码的人
              // 不该顺便看到推荐人的完整用户名（PII）。
              username: maskUsername(user.username),
              referral_code: user.referral_code
            }
          }
        })
      } else {
        res.status(404).json({
          success: false,
          message: '推荐码不存在'
        })
      }
    } catch (error) {
      logger.error('验证推荐码失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({
        success: false,
        message: '验证推荐码失败',
        code: 'INTERNAL_SERVER_ERROR'
      })
    }
  }

  // 验证Token
  static async verifyToken(req, res) {
    try {
      const userId = req.user.userId
      const user = await User.findByPk(userId, {
        attributes: ['id', 'username', 'email', 'phone', 'nickname', 'avatar_url', 'referral_code', 'created_at']
      })

      if (!user) {
        return res.status(404).json({
          success: false,
          message: '用户不存在'
        })
      }

      res.json({
        success: true,
        message: 'Token验证成功',
        data: {
          user: user,
          valid: true
        }
      })
    } catch (error) {
      logger.error('Token验证失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({
        success: false,
        message: 'Token验证失败',
        code: 'INTERNAL_SERVER_ERROR'
      })
    }
  }

  // 获取当前用户信息
  static async getCurrentUser(req, res) {
    try {
      const userId = req.user.userId
      const user = await User.findByPk(userId, {
        attributes: { exclude: ['password'] }
      })

      if (!user) {
        return res.status(404).json({
          success: false,
          message: '用户不存在'
        })
      }

      res.json({
        success: true,
        data: user
      })
    } catch (error) {
      logger.error('获取用户信息失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({
        success: false,
        message: '获取用户信息失败',
        code: 'INTERNAL_SERVER_ERROR'
      })
    }
  }

  // 注销当前账号：匿名化资料并禁用，保留订单用于审计，旧 token 立即失效
  static async deleteAccount (req, res) {
    const userId = req.user?.userId
    if (!userId) {
      return res.status(401).json({ success: false, message: '未登录' })
    }
    const { password } = req.body || {}
    if (!password) {
      return res.status(400).json({ success: false, message: '请输入当前密码以确认注销' })
    }

    /**
     * 注销会锁**用户行**（FOR UPDATE）→ 必须放在 withDeadlockRetry 里：
     * 与其它同样锁用户行的路径（地址写、后台注销）交叉时可能死锁，
     * 没有重试就是一次 500（第 46 轮补）。
     *
     * 事务在 fn 内创建（重试时重建）；失败以 { ok:false, status, message } 返回，
     * **不能**在事务里直接 res.status(...) —— 那会被 retry 当成正常返回。
     */
    try {
      const result = await withDeadlockRetry(async () => {
        const transaction = await sequelize.transaction()
        try {
          const user = await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE })
          if (!user) {
            await transaction.rollback()
            return { ok: false, status: 404, message: '用户不存在' }
          }
          const ok = await user.validatePassword(String(password))
          if (!ok) {
            await transaction.rollback()
            return { ok: false, status: 400, message: '当前密码不正确' }
          }

          // 匿名化 + 停用（与运营在后台注销用户**共用同一份实现**）
          await anonymizeUserAccount(userId, transaction)
          await transaction.commit()
          return { ok: true, user }
        } catch (e) {
          await transaction.rollback().catch(() => {})
          throw e
        }
      })

      if (!result.ok) {
        return res.status(result.status).json({ success: false, message: result.message })
      }

      const { invalidateAuthCache } = await import('../middlewares/authMiddleware.js')
      await invalidateAuthCache(userId)
      AuditLog.logUser({ user: result.user, event: 'user.delete_account.success', req }).catch(() => {})
      return res.json({ success: true, message: '账号已注销，个人资料已匿名化' })
    } catch (error) {
      logger.error('注销账号失败', { err: error?.message, stack: error?.stack })
      return res.status(500).json({ success: false, message: '注销账号失败', code: 'INTERNAL_SERVER_ERROR' })
    }
  }

  /**
   * 管理端注销用户（第 46 轮）
   *
   * 之前**只有客户能自助注销**（要输密码），运营遇到"这个客户要求删号"时
   * 只能手工改库 —— 而后台**没有这个按钮**。
   *
   * 语义与自助注销**完全一致**（共用 anonymizeUserAccount）：
   * 匿名化 + 停用 + 会话立即失效；订单/积分等历史数据保留但对不上真人。
   */
  static async deleteUserByAdmin (req, res) {
    const id = parseId(req.params.id)
    if (!id) {
      return res.status(400).json({ success: false, message: '无效的用户 ID' })
    }
    try {
      // 锁用户行 → 必须有死锁重试（与地址写/自助注销交叉时可能成环）
      const result = await withDeadlockRetry(async () => {
        const transaction = await sequelize.transaction()
        try {
          const user = await anonymizeUserAccount(id, transaction)
          await transaction.commit()
          return { ok: true, user }
        } catch (e) {
          await transaction.rollback().catch(() => {})
          throw e
        }
      })
      const user = result.user

      // 让该用户的所有会话立即失效
      const { invalidateAuthCache } = await import('../middlewares/authMiddleware.js')
      await invalidateAuthCache(id)

      AuditLog.logAdmin({
        admin: req.admin,
        event: 'user.delete_account.admin',
        resource: 'user',
        resourceId: id,
        req
      }).catch(() => {})

      return res.json({
        success: true,
        message: '账号已注销，个人资料已匿名化',
        data: { id: user.id, nickname: user.nickname }
      })
    } catch (error) {
      if (error?.status === 404) {
        return res.status(404).json({ success: false, message: '用户不存在' })
      }
      logger.error('管理端注销用户失败', { err: error?.message, stack: error?.stack })
      return res.status(500).json({ success: false, message: '注销用户失败', code: 'INTERNAL_SERVER_ERROR' })
    }
  }

  // 用户登出：递增 token_version，旧 JWT 立即失效（含其他设备会话）
  static async logout(req, res) {
    try {
      const userId = req.user?.userId
      if (userId) {
        const user = await User.findByPk(userId)
        if (user) {
          // 原子自增，避免并发下丢更新
          await User.update(
            { token_version: sequelize.literal('token_version + 1') },
            { where: { id: userId } }
          )
          const { invalidateAuthCache } = await import('../middlewares/authMiddleware.js')
          await invalidateAuthCache(user.id)
        }
      }
      res.json({
        success: true,
        message: '登出成功'
      })
    } catch (error) {
      logger.error('用户登出失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({
        success: false,
        message: '登出失败',
        code: 'INTERNAL_SERVER_ERROR'
      })
    }
  }

  /**
   * 统一的用户创建服务方法（用于订单自动注册）
   * 安全要点：默认密码不再用"手机号后 8 位"（可被字典/撞库猜测），
   *   改为 32 字节强随机；must_reset_password=true，强制下次登录改密。
   * 复用语义：手机号已存在且为游客自动创建账号（must_reset_password=true）时
   *   直接复用该账号（首单失败重试/并发同手机号均安全）；正常注册账号仍拒绝。
   */
  /**
   * 游客下单时自动建号（第 54 轮：把条款/年龄确认也带上）。
   *
   * ⚠️ 游客是**下单那一刻**才建号的，注册页根本不会被触发 ——
   * 所以条款/年龄确认必须在结算页勾选，并由这里透传留痕。
   */
  static async createUserForOrder(fullPhoneWithCode, contactName, referralCode = null, consent = {}) {
    try {
      let countryCode = '+66'
      let phoneNumber = fullPhoneWithCode
      const supportedCodes = ['+86', '+66', '+60']
      for (const code of supportedCodes) {
        if (fullPhoneWithCode.startsWith(code)) {
          countryCode = code
          phoneNumber = fullPhoneWithCode.substring(code.length)
          break
        }
      }

      // 32 字节随机 + 一个大写/小写/数字/符号锚点，确保通过任何强度策略
      const defaultPassword = `Aa1!${crypto.randomBytes(24).toString('base64url')}`

      return await UserController._createUserCore({
        nickname: contactName || `用户${phoneNumber.slice(-4)}`,
        country_code: countryCode,
        phone: phoneNumber,
        password: defaultPassword,
        email: null,
        referral_code: referralCode,
        must_reset_password: true,
        terms_accepted: consent.terms_accepted === true,
        age_confirmed: consent.age_confirmed === true
      }, true)
    } catch (error) {
      logger.error('createUserForOrder 执行失败', { err: error?.message, stack: error?.stack })
      throw error
    }
  }
  
  // 统一的用户创建核心逻辑
  static async _createUserCore(userData, isAutoRegister = false) {
    const { nickname, country_code, phone, password, email, referral_code, must_reset_password, terms_accepted, age_confirmed } = userData
    
    // 验证手机号格式 - 使用统一的验证逻辑
    const phoneValidation = UserController._validatePhoneNumber(phone, country_code)
    if (!phoneValidation.isValid) {
      throw businessError(phoneValidation.message, 'PHONE_INVALID')
    }

    // 自助注册／后台创建：校验密码复杂度；订单自动注册等口令由系统生成，不套用此规则
    if (!isAutoRegister) {
      const pol = assertPasswordPolicy(password)
      if (!pol.ok) {
        throw businessError(pol.message, 'PASSWORD_POLICY_FAILED')
      }
    }

    // 检查手机号是否已存在
    const existingPhone = await User.findOne({
      where: {
        country_code: country_code,
        phone: phone
      }
    })
    if (existingPhone) {
      if (!existingPhone.is_active) {
        throw businessError(isAutoRegister ? '该手机号关联的账户已被禁用，无法下单' : '该手机号关联的账户已被禁用，请联系管理员', 'ACCOUNT_DISABLED')
      }
      /**
       * 游客下单自动注册：该账号若是此前游客单自动创建的（must_reset_password=true，
       * 用户从未设置过自己的密码），直接复用该账号继续下单——
       * 修复"首单失败后手机号被烧掉、重试永远报无法自动注册"的问题；
       * 正常注册账号（用户自己设过密码）仍拒绝复用，避免冒用他人已注册手机号下单
       */
      if (isAutoRegister && existingPhone.must_reset_password === true) {
        // 复用既有账号：响应不再标记为新注册；首单曾失败时由订单成功路径幂等补注册礼
        existingPhone.__created = false
        return existingPhone
      }
      throw businessError(isAutoRegister ? '该手机号已被注册，无法自动注册' : '该手机号已被注册', 'PHONE_ALREADY_REGISTERED')
    }

    // 如果提供了邮箱，检查邮箱是否已存在
    if (email) {
      const existingEmail = await User.findOne({ 
        where: { 
          [Op.or]: [
            { email: email },
            { username: email }
          ]
        }
      })
      if (existingEmail) {
        throw businessError('该邮箱已被注册', 'EMAIL_ALREADY_REGISTERED')
      }
    }

    // 处理推荐码（如果提供了）- 自由填写，不需要验证存在性
    let validReferralCode = null
    if (referral_code && referral_code.trim()) {
      const code = referral_code.trim().toUpperCase()
      validReferralCode = code
    }
    
    const finalUserData = {
      username: isAutoRegister ? phone : `${country_code}${phone}`,
      nickname,
      email: email || null,
      country_code,
      phone,
      password,
      referred_by_code: validReferralCode,
      must_reset_password: must_reset_password === true,
      /**
       * 条款与年龄确认留痕（第 54 轮）。
       *
       * 两条路径（自助注册 / 游客下单自动注册）**共用这一个建号出口**，
       * 所以在这里写一次就都覆盖了。
       *
       * 传 true 时记当前时间；历史账号（迁移前注册的）没有这些字段 → 保持 null，
       * 不因为"没勾过"就让他们无法下单。
       */
      terms_accepted_at: terms_accepted === true ? new Date() : null,
      age_confirmed_at: age_confirmed === true ? new Date() : null
    }

    let user
    try {
      user = await User.create(finalUserData)
    } catch (createError) {
      /**
       * 并发下同手机号撞 (country_code, phone) 唯一约束（PG 23505）：
       * 预检与插入之间存在竞态窗口，负方在此捕获后重读胜方已落库的行——
       * 命中游客自动创建账号则复用（与上面已有账号分支同语义），否则报稳定的
       * 中文提示；不再把裸 Sequelize message（如 'Validation error'）透传给前端。
       * 仅自动注册路径做该兜底；自助注册路径维持原错误向上抛（其入口 500 包装不变）
       */
      const isUniqueViolation =
        createError?.name === 'SequelizeUniqueConstraintError' ||
        createError?.parent?.code === '23505' ||
        createError?.original?.code === '23505'
      if (!isUniqueViolation || !isAutoRegister) throw createError

      const racedUser = await User.findOne({
        where: {
          country_code: country_code,
          phone: phone
        }
      })
      if (racedUser) {
        if (!racedUser.is_active) {
          throw businessError('该手机号关联的账户已被禁用，无法下单', 'ACCOUNT_DISABLED')
        }
        if (racedUser.must_reset_password === true) {
          // 并发下由胜方创建的账号：本请求不标记为新注册，注册礼由订单成功路径幂等发放
          racedUser.__created = false
          return racedUser
        }
      }
      throw businessError('该手机号已被注册，无法自动注册', 'PHONE_ALREADY_REGISTERED')
    }

    /**
     * 注册赠券（P2）：由调用方在「真正成功」之后显式调用 grantRegisterGiftCoupons，
     * 不在这里发放。
     *
     * 原因：游客下单的建号发生在订单业务校验（商品存在/库存/计价）之前，
     * 若在建号时发券，订单校验失败也会留下「已注册账号 + 已发放赠券」，
     * 攻击者可用一批手机号反复触发失败下单来批量造号并薅走注册赠券。
     * 拆出来之后，赠券只在自助注册成功 / 游客订单成功时发放。
     */
    // 新建成功：标记出来，供调用方决定是否发放注册赠券
    user.__created = true
    return user
  }

  /**
   * 检查手机号是否已注册（**公开端点**）
   *
   * ## 为什么不再返回"是/否"
   *
   * 原来这里查库后返回 `exists: !!user` —— 那是一个**确定性判定器**：
   * 任何人拿一个号码来问一次，就知道这个号有没有账号。
   * 限流（30 次/分/IP）挡不住批量枚举：换 IP、慢慢问，一天就能摸清一批号码。
   *
   * 现在返回**恒定形状**：无论号码注册与否，响应完全一样（也不查库）。
   * 需要精确结论的地方本来就有更合适的入口：
   *   - 注册：POST /api/users/register —— 手机号重复会明确报错
   *   - 游客下单：POST /api/orders —— 已被注册的号会被服务端拒绝
   *
   * 字段口径：
   *   - `exists` 恒为 false（**兼容旧调用点的字段名**，但不含任何信息量）
   *   - `registered` 恒为 null（显式的"未判定"标记，给新调用方看）
   */
  static async checkPhoneExists(req, res) {
    try {
      const { phone } = req.params
      
      if (!phone) {
        return res.status(400).json({
          success: false,
          message: '手机号不能为空'
        })
      }

      const countryCode = req.query.country_code ? String(req.query.country_code).trim() : ''

      res.json({
        success: true,
        data: {
          exists: false,
          registered: null,
          phone,
          country_code: countryCode || null
        }
      })
    } catch (error) {
      logger.error('检查手机号失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({
        success: false,
        message: '检查手机号失败',
        code: 'INTERNAL_SERVER_ERROR'
      })
    }
  }

  // 管理员更新用户状态
  static async updateUserStatus(req, res) {
    try {
      const { id } = req.params
      const { is_active } = req.body

      if (typeof is_active !== 'boolean') {
        return res.status(400).json({
          success: false,
          message: '状态值必须为布尔类型'
        })
      }

      const user = await User.findByPk(id)
      if (!user) {
        return res.status(404).json({
          success: false,
          message: '用户不存在'
        })
      }

      await user.update({ is_active })
      // 立即失效 authMiddleware 5s 缓存，确保该 token 下次请求即被拒绝
      const { invalidateAuthCache } = await import('../middlewares/authMiddleware.js')
      await invalidateAuthCache(user.id)

      res.json({
        success: true,
        message: `用户${is_active ? '启用' : '禁用'}成功`,
        data: {
          id: user.id,
          nickname: user.nickname,
          is_active: user.is_active
        }
      })

    } catch (error) {
      logger.error('更新用户状态失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({
        success: false,
        message: '更新用户状态失败',
        code: 'INTERNAL_SERVER_ERROR'
      })
    }
  }

  /**
   * 顶部名片统计：订单总数、累计消费(THB)、当前积分余额
   */
  static async getProfileMetrics(req, res) {
    try {
      const userId = req.user?.userId
      if (!userId) {
        return res.status(401).json({ success: false, message: '未登录' })
      }

      const order_count = await Order.count({ where: { user_id: userId } })
      /**
       * 累计消费：只算**真实成交**的订单（与订单列表、面板同一口径）。
       * 未付款（pending）与已取消（cancelled）的单不算消费 ——
       * 否则用户取消一单，顶部「累计消费」不降、下面订单区的合计却降了，
       * 同一页两个数字对不上。
       */
      const spentRaw = await Order.sum('total_amount_thb', {
        // 口径来自 constants/revenueStatus.js（与面板、订单列表**同一份**）
        where: revenueWhere(Op, { user_id: userId })
      })
      const spent_thb = spentRaw != null && spentRaw !== ''
        ? parseFloat(String(spentRaw))
        : 0

      const points_balance = await pointsService.getBalance(userId)

      res.json({
        success: true,
        data: {
          order_count,
          spent_thb: Number.isFinite(spent_thb) ? spent_thb : 0,
          points_balance
        }
      })
    } catch (error) {
      logger.error('获取个人中心统计失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({
        success: false,
        message: '获取统计失败'
      })
    }
  }

  // 手机号验证方法 - 更精确的验证逻辑
  static _validatePhoneNumber(phone, countryCode) {
    // 基础检查：必须是纯数字
    if (!/^\d+$/.test(phone)) {
      return {
        isValid: false,
        message: '手机号必须为纯数字'
      }
    }

    // 根据国家区号进行具体验证
    switch (countryCode) {
    case '+86': // 中国
      // 中国手机号：11位，以1开头，第二位为3-9
      if (!/^1[3-9]\d{9}$/.test(phone)) {
        return {
          isValid: false,
          message: '中国手机号格式错误，应为11位数字，以1开头'
        }
      }
      break
        
    case '+66': // 泰国
      // 泰国手机号：9-10位，以6、8、9开头
      if (!/^[689]\d{8,9}$/.test(phone)) {
        return {
          isValid: false,
          message: '泰国手机号格式错误，应为9-10位数字，以6、8或9开头'
        }
      }
      break
        
    case '+60': // 马来西亚  
      // 马来西亚手机号：9-10位，以1开头
      if (!/^1\d{8,9}$/.test(phone)) {
        return {
          isValid: false,
          message: '马来西亚手机号格式错误，应为9-10位数字，以1开头'
        }
      }
      break
        
    default:
      return {
        isValid: false,
        message: '不支持的国家区号'
      }
    }

    return { isValid: true }
  }
}

export default UserController