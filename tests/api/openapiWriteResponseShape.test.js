/**
 * OpenAPI **写接口**响应形状 ↔ 真实响应（WS-1 ~ WS-3）
 * =======================================================
 *
 * ## 为什么要有这条门禁
 *
 * OS-1（openapiResponseShape.test.js）只核对 **GET**：76 个 GET 操作的文档形状与类型。
 * 但项目里有 **105 个写接口**（POST / PUT / PATCH / DELETE），它们的文档从来没有
 * 被真实响应核对过 —— 文档说 `data: object`、实际返回一坨结构；文档说 200、
 * 实际返回 201；文档说金额是 number、实际是字符串…… 全都看不见。
 *
 * ## 这里守什么
 *
 *   WS-1  逐个**真打**这 105 个写接口（按依赖顺序编排），断言：
 *         - 响应状态码在文档登记的 codes 里（不许"文档只写 200、运行时给 201"）；
 *         - 顶层 / data 层的**键集合**与**标量类型**和文档一致（口径与 OS-1 完全相同，
 *           共用 helpers/responseShapeCompare.js）。
 *   WS-2  形状例外白名单必须带 reason + reviewBy，且没过期。
 *   WS-3  **覆盖门禁**：openapi.json 里每一个非 GET 操作，要么在 STEPS 里被真打，
 *         要么登记在 UNCHECKABLE（带理由与复查期限）—— 不许有接口漏网。
 *
 * ## 编排上的注意点
 *
 *   - 写接口有**副作用**与**依赖**：建 → 改 → 删必须按顺序；改密会让令牌失效，
 *     所以改密类步骤排在最后（或用独立账号）。
 *   - 全局 beforeEach 会 TRUNCATE 全部业务表 → 夹具必须在用例里建。
 *   - 限流在 NODE_ENV=test 下全关（middlewares/security.js），不会因为连打 105 个接口而 429。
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
import { toOpenApiPath, resolveSchema, makeShapeChecker } from './helpers/responseShapeCompare.js'
import { _getCaptchaAnswerForTests } from '@server/utils/captcha.js'

const ROOT = path.resolve(__dirname, '../..')

/* 反向验证开关：往某个写操作的文档 schema 里注入一个后端根本不返回的字段，本文件必须转红 */
const INJECT = process.env.OPENAPI_WRITE_SHAPE_INJECT === '1'

/** 1x1 PNG（上传类接口用） */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

/** 形状例外白名单：每条必须带 reason + reviewBy（WS-2 把关） */
const EXCEPTIONS = [
  {
    op: 'POST /api/orders',
    level: 'data',
    key: 'deduplicated',
    kind: 'conditional',
    reason: '只有幂等键命中（重复提交）时才会出现',
    reviewBy: '2027-06-30'
  },
  {
    op: 'POST /api/orders',
    level: 'data',
    key: 'user',
    kind: 'conditional',
    reason: '只有游客下单（自动注册 / 复用账号）时才会回带账号信息',
    reviewBy: '2027-06-30'
  },
  {
    op: 'POST /api/orders',
    level: 'data',
    key: 'token',
    kind: 'conditional',
    reason: '只有游客下单时才会回带令牌',
    reviewBy: '2027-06-30'
  },
  {
    op: 'POST /api/orders',
    level: 'data',
    key: 'autoRegistered',
    kind: 'conditional',
    reason: '只有游客下单且自动注册时才会出现',
    reviewBy: '2027-06-30'
  },
  {
    op: 'POST /api/orders',
    level: 'data',
    key: 'accountReused',
    kind: 'conditional',
    reason: '只有游客下单且复用了已有账号时才会出现',
    reviewBy: '2027-06-30'
  },
  {
    op: 'POST /api/admin/init',
    level: 'data',
    key: 'password',
    kind: 'conditional',
    reason: '配置了 INIT_ADMIN_PASSWORD 时不回带初始口令（生产必须配置）',
    reviewBy: '2027-06-30'
  },
  {
    op: 'PUT /api/cart/:id',
    level: 'data',
    key: 'bundle',
    kind: 'conditional',
    reason: '单品行没有 bundle 键（只有组合包行才带）',
    reviewBy: '2027-06-30'
  },
  {
    op: 'POST /api/users/forgot-password',
    level: 'top',
    key: 'dev_otp',
    kind: 'extra',
    reason: '仅 NODE_ENV=test 返回（给自动化测试用），生产不返回',
    reviewBy: '2027-06-30'
  },
  {
    op: 'POST /api/auth/forgot-password',
    level: 'top',
    key: 'dev_otp',
    kind: 'extra',
    reason: '仅 NODE_ENV=test 返回（给自动化测试用），生产不返回',
    reviewBy: '2027-06-30'
  }
]

const checker = makeShapeChecker(EXCEPTIONS)

/** 运行时 ids（夹具与上一步响应里捕获的） */
const ids = {}

/**
 * 无法构造出成功响应的写接口 —— 必须写理由与复查期限（WS-3 把关）。
 * 能核对的**一律不许**往这里塞。
 */
const UNCHECKABLE = []

function readOpenApi () {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/openapi.json'), 'utf8'))
}

/* ------------------------------------------------------------------ */
/* 夹具                                                                 */
/* ------------------------------------------------------------------ */

