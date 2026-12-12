#!/usr/bin/env node
/**
 * 路由鉴权覆盖审计（第 108 轮）
 * ==============================
 *
 * ## 它防什么
 *
 * Express 没有声明式路由保护 —— 每条路由的鉴权是**手工挂在中间件链**上的。
 * 漏挂一条，那个端点就是**匿名可达**的：`
 *   router.get('/orders', OrderController.getAllOrders)   // ← 无鉴权
 * `
 * 与挂了鉴权的路由长得几乎一样，code review 很难发现，
 * 而且**测试通常也不会红**（测试用例往往直接带了令牌打）。
 *
 * 本审计解析全部 `router.<method>(...)` 调用（含多行形态），
 * 逐条检查中间件链里是否有鉴权标记。门禁见
 * `tests/api/securityRouteAuthGate.test.js`。
 *
 * ## 规则
 *
 * 鉴权标记（命中其一即算受保护）：
 *   authenticateAdmin / optionalAuthenticateAdmin / requireSuperAdmin
 *   authenticateToken / optionalAuth / authenticatePartner
 *
 * 免检白名单：**有意公开**的端点，每条必须写明理由（见 PUBLIC_ALLOWLIST）。
 * 白名单条目若在源码中消失，门禁会提示删除 —— 防白名单腐化。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const ROUTES_DIR = path.join(ROOT, 'src/server/routes')

/** 命中其一即算受保护 */
export const AUTH_MARKERS = [
  'authenticateAdmin',
  'adminAuthMiddleware', // statisticsRoutes 以默认导入名使用（= authenticateAdmin）
  'optionalAuthenticateAdmin',
  'requireSuperAdmin',
  'authenticateToken',
  'optionalAuth',
  'authenticatePartner'
]

/**
 * 有意公开的端点（method + path 精确匹配，每条写明理由）。
 * 新增公开端点必须在这里登记理由，否则门禁红。
 */
export const PUBLIC_ALLOWLIST = [
  // ── adminRoutes ──
  { file: 'adminRoutes.js', method: 'POST', path: '/login', why: '管理员登录（本身有 loginLimiter + 验证码）' },
  { file: 'adminRoutes.js', method: 'POST', path: '/init', why: '首次部署初始化超管（有独立防重入逻辑）' },
  // 登录验证码不在 adminRoutes（统一在 securityRoutes /captcha，三端共用）
  // ── userRoutes：访客自助流程（全部有限流或枚举防护）──
  { file: 'userRoutes.js', method: 'POST', path: '/register', why: '客户注册（公开自助）' },
  { file: 'userRoutes.js', method: 'POST', path: '/login', why: '客户登录（loginLimiter + 验证码）' },
  { file: 'userRoutes.js', method: 'GET', path: '/verify-referral/:code', why: '推荐码校验（enumerationLimiter）' },
  { file: 'userRoutes.js', method: 'GET', path: '/check-phone/:phone', why: '手机号占用查询（enumerationLimiter）' },
  { file: 'userRoutes.js', method: 'POST', path: '/forgot-password', why: '忘记密码（passwordResetLimiter；未配短信 503）' },
  { file: 'userRoutes.js', method: 'POST', path: '/reset-password', why: 'OTP 重置密码（passwordResetLimiter）' },
  { file: 'userRoutes.js', method: 'GET', path: '/password-reset-link', why: '改密链接校验（passwordResetLimiter；令牌一次性）' },
  { file: 'userRoutes.js', method: 'POST', path: '/password-reset-link', why: '改密链接设密码（passwordResetLimiter；令牌一次性）' },
  // ── 商品/分类/组合包/地址数据：商城公开目录 ──
  { file: 'productRoutes.js', method: 'POST', path: '/check-stock', why: '下单前库存查询（enumerationLimiter）' },
  { file: 'productCategoryRoutes.js', method: 'GET', path: '/', why: '分类列表（含 product_count；后台另一条 /admin 路径）' },
  { file: 'bundleRoutes.js', method: 'GET', path: '/', why: '组合包公开列表' },
  { file: 'bundleRoutes.js', method: 'GET', path: '/:id', why: '组合包公开详情' },
  { file: 'administrativeRegions.js', method: 'GET', path: '/provinces', why: '地址选择器省数据（结算页必需）' },
  { file: 'administrativeRegions.js', method: 'GET', path: '/provinces/:id/districts', why: '地址选择器县数据' },
  { file: 'administrativeRegions.js', method: 'GET', path: '/districts/:id/sub-districts', why: '地址选择器区数据' },
  { file: 'administrativeRegions.js', method: 'GET', path: '/postal-code/:code', why: '邮编反查地址' },
  { file: 'administrativeRegions.js', method: 'GET', path: '/all', why: '全量区划（后台/离线数据）' },
  // ── 登录前必备 / 公开信息 ──
  { file: 'securityRoutes.js', method: 'GET', path: '/captcha', why: '滑块验证码（登录/注册前的必备输入）' },
  { file: 'systemConfigRoutes.js', method: 'GET', path: '/public', why: '公开配置（币种/SMS 开关；敏感项不在此）' },
  { file: 'partnerRoutes.js', method: 'POST', path: '/login', why: '合作方登录（自身有限流+验证码）' },
  { file: 'seoRoutes.js', method: 'GET', path: '/sitemap.xml', why: '搜索引擎站点地图' },
  { file: 'seoRoutes.js', method: 'GET', path: '/robots.txt', why: '爬虫规则' }
]

