import { describe, it, expect, vi } from 'vitest'
import request from 'supertest'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestDataFactory } from '../factories/index.js'
import { TestHelpers } from '../helpers/test-helpers.js'
import { sweepExpiredPendingOrders } from '@server/services/orderTimeoutService.js'
import { cleanupAbandonedGuestAccounts } from '@server/services/guestAccountCleanup.js'
import PaymentReconciliationRecord from '@server/models/PaymentReconciliationRecord.js'

const models = () => TestDatabase.getSequelize().models

async function makeRetailStaleOrder (overrides = {}) {
  const { User, Product, Order, OrderItem } = models()
  const user = await User.create(await TestDataFactory.createUser())
  const product = await Product.create(TestDataFactory.createProduct({ stock: 20, price: 100 }))
  await product.decrement('stock', { by: 1 })
  await product.reload()
  const order = await Order.create({
    order_no: `TSI${Date.now()}${Math.floor(Math.random() * 9999)}`,
    user_id: user.id,
    total_amount: 100,
    total_amount_thb: 100,
    currency_code: 'THB',
    payment_method: 'online',
    status: 'pending',
    contact_name: '超时客户',
    contact_phone: '812345678',
    delivery_address: 'Bangkok',
    exchange_rate: 1,
    created_at: new Date(Date.now() - 60 * 60 * 1000),
    ...overrides
  })
  await OrderItem.create({
    order_id: order.id,
    product_id: product.id,
    quantity: 1,
    price: 100,
    original_price: 100
  })
  return { order, product }
}

