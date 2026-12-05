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
 * 凭证键名（归一化后判定）。
 *
 * ⚠️ 这里**独立**实现一份，**不复用**服务端的 isSensitiveKey ——
 * 用被测函数验证被测函数等于没验证。
 */
const CREDENTIAL_KEY_EXACT = new Set([
  'password', 'passwd', 'token', 'secret', 'credential', 'apikey', 'privatekey', 'otp',
  'initialpassword', 'temporarypassword',
  'resetcode', 'verificationcode', 'smscode', 'verifycode',
  'captchaanswer', 'captchatoken'
])
const CREDENTIAL_KEY_SUFFIX = [
  'password', 'passwd', 'token', 'secret', 'credential', 'apikey', 'privatekey', 'otp',
  'resetcode', 'verificationcode'
]
const CREDENTIAL_KEY_PREFIX = [
  'password', 'resettoken', 'accesstoken', 'refreshtoken', 'authtoken',
  'apitoken', 'bearertoken', 'idtoken'
]

function normalizeKey (key) {
  return String(key).toLowerCase().replace(/[^a-z0-9]/g, '')
}

/** 递归收集所有键名 */
function collectKeys (value, out = [], depth = 0) {
  if (depth > 12 || value === null || typeof value !== 'object') return out
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, out, depth + 1)
    return out
  }
  for (const [key, val] of Object.entries(value)) {
    out.push(key)
    collectKeys(val, out, depth + 1)
  }
  return out
}

/**
 * 断言 new_data 里**没有任何凭证键**。
 *
 * 不只看值：键名本身也不能出现（审计表里出现 'initialPassword' 这个键
 * 就说明脱敏漏了 —— 哪怕值已经是空）。
 *
 * 第 85 轮：这里**不再**把 'code' / 'url' 当禁止词。
 * 早先的粗规则把它们一并禁掉，等于要求"country_code / postal_code /
 * currency_code / referral_code / avatar_url / 券码"也一起消失 ——
 * 而那些是**合法业务字段**（订单的币种与邮编、用户的区号与推荐码、券的券码），
 * 抹掉之后审计就看不出"本来能用还是已用"。
 * 现在的判据是"键名是凭证"，外加每个用例里的**值层面**断言。
 */
function expectNoCredentialKeys (newData) {
  const keys = collectKeys(newData)
  for (const key of keys) {
    const n = normalizeKey(key)
    const isCredential =
      CREDENTIAL_KEY_EXACT.has(n) ||
      CREDENTIAL_KEY_SUFFIX.some(s => n.endsWith(s)) ||
      CREDENTIAL_KEY_PREFIX.some(p => n.startsWith(p))
    expect(isCredential, `new_data 里出现了凭证键「${key}」：${JSON.stringify(newData)}`).toBe(false)
  }
}

