/**
 * 商品域写权限收归（operator 只读，写操作限 admin/super_admin）+ 导出限速挂接
 *
 * 每个用例都带正对照：不仅验 operator 全被拒且数据没变，也验 operator 读接口仍 200、
 * admin 确实能正常写（证明没有把 admin 也误伤）。
 */
import { describe, it, expect, beforeEach } from 'vitest'
import request from 'supertest'
import fs from 'node:fs'
import path from 'node:path'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestHelpers } from '../helpers/test-helpers.js'

const models = () => TestDatabase.getSequelize().models

let operatorToken
let adminToken
let category
let product

beforeEach(async () => {
  const operator = await TestHelpers.createAdminUser({ role: 'operator' })
  const admin = await TestHelpers.createAdminUser({ role: 'admin' })
  operatorToken = TestHelpers.generateAdminToken(operator)
  adminToken = TestHelpers.generateAdminToken(admin)

  const { ProductCategory, Product } = models()
  category = await ProductCategory.create({ name: 'pw-cat', sort_order: 1 })
  product = await Product.create({
    name: 'pw-product', category_id: category.id, price: 100, stock: 10, status: 'active'
  })
})

const asOp = (req) => req.set('Authorization', `Bearer ${operatorToken}`)
const asAdmin = (req) => req.set('Authorization', `Bearer ${adminToken}`)

describe('商品域写权限收归 admin/super_admin', () => {
  it('PW-1 operator 对商品全部写接口 403 且数据不变，admin 可写', async () => {
    const { Product } = models()
    const productWrites = [
      () => asOp(request(app).post('/api/products')).send({ name: 'hack', category_id: category.id, price: 1, stock: 1 }),
      () => asOp(request(app).put(`/api/products/${product.id}`)).send({ price: 1 }),
      () => asOp(request(app).delete(`/api/products/${product.id}`)),
      () => asOp(request(app).post('/api/products/bulk')).send({ ids: [product.id], action: 'deactivate' }),
      () => asOp(request(app).patch('/api/products/bulk-content')).send({ items: [{ id: product.id, name_th: 'x' }] }),
      () => asOp(request(app).post('/api/products/import')).send({}),
      () => asOp(request(app).post(`/api/products/${product.id}/stock`)).send({ quantity: -5 }),
      () => asOp(request(app).post(`/api/products/${product.id}/restore`))
    ]
    for (const make of productWrites) {
      const res = await make()
      expect(res.status, `operator 写商品应 403：${res.req?.path}，实际响应 ${JSON.stringify(res.body)}`).toBe(403)
    }

    const after = await Product.findByPk(product.id, { paranoid: false })
    expect(Number(after.price)).toBe(100)
    expect(Number(after.stock)).toBe(10)
    expect(after.status).toBe('active')

    // 正对照：admin 改价成功且落库
    const adminUpd = await asAdmin(request(app).put(`/api/products/${product.id}`)).send({ price: 123 })
    expect(adminUpd.status).toBe(200)
    expect(Number((await Product.findByPk(product.id)).price)).toBe(123)
  })

  it('PW-2 operator 对分类/促销/组合包/商品图片写接口 403，但只读 GET 全通', async () => {
    const writes = [
      () => asOp(request(app).post('/api/admin/product-categories')).send({ name: 'x', sort_order: 2 }),
      () => asOp(request(app).put(`/api/admin/product-categories/${category.id}`)).send({ name: 'x' }),
      () => asOp(request(app).delete(`/api/admin/product-categories/${category.id}`)),
      () => asOp(request(app).post('/api/admin/promotions')).send({ name: 'x' }),
      () => asOp(request(app).put('/api/admin/promotions/1')).send({ name: 'x' }),
      () => asOp(request(app).put('/api/admin/promotions/1/status')).send({ status: 'active' }),
      () => asOp(request(app).delete('/api/admin/promotions/1')),
      () => asOp(request(app).post('/api/admin/bundles')).send({ name: 'x', price: 10, items: [] }),
      () => asOp(request(app).put('/api/admin/bundles/1')).send({ name: 'x', price: 10, items: [] }),
      () => asOp(request(app).put('/api/admin/bundles/1/status')).send({ status: 'active' }),
      () => asOp(request(app).delete('/api/admin/bundles/1')),
      () => asOp(request(app).post('/api/upload/product-image')),
      () => asOp(request(app).delete('/api/upload/product-image/abc.jpg'))
    ]
    for (const make of writes) {
      const res = await make()
      expect(res.status, 'operator 写操作必须 403').toBe(403)
    }

    const reads = [
      '/api/products',
      '/api/products/content-summary',
      '/api/admin/product-categories',
      '/api/admin/promotions',
      '/api/admin/bundles'
    ]
    for (const p of reads) {
      const res = await asOp(request(app).get(p))
      expect(res.status, `operator 只读应保留 200：${p}`).toBe(200)
    }

    const adminCat = await asAdmin(request(app).post('/api/admin/product-categories')).send({ name: 'admin-cat-ok', sort_order: 3 })
    expect([200, 201]).toContain(adminCat.status)
  })

  it('PW-3 三条同步 CSV 导出均挂 exportLimiter，持久导出目录仅生产默认启用且测试不污染仓库', () => {
    const root = process.cwd()
    const prodRoutes = fs.readFileSync(path.join(root, 'src/server/routes/productRoutes.js'), 'utf8')
    const adminRoutes = fs.readFileSync(path.join(root, 'src/server/routes/adminRoutes.js'), 'utf8')
    expect(prodRoutes).toMatch(/router\.get\('\/export\.csv',\s*authenticateAdmin,\s*requirePermission\('products'\),\s*exportLimiter,/)
    expect(adminRoutes).toMatch(/router\.get\('\/partners\/export\.csv',\s*requirePermission\('partners'\),\s*exportLimiter,/)
    expect(adminRoutes).toMatch(/router\.get\('\/users\/export\.csv',\s*requirePermission\('users'\),\s*exportLimiter,/)

    const svc = fs.readFileSync(path.join(root, 'src/server/services/exportJobService.js'), 'utf8')
    expect(svc).toMatch(/process\.env\.NODE_ENV === 'production'\s*\?\s*path\.join\(process\.cwd\(\), 'database', 'exports'\)\s*:\s*path\.join\(os\.tmpdir\(\), 'shop-exports'\)/)
    expect(fs.readFileSync(path.join(root, '.gitignore'), 'utf8').split('\n')).toContain('database/exports/')
  })
})
