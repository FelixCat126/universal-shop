/**
 * 后端并发与运维边角护栏（原遗留 M2 / M4 / L2 / L3 / 导出目录）：
 *   CL-1 批量取消跨订单预锁：按 id ASC 一次性预锁 Product，且在逐单回补写之前完成
 *   CL-2 用户 CSV 导入：按用户 id ASC 预锁；40P01 死锁交给外层整批重试而不是吞进 failed
 *   CL-3 组合包组件存在性校验 findMissingProductIds 在同一事务内执行
 *   CL-4 statsCache 模型写钩子：提交前不清缓存、真实 commit 后才清、回滚不清缓存
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import request from 'supertest'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestHelpers } from '../helpers/test-helpers.js'
import { importUserCsv } from '@server/services/userCsvService.js'
import * as statsCache from '@server/utils/statsCache.js'

const models = () => TestDatabase.getSequelize().models

afterEach(() => {
  vi.restoreAllMocks()
  process.env.STATS_CACHE_ENABLED = '0'
  statsCache.invalidateStatsCaches('all')
})

async function createUser (suffix) {
  const { User } = models()
  return User.create({
    username: `cl_${suffix}_${Date.now()}_${Math.floor(Math.random() * 999)}`,
    nickname: 'nick-' + suffix,
    country_code: '+86',
    phone: '139' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'),
    password: 'Abcd1234',
    is_active: true
  })
}

async function makePaidOrderForProduct (user, product, tag) {
  const { Order, OrderItem } = models()
  const o = await Order.create({
    order_no: `CL${Date.now()}${tag}${Math.floor(Math.random() * 100)}`,
    user_id: user.id,
    total_amount: 100,
    total_amount_thb: 100,
    currency_code: 'THB',
    payment_method: 'cod',
    status: 'paid',
    contact_name: 'c',
    contact_phone: '13800138000',
    delivery_address: 'A',
    exchange_rate: 1
  })
  await OrderItem.create({
    order_id: o.id,
    product_id: product.id,
    quantity: 1,
    price: 100,
    original_price: 100,
    product_name_zh: product.name,
    line_total: 100
  })
  return o
}

describe('后端并发与运维边角修复护栏', () => {
  it('CL-1 批量取消先按 id ASC 预锁全部商品再逐单回补，库存仍正确回补', async () => {
    const { Product } = models()
    const admin = await TestHelpers.createAdminUser({ role: 'super_admin' })
    const token = TestHelpers.generateAdminToken(admin)
    const user = await createUser('bulk')

    // pHigh 的 id 大于 pLow；订单 1 用 pHigh、订单 2 用 pLow：
    // 逐单按 order.id 顺序处理就会先锁大 id 商品再锁小 id 商品（逆序），预锁必须一次按 id ASC 拿齐。
    const pLow = await Product.create({ name: 'p-low', price: 100, stock: 0, status: 'active' })
    const pHigh = await Product.create({ name: 'p-high', price: 100, stock: 0, status: 'active' })
    const o1 = await makePaidOrderForProduct(user, pHigh, 'a')
    const o2 = await makePaidOrderForProduct(user, pLow, 'b')

    const findSpy = vi.spyOn(Product, 'findAll')
    const { UserPointBalance } = models()
    const balanceFindSpy = vi.spyOn(UserPointBalance, 'findAll')
    const updateSpy = vi.spyOn(Product, 'update')

    const res = await request(app)
      .post('/api/admin/orders/bulk/status')
      .set('Authorization', `Bearer ${token}`)
      .send({ ids: [o1.id, o2.id], status: 'cancelled' })
    expect(res.status, JSON.stringify(res.body)).toBe(200)

    // 预锁特征：Product.findAll 且 lock + paranoid:false（回补走 Product.update，不会误匹配）
    const lockCallIdx = findSpy.mock.calls.findIndex(([opts]) => opts?.lock && opts?.paranoid === false)
    expect(lockCallIdx, '未找到跨订单 Product 预锁查询').toBeGreaterThanOrEqual(0)
    const lockOpts = findSpy.mock.calls[lockCallIdx][0]
    expect(lockOpts.order).toEqual([['id', 'ASC']])
    expect(lockOpts.transaction).toBeDefined()

    const preLockOrder = findSpy.mock.invocationCallOrder[lockCallIdx]
    // 契约守护：余额行不得在此预锁（LO-2：余额只在回补积分时按单 FOR UPDATE）
    expect(balanceFindSpy.mock.calls.filter(([opts]) => opts?.lock).length).toBe(0)
    expect(updateSpy.mock.invocationCallOrder.length).toBeGreaterThan(0)
    for (const ord of updateSpy.mock.invocationCallOrder) {
      expect(preLockOrder, '预锁必须早于所有逐单库存回补写').toBeLessThan(ord)
    }

    expect(Number((await Product.findByPk(pLow.id)).stock)).toBe(1)
    expect(Number((await Product.findByPk(pHigh.id)).stock)).toBe(1)
  })

  it('CL-2 用户 CSV 导入按 id 升序预锁，40P01 触发整批重试且不当作行失败吞掉', async () => {
    const u1 = await createUser('a')
    const u2 = await createUser('b')
    // CSV 行序故意倒序（id 大的在前）
    const csv = [
      'id,nickname,phone,country_code',
      `${u2.id},NewNickB,${u2.phone},+86`,
      `${u1.id},NewNickA,${u1.phone},+86`
    ].join('\r\n')
    const buf = Buffer.from('﻿' + csv, 'utf8')

    const { User } = models()
    const findSpy = vi.spyOn(User, 'findAll')
    const origUpdate = User.update.bind(User)
    let threwOnce = false
    const updateSpy = vi.spyOn(User, 'update').mockImplementation(async (...args) => {
      if (!threwOnce) {
        threwOnce = true
        throw Object.assign(new Error('simulated 40P01 deadlock'), { parent: { code: '40P01' } })
      }
      return origUpdate(...args)
    })

    const result = await importUserCsv(buf, { mode: 'skip' })
    expect(threwOnce).toBe(true)
    expect(updateSpy.mock.calls.length, '死锁后应整批重试并再次调用 User.update').toBeGreaterThanOrEqual(3)
    expect(result.failedCount, '40P01 不应被当成行数据失败写进 failed').toBe(0)
    expect(result.failed).toEqual([])
    expect(result.updatedCount).toBe(2)
    expect((await User.findByPk(u1.id)).nickname).toBe('NewNickA')
    expect((await User.findByPk(u2.id)).nickname).toBe('NewNickB')

    const lockCalls = findSpy.mock.calls.filter(([opts]) => opts?.lock)
    expect(lockCalls.length).toBeGreaterThanOrEqual(1)
    expect(lockCalls[0][0].order).toEqual([['id', 'ASC']])
  })

  it('CL-3 组合包创建时组件商品存在性校验在同一事务内查询', async () => {
    const { Product } = models()
    const admin = await TestHelpers.createAdminUser({ role: 'super_admin' })
    const token = TestHelpers.generateAdminToken(admin)
    const p = await Product.create({ name: 'b-item', price: 50, stock: 10, status: 'active' })

    const spy = vi.spyOn(Product, 'findAll')
    const res = await request(app)
      .post('/api/admin/bundles')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'b-tx-test',
        price: 80,
        status: 'active',
        items: [{ product_id: p.id, quantity: 2 }]
      })
    expect([200, 201]).toContain(res.status)

    // findMissingProductIds：attributes 只取 ['id']、where.id 为数组
    const call = spy.mock.calls.find(([opts]) =>
      Array.isArray(opts?.where?.id) && Array.isArray(opts?.attributes) && opts.attributes.join(',') === 'id'
    )
    expect(call, '未捕获到 findMissingProductIds 的查询').toBeTruthy()
    expect(call[0].transaction, '组件存在性查询必须传 transaction').toBeDefined()
  })

  it('CL-4 statsCache 在事务提交前不清缓存、commit resolve 后才清、rollback 不清', async () => {
    process.env.STATS_CACHE_ENABLED = '1'
    statsCache.invalidateStatsCaches('all')
    const { User } = models()
    const u = await createUser('cache')

    // 1) 事务提交前不能清，commit resolve 后必须清
    statsCache.setCachedOverview({ tag: 'before-commit' })
    statsCache.setCachedComprehensive('ck', { v: 'before-commit' })
    const tx = await User.sequelize.transaction()
    await User.update({ nickname: 'cache-tx' }, { where: { id: u.id }, transaction: tx })
    expect(statsCache.getCachedOverview('overview'), '提交前清缓存会让并发读把旧值回填进缓存').toEqual({ tag: 'before-commit' })
    expect(statsCache.getCachedComprehensive('ck')).toEqual({ v: 'before-commit' })

    await tx.commit()
    expect(statsCache.getCachedOverview('overview')).toBeUndefined()
    expect(statsCache.getCachedComprehensive('ck')).toBeNull()

    // 2) 回滚时缓存里旧值仍有效，不应被清掉
    statsCache.setCachedOverview({ tag: 'keep-on-rollback' })
    const tx2 = await User.sequelize.transaction()
    await User.update({ nickname: 'cache-rb' }, { where: { id: u.id }, transaction: tx2 })
    await tx2.rollback()
    expect(statsCache.getCachedOverview('overview')).toEqual({ tag: 'keep-on-rollback' })
    expect((await User.findByPk(u.id)).nickname).toBe('cache-tx')
  })
})
