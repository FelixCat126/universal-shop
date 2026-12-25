/* ------------------------------------------------------------------ */
/* 前后端字段契约（CT-1）                                              */
/* ------------------------------------------------------------------ */

/**
 * 前后端字段契约自动核对
 *
 * 背景：前端把响应解构成 data.data.orders，后端返回的是 data.data.list
 * —— 这种不一致**不会报任何错**，前端只是拿到 undefined，
 * 页面空白或显示"暂无数据"，极难排查（前后端各看自己那半边都"没问题"）。
 *
 * 这个测试的做法：
 *   1. 扫前端源码，找出每个 API 调用点**实际读了哪些字段路径**
 *      （例如 api.get('/orders') 后面读了 data.data.orders）
 *   2. 真实调一次那个接口
 *   3. 断言：前端读的字段路径，在响应里**确实存在**
 *
 * ⚠️ 为什么扫描器在 tests/api/helpers/frontendContractScanner.js 里
 *   之前的版本只做**同文件**扫描：调用在 src/admin/api/*.js、
 *   字段读取在 src/admin/views/*.vue —— 跨文件，永远配不上对，
 *   管理端 100% 不可见；再加上方法/令牌都用错（api.post 的接口被当 GET 打、
 *   用户接口拿管理员 token），实测只认出 11 个调用点、3 个进入可核对清单，
 *   而这 3 个全部拿不到 200 → checked.length === 0 → **断言恒真**。
 *   现在改成跨文件关联（先建"导出函数 → 接口"表，再找调用点）。
 *
 * 反向验证：CONTRACT_INJECT_MISMATCH=1 会往扫描结果里注入一个不存在的字段，
 * 这时本文件**必须红** —— 用来证明这条护栏真的在核对，不是恒真。
 */
import { describe, it, expect, beforeAll } from 'vitest'
import request from 'supertest'
import fs from 'node:fs'
import path from 'node:path'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestDataFactory } from '../factories/index.js'
import { TestHelpers } from '../helpers/test-helpers.js'
import { seedSystemConfigBaseline } from '../setup/test-baseline.js'
import { scanFrontend, placeholdersOf, verifyPaths } from './helpers/frontendContractScanner.js'

const ROOT = path.resolve(__dirname, '../..')

/** 反向验证开关：注入一个后端根本不返回的字段，本文件必须转红 */
const INJECT_MISMATCH = process.env.CONTRACT_INJECT_MISMATCH === '1'

/** 把绝对路径变成仓库相对路径（报错信息要能直接定位） */
const rel = (file) => String(file).replace(ROOT + path.sep, '')

/**
 * 占位符 → 夹具里的真实 id。
 *
 * 认不准就返回 null（这一条调用点跳过）—— 宁可少核一条，也不能拿错的 id
 * 打出一个"看起来不匹配"的假警报。
 */
function resolveId (name, pathname, ids) {
  const n = String(name).toLowerCase()
  if (n.includes('user')) return ids.userId
  if (n.includes('order')) return ids.orderId
  if (n.includes('partner')) return ids.partnerId
  if (n.includes('product')) return ids.productId
  if (n.includes('coupon') || n.includes('template')) return ids.templateId
  if (n.includes('log')) return ids.logId
  if (n.includes('reconciliation') || n.includes('record')) return ids.reconciliationId
  if (n === 'id' || n.endsWith('id')) {
    if (pathname.includes('coupon')) return ids.templateId
    if (pathname.includes('order')) return ids.orderId
    if (pathname.includes('product')) return ids.productId
    if (pathname.includes('partner')) return ids.partnerId
    if (pathname.includes('user')) return ids.userId
  }
  return null
}

/**
 * 把前端调用点变成"真的可以打一次"的请求。
 *
 * - 展开 URL 里的占位符（${userId} 之类）→ 用夹具里的真实 id；
 * - 按 URL 前缀选令牌：/api/admin → 管理员、/api/partner → 合作方、其余 → 用户；
 *   （之前一律用管理员 token，用户自己的接口必然 401 —— 于是"核对不到"）
 * - 列表类接口补 page/pageSize；URL 里带变量的查询串直接丢掉。
 *
 * @returns {{path: string, headers: object}|null} null = 这一条没法安全调用
 */
