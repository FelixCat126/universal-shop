import { describe, it, expect, beforeEach } from 'vitest'
import request from 'supertest'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestDataFactory } from '../factories/index.js'
import { TestHelpers } from '../helpers/test-helpers.js'
import { seedSystemConfigBaseline } from '../setup/test-baseline.js'

const models = () => TestDatabase.getSequelize().models

let token
let user
let product

beforeEach(async () => {
  await TestDatabase.clearAllData()
  await seedSystemConfigBaseline()
  user = await models().User.create(await TestDataFactory.createUser())
  token = TestHelpers.generateToken(user)
  product = await models().Product.create(TestDataFactory.createProduct({ stock: 100, price: 100 }))
})

describe('零售订单幂等键内容一致性', () => {
  const body = (overrides = {}) => ({
    items: [{ product_id: product.id, quantity: 1 }],
    contact_name: '客户', contact_phone: '812345678', delivery_address: 'Address A',
    payment_method: 'online', client_order_key: 'IC-KEY-001',
    ...overrides
  })

  it('IC-1 同幂等键相同内容重试仍幂等返回原单', async () => {
    const r1 = await request(app).post('/api/orders').set('Authorization', `Bearer ${token}`).send(body())
    expect(r1.status).toBe(201)
    const r2 = await request(app).post('/api/orders').set('Authorization', `Bearer ${token}`).send(body())
    expect(r2.status).toBe(201)
    expect(r2.body.data.deduplicated).toBe(true)
    expect(r2.body.data.order.id).toBe(r1.body.data.order.id)
    expect(await models().Order.count({ where: { user_id: user.id } })).toBe(1)
  })

  it('IC-2 同幂等键但改了地址/支付方式/商品数量时返回 409 而不是静默拿旧单', async () => {
    const r1 = await request(app).post('/api/orders').set('Authorization', `Bearer ${token}`).send(body())
    expect(r1.status).toBe(201)

    for (const changed of [
      { delivery_address: 'Address B (changed)' },
      { payment_method: 'cod' },
      { items: [{ product_id: product.id, quantity: 2 }] }
    ]) {
      const r = await request(app).post('/api/orders').set('Authorization', `Bearer ${token}`).send(body(changed))
      expect(r.status, `改动 ${JSON.stringify(changed)} 不应返回旧订单`).toBe(409)
      expect(r.body.code).toBe('IDEMPOTENCY_KEY_REUSED')
    }
    expect(await models().Order.count({ where: { user_id: user.id } })).toBe(1)
  })

  it('IC-3 首单已买光库存后原样重试仍命中幂等返回 201 原单（不被库存预检拦截）', async () => {
    const oneStock = await models().Product.create(TestDataFactory.createProduct({ stock: 1, price: 100 }))
    const payload = body({
      items: [{ product_id: oneStock.id, quantity: 1 }],
      payment_method: 'online',
      client_order_key: 'IC-SOLDOUT-KEY'
    })
    const r1 = await request(app).post('/api/orders').set('Authorization', `Bearer ${token}`).send(payload)
    expect(r1.status).toBe(201)
    await oneStock.reload()
    expect(oneStock.stock).toBe(0)

    const retry = await request(app).post('/api/orders').set('Authorization', `Bearer ${token}`).send(payload)
    expect(retry.status, `库存已买光后的原样重试应返回原单而非 400：${retry.body?.message}`).toBe(201)
    expect(retry.body.data.deduplicated).toBe(true)
  })

  it('IC-4 首单已核销抵扣券后原样重试仍命中幂等返回 201 原单（不被券状态拦截）', async () => {
    const { CouponTemplate, UserCoupon } = models()
    const tpl = await CouponTemplate.create({ name: '幂等券', amount: 10, min_spend: 0, total: 5, per_user: 2, status: 'active' })
    const coupon = await UserCoupon.create({ template_id: tpl.id, user_id: user.id, code: 'CPIDEM01', status: 'unused' })
    const payload = body({
      payment_method: 'cod',
      user_coupon_id: coupon.id,
      client_order_key: 'IC-COUPON-KEY'
    })
    const r1 = await request(app).post('/api/orders').set('Authorization', `Bearer ${token}`).send(payload)
    expect(r1.status, `首单建单失败：${JSON.stringify(r1.body)}`).toBe(201)

    const retry = await request(app).post('/api/orders').set('Authorization', `Bearer ${token}`).send(payload)
    expect(retry.status, `券已核销后的原样重试应返回原单：${retry.body?.message}`).toBe(201)
    expect(retry.body.data.deduplicated).toBe(true)
  })
})
