import 'dotenv/config'

/**
 * 模型必须**先于**其它模块注册。
 *
 * ESM 的 import 会被提升并按源码顺序求值：任何在模型之前被求值的模块
 * （控制器、服务）一旦 import 了某个 model 文件，该模型就会先于
 * sequelize.models 里的其它模型完成 define —— 于是 sequelize.models 的
 * 插入顺序不再等于「User 在 Order 之前」的依赖顺序，
 * 建表时就会撞上 "relation \"users\" does not exist"。
 */
import './models/User.js'
import './models/ProductCategory.js'
import './models/Product.js'
import './models/Cart.js'
import './models/Order.js'
import './models/OrderItem.js'
import './models/Address.js'
import './models/Administrator.js'
import './models/AdministrativeRegion.js'
import './models/OperationLog.js'
import './models/SystemConfig.js'
import './models/UserPointBalance.js'
import './models/PointTransaction.js'
import './models/Partner.js'
import './models/PartnerOrder.js'
import './models/PartnerOrderItem.js'
import './models/PartnerAddress.js'
import './models/Promotion.js'
import './models/OrderPromotion.js'
import './models/CouponTemplate.js'
import './models/UserCoupon.js'
import './models/Bundle.js'
import './models/BundleItem.js'
import './models/AfterSale.js'
import './models/ExportJob.js'
import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import compression from 'compression'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import sequelize from './config/database.js'
import { resolvePort } from './utils/port.js'
import { prepareSchema } from './utils/schemaEnsures.js'
import { bindSchemaExecutor, resetSchemaExecutor } from './utils/schemaExecutor.js'
import { pinSequelizeToConnection } from './utils/pinnedSequelize.js'
import { ADVISORY_LOCK_ID, runWithLockContext } from './utils/schemaLock.js'
import {
  buildCorsOptions,
  globalLimiter,
  loginLimiter
} from './middlewares/security.js'
import { authenticateAdmin, requireSuperAdmin } from './middlewares/adminAuthMiddleware.js'
import { logger, requestLogger } from './utils/logger.js'
import { observabilityMiddleware } from './middlewares/observability.js'
import productRoutes from './routes/productRoutes.js'
import productCategoryRoutes from './routes/productCategoryRoutes.js'
import uploadRoutes from './routes/uploadRoutes.js'
import userRoutes from './routes/userRoutes.js'
import cartRoutes from './routes/cartRoutes.js'
import orderRoutes from './routes/orderRoutes.js'
import addressRoutes from './routes/addressRoutes.js'
import adminRoutes from './routes/adminRoutes.js'
import exportRoutes from './routes/exportRoutes.js'
import statisticsRoutes from './routes/statisticsRoutes.js'
import systemConfigRoutes from './routes/systemConfigRoutes.js'
import administrativeRegionsRoutes from './routes/administrativeRegions.js'
import partnerRoutes from './routes/partnerRoutes.js'
import couponRoutes from './routes/couponRoutes.js'
import bundleRoutes from './routes/bundleRoutes.js'
import securityRoutes from './routes/securityRoutes.js'
import seoRoutes from './routes/seoRoutes.js'
import notificationRoutes from './routes/notificationRoutes.js'
import Product from './models/Product.js'
import { startOrderTimeoutSweeper } from './services/orderTimeoutService.js'
import { startGuestAccountCleanup } from './services/guestAccountCleanup.js'
import { startRetentionCleanup } from './services/retentionService.js'
import { startExportJobWorker } from './services/exportJobService.js'


const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const projectRoot = path.join(__dirname, '../..')
const portalDir = path.join(projectRoot, 'dist/portal')
const adminDir = path.join(projectRoot, 'dist/admin')
const partnerDir = path.join(projectRoot, 'dist/partner')

const app = express()
// 端口必须归一成数字：process.env.PORT 是字符串，不归一的话 /api/health 的
// port 字段在生产是 string、在测试是 number（见 utils/port.js 的说明）。
const PORT = resolvePort(process.env.PORT)

if (process.env.NODE_ENV === 'production' && !process.env.REDIS_URL) {
  // 第 86 轮：没配 Redis 时限流 / 登录失败计数 / 验证码 nonce / HTTP 缓存都退回**单进程内存**，
  // 多实例部署时各算各的（限流形同虚设），而以前完全没有任何提示。
  logger.warn('未配置 REDIS_URL：限流/登录计数/验证码 nonce/HTTP 缓存退回单进程内存（多实例时各算各的）', {
    hint: '单实例部署可忽略；多实例请配置 REDIS_URL'
  })
}
console.log('🚀 Universal Shop 服务器启动中...')
console.log('📍 工作目录:', __dirname)

/**
 * 反代场景下取真实客户端 IP（用于限流/日志/审计）
 * 通过 TRUST_PROXY 环境变量配置；默认为 'loopback' 安全策略
 */
