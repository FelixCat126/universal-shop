#!/usr/bin/env node

/**
 * 从 Express 路由表生成 OpenAPI 文档（docs/openapi.json）
 *
 * 为什么要有：
 *   - 路由清单不该只活在代码里 —— 有了文档就能 diff、能查、能给别人看
 *   - 前后端契约测试（tests/api/frontendContract.test.js）已经能挡住
 *     「前端调了后端没有的接口」，这份文档是它的可视化版本
 *
 * 诚实说明：这里生成的是**路由骨架**（方法 + 路径 + 参数段 + 标签），
 * 请求/响应体结构没有自动推导 —— 那需要给每个控制器写 schema，
 * 属于后续可以补的工作。文档里用 x-generated-from 标明了来源是路由表。
 *
 * 用法：
 *   npm run gen:openapi          # 生成
 *   npm run gen:openapi -- --check   # 只检查是否与当前路由一致（CI 用）
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const OUT_FILE = path.join(ROOT, 'docs/openapi.json')

process.env.NODE_ENV = process.env.NODE_ENV || 'test'

/** 路径 → 标签（按前缀归类；没匹配到的归到 default） */
function tagOf (p) {
  if (p.startsWith('/api/admin/export')) return '导出任务'
  if (p.startsWith('/api/admin')) return '管理端'
  if (p.startsWith('/api/partner')) return '合作方'
  if (p.startsWith('/api/auth') || p.startsWith('/api/users')) return '用户与认证'
  if (p.startsWith('/api/orders') || p.startsWith('/api/cart')) return '订单'
  if (p.startsWith('/api/products') || p.startsWith('/api/product-categories')) return '商品'
  if (p.startsWith('/api/coupons')) return '抵扣券'
  if (p.startsWith('/api/bundles')) return '组合包'
  if (p.startsWith('/api/system-config')) return '系统配置'
  if (p.startsWith('/api/security')) return '安全'
  if (p.startsWith('/api/addresses') || p.startsWith('/api/administrative-regions')) return '地址'
  return '其它'
}

/** 已知的接口说明（人工维护，给常用接口补一句人话） */
const SUMMARIES = {
  'POST /api/orders': '创建订单（零售）',
  'GET /api/orders': '我的订单列表',
  'POST /api/orders/quote': '下单前试算（价格/优惠/积分）',
  'GET /api/products': '商品列表',
  'POST /api/admin/export/jobs': '提交异步导出任务',
  'GET /api/admin/export/jobs': '导出任务列表（前端每 3s 轮询）',
  'GET /api/admin/export/jobs/:id/download': '下载已完成的导出文件',
  'DELETE /api/admin/export/jobs/:id': '删除导出任务（连同磁盘文件）',
  'POST /api/auth/login': '用户登录',
  'POST /api/admin/login': '管理员登录'
}

const { default: app } = await import(path.join(ROOT, 'src/server/app.js'))
const { collectRoutes } = await import(path.join(ROOT, 'src/server/utils/routeInventory.js'))
const { COMPONENT_SCHEMAS, ROUTE_SCHEMAS } = await import(path.join(ROOT, 'src/server/utils/routeSchemas.js'))

const routes = collectRoutes(app)

/** 把 Express 的 :param 转成 OpenAPI 的 {param} */
function toOpenApiPath (p) {
  return p.replace(/:([A-Za-z_]\w*)/g, '{$1}')
}

/** 额外错误码的说明（errorStatuses 用） */
const EXTRA_ERROR_DESCRIPTIONS = {
  409: '状态冲突（当前状态不允许该操作）',
  422: '语义错误',
  428: '需要先完成验证码',
  429: '请求过于频繁（限流）',
  503: '依赖的外部服务暂不可用'
}

