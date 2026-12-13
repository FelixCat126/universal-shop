import { Client } from 'pg'
import { TestDatabase } from '../setup/test-database.js'
import { seedTestBaseline } from '../setup/test-baseline.js'
import { TestDataFactory } from '../factories/index.js'

process.env.NODE_ENV = 'test'
process.env.PORT = process.env.PORT || '3000'
process.env.DATABASE_URL_TEST = process.env.DATABASE_URL_TEST || 'postgres://shop:shop@127.0.0.1:5432/shop_test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'e2e-jwt-secret-key-for-testing-only-32-chars'
process.env.JWT_ADMIN_SECRET = process.env.JWT_ADMIN_SECRET || 'e2e-admin-secret-key-for-testing-only'
process.env.JWT_PARTNER_SECRET = process.env.JWT_PARTNER_SECRET || 'e2e-partner-secret-key-for-testing-only'
process.env.CAPTCHA_SECRET = process.env.CAPTCHA_SECRET || 'e2e-captcha-secret-key-for-testing-only'
process.env.RATE_LIMIT_DISABLED = '1'
// E2E 要验真实链路：导出任务必须由后台 worker 真的跑起来
// （单元测试里默认关闭，worker 会和用例抢任务）
process.env.EXPORT_WORKER_ENABLED = '1'
// worker 轮询间隔调小（第 54 轮）
//
// 原来用默认的 15000ms，而 AE-2 只等 60s 下载 —— 余量只有 4 个轮询周期。
// 全量并发跑时（多个测试文件抢 PG 连接与 CPU）worker 处理更慢，
// 就可能超过 60s → **既有 flake**（与本轮改动无关，第一次全量跑时就出现过）。
//
// 调成 2s 后，任务几秒内就被处理完，用例不再依赖"worker 恰好在第 N 个周期醒"的时序。
process.env.EXPORT_WORKER_INTERVAL_MS = '2000'

/**
 * 服务端日志落到文件（第 70 轮）。
 *
 * 为什么：Playwright **默认不转发** webServer 的 stdout
 * （只有 `DEBUG=pw:webserver` 才会打印）→
 * 所以"E2E 里接口返回 500，但服务端日志里什么都没有"是常态，
 * 排查只能靠猜（这轮就为那个 500 折腾了很久）。
 *
 * 有了这个文件：跑完 `tail logs/e2e-server.log` 就能看到服务端抛的错。
 * 只记 error 级 → 不会把正常请求日志淹掉。
 */
process.env.LOG_FILE = process.env.LOG_FILE || 'logs/e2e-server.log'
process.env.LOG_FILE_LEVEL = process.env.LOG_FILE_LEVEL || 'error'

// 每个 Playwright 分片使用独立 schema。必须在任何模型定义之前绑定，
// 否则表、enum 和连接池会落回 public，多个服务启动时会互相 TRUNCATE。
const E2E_SCHEMA = process.env.E2E_SCHEMA || ''
if (E2E_SCHEMA) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(E2E_SCHEMA) || E2E_SCHEMA.length > 63) {
    throw new Error(`非法 E2E_SCHEMA：${JSON.stringify(E2E_SCHEMA)}`)
  }
  const { default: sequelize } = await import('../../src/server/config/database.js')
  sequelize.options.define.schema = E2E_SCHEMA
  sequelize.dialect.queryGenerator.options.schema = E2E_SCHEMA
  TestDatabase.installSchemaHook(sequelize, E2E_SCHEMA)
  TestDatabase.patchDescribeTableQuery(sequelize)
  TestDatabase.setSchema(E2E_SCHEMA)
}

await TestDatabase.initialize()
await TestDatabase.syncModels()
await TestDatabase.clearAllData()

