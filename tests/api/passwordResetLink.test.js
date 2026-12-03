/**
 * 一次性改密链接的护栏（第 77 轮）
 * ========================================
 *
 * ## 为什么需要这条链路
 *
 * 客户忘记密码的自助重置依赖**短信通道**，线上没配 → `forgot-password` 503，
 * 客户**永远回不来**。运营只能"重置出临时密码、线下告知" ——
 * 但传达密码会被转发/截图 → 账号被接管。
 *
 * 链接里只有随机令牌，用户点开**自己设**密码。
 *
 * ## 安全性质（每一条都要能证伪）
 *
 *   · **一次性**：用过就失效
 *   · **限时**：24 小时过期
 *   · **不可伪造**：32 字节随机 secret，库里只存哈希
 *   · **不泄露密码**：链接里根本没有密码
 *   · **改密后旧会话全失效**（token_version 自增）
 *   · **弱密码拒绝**：策略校验与"重置密码"同款
 *   · **不能改别人的号**：令牌里的 userId 决定改哪个账号，secret 决定能不能改
 *
 * ## 用例
 *
 *   RL-1 生成链接 → 校验有效 → 改密成功 → 密码确实是新密码
 *   RL-2 同一链接**再用一次** → 失败（一次性）
 *   RL-3 令牌不存在 → 校验无效
 *   RL-4 弱密码 → 400，且**不改**原密码
 *   RL-5 改密后旧会话失效（token_version 自增）
 *   RL-6 非管理员不能生成链接
 *   RL-7 令牌里的 userId 与 secret 不匹配 → 失败（不能改别人的号）
 */
import { describe, it, expect, beforeEach } from 'vitest'
import request from 'supertest'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestHelpers } from '../helpers/test-helpers.js'
import bcrypt from 'bcrypt'

const models = () => TestDatabase.getSequelize().models

describe('一次性改密链接', () => {
  let adminToken
  let user

  beforeEach(async () => {
    await TestDatabase.clearAllData()
    const admin = await TestHelpers.createAdminUser({ role: 'admin' })
    adminToken = TestHelpers.generateAdminToken(admin)

    const { User } = models()
    user = await User.create({
      username: 'rl_user',
      nickname: 'RL 用户',
      phone: '668899001',
      country_code: '+66',
      // 传**明文**：模型 beforeCreate 钩子会自己哈希
      // （先哈希再传 → 会被哈希两次 → 之后 compare 原密码必然 false）
      password: 'OldPass123',
      is_active: true,
      token_version: 0
    })
  })

  const createLink = async (id = user.id) => {
    const res = await request(app)
      .post(`/api/admin/users/${id}/password-reset-link`)
      .set('Authorization', `Bearer ${adminToken}`)
    expect(res.status).toBe(200)
    expect(res.body.success).toBe(true)
    return res.body.data.url
  }

  const tokenOf = (url) => new URL(url).searchParams.get('token')

  const check = (token) =>
    request(app).get('/api/users/password-reset-link').query({ token })

  const submit = (token, password) =>
    request(app).post('/api/users/password-reset-link').send({ token, password })

  it('RL-1 生成链接 → 有效 → 改密成功 → 密码确实是新密码', async () => {
    const url = await createLink()
    const token = tokenOf(url)

    const chk = await check(token)
    expect(chk.status).toBe(200)
    expect(chk.body.data.valid).toBe(true)
    expect(chk.body.data.account).toBe('rl_user')

    const res = await submit(token, 'NewPass456')
    expect(res.status).toBe(200)
    expect(res.body.success).toBe(true)

    const { User } = models()
    const after = await User.findByPk(user.id)
    expect(await bcrypt.compare('NewPass456', after.password)).toBe(true)
    expect(await bcrypt.compare('OldPass123', after.password)).toBe(false)
    // 用户自己设的密码 → 不再强制改密
    expect(after.must_reset_password).toBe(false)
  })

  it('RL-2 同一链接再用一次 → 失败（一次性）', async () => {
    const token = tokenOf(await createLink())
    expect((await submit(token, 'NewPass456')).status).toBe(200)

    const again = await submit(token, 'AnotherPass789')
    expect(again.status, '链接用过就该失效').toBe(400)
    expect(again.body.success).toBe(false)

    // 第二次没有改动密码
    const { User } = models()
    const after = await User.findByPk(user.id)
    expect(await bcrypt.compare('NewPass456', after.password)).toBe(true)
  })

  it('RL-3 令牌不存在 / 格式不对 → 校验无效', async () => {
    expect((await check('999.secret')).body.data.valid).toBe(false)
    expect((await check('garbage')).body.data.valid).toBe(false)
    expect((await check('')).body.data.valid).toBe(false)
  })

  it('RL-4 弱密码 → 400，且不改原密码', async () => {
    const token = tokenOf(await createLink())
    const res = await submit(token, '123')
    expect(res.status).toBe(400)

    const { User } = models()
    const after = await User.findByPk(user.id)
    expect(await bcrypt.compare('OldPass123', after.password)).toBe(true)
  })

  it('RL-5 改密后旧会话全部失效（token_version 自增）', async () => {
    const { User } = models()
    const before = await User.findByPk(user.id)
    const tvBefore = before.token_version

    const token = tokenOf(await createLink())
    await submit(token, 'NewPass456')

    const after = await User.findByPk(user.id)
    expect(Number(after.token_version)).toBeGreaterThan(Number(tvBefore))
  })

  it('RL-6 非管理员不能生成链接', async () => {
    const operator = await TestHelpers.createAdminUser({ role: 'operator' })
    const opToken = TestHelpers.generateAdminToken(operator)
    const res = await request(app)
      .post(`/api/admin/users/${user.id}/password-reset-link`)
      .set('Authorization', `Bearer ${opToken}`)
    expect(res.status).toBeGreaterThanOrEqual(400)
  })

  it('RL-7 令牌里的 userId 与 secret 不匹配 → 失败（不能改别人的号）', async () => {
    const token = tokenOf(await createLink())
    const [, secret] = token.split('.')
    // 换成别人的 userId，但 secret 还是原来那个 → 应失败
    const forged = `${user.id + 1}.${secret}`
    const res = await submit(forged, 'NewPass456')
    expect(res.status).toBe(400)

    const { User } = models()
    const after = await User.findByPk(user.id)
    expect(await bcrypt.compare('OldPass123', after.password)).toBe(true)
  })
})
