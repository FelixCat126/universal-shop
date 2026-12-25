import User from '../models/User.js'
import sequelize from '../config/database.js'
import {
  createPasswordResetOtp,
  consumePasswordResetOtp,
  getPasswordResetStatus,
  createPasswordResetLink,
  peekPasswordResetLink,
  consumePasswordResetLink,
  revokePasswordResetLinks
} from '../services/passwordResetService.js'
import { verifyCaptcha } from '../utils/captcha.js'
import { assertPasswordPolicy } from '../utils/passwordPolicy.js'
import { logger } from '../utils/logger.js'

const SUPPORTED = new Set(['+86', '+66', '+60'])

function validatePhone (countryCode, phone) {
  if (!SUPPORTED.has(countryCode) || !/^\d+$/.test(phone || '')) return false
  if (countryCode === '+86') return /^1[3-9]\d{9}$/.test(phone)
  if (countryCode === '+66') return /^[689]\d{8,9}$/.test(phone)
  if (countryCode === '+60') return /^1\d{8,9}$/.test(phone)
  return false
}

class PasswordResetController {
  static async forgotPassword (req, res) {
    try {
      // 短信通道未部署时直接拒绝：避免消耗滑块验证码与限流配额后才失败，
      // 同时不给调用方"流程会成功"的错误预期
      if (!getPasswordResetStatus().smsConfigured && process.env.NODE_ENV === 'production') {
        return res.status(503).json({
          success: false,
          code: 'SMS_NOT_CONFIGURED',
          message: '短信服务未配置，暂时无法重置密码'
        })
      }

      const { country_code: countryCode = '+66', phone, captcha_token: token, captcha_answer: answer } = req.body || {}
      if (!SUPPORTED.has(countryCode) || !validatePhone(countryCode, String(phone || ''))) {
        return res.status(400).json({ success: false, message: '请提供有效的国家区号与手机号' })
      }
      if (!token || answer === undefined) {
        return res.status(428).json({ success: false, code: 'CAPTCHA_REQUIRED', message: '请先完成滑块验证码' })
      }
      if (!(await verifyCaptcha(token, answer))) {
        return res.status(428).json({ success: false, code: 'CAPTCHA_INVALID', message: '验证码错误或已过期' })
      }

      const user = await User.findOne({ where: { country_code: countryCode, phone } })
      // 无论账号是否存在都返回统一提示，防手机号枚举
      let devOtp = null
      if (user && user.is_active) {
        const result = await createPasswordResetOtp(user, countryCode, phone)
        devOtp = result.devOtp
      }

      const payload = {
        success: true,
        message: '如果该手机号可以重置密码，验证码将发送到您的手机（10 分钟内有效）'
      }
      // dev_otp 只在测试环境返回。
      // 早期实现用 NODE_ENV !== 'production' 判定，导致预发/开发环境会把明文 OTP
      // 返回给任意手机号 —— 等同于任意账号接管。测试环境由 vitest 设定 NODE_ENV=test。
      if (process.env.NODE_ENV === 'test') payload.dev_otp = devOtp
      return res.json(payload)
    } catch (error) {
      logger.error('forgotPassword 失败', { err: error?.message, stack: error?.stack })
      const status = error.status || 500
      return res.status(status).json({
        success: false,
        message: status === 500 ? '重置密码暂时不可用' : error.message,
        code: status === 500 ? 'INTERNAL_SERVER_ERROR' : undefined
      })
    }
  }

  static async resetPassword (req, res) {
    try {
      const { country_code: countryCode = '+66', phone, otp, new_password: newPassword } = req.body || {}
      if (!SUPPORTED.has(countryCode) || !validatePhone(countryCode, String(phone || ''))) {
        return res.status(400).json({ success: false, message: '请提供有效的国家区号与手机号' })
      }
      if (!otp || !newPassword) {
        return res.status(400).json({ success: false, message: '请输入验证码和新密码' })
      }
      const policy = assertPasswordPolicy(String(newPassword))
      if (!policy.ok) {
        // field：前端按机器可读字段把错误落到对应输入框（不依赖中文文案，也不依赖 code 白名单）
        return res.status(400).json({ success: false, code: 'PASSWORD_POLICY_FAILED', field: 'new_password', message: policy.message })
      }

      const row = await consumePasswordResetOtp(countryCode, phone, String(otp))
      if (!row) {
        return res.status(400).json({ success: false, code: 'OTP_INVALID', field: 'otp', message: '验证码错误或已过期，请重新获取' })
      }

      const user = await User.findByPk(row.userId)
      if (!user || !user.is_active) {
        return res.status(400).json({ success: false, code: 'ACCOUNT_UNAVAILABLE', message: '账号不可用' })
      }
      await sequelize.transaction(async (t) => {
        user.password = String(newPassword)
        user.must_reset_password = false
        await user.save({ transaction: t })
        await User.update(
          { token_version: sequelize.literal('token_version + 1') },
          { where: { id: user.id }, transaction: t }
        )
      })

      const { invalidateAuthCache } = await import('../middlewares/authMiddleware.js')
      await Promise.all([
        invalidateAuthCache(user.id),
        revokePasswordResetLinks(user.id)
      ])

      return res.json({ success: true, message: '密码重置成功，请使用新密码登录' })
    } catch (error) {
      logger.error('resetPassword 失败', { err: error?.message, stack: error?.stack })
      return res.status(500).json({ success: false, message: '重置密码失败', code: 'INTERNAL_SERVER_ERROR' })
    }
  }

