import express from 'express'
import ProductController from '../controllers/productController.js'
import ProductCsvController from '../controllers/productCsvController.js'
import {
  optionalAuthenticateAdmin,
  authenticateAdmin,
  requirePermission,
  requireAdminOnly,
  logOperation
} from '../middlewares/adminAuthMiddleware.js'
import { enumerationLimiter, writeLimiter, exportLimiter } from '../middlewares/security.js'
import { validate, checkStockSchema } from '../middlewares/validate.js'
import { cacheGet } from '../utils/responseCache.js'

const router = express.Router()

// 公开读：列表/详情/库存查询；optional 仍用于区分前台与管理后台行为
// 商品域（含分类/促销/组合包）写操作一律收归 admin/super_admin（requireAdminOnly），operator 只保留读与导出
router.get(
  '/',
  cacheGet({
    ttlMs: 20_000,
    skipFn: (req) => String(req.query?.name || '').trim() !== ''
  }),
  optionalAuthenticateAdmin,
  ProductController.getProducts
)
/**
 * 内容完整度汇总（第 62 轮，**仅管理端**）。
 *
 * ⚠️ 必须排在 `/:id` **之前** —— 否则会被当成 id=content-summary 的商品详情。
 */
router.get(
  '/content-summary',
  authenticateAdmin,
  requirePermission('products'),
  cacheGet({ ttlMs: 20_000 }),
  ProductController.getContentSummary
)
// check-stock：公开批量查询，枚举限流 + joi 校验（productIds 1-200 个正整数），防枚举风暴
router.post('/check-stock', enumerationLimiter, validate({ body: checkStockSchema }), ProductController.checkStock)

/**
 * CSV 导出：**必须排在 GET /:id 之前** ——
 * 否则 "/export.csv" 会被 "/:id" 抢先匹配，id 解析失败变成 400。
 */
router.get('/export.csv', authenticateAdmin, requirePermission('products'), exportLimiter, ProductCsvController.exportProducts)

router.get('/:id', cacheGet({ ttlMs: 15_000 }), optionalAuthenticateAdmin, ProductController.getProduct)

// 商品写操作（含价格、库存、上下架、文案批量补齐、CSV 导入）收归 admin/super_admin
router.post(
  '/',
  authenticateAdmin,
  requirePermission('products'),
  requireAdminOnly,
  logOperation('create_product', 'product'),
  ProductController.createProduct
)
router.put(
  '/:id',
  authenticateAdmin,
  requirePermission('products'),
  requireAdminOnly,
  logOperation('update_product', 'product'),
  ProductController.updateProduct
)
router.delete(
  '/:id',
  authenticateAdmin,
  requirePermission('products'),
  requireAdminOnly,
  logOperation('delete_product', 'product'),
  ProductController.deleteProduct
)
// 批量操作：上下架 / 删除（一次最多 200 个）
router.post('/bulk', authenticateAdmin, requirePermission('products'), requireAdminOnly, logOperation('bulk_update_product', 'product'), ProductController.bulkUpdate)
router.patch(
  '/bulk-content',
  authenticateAdmin,
  requirePermission('products'),
  requireAdminOnly,
  logOperation('bulk_fill_product_content', 'product'),
  ProductController.bulkContent
)
/**
 * CSV 批量导入：一次最多 500 行；默认只预览不落库（dry_run=1），
 * 运营确认预览结果后再用 dry_run=false 真正导入。
 * dry_run=0 会直接改价改库存 → 也收归 admin/super_admin。
 */
router.post(
  '/import',
  authenticateAdmin,
  requirePermission('products'),
  requireAdminOnly,
  writeLimiter,
  logOperation('import_products_csv', 'product'),
  ProductCsvController.uploadCsv,
  ProductCsvController.importProducts
)
/**
 * 库存调整 / 恢复也留痕并限 admin/super_admin。
 */
router.post('/:id/stock', authenticateAdmin, requirePermission('products'), requireAdminOnly, logOperation('adjust_product_stock', 'product'), ProductController.adjustStock)
router.post('/:id/restore', authenticateAdmin, requirePermission('products'), requireAdminOnly, logOperation('restore_product', 'product'), ProductController.restoreProduct)

export default router