function buildRequest (call, ids) {
  let pathname = call.url
  let query = ''
  const qIdx = pathname.indexOf('?')
  if (qIdx >= 0) {
    query = pathname.slice(qIdx + 1)
    pathname = pathname.slice(0, qIdx)
  }

  for (const name of placeholdersOf(pathname)) {
    const value = resolveId(name, pathname, ids)
    if (value === null || value === undefined) return null
    pathname = pathname.split('$' + '{' + name + '}').join(String(value))
  }
  if (pathname.includes('$' + '{')) return null

  if (!pathname.startsWith('/api/')) {
    pathname = '/api' + (pathname.startsWith('/') ? pathname : '/' + pathname)
  }

  // 令牌按**调用点属于哪一端**选（不能只看 URL）：
  // 管理端有些接口走的是 /api/products/... 这种公共路径，但只有管理员令牌能读。
  let token = ids.userToken
  if (call.scope === 'admin') token = ids.adminToken
  else if (call.scope === 'partner') token = ids.partnerToken
  else if (pathname.startsWith('/api/admin/')) token = ids.adminToken
  else if (pathname.startsWith('/api/partner/')) token = ids.partnerToken
  const headers = token ? { Authorization: `Bearer ${token}` } : {}

  // 查询串里有变量的（?${queryString}）→ 丢掉，重新给分页参数
  if (query.includes('$' + '{')) query = ''
  if (!query) query = 'page=1&pageSize=5'

  return { path: pathname + '?' + query, headers }
}

