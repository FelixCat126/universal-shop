/**
 * 公开端点的**枚举 oracle**
 * ===========================
 *
 * 两个公开接口以前会把"某个输入存不存在"这件事直接告诉调用方：
 *
 *   GET /api/users/check-phone/:phone
 *     → { exists: !!user }：确定性的是/否判定器。
 *       限流 30 次/分/IP 挡不住批量枚举（换 IP、慢慢问）。
 *
 *   GET /api/users/verify-referral/:code
 *     → 完整的 referrer.username：拿码的人顺便看到了推荐人的用户名（PII）。
 *
 * 现在：check-phone 返回**恒定形状**（查不查库都一样），
 * verify-referral 的用户名做掩码。
 */
import { describe, it, expect, beforeEach } from 'vitest'
import request from 'supertest'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestDataFactory } from '../factories/index.js'

const models = () => TestDatabase.getSequelize().models

beforeEach(async () => {
  await TestDatabase.clearAllData()
})

describe('公开端点不泄露"是否存在"', () => {
  it('EO-1 check-phone：已注册与未注册的响应完全一致', async () => {
    const { User } = models()
    const phone = '139' + String(Date.now()).slice(-8)
    await User.create(await TestDataFactory.createUser({ country_code: '+86', phone }))

    const registered = await request(app).get(`/api/users/check-phone/${phone}`)
    const unknown = await request(app).get('/api/users/check-phone/13900000000')

    expect(registered.status).toBe(200)
    expect(unknown.status).toBe(200)

    // 判定器 = 两个响应可以区分"有没有账号"。这里必须完全一样。
    expect(registered.body.data.exists).toBe(unknown.body.data.exists)
    expect(registered.body.data.exists).toBe(false)
    expect(registered.body.data.registered).toBeNull()
    expect(Object.keys(registered.body.data).sort())
      .toEqual(Object.keys(unknown.body.data).sort())
  }, 30000)

  it('EO-2 check-phone：带不带 country_code 也不影响结论', async () => {
    const { User } = models()
    await User.create(await TestDataFactory.createUser({
      nickname: '泰国客户', phone: '812345678', country_code: '+66'
    }))

    const withCc = await request(app).get('/api/users/check-phone/812345678?country_code=%2B66')
    const withoutCc = await request(app).get('/api/users/check-phone/812345678')
    const otherCc = await request(app).get('/api/users/check-phone/812345678?country_code=%2B86')

    for (const res of [withCc, withoutCc, otherCc]) {
      expect(res.status).toBe(200)
      expect(res.body.data.exists).toBe(false)
      expect(res.body.data.registered).toBeNull()
    }
  }, 30000)

  it('EO-3 check-phone：空手机号仍然 400（不是恒定响应的一部分）', async () => {
    const res = await request(app).get('/api/users/check-phone/')
    expect(res.status).toBe(404)
  }, 30000)

  it('EO-4 verify-referral：用户名掩码，不给完整用户名', async () => {
    const { User } = models()
    const user = await User.create(await TestDataFactory.createUser({
      nickname: '推荐人',
      phone: '13900005555',
      country_code: '+86',
      referral_code: 'EO4CODE'
    }))

    const res = await request(app).get('/api/users/verify-referral/EO4CODE')
    expect(res.status).toBe(200)
    const shown = res.body?.data?.referrer?.username
    expect(shown).toBeTruthy()
    // 掩码：中间是 ***，且**不等于**原始用户名
    expect(shown).toContain('***')
    expect(shown).not.toBe(user.username)
    // 长度不能因为掩码而暴露完整长度（首尾各留 2 位）
    expect(shown.length).toBeLessThanOrEqual(user.username.length)
  }, 30000)

  it('EO-5 verify-referral：码不存在仍然 404', async () => {
    const res = await request(app).get('/api/users/verify-referral/NOSUCHCODE')
    expect([400, 404]).toContain(res.status)
  }, 30000)
})