// 生产由 schemaEnsures 启动链创建的自定义唯一索引（幂等键兜底），
// vitest 世界由 tests/setup/test-setup.js 显式补齐 prepareSchema ——
// 但 e2e 世界此前只 sync 模型、从不跑 schemaEnsures（NODE_ENV=test 时
// app.js 跳过整个 schema 阶段）→ 测试库缺 uniq_*_client_key 唯一索引，
// 「同 user + 同幂等键重试建两单」这类生产不可能的行为在 e2e 里
// 反而会出现（第 107 轮实测，guest-order 的重试断言因此失真）。
//
// 不能直接调 prepareSchema：它内部 describeTable 在多 schema 环境会
// 中断（"more than one row returned by a subquery" —— 测试库残留着
// 重复的 enum 类型）。这里只补**幂等键两个唯一索引**（生产语义的关键），
// 用独立 pg 连接直连执行，不经过 sequelize 的 describeTable。
const pgClient = new Client({
  connectionString:
    process.env.DATABASE_URL_TEST || 'postgres://shop:shop@127.0.0.1:5432/shop_test'
})
await pgClient.connect()
// 裸 pg 连接不受 Sequelize 模型 schema 绑定影响，必须显式切换；
// 否则表在分片 schema，幂等唯一索引却会误建到 public。
await pgClient.query(`SET search_path TO "${E2E_SCHEMA || 'public'}"`)
await pgClient.query(`
  CREATE UNIQUE INDEX IF NOT EXISTS uniq_orders_user_client_key
    ON orders (user_id, client_order_key)
    WHERE client_order_key IS NOT NULL
`)
await pgClient.query(`
  CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_orders_partner_client_key
    ON partner_orders (partner_id, client_order_key)
    WHERE client_order_key IS NOT NULL
`)
await pgClient.end()
console.log('✅ e2e 测试库已补齐幂等唯一索引（与生产 schemaEnsures 一致）')

const baseline = await seedTestBaseline({ points_earn_rate: '0.01' })

const { Product } = TestDatabase.getSequelize().models
await Product.create(TestDataFactory.createProduct({
  name: 'E2E 测试商品',
  name_th: 'E2E Test Product',
  description: '真实浏览器端到端测试商品',
  category_id: baseline.categories.food.id,
  price: 100,
  // 库存给足：多个 E2E spec 共用这一个商品（合作方 MOQ 一次就要 50 件），
  // 库存不够时后跑的 spec 会因"库存不足"失败 —— 那是测试之间互相干扰，不是被测逻辑
  stock: 5000,
  points: 0,
  status: 'active'
}))

/**
 * 第二个商品：专供「商品详情页点相关推荐会换内容」这条 E2E 用。
 *
 * 相关推荐是**同分类的其它在售商品** —— 只有一个商品时这个区域是空的，
 * 测不到"点了推荐但页面没换"这个坑（Vue Router 复用组件实例）。
 * 分类与上面那个 E2E 测试商品相同。
 */
await Product.create(TestDataFactory.createProduct({
  name: 'E2E 推荐商品',
  name_th: 'E2E Related Product',
  description: '用于验证商品详情页切换',
  category_id: baseline.categories.food.id,
  price: 200,
  stock: 500,
  points: 0,
  status: 'active'
}))

/**
 * 管理端 / 合作方的登录账号（仅测试库，与生产无关）。
 *
 * 管理端：验证「登录 → 提交导出任务 → 轮询 → 下载」这条链路。
 * 合作方：验证「登录 → 选品 → 下单」这条链路。
 */
{
  const { Administrator, Partner, PartnerAddress } = TestDatabase.getSequelize().models
  await Administrator.create({
    username: 'e2e_admin',
    password: 'E2eAdmin#2026',
    role: 'super_admin',
    is_active: true
  })
  const partner = await Partner.create({
    login: 'e2e_partner',
    password: 'E2ePartner#2026',
    display_name: 'E2E 合作方',
    is_active: true,
    // 授信只读摘要夹具（第 131 轮）：非零值让 PO-1 能核对真实展示，
    // PO-2 继续下单也顺带证明这些账面字段不会自动变成拒单规则。
    credit_limit: 100000,
    credit_used: 12500,
    billing_cycle_days: 30
  })
  // 合作方下单必须选收货地址，这里直接备好一个默认地址
  await PartnerAddress.create({
    partner_id: partner.id,
    recipient_name: 'E2E 收货人',
    phone: '0900000000',
    phone_country_code: '+66',
    detail: 'E2E Test Road 123, Bangkok',
    is_default: true
  })

  /**
   * 强制改密的合作方账号（CSV 批量导入 / 管理端重置密码后的状态）。
   *
   * 单独建一个账号，不动 e2e_partner —— 否则会影响到别的合作方 E2E。
   */
  await Partner.create({
    login: 'e2e_partner_temp',
    password: 'E2eTemp#2026',
    display_name: 'E2E 初始密码合作方',
    is_active: true,
    must_reset_password: true
  })

  /**
   * 另一个普通合作方账号：给"自助改密" E2E 用。
   *
   * 改密 E2E 会**真的改掉密码**，所以必须用独立的账号 ——
   * 改 e2e_partner 会让后面的合作方 E2E 全部登不上（它们的密码是固定的）。
   */
  await Partner.create({
    login: 'e2e_partner_pwd',
    password: 'E2ePwd#2026',
    display_name: 'E2E 改密合作方',
    is_active: true
  })
}

