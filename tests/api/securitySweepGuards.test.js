import { describe, it, expect, afterEach, vi } from 'vitest'
import request from 'supertest'
import dns from 'node:dns/promises'
import http from 'node:http'
import { EventEmitter } from 'node:events'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestDataFactory } from '../factories/index.js'
import { TestHelpers } from '../helpers/test-helpers.js'
import { seedSystemConfigBaseline } from '../setup/test-baseline.js'
import { _clearResetFlagCacheForTests } from '@server/middlewares/passwordChangeGuard.js'
import { recordLoginFailure, getFailCount, _resetLoginGuardForTests, FAIL_THRESHOLD_VALUE } from '@server/middlewares/loginGuard.js'
import {
  createPasswordResetOtp,
  consumePasswordResetOtp,
  createPasswordResetLink
} from '@server/services/passwordResetService.js'
import { fetchRemoteImage } from '@server/utils/remoteImageFetcher.js'
import { _resetGuestOrderProtectionForTests } from '@server/middlewares/guestOrderGuard.js'

const models = () => TestDatabase.getSequelize().models

afterEach(() => {
  vi.restoreAllMocks()
})

async function setupVictimAndAttackerPhone (phoneLocal = '813557799') {
  await seedSystemConfigBaseline()
  const { Product, ProductCategory } = models()
  const cat = await ProductCategory.create({ name: 'sg-cat-' + phoneLocal, sort_order: 1 })
  const product = await Product.create(TestDataFactory.createProduct({ stock: 200, price: 100, category_id: cat.id }))
  const guestOrder = (opts = {}) => request(app).post('/api/orders').send({
    contact_name: '首单客户',
    contact_phone: `+66${phoneLocal}`,
    items: [{ product_id: product.id, quantity: 1 }],
    payment_method: 'cod',
    delivery_address: 'Victim Original Address',
    province: 'Bangkok',
    city: 'Pathum Wan',
    district: 'Pathum Wan',
    detail_address: 'Victim Road 1',
    ...opts
  })
  const first = await guestOrder()
  expect(first.status).toBe(201)
  const victimToken = first.body.data.token
  const victimUser = await models().User.findOne({ where: { phone: phoneLocal } })
  expect(victimUser).toBeTruthy()
  expect(victimUser.must_reset_password).toBe(true)
  return { product, victimToken, victimUser, guestOrder }
}