describe('前后端字段契约', () => {
  const ids = {}

  beforeAll(async () => {
    await TestDatabase.clearAllData()
    await seedSystemConfigBaseline()
  })

  /**
   * 夹具必须**在用例里**建，不能放 beforeAll：
   * 全局 beforeEach 会 TRUNCATE 全部业务表（tests/setup/test-setup.js），
   * 放 beforeAll 建的用户/管理员在用例跑之前就被清掉了 →
   * 拿到的令牌一律 401 → 又变成"核对不到"（这正是老版本空过的原因之一）。
   */
  async function makeFixtures () {
    const { Administrator, User, Product, Partner, Order, ProductCategory, CouponTemplate, OperationLog } = TestDatabase.getSequelize().models
    const admin = await Administrator.create({
      username: 'ct_admin', password: 'CtPwd#1234', role: 'super_admin', is_active: true
    })
    ids.adminToken = TestHelpers.generateAdminToken(admin)
    const u = await User.create(await TestDataFactory.createUser({
      country_code: '+86', phone: '13900006666'
    }))
    ids.userToken = TestHelpers.generateToken(u)
    ids.userId = u.id
    const category = await ProductCategory.create(await TestDataFactory.createProductCategory())
    const p = await Product.create({
      name: '契约商品', price: 10, stock: 5, status: 'active', category_id: category.id
    })
    ids.productId = p.id
    // 同分类的第二个在售商品：商品详情接口的 related 字段只有在这时才非空
    // （后端 related 只在 category_id 有值时才算 —— 夹具不给分类就核不到它）
    await Product.create({
      name: '契约商品2', price: 12, stock: 3, status: 'active', category_id: category.id
    })
    const partner = await Partner.create(await TestDataFactory.createPartner())
    ids.partnerToken = TestHelpers.generatePartnerToken(partner)
    ids.partnerId = partner.id
    const order = await Order.create(TestDataFactory.createOrder(u.id))
    ids.orderId = order.id
    // 券模板与操作日志：管理端有两处调用点带 id 占位符，没有夹具就核不到
    const template = await CouponTemplate.create({ name: '契约券', amount: 10 })
    ids.templateId = template.id
    const log = await OperationLog.create(TestDataFactory.createOperationLog(admin.id, 'ct_admin'))
    ids.logId = log.id
  }

  it('CT-1 前端读的字段路径，接口必须真的返回', async () => {
    await makeFixtures()

    const { callSites } = scanFrontend(ROOT)
    expect(callSites.length, '应扫到前端 API 调用点').toBeGreaterThan(0)

    // 只核对 GET：写操作有副作用（真的下单/改数据），不实际调用
    const targets = callSites.filter(c => c.method === 'get' && c.paths.length > 0)

    const checked = []
    const problems = []
    const skipped = []

    for (const call of targets) {
      const req = buildRequest(call, ids)
      if (!req) {
        skipped.push(rel(call.file) + ' → ' + call.url + '（占位符解析不了）')
        continue
      }

      let res
      try {
        res = await request(app).get(req.path).set(req.headers)
      } catch (err) {
        skipped.push(rel(call.file) + ' → ' + call.url + '（请求异常：' + err.message + '）')
        continue
      }
      if (res.status !== 200) {
        skipped.push(rel(call.file) + ' → ' + call.url + '（HTTP ' + res.status + (res.body && res.body.message ? ' ' + res.body.message : '') + '）')
        continue
      }

      const paths = INJECT_MISMATCH
        ? call.paths.concat([{ segments: ['__契约反向验证_不存在的字段__', 'x'], optional: false }])
        : call.paths
      const result = verifyPaths(res.body, paths)
      if (!result.verified.length && !result.problems.length) {
        skipped.push(rel(call.file) + ' → ' + call.url + '（没有可核对的字段）')
        continue
      }

      checked.push(call.method.toUpperCase() + ' ' + call.url)
      for (const p of result.problems) {
        problems.push(
          rel(call.file) + ' → ' + call.url + ' 读了 "' + p.path + '"，但响应里没有' +
          (p.actual ? '（实际有：' + p.actual.join(', ') + '）' : '')
        )
      }
    }

    const urlCount = new Set(checked).size
    console.log(`已核对 ${checked.length} 个接口调用点（覆盖 ${urlCount} 个接口）`)
    console.log(`未核对 ${skipped.length} 个（占位符解析不了 / HTTP 非 200 / 没有字段读取）`)
    if (skipped.length) console.log('  未核对明细（最多 15 条）：\n    ' + skipped.slice(0, 15).join('\n    '))

    // ⚠️ 这一条是本测试的**命门**：历史上 checked.length 恒为 0，
    //   下面那句 problems 断言于是恒真 —— 护栏形同虚设。
    expect(
      checked.length,
      '必须真的核对到接口调用点（否则下面的断言是恒真的）'
    ).toBeGreaterThan(0)
    expect(problems, '前端读了但后端没返回的字段：\n' + problems.join('\n')).toEqual([])
  })
})

/* ------------------------------------------------------------------ */
/* 契约自检：OpenAPI 文档 ↔ 代码                                       */
/* ------------------------------------------------------------------ */

/**
 * 之前只查了「前端读的字段在响应里存在」（**响应**方向），
 * **请求**方向没人管 —— 控制器读了一堆 req.body，文档里却一个字都没有，
 * 前端既没有类型可用，也只能靠猜。
 *
 * 下面三条补上请求方向 + 一条防泄露：
 *   CT-2 契约里不能出现凭证字段（密码哈希 / 令牌）
 *   CT-3 带 body 的写操作，OpenAPI 里必须有 requestBody schema
 *   CT-4 每个接口都必须登记 schema（不允许 x-schema: unknown）
 */

/** 契约里绝不该出现的凭证字段（精确名） */
const CREDENTIAL_FIELDS = [
  'password', 'password_hash', 'passwd', 'pwd',
  'secret', 'api_key', 'apikey', 'private_key',
  'reset_token', 'access_token', 'refresh_token',
  'otp', 'salt', 'credential', 'authorization'
]

