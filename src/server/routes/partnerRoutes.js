import express from 'express'
import PartnerPortalController from '../controllers/partnerPortalController.js'
import { authenticatePartner } from '../middlewares/partnerAuthMiddleware.js'
import { loginLimiter, writeLimiter, passwordChangeLimiter } from '../middlewares/security.js'
import { validate, idParamSchema, createPartnerOrderSchema } from '../middlewares/validate.js'
import { requireCaptchaAfterFailures } from '../middlewares/loginGuard.js'

const router = express.Router()

router.post('/login', loginLimiter, requireCaptchaAfterFailures(), PartnerPortalController.login)

router.use(authenticatePartner)
/** 写操作（下单/确认支付/地址写）走更严的限流 */
router.use(['/orders', '/addresses'], writeLimiter)
router.get('/addresses', PartnerPortalController.listAddresses)
router.post('/addresses', PartnerPortalController.createAddress)
router.put('/addresses/:id/default', validate({ params: idParamSchema }), PartnerPortalController.setDefaultAddress)
router.put('/addresses/:id', validate({ params: idParamSchema }), PartnerPortalController.updateAddress)
router.delete('/addresses/:id', validate({ params: idParamSchema }), PartnerPortalController.deleteAddress)
router.get('/me', PartnerPortalController.me)
router.post('/logout', PartnerPortalController.logout)
/**
 * 自助改密挂 writeLimiter：
 * 合作方令牌 8 小时有效，被窃取后可以在线爆破旧密码。
 * 用户端同类接口早就挂上了（userRoutes.js 的 /profile/password），
 * 这里之前是漏的 —— 同样的防护不该只做一半。
 */
router.put('/me/password', writeLimiter, passwordChangeLimiter, PartnerPortalController.changeMyPassword)
router.get('/products', PartnerPortalController.listProducts)
router.post('/orders', validate({ body: createPartnerOrderSchema }), PartnerPortalController.createOrder)
router.post('/orders/:id/confirm-payment', validate({ params: idParamSchema }), PartnerPortalController.confirmPartnerOrderPayment)
router.get('/orders', PartnerPortalController.listMyOrders)
router.get('/orders/:id', validate({ params: idParamSchema }), PartnerPortalController.orderDetail)

export default router
