/**
 * OpenAPI **错误路径**契约（OE-1 ~ OE-3）
 * ==========================================
 *
 * ## 为什么要有这条门禁
 *
 * OS-1 / WS-1 只核对**成功**响应。错误路径（4xx / 5xx）从来没有被核对过：
 *   - ErrorEnvelope 只声明 success / message / code，
 *     而真实校验错误还会回 details（字段级错误，前端靠它把红框标到具体表单项）、
 *     有的回 field（密码策略 / 改密链接）。按文档写客户端的人拿不到这些。
 *   - 文档给每个操作登记的错误码只有 400 / 401 / 403 / 404，
 *     而代码里还有 409（状态冲突）、428（要验证码）。
 *   - 更要紧的：**非法输入不该 500**。这条门禁顺手把它钉住。
 *
 * ## 怎么探
 *
 * 每个操作打两枪：
 *   A. 不带令牌（该要鉴权的会 401）
 *   B. 带对应端令牌 + 空 body / 不存在的 id（该校验的会 4xx）
 * 另有一组**定向探针**（EXTRA_PROBES）去打那两枪打不到的码：
 * 428（找回密码没带验证码）、409（合作方订单状态冲突、导出任务进行中）。
 *
 * ## 守什么
 *
 *   OE-1  非 2xx 响应：① 不得是 5xx；② 状态码必须在该操作的文档里登记过；
 *         ③ 错误体与 ErrorEnvelope **深度比对**（键集合 + 标量类型 + details[] 元素）。
 *   OE-2  例外表必须指向真实存在的操作，且带 reason + reviewBy。
 *   OE-3  错误体额外键的白名单必须带 reason + reviewBy，且没过期。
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
import { resolveSchema, makeShapeChecker } from './helpers/responseShapeCompare.js'

const ROOT = path.resolve(__dirname, '../..')

/** 错误体形状例外（每条要写理由与期限） */
const SHAPE_EXCEPTIONS = []

/** 错误体里允许出现、但 ErrorEnvelope 没声明的键（每条要写理由与期限） */
const EXTRA_KEY_EXCEPTIONS = []

/** 不探的操作（带理由与期限） */
const UNPROBED = []

/**
 * 定向探针：两枪打不到的错误码。
 * { name, op, method, path, token, body } —— op 用于在文档里查登记的状态码。
 */
const EXTRA_PROBES = [
  {
    name: '找回密码没带验证码 → 428',
    op: 'POST /api/users/forgot-password',
    method: 'post',
    path: '/api/users/forgot-password',
    token: null,
    body: () => ({ country_code: '+86', phone: '13900005551' })
  },
  {
    name: '找回密码没带验证码（auth 版）→ 428',
    op: 'POST /api/auth/forgot-password',
    method: 'post',
    path: '/api/auth/forgot-password',
    token: null,
    body: () => ({ country_code: '+86', phone: '13900005551' })
  },
  {
    name: '合作方订单状态冲突 → 409',
    op: 'POST /api/partner/orders/:id/confirm-payment',
    method: 'post',
    path: '/api/partner/orders/${partnerOrderId}/confirm-payment',
    token: 'partner',
    body: () => ({})
  },
  {
    name: '导出任务进行中删除 → 409',
    op: 'DELETE /api/admin/export/jobs/:id',
    method: 'delete',
    path: '/api/admin/export/jobs/${runningJobId}',
    token: 'admin'
  }
]

const checker = makeShapeChecker(SHAPE_EXCEPTIONS, { requireDeclared: false })

function readOpenApi () {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/openapi.json'), 'utf8'))
}