/** 名字里带这些词的也算（如 old_password / new_password / access_token） */
const CREDENTIAL_PATTERNS = [
  /(^|_)password(s)?$/,
  /(^|_)secret$/,
  /(^|_)token$/,
  /(^|_)otp$/
]

/**
 * 名字里带"凭证"字样但**不是**凭证的字段（不能误伤）：
 *   must_reset_password —— 布尔标记："首次登录必须改密"
 *   token_version        —— 单调计数器："改密后旧 JWT 失效"靠它自增
 */
const NOT_CREDENTIAL_FIELDS = new Set([
  'must_reset_password',
  'token_version',
  // 滑块验证码的挑战令牌：任何人都能从 GET /api/security/captcha 领到，
  // 不是凭证（不携带任何身份），只是「这道题我答过了」的凭据。
  'captcha_token'
])

/**
 * 例外：这些 schema 里的同名字段是**刻意**存在的凭证：
 *   —— 请求体里要用户自己输入的明文口令/令牌
 *   —— 登录成功后下发给客户端的 JWT
 * 不在名单里的 schema 一旦出现凭证字段 → 契约泄露，测试必须红。
 */
/**
 * 凭证白名单：**每条都要写复查期限（reviewBy）**。
 *
 * 为什么不能是一个"永远有效的集合"：
 * 白名单没有期限，就会变成"例外清单只会变长、不会变短"——
 * 某个 schema 早就改了（比如不再返回明文密码），白名单里的条目还留着，
 * 真正的新泄露反而被这条陈旧例外盖住。
 *
 * 口径照抄 .github/scripts/audit-allowlist.json（漏洞白名单）：
 * 带 reviewBy，到期即测试失败 —— 逼着人定期复查。
 */
const CREDENTIAL_ALLOWLIST = [
  { schema: 'UserRegisterRequest', reason: '注册时填的明文密码', reviewBy: '2027-03-31' },
  { schema: 'UserLoginRequest', reason: '登录时填的明文密码', reviewBy: '2027-03-31' },
  { schema: 'ChangePasswordRequest', reason: '改密时填的旧/新密码', reviewBy: '2027-03-31' },
  { schema: 'DeleteAccountRequest', reason: '注销时校验的密码', reviewBy: '2027-03-31' },
  { schema: 'ResetPasswordRequest', reason: '重置令牌 + 新密码', reviewBy: '2027-03-31' },
  { schema: 'PasswordResetLinkSubmitRequest', reason: '改密链接提交：令牌 + 新密码', reviewBy: '2027-03-31' },
  { schema: 'AuthTokenEnvelope', reason: '登录成功后下发的 JWT', reviewBy: '2027-03-31' },
  { schema: 'OrderCreateResponse', reason: '游客下单自动注册后**刻意**下发的 JWT（复用既有账号时不发）', reviewBy: '2027-03-31' }
]

/** 白名单里的 schema 名（CT-2 用） */
const CREDENTIAL_ALLOWLIST_NAMES = new Set(CREDENTIAL_ALLOWLIST.map(e => e.schema))

/**
 * 明确**不收请求体**的写操作。
 * 其余写操作（POST/PUT/PATCH）都必须在 OpenAPI 里有 requestBody schema ——
 * 新加一个写接口却忘了登记 body，测试就会红。
 */