const paths = {}
for (const route of routes) {
  if (!route.fullPath.startsWith('/api/')) continue // 只收录 API
  const oaPath = toOpenApiPath(route.fullPath)
  const key = `${route.method} ${route.fullPath}`
  const registered = ROUTE_SCHEMAS[key]

  // 路径参数
  const params = [...route.fullPath.matchAll(/:([A-Za-z_]\w*)/g)].map(m => ({
    name: m[1],
    in: 'path',
    required: true,
    schema: { type: 'string' }
  }))

  // 请求体（登记了的才有；没登记的路由在文档里明确标注"结构未知"）
  const requestBody = registered?.request
    ? {
        required: true,
        /**
         * content-type 可按接口指定（`requestContentType`）—— 文件上传类接口是
         * multipart/form-data，写成 application/json 会让契约说谎（客户端照着生成
         * 代码就会发错 Content-Type）。
         */
        content: registered?.requestContent || {
          [registered?.requestContentType || 'application/json']: { schema: registered.request }
        }
      }
    : undefined

  /**
   * 查询参数：登记了才写进文档。
   * 不登记 = 文档里看不到这个接口能传什么参数 —— 比"乱猜"好，但确实缺信息。
   */
  const queryParams = (registered?.query || []).map(q => ({
    name: q.name,
    in: 'query',
    required: Boolean(q.required),
    schema: q.schema || { type: 'string' },
    ...(q.description ? { description: q.description } : {})
  }))

  // 响应体：200 用登记的 schema；错误响应统一是错误信封
  const okResponse = {
    description: registered?.responseDescription || '成功',
    content: registered?.response
      ? { [registered?.produces || 'application/json']: { schema: registered.response } }
      : undefined
  }
  if (!okResponse.content) delete okResponse.content

  paths[oaPath] = paths[oaPath] || {}
  paths[oaPath][route.method.toLowerCase()] = {
    summary: SUMMARIES[key] || `${route.method} ${route.fullPath}`,
    tags: [tagOf(route.fullPath)],
    parameters: [...params, ...queryParams],
    ...(requestBody ? { requestBody } : {}),
    responses: {
      // 成功状态码可按接口登记（successStatus）：不少创建类接口返回的是 201，
      // 文档只写 200 会让「按文档写客户端」的人把 201 当成异常。
      [registered?.successStatus || 200]: okResponse,
      400: {
        description: '参数错误',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } }
      },
      401: {
        description: '未登录或凭证失效',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } }
      },
      403: {
        description: '权限不足',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } }
      },
      404: {
        description: '资源不存在',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } }
      },
      // 第 92 轮：app.js 里 app.use('/api', globalLimiter) —— **每个** API 操作都可能被限流，
      // 所以 429 是全局默认码（生产实测 + 代码确认），不是个别接口才有的。
      429: {
        description: '请求过于频繁（限流）',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } }
      },
      // 按接口登记的额外错误码（errorStatuses）：409 状态冲突 / 428 需要验证码 / 429 限流 / 503 暂不可用。
      ...Object.fromEntries((registered?.errorStatuses || []).map(code => [code, {
        description: EXTRA_ERROR_DESCRIPTIONS[code] || '错误',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } }
      }]))
    },
    // 没登记 schema 的接口：明确写出来，别让人以为文档覆盖了它
    'x-schema': registered ? 'defined' : 'unknown',
    'x-generated-from': 'express-route-table'
  }
}

const doc = {
  openapi: '3.0.3',
  info: {
    title: 'Universal Shop API',
    version: JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version,
    description:
      '自动生成（来源：Express 路由表 + Sequelize 模型）。\n\n' +
      '- 路径与参数：从路由表推导\n' +
      '- 请求/响应体：从 Sequelize 模型自动推导（见 src/server/utils/routeSchemas.js 的登记表）\n' +
      '- 标记 `x-schema: unknown` 的接口尚未登记 body 结构 —— 明确标注"未知"，不是"没有"\n\n' +
      '前后端接口路径一致性由 tests/api/frontendContract.test.js 守护；' +
      '文档与代码的一致性由 tests/api/openapiContract.test.js 守护。'
  },
  servers: [{ url: '/api', description: '同源 API 前缀' }],
  tags: [...new Set(Object.values(paths).flatMap(p => Object.values(p).flatMap(op => op.tags)))]
    .sort()
    .map(name => ({ name })),
  components: { schemas: COMPONENT_SCHEMAS },
  paths
}

const json = JSON.stringify(doc, null, 2)
/** 落盘内容（末尾带换行）—— 写入与 --check 必须用同一个字符串，否则永远不一致 */
const content = json + '\n'

if (process.argv.includes('--check')) {
  // CI 用：文档是否与当前路由表一致
  const existing = fs.existsSync(OUT_FILE) ? fs.readFileSync(OUT_FILE, 'utf8') : ''
  if (existing !== content) {
    console.error('❌ docs/openapi.json 与当前路由表不一致 —— 请运行 npm run gen:openapi')
    process.exit(1)
  }
  console.log('✅ docs/openapi.json 与当前路由表一致')
} else {
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true })
  fs.writeFileSync(OUT_FILE, content, 'utf8')
  const count = Object.values(paths).reduce((n, p) => n + Object.keys(p).length, 0)
  console.log(`✅ 已生成 ${path.relative(ROOT, OUT_FILE)}（${Object.keys(paths).length} 条路径 / ${count} 个操作）`)
}
