/**
 * P1 用户面 — 商品/分类浏览（6 用例）
 *   C-1 GET /api/products 列表 happy → 200 分页结构
 *   C-2 GET /api/products?name=xxx 模糊搜索命中
 *   C-3 GET /api/products?category_id=N 精准筛选
 *   C-4 GET /api/products/:id happy → 200 详情
 *   C-5 GET /api/products/:id 不存在 → 404
 *   C-6 POST /api/products/check-stock 批量库存查 → 200
 */
import { describe, it, expect, beforeEach } from 'vitest'
import request from 'supertest'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestDataFactory } from '../factories/index.js'
import { TestHelpers } from '../helpers/test-helpers.js'

beforeEach(async () => {
  await TestDatabase.clearAllData()
})

describe('P1.portal.catalog', () => {
  it('C-1 GET /api/products 列表 happy → 200 + 分页', async () => {
    const sequelize = TestDatabase.getSequelize()
    const { Product } = sequelize.models
    for (let i = 0; i < 3; i++) {
      await Product.create(TestDataFactory.createProduct({ stock: 10, status: 'active' }))
    }
    const res = await request(app).get('/api/products?page=1&pageSize=20')
    expect(res.status).toBe(200)
    expect(res.body.data.products.length).toBe(3)
    expect(res.body.data.total).toBe(3)
    expect(res.body.data.page).toBe(1)
  })

  it('C-2 GET /api/products?name=keyword 模糊搜索命中', async () => {
    const sequelize = TestDatabase.getSequelize()
    const { Product } = sequelize.models
    await Product.create(TestDataFactory.createProduct({ name: 'apple-juice', stock: 5 }))
    await Product.create(TestDataFactory.createProduct({ name: 'orange-juice', stock: 5 }))
    await Product.create(TestDataFactory.createProduct({ name: 'water', stock: 5 }))

    const res = await request(app).get('/api/products?name=juice')
    expect(res.status).toBe(200)
    expect(res.body.data.products.length).toBe(2)
  })

  it('C-2b 公开商品正名 / 泰文名 / 别名搜索不区分大小写', async () => {
    const { Product } = TestDatabase.getSequelize().models
    const product = await Product.create(TestDataFactory.createProduct({
      name: 'SaltHub Berry',
      name_th: 'น้ำยา MintCase',
      alias: 'CloudBlend',
      stock: 5,
      status: 'active'
    }))
    await Product.create(TestDataFactory.createProduct({
      name: 'unrelated',
      name_th: 'ไม่เกี่ยวข้อง',
      alias: 'other',
      stock: 5,
      status: 'active'
    }))

    for (const keyword of ['sAlThUb', 'น้ำยา', 'mInTcAsE', 'cLoUdBlEnD']) {
      const res = await request(app).get('/api/products').query({ name: keyword })
      expect(res.status).toBe(200)
      expect(res.body.data.products.map(p => p.id)).toEqual([product.id])
    }
  })

  it('C-2c 公开商品仅接受 newest / price_asc / price_desc，排序带 id 兜底并作用于分页', async () => {
    const { Product } = TestDatabase.getSequelize().models
    const oldest = await Product.create(TestDataFactory.createProduct({
      name: 'oldest', price: 20, stock: 5
    }))
    const newest = await Product.create(TestDataFactory.createProduct({
      name: 'newest', price: 10, stock: 5
    }))
    const middle = await Product.create(TestDataFactory.createProduct({
      name: 'middle', price: 20, stock: 5
    }))
    const sequelize = TestDatabase.getSequelize()
    for (const [product, createdAt] of [
      [oldest, '2026-01-01T00:00:00Z'],
      [newest, '2026-01-03T00:00:00Z'],
      [middle, '2026-01-02T00:00:00Z']
    ]) {
      await sequelize.query('UPDATE products SET created_at = :createdAt WHERE id = :id', {
        replacements: { createdAt, id: product.id }
      })
    }
    const ids = res => res.body.data.products.map(p => p.id)

    const defaultRes = await request(app).get('/api/products')
    expect(defaultRes.status).toBe(200)
    expect(ids(defaultRes), '缺省仍按上新时间排序').toEqual([newest.id, middle.id, oldest.id])

    const invalidRes = await request(app).get('/api/products?sort=sales_desc')
    expect(invalidRes.status).toBe(200)
    expect(ids(invalidRes), '未知排序值回退 newest，不制造销量排序').toEqual(ids(defaultRes))

    const ascRes = await request(app).get('/api/products?sort=price_asc')
    expect(ascRes.status).toBe(200)
    expect(ids(ascRes), '同价商品以 id DESC 兜底').toEqual([newest.id, middle.id, oldest.id])

    const descPage1 = await request(app).get('/api/products?sort=price_desc&page=1&pageSize=2')
    const descPage2 = await request(app).get('/api/products?sort=price_desc&page=2&pageSize=2')
    expect(descPage1.status).toBe(200)
    expect(descPage2.status).toBe(200)
    expect(ids(descPage1)).toEqual([middle.id, oldest.id])
    expect(ids(descPage2)).toEqual([newest.id])
  })

  it('C-3 GET /api/products?category_id=N 精准筛选', async () => {
    const { category, products } = await TestHelpers.createCategoryWithProducts({ count: 2 })
    const sequelize = TestDatabase.getSequelize()
    const { Product } = sequelize.models
    // 另一个分类的产品（无 category_id）
    await Product.create(TestDataFactory.createProduct({ name: 'standalone' }))

    const res = await request(app).get(`/api/products?category_id=${category.id}`)
    expect(res.status).toBe(200)
    expect(res.body.data.products.length).toBe(2)
    expect(res.body.data.products.map((p) => p.id).sort()).toEqual(
      products.map((p) => p.id).sort()
    )
  })

  it('C-4 GET /api/products/:id happy → 200 详情', async () => {
    const sequelize = TestDatabase.getSequelize()
    const { Product } = sequelize.models
    const p = await Product.create(TestDataFactory.createProduct({ name: 'foo', stock: 3 }))
    const res = await request(app).get(`/api/products/${p.id}`)
    expect(res.status).toBe(200)
    expect(res.body.data.id).toBe(p.id)
    expect(res.body.data.name).toBe('foo')
  })

  it('C-5 GET /api/products/:id 不存在 → 404', async () => {
    const res = await request(app).get('/api/products/999999')
    expect(res.status).toBe(404)
  })

  it('C-6 POST /api/products/check-stock 批量库存查 → 200', async () => {
    const sequelize = TestDatabase.getSequelize()
    const { Product } = sequelize.models
    const p1 = await Product.create(TestDataFactory.createProduct({ stock: 7 }))
    const p2 = await Product.create(TestDataFactory.createProduct({ stock: 0 }))

    const res = await request(app).post('/api/products/check-stock').send({
      productIds: [p1.id, p2.id]
    })
    expect(res.status).toBe(200)
    expect(Array.isArray(res.body.data)).toBe(true)
    expect(res.body.data.length).toBe(2)
    const map = new Map(res.body.data.map((r) => [r.id, r.stock]))
    expect(map.get(p1.id)).toBe(7)
    expect(map.get(p2.id)).toBe(0)
  })
})