const WRITE_OPS_WITHOUT_BODY = [
  { name: 'POST /api/users/logout', reason: '登出没有请求体', reviewBy: '2027-03-31' },
  { name: 'POST /api/auth/logout', reason: '登出没有请求体', reviewBy: '2027-03-31' },
  { name: 'POST /api/admin/logout', reason: '登出没有请求体', reviewBy: '2027-03-31' },
  { name: 'POST /api/partner/logout', reason: '登出没有请求体', reviewBy: '2027-03-31' },
  { name: 'POST /api/products/:id/restore', reason: '恢复上架没有请求体', reviewBy: '2027-03-31' },
  { name: 'POST /api/orders/:id/cancel', reason: '取消订单没有请求体', reviewBy: '2027-03-31' },
  { name: 'PUT /api/notifications/:id/read', reason: '标记已读没有请求体', reviewBy: '2027-03-31' },
  { name: 'PUT /api/notifications/read-all', reason: '全部已读没有请求体', reviewBy: '2027-03-31' },
  { name: 'PUT /api/addresses/:id/default', reason: '设为默认地址没有请求体', reviewBy: '2027-03-31' },
  { name: 'PUT /api/partner/addresses/:id/default', reason: '合作方设为默认地址没有请求体', reviewBy: '2027-03-31' },
  { name: 'POST /api/admin/users/:id/password-reset-link', reason: '生成改密链接没有请求体', reviewBy: '2027-03-31' },
  { name: 'POST /api/admin/export/jobs/cleanup', reason: '清理导出任务没有请求体', reviewBy: '2027-03-31' }
]

/** 白名单里的操作（CT-3 用） */
const WRITE_OPS_WITHOUT_BODY_NAMES = new Set(WRITE_OPS_WITHOUT_BODY.map(e => e.name))

/** OpenAPI 路径 {id} → Express 路径 :id */
function toExpressPath (p) {
  return p.replace(/\{([^}]+)\}/g, ':$1')
}

/**
 * 递归收集一个 schema 里出现的**属性名**（含 $ref / allOf / items 里的）。
 * @param {object} schema
 * @param {object} schemas 全部组件 schema（用来解 $ref）
 * @param {Set<string>} seen 防环
 * @returns {string[]}
 */
function collectPropertyNames (schema, schemas, seen = new Set()) {
  if (!schema || typeof schema !== 'object') return []
  if (schema.$ref) {
    const name = schema.$ref.split('/').pop()
    if (seen.has(name)) return []
    seen.add(name)
    return collectPropertyNames(schemas[name], schemas, seen)
  }
  const names = []
  if (schema.properties) names.push(...Object.keys(schema.properties))
  if (Array.isArray(schema.allOf)) {
    for (const part of schema.allOf) names.push(...collectPropertyNames(part, schemas, seen))
  }
  if (schema.items) names.push(...collectPropertyNames(schema.items, schemas, seen))
  return names
}

/**
 * 递归收集 schema 里出现的**所有**属性名（含嵌套的 inline object）。
 *
 * 与 collectPropertyNames 的区别：那个只看**顶层**属性（CT-2 的口径，
 * 保持不变）；这个会一路钻到 data.token 这种嵌套字段里 ——
 * CT-6 判断"这条例外是否还需要"时必须看深层，否则
 * "AuthTokenEnvelope 里还有 data.token"会被误判成"没有凭证字段了"。
 */
function collectPropertyNamesDeep (schema, schemas, seen = new Set()) {
  if (!schema || typeof schema !== 'object') return []
  if (schema.$ref) {
    const name = schema.$ref.split('/').pop()
    if (seen.has(name)) return []
    seen.add(name)
    return collectPropertyNamesDeep(schemas[name], schemas, seen)
  }
  const names = []
  if (schema.properties) {
    for (const [prop, sub] of Object.entries(schema.properties)) {
      names.push(prop)
      names.push(...collectPropertyNamesDeep(sub, schemas, seen))
    }
  }
  if (Array.isArray(schema.allOf)) {
    for (const part of schema.allOf) names.push(...collectPropertyNamesDeep(part, schemas, seen))
  }
  if (schema.items) names.push(...collectPropertyNamesDeep(schema.items, schemas, seen))
  return names
}

/**
 * 递归收集内联 schema（跳过 $ref）里的属性名。
 *
 * 为什么需要：CT-2 原来只扫 components.schemas —— 但很多接口的请求体与响应体是
 * 在 routeSchemas.js 里就地写死的（不注册成组件），那些内联 schema 里的凭证字段
 * 以前完全不在门禁范围内。第 87 轮写接口门禁补了一批内联 schema，顺手把口径补上。
 *
 * 跳过 $ref：指向组件的字段由组件那一轮负责（组件有白名单），
 * 这里只看内联写的部分，避免把白名单里的组件重复报一遍。
 */