describe('超时清扫快照完整性与后台清理边界', () => {
  it('TS-1 历史零售订单地址超过 500 字时仍能写完整快照、回补库存并完成清扫', async () => {
    const longAddress = `Bangkok Pathum Wan ${'测试长街 88 号 '.repeat(60)}`
    expect(longAddress.length).toBeGreaterThan(500)
    const { order, product } = await makeRetailStaleOrder({ delivery_address: longAddress })
    const stockAfterOrder = product.stock

    const result = await sweepExpiredPendingOrders()

    expect(result.orders, '超 500 字的合法历史地址不得卡死清扫').toBe(1)
    expect(await models().Order.findByPk(order.id)).toBeNull()
    await product.reload()
    expect(product.stock).toBe(stockAfterOrder + 1)
    const rec = await PaymentReconciliationRecord.findOne({ where: { order_no: order.order_no } })
    expect(rec).toBeTruthy()
    expect(rec.delivery_address).toBe(longAddress)
  })

  it('TS-2 合作方拼接地址（姓名电话+省市区+detail）超 500 字时仍能写完整快照并回补库存', async () => {
    const { Partner, PartnerOrder, PartnerOrderItem, Product } = models()
    const partner = await Partner.create({
      login: 'tsi_partner',
      password: 'Partner#1234',
      display_name: 'TSI 合作方',
      account_kind: 'dealer',
      is_active: true
    })
    const product = await Product.create(TestDataFactory.createProduct({ stock: 30, price: 100 }))
    await product.decrement('stock', { by: 2 })
    await product.reload()
    const block = [
      'Somchai  +66 912345678',
      'Bangkok Pathum Wan Huai Khwang 10310',
      `  ${'Street No. 123 Building Floor 5  '.repeat(20)}`
    ].join('\n')
    expect(block.length).toBeGreaterThan(500)
    const order = await PartnerOrder.create({
      order_no: `TSIP${Date.now()}`,
      partner_id: partner.id,
      total_amount_thb: 200,
      currency_code: 'THB',
      payment_method: 'online',
      status: 'pending_payment',
      contact_name: 'Somchai',
      contact_phone: '+66912345678',
      delivery_address: block,
      created_at: new Date(Date.now() - 60 * 60 * 1000)
    })
    await PartnerOrderItem.create({
      partner_order_id: order.id,
      product_id: product.id,
      quantity: 2,
      base_unit_thb: 100,
      unit_price_thb: 100,
      line_total_thb: 200,
      partner_discount_percent_snapshot: 0,
      product_name_snapshot: product.name
    })

    const result = await sweepExpiredPendingOrders()

    expect(result.partnerOrders, '合作方长地址拼接后不得让清扫永久回滚').toBe(1)
    expect(await PartnerOrder.findByPk(order.id)).toBeNull()
    await product.reload()
    expect(product.stock).toBe(30)
    const rec = await PaymentReconciliationRecord.findOne({ where: { order_no: order.order_no } })
    expect(rec?.delivery_address).toBe(block)
  })

  it('TS-3 零售地址创建/更新超长 detail_address 返回 400 而不是写入 TEXT 后毒死清扫', async () => {
    const user = await models().User.create(await TestDataFactory.createUser())
    const token = TestHelpers.generateToken(user)
    const body = {
      contact_name: '测试人',
      contact_country_code: '+66',
      contact_phone: '812345678',
      province: 'Bangkok',
      city: 'Pathum Wan',
      district: 'Pathum Wan',
      postal_code: '10310',
      detail_address: '长'.repeat(600),
      is_default: true
    }
    const createRes = await request(app).post('/api/addresses').set('Authorization', `Bearer ${token}`).send(body)
    expect(createRes.status, `创建应 400，实际 ${createRes.status}: ${JSON.stringify(createRes.body)}`).toBe(400)

    const okCreate = await request(app).post('/api/addresses').set('Authorization', `Bearer ${token}`)
      .send({ ...body, detail_address: '正常街道 1 号' })
    expect(okCreate.status).toBeLessThan(300)
    const id = okCreate.body.data.id
    const updateRes = await request(app).put(`/api/addresses/${id}`).set('Authorization', `Bearer ${token}`).send(body)
    expect(updateRes.status, '更新也应拒绝超长地址').toBe(400)
  })

  it('TS-4 合作方地址 detail 超出拼接上限返回 400', async () => {
    const { Partner } = models()
    const partner = await Partner.create({
      login: 'tsi_addr_partner',
      password: 'Partner#1234',
      display_name: '地址合作方',
      is_active: true
    })
    const token = TestHelpers.generatePartnerToken
      ? TestHelpers.generatePartnerToken(partner)
      : (await import('jsonwebtoken')).default.sign(
        { partnerId: partner.id, login: partner.login, type: 'partner', tv: partner.token_version },
        process.env.JWT_PARTNER_SECRET,
        { algorithm: 'HS256' }
      )
    const res = await request(app).post('/api/partner/addresses').set('Authorization', `Bearer ${token}`).send({
      recipient_name: 'Tester',
      phone: '912345678',
      province: 'Bangkok',
      city: 'Bangkok',
      district: 'Watthana',
      detail: 'A'.repeat(600)
    })
    expect(res.status, `应 400，实际 ${res.status}: ${JSON.stringify(res.body)}`).toBe(400)

    const ok = await request(app).post('/api/partner/addresses').set('Authorization', `Bearer ${token}`).send({
      recipient_name: 'Tester', phone: '912345678', province: 'Bangkok', city: 'Bangkok',
      district: 'Watthana', detail: '正常详细地址 88 号'
    })
    expect(ok.status).toBe(201)
    const put = await request(app).put(`/api/partner/addresses/${ok.body.data.id}`)
      .set('Authorization', `Bearer ${token}`).send({ detail: 'B'.repeat(600) })
    expect(put.status, '合作方更新地址也不能写入超长 detail').toBe(400)
  })

  it('TS-5 重叠调用清扫时直接跳过重入，不重复扫描候选集', async () => {
    for (let i = 0; i < 4; i++) await makeRetailStaleOrder()
    const originalCreate = PaymentReconciliationRecord.create.bind(PaymentReconciliationRecord)
    const createSpy = vi.spyOn(PaymentReconciliationRecord, 'create').mockImplementation(async (...args) => {
      await new Promise(r => setTimeout(r, 150))
      return originalCreate(...args)
    })
    const findSpy = vi.spyOn(models().Order, 'findAll')
    try {
      const [r1, r2] = await Promise.all([
        sweepExpiredPendingOrders(),
        sweepExpiredPendingOrders()
      ])
      const onlineCandidateScans = findSpy.mock.calls
        .filter(([opts]) => opts?.where?.payment_method === 'online' && opts?.where?.status === 'pending')
        .length
      expect(onlineCandidateScans, '第二轮在上一轮未结束时不应再发起候选扫描').toBe(1)
      expect(r1.orders + r2.orders).toBe(4)
      expect(await models().Order.count()).toBe(0)
      expect(await PaymentReconciliationRecord.count()).toBe(4)
    } finally {
      createSpy.mockRestore()
      findSpy.mockRestore()
    }
  })

  it('TS-6 7 天前无订单空壳游客清理会同事务清子表，不留孤儿通知/地址也不被外键卡死', async () => {
    const { User, Address, UserCoupon, CouponTemplate, Notification, Order } = models()
    const old = new Date(Date.now() - 10 * 24 * 3600 * 1000)
    const guest = await User.create({
      ...(await TestDataFactory.createUser()),
      must_reset_password: true,
      created_at: old,
      updated_at: old
    })
    await Address.create({
      user_id: guest.id,
      province: 'Bangkok',
      city: 'Bangkok',
      district: 'Pathum Wan',
      detail_address: 'Old Guest Road 1',
      full_address: 'Bangkok Pathum Wan Old Guest Road 1',
      contact_name: 'Old Guest',
      contact_phone: '812345678',
      is_default: true
    })
    const tpl = await CouponTemplate.create({
      name: '清理测试券', amount: 10, min_spend: 0, total: null, per_user: 5, status: 'active'
    })
    await UserCoupon.create({
      template_id: tpl.id, user_id: guest.id, code: 'CPTESTGUEST1', status: 'unused'
    })
    await Notification.create({ user_id: guest.id, type: 'coupon', data: { title: 'gift' } })

    // 另一个有订单的账号绝不能被误删
    const active = await User.create({
      ...(await TestDataFactory.createUser()),
      must_reset_password: true,
      created_at: old,
      updated_at: old
    })
    await Order.create({
      order_no: `KEEP${Date.now()}`, user_id: active.id, total_amount: 100, total_amount_thb: 100,
      currency_code: 'THB', payment_method: 'cod', status: 'completed',
      contact_name: 'Keep', contact_phone: '812345678', delivery_address: 'BKK', exchange_rate: 1,
      created_at: old
    })

    const deleted = await cleanupAbandonedGuestAccounts({ olderThanDays: 7 })
    expect(deleted).toBe(1)
    expect(await User.findByPk(guest.id)).toBeNull()
    expect(await Address.count({ where: { user_id: guest.id } })).toBe(0)
    expect(await UserCoupon.count({ where: { user_id: guest.id } })).toBe(0)
    expect(await Notification.count({ where: { user_id: guest.id } })).toBe(0)
    expect(await User.findByPk(active.id), '有订单的用户不能删').toBeTruthy()
  })
})