/** 断言 new_data 里**没有出现某个具体的凭证值** */
function expectNoCredentialValue (newData, value) {
  if (!value) return
  expect(JSON.stringify(newData ?? {}), `new_data 里出现了凭证值：${value}`).not.toContain(value)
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
    // 值层面：这个初始密码一个字符都不能出现在审计表里
    expectNoCredentialValue(log.new_data, res.body?.data?.created?.[0]?.initialPassword)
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
    expectNoCredentialValue(log.new_data, res.body?.data?.created?.[0]?.initialPassword)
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
    expectNoCredentialValue(log.new_data, res.body?.data?.temporaryPassword)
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
    // 链接本身（含一次性令牌）不能进审计表
    expectNoCredentialValue(log.new_data, res.body?.data?.url)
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

  /**
   * AC-8（第 85 轮）：脱敏**不能过界** —— 合法业务字段必须留下。
   *
   * 背景：早先的黑名单对 'code' / 'url' 做**子串**匹配 →
   * country_code / postal_code / currency_code / referral_code /
   * avatar_url / 券码 全被判成凭证，整片抹掉：
   *   - 订单审计看不到币种与邮编；
   *   - 用户审计看不到区号、推荐码、头像；
   *   - 券作废审计看不到券码（而券快照的注释恰恰说
   *     "拍下作废前的状态才能看出本来能用还是已用"）。
   */
  it('AC-8 合法业务字段不能被当成凭证抹掉', () => {
    const business = {
      country_code: '+86',
      contact_country_code: '+66',
      phone_country_code: '+66',
      postal_code: '10100',
      currency_code: 'THB',
      referral_code: 'REF1234',
      referred_by_code: 'REF5678',
      avatar_url: 'https://cdn.example.com/a.png',
      code: 'CPN-20260101-ABCD' // 券码（UserCoupon.code）
    }
    const cleaned = stripCredentials(business)
    for (const [key, value] of Object.entries(business)) {
      expect(cleaned[key], `业务字段 ${key} 被误当成凭证抹掉了`).toBe(value)
    }

    // 真凭证还是要挡住的
    const credential = stripCredentials({
      password: 'p',
      initialPassword: 'p',
      temporaryPassword: 'p',
      resetToken: 't',
      access_token: 't',
      apiKey: 'k',
      secret: 's',
      otp: '123456',
      verificationCode: '123456',
      url: 'https://x/y?token=abc'
    })
    for (const key of Object.keys(credential)) {
      expect(key, `凭证键 ${key} 必须被剔掉`).toBeUndefined()
    }
  })

  /**
   * AC-9（第 85 轮）：截断**不能把需要留证的失败原因吃掉**。
   *
   * 背景：早先"只要含数组就只记条数" → 批量导入失败时
   * 「第 7 行登录名已被占用」这条唯一的线索**整段消失**；
   * 批量改订单/商品时也看不出"哪几条没改成功"。
   */
  it('AC-9 失败明细要留下（行号 + 原因），但条数有上限', () => {
    const summary = prepareAuditData({
      createdCount: 2,
      failedCount: 3,
      failed: [
        { rowNumber: 7, nickname: '张三', reason: '登录名已被占用' },
        { rowNumber: 9, nickname: '李四', reason: '手机号 +8613912345678 已被占用' }
      ]
    })
    // 只有失败明细时不必整体摘要化：条数与失败原因都原样留下
    expect(summary.createdCount).toBe(2)
    expect(summary.failedCount).toBe(3)
    expect(summary.failed).toHaveLength(2)
    expect(summary.failed[0].rowNumber).toBe(7)
    expect(summary.failed[0].reason).toBe('登录名已被占用')
    // 失败明细里的凭证键同样要剔掉
    expectNoCredentialKeys(summary)

    // 条数上限：超过 50 条只留 50 条 + 计数
    const many = prepareAuditData({
      failed: Array.from({ length: 120 }, (_, i) => ({ rowNumber: i + 1, reason: '重复' }))
    })
    expect(many.failed).toHaveLength(50)
    expect(many.failedTruncated).toBe(70)

    // 明细数组 + 失败明细同时存在 → 走摘要形态，但**失败原因仍然留下**
    const mixed = prepareAuditData({
      id: 1,
      users: [{ id: 1 }, { id: 2 }],
      failed: [{ rowNumber: 7, reason: '登录名已被占用' }]
    })
    expect(mixed.truncated).toBe(true)
    expect(mixed.counts.users).toBe(2)
    expect(mixed.failed).toHaveLength(1)
    expect(mixed.failed[0].reason).toBe('登录名已被占用')
  })

  /**
   * AC-10（第 85 轮）：深度超限要用**占位符**，不能静默置 null。
   *
   * null 看起来像"本来就没有值"，事后无从判断是截断还是真没有。
   */
  it('AC-10 深度超限返回 [truncated] 占位符', () => {
    let deep = { value: '底部' }
    for (let i = 0; i < 12; i++) deep = { nested: deep }
    const cleaned = stripCredentials(deep)
    let node = cleaned
    let depth = 0
    while (node && typeof node === 'object' && node.nested !== undefined) {
      node = node.nested
      depth++
    }
    expect(node, '超深的部分不能变成 null（那看起来像本来就没有值）').not.toBeNull()
    expect(node).toBe('[truncated]')
    // 截断点在深度上限附近（不是把整棵树都掏空）
    expect(depth).toBeGreaterThan(0)
    expect(depth).toBeLessThanOrEqual(10)
  })
})