async function makeFixtures () {
  const {
    Administrator, User, Product, ProductCategory, Partner, Order, OrderItem, Address, Cart, Notification,
    CouponTemplate, UserCoupon, AfterSale, PaymentReconciliationRecord, PartnerOrder,
    PartnerOrderItem, PartnerAddress, Bundle, BundleItem, Promotion, ExportJob, SystemConfig,
    UserPointBalance
  } = TestDatabase.getSequelize().models

  const admin = await Administrator.create({
    username: 'ws_admin', password: 'WsPwd#1234', role: 'super_admin', is_active: true
  })
  ids.adminToken = TestHelpers.generateAdminToken(admin)
  ids.adminId = admin.id

  const user = await User.create(await TestDataFactory.createUser({
    country_code: '+86', phone: '13900007777'
  }))
  ids.userToken = TestHelpers.generateToken(user)
  ids.userId = user.id
  ids.userPhone = user.phone
  ids.userCountry = user.country_code

  // 管理端操作用（改状态 / 重置密码 / 生成改密链接 / 删除）
  const user2 = await User.create(await TestDataFactory.createUser({
    country_code: '+86', phone: '13900007778'
  }))
  ids.user2Id = user2.id

  // 改密 / 注销用：独立账号，避免顶掉主账号的令牌
  const user3 = await User.create(await TestDataFactory.createUser({
    country_code: '+86', phone: '13900007779'
  }))
  ids.user3Token = TestHelpers.generateToken(user3)
  ids.user3Id = user3.id
  ids.user3Phone = user3.phone

  const user4 = await User.create(await TestDataFactory.createUser({
    country_code: '+86', phone: '13900007780'
  }))
  ids.user4Token = TestHelpers.generateToken(user4)
  ids.user4Id = user4.id

  // 登出 / 找回密码 / 改密 / 注销 各自用**独立账号**：这些操作会让令牌失效
  // （token_version + 1 或会话核销），共用一个账号会把后面的步骤打成 401。
  const extraPhones = ['13900007781', '13900007782', '13900007783', '13900007784', '13900007785', '13900007786', '13900007787', '13900007788']
  const extraUsers = []
  for (const phone of extraPhones) {
    extraUsers.push(await User.create(await TestDataFactory.createUser({ country_code: '+86', phone })))
  }
  ids.logoutTokenA = TestHelpers.generateToken(extraUsers[0])
  ids.logoutTokenB = TestHelpers.generateToken(extraUsers[1])
  ids.resetPhoneA = extraUsers[2].phone
  ids.resetPhoneB = extraUsers[3].phone
  ids.pwdTokenA = TestHelpers.generateToken(extraUsers[4])
  ids.pwdTokenB = TestHelpers.generateToken(extraUsers[5])
  ids.delTokenA = TestHelpers.generateToken(extraUsers[6])
  ids.delTokenB = TestHelpers.generateToken(extraUsers[7])
  // 管理端/合作方登出也使用独立账号行：logout 会递增 token_version，不能影响共享 token
  const wsLogoutAdmin = await TestHelpers.createAdminUser({ role: 'admin' })
  ids.adminLogoutToken = TestHelpers.generateAdminToken(wsLogoutAdmin)
  const wsLogoutPartner = await Partner.create(TestDataFactory.createPartner({ login: 'ws_logout_partner' }))
  ids.partnerLogoutToken = TestHelpers.generatePartnerToken(wsLogoutPartner)

  // 管理端「重置密码 / 生成改密链接」要一个**启用中**的账号（被禁用的账号会被拒），
  // 且不能与其它步骤共用（改密会顶掉会话）
  const linkUser = await User.create(await TestDataFactory.createUser({
    country_code: '+86', phone: '13900007789'
  }))
  ids.linkUserId = linkUser.id

  const partner = await Partner.create(TestDataFactory.createPartner({ login: 'ws_partner' }))
  ids.partnerToken = TestHelpers.generatePartnerToken(partner)
  ids.partnerId = partner.id
  ids.partnerLogin = partner.login

  const category = await ProductCategory.create(await TestDataFactory.createProductCategory())
  ids.categoryId = category.id

  const product = await Product.create({
    name: '写门禁商品', price: 10, stock: 50, status: 'active',
    category_id: category.id, image: '/uploads/probe.png'
  })
  ids.productId = product.id

  // 合作方下单有起订量（MOQ，默认 50）→ 单独给一个库存充足的合作方商品
  const partnerProduct = await Product.create({
    name: '写门禁合作方商品', price: 10, stock: 500, status: 'active', category_id: category.id
  })
  ids.partnerProductId = partnerProduct.id

  const address = await Address.create(TestDataFactory.createAddress(user.id))
  ids.addressId = address.id

  const partnerAddress = await PartnerAddress.create(
    TestDataFactory.createPartnerAddress(partner.id, { is_default: true })
  )
  ids.partnerAddressId = partnerAddress.id

  const template = await CouponTemplate.create({
    name: '写门禁券', amount: 10, min_spend: 100, total: 10, per_user: 5,
    valid_from: new Date(Date.now() - 86400000), valid_to: new Date(Date.now() + 86400000),
    scope: { type: 'all', ids: [] }, status: 'active'
  })
  ids.templateId = template.id

  const instance = await UserCoupon.create({
    template_id: template.id, user_id: user.id, code: 'WS' + Date.now() + 'A',
    status: 'unused', expire_at: new Date(Date.now() + 86400000)
  })
  ids.couponInstanceId = instance.id

  const order1 = await Order.create(TestDataFactory.createOrder(user.id, { status: 'pending' }))
  ids.order1Id = order1.id
  const order2 = await Order.create(TestDataFactory.createOrder(user.id, {
    status: 'pending', payment_method: 'online'
  }))
  ids.order2Id = order2.id
  const order3 = await Order.create(TestDataFactory.createOrder(user.id, { status: 'pending' }))
  ids.order3Id = order3.id
  // 取消订单要一个**没被其它步骤动过**的 pending 单
  const order4 = await Order.create(TestDataFactory.createOrder(user.id, { status: 'pending' }))
  ids.order4Id = order4.id
  for (const oid of [order1.id, order2.id, order3.id, order4.id]) {
    await OrderItem.create(TestDataFactory.createOrderItem(oid, product.id))
  }

  const afterSale = await AfterSale.create({
    order_id: order1.id, user_id: user.id, type: 'refund', reason: '写门禁', status: 'pending'
  })
  ids.afterSaleId = afterSale.id

  const partnerOrder = await PartnerOrder.create(TestDataFactory.createPartnerOrder(partner.id, {
    status: 'pending_payment'
  }))
  ids.partnerOrderId = partnerOrder.id
  await PartnerOrderItem.create(TestDataFactory.createPartnerOrderItem(partnerOrder.id, product.id))

  const recon = await PaymentReconciliationRecord.create({
    order_type: 'retail', order_id: order1.id, order_no: 'WS' + Date.now(),
    amount: 10, currency_code: 'THB', total_amount_thb: 10, user_id: user.id,
    reconcile_status: 'pending'
  })
  ids.reconId = recon.id

  const notification = await Notification.create({
    user_id: user.id, type: 'system', data: { order_no: 'X' }, link: null, is_read: false
  })
  ids.notificationId = notification.id

  const job = await ExportJob.create({
    admin_id: admin.id, admin_username: 'ws_admin', type: 'users', status: 'done'
  })
  ids.exportJobId = job.id

  await Cart.create({ ...TestDataFactory.createCart(user.id, product.id), price: 10 })
  await UserPointBalance.create({ user_id: user.id, balance: 10 })

  const bundle = await Bundle.create({ name: '写门禁组合', price: 99 })
  ids.bundleId = bundle.id
  await BundleItem.create({ bundle_id: bundle.id, product_id: product.id, quantity: 2 })

  await Promotion.create({
    name: '写门禁促销', type: 'threshold', rules: { tiers: [{ min: 100, off: 10 }] },
    scope: { type: 'all', ids: [] }, status: 'active',
    start_at: new Date(Date.now() - 86400000), end_at: new Date(Date.now() + 86400000)
  })

  await SystemConfig.create(TestDataFactory.createSystemConfig({
    config_key: 'ws_probe_key', config_value: 'v', config_type: 'text'
  }))
  ids.systemConfigKey = 'ws_probe_key'
  await seedSystemConfigBaseline()
  await seedRegionsBaseline()
}
/* ------------------------------------------------------------------ */
/* 步骤表：按依赖顺序编排的写接口调用                                   */
/* ------------------------------------------------------------------ */
/*
 * 字段：
 *   op       'METHOD /path'（Express 写法，与 openapi.json 对应）
 *   method   小写 http 方法
 *   path     支持 ${id} 占位符（从 ids 取）
 *   token    'admin' | 'user' | 'user3' | 'user4' | 'partner' | null
 *   body     对象，或 (ids) => 对象
 *   attach   { field, filename, buffer, mime }（multipart）
 *   headers  (ids) => 对象
 *   capture  (body, res) => void（把响应里的 id / token 存进 ids）
 *   helper   true = 不是写接口，只是为后续步骤做准备（不参与形状比对）
 */

