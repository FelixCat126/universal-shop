/**
 * 分类列表带「在售商品数」（第 99 轮）
 * =====================================
 *
 * ## 为什么需要
 *
 * 顾客在首页看到 5 个分类 tab，其中 **3 个点进去是空的** ——
 * 运营为将来上新品预留的分类。点进去只有一个图标和一句"没有商品"，
 * 而且空状态**没有任何出口** = 死路。
 *
 * 有了 `product_count`，前台可以**不展示空分类**（后台仍然全列）。
 *
 * ## 用例
 *
 *   CC-1 每个分类都带 product_count（在售且未删除的商品数）
 *   CC-2 下架 / 软删的商品**不计入**
 *   CC-3 空分类的 product_count = 0（不是 null / undefined）
 *   CC-4 计数只算该分类自己的商品（不串）
 */
import { describe, it, expect, beforeEach } from 'vitest'
import request from 'supertest'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestDataFactory } from '../factories/index.js'

const models = () => TestDatabase.getSequelize().models

describe('分类列表的在售商品数', () => {
  let catA
  let catB

  beforeEach(async () => {
    await TestDatabase.clearAllData()
    const { ProductCategory } = models()
    catA = await ProductCategory.create({ name: 'CC 有货分类', sort_order: 1 })
    catB = await ProductCategory.create({ name: 'CC 空分类', sort_order: 2 })
  })

  const list = () => request(app).get('/api/product-categories')

  it('CC-1/CC-3 每个分类都带 product_count，空分类为 0', async () => {
    const { Product } = models()
    await Product.create(TestDataFactory.createProduct({
      name: 'CC 在售商品', category_id: catA.id, status: 'active', stock: 10
    }))

    const res = await list()
    expect(res.status).toBe(200)
    const rows = res.body.data
    const a = rows.find((r) => r.id === catA.id)
    const b = rows.find((r) => r.id === catB.id)
    expect(a.product_count, '有货分类应计数').toBe(1)
    expect(b.product_count, '空分类应为 0（不是 null/undefined）').toBe(0)
  })

  it('CC-2 下架与软删的商品不计入', async () => {
    const { Product } = models()
    await Product.create(TestDataFactory.createProduct({
      name: 'CC 在售', category_id: catA.id, status: 'active', stock: 10
    }))
    await Product.create(TestDataFactory.createProduct({
      name: 'CC 已下架', category_id: catA.id, status: 'inactive', stock: 10
    }))
    const deleted = await Product.create(TestDataFactory.createProduct({
      name: 'CC 已软删', category_id: catA.id, status: 'active', stock: 10
    }))
    await deleted.destroy() // 软删

    const res = await list()
    const a = res.body.data.find((r) => r.id === catA.id)
    expect(a.product_count, '只算在售且未删除的').toBe(1)
  })

  it('CC-4 计数不串到别的分类', async () => {
    const { Product } = models()
    await Product.create(TestDataFactory.createProduct({
      name: 'CC A1', category_id: catA.id, status: 'active', stock: 10
    }))
    await Product.create(TestDataFactory.createProduct({
      name: 'CC A2', category_id: catA.id, status: 'active', stock: 10
    }))

    const res = await list()
    const a = res.body.data.find((r) => r.id === catA.id)
    const b = res.body.data.find((r) => r.id === catB.id)
    expect(a.product_count).toBe(2)
    expect(b.product_count).toBe(0)
  })
})