  /**
   * 生成一次性改密链接（管理端用，第 77 轮）。
   *
   * 为什么不用"临时密码"：
   *   密码需要**传达**（截图/转发都会泄露 → 账号被接管）；
   *   链接里只有随机令牌，用户点开**自己设**密码 —— 传达一个链接比传达一个密码安全得多，
   *   而且不需要短信通道（线上没配短信 → 客户只能靠这条自助）。
   */
  static async createResetLink (req, res) {
    try {
      const id = parseInt(req.params.id, 10)
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ success: false, message: '无效的用户 ID' })
      }
      const user = await User.findByPk(id)
      if (!user) return res.status(404).json({ success: false, message: '用户不存在' })
      if (user.is_active === false) {
        return res.status(400).json({ success: false, message: '该账号已被禁用，无法生成改密链接' })
      }

      const token = await createPasswordResetLink(user)
      const base = (process.env.PUBLIC_SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '')
      const url = `${base}/portal/reset-password?token=${encodeURIComponent(token)}`

      try {
        const { AuditLog } = await import('../models/index.js')
        await AuditLog.logAdmin({
          admin: req.admin,
          event: 'user.password_reset_link.created',
          resource: 'user',
          resourceId: user.id,
          req
        })
      } catch (_) { /* 审计写失败不影响主流程 */ }

      logger.info('生成改密链接', { userId: user.id, admin: req.admin?.username })

      return res.json({
        success: true,
        message: '改密链接已生成',
        data: { url, expiresInHours: 24 }
      })
    } catch (error) {
      logger.error('生成改密链接失败', { err: error?.message, stack: error?.stack })
      return res.status(500).json({ success: false, message: '生成改密链接失败' })
    }
  }

  /**
   * GET /api/portal/password-reset-link?token=...
   * 校验链接是否可用（页面打开时先问一次，**不消费**）。
   */
  static async checkResetLink (req, res) {
    try {
      const row = await peekPasswordResetLink(req.query.token)
      if (!row) {
        return res.json({
          success: true,
          data: { valid: false, message: '改密链接无效或已过期，请联系客服重新生成' }
        })
      }
      const user = await User.findByPk(row.userId)
      if (!user || !user.is_active) {
        return res.json({
          success: true,
          data: { valid: false, message: '该账号不可用，请联系客服' }
        })
      }
      return res.json({
        success: true,
        data: {
          valid: true,
          account: user.username,
          nickname: user.nickname || null
        }
      })
    } catch (error) {
      logger.error('校验改密链接失败', { err: error?.message, stack: error?.stack })
      return res.status(500).json({ success: false, message: '校验改密链接失败' })
    }
  }

  /**
   * POST /api/portal/password-reset-link  { token, password }
   * 用链接设新密码（**一次性**：消费后立即失效）。
   */
  static async submitResetLink (req, res) {
    try {
      const { token, password } = req.body || {}
      const policy = assertPasswordPolicy(String(password ?? ''))
      if (!policy.ok) {
        return res.status(400).json({ success: false, code: 'PASSWORD_POLICY_FAILED', field: 'password', message: policy.message })
      }

      const row = await consumePasswordResetLink(token)
      if (!row) {
        return res.status(400).json({
          success: false,
          code: 'RESET_LINK_INVALID',
          message: '改密链接无效、已过期或已使用过，请联系客服重新生成'
        })
      }

      const user = await User.findByPk(row.userId)
      if (!user || !user.is_active) {
        return res.status(400).json({ success: false, code: 'ACCOUNT_UNAVAILABLE', message: '账号不可用' })
      }

      /**
       * 密码**赋明文**再 save()：模型的 beforeUpdate 钩子会哈希。
       * （自己先哈希再 save → 被哈希两次 → 之后 compare 原密码必然 false。
       *   本文件的 resetPassword 走的也是"赋明文 + save"这条路。）
       */
      await sequelize.transaction(async (t) => {
        user.password = String(password)
        user.must_reset_password = false
        await user.save({ transaction: t })
        await User.update(
          { token_version: sequelize.literal('token_version + 1') },
          { where: { id: user.id }, transaction: t }
        )
      })

      const { invalidateAuthCache } = await import('../middlewares/authMiddleware.js')
      await Promise.all([
        invalidateAuthCache(user.id),
        revokePasswordResetLinks(user.id)
      ])

      logger.info('通过改密链接重置密码', { userId: user.id })

      return res.json({ success: true, message: '密码已更新，请用新密码登录' })
    } catch (error) {
      logger.error('通过改密链接重置密码失败', { err: error?.message, stack: error?.stack })
      return res.status(500).json({ success: false, message: '重置密码失败' })
    }
  }
}

export default PasswordResetController