describe('安全扫面确认问题修复护栏', () => {
  it('SG-1 未认证游客复用账号不能清空该账号服务端购物车', async () => {
    const { victimUser, victimToken, product } = await setupVictimAndAttackerPhone('813557701')
    const addCart = await request(app).post('/api/cart').set('Authorization', `Bearer ${victimToken}`)
      .send({ product_id: product.id, quantity: 3 })
    expect([200, 201]).toContain(addCart.status)
    const before = await models().Cart.count({ where: { user_id: victimUser.id } })
    expect(before).toBeGreaterThan(0)

    const attack = await request(app).post('/api/orders').send({
      contact_name: '陌生人', contact_phone: '+66813557701',
      items: [{ product_id: product.id, quantity: 1 }], payment_method: 'cod',
      delivery_address: 'Attacker Address', detail_address: 'Attacker St 9',
      clear_cart: true
    })
    expect(attack.status).toBe(201)
    expect(attack.body.data.token).toBeFalsy()
    const after = await models().Cart.count({ where: { user_id: victimUser.id } })
    expect(after, '未认证请求不得清空账号既有购物车').toBe(before)
  })

  it('SG-2 未认证游客复用账号不能篡改默认地址、也不能往账号塞默认地址', async () => {
    const { victimUser } = await setupVictimAndAttackerPhone('813557702')
    const beforeDefault = await models().Address.findOne({ where: { user_id: victimUser.id, is_default: true } })
    expect(beforeDefault).toBeTruthy()
    const beforeCount = await models().Address.count({ where: { user_id: victimUser.id } })

    const attack = await request(app).post('/api/orders').send({
      contact_name: '陌生人', contact_phone: '+66813557702',
      items: [{ product_id: (await models().Product.findOne()).id, quantity: 1 }], payment_method: 'cod',
      delivery_address: 'Attacker Bangkok Address 888', province: 'Bangkok', city: 'Bangkok', district: 'Bangkok',
      detail_address: 'Attacker Poison Street 888'
    })
    expect(attack.status).toBe(201)
    const afterDefault = await models().Address.findOne({ where: { user_id: victimUser.id, is_default: true } })
    expect(afterDefault.id).toBe(beforeDefault.id)
    expect(afterDefault.full_address).not.toContain('Attacker Poison Street')
    expect(await models().Address.count({ where: { user_id: victimUser.id } }), '复用账号不应每次塞一条地址行').toBe(beforeCount)
  })

  it('SG-3 未认证游客单不能使用 user_coupon_id 盗券或用 address_id 读取他人地址', async () => {
    const { victimUser, product } = await setupVictimAndAttackerPhone('813557703')
    const { CouponTemplate, UserCoupon, Address } = models()
    const tpl = await CouponTemplate.create({
      name: '受害者的券', amount: 20, min_spend: 0, total: 10, per_user: 5, status: 'active'
    })
    const coupon = await UserCoupon.create({
      template_id: tpl.id, user_id: victimUser.id, code: 'CPVICTIM99', status: 'unused'
    })
    const victimAddr = await Address.findOne({ where: { user_id: victimUser.id } })

    const stealCoupon = await request(app).post('/api/orders').send({
      contact_name: '盗贼', contact_phone: '+66813557703', user_coupon_id: coupon.id,
      items: [{ product_id: product.id, quantity: 1 }], payment_method: 'cod', delivery_address: 'Thief House'
    })
    expect(stealCoupon.status, '未登录不能用他人抵扣券').toBe(400)
    await coupon.reload()
    expect(coupon.status).toBe('unused')

    await _resetGuestOrderProtectionForTests()
    const stealAddr = await request(app).post('/api/orders').send({
      contact_name: '盗贼', contact_phone: '+66813557703', address_id: victimAddr.id,
      items: [{ product_id: product.id, quantity: 1 }], payment_method: 'cod', delivery_address: 'placeholder'
    })
    expect(stealAddr.status, '未登录不能用他人 address_id').toBe(400)
    expect(JSON.stringify(stealAddr.body)).not.toContain(victimAddr.detail_address)
  })

  it('SG-4 强制改密守卫不能被大小写或双斜杠绕过', async () => {
    _clearResetFlagCacheForTests()
    const user = await models().User.create(await TestDataFactory.createUser({
      country_code: '+66', phone: '813557704', must_reset_password: true
    }))
    const token = TestHelpers.generateToken(user)
    for (const url of ['/api/users/PROFILE', '/api/auth/PROFILE', '/api/users//profile']) {
      const res = await request(app).put(url).set('Authorization', `Bearer ${token}`).send({ nickname: '绕过改密' })
      expect(res.status, `${url} 必须被强制改密守卫拦截`).toBe(403)
      expect(res.body.code).toBe('PASSWORD_CHANGE_REQUIRED')
    }
  })

  it('SG-5 OTP 并发 10 次消费同一正确码只能成功 1 次', async () => {
    const { devOtp } = await createPasswordResetOtp({ id: 77701 }, '+66', '800000091')
    const results = await Promise.all(
      Array.from({ length: 10 }, () => consumePasswordResetOtp('+66', '800000091', devOtp))
    )
    expect(results.filter(Boolean).length, '一次性 OTP 被并发消费了多次').toBe(1)
  })

  it('SG-6 OTP 连续猜错 5 次后作废，正确码也不能再使用', async () => {
    const { devOtp } = await createPasswordResetOtp({ id: 77702 }, '+66', '800000092')
    const wrong = devOtp === '000000' ? '111111' : '000000'
    for (let i = 0; i < 5; i++) {
      expect(await consumePasswordResetOtp('+66', '800000092', wrong)).toBeNull()
    }
    expect(await consumePasswordResetOtp('+66', '800000092', devOtp), '5 次错误后真实 OTP 必须作废').toBeNull()
  })

  it('SG-7 改密链接只保留最新一条；自助改密后未用链接立即失效；并发提交只能成功一次', async () => {
    const user = await models().User.create(await TestDataFactory.createUser({
      country_code: '+66', phone: '813557707', must_reset_password: false
    }))
    const token1 = await createPasswordResetLink(user)
    const token2 = await createPasswordResetLink(user)
    const r1 = await request(app).get('/api/users/password-reset-link').query({ token: token1 })
    expect(r1.body.data.valid, '生成新链接后旧链接必须作废').toBe(false)
    const r2 = await request(app).get('/api/users/password-reset-link').query({ token: token2 })
    expect(r2.body.data.valid).toBe(true)

    // 并发消费 token2：只能有 1 个请求成功改密
    const concurrent = await Promise.all(
      Array.from({ length: 6 }, (_, i) => request(app).post('/api/users/password-reset-link').send({
        token: token2, password: `Concurrent#Pass${i}`
      }))
    )
    expect(concurrent.filter(r => r.status === 200).length, '同一链接并发改密只能成功 1 次').toBe(1)

    // 再次发新链接后走正常自助改密，新链接也必须失效
    const token3 = await createPasswordResetLink(user)
    const winIndex = concurrent.findIndex(r => r.status === 200)
    const userAfterReset = await models().User.findByPk(user.id)
    const userToken = TestHelpers.generateToken(userAfterReset)
    const change = await request(app).put('/api/users/profile/password').set('Authorization', `Bearer ${userToken}`)
      .send({ old_password: `Concurrent#Pass${winIndex}`, new_password: 'SelfChanged#999' })
    expect(change.status).toBe(200)
    const afterChange = await request(app).get('/api/users/password-reset-link').query({ token: token3 })
    expect(afterChange.body.data.valid, '用户改密后旧改密链接不能继续有效').toBe(false)
  })

  it('SG-8 operator 不能铸积分、取消/标付订单、启停用户、发券，但保留履约状态操作', async () => {
    await seedSystemConfigBaseline()
    const operator = await TestHelpers.createAdminUser({ role: 'operator' })
    const opToken = TestHelpers.generateAdminToken(operator)
    const { User, Order } = models()
    const user = await User.create(await TestDataFactory.createUser())
    const order = await Order.create({
      order_no: 'SGOP' + Date.now(), user_id: user.id, total_amount: 100, total_amount_thb: 100,
      currency_code: 'THB', payment_method: 'cod', status: 'shipping',
      contact_name: 'U', contact_phone: '812345678', delivery_address: 'BKK', exchange_rate: 1
    })
    const pendingOrder = await Order.create({
      order_no: 'SGOPP' + Date.now(), user_id: user.id, total_amount: 100, total_amount_thb: 100,
      currency_code: 'THB', payment_method: 'online', status: 'pending',
      contact_name: 'U', contact_phone: '812345678', delivery_address: 'BKK', exchange_rate: 1
    })
    const auth = (req) => req.set('Authorization', `Bearer ${opToken}`)

    expect((await auth(request(app).post(`/api/admin/points/users/${user.id}/adjust`)).send({ delta: 1000000 })).status).toBe(403)
    expect((await auth(request(app).put(`/api/admin/orders/${order.id}/status`)).send({ status: 'cancelled' })).status).toBe(403)
    expect((await auth(request(app).put(`/api/admin/orders/${pendingOrder.id}/status`)).send({ status: 'paid' })).status).toBe(403)
    expect((await auth(request(app).post('/api/admin/orders/bulk/status')).send({ ids: [order.id], status: 'cancelled' })).status).toBe(403)
    expect((await auth(request(app).put(`/api/admin/users/${user.id}/status`)).send({ is_active: false })).status).toBe(403)
    expect((await auth(request(app).post('/api/admin/coupon-templates')).send({})).status).toBe(403)
    expect((await auth(request(app).post('/api/admin/coupons/grant')).send({})).status).toBe(403)
    expect((await auth(request(app).get('/api/admin/coupon-templates'))).status).toBe(200)

    // 日常履约（发货）仍允许 operator 执行
    const ship = await auth(request(app).put(`/api/admin/orders/${order.id}/status`)).send({ status: 'shipped', tracking_number: 'TH123456789' })
    expect(ship.status, `operator 正常发货不应被误拦：${ship.body?.message}`).toBe(200)
  })

  it('SG-9 非超管 admin 不能重置其他 admin 或自己的密码；超管重置他人后强制下次改密', async () => {
    const adminCaller = await TestHelpers.createAdminUser({ role: 'admin' })
    const adminToken = TestHelpers.generateAdminToken(adminCaller)
    const peer = await TestHelpers.createAdminUser({ role: 'admin' })
    const r1 = await request(app).put(`/api/admin/administrators/${peer.id}/reset-password`)
      .set('Authorization', `Bearer ${adminToken}`).send({ password: 'PeerTakeover#99' })
    expect(r1.status).toBe(403)
    const rSelf = await request(app).put(`/api/admin/administrators/${adminCaller.id}/reset-password`)
      .set('Authorization', `Bearer ${adminToken}`).send({ password: 'SelfBypass#99' })
    expect(rSelf.status, '重置他人接口不能用来跳过旧密码自改密').toBe(403)

    const sa = await TestHelpers.createAdminUser({ role: 'super_admin' })
    const saToken = TestHelpers.generateAdminToken(sa)
    const r2 = await request(app).put(`/api/admin/administrators/${peer.id}/reset-password`)
      .set('Authorization', `Bearer ${saToken}`).send({ password: 'SuperGiven#123' })
    expect(r2.status).toBe(200)
    await peer.reload()
    expect(peer.must_reset_password, '超管重置他人密码后必须要求本人改密').toBe(true)
  })

  it('SG-10 远程图片返回畸形 Location 只 reject，不抛未捕获异常崩进程', async () => {
    vi.spyOn(dns, 'lookup').mockResolvedValue([{ address: '93.184.216.34', family: 4 }])
    vi.spyOn(http, 'request').mockImplementation((opts, cb) => {
      const req = new EventEmitter()
      req.setTimeout = () => {}
      req.destroy = () => {}
      req.end = () => {
        const res = new EventEmitter()
        res.statusCode = 302
        res.headers = { location: 'http://[' }
        res.resume = () => {}
        setImmediate(() => cb(res))
      }
      return req
    })
    let uncaught = null
    const onUncaught = (err) => { uncaught = err }
    process.on('uncaughtExceptionMonitor', onUncaught)
    try {
      const outcome = await Promise.race([
        fetchRemoteImage('http://example.com/a.jpg').then(
          () => 'unexpected-resolve',
          () => 'rejected-cleanly'
        ),
        new Promise(r => setTimeout(r, 1500, 'hung-never-settled'))
      ])
      await new Promise(r => setTimeout(r, 50))
      expect(outcome, '畸形重定向要么让 Promise 悬挂（旧 bug），要么未 reject').toBe('rejected-cleanly')
      expect(uncaught, '畸形重定向抛进了 uncaughtException（线上会退出进程）').toBeNull()
    } finally {
      process.removeListener('uncaughtExceptionMonitor', onUncaught)
    }
  })

  it('SG-11 生产环境拒绝 env.example 里的 JWT 示例密钥启动', async () => {
    const { spawnSync } = await import('node:child_process')
    const script = "process.env.NODE_ENV='production'; process.env.JWT_SECRET='your-very-secure-jwt-secret-key-at-least-32-chars-long'; process.env.JWT_ADMIN_SECRET='your-very-secure-admin-jwt-secret-at-least-32-chars'; process.env.JWT_PARTNER_SECRET='your-very-secure-partner-jwt-secret-at-least-32-chars'; await import('./src/server/config/jwtSecret.js')"
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: process.cwd(), encoding: 'utf8' })
    expect(r.status, 'env.example 公开占位密钥竟然通过了生产校验').not.toBe(0)
  })

  it('SG-12 登录失败计数增加跨 IP 账号维度，并把 IPv6 聚到 /56 子网', async () => {
    _resetLoginGuardForTests()
    const victim = 'spray_target@example.com'
    for (let i = 1; i <= 10; i++) {
      await recordLoginFailure({ ip: `198.51.100.${i}` }, victim)
    }
    const fromNewIp = await getFailCount({ ip: '203.0.113.200' }, victim)
    expect(fromNewIp, '换 IP 后账号维度失败计数归零，可无限密码喷洒').toBeGreaterThanOrEqual(FAIL_THRESHOLD_VALUE)

    _resetLoginGuardForTests()
    const hex = ['::1', '::2', '::3', '::4', '::5', '::6']
    for (const suffix of hex.slice(0, FAIL_THRESHOLD_VALUE + 1)) {
      await recordLoginFailure({ ip: `2001:db8:1234:5678${suffix}` }, '')
    }
    const looseV6 = await getFailCount({ ip: '2001:db8:1234:5678::ffff' }, '')
    expect(looseV6, '同一 IPv6 子网换 /128 地址绕过失败计数').toBeGreaterThanOrEqual(FAIL_THRESHOLD_VALUE)
  })

  it('SG-13 管理端与合作方服务端登出递增 token_version，旧令牌立即失效', async () => {
    const admin = await TestHelpers.createAdminUser({ role: 'admin' })
    const adminToken = TestHelpers.generateAdminToken(admin)
    const beforeAdmin = await models().Administrator.findByPk(admin.id)
    const outAdmin = await request(app).post('/api/admin/logout').set('Authorization', `Bearer ${adminToken}`)
    expect(outAdmin.status).toBe(200)
    expect((await request(app).get('/api/admin/me').set('Authorization', `Bearer ${adminToken}`)).status).toBe(401)
    const afterAdmin = await models().Administrator.findByPk(admin.id)
    expect(Number(afterAdmin.token_version)).toBeGreaterThan(Number(beforeAdmin.token_version))

    const { partner, token: partnerToken } = await TestHelpers.createPartnerWithAddress()
    const outPartner = await request(app).post('/api/partner/logout').set('Authorization', `Bearer ${partnerToken}`)
    expect(outPartner.status).toBe(200)
    expect((await request(app).get('/api/partner/me').set('Authorization', `Bearer ${partnerToken}`)).status).toBe(401)
    await partner.reload()
    expect(Number(partner.token_version)).toBeGreaterThan(0)
  })
})
