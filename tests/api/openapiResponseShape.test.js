/**
 * OpenAPI 响应形状 ↔ 真实响应（OS-1）
 * =================================
 *
 * ## 为什么要有这条门禁
 *
 * docs/openapi.json 由 src/server/utils/routeSchemas.js **手写登记**生成。
 * 那份登记曾经长期过期：文档说 `data.{list,total,page,pageSize,totalPages}`，
 * 控制器实际返回 `data.{users,pagination:{currentPage,pageSize,totalPages,total},stats}`
 * —— 前端拿的是**真��应**，文档在骗人。任何按 openapi.json 写对接代码的人都会被带沟里。
 *
 * CT-1（tests/api/apiContract.test.js）守的是**前端读的字段** ↔ 真实响应，
 * 方向相反、覆盖面也不同；它看不见"文档写错了"。
 *
 * ## 这里守什么
 *
 * 对每个**能拿到真实响应**的 GET 接口：
 *   1. 真打一次这个接口（supertest + 夹具），拿到真实响应；
 *   2. 取出 docs/openapi.json 里登记的响应 schema；
 *   3. 断言二者的**顶层**与 **data 层**字段集合一致：
 *      - 文档声明的键必须是真实响应的子集（不许凭空多写）；
 *      - 真实响应的 data 层键必须在文档里都有（不许漏写）。
 *
 * ## 反向验证
 *
 * OPENAPI_SHAPE_INJECT=1 会往某个 operation 的文档 schema 里注入一个
 * 后端根本不返回的字段 —— 此时本文件**必须红**。
 * 证明这条护栏真的在核对，不是恒真。
 */
import { describe, it, expect } from 'vitest'
import request from 'supertest'
import fs from 'node:fs'
import path from 'node:path'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestDataFactory } from '../factories/index.js'
import { TestHelpers } from '../helpers/test-helpers.js'
import { seedSystemConfigBaseline, seedRegionsBaseline } from '../setup/test-baseline.js'

const ROOT = path.resolve(__dirname, '../..')

/** 反向验证开关：注入一个后端根本不返回的字段，本文件必须转红 */
const INJECT = process.env.OPENAPI_SHAPE_INJECT === '1'

/**
 * 信封层字段：success / message / code。
 *
 * 为什么单独拎出来：成功响应**不一定**带 message / code（只有出错时才有），
 * 而信封 schema 把它们都列成了属性。把它们算进"文档声明 ⊆ 真实响应"，
 * 就会让每一个成功接口都变成假的。
 * 口径与 tests/api/helpers/frontendContractScanner.js 的 ENVELOPE_FIELDS 一致。
 */
const ENVELOPE_FIELDS = new Set(['success', 'message', 'code'])

/**
 * 形状例外白名单：**每条都要写复查期限（reviewBy）**，到期即测试失败。
 *
 * 口径照抄 tests/api/apiContract.test.js 的 CT-5/CT-6（凭证白名单 / 无 body 白名单）：
 * 白名单没有期限，就会变成"例外清单只会变长、不会变短"。
 *
 * kind:
 *   - conditional：文档声明了，但真实响应**不一定**有这个键（条件字段 / 只在某种角色下出现）
 *   - extra：真实响应可能有这个键，但文档**故意不**声明（运行时才知道的动态键）
 */
const SHAPE_EXCEPTIONS = [
  {
    op: 'GET /api/products',
    level: 'data[]',
    key: 'category',
    kind: 'conditional',
    reason: '商品没有挂分类时后端不下发这个键',
    reviewBy: '2027-03-31'
  },
  {
    op: 'GET /api/products',
    level: 'data[]',
    key: 'image_url',
    kind: 'conditional',
    reason: 'image 为空时后端不下发这个键（image_url 是它的别名）',
    reviewBy: '2027-03-31'
  },
  {
    op: 'GET /api/products',
    level: 'data[]',
    key: 'delisted',
    kind: 'conditional',
    reason: '只有管理端令牌才返回"是否已下架"',
    reviewBy: '2027-03-31'
  },
  {
    op: 'GET /api/products/:id',
    level: 'data',
    key: 'category',
    kind: 'conditional',
    reason: '商品没有挂分类时后端不下发这个键',
    reviewBy: '2027-03-31'
  },
  {
    op: 'GET /api/products/:id',
    level: 'data',
    key: 'image_url',
    kind: 'conditional',
    reason: 'image 为空时后端不下发这个键（image_url 是它的别名）',
    reviewBy: '2027-03-31'
  },
  {
    op: 'GET /api/products/:id',
    level: 'data',
    kind: 'conditional',
    key: 'delisted',
    reason: '只有管理端令牌才返回"是否已下架"',
    reviewBy: '2027-03-31'
  },
  {
    op: 'GET /api/system-config',
    level: 'data',
    key: '*',
    kind: 'extra',
    reason: '配置键是**运行时**才知道的（additionalProperties），不能逐个登记',
    reviewBy: '2027-03-31'
  }
]

