/**
 * 创建商品时的上架状态（第 70 轮）
 * ================================
 *
 * ## 为什么需要这个
 *
 * OpenAPI 契约（`ProductCreateRequest`）**声明了 `status` 字段**，
 * `PUT /api/products/:id` 也**实现了**它 ——
 * 但 `POST /api/products` 把它**静默丢弃**了。
 *
 * 后果：
 *   1. 客户端以为建好了"下架（草稿）"商品，实际**已经在售** ——
 *      公开列表能搜到、能点进去、能下单（这才是真问题）；
 *   2. 契约与实现不一致 → 照契约写代码的调用方（脚本、导入工具）全部踩坑。
 *
 * ## 用例
 *
 *   PS-1 传 `status: 'inactive'` → 新商品**确实是下架**，公开列表看不到
 *   PS-2 不传 `status` → 默认在售（老调用方行为不变）
 *   PS-3 传非法 `status` → 400（不能把脏值写进 ENUM 字段变成 500）
 *   PS-4 `status: 'active'` → 在售，公开列表能看到
 */
import { describe, it, expect, beforeEach } from 'vitest'
import request from 'supertest'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestDataFactory } from '../factories/index.js'
import { TestHelpers } from '../helpers/test-helpers.js'

const models = () => TestDatabase.getSequelize().models

describe('创建商品时的上架状态', () => {
  let token
  let category

  const create = (data) =>
    request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send(data)

  beforeEach(async () => {
    await TestDatabase.clearAllData()
    const admin = await TestHelpers.createAdminUser({ role: 'admin' })
    token = TestHelpers.generateAdminToken(admin)
    const { ProductCategory } = models()
    category = await ProductCategory.create({ name: 'PS 分类', sort_order: 92 })
  })

  it('PS-1 传 inactive → 真的下架，公开列表看不到', async () => {
    const res = await create({
      name: 'PS-1 草稿商品',
      category_id: category.id,
      price: 50,
      stock: 5,
      status: 'inactive'
    })
    expect(res.status).toBe(201)
    expect(res.body.data.status, '创建时传的 status 必须生效').toBe('inactive')

    // 公开列表看不到（公开接口按 status='active' 过滤）
    const pub = await request(app).get('/api/products?page=1&pageSize=50')
    expect(pub.status).toBe(200)
    const names = (pub.body.data.products || []).map(p => p.name)
    expect(names, '下架商品不该出现在公开列表').not.toContain('PS-1 草稿商品')

    // 公开详情也看不到
    const detail = await request(app).get(`/api/products/${res.body.data.id}`)
    expect(detail.status).toBe(404)

    // 管理端看得到（运营要能检查草稿）
    const admin = await request(app)
      .get('/api/products?page=1&pageSize=50')
      .set('Authorization', `Bearer ${token}`)
    expect(admin.status).toBe(200)
    const adminNames = (admin.body.data.products || []).map(p => p.name)
    expect(adminNames, '管理端应能看到下架商品').toContain('PS-1 草稿商品')
  })

  it('PS-2 不传 status → 默认在售', async () => {
    const res = await create({
      name: 'PS-2 默认商品',
      category_id: category.id,
      price: 50,
      stock: 5
    })
    expect(res.status).toBe(201)
    expect(res.body.data.status).toBe('active')

    const pub = await request(app).get('/api/products?page=1&pageSize=50')
    const names = (pub.body.data.products || []).map(p => p.name)
    expect(names, '默认应是在售，公开列表能看到').toContain('PS-2 默认商品')
  })

  it('PS-3 非法 status → 400 + 人话提示，且不落库', async () => {
    const res = await create({
      name: 'PS-3 非法状态',
      category_id: category.id,
      price: 50,
      stock: 5,
      status: 'deleted'
    })
    expect(res.status).toBe(400)
    /**
     * 消息也断言 —— 只断言 400 是**分不出**有没有显式校验的：
     * Sequelize 的 ENUM 校验错误会被 `respondDbError` 兜成 400，
     * 但消息是数据库原文（英文 + 内部字段名），不是给运营看的话。
     *
     * 显式校验的价值就在这里：**错误提示要说人话**，
     * 而且在**碰数据库之前**就拒掉。
     */
    expect(
      String(res.body.message || ''),
      '错误提示应该是人话，而不是 Sequelize 的原文'
    ).toMatch(/上架状态|active|inactive/)
    expect(
      String(res.body.message || ''),
      '不该把 Sequelize 的原文直接抛给调用方'
    ).not.toMatch(/SequelizeValidationError|is not one of/)

    const { Product } = models()
    const rows = await Product.findAll({ where: { name: 'PS-3 非法状态' } })
    expect(rows.length, '校验失败不该落库').toBe(0)
  })

  it('PS-4 传 active → 在售且公开列表可见', async () => {
    const res = await create({
      name: 'PS-4 在售商品',
      category_id: category.id,
      price: 50,
      stock: 5,
      status: 'active'
    })
    expect(res.status).toBe(201)
    expect(res.body.data.status).toBe('active')

    const pub = await request(app).get('/api/products?page=1&pageSize=50')
    const names = (pub.body.data.products || []).map(p => p.name)
    expect(names).toContain('PS-4 在售商品')
  })

  it('PS-5 落库值与返回值一致（不是只在响应里"看起来"对）', async () => {
    const res = await create({
      name: 'PS-5 落库检查',
      category_id: category.id,
      price: 50,
      stock: 5,
      status: 'inactive'
    })
    expect(res.status).toBe(201)

    const { Product } = models()
    const row = await Product.findByPk(res.body.data.id)
    expect(row.status, '数据库里的值必须是 inactive').toBe('inactive')
  })
})