const trustProxyRaw = process.env.TRUST_PROXY
if (trustProxyRaw != null && trustProxyRaw !== '') {
  const n = Number(trustProxyRaw)
  if (Number.isFinite(n)) app.set('trust proxy', n)
  else if (trustProxyRaw === 'true') app.set('trust proxy', true)
  else if (trustProxyRaw === 'false') app.set('trust proxy', false)
  else app.set('trust proxy', trustProxyRaw)
} else {
  app.set('trust proxy', 'loopback')
}

/**
 * Helmet 安全响应头：
 * - 开发环境关闭 CSP，便于调试；
 * - 生产环境严格 CSP（保留 'unsafe-inline' 是为兼容当前 SPA 内联脚本/样式，
 *   后续若改为 nonce/SRI 可下调）；
 * - HSTS 长期开启，需在 Nginx/SSL 终端 + HTTPS 才会生效；
 * - 支持通过环境变量追加 CDN/支付域，免改码：
 *     CSP_EXTRA_SCRIPT_SRC, CSP_EXTRA_STYLE_SRC, CSP_EXTRA_IMG_SRC,
 *     CSP_EXTRA_CONNECT_SRC, CSP_EXTRA_FRAME_SRC, CSP_EXTRA_FONT_SRC
 *   值为空格分隔的来源。
 */
const isProd = process.env.NODE_ENV === 'production'
const splitOrigins = (raw) => (raw || '').split(/\s+/).map(s => s.trim()).filter(Boolean)

app.use(helmet({
  contentSecurityPolicy: isProd
    ? {
      useDefaults: true,
      directives: {
        'default-src': ['\'self\''],
        'base-uri': ['\'self\''],
        'object-src': ['\'none\''],
        'form-action': ['\'self\''],
        'frame-ancestors': ['\'self\''],
        'upgrade-insecure-requests': [],
        'img-src': ['\'self\'', 'data:', 'blob:', ...splitOrigins(process.env.CSP_EXTRA_IMG_SRC)],
        'font-src': ['\'self\'', 'data:', ...splitOrigins(process.env.CSP_EXTRA_FONT_SRC)],
        // 'unsafe-eval' 兼容 echarts / element-plus / vue-i18n 内部 new Function 用法；
        // 没有它会让前端整页白屏。等切换到 strict-dynamic + nonce 后可下调。
        'script-src': ['\'self\'', '\'unsafe-inline\'', '\'unsafe-eval\'', ...splitOrigins(process.env.CSP_EXTRA_SCRIPT_SRC)],
        'style-src': ['\'self\'', '\'unsafe-inline\'', ...splitOrigins(process.env.CSP_EXTRA_STYLE_SRC)],
        // 支持 wss/ws（websocket 实时刷新），data: blob: 用于部分 SDK
        'connect-src': ['\'self\'', 'ws:', 'wss:', 'data:', 'blob:', ...splitOrigins(process.env.CSP_EXTRA_CONNECT_SRC)],
        'frame-src': ['\'self\'', ...splitOrigins(process.env.CSP_EXTRA_FRAME_SRC)],
        'worker-src': ['\'self\'', 'blob:']
      }
    }
    : false,
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  hsts: isProd
    ? { maxAge: 60 * 60 * 24 * 365, includeSubDomains: true, preload: false }
    : false,
  noSniff: true,
  xssFilter: true,
  hidePoweredBy: true
}))

/** 显式追加 Permissions-Policy，限制不必要的浏览器特性以减少 0day 暴露面 */
app.use((req, res, next) => {
  res.setHeader(
    'Permissions-Policy',
    [
      'camera=()',
      'microphone=()',
      'geolocation=()',
      'usb=()',
      'magnetometer=()',
      'accelerometer=()',
      'gyroscope=()',
      'payment=(self)',
      'fullscreen=(self)',
      'autoplay=(self)'
    ].join(', ')
  )
  next()
})

app.use(compression())
app.use(cors(buildCorsOptions()))

/** 1MB 兜底：上传走 multer 路径；JSON/表单不应超过 1MB */
app.use(express.json({ limit: '1mb' }))
app.use(express.urlencoded({ extended: true, limit: '1mb' }))

/**
 * API 响应明确标「不可缓存」（第 52 轮）
 * ========================================
 *
 * ## 为什么现在要加
 *
 * 此前 API 响应**完全没有 Cache-Control 头** ——
 * 浏览器会按 RFC 7234 的「启发式缓存」自行判断（无 Last-Modified 时通常不缓存），
 * 但**CDN / 中间代理不是这么判的**：阿里云 CDN 这类默认对所有 GET 请求缓存，
 * 不看源站有没有给 Cache-Control。
 *
 * 上了 CDN 之后的典型事故：
 *   客户下单 → 客户端请求订单列表 → 命中 CDN 缓存的旧列表 →
 *   **页面显示"没有这笔订单"**；库存、汇率、配置同理滞后。
 *
 * 所以这里在**应用层**就把语义钉死：API 一律 `no-store`，
 * 不给任何中间层"顺手缓存"的机会。
 *
 * ## 静态资源不受影响
 *
 * 静态资源（/portal/assets 等）走的是 `express.static` 的
 * `immutable: true, maxAge: '7d'`，**不经过 /api** ✓
 * 它们的缓存头是应用自己设的，`Cache-Control: public, max-age=604800, immutable` ——
 * 那正是 CDN 该缓存的东西。
 *
 * ## 可缓存的公开只读接口
 *
 * 少数**确实是公开只读、且允许短暂滞后**的接口（商品目录、分类、公开配置）
 * 单独放宽到 60s —— 它们变更极少，而每次都回源对源站是无谓消耗。
 * 订单 / 购物车 / 用户 / 管理端接口一律 no-store。
 */
