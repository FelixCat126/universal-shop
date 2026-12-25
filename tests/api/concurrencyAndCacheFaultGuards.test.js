import { describe, it, expect, afterEach, vi } from 'vitest'
import request from 'supertest'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestDataFactory } from '../factories/index.js'
import { TestHelpers } from '../helpers/test-helpers.js'
import { seedSystemConfigBaseline } from '../setup/test-baseline.js'
import { createMemoryStore } from '@server/utils/sharedState.js'
import { clearResponseCache } from '@server/utils/responseCache.js'
import { invalidateAuthCache } from '@server/middlewares/authMiddleware.js'
import { grantPurchasePoints } from '@server/services/pointsService.js'
import { cleanupAbandonedGuestAccounts } from '@server/services/guestAccountCleanup.js'

const models = () => TestDatabase.getSequelize().models
const memProto = Object.getPrototypeOf(createMemoryStore('proto-probe'))

afterEach(() => {
  vi.restoreAllMocks()
})

async function makeUserWithAddress (suffix = '1') {
  const { User, Address } = models()
  const user = await User.create(await TestDataFactory.createUser({
    country_code: '+66',
    phone: '81234' + String(1000 + Number(suffix)).slice(-4),
    must_reset_password: false
  }))
  const addr = await Address.create({
    user_id: user.id,
    province: 'Bangkok',
    city: 'Pathum Wan',
    district: 'Pathum Wan',
    detail_address: 'Test Road ' + suffix,
    full_address: 'Bangkok Pathum Wan Pathum Wan Test Road ' + suffix,
    contact_name: 'Tester ' + suffix,
    contact_phone: '812345678',
    is_default: suffix === '1'
  })
  return { user, addr, token: TestHelpers.generateToken(user) }
}

