/**
 * 审计日志：明文凭据 / 批量截断 / 商品改前快照
 * ===============================================
 *
 * ## 背景
 *
 * operation_logs 的 new_data 原来记的是**响应体原样**。于是四条路由把
 * **能直接用的凭证**写进了审计表（保留期 730 天）：
 *
 *   - POST /api/admin/users/import     → created[].initialPassword（最多 500 条）
 *   - POST /api/admin/partners/import  → created[].initialPassword
 *   - PUT  /api/admin/users/:id/password → temporaryPassword
 *   - POST /api/admin/users/:id/password-reset-link → url（含一次性令牌）
 *
 * 生产已确认有 2 条落库。
 *
 * 同时批量截断护栏形同虚设：旧判定只认 `detail.items`，
 * 而真实列表响应用的是 users / orders / partners / jobs / created 这类键名。
 *
 * ## 用例
 *
 *   AC-1 导入用户：响应里有初始密码，操作日志里没有
 *   AC-2 导入合作方：同上
 *   AC-3 重置用户密码：响应里有临时密码，操作日志里没有
 *   AC-4 生成改密链接：响应里有 url（带令牌），操作日志里没有
 *   AC-5 含数组/大体量的响应 → 操作日志只记摘要
 *   AC-6 改商品 → 操作日志里能 diff 出改前/改后（product 进快照表）
 *   AC-7 库存调整 / 恢复商品 → 也要留痕
 */
import { describe, it, expect, beforeEach } from 'vitest'
import request from 'supertest'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestDataFactory } from '../factories/index.js'
import { TestHelpers } from '../helpers/test-helpers.js'
import { prepareAuditData, stripCredentials } from '@server/utils/auditData.js'

const models = () => TestDatabase.getSequelize().models

let adminToken

beforeEach(async () => {
  await TestDatabase.clearAllData()
  const admin = await TestHelpers.createAdminUser({ role: 'super_admin' })
  adminToken = TestHelpers.generateAdminToken(admin)
})

/** 操作日志是 setImmediate 异步写的，等它落库 */
async function waitForLog (action, timeoutMs = 3000) {
  const { OperationLog } = models()
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const row = await OperationLog.findOne({ where: { action }, order: [['id', 'DESC']] })
    if (row) return row
    await new Promise(r => setTimeout(r, 50))
  }
  return null
}

/**
 * 断言 new_data 里**没有任何凭证键**。
 *
 * 不只看值：键名本身也不能出现（审计表里出现 'initialPassword' 这个键
 * 就说明脱敏漏了 —— 哪怕值已经是空）。
 */
function expectNoCredentialKeys (newData) {
  const text = JSON.stringify(newData ?? {})
  for (const needle of ['initialpassword', 'temporarypassword', 'password', 'token', 'secret', 'credential', 'url', 'code']) {
    expect(text.toLowerCase(), `new_data 里出现了凭证键「${needle}」：${text}`).not.toContain(needle)
  }
}