const CACHEABLE_API_PREFIXES = [
  '/api/products',
  '/api/product-categories',
  '/api/system-config/public'
]

app.use('/api', (req, res, next) => {
  // ⚠️ 只对 GET/HEAD 谈缓存：POST/PUT/DELETE 的响应**绝不能**被缓存。
  // （/api/products 前缀会覆盖 /api/products/check-stock —— 那是 POST，
  //   如果不判方法，它会被错误地标成"可缓存 60s"。）
  const isReadOnly = req.method === 'GET' || req.method === 'HEAD'
  // ⚠️ 在 app.use('/api', ...) 里 req.path 是**相对挂载点**的路径（'/products'），
  //    不是完整路径 —— 拿它去比 '/api/products' 永远不匹配（前缀判断会全部落空）。
  //    完整路径要用 req.baseUrl + req.path。
  const fullPath = req.baseUrl + req.path
  const isCacheable = isReadOnly && CACHEABLE_API_PREFIXES.some(
    (p) => fullPath === p || fullPath.startsWith(p + '/')
  )
  // 带身份/会话头的请求内容因人而异（管理员可见下架商品），绝不能标 public 给 CDN/共享代理缓存。
  const hasCredentials = Boolean(req.headers.authorization || req.headers['session-id'])
  if (isCacheable && !hasCredentials) {
    /**
     * 公开只读：**只给共享缓存（CDN）**缓存 60s。
     *
     * ⚠️ 用 `s-maxage` 而不是 `max-age` —— 两者差别很大：
     *   - `max-age=60`  → **浏览器也缓存 60 秒** → 管理端新建商品后
     *     刷新页面仍看到**旧列表**（AJ-2 就是这么挂的）
     *   - `s-maxage=60` → **只有 CDN / 共享代理缓存**，浏览器每次都回源
     *
     * 加上 `max-age=0` 是为了明确表达"浏览器别缓存"（避免浏览器把
     * max-age 当缺省值自行推断）。
     */
    res.setHeader('Cache-Control', 'public, s-maxage=60, max-age=0')
  } else {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
    res.setHeader('Pragma', 'no-cache')
  }
  next()
})

/** 全站兜底限流（CC/扫描时拦截爆点；正常用户无感知） */
app.use('/api', globalLimiter)
/** 登录类聚焦限流（先 narrow 再放行） */
app.use(['/api/admin/login', '/api/users/login', '/api/auth/login', '/api/partner/login'], loginLimiter)

// 请求日志中间件（生产用 winston 落盘；开发/测试用控制台）
app.use(observabilityMiddleware)
app.use(requestLogger())

// Content-Type修复中间件
app.use((req, res, next) => {
  if (req.path.endsWith('.js')) {
    res.setHeader('Content-Type', 'application/javascript; charset=UTF-8')
  } else if (req.path.endsWith('.css')) {
    res.setHeader('Content-Type', 'text/css; charset=UTF-8')
  } else if (req.path.endsWith('.json')) {
    res.setHeader('Content-Type', 'application/json; charset=UTF-8')
  }
  next()
})

// 部署/启动共用的 advisory lock id 见 utils/schemaLock.js（与种子脚本、生产部署脚本同一把）

// pinSequelizeToConnection 已抽到 utils/pinnedSequelize.js —— 部署脚本（scripts/production-deploy-setup.mjs）
// 必须用**同一套**实现：历史上两边各写各的，部署脚本那份就漏掉了"固定连接"。

/**
 * 结构准备 + 迁移：**固定在同一条连接**上执行
 * ==================================================
 *
 * ## 为什么必须固定在一条连接上
 *
 * pg_advisory_lock 是**连接级**的锁。原来用
 * `sequelize.query('SELECT pg_advisory_lock(...)')` 拿锁 —— 那是**从池子里借一条连接**执行的，
 * 而紧接着的 sync / prepareSchema / 迁移又是**另外借的连接**：
 *
 *   1. 锁根本没罩住真正在跑的迁移 → 多实例并发部署时照样互相踩表；
 *   2. 更糟：解锁也可能落在**别的连接**上 —— pg_advisory_unlock 在错误的连接上
 *      只是返回 false（**不报错**），于是 `catch(() => {})` 永远不触发，
 *      那把锁就**永远留在池子里**，别的实例部署时会一直等下去。
 *
 * ## 做法
 *
 * 从池子里**取一条专属连接**，在它上面拿锁；再把 sequelize 绑到这条连接上
 * （见 pinSequelizeToConnection）—— 于是这一段里所有 sequelize.query
 * （sync / prepareSchema / 迁移）都落在同一条连接上，解锁也在这条连接上。
 *
 * 解锁失败必须**报错**：锁没释放 = 之后所有部署都卡在这把锁上。
 */
