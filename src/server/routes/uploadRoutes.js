import express from 'express'
import UploadController from '../controllers/uploadController.js'
import { authenticateToken } from '../middlewares/authMiddleware.js'
import { authenticateAdmin, requirePermission, requireAdminOnly } from '../middlewares/adminAuthMiddleware.js'
import { writeLimiter } from '../middlewares/security.js'

const router = express.Router()

router.post(
  '/avatar',
  authenticateToken,
  writeLimiter,
  UploadController.uploadUserAvatar,
  UploadController.handleUserAvatarUpload
)

// 商品图片上传/删除：随商品写权限收口到 admin/super_admin（operator 只读商品）
router.post(
  '/product-image',
  authenticateAdmin,
  requirePermission('products'),
  requireAdminOnly,
  writeLimiter,
  UploadController.uploadProductImage,
  UploadController.handleProductImageUpload
)
router.delete(
  '/product-image/:filename',
  authenticateAdmin,
  requirePermission('products'),
  requireAdminOnly,
  writeLimiter,
  UploadController.deleteProductImage
)

export default router