async function makeFixtures () {
  const { Administrator, User, Partner, PartnerOrder, ExportJob } = TestDatabase.getSequelize().models
  const admin = await Administrator.create({
    username: 'oe_admin', password: 'OePwd#1234', role: 'super_admin', is_active: true
  })
  const user = await User.create(await TestDataFactory.createUser({ country_code: '+86', phone: '13900005551' }))
  const partner = await Partner.create(TestDataFactory.createPartner({ login: 'oe_partner' }))
  const partnerOrder = await PartnerOrder.create(
    TestDataFactory.createPartnerOrder(partner.id, { status: 'submitted' })
  )
  const job = await ExportJob.create({
    admin_id: admin.id, admin_username: 'oe_admin', type: 'users', status: 'running'
  })
  await seedSystemConfigBaseline()
  await seedRegionsBaseline()
  return {
    tokens: {
      admin: TestHelpers.generateAdminToken(admin),
      user: TestHelpers.generateToken(user),
      partner: TestHelpers.generatePartnerToken(partner)
    },
    ids: { partnerOrderId: partnerOrder.id, runningJobId: job.id }
  }
}
describe('OpenAPI 错误路径契约', () => {
  it('OE-1 非法输入不得 5xx；非 2xx 的状态码与错误体形状必须在文档里', async () => {
    const { tokens, ids } = await makeFixtures()
    const doc = readOpenApi()
    const schemas = doc.components?.schemas || {}
    const errorEnvelope = resolveSchema(schemas.ErrorEnvelope, schemas)
    const declaredErrorKeys = new Set(Object.keys(errorEnvelope?.properties || {}))

    const ops = []
    for (const [p, item] of Object.entries(doc.paths || {})) {
      for (const m of ['get', 'post', 'put', 'patch', 'delete']) {
        if (!item[m]) continue
        ops.push({
          key: m.toUpperCase() + ' ' + p.replace(/\{([^}]+)\}/g, ':$1'),
          method: m,
          path: p.replace(/\{[^}]+\}/g, '999999'),
          hasBody: Boolean(item[m].requestBody),
          tokenKind: p.startsWith('/api/admin') ? 'admin' : (p.startsWith('/api/partner') ? 'partner' : 'user'),
          codes: new Set(Object.keys(item[m].responses || {}))
        })
      }
    }

    const probed = new Set()
    const problems = []
    const seen = new Set()

    const judge = (opKey, codes, label, res) => {
      if (res.status >= 200 && res.status < 300) return
      const body = res.body && typeof res.body === 'object' ? res.body : {}
      const sig = opKey + '|' + res.status + '|' + Object.keys(body).sort().join(',')
      if (seen.has(sig)) return
      seen.add(sig)
      if (res.status >= 500) {
        problems.push(opKey + '（' + label + '）非法输入返回 HTTP ' + res.status + '，不该 5xx：' + JSON.stringify(body).slice(0, 160))
        return
      }
      if (!codes.has(String(res.status))) {
        problems.push(opKey + ' 真实会返回 HTTP ' + res.status + '，但文档只登记了 ' + [...codes].join(' / '))
      }
      for (const k of Object.keys(body)) {
        if (declaredErrorKeys.has(k)) continue
        if (EXTRA_KEY_EXCEPTIONS.some(e => e.key === k)) continue
        problems.push(opKey + ' 的 ' + res.status + ' 错误体里有 ' + k + '，但 ErrorEnvelope 没声明')
      }
      const cmpProblems = []
      checker.compareNode(schemas.ErrorEnvelope, body, {
        op: opKey,
        path: 'error',
        schemas,
        depth: 1,
        refStack: new Set(['ErrorEnvelope']),
        problems: cmpProblems,
        skipped: []
      })
      problems.push(...cmpProblems)
    }

    for (const op of ops) {
      if (UNPROBED.some(u => u.op === op.key)) continue
      for (const probe of ['noauth', 'auth']) {
        let req = request(app)[op.method](op.path)
        if (probe === 'auth') req = req.set('Authorization', 'Bearer ' + tokens[op.tokenKind])
        if (op.hasBody && op.method !== 'get') req = req.send({})
        judge(op.key, op.codes, probe, await req)
        probed.add(op.key)
      }
    }

    for (const extra of EXTRA_PROBES) {
      const [method, expressPath] = extra.op.split(' ')
      const opDoc = doc.paths[expressPath.replace(/:([A-Za-z_]\w*)/g, '{$1}')]?.[method.toLowerCase()]
      const codes = new Set(Object.keys(opDoc?.responses || {}))
      const url = extra.path.replace(/\$\{(\w+)\}/g, (_, k) => String(ids[k]))
      let req = request(app)[extra.method](url)
      if (extra.token) req = req.set('Authorization', 'Bearer ' + tokens[extra.token])
      if (extra.body) req = req.send(extra.body())
      judge(extra.op, codes, extra.name, await req)
      probed.add(extra.op)
    }

    console.log('已探 ' + probed.size + ' 个操作（含 ' + EXTRA_PROBES.length + ' 个定向探针）；命中错误路径 ' + seen.size + ' 种')
    if (problems.length) console.log('问题 ' + problems.length + ' 条：\n' + problems.join('\n'))

    expect(probed.size, '必须真的探到操作（否则下面的断言是恒真的）').toBeGreaterThanOrEqual(150)
    expect(problems, '错误路径契约不一致：\n' + problems.join('\n')).toEqual([])
  }, 300000)

  it('OE-2 例外表必须指向真实存在的操作，且带 reason + reviewBy', () => {
    const doc = readOpenApi()
    const all = []
    for (const [p, item] of Object.entries(doc.paths || {})) {
      for (const m of ['get', 'post', 'put', 'patch', 'delete']) {
        if (item[m]) all.push(m.toUpperCase() + ' ' + p.replace(/\{([^}]+)\}/g, ':$1'))
      }
    }
    const bad = []
    for (const u of UNPROBED) {
      if (!all.includes(u.op)) bad.push(u.op + ' 指向一个不存在的操作')
      if (!u.reason) bad.push(u.op + ' 没写 reason')
      const t = new Date(u.reviewBy).getTime()
      if (!u.reviewBy || Number.isNaN(t)) bad.push(u.op + ' 的 reviewBy 缺失或不是合法日期')
      else if (t < Date.now()) bad.push(u.op + ' 的复查期限已过（' + u.reviewBy + '）')
    }
    expect(bad, '例外表有问题：\n' + bad.join('\n')).toEqual([])
    expect(UNPROBED.length, '例外超过 10 条 —— 该把能探的补上了').toBeLessThanOrEqual(10)
  })

  it('OE-3 错误体额外键与形状例外必须带 reason + reviewBy，且没过期', () => {
    const bad = []
    for (const e of [...EXTRA_KEY_EXCEPTIONS, ...SHAPE_EXCEPTIONS]) {
      const name = e.key || (e.op + ' / ' + e.level + ' / ' + e.key)
      if (!e.reason) bad.push(name + ' 没写 reason')
      const t = new Date(e.reviewBy).getTime()
      if (!e.reviewBy || Number.isNaN(t)) bad.push(name + ' 的 reviewBy 缺失或不是合法日期')
      else if (t < Date.now()) bad.push(name + ' 的复查期限已过（' + e.reviewBy + '）')
    }
    expect(bad, '白名单有问题：\n' + bad.join('\n')).toEqual([])
  })

  it('OE-4 每个操作都必须登记 429（/api 全局限流）；errorStatuses 只能用已知码', () => {
    const doc = readOpenApi()
    const KNOWN = new Set([409, 422, 428, 429, 503])
    const problems = []
    for (const [p, item] of Object.entries(doc.paths || {})) {
      for (const [m, op] of Object.entries(item)) {
        if (!['get', 'post', 'put', 'patch', 'delete'].includes(m)) continue
        const key = m.toUpperCase() + ' ' + p.replace(/\{([^}]+)\}/g, ':$1')
        const codes = Object.keys(op.responses || {})
        if (!codes.includes('429')) {
          problems.push(key + ' 没登记 429 —— app.js 里 app.use(\'/api\', globalLimiter) 对所有 API 生效')
        }
      }
    }
    expect(problems, '限流状态码没登记全：\n' + problems.join('\n')).toEqual([])

    const routeSrc = fs.readFileSync(path.join(ROOT, 'src/server/utils/routeSchemas.js'), 'utf8')
    const bad = []
    for (const m of routeSrc.matchAll(/errorStatuses:\s*\[([^\]]*)\]/g)) {
      for (const raw of m[1].split(',').map(s => s.trim()).filter(Boolean)) {
        const code = Number(raw)
        if (!KNOWN.has(code)) bad.push('errorStatuses 里出现了未知状态码 ' + raw)
      }
    }
    expect(bad, 'errorStatuses 有问题：\n' + bad.join('\n')).toEqual([])
  })
})