/** 抽取一个 JS 源文件里全部 router.<method>(...) 的调用（含多行，括号配平） */
export function extractRoutes (source) {
  const routes = []
  const re = /router\.(get|post|put|patch|delete|all)\s*\(/g
  let m
  while ((m = re.exec(source)) !== null) {
    const method = m[1].toUpperCase()
    // 从 ( 开始做括号配平（要跳过字符串与注释里的括号，粗略处理：
    // 本仓路由注册不含含括号的字符串字面量；requirePermission('x') 的括号会被配平计数）
    let depth = 1
    let i = m.index + m[0].length
    let end = -1
    while (i < source.length && depth > 0) {
      const ch = source[i]
      if (ch === '(') depth++
      else if (ch === ')') { depth--; if (depth === 0) end = i }
      i++
    }
    if (end === -1) continue
    const block = source.slice(m.index, end + 1)
    // 路径 = 第一个字符串字面量
    const pathMatch = block.match(/['"`]([^'"`]+)['"`]/)
    const routePath = pathMatch ? pathMatch[1] : '?'
    routes.push({ method, routePath, block, position: m.index })
  }
  return routes
}

/**
 * 审计一个路由文件，返回未保护路由清单。
 *
 * ⚠️ 必须按**源码顺序**扫描并建模文件级挂载：`router.use(authenticateAdmin)`
 * 会把鉴权应用到**其后注册的全部路由**（adminRoutes 的挂载点在第 140 行，
 * 之前的路由各自带鉴权）—— 无视顺序会把 100+ 条受保护路由误报成裸奔。
 */
export function auditRouteFile (file, source) {
  const base = path.basename(file)
  const findings = []
  const routes = extractRoutes(source)

  // 收集 router.use(auth*) 挂载点：{ position, marker }
  const mounts = []
  const useRe = /router\.use\s*\(([^)]*)\)/g
  let um
  while ((um = useRe.exec(source)) !== null) {
    const inner = um[1]
    const marker = AUTH_MARKERS.find((k) => inner.includes(k))
    if (marker) mounts.push({ position: um.index, marker })
  }

  let mountIdx = 0
  let fileLevelAuth = null
  for (const r of routes) {
    // 推进挂载点：位置在本路由之前的 use 生效
    while (mountIdx < mounts.length && mounts[mountIdx].position < r.position) {
      fileLevelAuth = mounts[mountIdx].marker
      mountIdx++
    }
    const protected_ =
      AUTH_MARKERS.some((k) => r.block.includes(k)) || fileLevelAuth !== null
    const allowed = PUBLIC_ALLOWLIST.find(
      (a) => a.file === base && a.method === r.method && a.path === r.routePath
    )
    if (!protected_ && !allowed) {
      findings.push({ file: base, method: r.method, path: r.routePath })
    }
  }
  return findings
}

/** 审计全部路由文件 */
export function auditAllRoutes () {
  const results = []
  for (const f of fs.readdirSync(ROUTES_DIR)) {
    if (!f.endsWith('.js')) continue
    const source = fs.readFileSync(path.join(ROUTES_DIR, f), 'utf8')
    results.push(...auditRouteFile(path.join(ROUTES_DIR, f), source))
  }
  return results
}

/* ---------------- CLI ---------------- */
const isCli = process.argv[1] && process.argv[1].endsWith('security-route-audit.mjs')
if (isCli) {
  const findings = auditAllRoutes()
  if (findings.length) {
    console.error(`❌ ${findings.length} 条路由没有任何鉴权中间件也不在白名单：`)
    for (const f of findings) {
      console.error(`   ${f.file}: ${f.method} ${f.path}`)
    }
    process.exit(1)
  } else {
    console.log('✅ 全部路由都有鉴权或在白名单内')
  }
}