/** 读一次生成好的契约文档 */
function readOpenApi () {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/openapi.json'), 'utf8'))
}

/** Express 路径 :id → OpenAPI 路径 {id}（文档里的键是 OpenAPI 写法） */
function toOpenApiPath (p) {
  return p.replace(/:([A-Za-z_]\w*)/g, '{$1}')
}

/**
 * 解 $ref / allOf，拿到"平铺后"的 schema。
 *
 * @param {object} schema
 * @param {object} schemas 全部组件 schema
 * @param {Set<string>} seen 防环
 * @returns {object|null}
 */
function resolveSchema (schema, schemas, seen) {
  seen = seen || new Set()
  if (!schema || typeof schema !== 'object') return null
  if (schema.$ref) {
    const name = schema.$ref.split('/').pop()
    if (seen.has(name)) return null
    seen.add(name)
    return resolveSchema(schemas[name], schemas, new Set(seen))
  }
  if (Array.isArray(schema.allOf)) {
    const merged = { type: 'object', properties: {}, required: [] }
    for (const part of schema.allOf) {
      const r = resolveSchema(part, schemas, new Set(seen))
      if (!r) continue
      if (r.properties) Object.assign(merged.properties, r.properties)
      if (r.required) merged.required.push(...r.required)
    }
    return merged
  }
  return schema
}

/** 这个键在当前上下文里是否命中白名单 */
function isExcepted (ctx, key, kind) {
  return SHAPE_EXCEPTIONS.some(e =>
    e.op === ctx.op &&
    e.level === ctx.level &&
    e.kind === kind &&
    (e.key === key || e.key === '*')
  )
}

/**
 * 比对一层字段集合。
 *
 * @param {object} declaredProps 文档声明的属性
 * @param {object} realObj 真实响应对象
 * @param {object} ctx { op, level, label }
 * @returns {string[]} 不一致说明
 */
/**
 * 标量字段的**类型**也要核对（第 86 轮）：以前只比键集合，
 * 于是「文档说 number、运行时其实是字符串」这类错误完全看不见 ——
 * Sequelize 的 DECIMAL 在 JSON 里是**字符串**，routeSchemas 里却有不少金额字段写成 number。
 *
 * 只比标量（string / number / integer / boolean）；null / undefined 跳过（可空或未返回）；
 * 数组与对象不比（深层结构不在本门禁范围）。
 */
function compareTypes (declaredProps, realObj, ctx) {
  const problems = []
  if (!declaredProps || !realObj || typeof realObj !== 'object') return problems
  for (const [key, rawSchema] of Object.entries(declaredProps)) {
    const schema = resolveSchema(rawSchema, ctx.schemas)
    const declared = schema && schema.type
    if (!['string', 'number', 'integer', 'boolean'].includes(declared)) continue
    if (!(key in realObj)) continue
    const value = realObj[key]
    if (value === null || value === undefined) continue
    const actual = typeof value
    const expected = declared === 'integer' ? 'number' : declared
    if (actual === expected) continue
    if (isExcepted(ctx, key, 'type')) continue
    problems.push(
      ctx.label + ' ' + key + ' 文档声明 ' + declared + '，真实响应是 ' + actual +
      '（' + JSON.stringify(value).slice(0, 40) + '）'
    )
  }
  return problems
}