async function runSchemaPhase () {
  const connection = await sequelize.connectionManager.getConnection()
  const facade = pinSequelizeToConnection(sequelize, connection)

  let locked = false
  let workError = null
  try {
    await connection.query(`SELECT pg_advisory_lock(${ADVISORY_LOCK_ID})`)
    locked = true
    // 启动期的结构变更不能沿用业务连接的 15s 语句超时（第 86 轮）：
    //   ALTER TABLE 要等 AccessExclusiveLock，线上有流量时等几秒很常见，15s 一到就被 cancel（57014）
    //   → 服务起不来 → 健康门禁红 → 回滚到旧版本同样起不来。释放连接前会 RESET。
    await connection.query('SET statement_timeout = \'300s\'')

    // 结构准备里的查询也要走这条连接（prepareSchema 通过执行器绑定）
    bindSchemaExecutor(facade)
    try {
      // 进入「已持有锁」的上下文：这段里如果有人调 withSchemaLock（现在没有，将来可能有），
      // 它会复用这条连接而不是再去取一次锁 —— 否则就是自己等自己（部署脚本踩过这个坑）。
      await runWithLockContext(facade, async () => {
        await facade.sync({ alter: false, transaction: facade.pinnedTransaction })
        await prepareSchema()
        /**
       * 版本化迁移：prepareSchema 负责「补齐缺失的列/索引」，
       * 迁移负责「有序、可记录、可回滚」的结构变更。
       * 迁移失败必须让服务起不来（宁可停机也不要带着半截结构对外服务）。
       */
        const { runMigrations } = await import('./migrations/index.js')
        // 迁移框架与迁移文件里的 sequelize.query 都要落在同一条连接上
        const migrationResult = await runMigrations({ sequelize: facade })
        if (migrationResult.failed) {
          throw new Error(`迁移失败 ${migrationResult.failed.name}: ${migrationResult.failed.error}`)
        }
        if (migrationResult.applied.length) {
          console.log(`✅ 已执行迁移: ${migrationResult.applied.join(', ')}`)
        }
        /**
       * 迁移"**没做成**"（up() 返回 'skipped'）—— 第 85 轮补的告警。
       *
       * 以前这里只打一行 warn 就继续往下走：
       * 生产 DB 账号缺 CREATE INDEX 权限、或表不存在时，每次启动都这样，
       * 服务照常对外、**没有任何告警** ——
       * 而 022 加的正是"门户商品描述"，缺列后门户继续空白，谁也不知道。
       *
       * 现在提升为 error 级结构化日志 + 醒目文案（不阻断启动：
       * 停机比"少一列"更贵，但必须让人知道）。
       */
        if (migrationResult.deferred?.length) {
          const names = migrationResult.deferred.join(', ')
          logger.error('迁移未完成', {
            migrations: migrationResult.deferred,
            reason: 'up() 返回 skipped（未写入 schema_migrations，下次启动会重试）'
          })
          console.error(`⚠️ 迁移未完成：${names} —— 下次启动会重试（缺权限/表不存在时需要人工处理）`)
        }
      })
    } finally {
      resetSchemaExecutor()
    }
  } catch (err) {
    workError = err
  }

  // 解锁：必须在**同一条连接**上；没解锁成功必须报错（不能吞）
  let unlockError = null
  if (locked) {
    try {
      const unlockResult = await connection.query(
        `SELECT pg_advisory_unlock(${ADVISORY_LOCK_ID}) AS unlocked`
      )
      const unlocked = unlockResult?.rows?.[0]?.unlocked ?? unlockResult?.[0]?.unlocked
      if (unlocked !== true) {
        throw new Error('释放数据库咨询锁失败（pg_advisory_unlock 未生效）—— 锁仍被占用，后续部署会卡住')
      }
    } catch (err) {
      unlockError = err
    }
  }
  // 复位超时：这条连接要还给池子，不能把放宽后的 300s 带给业务查询
  try {
    await connection.query('RESET statement_timeout')
  } catch {
    /* 连接已坏，release 时会被丢弃 */
  }
  sequelize.connectionManager.releaseConnection(connection)

  // 主错误优先：解锁失败只记日志，不顶掉真正的根因
  if (workError) {
    if (unlockError) {
      logger.error('释放数据库咨询锁失败（原始错误优先）', { err: unlockError?.message })
    }
    throw workError
  }
  if (unlockError) throw unlockError
}

