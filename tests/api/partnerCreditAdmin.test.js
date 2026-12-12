/**
 * 合作方授信字段 —— 管理员后台记账（第 128 轮）
 * ==============================================
 *
 * ## 业务规则（用户拍板）
 *
 * 授信字段（credit_limit / credit_used / billing_cycle_days）自迁移建列以来
 * 一直是惰性的：没人写、没人读、没有 UI。本轮定死口径 ——
 * **只有管理员后台手工修改**（记账数字），不自动占用/释放、无下单超限拦截。
 *
 * ## 用例
 *
 *   CR-1 管理员 PUT 修改授信三字段 → 持久化
 *   CR-2 credit_used > credit_limit → 400（含"只改 used 用行上 limit 兜底"）
 *   CR-3 负数 / 非数字 / 超出 DECIMAL 上限 → 400
 *   CR-4 billing_cycle_days 非整数 / 越界（>365 / 负）→ 400
 *   CR-5 创建合作方时可以一并设授信；used 显式超限也 400
 *   CR-6 不传授信字段时**不触碰原值**（部分更新安全）
 *   CR-7 合作方自助接口不暴露授信写入（me 接口可读但无写入路径）
 */
import { describe, it, expect, beforeEach } from 'vitest'
import request from 'supertest'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestDataFactory } from '../factories/index.js'
import { TestHelpers } from '../helpers/test-helpers.js'

beforeEach(async () => { await TestDatabase.clearAllData() })

async function adminCtx () {
  const admin = await TestHelpers.createAdminUser({ role: 'super_admin' })
  return { token: TestHelpers.generateAdminToken(admin) }
}

describe('partnerCreditAdmin', () => {
  it('CR-1 管理员 PUT 修改授信三字段 → 持久化', async () => {
    const { token } = await adminCtx()
    const { Partner } = TestDatabase.getSequelize().models
    const p = await Partner.create(TestDataFactory.createPartner())

    const res = await request(app).put(`/api/admin/partners/${p.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ credit_limit: 50000, credit_used: 12000.5, billing_cycle_days: 30 })
    expect(res.status).toBe(200)

    const after = await Partner.findByPk(p.id)
    expect(parseFloat(after.credit_limit)).toBe(50000)
    expect(parseFloat(after.credit_used)).toBe(12000.5)
    expect(after.billing_cycle_days).toBe(30)
  })

  it('CR-2 used > limit → 400（含只改 used 时用行上 limit 兜底）', async () => {
    const { token } = await adminCtx()
    const { Partner } = TestDatabase.getSequelize().models
    const p = await Partner.create(TestDataFactory.createPartner({ credit_limit: 1000 }))

    // 同时改：used > limit
    const both = await request(app).put(`/api/admin/partners/${p.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ credit_limit: 100, credit_used: 200 })
    expect(both.status).toBe(400)
    expect(both.body.message).toMatch(/超过/)

    // 只改 used：行上 limit=1000，used=1001 应被拒
    const onlyUsed = await request(app).put(`/api/admin/partners/${p.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ credit_used: 1001 })
    expect(onlyUsed.status).toBe(400)
  })

  it('CR-3 负数 / 非数字 / 超上限 → 400', async () => {
    const { token } = await adminCtx()
    const { Partner } = TestDatabase.getSequelize().models
    const p = await Partner.create(TestDataFactory.createPartner())

    for (const bad of [-1, 'abc', 99999999999]) {
      const res = await request(app).put(`/api/admin/partners/${p.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ credit_limit: bad })
      expect(res.status, `credit_limit=${bad} 应被拒`).toBe(400)
    }
    const neg = await request(app).put(`/api/admin/partners/${p.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ credit_used: -5 })
    expect(neg.status).toBe(400)
  })

  it('CR-4 billing_cycle_days 非整数 / 越界 → 400', async () => {
    const { token } = await adminCtx()
    const { Partner } = TestDatabase.getSequelize().models
    const p = await Partner.create(TestDataFactory.createPartner())

    for (const bad of [1.5, -1, 366, 'x']) {
      const res = await request(app).put(`/api/admin/partners/${p.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ billing_cycle_days: bad })
      expect(res.status, `billing_cycle_days=${bad} 应被拒`).toBe(400)
    }
  })

  it('CR-5 创建时可一并设授信；used 显式超限也 400', async () => {
    const { token } = await adminCtx()
    const ok = await request(app).post('/api/admin/partners')
      .set('Authorization', `Bearer ${token}`)
      .send({
        login: 'credit_partner', password: 'pwd12345',
        credit_limit: 8000, credit_used: 500, billing_cycle_days: 14
      })
    expect(ok.status).toBe(201)
    expect(parseFloat(ok.body.data.credit_limit)).toBe(8000)

    const bad = await request(app).post('/api/admin/partners')
      .set('Authorization', `Bearer ${token}`)
      .send({ login: 'credit_bad', password: 'pwd12345', credit_limit: 100, credit_used: 200 })
    expect(bad.status).toBe(400)
  })

  it('CR-6 不传授信字段时不触碰原值', async () => {
    const { token } = await adminCtx()
    const { Partner } = TestDatabase.getSequelize().models
    const p = await Partner.create(TestDataFactory.createPartner({ credit_limit: 3000, billing_cycle_days: 7 }))

    const res = await request(app).put(`/api/admin/partners/${p.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ display_name: '只改名' })
    expect(res.status).toBe(200)

    const after = await Partner.findByPk(p.id)
    expect(parseFloat(after.credit_limit)).toBe(3000)
    expect(after.billing_cycle_days).toBe(7)
  })

  it('CR-7 合作方自助接口可读授信但无写入路径', async () => {
    const { Partner } = TestDatabase.getSequelize().models
    const p = await Partner.create(TestDataFactory.createPartner({
      credit_limit: 900,
      credit_used: 100.25,
      billing_cycle_days: 21
    }))

    const login = await request(app).post('/api/partner/login').send({ login: p.login, password: 'Abcd1234' })
    expect(login.status).toBe(200)
    const token = login.body.data.token

    const me = await request(app).get('/api/partner/me').set('Authorization', `Bearer ${token}`)
    expect(me.status).toBe(200)
    // 可读：合作方需要知道自己的额度与账期；DECIMAL 保持字符串，避免前端误当账务数字运算
    expect(me.body.data.credit_limit).toBe('900.00')
    expect(me.body.data.credit_used).toBe('100.25')
    expect(me.body.data.billing_cycle_days).toBe(21)
    expect(typeof me.body.data.credit_limit).toBe('string')
    expect(typeof me.body.data.credit_used).toBe('string')
    expect(typeof me.body.data.billing_cycle_days).toBe('number')

    // 无写入：/api/partner 域不存在授信更新端点 —— 用错误方法探测
    const probe = await request(app).put('/api/partner/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ credit_limit: 999999 })
    expect([403, 404, 405]).toContain(probe.status)
  })
})