describe('审计日志不含明文凭据', () => {
  it('AC-1 批量导入用户：响应带初始密码，操作日志里没有', async () => {
    const phone = '139' + String(Date.now()).slice(-8)
    const csv = `\uFEFFnickname,phone,country_code\n审计测试用户,${phone},+86`

    const res = await request(app)
      .post('/api/admin/users/import')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('dry_run', 'false')
      .attach('file', Buffer.from(csv, 'utf8'), {
        filename: 'users.csv',
        contentType: 'text/csv'
      })
    expect(res.status).toBe(200)
    // 响应体里确实带着初始密码（这正是要防的点）
    expect(res.body?.data?.created?.[0]?.initialPassword).toBeTruthy()

    const log = await waitForLog('import_users_csv')
    expect(log, '导入必须留操作日志').not.toBeNull()
    expectNoCredentialKeys(log.new_data)
    // 摘要里保留的是"做了什么"
    expect(log.new_data.createdCount).toBe(1)
  }, 30000)

  it('AC-2 批量导入合作方：响应带初始密码，操作日志里没有', async () => {
    const login = `audit_partner_${Date.now()}`
    const csv = `\uFEFFlogin,display_name,account_kind,discount_percent\n${login},审计测试商家,dealer,10`

    const res = await request(app)
      .post('/api/admin/partners/import')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('dry_run', 'false')
      .attach('file', Buffer.from(csv, 'utf8'), {
        filename: 'partners.csv',
        contentType: 'text/csv'
      })
    expect(res.status).toBe(200)
    expect(res.body?.data?.created?.[0]?.initialPassword).toBeTruthy()

    const log = await waitForLog('import_partners_csv')
    expect(log, '导入必须留操作日志').not.toBeNull()
    expectNoCredentialKeys(log.new_data)
    expect(log.new_data.createdCount).toBe(1)
  }, 30000)

  it('AC-3 重置用户密码：响应带临时密码，操作日志里没有', async () => {
    const { User } = models()
    const user = await User.create(await TestDataFactory.createUser({
      nickname: '待重置密码的用户',
      phone: '13900007777',
      country_code: '+86'
    }))

    const res = await request(app)
      .put(`/api/admin/users/${user.id}/password`)
      .set('Authorization', `Bearer ${adminToken}`)
    expect(res.status).toBe(200)
    expect(res.body?.data?.temporaryPassword).toBeTruthy()

    const log = await waitForLog('reset_user_password')
    expect(log, '重置密码必须留操作日志').not.toBeNull()
    expectNoCredentialKeys(log.new_data)
    expect(log.new_data.userId).toBe(Number(user.id))
  }, 30000)

  it('AC-4 生成一次性改密链接：响应带 url（内含令牌），操作日志里没有', async () => {
    const { User } = models()
    const user = await User.create(await TestDataFactory.createUser({
      nickname: '待生成改密链接的用户',
      phone: '13900006666',
      country_code: '+86'
    }))

    const res = await request(app)
      .post(`/api/admin/users/${user.id}/password-reset-link`)
      .set('Authorization', `Bearer ${adminToken}`)
    expect(res.status).toBe(200)
    expect(res.body?.data?.url).toContain('token=')

    const log = await waitForLog('create_user_password_reset_link')
    expect(log, '生成改密链接必须留操作日志').not.toBeNull()
    expectNoCredentialKeys(log.new_data)
    expect(log.new_data.userId).toBe(Number(user.id))
    expect(log.new_data.expiresInHours).toBe(24)
  }, 30000)

  it('AC-5 含数组或大体量的响应 → 只记摘要，不记明细', async () => {
    // 单测口径：数组字段 / 超阈值 → 摘要
    const withArray = prepareAuditData({ id: 1, users: [{ id: 1 }, { id: 2 }] })
    expect(withArray.truncated).toBe(true)
    expect(withArray.counts.users).toBe(2)
    expect(JSON.stringify(withArray)).not.toContain('"id":1')

    const huge = prepareAuditData({ id: 1, blob: 'x'.repeat(9 * 1024) })
    expect(huge.truncated).toBe(true)

    // 小体量、无数组 → 原样（但仍然脱敏）
    const small = prepareAuditData({ id: 7, name: '正常商品' })
    expect(small.truncated).toBeUndefined()
    expect(small.name).toBe('正常商品')

    // 凭证键一律剔掉（递归 + 数组逐项）
    const cleaned = stripCredentials({ id: 1, temporaryPassword: 'x', nested: [{ url: 'http://x?t=1' }] })
    expect(cleaned.temporaryPassword).toBeUndefined()
    expect(cleaned.nested[0].url).toBeUndefined()
    expect(cleaned.nested[0].id).toBeUndefined()
    expect(cleaned.id).toBe(1)
  })

  it('AC-6 改商品：操作日志里能 diff 出改前/改后', async () => {
    const { Product } = models()
    const product = await Product.create(TestDataFactory.createProduct({
      name: 'AC-6 原名', status: 'active', stock: 10
    }))

    const res = await request(app)
      .put(`/api/products/${product.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'inactive' })
    expect(res.status).toBe(200)

    const log = await waitForLog('update_product')
    expect(log, '改商品必须留操作日志').not.toBeNull()
    // product 进了快照表 → old_data 不再恒为 null
    expect(log.old_data, '商品写操作必须有改前快照').toBeTruthy()
    expect(log.old_data.name).toBe('AC-6 原名')
  }, 30000)

  it('AC-7 库存调整 / 恢复商品：也要留痕', async () => {
    const { Product } = models()
    const product = await Product.create(TestDataFactory.createProduct({
      name: 'AC-7 商品', status: 'active', stock: 10
    }))

    const res = await request(app)
      .post(`/api/products/${product.id}/stock`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ type: 'set', quantity: 42 })
    expect(res.status).toBe(200)

    const log = await waitForLog('adjust_product_stock')
    expect(log, '库存调整必须留操作日志').not.toBeNull()
    expect(log.old_data, '库存调整也要有改前快照').toBeTruthy()
    expect(Number(log.old_data.stock)).toBe(10)
  }, 30000)
})