const PRE_STEPS = [
  {
    op: 'POST /api/admin/init',
    method: 'post',
    path: '/api/admin/init',
    token: null,
    headers: () => ({ 'x-init-secret': ids.initSecret }),
    body: () => ({ username: 'ws_init_admin', password: 'WsInit#1234', initSecret: ids.initSecret })
  }
]

const STEPS = [
  /* ---------------- 管理员账号 ---------------- */
  {
    op: 'POST /api/admin/login', method: 'post', path: '/api/admin/login', token: null,
    body: () => ({ username: 'ws_admin', password: 'WsPwd#1234' })
  },
  {
    op: 'POST /api/admin/administrators', method: 'post', path: '/api/admin/administrators', token: 'admin',
    body: () => ({ username: 'ws_admin2', password: 'WsPwd#1234', email: 'ws2@example.com', role: 'operator' }),
    capture: (body) => { ids.admin2Id = body?.data?.id }
  },
  {
    op: 'PUT /api/admin/administrators/:id', method: 'put', path: '/api/admin/administrators/${admin2Id}', token: 'admin',
    body: () => ({ email: 'ws2b@example.com', role: 'admin', real_name: '写门禁', phone: '13800138000' })
  },
  {
    op: 'PUT /api/admin/administrators/:id/reset-password', method: 'put', path: '/api/admin/administrators/${admin2Id}/reset-password', token: 'admin',
    body: () => ({ password: 'WsNew#1234' })
  },
  {
    op: 'DELETE /api/admin/administrators/:id', method: 'delete', path: '/api/admin/administrators/${admin2Id}', token: 'admin'
  },

  /* ---------------- 合作方 ---------------- */
  {
    op: 'POST /api/admin/partners', method: 'post', path: '/api/admin/partners', token: 'admin',
    body: () => ({
      login: 'ws_api_partner', password: 'WsPwd#1234', display_name: '写门禁合作方',
      discount_percent: 15, account_kind: 'dealer', is_active: true
    }),
    capture: (body) => { ids.apiPartnerId = body?.data?.id }
  },
  {
    op: 'PUT /api/admin/partners/:id', method: 'put', path: '/api/admin/partners/${apiPartnerId}', token: 'admin',
    body: () => ({ display_name: '写门禁合作方改', discount_percent: 20, account_kind: 'agent', is_active: true })
  },
  {
    op: 'PUT /api/admin/partners/:id/password', method: 'put', path: '/api/admin/partners/${apiPartnerId}/password', token: 'admin',
    body: () => ({ password: 'WsNew#1234' })
  },
  {
    op: 'POST /api/admin/partners/import', method: 'post', path: '/api/admin/partners/import', token: 'admin',
    attach: { field: 'file', filename: 'partners.csv', mime: 'text/csv', buffer: () => Buffer.from('login,display_name,account_kind,discount_percent,备注\nws_csv_partner,CSV 合作方,dealer,10,备注值\n,缺登录名,dealer,10,备注值2\n', 'utf8') }
  },
  {
    op: 'DELETE /api/admin/partners/:id', method: 'delete', path: '/api/admin/partners/${apiPartnerId}', token: 'admin'
  },
  {
    op: 'POST /api/partner/login', method: 'post', path: '/api/partner/login', token: null,
    body: () => ({ login: ids.partnerLogin, password: 'Abcd1234' })
  },
  {
    op: 'POST /api/partner/addresses', method: 'post', path: '/api/partner/addresses', token: 'partner',
    body: () => ({
      recipient_name: '写门禁收件人', phone: '900000001', phone_country_code: '+66',
      province: 'Bangkok', city: 'Bangkok', district: 'Pathum Wan', postal_code: '10330',
      detail: '写门禁地址', label: '仓库', is_default: false
    }),
    capture: (body) => { ids.apiPartnerAddressId = body?.data?.id }
  },
  {
    op: 'PUT /api/partner/addresses/:id', method: 'put', path: '/api/partner/addresses/${apiPartnerAddressId}', token: 'partner',
    body: () => ({ recipient_name: '写门禁收件人改', detail: '写门禁地址改' })
  },
  {
    op: 'PUT /api/partner/addresses/:id/default', method: 'put', path: '/api/partner/addresses/${apiPartnerAddressId}/default', token: 'partner'
  },
  {
    op: 'DELETE /api/partner/addresses/:id', method: 'delete', path: '/api/partner/addresses/${apiPartnerAddressId}', token: 'partner'
  },
  {
    op: 'POST /api/partner/orders', method: 'post', path: '/api/partner/orders', token: 'partner',
    body: () => ({
      partner_address_id: ids.partnerAddressId,
      // 合作方下单有起订量（默认 50）
      items: [{ product_id: ids.partnerProductId, quantity: 50 }],
      notes: '写门禁'
    }),
    capture: (body) => { ids.apiPartnerOrderId = body?.data?.id }
  },
  {
    op: 'POST /api/partner/orders/:id/confirm-payment', method: 'post', // 夹具里的合作方订单是 pending_payment（新建单已经是 submitted，不能再确认支付）
    path: '/api/partner/orders/${partnerOrderId}/confirm-payment', token: 'partner',
    body: () => ({})
  },
  {
    op: 'PUT /api/admin/partner-orders/:id/status', method: 'put', path: '/api/admin/partner-orders/${apiPartnerOrderId}/status', token: 'admin',
    // 新建的合作方订单是 submitted → 只能往 processing / cancelled 转
    body: () => ({ status: 'processing' })
  },

  /* ---------------- 商品 / 分类 / 组合包 / 促销 / 券 ---------------- */
  {
    op: 'POST /api/admin/product-categories', method: 'post', path: '/api/admin/product-categories', token: 'admin',
    body: () => ({ name: '写门禁分类', sort_order: 5 }),
    capture: (body) => { ids.apiCategoryId = body?.data?.id }
  },
  {
    op: 'PUT /api/admin/product-categories/:id', method: 'put', path: '/api/admin/product-categories/${apiCategoryId}', token: 'admin',
    body: () => ({ name: '写门禁分类改', sort_order: 6 })
  },
  {
    op: 'DELETE /api/admin/product-categories/:id', method: 'delete', path: '/api/admin/product-categories/${apiCategoryId}', token: 'admin'
  },
  {
    op: 'POST /api/products', method: 'post', path: '/api/products', token: 'admin',
    body: () => ({
      name: '写门禁新商品', price: 10, stock: 20, status: 'active', category_id: ids.categoryId,
      description: '描述', points: 0
    }),
    capture: (body) => { ids.apiProductId = body?.data?.id }
  },
  {
    op: 'PUT /api/products/:id', method: 'put', path: '/api/products/${apiProductId}', token: 'admin',
    body: () => ({ name: '写门禁新商品改', price: 12, stock: 20, stock_prev: 20, status: 'active', category_id: ids.categoryId })
  },
  {
    op: 'POST /api/products/:id/stock', method: 'post', path: '/api/products/${apiProductId}/stock', token: 'admin',
    body: () => ({ type: 'add', quantity: 5 })
  },
  {
    op: 'POST /api/products/bulk', method: 'post', path: '/api/products/bulk', token: 'admin',
    body: () => ({ ids: [ids.apiProductId], action: 'activate' })
  },
  {
    op: 'PATCH /api/products/bulk-content', method: 'patch', path: '/api/products/bulk-content', token: 'admin',
    body: () => ({ items: [{ id: ids.apiProductId, name_th: 'ไทย', description: '描述', description_th: 'คำอธิบาย', description_en: 'desc' }, { id: 999999, name_th: '不存在的商品' }] })
  },
  {
    op: 'POST /api/products/check-stock', method: 'post', path: '/api/products/check-stock', token: null,
    body: () => ({ productIds: [ids.apiProductId] })
  },
  {
    op: 'POST /api/products/import', method: 'post', path: '/api/products/import', token: 'admin',
    attach: { field: 'file', filename: 'products.csv', mime: 'text/csv', buffer: () => Buffer.from('name,price,stock,备注\n写门禁导入商品,10,5,备注值\n,10,5,缺名称\n', 'utf8') }
  },
  {
    op: 'DELETE /api/products/:id', method: 'delete', path: '/api/products/${apiProductId}', token: 'admin'
  },
  {
    op: 'POST /api/products/:id/restore', method: 'post', path: '/api/products/${apiProductId}/restore', token: 'admin'
  },
  {
    op: 'POST /api/upload/product-image', method: 'post', path: '/api/upload/product-image', token: 'admin',
    attach: { field: 'image', filename: 'ws.png', mime: 'image/png', buffer: () => PNG },
    capture: (body) => { ids.uploadedImage = body?.data?.filename || body?.data?.file || body?.data?.url }
  },
  {
    op: 'DELETE /api/upload/product-image/:filename', method: 'delete', path: '/api/upload/product-image/${uploadedImage}', token: 'admin'
  },
  {
    op: 'POST /api/admin/bundles', method: 'post', path: '/api/admin/bundles', token: 'admin',
    body: () => ({ name: '写门禁组合包', price: 99, status: 'active', items: [{ product_id: ids.productId, quantity: 2 }] }),
    capture: (body) => { ids.apiBundleId = body?.data?.id }
  },
  {
    op: 'PUT /api/admin/bundles/:id', method: 'put', path: '/api/admin/bundles/${apiBundleId}', token: 'admin',
    body: () => ({ name: '写门禁组合包改', price: 88, status: 'active', items: [{ product_id: ids.productId, quantity: 3 }] })
  },
  {
    op: 'PUT /api/admin/bundles/:id/status', method: 'put', path: '/api/admin/bundles/${apiBundleId}/status', token: 'admin',
    body: () => ({ status: 'inactive' })
  },
  {
    op: 'DELETE /api/admin/bundles/:id', method: 'delete', path: '/api/admin/bundles/${apiBundleId}', token: 'admin'
  },
  {
    op: 'POST /api/admin/promotions', method: 'post', path: '/api/admin/promotions', token: 'admin',
    body: () => ({
      type: 'threshold', name: '写门禁满减', rules: { tiers: [{ min: 100, off: 10 }] },
      scope: { type: 'all' }, status: 'active'
    }),
    capture: (body) => { ids.apiPromotionId = body?.data?.id }
  },
  {
    op: 'PUT /api/admin/promotions/:id', method: 'put', path: '/api/admin/promotions/${apiPromotionId}', token: 'admin',
    body: () => ({
      type: 'threshold', name: '写门禁满减改', rules: { tiers: [{ min: 200, off: 20 }] },
      scope: { type: 'all' }, status: 'active'
    })
  },
  {
    op: 'PUT /api/admin/promotions/:id/status', method: 'put', path: '/api/admin/promotions/${apiPromotionId}/status', token: 'admin',
    body: () => ({ status: 'inactive' })
  },
  {
    op: 'DELETE /api/admin/promotions/:id', method: 'delete', path: '/api/admin/promotions/${apiPromotionId}', token: 'admin'
  },
  {
    op: 'POST /api/admin/coupon-templates', method: 'post', path: '/api/admin/coupon-templates', token: 'admin',
    body: () => ({
      name: '写门禁券模板', amount: 10, min_spend: 100, total: 10, per_user: 2,
      scope: { type: 'all' }, status: 'active'
    }),
    capture: (body) => { ids.apiTemplateId = body?.data?.id }
  },
  {
    op: 'PUT /api/admin/coupon-templates/:id', method: 'put', path: '/api/admin/coupon-templates/${apiTemplateId}', token: 'admin',
    body: () => ({
      name: '写门禁券模板改', amount: 20, min_spend: 200, total: 20, per_user: 2,
      scope: { type: 'all' }, status: 'active'
    })
  },
  {
    op: 'PUT /api/admin/coupon-templates/:id/status', method: 'put', path: '/api/admin/coupon-templates/${apiTemplateId}/status', token: 'admin',
    body: () => ({ status: 'inactive' })
  },
  {
    op: 'POST /api/admin/coupons/grant', method: 'post', path: '/api/admin/coupons/grant', token: 'admin',
    body: () => ({ template_id: ids.templateId, user_ids: [ids.userId, 999999], note: '写门禁' })
  },
  {
    op: 'POST /api/admin/coupons/instances/:id/void', method: 'post', path: '/api/admin/coupons/instances/${couponInstanceId}/void', token: 'admin',
    body: () => ({ reason: '写门禁作废' })
  },
  {
    op: 'POST /api/coupons/claim', method: 'post', path: '/api/coupons/claim', token: 'user',
    body: () => ({ template_id: ids.templateId })
  },
  {
    op: 'DELETE /api/admin/coupon-templates/:id', method: 'delete', path: '/api/admin/coupon-templates/${apiTemplateId}', token: 'admin'
  },

  /* ---------------- 积分 / 导出 / 对账 / 订单 / 售后 ---------------- */
  {
    op: 'POST /api/admin/points/users/:userId/adjust', method: 'post', path: '/api/admin/points/users/${userId}/adjust', token: 'admin',
    body: () => ({ delta: 5, note: '写门禁' })
  },
  {
    op: 'POST /api/admin/export/jobs', method: 'post', path: '/api/admin/export/jobs', token: 'admin',
    body: () => ({ type: 'users', format: 'csv' }),
    capture: (body) => { ids.apiExportJobId = body?.data?.job?.id ?? body?.data?.id }
  },
  {
    op: 'DELETE /api/admin/export/jobs/:id', method: 'delete', path: '/api/admin/export/jobs/${exportJobId}', token: 'admin'
  },
  {
    op: 'POST /api/admin/export/jobs/cleanup', method: 'post', path: '/api/admin/export/jobs/cleanup', token: 'admin'
  },
  {
    op: 'PUT /api/admin/reconciliation/:id', method: 'put', path: '/api/admin/reconciliation/${reconId}', token: 'admin',
    body: () => ({ reconcile_status: 'received', received_amount: 10, bank_ref: 'WS-BANK-1', note: '写门禁' })
  },
  {
    op: 'PUT /api/admin/orders/:id/status', method: 'put', path: '/api/admin/orders/${order3Id}/status', token: 'admin',
    body: () => ({ status: 'paid', admin_note: '写门禁' })
  },
  {
    op: 'POST /api/admin/orders/bulk/status', method: 'post', path: '/api/admin/orders/bulk/status', token: 'admin',
    body: () => ({ ids: [ids.order3Id, 999999], status: 'shipping' })
  },
  {
    op: 'DELETE /api/admin/orders/:id', method: 'delete', path: '/api/admin/orders/${order3Id}', token: 'admin'
  },
  {
    op: 'PUT /api/admin/after-sales/:id/status', method: 'put', path: '/api/admin/after-sales/${afterSaleId}/status', token: 'admin',
    body: () => ({ status: 'approved', admin_note: '写门禁同意' })
  },

  /* ---------------- 管理端用户 ---------------- */
  {
    op: 'PUT /api/admin/users/:id/status', method: 'put', path: '/api/admin/users/${user2Id}/status', token: 'admin',
    body: () => ({ is_active: false })
  },
  {
    op: 'PUT /api/admin/users/:id/password', method: 'put', path: '/api/admin/users/${linkUserId}/password', token: 'admin',
    body: () => ({})
  },
  {
    op: 'POST /api/admin/users/:id/password-reset-link', method: 'post', path: '/api/admin/users/${linkUserId}/password-reset-link', token: 'admin',
    capture: (body) => {
      const url = body?.data?.url || ''
      const m = /[?&]token=([^&]+)/.exec(url)
      ids.resetToken1 = m ? decodeURIComponent(m[1]) : null
    }
  },
  {
    op: 'POST /api/users/password-reset-link', method: 'post', path: '/api/users/password-reset-link', token: null,
    body: () => ({ token: ids.resetToken1, password: 'WsReset#1234' })
  },
  {
    op: 'POST /api/admin/users/:id/password-reset-link', method: 'post', path: '/api/admin/users/${linkUserId}/password-reset-link', token: 'admin',
    capture: (body) => {
      const url = body?.data?.url || ''
      const m = /[?&]token=([^&]+)/.exec(url)
      ids.resetToken2 = m ? decodeURIComponent(m[1]) : null
    }
  },
  {
    op: 'POST /api/auth/password-reset-link', method: 'post', path: '/api/auth/password-reset-link', token: null,
    body: () => ({ token: ids.resetToken2, password: 'WsReset#5678' })
  },
  {
    op: 'DELETE /api/admin/users/:id', method: 'delete', path: '/api/admin/users/${user2Id}', token: 'admin'
  },
  {
    op: 'POST /api/admin/users/import', method: 'post', path: '/api/admin/users/import', token: 'admin',
    attach: { field: 'file', filename: 'users.csv', mime: 'text/csv', buffer: () => Buffer.from('nickname,country_code,phone,备注\n写门禁导入用户,+86,13900008899,备注值\n缺手机号用户,+86,,备注值2\n', 'utf8') }
  },

  /* ---------------- 系统配置 / 上传 ---------------- */
  {
    op: 'POST /api/system-config', method: 'post', path: '/api/system-config', token: 'admin',
    body: () => ({ key: 'ws_new_key', value: 'v', type: 'text', description: '写门禁' })
  },
  {
    op: 'DELETE /api/system-config/:key', method: 'delete', path: '/api/system-config/ws_new_key', token: 'admin'
  },
  {
    op: 'POST /api/system-config/upload/home-banner', method: 'post', path: '/api/system-config/upload/home-banner', token: 'admin',
    attach: { field: 'banner', filename: 'banner.png', mime: 'image/png', buffer: () => PNG }
  },
  {
    op: 'DELETE /api/system-config/home-banner', method: 'delete', path: '/api/system-config/home-banner', token: 'admin'
  },
  {
    op: 'POST /api/system-config/upload/payment-qr', method: 'post', path: '/api/system-config/upload/payment-qr', token: 'admin',
    attach: { field: 'qrcode', filename: 'qr.png', mime: 'image/png', buffer: () => PNG }
  },
  {
    op: 'DELETE /api/system-config/payment-qr', method: 'delete', path: '/api/system-config/payment-qr', token: 'admin'
  },

  /* ---------------- 用户端：地址 / 购物车 / 订单 / 通知 ---------------- */
  {
    op: 'POST /api/addresses', method: 'post', path: '/api/addresses', token: 'user',
    body: () => ({
      contact_name: '写门禁收件人', contact_country_code: '+86', contact_phone: '13800138000',
      province: '北京市', city: '北京市', district: '朝阳区', detail_address: '写门禁路 1 号',
      postal_code: '100000', is_default: false, address_type: 'home'
    }),
    capture: (body) => { ids.apiAddressId = body?.data?.id }
  },
  {
    op: 'PUT /api/addresses/:id', method: 'put', path: '/api/addresses/${apiAddressId}', token: 'user',
    body: () => ({
      contact_name: '写门禁收件人改', contact_country_code: '+86', contact_phone: '13800138000',
      province: '北京市', city: '北京市', district: '朝阳区', detail_address: '写门禁路 2 号',
      postal_code: '100000', is_default: false, address_type: 'home'
    })
  },
  {
    op: 'PUT /api/addresses/:id/default', method: 'put', path: '/api/addresses/${apiAddressId}/default', token: 'user'
  },
  {
    op: 'DELETE /api/addresses/:id', method: 'delete', path: '/api/addresses/${apiAddressId}', token: 'user'
  },
  {
    op: 'POST /api/cart', method: 'post', path: '/api/cart', token: 'user',
    body: () => ({ product_id: ids.productId, quantity: 2 }),
    capture: (body) => { ids.apiCartId = body?.data?.id }
  },
  {
    op: 'PUT /api/cart/:id', method: 'put', path: '/api/cart/${apiCartId}', token: 'user',
    body: () => ({ product_id: ids.productId, quantity: 3 })
  },
  {
    op: 'DELETE /api/cart/:id', method: 'delete', path: '/api/cart/${apiCartId}', token: 'user'
  },
  {
    op: 'POST /api/cart', method: 'post', path: '/api/cart', token: 'user',
    body: () => ({ product_id: ids.productId, quantity: 1 })
  },
  {
    op: 'DELETE /api/cart', method: 'delete', path: '/api/cart', token: 'user'
  },
  {
    op: 'POST /api/orders/quote', method: 'post', path: '/api/orders/quote', token: 'user',
    body: () => ({ items: [{ product_id: ids.productId, quantity: 1 }], payment_method: 'cod' })
  },
  {
    op: 'POST /api/orders', method: 'post', path: '/api/orders', token: 'user',
    body: () => ({
      items: [{ product_id: ids.productId, quantity: 1 }],
      contact_name: '写门禁下单人', contact_phone: '13800138000',
      delivery_address: '北京市朝阳区写门禁路 1 号',
      payment_method: 'cod', terms_accepted: true, age_confirmed: true
    }),
    capture: (body) => { ids.apiOrderId = body?.data?.order?.id }
  },
  {
    op: 'PUT /api/orders/:id/notes', method: 'put', path: '/api/orders/${apiOrderId}/notes', token: 'user',
    body: () => ({ notes: '写门禁备注' })
  },
  {
    op: 'POST /api/orders/:id/after-sales', method: 'post', path: '/api/orders/${apiOrderId}/after-sales', token: 'user',
    body: () => ({ type: 'refund', reason: '写门禁退款' })
  },
  {
    op: 'POST /api/orders/:id/cancel', method: 'post', path: '/api/orders/${order4Id}/cancel', token: 'user'
  },
  {
    op: 'POST /api/orders/:id/confirm-online-payment', method: 'post', path: '/api/orders/${order2Id}/confirm-online-payment', token: 'user',
    body: () => ({})
  },
  {
    op: 'PUT /api/notifications/:id/read', method: 'put', path: '/api/notifications/${notificationId}/read', token: 'user'
  },
  {
    op: 'PUT /api/notifications/read-all', method: 'put', path: '/api/notifications/read-all', token: 'user'
  },
  {
    op: 'POST /api/upload/avatar', method: 'post', path: '/api/upload/avatar', token: 'user',
    attach: { field: 'avatar', filename: 'avatar.png', mime: 'image/png', buffer: () => PNG }
  },

  /* ---------------- 注册 / 登录 / 资料 / 找回密码 ---------------- */
  {
    op: 'POST /api/users/register', method: 'post', path: '/api/users/register', token: null,
    body: () => ({
      nickname: '写门禁注册A', country_code: '+86', phone: '13900006661',
      password: 'Abcd1234', terms_accepted: true, age_confirmed: true
    })
  },
  {
    op: 'POST /api/auth/register', method: 'post', path: '/api/auth/register', token: null,
    body: () => ({
      nickname: '写门禁注册B', country_code: '+86', phone: '13900006662',
      password: 'Abcd1234', terms_accepted: true, age_confirmed: true
    })
  },
  {
    op: 'POST /api/users/login', method: 'post', path: '/api/users/login', token: null,
    body: () => ({ country_code: ids.userCountry, phone: ids.userPhone, password: 'Abcd1234' })
  },
  {
    op: 'POST /api/auth/login', method: 'post', path: '/api/auth/login', token: null,
    body: () => ({ country_code: ids.userCountry, phone: ids.userPhone, password: 'Abcd1234' })
  },
  {
    op: 'POST /api/users/logout', method: 'post', path: '/api/users/logout', token: 'logoutA'
  },
  {
    op: 'POST /api/auth/logout', method: 'post', path: '/api/auth/logout', token: 'logoutB'
  },
  {
    op: 'POST /api/admin/logout', method: 'post', path: '/api/admin/logout', token: 'logoutAdmin'
  },
  {
    op: 'POST /api/partner/logout', method: 'post', path: '/api/partner/logout', token: 'logoutPartner'
  },
  {
    op: 'PUT /api/users/profile', method: 'put', path: '/api/users/profile', token: 'user',
    body: () => ({ nickname: '写门禁昵称' })
  },
  {
    op: 'PUT /api/auth/profile', method: 'put', path: '/api/auth/profile', token: 'user',
    body: () => ({ nickname: '写门禁昵称2' })
  },
  { helper: true, name: '取验证码（找回密码用）', run: async () => {
    process.env.ENABLE_CAPTCHA_TEST_API = '1'
    const res = await request(app).get('/api/security/captcha')
    ids.captchaToken1 = res.body?.data?.token
    ids.captchaAnswer1 = await _getCaptchaAnswerForTests(ids.captchaToken1)
  } },
  {
    op: 'POST /api/users/forgot-password', method: 'post', path: '/api/users/forgot-password', token: null,
    body: () => ({
      country_code: '+86', phone: ids.resetPhoneA,
      captcha_token: ids.captchaToken1, captcha_answer: ids.captchaAnswer1
    }),
    capture: (body) => { ids.otp1 = body?.dev_otp }
  },
  { helper: true, name: '取验证码（auth 版找回密码用）', run: async () => {
    const res = await request(app).get('/api/security/captcha')
    ids.captchaToken2 = res.body?.data?.token
    ids.captchaAnswer2 = await _getCaptchaAnswerForTests(ids.captchaToken2)
  } },
  {
    op: 'POST /api/auth/forgot-password', method: 'post', path: '/api/auth/forgot-password', token: null,
    body: () => ({
      country_code: '+86', phone: ids.resetPhoneB,
      captcha_token: ids.captchaToken2, captcha_answer: ids.captchaAnswer2
    }),
    capture: (body) => { ids.otp2 = body?.dev_otp }
  },
  {
    op: 'POST /api/users/reset-password', method: 'post', path: '/api/users/reset-password', token: null,
    body: () => ({ country_code: '+86', phone: ids.resetPhoneA, otp: ids.otp1, new_password: 'WsReset#1234' })
  },
  {
    op: 'POST /api/auth/reset-password', method: 'post', path: '/api/auth/reset-password', token: null,
    body: () => ({ country_code: '+86', phone: ids.resetPhoneB, otp: ids.otp2, new_password: 'WsReset#5678' })
  },

  /* ---------------- 改密 / 注销（会让令牌失效，排在最后） ---------------- */
  {
    op: 'PUT /api/users/profile/password', method: 'put', path: '/api/users/profile/password', token: 'pwdA',
    body: () => ({ old_password: 'Abcd1234', new_password: 'Abcd5678' })
  },
  {
    op: 'PUT /api/auth/profile/password', method: 'put', path: '/api/auth/profile/password', token: 'pwdB',
    body: () => ({ old_password: 'Abcd1234', new_password: 'Abcd5678' })
  },
  {
    op: 'PUT /api/partner/me/password', method: 'put', path: '/api/partner/me/password', token: 'partner',
    body: () => ({ current_password: 'Abcd1234', new_password: 'Abcd5678' })
  },
  {
    op: 'PUT /api/admin/me/password', method: 'put', path: '/api/admin/me/password', token: 'admin',
    body: () => ({ old_password: 'WsPwd#1234', new_password: 'WsPwd#5678' })
  },
  {
    op: 'POST /api/users/me/delete', method: 'post', path: '/api/users/me/delete', token: 'delA',
    body: () => ({ password: 'Abcd1234' })
  },
  {
    op: 'POST /api/auth/me/delete', method: 'post', path: '/api/auth/me/delete', token: 'delB',
    body: () => ({ password: 'Abcd1234' })
  }
]
/* ------------------------------------------------------------------ */
/* 用例                                                                 */
/* ------------------------------------------------------------------ */