// 数据库连接和同步（PostgreSQL）
// 测试环境由 TestDatabase 接管 sync，避免与 vitest setup 重复跑出"relation does not exist"
// dbReady/dbReadyState 供 startServer 等待、/api/health 上报就绪状态；
// 测试环境该链不执行，直接视为就绪，保证 import app 不受影响
let dbReady
let dbReadyState
if (process.env.NODE_ENV !== 'test') {
  dbReadyState = 'pending'
  dbReady = sequelize.authenticate()
    .then(async () => {
      console.log('✅ 数据库连接成功')
      // 结构准备 + 迁移：固定在同一条连接上执行（见 runSchemaPhase 的注释）
      await runSchemaPhase()
    })
    .then(async () => {
      dbReadyState = 'ready'
      console.log('✅ 数据库模型同步成功')
    })
    .then(() => {
      // 启动 pending 在线支付订单超时清扫（默认 10 分钟未支付自动删单回补库存）
      // 测试环境整条链不执行；startOrderTimeoutSweeper 内部也有 NODE_ENV==='test' 双保险
      // try/catch 兜底：清扫器启动失败不影响 dbReadyState='ready'，避免 /api/health 误报 503
      try {
        /**
         * 记住后台任务的定时器句柄 —— 优雅停机时要把它们**停掉**。
         * 否则旧进程在等在途请求的那 15 秒里，后台任务还在跑：
         *   - 与新进程的清扫任务重叠（清扫本身靠行锁+状态复查保证幂等，
         *     但导出 worker 可能正在写一半的文件 → 文件损坏）
         *   - 部署期间做无用功
         */
        backgroundTimers.push(startOrderTimeoutSweeper())
        backgroundTimers.push(startGuestAccountCleanup())
        // 异步导出任务 worker：扫描 pending 任务并后台生成文件
        backgroundTimers.push(startExportJobWorker())
        backgroundTimers.push(startRetentionCleanup())
      } catch (err) {
        console.error('⚠️ 订单超时清扫器启动失败（不影响主服务）:', err.message)
      }
    })
    .catch(async err => {
      dbReadyState = 'failed'
      // 咨询锁由 runSchemaPhase 在**同一条连接**上释放（失败会报错），这里不再重复解锁
      console.error('❌ 数据库连接或同步失败:', err.message)
      console.error('📋 详细错误信息:', err)
      if (err.sql) {
        console.error('📝 SQL语句:', err.sql)
      }
      // 保留原有错误输出后继续抛出，startServer 据此拒绝启动
      throw err
    })
} else {
  dbReadyState = 'ready'
  dbReady = Promise.resolve()
}

// API路由
console.log('🔧 注册API路由...')
app.use('/api/products', productRoutes)
app.use('/api/product-categories', productCategoryRoutes)
app.use('/api/upload', uploadRoutes)
app.use('/api/users', userRoutes)
app.use('/api/cart', cartRoutes)
app.use('/api/orders', orderRoutes)
app.use('/api/addresses', addressRoutes)
app.use('/api/administrative-regions', administrativeRegionsRoutes)
app.use('/api/admin', adminRoutes)
app.use('/api/admin/export', exportRoutes)
app.use('/api/admin/statistics', statisticsRoutes)
app.use('/api/system-config', systemConfigRoutes)
app.use('/api/auth', userRoutes)
app.use('/api/partner', partnerRoutes)
app.use('/api/coupons', couponRoutes)
app.use('/api/bundles', bundleRoutes)
app.use('/api/security', securityRoutes)
// 站内通知（第 54 轮）：全部需要登录
app.use('/api/notifications', notificationRoutes)

console.log('✅ API路由注册完成')

/**
 * 存活探针（liveness）：**不碰数据库**。
 *
 * 为什么单独拆一个：/api/health 里会 SELECT 1 探库 —— 数据库一抖它就 503。
 * 如果编排系统（k8s / systemd / 负载均衡）拿它当**存活**探针，
 * 数据库出问题时会把**所有实例**都判成"挂了"并重启 ——
 * 数据库本来就修不好，重启进程只会把故障放大。
 *
 * 正确口径：
 *   - /healthz —— 进程还在 → 200（永远不碰 DB）
 *   - /readyz —— 数据库可用 → 200 / 503（决定"要不要往这个实例打流量"）
 *   - /api/health —— 保留兼容（与 /readyz 同口径）
 */
app.get('/healthz', (req, res) => {
  res.json({
    status: 'ok',
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString()
  })
})

/** 就绪探针（readiness）：数据库可用才算就绪 */
app.get('/readyz', async (req, res) => {
  /**
   * 形状与 /api/health **保持一致**（success / ready / message / timestamp / port）。
   *
   * 为什么：探针脚本（生产巡检、负载均衡、监控）只该有一套解析逻辑 ——
   * 早先 /readyz 只有 status/ready，脚本要写两套判断，
   * 于是"换个探针"就悄悄失配（这次巡检就改成探 /readyz）。
   * `status` 保留：老脚本可能还在读它。
   */
  if (dbReadyState !== 'ready') {
    return res.status(503).json({
      success: false,
      status: 'not_ready',
      ready: false,
      message: '数据库未就绪',
      timestamp: new Date().toISOString(),
      port: PORT
    })
  }
  try {
    await sequelize.query('SELECT 1', { timeout: 2000 })
  } catch (err) {
    return res.status(503).json({
      success: false,
      status: 'not_ready',
      ready: false,
      message: '数据库连接不可用',
      timestamp: new Date().toISOString(),
      port: PORT
    })
  }
  res.json({
    success: true,
    status: 'ok',
    ready: true,
    node: process.version,
    message: '服务器运行正常 (HTTP模式)',
    timestamp: new Date().toISOString(),
    port: PORT
  })
})