describe('连接池、锁顺序与 Redis/缓存故障隔离护栏', () => {
  it('CF-1 内存共享存储窗口过期后计数正常重置并继续累加（不永久停在 1）', async () => {
    const store = createMemoryStore('window-expiry-test')
    expect(await store.increment('k', 30)).toBe(1)
    await new Promise(r => setTimeout(r, 50))
    expect(await store.increment('k', 30), '过期后的第一次递增应为新窗口的 1').toBe(1)
    expect(await store.increment('k', 30), '新窗口内第二次递增必须变成 2').toBe(2)
  })

  it('CF-2 地址更新/设默认/删除查询都绑定当前事务连接，不另借池连接', async () => {
    const { user, addr, token } = await makeUserWithAddress('2')
    const { Address } = models()
    const addr2 = await Address.create({
      user_id: user.id, province: 'Bangkok', city: 'Pathum Wan', district: 'Pathum Wan',
      detail_address: 'Road 2', full_address: 'Bangkok Pathum Wan Pathum Wan Road 2',
      contact_name: 'Tester 2', contact_phone: '812345678', is_default: false
    })
    const addr3 = await Address.create({
      user_id: user.id, province: 'Bangkok', city: 'Pathum Wan', district: 'Pathum Wan',
      detail_address: 'Road 3', full_address: 'Bangkok Pathum Wan Pathum Wan Road 3',
      contact_name: 'Tester 3', contact_phone: '812345678', is_default: false
    })
    const spy = vi.spyOn(Address, 'findOne')
    const body = {
      contact_name: 'Tester 2', contact_country_code: '+66', contact_phone: '812345678',
      province: 'Bangkok', city: 'Pathum Wan', district: 'Pathum Wan',
      detail_address: 'Updated Road 2', postal_code: '10310', is_default: false
    }
    await request(app).put(`/api/addresses/${addr2.id}`).set('Authorization', `Bearer ${token}`).send(body).expect(200)
    await request(app).put(`/api/addresses/${addr3.id}/default`).set('Authorization', `Bearer ${token}`).expect(200)
    await request(app).delete(`/api/addresses/${addr.id}`).set('Authorization', `Bearer ${token}`).expect(200)

    const unbound = spy.mock.calls.filter(([opts]) => opts?.where?.user_id === user.id && !opts?.transaction)
    expect(unbound.length, `${unbound.length} 次 Address.findOne 未传 transaction，会在持锁时另借池连接`).toBe(0)
  })

  it('CF-3 售后审核先锁 Order 再锁 AfterSale，且资源回补按 Product → UserCoupon → Balance 加锁', async () => {
    await seedSystemConfigBaseline()
    const user = await models().User.create(await TestDataFactory.createUser({
      country_code: '+86', phone: TestHelpers.generatePhoneNumber('+86')
    }))
    const { Product, ProductCategory, AfterSale, Order, UserCoupon, UserPointBalance } = models()
    const cat = await ProductCategory.create({ name: 'lock-cat', sort_order: 1 })
    const product = await Product.create(TestDataFactory.createProduct({ stock: 10, price: 100, category_id: cat.id }))
    const token = TestHelpers.generateToken(user)
    const admin = await TestHelpers.createAdminUser({ role: 'admin' })
    const adminToken = TestHelpers.generateAdminToken(admin)

    const origProductUpdate = Product.update.bind(Product)
    const origCouponUpdate = UserCoupon.update.bind(UserCoupon)
    const origBalanceFind = UserPointBalance.findOne.bind(UserPointBalance)

    // 用第二笔未发购物积分的单（模拟无 earn 或余额充足）走 approved 路径测资源加锁顺序
    const makeOrderAndAfterSale = async (type = 'refund') => {
      const created = await request(app).post('/api/orders').set('Authorization', `Bearer ${token}`).send({
        items: [{ product_id: product.id, quantity: 1 }], contact_name: 'X', contact_phone: '13800000001',
        delivery_address: 'A', payment_method: 'cod'
      })
      expect(created.status).toBe(201)
      const orderId = created.body.data.order.id
      const apply = await request(app).post(`/api/orders/${orderId}/after-sales`).set('Authorization', `Bearer ${token}`)
        .send({ type, reason: '测试锁序' })
      expect(apply.status).toBe(201)
      return { orderId, afterSaleId: apply.body.data.id }
    }

    const lockOrder = []
    const origAsFind = AfterSale.findByPk.bind(AfterSale)
    const origOrdFind = Order.findByPk.bind(Order)
    vi.spyOn(AfterSale, 'findByPk').mockImplementation(async (id, opts) => {
      if (opts?.lock) lockOrder.push('AfterSale')
      return origAsFind(id, opts)
    })
    vi.spyOn(Order, 'findByPk').mockImplementation(async (id, opts) => {
      if (opts?.lock) lockOrder.push('Order')
      return origOrdFind(id, opts)
    })

    const first = await makeOrderAndAfterSale()
    const r1 = await request(app).put(`/api/admin/after-sales/${first.afterSaleId}/status`)
      .set('Authorization', `Bearer ${adminToken}`).send({ status: 'rejected', admin_note: '审核拒绝' })
    expect(r1.status).toBe(200)
    expect(lockOrder[0]).toBe('Order')
    expect(lockOrder.indexOf('Order')).toBeLessThan(lockOrder.indexOf('AfterSale'))

    // approved 退款：检查 Product → UserCoupon → UserPointBalance 行锁先后顺序
    lockOrder.length = 0
    vi.restoreAllMocks()
    const assetSeq = []
    vi.spyOn(Product, 'update').mockImplementation(async (vals, opts) => {
      if (opts?.transaction && vals?.stock) assetSeq.push('Product')
      return origProductUpdate(vals, opts)
    })
    vi.spyOn(UserCoupon, 'update').mockImplementation(async (vals, opts) => {
      if (opts?.transaction) assetSeq.push('UserCoupon')
      return origCouponUpdate(vals, opts)
    })
    vi.spyOn(UserPointBalance, 'findOne').mockImplementation(async (opts) => {
      if (opts?.lock) assetSeq.push('Balance')
      return origBalanceFind(opts)
    })
    const second = await makeOrderAndAfterSale('return')
    await request(app).put(`/api/admin/after-sales/${second.afterSaleId}/status`)
      .set('Authorization', `Bearer ${adminToken}`).send({ status: 'approved', admin_note: 'ok' }).expect(200)
    assetSeq.length = 0 // 只看确认收货回补资源阶段的加锁顺序
    await request(app).put(`/api/admin/after-sales/${second.afterSaleId}/status`)
      .set('Authorization', `Bearer ${adminToken}`).send({ status: 'received', admin_note: '已收到货' }).expect(200)
    expect(assetSeq[0], '审核资源回补第一个行锁必须是 Product').toBe('Product')
    const balanceIdx = assetSeq.indexOf('Balance')
    if (balanceIdx !== -1) {
      expect(balanceIdx).toBeGreaterThan(assetSeq.indexOf('Product'))
      expect(balanceIdx).toBeGreaterThan(assetSeq.indexOf('UserCoupon'))
    }
  })

  it('CF-4 积分发放事务 COMMIT 语句本身失败时不发送积分通知', async () => {
    const sequelize = TestDatabase.getSequelize()
    const { User, Notification } = sequelize.models
    const user = await User.create(await TestDataFactory.createUser())
    const tx = await sequelize.transaction()
    try {
      await grantPurchasePoints(user.id, null, 6, { transaction: tx })
      // Sequelize 6.37 在 commit 的 finally 中执行 afterCommit 钩子：模拟底层 COMMIT 失败
      const qi = sequelize.dialect.queryInterface
      vi.spyOn(qi, 'commitTransaction').mockRejectedValueOnce(new Error('simulated COMMIT network failure'))
      await expect(tx.commit()).rejects.toThrow('simulated COMMIT network failure')
      expect(await Notification.count(), 'COMMIT 失败的事务不得发送积分到账通知').toBe(0)
    } finally {
      if (!tx.finished) await tx.rollback().catch(() => {})
    }
  })

  it('CF-5a 用户状态缓存读取抛错时鉴权回源数据库，不把合法用户踢成 401', async () => {
    const { token } = await makeUserWithAddress('5')
    const origGet = memProto.get
    vi.spyOn(memProto, 'get').mockImplementation(function (key) {
      if (this.namespace === 'user-status') return Promise.reject(new Error('redis down'))
      return origGet.apply(this, [key])
    })
    const res = await request(app).get('/api/users/points/balance').set('Authorization', `Bearer ${token}`)
    expect(res.status, '缓存故障不应误报 401').toBe(200)
  })

  it('CF-5b 改密时缓存清理异常不阻断，密码与 token_version 同步生效', async () => {
    const { user, token } = await makeUserWithAddress('6')
    const origDelete = memProto.delete
    vi.spyOn(memProto, 'delete').mockImplementation(function (key) {
      if (this.namespace === 'must-reset-password' || this.namespace === 'user-status') {
        return Promise.reject(new Error('redis delete failed'))
      }
      return origDelete.apply(this, [key])
    })
    const res = await request(app).put('/api/users/profile/password')
      .set('Authorization', `Bearer ${token}`)
      .send({ old_password: 'Abcd1234', new_password: 'BrandNewPass#2026' })
    expect(res.status, `改密应成功，实际 ${res.status}: ${JSON.stringify(res.body)}`).toBe(200)
    const refreshed = await models().User.findByPk(user.id)
    expect(Number(refreshed.token_version)).toBeGreaterThan(0)
    const oldTokenCheck = await request(app).get('/api/users/points/balance').set('Authorization', `Bearer ${token}`)
    expect(oldTokenCheck.status, '改密后旧 token 必须失效').toBe(401)
  })

  it('CF-5c clearResponseCache 与 invalidateAuthCache 在缓存故障时永不 reject', async () => {
    vi.spyOn(memProto, 'clear').mockImplementation(function () {
      if (this.namespace === 'http-cache') return Promise.reject(new Error('redis scan failed'))
      return Promise.resolve()
    })
    await expect(clearResponseCache()).resolves.not.toThrow()

    vi.restoreAllMocks()
    vi.spyOn(memProto, 'delete').mockRejectedValue(new Error('redis del failed'))
    await expect(invalidateAuthCache(123)).resolves.not.toThrow()
  })

  it('CF-6 系统配置写入遇缓存清理异常不产生 unhandledRejection 杀进程', async () => {
    let unhandled = 0
    const onUnhandled = () => { unhandled++ }
    process.on('unhandledRejection', onUnhandled)
    const admin = await TestHelpers.createAdminUser({ role: 'super_admin' })
    const adminToken = TestHelpers.generateAdminToken(admin)
    const origClear = memProto.clear
    vi.spyOn(memProto, 'clear').mockImplementation(function () {
      if (this.namespace === 'http-cache') return Promise.reject(new Error('redis down'))
      return origClear.apply(this, [])
    })
    try {
      const res = await request(app).post('/api/system-config').set('Authorization', `Bearer ${adminToken}`)
        .send({ key: 'currency_unit', value: 'USD' })
      await new Promise(r => setTimeout(r, 80))
      expect(res.status, '缓存异常不能导致写接口失败或进程级 unhandledRejection').toBeLessThan(500)
      expect(unhandled, '出现未处理的 Promise 拒绝').toBe(0)
    } finally {
      process.removeListener('unhandledRejection', onUnhandled)
    }
  })

  it('CF-7 空壳游客清理处理 0 余额积分行，且不删除仍有正积分的账号', async () => {
    const { User, UserPointBalance } = models()
    const old = new Date(Date.now() - 10 * 24 * 3600 * 1000)
    const zeroUser = await User.create({ ...(await TestDataFactory.createUser()), must_reset_password: true, created_at: old, updated_at: old })
    await UserPointBalance.create({ user_id: zeroUser.id, balance: 0 })
    const richUser = await User.create({ ...(await TestDataFactory.createUser()), must_reset_password: true, created_at: old, updated_at: old })
    await UserPointBalance.create({ user_id: richUser.id, balance: 88 })

    const deleted = await cleanupAbandonedGuestAccounts({ olderThanDays: 7 })
    expect(deleted).toBe(1)
    expect(await User.findByPk(zeroUser.id)).toBeNull()
    expect(await UserPointBalance.count({ where: { user_id: zeroUser.id } })).toBe(0)
    expect(await User.findByPk(richUser.id), '仍有正积分的账号不能被当空壳清掉').toBeTruthy()
  })
})
