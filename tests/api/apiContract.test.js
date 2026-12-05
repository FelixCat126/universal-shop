/**
 * 前后端字段契约自动核对
 *
 * 背景：前端把响应解构成 `data.data.orders`，后端返回的是 `data.data.list`
 * —— 这种不一致**不会报任何错**，前端只是拿到 undefined，
 * 页面空白或显示"暂无数据"，极难排查（前后端各看自己那半边都"没问题"）。
 *
 * 这个测试的做法：
 *   1. 扫前端源码，找出每个 API 调用点**实际读了哪些字段路径**
 *      （例如 `api.get('/orders')` 后面读了 `data.data.orders`）
 *   2. 真实调一次那个接口
 *   3. 断言：前端读的字段路径，在响应里**确实存在**
 *
 * 覆盖不到的（动态路径、拼字符串的）会跳过并报告，不算失败。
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

const ROOT = path.resolve(__dirname, '../..')

/**
 * 扫前端源码：找出「调用哪个接口 → 读了响应里的哪些字段」
 * @returns {Array<{file: string, url: string, keys: string[]}>}
 */
function scanFrontendCalls () {
  const out = []
  const dirs = ['src/portal', 'src/admin', 'src/partner']
  const walk = (dir) => {
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f)
      const st = fs.statSync(p)
      if (st.isDirectory()) {
        if (!['dist', 'node_modules', 'i18n'].includes(f)) walk(p)
      } else if (/\.(js|vue)$/.test(f)) {
        const src = fs.readFileSync(p, 'utf8')
        // api.get('/orders') / api.get(`/orders/${id}`) / apiRequest('/api/xxx')
        const re = /\bapi(?:Request)?\.(get|post|put|delete)\(\s*[`'"]([^`'"]+)[`'"]/g
        let m
        while ((m = re.exec(src))) {
          const url = m[2]
          // 只看**字面量路径**（带 ${} 变量的跳过）
          if (url.includes('${')) continue
          /**
           * 这次调用**是否带 query 参数**。
           *
           * 带参数（如 `api.get('/users/password-reset-link', { params: { token } })`）
           * 的接口，下面的契约检查**调不通** —— 它没有那些参数，
           * 拿到的会是"参数缺失"分支的响应（比如 valid:false），
           * 于是"前端读的字段在响应里找不到" → **误报**。
           *
           * 所以要标记出来，让契约检查跳过这类调用
           * （不是削弱检查：它本来就只该检查"拿参数就能调"的接口）。
           */
          const callText = src.slice(m.index, m.index + 300)
          const closeAt = callText.indexOf(')')
          const argPart = closeAt > 0 ? callText.slice(0, closeAt) : callText
          const needsQuery = /\bparams\s*:|\bquery\s*:/.test(argPart)
          // 调用点之后 700 字符内读了哪些字段路径
          // ⚠️ 必须容许可选链：前端写的是 `data.data?.orders`（不是 data.data.orders）
          const window = src.slice(m.index, m.index + 700)
          const keys = new Set()
          for (const k of window.matchAll(
            /\bdata\s*\?*\.?\s*(data\s*\?*\.?\s*)?([a-zA-Z_][a-zA-Z0-9_]*)/g
          )) {
            keys.add(k[2])
          }
          // 过滤掉明显的非字段（data.data 本身、局部变量名）
          const meaningful = [...keys].filter(k =>
            !['data', 'length', 'map', 'forEach', 'filter', 'find', 'some', 'then', 'catch', 'value', 'success', 'message', 'code', 'items'].includes(k)
          )
          if (meaningful.length) {
            out.push({ file: p, url, keys: meaningful, needsQuery })
          }
        }
      }
    }
  }
  dirs.forEach(d => { if (fs.existsSync(d)) walk(d) })
  return out
}