// 健康检查（必须在API 404处理之前）
app.get('/api/health', async (req, res) => {
  // 数据库未就绪时返回 503，供探活/负载均衡摘流，避免冷启动窗口请求打到未同步的表
  if (dbReadyState !== 'ready') {
    return res.status(503).json({
      success: false,
      ready: false,
      message: '数据库未就绪',
      timestamp: new Date().toISOString(),
      port: PORT
    })
  }

  /**
   * 运行期也探一下数据库。
   *
   * 之前这里只看**启动时**的 dbReadyState —— 进程起来之后数据库断了，
   * 健康检查照样返回 200「服务器运行正常」。
   * 作为就绪探针（readiness）会**一直误报**：负载均衡继续往这个
   * 已经不能服务的实例上打流量，用户拿到的全是 500。
   *
   * SELECT 1 极轻（生产实测 <1ms），探活频率通常是几秒一次，开销可忽略。
   */
  try {
    await sequelize.query('SELECT 1', { timeout: 2000 })
  } catch (err) {
    return res.status(503).json({
      success: false,
      ready: false,
      message: '数据库连接不可用',
      timestamp: new Date().toISOString(),
      port: PORT
    })
  }

  res.json({
    success: true,
    ready: true,
    node: process.version,
    message: '服务器运行正常 (HTTP模式)',
    timestamp: new Date().toISOString(),
    port: PORT
  })
})

/** 排查部署：返回 package 版本与 dist/portal/index.html 修改时间（确认是否已同步新前端；不暴露服务器绝对路径） */
app.get('/api/portal-build', authenticateAdmin, requireSuperAdmin, (req, res) => {
  try {
    const pkgPath = path.join(projectRoot, 'package.json')
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
    const idx = path.join(portalDir, 'index.html')
    const st = fs.statSync(idx)
    res.json({
      success: true,
      appVersion: pkg.version,
      portalIndexModified: st.mtime.toISOString(),
      hint: '若公网仍为旧界面：对比 portalIndexModified 是否为本次部署时间；过旧则多为 Nginx/OSS 未指向本机 dist，或 CDN 缓存未刷新'
    })
  } catch (e) {
    logger.error('portal-build 读取失败', { err: e?.message, stack: e?.stack })
    res.status(500).json({ success: false, message: '读取构建信息失败', code: 'INTERNAL_SERVER_ERROR' })
  }
})

/**
 * SEO 路由（第 54 轮）：/sitemap.xml 与 /robots.txt
 *
 * 挂在 API 兜底之前、SPA 兜底之前 —— 两者都在**根路径**，
 * 不能被 /api/* 或 /portal/* 的兜底吃掉。
 */
app.use(seoRoutes)

// API 404处理
app.use('/api/*', (req, res) => {
  logger.debug('API 404', { url: req.originalUrl })
  res.status(404).json({
    success: false,
    message: 'API接口不存在',
    path: req.originalUrl
  })
})

// 静态文件服务
console.log('📁 Portal目录:', portalDir)
console.log('📁 Admin目录:', adminDir)
console.log('📁 Partner目录:', partnerDir)

/** 避免浏览器长期缓存 SPA 的 index.html，否则部署后仍引用旧 hash 的 JS/CSS */
function setNoCacheHtml (res) {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate')
  res.setHeader('Pragma', 'no-cache')
  res.setHeader('Expires', '0')
}

// 上传文件
app.use('/uploads', express.static(path.join(projectRoot, 'public/uploads'), {
  maxAge: '30d'
}))

// Portal静态资源
app.use('/portal/assets', express.static(path.join(portalDir, 'assets'), {
  immutable: true,
  maxAge: '7d',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.js')) {
      res.setHeader('Content-Type', 'application/javascript; charset=UTF-8')
    } else if (filePath.endsWith('.css')) {
      res.setHeader('Content-Type', 'text/css; charset=UTF-8')
    }
  }
}))

app.use('/portal', express.static(portalDir, {
  maxAge: '1d',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html') || filePath.endsWith('sw.js')) {
      // Service Worker 脚本本身绝不能缓存 1 天，否则新版 SW 迟迟到不了浏览器
      if (filePath.endsWith('sw.js')) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0')
      } else {
        setNoCacheHtml(res)
      }
    }
    if (filePath.endsWith('.js')) {
      res.setHeader('Content-Type', 'application/javascript; charset=UTF-8')
    } else if (filePath.endsWith('.css')) {
      res.setHeader('Content-Type', 'text/css; charset=UTF-8')
    }
  }
}))