function collectInlinePropertyNames (schema, seen = new Set()) {
  if (!schema || typeof schema !== 'object') return []
  if (schema.$ref) return []
  if (seen.has(schema)) return []
  seen.add(schema)
  const names = []
  if (schema.properties) {
    for (const [prop, sub] of Object.entries(schema.properties)) {
      names.push(prop)
      names.push(...collectInlinePropertyNames(sub, seen))
    }
  }
  if (Array.isArray(schema.allOf)) {
    for (const part of schema.allOf) names.push(...collectInlinePropertyNames(part, seen))
  }
  if (schema.items) names.push(...collectInlinePropertyNames(schema.items, seen))
  return names
}

/**
 * 内联 schema 里刻意存在的凭证字段（按操作登记，带理由与复查期限）。
 */
const OP_CREDENTIAL_ALLOWLIST = [
  {
    op: 'PUT /api/admin/administrators/:id/reset-password',
    where: 'request',
    reason: '管理员给另一个管理员设的新口令（明文，调用方自己提供）',
    reviewBy: '2027-06-30'
  },
  {
    op: 'PUT /api/admin/partners/:id/password',
    where: 'request',
    reason: '管理员给合作方设的临时口令（明文，调用方自己提供）',
    reviewBy: '2027-06-30'
  },
  {
    op: 'GET /api/security/captcha',
    where: 'response',
    reason: '滑块验证码的挑战令牌：任何人都能领到，不是凭证',
    reviewBy: '2027-06-30'
  },
  {
    op: 'POST /api/admin/administrators',
    where: 'request',
    reason: '创建管理员时设的初始密码（明文，调用方自己提供）',
    reviewBy: '2027-06-30'
  },
  {
    op: 'POST /api/admin/login',
    where: 'request',
    reason: '管理员登录时填的密码',
    reviewBy: '2027-06-30'
  },
  {
    op: 'POST /api/admin/login',
    where: 'response',
    reason: '登录成功后下发的管理端 JWT',
    reviewBy: '2027-06-30'
  },
  {
    op: 'PUT /api/admin/me/password',
    where: 'request',
    reason: '管理员改自己的密码：旧密码 + 新密码',
    reviewBy: '2027-06-30'
  },
  {
    op: 'POST /api/admin/partners',
    where: 'request',
    reason: '创建合作方时设的初始口令（明文，调用方自己提供）',
    reviewBy: '2027-06-30'
  },
  {
    op: 'POST /api/partner/login',
    where: 'request',
    reason: '合作方登录时填的密码',
    reviewBy: '2027-06-30'
  },
  {
    op: 'POST /api/partner/login',
    where: 'response',
    reason: '登录成功后下发的合作方 JWT',
    reviewBy: '2027-06-30'
  },
  {
    op: 'PUT /api/partner/me/password',
    where: 'request',
    reason: '合作方改自己的密码：当前密码 + 新密码',
    reviewBy: '2027-06-30'
  },
  {
    op: 'PUT /api/partner/me/password',
    where: 'response',
    reason: '改密成功后换发的新令牌（避免自己被踢下线）',
    reviewBy: '2027-06-30'
  },
  {
    op: 'POST /api/admin/init',
    where: 'response',
    reason: '非生产环境初始化超级管理员时回带初始口令；生产必须配置 INIT_ADMIN_PASSWORD（此时不回带）',
    reviewBy: '2027-06-30'
  },
]

const OP_CREDENTIAL_ALLOWLIST_KEYS = new Set(OP_CREDENTIAL_ALLOWLIST.map(e => e.op + ' ' + e.where))

/** 这个属性名是不是凭证字段 */
function isCredentialField (name) {
  if (NOT_CREDENTIAL_FIELDS.has(name)) return false
  return CREDENTIAL_FIELDS.includes(name) || CREDENTIAL_PATTERNS.some(re => re.test(name))
}