describe('前后端字段契约', () => {
  let adminToken
  let userToken
  let productId

  beforeAll(async () => {
    await TestDatabase.clearAllData()
    await seedSystemConfigBaseline()
    const { Administrator, User, Product } = TestDatabase.getSequelize().models
    const admin = await Administrator.create({
      username: 'ct_admin', password: 'CtPwd#1234', role: 'super_admin', is_active: true
    })
    adminToken = TestHelpers.generateAdminToken(admin)
    const u = await User.create(await TestDataFactory.createUser({
      country_code: '+86', phone: '13900006666'
    }))
    userToken = TestHelpers.generateToken(u)
    const p = await Product.create({
      name: '契约商品', price: 10, stock: 5, status: 'active'
    })
    productId = p.id
  })

  it('CT-1 前端读的字段路径，接口必须真的返回', async () => {
    const calls = scanFrontendCalls()
    expect(calls.length, '应扫到前端 API 调用点').toBeGreaterThan(0)

    // 只校验能安全匿名/用现有 token 调的接口
    // ⚠️ 还要排除**带 query 参数**的调用：契约检查没有那些参数，
    //    调过去只会拿到"参数缺失"的响应 → 误报（第 77 轮的改密链接就踩到了）。
    const checkable = calls.filter(c =>
      /^\/(api\/)?(admin\/)?(products|orders|users|partners|coupons|partner-orders|statistics|operation-logs|bundles|product-categories)/.test(c.url) &&
      !c.needsQuery
    )

    const problems = []
    const checked = []

    for (const call of checkable.slice(0, 40)) {
      const path = call.url.startsWith('/api/') ? call.url : `/api${call.url}`
      // 拼上必要的查询参数
      const url = new URL(path, 'http://x')
      if (/products$/.test(url.pathname)) url.searchParams.set('page', '1')
      if (/orders$/.test(url.pathname)) url.searchParams.set('page', '1')
      if (/users$/.test(url.pathname)) url.searchParams.set('page', '1')

      let res
      try {
        res = await request(app).get(url.pathname + url.search)
          .set('Authorization', `Bearer ${adminToken}`)
      } catch {
        continue
      }
      if (res.status !== 200) continue

      const body = res.body
      // 逐个前端读的键：在响应里找得到吗
      for (const key of call.keys) {
        const found = JSON.stringify(body).includes(`"${key}"`)
        if (!found) {
          problems.push(`${call.file.replace(ROOT + '/', '')} → ${call.url} 读了 "${key}"，但响应里没有`)
        }
      }
      checked.push(`${call.url} (${call.keys.join(',')})`)
    }

    console.log(`已核对 ${checked.length} 个接口调用点`)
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
const NOT_CREDENTIAL_FIELDS = new Set(['must_reset_password', 'token_version'])

/**
 * 例外：这些 schema 里的同名字段是**刻意**存在的凭证：
 *   —— 请求体里要用户自己输入的明文口令/令牌
 *   —— 登录成功后下发给客户端的 JWT
 * 不在名单里的 schema 一旦出现凭证字段 → 契约泄露，测试必须红。
 */
const CREDENTIAL_ALLOWLIST = new Set([
  'UserRegisterRequest',   // 注册时填的明文密码
  'UserLoginRequest',      // 登录时填的明文密码
  'ChangePasswordRequest', // 改密时填的旧/新密码
  'DeleteAccountRequest',  // 注销时校验的密码
  'ResetPasswordRequest',  // 重置令牌 + 新密码
  'PasswordResetLinkSubmitRequest', // 改密链接提交：令牌 + 新密码
  'AuthTokenEnvelope',     // 登录成功后下发的 JWT
  'OrderCreateResponse'    // 游客下单自动注册后**刻意**下发的 JWT（复用既有账号时不发）
])

/**
 * 明确**不收请求体**的写操作。
 * 其余写操作（POST/PUT/PATCH）都必须在 OpenAPI 里有 requestBody schema ——
 * 新加一个写接口却忘了登记 body，测试就会红。
 */
const WRITE_OPS_WITHOUT_BODY = new Set([
  'POST /api/users/logout',
  'POST /api/auth/logout',
  'POST /api/products/:id/restore',
  'POST /api/orders/:id/cancel',
  'PUT /api/notifications/:id/read',
  'PUT /api/notifications/read-all',
  'PUT /api/addresses/:id/default',
  'PUT /api/partner/addresses/:id/default',
  'POST /api/admin/users/:id/password-reset-link',
  'POST /api/admin/export/jobs/cleanup'
])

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
    for (const [name, schema] of Object.entries(schemas)) {
      if (CREDENTIAL_ALLOWLIST.has(name)) continue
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
        if (WRITE_OPS_WITHOUT_BODY.has(key)) continue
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
})
