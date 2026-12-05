import express from 'express'
import UserController from '../controllers/userController.js'
import PointsController from '../controllers/pointsController.js'
import { authenticateToken } from '../middlewares/authMiddleware.js'
import { loginLimiter, enumerationLimiter, writeLimiter, passwordResetLimiter, passwordChangeLimiter } from '../middlewares/security.js'
import PasswordResetController from '../controllers/passwordResetController.js'
import { validate, registerSchema, loginSchema, profileUpdateSchema } from '../middlewares/validate.js'
import { requireCaptchaAfterFailures } from '../middlewares/loginGuard.js'
import { requirePasswordChange } from '../middlewares/passwordChangeGuard.js'

const router = express.Router()

// 公开路由（不需要认证）：加挂限流 + joi 校验
// /register: 失败次数过阈值时强制验证码（复用登录守卫；extractIdentity 取 body.phone 建键，
// 且松散键 ip::* 共享登录失败计数）——注册赠券可被批量小号 farming，验证码阈值挡低速批量注册
router.post('/register', writeLimiter, requireCaptchaAfterFailures(), validate({ body: registerSchema }), UserController.register)
// /login: 限流 → 失败次数过阈值时强制验证码 → joi 校验业务字段
router.post(
  '/login',
  loginLimiter,
  requireCaptchaAfterFailures(),
  validate({ body: loginSchema }),
  UserController.login
)
router.get('/verify-referral/:code', enumerationLimiter, UserController.verifyReferralCode)
router.get('/check-phone/:phone', enumerationLimiter, UserController.checkPhoneExists)
router.post('/forgot-password', passwordResetLimiter, PasswordResetController.forgotPassword)
router.post('/reset-password', passwordResetLimiter, PasswordResetController.resetPassword)
/**
 * 一次性改密链接（第 77 轮）：公开端点（用户点链接自己设密码）。
 *
 * 为什么不用登录态：**用户就是忘了密码**，此刻他登录不了。
 * 安全性来自令牌本身（32 字节随机 + 一次性 + 24h 过期 + 库里只存哈希）。
 */
router.get('/password-reset-link', passwordResetLimiter, PasswordResetController.checkResetLink)
router.post('/password-reset-link', passwordResetLimiter, PasswordResetController.submitResetLink)

// 需要认证的路由
/**
 * 强制改密守卫挂在 authenticateToken 之后：
 * 初始密码是系统随机生成的（游客自动注册 / 批量导入客户），
 * 用户自己都不知道 —— 不强制改密，这个账号等于没有密码保护。
 * 只放行"改密 / 看自己资料 / 登出"，其余操作一律 403（PASSWORD_CHANGE_REQUIRED）。
 */
router.get('/verify', authenticateToken, UserController.verifyToken)
router.get('/profile/metrics', authenticateToken, UserController.getProfileMetrics)
router.get('/profile', authenticateToken, UserController.getCurrentUser)
router.put('/profile', writeLimiter, authenticateToken, requirePasswordChange, validate({ body: profileUpdateSchema }), UserController.updateProfile)
// 改密挂 writeLimiter：防会话被盗后在线爆破旧密码（限流在控制器前；测试环境 no-op）
// 再挂 passwordChangeLimiter：writeLimiter 是 60 次/分且不区分成败，
// 对"猜旧密码"来说太松 —— 失败计数型限流（10 次/15 分）才挡得住爆破（第 85 轮）
router.put('/profile/password', writeLimiter, passwordChangeLimiter, authenticateToken, UserController.changePassword)
router.post('/logout', authenticateToken, UserController.logout)
router.post('/me/delete', writeLimiter, authenticateToken, requirePasswordChange, UserController.deleteAccount)
router.get('/points/balance', authenticateToken, PointsController.getBalance)
router.get('/points/transactions', authenticateToken, PointsController.listTransactions)

// 注意：旧 GET /admin/users 未鉴权且与 /api/admin/users 重复，已下线（修复 P0 拖库空洞）。
// 管理端请改用 /api/admin/users（adminRoutes.js）。

export default router