/** 读一次生成好的契约文档 */
function readOpenApi () {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/openapi.json'), 'utf8'))
}

describe('OpenAPI 契约自检（文档 ↔ 代码）', () => {
  it('CT-2 契约里不能出现凭证字段（密码哈希/令牌）', () => {
    const doc = readOpenApi()
    const schemas = doc.components?.schemas || {}

    const leaks = []

    // 内联 schema（请求体 / 响应体里就地写的）也要扫 —— 组件那一轮看不见它们
    for (const [p, item] of Object.entries(doc.paths || {})) {
      for (const [method, op] of Object.entries(item)) {
        if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) continue
        const key = method.toUpperCase() + ' ' + toExpressPath(p)
        const reqSchema = Object.values(op.requestBody?.content || {})[0]?.schema
        if (!OP_CREDENTIAL_ALLOWLIST_KEYS.has(key + ' request')) {
          for (const prop of collectInlinePropertyNames(reqSchema)) {
            if (isCredentialField(prop)) leaks.push(key + ' 请求体.' + prop + '（内联 schema）')
          }
        }
        if (!OP_CREDENTIAL_ALLOWLIST_KEYS.has(key + ' response')) {
          for (const r of Object.values(op.responses || {})) {
            const schema = Object.values(r.content || {})[0]?.schema
            for (const prop of collectInlinePropertyNames(schema)) {
              if (isCredentialField(prop)) leaks.push(key + ' 响应体.' + prop + '（内联 schema）')
            }
          }
        }
      }
    }

    // 内联白名单也必须带理由与复查期限，且没过期
    const badAllow = []
    for (const e of OP_CREDENTIAL_ALLOWLIST) {
      if (!e.reason) badAllow.push(e.op + ' 没写 reason')
      const t = new Date(e.reviewBy).getTime()
      if (!e.reviewBy || Number.isNaN(t)) badAllow.push(e.op + ' 的 reviewBy 缺失或不是合法日期')
      else if (t < Date.now()) badAllow.push(e.op + ' 的复查期限已过（' + e.reviewBy + '）')
    }
    expect(badAllow, '内联凭证白名单有问题：' + String.fromCharCode(10) + badAllow.join(String.fromCharCode(10))).toEqual([])

    for (const [name, schema] of Object.entries(schemas)) {
      if (CREDENTIAL_ALLOWLIST_NAMES.has(name)) continue
      for (const prop of collectPropertyNames(schema, schemas)) {
        if (isCredentialField(prop)) leaks.push(`${name}.${prop}`)
      }
    }
    expect(leaks, `契约里出现了凭证字段：\n${leaks.join('\n')}`).toEqual([])

    // 聚焦：这三个模型的密码哈希绝不能出现在契约里（连 required 都不行）
    for (const name of ['User', 'Partner', 'Administrator']) {
      const props = schemas[name]?.properties || {}
      expect(props.password, `${name} 的契约里不该有 password`).toBeUndefined()
      expect(schemas[name]?.required || [], `${name} 的 required 里不该有 password`).not.toContain('password')
    }
  })

  it('CT-3 带 body 的写操作，OpenAPI 里必须有 requestBody schema', () => {
    const doc = readOpenApi()

    const missing = []
    const noSchema = []
    for (const [p, item] of Object.entries(doc.paths)) {
      for (const [method, op] of Object.entries(item)) {
        if (!['post', 'put', 'patch'].includes(method)) continue
        const key = `${method.toUpperCase()} ${toExpressPath(p)}`
        if (WRITE_OPS_WITHOUT_BODY_NAMES.has(key)) continue
        const rb = op.requestBody
        if (!rb) {
          missing.push(key)
          continue
        }
        const contents = Object.values(rb.content || {})
        if (contents.length === 0 || contents.some(c => !c.schema)) noSchema.push(key)
      }
    }

    expect(missing, '写操作在 OpenAPI 里没有 requestBody：\n' + missing.join('\n')).toEqual([])
    expect(noSchema, '写操作的 requestBody 没有 schema：\n' + noSchema.join('\n')).toEqual([])
  })

  it('CT-4 每个接口都必须登记 schema（不允许 x-schema: unknown）', () => {
    const doc = readOpenApi()

    const unknown = []
    for (const [p, item] of Object.entries(doc.paths)) {
      for (const [method, op] of Object.entries(item)) {
        if (op['x-schema'] !== 'defined') unknown.push(`${method.toUpperCase()} ${toExpressPath(p)}`)
      }
    }

    expect(unknown, '这些接口没登记 schema（前端拿不到类型）：\n' + unknown.join('\n')).toEqual([])
  })

  it('CT-5 两张白名单都必须带复查期限，且没过期', () => {
    const today = Date.now()
    const problems = []
    const entries = [
      ...CREDENTIAL_ALLOWLIST.map(e => ({ kind: '凭证白名单', name: e.schema, reviewBy: e.reviewBy, reason: e.reason })),
      ...WRITE_OPS_WITHOUT_BODY.map(e => ({ kind: '无 body 白名单', name: e.name, reviewBy: e.reviewBy, reason: e.reason }))
    ]
    for (const e of entries) {
      if (!e.reviewBy) {
        problems.push(`${e.kind}：${e.name} 没写 reviewBy —— 白名单必须带复查期限（照抄 audit-allowlist.json 的做法）`)
        continue
      }
      const t = new Date(e.reviewBy).getTime()
      if (Number.isNaN(t)) {
        problems.push(`${e.kind}：${e.name} 的 reviewBy 不是合法日期（${e.reviewBy}）`)
        continue
      }
      if (t < today) {
        problems.push(`${e.kind}：${e.name} 的复查期限已过（${e.reviewBy}）—— 复查后要么删掉这条登记，要么改期`)
      }
    }
    expect(problems, '白名单到期 / 缺期：\n' + problems.join('\n')).toEqual([])
  })

  it('CT-6 白名单登记项不能再需要（反向检查）', () => {
    const doc = readOpenApi()
    const schemas = doc.components?.schemas || {}
    const stale = []

    // ① 凭证白名单：schema 没了 / 不再有凭证字段 → 这条例外作废
    for (const entry of CREDENTIAL_ALLOWLIST) {
      const schema = schemas[entry.schema]
      if (!schema) {
        stale.push(`凭证白名单里的 ${entry.schema} 在契约里已经不存在了 → 删掉这条登记（${entry.reason}）`)
        continue
      }
      const props = collectPropertyNamesDeep(schema, schemas)
      if (!props.some(p => isCredentialField(p))) {
        stale.push(`凭证白名单里的 ${entry.schema} 已经不含任何凭证字段了 → 这条例外不再需要，删掉（${entry.reason}）`)
      }
    }

    // ② 无 body 的写操作白名单：操作没了 / 已经有 requestBody → 这条例外作废
    for (const entry of WRITE_OPS_WITHOUT_BODY) {
      const [method, p] = entry.name.split(' ')
      const expressPath = toExpressPath(p)
      let op = null
      for (const [docPath, item] of Object.entries(doc.paths)) {
        for (const [m, candidate] of Object.entries(item)) {
          if (m.toUpperCase() === method && toExpressPath(docPath) === expressPath) { op = candidate; break }
        }
        if (op) break
      }
      if (!op) {
        stale.push(`无 body 白名单里的 ${entry.name} 在契约里已经不存在了 → 删掉这条登记（${entry.reason}）`)
        continue
      }
      if (op.requestBody) {
        stale.push(`无 body 白名单里的 ${entry.name} 现在已经有 requestBody 了 → 这条例外不再需要，删掉（${entry.reason}）`)
      }
    }

    expect(stale, '这些白名单登记项已经不需要了（陈旧例外会把新泄露盖住）：\n' + stale.join('\n')).toEqual([])
  })
  // CT-5 / CT-6 结束
})