/**
 * Portal 端的登录用户（供「登录用户下单」E2E 用）。
 */
{
  const { User, Address } = TestDatabase.getSequelize().models
  const user = await User.create({
    username: 'e2e_user',
    email: 'e2e_user@example.com',
    password: 'Portal#2026',
    nickname: 'E2E 用户',
    country_code: '+66',
    phone: '812345678',
    is_active: true
  })
  // 登录用户结算走的是「地址簿」（不是游客的内联表单），
  // 没选地址时「提交订单」是禁用的 —— 这里预置一个默认地址
  await Address.create({
    user_id: user.id,
    province: 'Bangkok',
    city: 'Bangkok',
    district: 'Pathum Wan',
    detail_address: 'E2E Test Road 456',
    postal_code: '10400',
    full_address: 'Bangkok Bangkok Pathum Wan E2E Test Road 456',
    contact_name: 'E2E 登录用户',
    contact_phone: '812345678',
    is_default: true
  })
}

/**
 * ���张待发货订单：管理端「改状态 + 填物流单号」的 E2E 用它。
 * 建**两张**（不是一张）：批量改状态至少要能勾选多行才有意义。
 */
{
  const { User, Order, OrderItem } = TestDatabase.getSequelize().models
  const user = await User.create({
    username: 'e2e_fulfill_customer',
    email: 'e2e_fulfill@example.com',
    password: 'E2eCustomer#2026',
    nickname: '履约测试客户',
    country_code: '+66',
    phone: '8090000001',
    is_active: true
  })
  const product = await Product.findOne({ where: { name: 'E2E 测试商品' } })
  for (let i = 1; i <= 2; i++) {
    const order = await Order.create({
      user_id: user.id,
      order_no: 'E2E-FULFILL-' + Date.now() + '-' + i,
      contact_name: '履约测试客户',
      contact_phone: '8090000001',
      delivery_address: 'Bangkok',
      province: 'Bangkok',
      city: 'Bangkok',
      district: 'Pathum Wan',
      status: 'shipping',
      total_amount: product ? Number(product.price) * 2 : 200,
      total_amount_thb: product ? Number(product.price) * 2 : 200,
      currency_code: 'THB',
      payment_method: 'cod'
    })
    if (product) {
      await OrderItem.create({
        order_id: order.id,
        product_id: product.id,
        quantity: 2,
        price: product.price,
        original_price: product.price,
        product_name_zh: product.name
      })
    }
  }
}

/**
 * 管理端辅助重置客户密码的 E2E 用的账号。
 *
 * 故意带 must_reset_password=true（客户忘记密码、运营帮忙重置的场景）。
 */
{
  const { User } = TestDatabase.getSequelize().models
  for (const [i, phone] of [1, '812349998', 2, '812349997'].reduce((a, c, i, arr) => i % 2 ? a : [...a, [arr[i], arr[i+1]]], [])) {
    await User.create({
      username: `e2e_reset_customer_${i}`,
      email: `e2e_reset_${i}@example.com`,
      password: 'E2eReset#2026',
      nickname: `待重置客户${i}`,
      country_code: '+66',
      phone,
      is_active: true,
      must_reset_password: true
    })
  }
}

const { startServer } = await import('../../src/server/app.js')
await startServer()