function compareLevel (declaredProps, realObj, ctx) {
  const problems = []
  const declaredKeys = Object.keys(declaredProps || {})
  const realKeys = Object.keys(realObj || {})

  for (const key of declaredKeys) {
    if (isExcepted(ctx, key, 'conditional')) continue
    if (!realKeys.includes(key)) {
      problems.push(ctx.label + '.' + key + ' 文档声明了，但真实响应里没有')
    }
  }
  for (const key of realKeys) {
    if (isExcepted(ctx, key, 'extra')) continue
    if (!declaredKeys.includes(key)) {
      problems.push(ctx.label + '.' + key + ' 真实响应里有，但文档没声明')
    }
  }
  return problems
}

/* ------------------------------------------------------------------ */
/* 夹具                                                                 */
/* ------------------------------------------------------------------ */

const ids = {}

/**
 * 夹具必须**在用例里**建，不能放 beforeAll：
 * 全局 beforeEach 会 TRUNCATE 全部业务表（tests/setup/test-setup.js），
 * 放 beforeAll 建的用户/管理员在用例跑之前就被清掉了 → 令牌一律 401。
 */
async function makeFixtures () {
  const {
    Administrator, User, Product, ProductCategory, Partner, Order, Address, Cart, Notification,
    CouponTemplate, UserCoupon, AfterSale, OperationLog, AuditLog, UserPointBalance, PointTransaction,
    PaymentReconciliationRecord, PartnerOrder, PartnerOrderItem, PartnerAddress, Bundle, BundleItem,
    Promotion, ExportJob, SystemConfig
  } = TestDatabase.getSequelize().models

  const admin = await Administrator.create({
    username: 'os_admin', password: 'OsPwd#1234', role: 'super_admin', is_active: true
  })
  ids.adminToken = TestHelpers.generateAdminToken(admin)

  const user = await User.create(await TestDataFactory.createUser({
    country_code: '+86', phone: '13900008888'
  }))
  ids.userToken = TestHelpers.generateToken(user)
  ids.userId = user.id
  ids.userPhone = user.phone
  ids.referralCode = user.referral_code

  const category = await ProductCategory.create(await TestDataFactory.createProductCategory())
  const product = await Product.create({
    name: '契约商品', price: 10, stock: 5, status: 'active',
    category_id: category.id, image: '/uploads/probe.png'
  })
  ids.productId = product.id
  await Product.create({
    name: '契约商品2', price: 12, stock: 3, status: 'active', category_id: category.id
  })

  const partner = await Partner.create(await TestDataFactory.createPartner())
  ids.partnerToken = TestHelpers.generatePartnerToken(partner)
  ids.partnerId = partner.id

  const order = await Order.create(TestDataFactory.createOrder(user.id))
  ids.orderId = order.id

  const address = await Address.create(await TestDataFactory.createAddress(user.id))
  ids.addressId = address.id

  await Cart.create({ ...TestDataFactory.createCart(user.id, product.id), price: 10 })
  await Notification.create({
    user_id: user.id, type: 'system', data: { order_no: 'X' }, link: null, is_read: false
  })

  // 抵扣券：可领列表要求 active + 在有效期内 + 未超总量
  const template = await CouponTemplate.create({
    name: '契约券',
    amount: 10,
    min_spend: 100,
    total: 10,
    per_user: 1,
    valid_from: new Date(Date.now() - 86400000),
    valid_to: new Date(Date.now() + 86400000),
    scope: { type: 'all', ids: [] },
    status: 'active'
  })
  ids.templateId = template.id
  await UserCoupon.create({
    template_id: template.id,
    user_id: user.id,
    code: 'CP' + Date.now() + 'A',
    status: 'unused',
    expire_at: new Date(Date.now() + 86400000)
  })

  await AfterSale.create({
    order_id: order.id, user_id: user.id, type: 'refund', reason: '契约', status: 'pending'
  })
  const opLog = await OperationLog.create(TestDataFactory.createOperationLog(admin.id, 'os_admin'))
  ids.logId = opLog.id
  await AuditLog.create(TestDataFactory.createAuditLog({ actor_id: user.id }))
  await UserPointBalance.create({ user_id: user.id, balance: 10 })
  await PointTransaction.create(TestDataFactory.createPointTransaction(user.id, { balance_after: 10 }))

  const recon = await PaymentReconciliationRecord.create({
    order_type: 'retail',
    order_id: order.id,
    order_no: 'PROBE' + Date.now(),
    amount: 10,
    currency_code: 'THB',
    total_amount_thb: 10,
    user_id: user.id,
    reconcile_status: 'pending'
  })
  ids.reconId = recon.id

  const regions = await seedRegionsBaseline()
  ids.provinceId = regions.province.id
  ids.districtId = regions.districts[0].id
  ids.postalCode = regions.subDistricts[0].postal_code

  const partnerOrder = await PartnerOrder.create(TestDataFactory.createPartnerOrder(partner.id))
  ids.partnerOrderId = partnerOrder.id
  await PartnerOrderItem.create(TestDataFactory.createPartnerOrderItem(partnerOrder.id, product.id))
  await PartnerAddress.create(TestDataFactory.createPartnerAddress(partner.id, { is_default: true }))

  const bundle = await Bundle.create({ name: '契约组合', price: 99 })
  ids.bundleId = bundle.id
  await BundleItem.create({ bundle_id: bundle.id, product_id: product.id, quantity: 2 })
  await Promotion.create({
    name: '契约促销',
    type: 'discount',
    discount_value: 10,
    start_at: new Date(Date.now() - 86400000),
    end_at: new Date(Date.now() + 86400000),
    status: 'active'
  })
  await ExportJob.create({
    admin_id: admin.id, admin_username: 'os_admin', type: 'users', status: 'done'
  })
  await SystemConfig.create(TestDataFactory.createSystemConfig({
    config_key: 'probe_key', config_value: 'v', config_type: 'text'
  }))
  ids.systemConfigKey = 'probe_key'
  await seedSystemConfigBaseline()
}