describe('OpenAPI 写接口响应形状 ↔ 真实响应', () => {
  it('WS-1 写接口的文档形状 / 类型 / 状态码必须与真实响应一致', async () => {
    const doc = readOpenApi()
    const schemas = doc.components?.schemas || {}

    // 反向验证：注入一个后端根本不返回的字段（必须先解引用，注入才落得到 data 上）
    if (INJECT) {
      const target = doc.paths['/api/admin/users/{id}/status']?.put
      const raw = target?.responses?.['200']?.content?.['application/json']?.schema
      const resolved = resolveSchema(raw, schemas)
      const dataSchema = resolveSchema(resolved?.properties?.data, schemas)
      if (!dataSchema?.properties) {
        throw new Error('反向验证注入失败：找不到 PUT /api/admin/users/:id/status 的 data schema')
      }
      dataSchema.properties.__契约反向验证_不存在的字段__ = { type: 'string' }
    }

    // POST /api/admin/init 只在「一个管理员都没有」时可用 → 必须排在建管理员之前
    const savedInitSecret = process.env.INIT_SECRET
    process.env.INIT_SECRET = 'ws-init-secret-for-test'
    ids.initSecret = 'ws-init-secret-for-test'

    const tokenOf = (who) => ({
      admin: ids.adminToken,
      user: ids.userToken,
      partner: ids.partnerToken,
      logoutA: ids.logoutTokenA,
      logoutB: ids.logoutTokenB,
      pwdA: ids.pwdTokenA,
      pwdB: ids.pwdTokenB,
      delA: ids.delTokenA,
      delB: ids.delTokenB,
      logoutAdmin: ids.adminLogoutToken,
      logoutPartner: ids.partnerLogoutToken
    })[who]

    const checked = []
    const problems = []
    const skipped = []
    const records = []

    const runStep = async (step) => {
      if (step.helper) {
        await step.run()
        return
      }
      const [method, expressPath] = step.op.split(' ')
      const opDoc = doc.paths[toOpenApiPath(expressPath)]?.[method.toLowerCase()]
      if (!opDoc) {
        problems.push(step.op + ' 文档里没有这个操作')
        return
      }
      const url = step.path.replace(/\$\{(\w+)\}/g, (_, key) => String(ids[key]))
      let req = request(app)[step.method](url)
      const token = tokenOf(step.token)
      if (token) req = req.set('Authorization', 'Bearer ' + token)
      if (step.headers) {
        for (const [k, v] of Object.entries(step.headers(ids))) req = req.set(k, v)
      }
      if (step.attach) {
        const buf = typeof step.attach.buffer === 'function' ? step.attach.buffer() : step.attach.buffer
        req = req.attach(step.attach.field, buf, {
          filename: step.attach.filename,
          contentType: step.attach.mime
        })
      } else if (step.body !== undefined) {
        req = req.send(typeof step.body === 'function' ? step.body(ids) : step.body)
      }

      const res = await req
      const body = res.body && typeof res.body === 'object' ? res.body : null
      records.push({ op: step.op, status: res.status, body })
      if (step.capture) step.capture(body, res)

      if (res.status < 200 || res.status >= 300) {
        problems.push(
          step.op + ' 真实调用返回 HTTP ' + res.status +
          '（' + JSON.stringify(body).slice(0, 200) + '）—— 拿不到成功响应，形状无从核对'
        )
        return
      }

      const codes = Object.keys(opDoc.responses || {})
      if (!codes.includes(String(res.status))) {
        problems.push(
          step.op + ' 真实响应是 HTTP ' + res.status + '，但文档只登记了 ' + codes.join(' / ')
        )
      }

      const respDoc = opDoc.responses[String(res.status)] || opDoc.responses['200']
      const declared = resolveSchema(Object.values(respDoc?.content || {})[0]?.schema, schemas)
      if (!declared || !declared.properties) {
        skipped.push(step.op + '（文档响应没有可解析的 schema）')
        return
      }
      if (!body) {
        skipped.push(step.op + '（响应不是 JSON 对象）')
        return
      }

      checked.push(step.op)
      const cmp = checker.compareResponse({ op: step.op, declared, body, schemas })
      problems.push(...cmp.problems)
      skipped.push(...cmp.skipped)
    }

    try {
      for (const step of PRE_STEPS) await runStep(step)
      await makeFixtures()
      for (const step of STEPS) await runStep(step)
    } finally {
      if (savedInitSecret === undefined) delete process.env.INIT_SECRET
      else process.env.INIT_SECRET = savedInitSecret
    }

    console.log('已核对 ' + checked.length + ' 个写操作（去重 ' + new Set(checked).size + ' 个）')
    console.log('未比对 data 层 ' + skipped.length + ' 个（' + skipped.slice(0, 12).join(' / ') + '）')

    // 调试用：WS_DUMP=1 时把每个写接口的真实响应落盘（据实修文档时用）
    if (process.env.WS_DUMP === '1') {
      fs.writeFileSync('/tmp/ws-dump.json', JSON.stringify(records, null, 2))
    }

    if (problems.length > 0) {
      console.log('❌ 问题 ' + problems.length + ' 条：\n' + problems.join('\n'))
    }

    // ⚠️ 命门：历史上 checked 可能恒为 0 → 下面的断言恒真
    expect(checked.length, '必须真的核对到写接口（否则下面的断言是恒真的）').toBeGreaterThan(0)
    expect(new Set(checked).size, '核对到的写接口不该少于 100 个（openapi 里共 105 个）').toBeGreaterThanOrEqual(100)
    expect(problems, '写接口文档与真实响应不一致：\n' + problems.join('\n')).toEqual([])
  }, 300000)

  it('WS-2 形状例外白名单必须带 reason + reviewBy，且没过期', () => {
    const today = Date.now()
    const problems = []
    for (const e of EXCEPTIONS) {
      if (!e.reason) problems.push(e.op + ' / ' + e.level + ' / ' + e.key + ' 没写 reason')
      if (!e.reviewBy) {
        problems.push(e.op + ' / ' + e.level + ' / ' + e.key + ' 没写 reviewBy —— 白名单必须带复查期限')
        continue
      }
      const t = new Date(e.reviewBy).getTime()
      if (Number.isNaN(t)) problems.push(e.op + ' 的 reviewBy 不是合法日期')
      else if (t < today) problems.push(e.op + ' 的复查期限已过（' + e.reviewBy + '）')
    }
    expect(problems, '白名单到期 / 缺期：\n' + problems.join('\n')).toEqual([])
  })

  it('WS-3 STEPS 必须覆盖 openapi.json 里所有写接口；例外必须写理由与 reviewBy', () => {
    const doc = readOpenApi()
    const writes = []
    for (const [p, item] of Object.entries(doc.paths || {})) {
      for (const m of ['post', 'put', 'patch', 'delete']) {
        if (item[m]) writes.push(m.toUpperCase() + ' ' + p.replace(/\{([^}]+)\}/g, ':$1'))
      }
    }
    const covered = new Set([...PRE_STEPS, ...STEPS].filter(s => !s.helper).map(s => s.op))
    const excluded = new Set(UNCHECKABLE.map(x => x.op))
    const missing = writes.filter(op => !covered.has(op) && !excluded.has(op))
    expect(
      missing,
      '这些写接口既没被真打、也没登记例外 → 它们的文档形状永远不被核对：\n' + missing.join('\n') +
      '\n→ 加进 STEPS（能拿到成功响应就核对），或加进 UNCHECKABLE 并写理由与 reviewBy'
    ).toEqual([])

    const unknown = [...covered].filter(op => !writes.includes(op))
    expect(unknown, 'STEPS 里有 openapi.json 中不存在的操作：\n' + unknown.join('\n')).toEqual([])

    const today = Date.now()
    const bad = []
    for (const x of UNCHECKABLE) {
      if (!x.reason) bad.push(x.op + ' 没写 reason')
      const t = new Date(x.reviewBy).getTime()
      if (!x.reviewBy || Number.isNaN(t)) bad.push(x.op + ' 的 reviewBy 缺失或不是合法日期')
      else if (t < today) bad.push(x.op + ' 的复查期限已过（' + x.reviewBy + '）')
      if (covered.has(x.op)) bad.push(x.op + ' 已经在 STEPS 里了 —— 从 UNCHECKABLE 删掉')
    }
    expect(bad, '例外表有问题：\n' + bad.join('\n')).toEqual([])
    expect(UNCHECKABLE.length, '例外超过 15 条 —— 该把能核对的补进 STEPS 了').toBeLessThanOrEqual(15)
  })
})