// Admin静态资源
app.use('/admin/assets', express.static(path.join(adminDir, 'assets'), {
  immutable: true,
  maxAge: '7d',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.js')) {
      res.setHeader('Content-Type', 'application/javascript; charset=UTF-8')
    } else if (filePath.endsWith('.css')) {
      res.setHeader('Content-Type', 'text/css; charset=UTF-8')
    }
  }
}))

app.use('/admin', express.static(adminDir, {
  maxAge: '1d',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      setNoCacheHtml(res)
    }
    if (filePath.endsWith('.js')) {
      res.setHeader('Content-Type', 'application/javascript; charset=UTF-8')
    } else if (filePath.endsWith('.css')) {
      res.setHeader('Content-Type', 'text/css; charset=UTF-8')
    }
  }
}))

// Partner（合作方门户 / 批发订货）静态资源
app.use('/partner/assets', express.static(path.join(partnerDir, 'assets'), {
  immutable: true,
  maxAge: '7d',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.js')) {
      res.setHeader('Content-Type', 'application/javascript; charset=UTF-8')
    } else if (filePath.endsWith('.css')) {
      res.setHeader('Content-Type', 'text/css; charset=UTF-8')
    }
  }
}))

app.use('/partner', express.static(partnerDir, {
  maxAge: '1d',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      setNoCacheHtml(res)
    }
    if (filePath.endsWith('.js')) {
      res.setHeader('Content-Type', 'application/javascript; charset=UTF-8')
    } else if (filePath.endsWith('.css')) {
      res.setHeader('Content-Type', 'text/css; charset=UTF-8')
    }
  }
}))


// SPA路由处理
app.get('/portal/*', async (req, res, next) => {
  
  if (req.path.match(/\.(js|css|png|jpg|jpeg|gif|ico|svg|woff|woff2|ttf|eot|map)$/)) {
    logger.debug('静态资源，跳过SPA处理')
    return next()
  }

  /**
   * 商品详情页：**先确认商品存在**，不存在就真正返回 404（第 54 轮）。
   *
   * 原来不管商品存不存在，一律返回 index.html + HTTP 200（soft 404）：
   * 爬虫看到的是「200 + 一个空壳页面」→ 判定为垃圾页并**降权**，
   * 还会把大量不存在的 URL 收进索引，拉低整站质量评分。
   *
   * 商品页是商城**唯一的可索引内容页**，所以只对这一类做存在性校验
   * （其余路径仍走 SPA 兜底：分类/搜索等参数化 URL 不做校验，避免误伤）。
   */
  // ⚠️ app.get('/portal/*', ...) 里 req.path 是**完整路径**（/portal/products/12），
  //    不是去掉挂载前缀后的路径 —— 用 originalUrl 去掉 query 更稳。
  const productMatch = (req.originalUrl || req.path).split('?')[0].match(/^\/portal\/products\/(\d+)$/)
  if (productMatch) {
    try {
      const product = await Product.findByPk(parseInt(productMatch[1], 10), {
        attributes: ['id'],
        paranoid: true
      })
      if (!product) {
        // 真正的不存在 → 404（带 noindex，避免被索引）
        res.setHeader('X-Robots-Tag', 'noindex')
        return res.status(404).sendFile(path.join(portalDir, 'index.html'))
      }
    } catch (e) {
      logger.error('商品存在性校验失败，按存在处理', { err: e?.message })
    }
  }
  
  logger.debug('返回Portal index.html')
  setNoCacheHtml(res)
  res.sendFile(path.join(portalDir, 'index.html'))
})

app.get('/admin/*', (req, res, next) => {
  
  if (req.path.match(/\.(js|css|png|jpg|jpeg|gif|ico|svg|woff|woff2|ttf|eot|map)$/)) {
    logger.debug('静态资源，跳过SPA处理')
    return next()
  }
  
  logger.debug('返回Admin index.html')
  setNoCacheHtml(res)
  res.sendFile(path.join(adminDir, 'index.html'))
})

app.get('/partner/*', (req, res, next) => {
  if (req.path.match(/\.(js|css|png|jpg|jpeg|gif|ico|svg|woff|woff2|ttf|eot|map)$/)) {
    return next()
  }
  setNoCacheHtml(res)
  res.sendFile(path.join(partnerDir, 'index.html'))
})

// 根路径重定向
app.get('/', (req, res) => {
  res.redirect('/portal/')
})

// 404处理和统一错误处理
import { errorHandler, notFoundHandler } from './middlewares/errorHandler.js'

app.use('*', notFoundHandler)
app.use(errorHandler)

// 启动服务器函数
/** 后台任务的定时器句柄（优雅停机时统一停掉） */
const backgroundTimers = []

/** 优雅停机的最长等待时间（毫秒）—— 超过就强制退出 */
const GRACEFUL_SHUTDOWN_TIMEOUT_MS = 15000