/* ------------------------------------------------------------------ */
/* 能拿到真实响应的 GET 接口                                            */
/* ------------------------------------------------------------------ */

const PAGE = '?page=1&pageSize=5&limit=5&offset=0'

/**
 * op → { path, token }
 * token: 'admin' | 'user' | 'partner' | 'none'
 *
 * 不收进来的：
 *   - 返回 CSV / 二进制文件的（各种 export.csv、admin 的 export、export/jobs/:id/download）：
 *     它们不是 JSON 响应，字段比对没有意义；
 *   - GET /api/portal-build：读服务器上的构建信息文件，本机没跑过构建 → 500；
 *   - GET /api/{users,auth}/password-reset-link：需要一个真实的一次性令牌，构造不出来。
 */
const TARGETS = [
  { op: 'GET /api/addresses', path: '/api/addresses' + PAGE, token: 'user' },
  { op: 'GET /api/addresses/:id', path: '/api/addresses/${addressId}', token: 'user' },
  { op: 'GET /api/admin/administrators', path: '/api/admin/administrators' + PAGE, token: 'admin' },
  { op: 'GET /api/admin/after-sales', path: '/api/admin/after-sales' + PAGE, token: 'admin' },
  { op: 'GET /api/admin/audit-logs', path: '/api/admin/audit-logs' + PAGE, token: 'admin' },
  { op: 'GET /api/admin/bundles', path: '/api/admin/bundles' + PAGE, token: 'admin' },
  { op: 'GET /api/admin/coupon-templates', path: '/api/admin/coupon-templates' + PAGE, token: 'admin' },
  { op: 'GET /api/admin/coupon-templates/:id/instances', path: '/api/admin/coupon-templates/${templateId}/instances' + PAGE, token: 'admin' },
  { op: 'GET /api/admin/export/jobs', path: '/api/admin/export/jobs' + PAGE, token: 'admin' },
  { op: 'GET /api/admin/health-check', path: '/api/admin/health-check', token: 'admin' },
  { op: 'GET /api/admin/me', path: '/api/admin/me', token: 'admin' },
  { op: 'GET /api/admin/metrics', path: '/api/admin/metrics', token: 'admin' },
  { op: 'GET /api/admin/operation-logs', path: '/api/admin/operation-logs' + PAGE, token: 'admin' },
  { op: 'GET /api/admin/operation-logs/:id', path: '/api/admin/operation-logs/${logId}', token: 'admin' },
  { op: 'GET /api/admin/orders', path: '/api/admin/orders' + PAGE, token: 'admin' },
  { op: 'GET /api/admin/orders/:id', path: '/api/admin/orders/${orderId}', token: 'admin' },
  { op: 'GET /api/admin/orders/export', path: '/api/admin/orders/export', token: 'admin' },
  { op: 'GET /api/admin/partner-orders', path: '/api/admin/partner-orders' + PAGE, token: 'admin' },
  { op: 'GET /api/admin/partners', path: '/api/admin/partners' + PAGE, token: 'admin' },
  { op: 'GET /api/admin/points/overview', path: '/api/admin/points/overview', token: 'admin' },
  { op: 'GET /api/admin/points/users', path: '/api/admin/points/users' + PAGE, token: 'admin' },
  { op: 'GET /api/admin/points/users/:userId/transactions', path: '/api/admin/points/users/${userId}/transactions' + PAGE, token: 'admin' },
  { op: 'GET /api/admin/product-categories', path: '/api/admin/product-categories' + PAGE, token: 'admin' },
  { op: 'GET /api/admin/promotions', path: '/api/admin/promotions' + PAGE, token: 'admin' },
  { op: 'GET /api/admin/reconciliation', path: '/api/admin/reconciliation' + PAGE, token: 'admin' },
  { op: 'GET /api/admin/reconciliation/:id', path: '/api/admin/reconciliation/${reconId}', token: 'admin' },
  { op: 'GET /api/admin/statistics/comprehensive', path: '/api/admin/statistics/comprehensive', token: 'admin' },
  { op: 'GET /api/admin/statistics/order-trend', path: '/api/admin/statistics/order-trend', token: 'admin' },
  { op: 'GET /api/admin/statistics/overview', path: '/api/admin/statistics/overview', token: 'admin' },
  { op: 'GET /api/admin/statistics/user-trend', path: '/api/admin/statistics/user-trend', token: 'admin' },
  { op: 'GET /api/admin/users', path: '/api/admin/users' + PAGE, token: 'admin' },
  { op: 'GET /api/admin/users/:userId/addresses', path: '/api/admin/users/${userId}/addresses', token: 'admin' },
  { op: 'GET /api/admin/validate-token', path: '/api/admin/validate-token', token: 'admin' },
  { op: 'GET /api/administrative-regions/all', path: '/api/administrative-regions/all', token: 'none' },
  { op: 'GET /api/administrative-regions/districts/:id/sub-districts', path: '/api/administrative-regions/districts/${districtId}/sub-districts', token: 'none' },
  { op: 'GET /api/administrative-regions/postal-code/:code', path: '/api/administrative-regions/postal-code/${postalCode}', token: 'none' },
  { op: 'GET /api/administrative-regions/provinces', path: '/api/administrative-regions/provinces', token: 'none' },
  { op: 'GET /api/administrative-regions/provinces/:id/districts', path: '/api/administrative-regions/provinces/${provinceId}/districts', token: 'none' },
  { op: 'GET /api/auth/check-phone/:phone', path: '/api/auth/check-phone/${userPhone}', token: 'none' },
  { op: 'GET /api/auth/points/balance', path: '/api/auth/points/balance', token: 'user' },
  { op: 'GET /api/auth/points/transactions', path: '/api/auth/points/transactions' + PAGE, token: 'user' },
  { op: 'GET /api/auth/profile', path: '/api/auth/profile', token: 'user' },
  { op: 'GET /api/auth/profile/metrics', path: '/api/auth/profile/metrics', token: 'user' },
  { op: 'GET /api/auth/verify', path: '/api/auth/verify', token: 'user' },
  { op: 'GET /api/auth/verify-referral/:code', path: '/api/auth/verify-referral/${referralCode}', token: 'none' },
  { op: 'GET /api/bundles', path: '/api/bundles' + PAGE, token: 'none' },
  { op: 'GET /api/bundles/:id', path: '/api/bundles/${bundleId}', token: 'none' },
  { op: 'GET /api/cart', path: '/api/cart', token: 'user' },
  { op: 'GET /api/coupons/available', path: '/api/coupons/available' + PAGE, token: 'user' },
  { op: 'GET /api/coupons/mine', path: '/api/coupons/mine', token: 'user' },
  { op: 'GET /api/health', path: '/api/health', token: 'none' },
  { op: 'GET /api/notifications', path: '/api/notifications' + PAGE, token: 'user' },
  { op: 'GET /api/notifications/unread-count', path: '/api/notifications/unread-count', token: 'user' },
  { op: 'GET /api/orders', path: '/api/orders' + PAGE, token: 'user' },
  { op: 'GET /api/orders/:id', path: '/api/orders/${orderId}', token: 'user' },
  { op: 'GET /api/orders/after-sales/mine', path: '/api/orders/after-sales/mine' + PAGE, token: 'user' },
  { op: 'GET /api/partner/addresses', path: '/api/partner/addresses', token: 'partner' },
  { op: 'GET /api/partner/me', path: '/api/partner/me', token: 'partner' },
  { op: 'GET /api/partner/orders', path: '/api/partner/orders' + PAGE, token: 'partner' },
  { op: 'GET /api/partner/orders/:id', path: '/api/partner/orders/${partnerOrderId}', token: 'partner' },
  { op: 'GET /api/partner/products', path: '/api/partner/products' + PAGE, token: 'partner' },
  { op: 'GET /api/product-categories', path: '/api/product-categories' + PAGE, token: 'none' },
  { op: 'GET /api/products', path: '/api/products' + PAGE, token: 'admin' },
  { op: 'GET /api/products/:id', path: '/api/products/${productId}', token: 'admin' },
  { op: 'GET /api/products/content-summary', path: '/api/products/content-summary', token: 'admin' },
  { op: 'GET /api/security/captcha', path: '/api/security/captcha', token: 'none' },
  { op: 'GET /api/system-config', path: '/api/system-config' + PAGE, token: 'admin' },
  { op: 'GET /api/system-config/:key', path: '/api/system-config/${systemConfigKey}', token: 'admin' },
  { op: 'GET /api/system-config/public', path: '/api/system-config/public', token: 'none' },
  { op: 'GET /api/users/check-phone/:phone', path: '/api/users/check-phone/${userPhone}', token: 'none' },
  { op: 'GET /api/users/points/balance', path: '/api/users/points/balance', token: 'user' },
  { op: 'GET /api/users/points/transactions', path: '/api/users/points/transactions' + PAGE, token: 'user' },
  { op: 'GET /api/users/profile', path: '/api/users/profile', token: 'user' },
  { op: 'GET /api/users/profile/metrics', path: '/api/users/profile/metrics', token: 'user' },
  { op: 'GET /api/users/verify', path: '/api/users/verify', token: 'user' },
  { op: 'GET /api/users/verify-referral/:code', path: '/api/users/verify-referral/${referralCode}', token: 'none' }
]

