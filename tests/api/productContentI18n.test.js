/**
 * 商品的多语言描述（第 79 轮）
 * ============================
 *
 * ## 为什么需要
 *
 * 门户**早就**按语言取描述了：
 *
 *   src/portal/utils/language.js → getCurrentLanguageValue(product, 'description')
 *     th-TH → description_th
 *     en-US → description_en
 *     zh-CN → description_zh || description
 *
 * 但库里**只有基础字段 description** —— 两列从来没建过
 * （`src/portal/views/Home.vue` 甚至已经在读 `product.description_th`）。
 *
 * 生产实测（2026-12-03，只读查询）：17 个上架商品
 * **全部没有泰文名、16 个没有描述** → 商品详情页**全是空白的**。
 *
 * ## 关键性质
 *
 *   · 四个内容字段一次能补齐（name_th / description / description_th / description_en）
 *   · **留空 = 不动它**（不拿空值把已经填好的内容抹掉）
 *   · 公开列表接口要把多语言描述**带出来**
 *     （不带 → 门户卡片回退到基础字段 → 泰语顾客看到中文）
 *   · 超长 / 不存在的 id → 逐条报错，**不覆盖**原值
 *
 * ## 用例
 *
 *   CI-1 一次补齐四个字段
 *   CI-2 只给的字段会被写，**没给的字段不动**
 *   CI-3 留空 / 超长 / 不存在的 id → 逐条报错且不覆盖
 *   CI-4 公开列表接口返回 description_th / description_en
 *   CI-5 创建与更新接口接受这两个字段
 */
import { describe, it, expect, beforeEach } from 'vitest'
import request from 'supertest'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestDataFactory } from '../factories/index.js'
import { TestHelpers } from '../helpers/test-helpers.js'

const models = () => TestDatabase.getSequelize().models

const bulkContent = (token, items) =>
  request(app)
    .patch('/api/products/bulk-content')
    .set('Authorization', `Bearer ${token}`)
    .send({ items })

describe('商品多语言描述', () => {
  let token

  beforeEach(async () => {
    await TestDatabase.clearAllData()
    const admin = await TestHelpers.createAdminUser({ role: 'admin' })
    token = TestHelpers.generateAdminToken(admin)
  })

  it('CI-1 一次补齐四个内容字段', async () => {
    const { Product } = models()
    const p = await Product.create(TestDataFactory.createProduct({
      name: 'CI-1 商品',
      name_th: null,
      description: null,
      description_th: null,
      description_en: null
    }))

    const res = await bulkContent(token, [{
      id: p.id,
      name_th: 'ชื่อไทย',
      description: '中文描述',
      description_th: 'คำอธิบายไทย',
      description_en: 'English description'
    }])

    expect(res.status).toBe(200)
    expect(res.body.data.updated.length).toBe(1)
    expect(res.body.data.failed.length).toBe(0)

    const after = await Product.findByPk(p.id)
    expect(after.name_th).toBe('ชื่อไทย')
    expect(after.description).toBe('中文描述')
    expect(after.description_th).toBe('คำอธิบายไทย')
    expect(after.description_en).toBe('English description')
  })

  it('CI-2 没给的字段不动（留空 = 不覆盖）', async () => {
    const { Product } = models()
    const p = await Product.create(TestDataFactory.createProduct({
      name: 'CI-2 商品',
      name_th: 'ชื่อเดิม',
      description: '描述เดิม',
      description_th: null,
      description_en: null
    }))

    // 只给 description_th
    await bulkContent(token, [{ id: p.id, description_th: 'คำอธิบายใหม่' }])

    const after = await Product.findByPk(p.id)
    expect(after.description_th).toBe('คำอธิบายใหม่')
    expect(after.name_th, '没给的字段不能被动').toBe('ชื่อเดิม')
    expect(after.description, '没给的字段不能被动').toBe('描述เดิม')
    expect(after.description_en, '没给的字段不能被动').toBeNull()
  })

  it('CI-3 留空 / 超长 / 不存在的 id → 逐条报错且不覆盖', async () => {
    const { Product } = models()
    const keep = await Product.create(TestDataFactory.createProduct({
      name: 'CI-3 保留',
      description: '原描述',
      description_th: '原泰文描述'
    }))

    const res = await bulkContent(token, [
      { id: keep.id, description_th: '   ' },              // 只有空白 → 不覆盖
      { id: 999999, description_th: 'ไม่มีสินค้า' },      // 不存在
      { id: keep.id, description_th: 'x'.repeat(3000) }    // 超长
    ])
    expect(res.status).toBe(200)
    expect(res.body.data.updated.length, '三条都不该成功').toBe(0)
    expect(res.body.data.failed.length).toBe(3)

    const after = await Product.findByPk(keep.id)
    expect(after.description_th, '原泰文描述不能被空值/超长值覆盖').toBe('原泰文描述')
    expect(after.description, '原描述不能被动').toBe('原描述')
  })

  it('CI-4 公开列表接口返回多语言描述', async () => {
    const { Product } = models()
    await Product.create(TestDataFactory.createProduct({
      name: 'CI-4 商品',
      status: 'active',
      description: '中文描述',
      description_th: 'คำอธิบายไทย',
      description_en: 'English description'
    }))

    const res = await request(app).get('/api/products')
    expect(res.status).toBe(200)
    const rows = res.body.data?.products || res.body.data?.list || res.body.data || []
    const row = rows.find((r) => r.name === 'CI-4 商品')
    expect(row, '列表里应能看到这个商品').toBeTruthy()
    // 不返回的话，门户泰语界面会退回基础字段（中文）
    expect(row.description_th, '列表接口必须带上泰文描述').toBe('คำอธิบายไทย')
    expect(row.description_en, '列表接口必须带上英文描述').toBe('English description')
  })

  it('CI-5 创建与更新接口接受多语言描述', async () => {
    const { Product, ProductCategory } = models()
    const category = await ProductCategory.create({ name: 'CI-5 分类', sort_order: 95 })
    const created = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'CI-5 新建',
        description: '中文描述',
        description_th: 'คำอธิบายไทย',
        description_en: 'English description',
        category_id: category.id,
        price: 100,
        stock: 10
      })
    expect(created.status).toBe(201)
    const newId = created.body.data?.id || created.body.data?.product?.id
    const afterCreate = await Product.findByPk(newId)
    expect(afterCreate.description_th).toBe('คำอธิบายไทย')
    expect(afterCreate.description_en).toBe('English description')

    const updated = await request(app)
      .put(`/api/products/${newId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'CI-5 新建',
        description: '中文描述',
        description_th: 'คำอธิบายไทย2',
        description_en: 'English description 2',
        category_id: category.id,
        price: 100,
        stock: 10,
        // 改库存必须同时提交"编辑时看到的库存原值"（防并发覆盖）
        stock_prev: 10
      })
    expect(updated.status).toBe(200)
    const afterUpdate = await Product.findByPk(newId)
    expect(afterUpdate.description_th).toBe('คำอธิบายไทย2')
    expect(afterUpdate.description_en).toBe('English description 2')
  })
})