export async function startServer() {
  // 先等待数据库就绪；失败即退出（非零码），避免冷启动窗口内请求打到未同步的表返回 500
  try {
    await dbReady
  } catch {
    console.error('❌ 数据库未就绪，服务器拒绝启动')
    process.exit(1)
  }

  /**
   * 监听地址（第 43 轮）：默认 0.0.0.0（本地开发/容器场景都要监听所有网卡），
   * 生产可用 `BIND_HOST=127.0.0.1` 只让本机 nginx 反代。
   *
   * 为什么要有这个开关：Node 端口直接暴露在公网上，等于**绕过**了 nginx 的
   * 限速（limit_req）、安全响应头与 TLS —— 实测生产机的 3000 端口从外网可直接连通。
   * 应用本身只该让 nginx 访问。
   */
  const bindHost = process.env.BIND_HOST || '0.0.0.0'
  const server = app.listen(PORT, bindHost, () => {
    console.log('')
    console.log('🎉 Universal Shop 启动成功！')
    console.log('================================================')
    console.log(`🌐 HTTP服务器: http://${bindHost}:${PORT}`)
    console.log(`📱 用户门户: http://localhost:${PORT}/portal/`)
    console.log(`🔧 管理后台: http://localhost:${PORT}/admin/`)
    console.log(`🤝 合作方门户: http://localhost:${PORT}/partner/`)
    console.log(`🩺 健康检查: http://localhost:${PORT}/api/health`)
    if (process.env.NODE_ENV !== 'production') {
      console.log('------------------------------------------------')
      console.log('🔥 开发热更新（改 Vue 源码后此处才即时生效）：')
      console.log('   门户 Dev  http://localhost:3001/        （vite.config.js）')
      console.log('   管理后台  http://localhost:3002/admin/  （vite.admin.config.js）')
      console.log('   合作方门户  http://localhost:3003/partner/ （vite.partner.config.js）')
      console.log('ℹ️  :3000 上的 /portal、/admin、/partner 来自 dist/** 构建文件；')
      console.log('   若在 :3000 打开后台没看到最新界面，请先访问 :3002，或执行 npm run build:admin')
      console.log('   合作方页面同理：:3003 或 npm run build:partner')
      console.log('------------------------------------------------')
    }
    console.log('================================================')
    console.log('💡 提示: 按 Ctrl+C 停止服务')
    console.log('')
  })

  /**
   * 优雅停机。
   *
   * 之前没有任何 SIGTERM 处理 → 部署时 pm2 stop 会**立刻**杀掉进程：
   *   - 正在下单的请求被硬切断（事务未提交 → PG 回滚 ✓ 数据是安全的，
   *     但客户端收到的是连接重置，它会以为"下单失败"而重试）；
   *   - 正在跑的异步导出任务（要几十秒）被腰斩，任务永远停在 running；
   *   - 正在写的日志/响应被截断。
   *
   * 现在：收到 SIGTERM/SIGINT → 停止接受新连接 → 等在途请求做完 → 退出。
   * 超时（默认 15s）就强制退出，保证 PM2 的 kill_timeout 内一定结束。
   */
  let shutdownStarted = false
  const shutdown = (signal) => {
    if (shutdownStarted) return
    shutdownStarted = true
    console.log(`\n收到 ${signal}，开始优雅停机（最多等 ${GRACEFUL_SHUTDOWN_TIMEOUT_MS}ms）...`)
    // 先停后台任务：别在交接窗口里和新进程抢活干
    for (const timer of backgroundTimers) {
      if (timer && typeof timer.unref === 'function') clearInterval(timer)
    }
    backgroundTimers.length = 0
    // 停止接受新连接；已有连接继续处理完
    server.close(() => {
      console.log('✅ 在途请求已处理完，进程退出')
      process.exit(0)
    })
    // Node 22 下主动释放空闲 keep-alive 连接，避免它们拖住 server.close 回调
    if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections()
    // 兜底：15s 必须早于 PM2 kill_timeout(20s) 触发，且不能 unref（否则句柄排空时提前静默退出）
    setTimeout(() => {
      console.warn('⚠️ 优雅停机超时，强制退出')
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections()
      process.exit(0)
    }, GRACEFUL_SHUTDOWN_TIMEOUT_MS)
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))

  /**
   * 未捕获异常 / 未处理的 Promise 拒绝。
   *
   * Node 默认会**终止进程**（uncaughtException 直接退出；
   * unhandledRejection 在 Node 15+ 默认也是 throw → 退出）。
   * 退出本身是对的（带病运行更糟），但必须**留下日志** ——
   * 否则崩溃原因只留在 PM2 的输出里，排查时无从下手。
   *
   * 这里记完日志后主动退出：让 PM2 按既定策略重启，
   * 而不是让进程处于"状态未知"的半死状态。
   */
  process.on('uncaughtException', (err) => {
    logger.error('未捕获异常（进程即将退出）', { err: err?.message, stack: err?.stack })
    console.error('未捕获异常:', err)
    process.exit(1)
  })
  process.on('unhandledRejection', (reason) => {
    logger.error('未处理的 Promise 拒绝（进程即将退出）', {
      err: reason?.message || String(reason),
      stack: reason?.stack
    })
    console.error('未处理的 Promise 拒绝:', reason)
    process.exit(1)
  })

  return server
}

export default app