describe('OpenAPI 响应形状 ↔ 真实响应', () => {
  it('OS-1 文档登记的响应形状必须与真实响应一致', async () => {
    await makeFixtures()

    const doc = readOpenApi()
    const schemas = doc.components?.schemas || {}

    // 反向验证：往文档里注入一个后端根本不返回的字段。
    // 注意：data 的 schema 可能是 $ref（指向组件），得**解引用之后**再注入，
    // 否则注入落空 → 测试照样绿 → 反向验证等于没做。
    if (INJECT) {
      const target = doc.paths['/api/admin/users']?.get
      const raw = target?.responses?.['200']?.content?.['application/json']?.schema
      const resolved = resolveSchema(raw, schemas)
      const dataSchema = resolved?.properties?.data
        ? resolveSchema(resolved.properties.data, schemas)
        : null
      if (dataSchema?.properties) {
        dataSchema.properties.__契约反向验证_不存在的字段__ = { type: 'string' }
      } else {
        throw new Error('反向验证注入失败：找不到 GET /api/admin/users 的 data schema')
      }
    }

    const tokenOf = (who) => ({
      admin: ids.adminToken,
      user: ids.userToken,
      partner: ids.partnerToken
    })[who]

    const checked = []
    const problems = []
    const skipped = []

    for (const target of TARGETS) {
      const path = target.path.replace(/\$\{(\w+)\}/g, (_, key) => String(ids[key]))
      const [method, expressPath] = target.op.split(' ')
      const opDoc = doc.paths[toOpenApiPath(expressPath)]?.[method.toLowerCase()]
      if (!opDoc) {
        skipped.push(target.op + '（文档里没有这个操作）')
        continue
      }
      const content = opDoc.responses?.['200']?.content
      const declared = resolveSchema(Object.values(content || {})[0]?.schema, schemas)
      if (!declared || !declared.properties) {
        skipped.push(target.op + '（文档 200 响应没有可解析的 schema）')
        continue
      }

      let res
      try {
        const req = request(app).get(path)
        const token = tokenOf(target.token)
        if (token) req.set('Authorization', 'Bearer ' + token)
        res = await req
      } catch (err) {
        skipped.push(target.op + '（请求异常：' + err.message + '）')
        continue
      }
      if (res.status !== 200) {
        skipped.push(target.op + '（HTTP ' + res.status + '）')
        continue
      }
      const body = res.body && typeof res.body === 'object' ? res.body : null
      if (!body) {
        skipped.push(target.op + '（响应不是 JSON 对象）')
        continue
      }

      checked.push(target.op)

      // 顶层
      const topDeclared = Object.keys(declared.properties).filter(k => !ENVELOPE_FIELDS.has(k))
      const topReal = Object.keys(body)
      for (const key of topDeclared) {
        if (isExcepted({ op: target.op, level: 'top' }, key, 'conditional')) continue
        if (!topReal.includes(key)) {
          problems.push(target.op + ' 顶层 ' + key + ' 文档声明了，但真实响应里没有')
        }
      }
      for (const key of topReal) {
        if (isExcepted({ op: target.op, level: 'top' }, key, 'extra')) continue
        if (!ENVELOPE_FIELDS.has(key) && !topDeclared.includes(key)) {
          problems.push(target.op + ' 顶层 ' + key + ' 真实响应里有，但文档没声明')
        }
      }

      // 顶层类型
      problems.push(...compareTypes(declared.properties, body, {
        op: target.op,
        level: 'top',
        label: target.op + ' 顶层',
        schemas
      }))

      // data 层
      if (!('data' in body)) continue
      const dataDeclared = resolveSchema(declared.properties.data, schemas)
      const realData = body.data
      if (Array.isArray(realData)) {
        if (!realData.length) {
          skipped.push(target.op + '（data 是空数组，核不了元素字段）')
          continue
        }
        const itemSchema = resolveSchema(dataDeclared?.items, schemas)
        if (!itemSchema || !itemSchema.properties) {
          skipped.push(target.op + '（data 是数组，但文档没登记元素 schema）')
          continue
        }
        problems.push(...compareLevel(itemSchema.properties, realData[0], {
          op: target.op,
          level: 'data[]',
          label: target.op + ' data[]'
        }))
        problems.push(...compareTypes(itemSchema.properties, realData[0], {
          op: target.op,
          level: 'data[]',
          label: target.op + ' data[]',
          schemas
        }))
      } else if (realData && typeof realData === 'object') {
        if (!dataDeclared || !dataDeclared.properties) {
          skipped.push(target.op + '（data 是对象，但文档没登记 data 的 schema）')
          continue
        }
        problems.push(...compareLevel(dataDeclared.properties, realData, {
          op: target.op,
          level: 'data',
          label: target.op + ' data'
        }))
        problems.push(...compareTypes(dataDeclared.properties, realData, {
          op: target.op,
          level: 'data',
          label: target.op + ' data',
          schemas
        }))
      }
    }

    console.log('已核对 ' + checked.length + ' 个 GET 操作')
    console.log('未核对 ' + skipped.length + ' 个（' + skipped.slice(0, 12).join(' / ') + '）')

    // ⚠️ 这一条是本用例的**命门**：历史上 checked.length 恒为 0，
    //   下面的断言于是恒真 —— 护栏形同虚设。
    expect(checked.length, '必须真的核对到接口（否则下面的断言是恒真的）').toBeGreaterThan(0)
    expect(checked.length, '核对到的接口数不该少于 60 个').toBeGreaterThanOrEqual(60)
    expect(problems, '文档与真实响应的形状不一致：\n' + problems.join('\n')).toEqual([])
  })

  it('OS-2 形状例外白名单必须带复查期限，且没过期', () => {
    const today = Date.now()
    const problems = []
    for (const e of SHAPE_EXCEPTIONS) {
      if (!e.reviewBy) {
        problems.push(e.op + ' / ' + e.level + ' / ' + e.key + ' 没写 reviewBy —— 白名单必须带复查期限')
        continue
      }
      const t = new Date(e.reviewBy).getTime()
      if (Number.isNaN(t)) {
        problems.push(e.op + ' / ' + e.level + ' / ' + e.key + ' 的 reviewBy 不是合法日期')
        continue
      }
      if (t < today) {
        problems.push(e.op + ' / ' + e.level + ' / ' + e.key + ' 的复查期限已过（' + e.reviewBy + '）')
      }
      if (!e.reason) {
        problems.push(e.op + ' / ' + e.level + ' / ' + e.key + ' 没写 reason')
      }
    }
    expect(problems, '白名单到期 / 缺期：\n' + problems.join('\n')).toEqual([])
  })

  it('OS-3 TARGETS 必须覆盖 openapi.json 里所有 GET；例外必须写理由与 reviewBy', () => {
    // TARGETS 是**硬编码清单**（第 86 轮）：新加一个 GET 接口时它不会自动包含进去，
    // 于是那个接口的文档形状永远不被核对，而命门（>= 60）照样绿 —— 典型的口径漂移。
    // 这条把「清单 vs openapi 的 GET 全集」钉住：要么进 TARGETS，要么进下面的例外表（带理由与期限）。
    const UNCHECKABLE = [
      { op: 'GET /api/admin/export/jobs/:id/download', reason: '二进制下载，不是 JSON 响应', reviewBy: '2027-03-31' },
      { op: 'GET /api/admin/export/orders', reason: '导出（CSV/流），不是 JSON 响应', reviewBy: '2027-03-31' },
      { op: 'GET /api/admin/export/users', reason: '导出（CSV/流），不是 JSON 响应', reviewBy: '2027-03-31' },
      { op: 'GET /api/admin/operation-logs/export.csv', reason: 'CSV', reviewBy: '2027-03-31' },
      { op: 'GET /api/admin/partner-orders/export', reason: '导出（CSV/流）', reviewBy: '2027-03-31' },
      { op: 'GET /api/admin/partners/export.csv', reason: 'CSV', reviewBy: '2027-03-31' },
      { op: 'GET /api/admin/reconciliation/export', reason: '导出（CSV/流）', reviewBy: '2027-03-31' },
      { op: 'GET /api/admin/users/export.csv', reason: 'CSV', reviewBy: '2027-03-31' },
      { op: 'GET /api/auth/password-reset-link', reason: '需要真实的一次性令牌，构造不出来', reviewBy: '2027-03-31' },
      { op: 'GET /api/portal-build', reason: '读服务器上的构建信息文件，本机没跑过构建 → 500', reviewBy: '2027-03-31' },
      { op: 'GET /api/products/export.csv', reason: 'CSV', reviewBy: '2027-03-31' },
      { op: 'GET /api/users/password-reset-link', reason: '需要真实的一次性令牌，构造不出来', reviewBy: '2027-03-31' }
    ]

    const doc = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/openapi.json'), 'utf8'))
    const gets = []
    for (const [p, item] of Object.entries(doc.paths || {})) {
      if (item.get) gets.push('GET ' + p.replace(/\{([^}]+)\}/g, ':$1'))
    }
    const covered = new Set(TARGETS.map(t => t.op))
    const excluded = new Set(UNCHECKABLE.map(x => x.op))
    const missing = gets.filter(op => !covered.has(op) && !excluded.has(op))
    expect(
      missing,
      '这些 GET 既不在 TARGETS 里、也没登记例外 → 它们的文档形状永远不被核对：\n' + missing.join('\n') +
      '\n→ 加进 TARGETS（能拿到真实响应就核对），或加进 UNCHECKABLE 并写理由与 reviewBy'
    ).toEqual([])

    const today = Date.now()
    const bad = []
    for (const x of UNCHECKABLE) {
      if (!x.reason) bad.push(x.op + ' 没写 reason')
      const t = new Date(x.reviewBy).getTime()
      if (!x.reviewBy || Number.isNaN(t)) bad.push(x.op + ' 的 reviewBy 缺失或不是合法日期')
      else if (t < today) bad.push(x.op + ' 的复查期限已过（' + x.reviewBy + '）')
      if (covered.has(x.op)) bad.push(x.op + ' 已经在 TARGETS 里了 —— 从 UNCHECKABLE 删掉')
    }
    expect(bad, '例外表有问题：\n' + bad.join('\n')).toEqual([])
    expect(UNCHECKABLE.length, '例外超过 20 条 —— 该把能核对的补进 TARGETS 了').toBeLessThanOrEqual(20)
  })
})
