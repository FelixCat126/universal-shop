/**
 * 日志查询与导出（第 98 轮）
 * ===============================
 *
 * ## 这一轮修的 bug
 *
 * 操作日志 / 行为审计的日期筛选原来写成
 * `{ [Op.between]: [new Date(start_date), new Date(end_date)] }`：
 *
 *   - `new Date('2026-12-08')` 是当天 **00:00** → **结束日整天被漏掉**；
 *   - 按 UTC 解析 → 业务时区是 `Asia/Bangkok`（UTC+7）时两端各偏 7 小时；
 *   - 必须两端都给 → 只选开始日期等于没筛。
 *
 * 审计按天取证时，漏掉的正好是最近那一天 —— 所以这里用**边界时刻**逐条钉住。
 *
 * ## 这里守什么
 *
 *   LQ-1  日期区间按业务时区的整日：当天 00:00:01 与 23:59:59 都在，次日 00:00 与前一日不在
 *   LQ-2  只给一端也生效
 *   LQ-3  非法日期 / 起止颠倒 / 非法 success → 400（不静默忽略）
 *   LQ-4  事件精确匹配：`order.payment.confirm` 不再把幂等命中那批一起捞进来
 *   LQ-5  行为审计新增的 success / actor / ip 筛选
 *   LQ-6  列表裁掉 user_agent，单条详情带 user_agent
 *   LQ-7  行为审计 CSV 导出：表头 12 列、含 UA、与列表同口径
 *   LQ-8  操作日志 CSV 导出补齐 ip_address / description / user_agent
 *   LQ-9  操作日志 keyword（描述 / 资源 ID）筛选
 *   LQ-10 导出行为审计这个动作本身会留一条操作日志
 *   LQ-11 权限：非超管 403、无 token 401
 *   LQ-12 纯函数单测：日期区间与 success 解析
 */
import { describe, it, expect, beforeEach } from 'vitest'
import request from 'supertest'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestHelpers } from '../helpers/test-helpers.js'
import {
  getBusinessTimezone,
  localDayStartUtc,
  localDayEndUtc
} from '@server/utils/businessTimezone.js'
import { buildCreatedAtRange, parseSuccessFilter } from '@server/utils/logDateRange.js'

const models = () => TestDatabase.getSequelize().models

let adminToken
let operatorToken
let tz

const DAY = { y: 2026, m: 12, d: 8 }

beforeEach(async () => {
  await TestDatabase.clearAllData()
  tz = await getBusinessTimezone()
  const admin = await TestHelpers.createAdminUser({ role: 'super_admin' })
  adminToken = TestHelpers.generateAdminToken(admin)
  const operator = await TestHelpers.createAdminUser({ role: 'operator', username: 'op_lq' })
  operatorToken = TestHelpers.generateAdminToken(operator)
})

/** 造一条行为审计（created_at 显式给，边界测试靠它） */
const seedAudit = async (overrides = {}) => {
  const { AuditLog } = models()
  return AuditLog.create({
    actor_type: 'user',
    actor_id: '1',
    actor_label: 'alice',
    event: 'user.login.success',
    resource: 'user',
    resource_id: '1',
    success: true,
    detail: { reason: 'ok' },
    ip_address: '203.0.113.10',
    user_agent: 'Mozilla/5.0 (LQ-test)',
    ...overrides
  })
}

describe('第 98 轮 · 日志查询与导出', () => {
  it('LQ-1 日期区间按业务时区整日：当天首尾都在，次日零点与前一日都不在', async () => {
    const dayStart = localDayStartUtc(tz, DAY.y, DAY.m, DAY.d)
    const dayEnd = localDayEndUtc(tz, DAY.y, DAY.m, DAY.d)
    const nextDayStart = localDayStartUtc(tz, DAY.y, DAY.m, DAY.d + 1)

    const afterStart = await seedAudit({ created_at: new Date(dayStart.getTime() + 1000), actor_label: 'after-start' })
    const beforeEnd = await seedAudit({ created_at: new Date(dayEnd.getTime() - 1000), actor_label: 'before-end' })
    const onNextDay = await seedAudit({ created_at: nextDayStart, actor_label: 'next-day' })
    const onPrevDay = await seedAudit({ created_at: new Date(dayStart.getTime() - 1000), actor_label: 'prev-day' })

    const res = await request(app)
      .get('/api/admin/audit-logs?start_date=2026-12-08&end_date=2026-12-08&limit=100')
      .set('Authorization', 'Bearer ' + adminToken)
    expect(res.status).toBe(200)
    const labels = res.body.data.logs.map(r => r.actor_label).sort()

    // 旧实现（between [UTC 00:00, UTC 00:00]）在这里会返回空数组 ——
    // 结束日整天被漏，就是这么漏的。
    expect(labels, '当天 00:00:01 与 23:59:59 必须都在（结束日整天不能漏）').toEqual(['after-start', 'before-end'])
    expect(labels).not.toContain('next-day')
    expect(labels).not.toContain('prev-day')
    expect(res.body.data.timezone, '接口要回传业务时区，前端按它渲染时间列').toBe(tz)
    expect(afterStart.id).not.toBe(beforeEnd.id)
    expect(onNextDay.id).not.toBe(onPrevDay.id)
  })

  it('LQ-2 只给开始日期 / 只给结束日期也生效（原来必须两端都给）', async () => {
    const dayStart = localDayStartUtc(tz, DAY.y, DAY.m, DAY.d)
    const dayEnd = localDayEndUtc(tz, DAY.y, DAY.m, DAY.d)
    await seedAudit({ created_at: new Date(dayStart.getTime() - 1000), actor_label: 'prev-day' })
    await seedAudit({ created_at: new Date(dayEnd.getTime() - 1000), actor_label: 'in-day' })
    await seedAudit({ created_at: localDayStartUtc(tz, DAY.y, DAY.m, DAY.d + 1), actor_label: 'next-day' })

    const fromStart = await request(app)
      .get('/api/admin/audit-logs?start_date=2026-12-08&limit=100')
      .set('Authorization', 'Bearer ' + adminToken)
    expect(fromStart.status).toBe(200)
    expect(fromStart.body.data.logs.map(r => r.actor_label).sort()).toEqual(['in-day', 'next-day'])

    const untilEnd = await request(app)
      .get('/api/admin/audit-logs?end_date=2026-12-08&limit=100')
      .set('Authorization', 'Bearer ' + adminToken)
    expect(untilEnd.status).toBe(200)
    expect(untilEnd.body.data.logs.map(r => r.actor_label).sort()).toEqual(['in-day', 'prev-day'])
  })

  it('LQ-3 非法日期 / 起止颠倒 / 非法 success 一律 400（不许静默忽略）', async () => {
    const cases = [
      'start_date=2026-13-01&end_date=2026-12-08',
      'start_date=2026-02-31',
      'start_date=abc',
      'start_date=2026-12-09&end_date=2026-12-08',
      'success=maybe'
    ]
    for (const qs of cases) {
      const res = await request(app).get('/api/admin/audit-logs?' + qs)
        .set('Authorization', 'Bearer ' + adminToken)
      expect(res.status, qs + ' 应当被拒（静默忽略 = 审计员以为筛过了）').toBe(400)
      expect(res.body.success).toBe(false)
    }
  })

  it('LQ-4 事件精确匹配：选「订单支付确认」不再把幂等命中一起捞进来', async () => {
    await seedAudit({ event: 'order.payment.confirm', resource: 'order', resource_id: '11' })
    await seedAudit({ event: 'order.payment.confirm.idempotent_hit', resource: 'order', resource_id: '12' })

    const res = await request(app)
      .get('/api/admin/audit-logs?event=order.payment.confirm&limit=100')
      .set('Authorization', 'Bearer ' + adminToken)
    expect(res.status).toBe(200)
    // 旧的 LIKE 模糊匹配会把 idempotent_hit 也返回（它是前者的子串）
    expect(res.body.data.logs.map(r => r.event)).toEqual(['order.payment.confirm'])
  })

  it('LQ-5 行为审计的 success / actor / ip 筛选', async () => {
    await seedAudit({ actor_label: 'alice', success: true, ip_address: '203.0.113.10' })
    await seedAudit({ actor_label: 'bob', success: false, ip_address: '198.51.100.7', event: 'user.login.fail' })

    const failed = await request(app).get('/api/admin/audit-logs?success=false&limit=100')
      .set('Authorization', 'Bearer ' + adminToken)
    expect(failed.body.data.logs.map(r => r.actor_label)).toEqual(['bob'])

    const byActor = await request(app).get('/api/admin/audit-logs?actor=ali&limit=100')
      .set('Authorization', 'Bearer ' + adminToken)
    expect(byActor.body.data.logs.map(r => r.actor_label)).toEqual(['alice'])

    const byIp = await request(app).get('/api/admin/audit-logs?ip=198.51&limit=100')
      .set('Authorization', 'Bearer ' + adminToken)
    expect(byIp.body.data.logs.map(r => r.actor_label)).toEqual(['bob'])
  })

  it('LQ-6 列表裁掉 user_agent，单条详情带 user_agent', async () => {
    const row = await seedAudit()
    const list = await request(app).get('/api/admin/audit-logs?limit=10')
      .set('Authorization', 'Bearer ' + adminToken)
    expect(list.status).toBe(200)
    expect(list.body.data.logs[0].user_agent, '列表不该带 UA（500 字符，每页 50 行纯浪费）').toBeUndefined()

    const detail = await request(app).get('/api/admin/audit-logs/' + row.id)
      .set('Authorization', 'Bearer ' + adminToken)
    expect(detail.status).toBe(200)
    expect(detail.body.data.user_agent).toBe('Mozilla/5.0 (LQ-test)')

    const missing = await request(app).get('/api/admin/audit-logs/999999')
      .set('Authorization', 'Bearer ' + adminToken)
    expect(missing.status).toBe(404)
    const bad = await request(app).get('/api/admin/audit-logs/abc')
      .set('Authorization', 'Bearer ' + adminToken)
    expect(bad.status).toBe(400)
  })

  it('LQ-7 行为审计 CSV 导出：12 列表头、含 UA、与列表同口径', async () => {
    await seedAudit({ event: 'user.login.fail', success: false, actor_label: 'carol' })
    await seedAudit({ event: 'user.login.success', success: true, actor_label: 'dave' })

    const res = await request(app)
      .get('/api/admin/audit-logs/export.csv?success=false')
      .set('Authorization', 'Bearer ' + adminToken)
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toMatch(/text\/csv/)
    expect(res.headers['content-disposition']).toMatch(/audit-logs-\d{4}-\d{2}-\d{2}\.csv/)
    const lines = res.text.replace(/^\ufeff/, '').split('\r\n')
    const header = lines[0].split(',')
    expect(header).toEqual([
      'id', 'created_at', 'actor_type', 'actor_id', 'actor_label',
      'event', 'resource', 'resource_id', 'success', 'ip_address', 'user_agent', 'detail'
    ])
    // 口径与列表一致：只导失败那一条
    expect(lines.filter(l => l.trim()).length - 1).toBe(1)
    expect(res.text).toContain('carol')
    expect(res.text).not.toContain('dave')
    expect(res.text, '交给审计的证据要带 UA').toContain('Mozilla/5.0 (LQ-test)')
    expect(res.text, 'detail 要导出来（失败原因就在里面）').toContain('reason')
  })

  it('LQ-8 操作日志 CSV 导出补齐 ip_address / description / user_agent', async () => {
    const { OperationLog } = models()
    await OperationLog.create({
      admin_id: 1,
      admin_username: 'lq_admin',
      action: 'update_order_status',
      resource: 'order',
      resource_id: '77',
      description: '把订单改成已发货',
      ip_address: '203.0.113.55',
      user_agent: 'Mozilla/5.0 (LQ-op)'
    })
    const res = await request(app).get('/api/admin/operation-logs/export.csv')
      .set('Authorization', 'Bearer ' + adminToken)
    expect(res.status).toBe(200)
    const header = res.text.replace(/^\ufeff/, '').split('\r\n')[0].split(',')
    expect(header).toContain('ip_address')
    expect(header).toContain('description')
    expect(header).toContain('user_agent')
    expect(res.text).toContain('203.0.113.55')
    expect(res.text).toContain('把订单改成已发货')
  })

  it('LQ-9 操作日志 keyword：按资源 ID 与描述都能追到', async () => {
    const { OperationLog } = models()
    await OperationLog.create({
      admin_id: 1, admin_username: 'lq_admin', action: 'update_order_status',
      resource: 'order', resource_id: '77', description: '把订单改成已发货'
    })
    await OperationLog.create({
      admin_id: 1, admin_username: 'lq_admin', action: 'update_user_status',
      resource: 'user', resource_id: '5', description: '停用用户'
    })

    const byId = await request(app).get('/api/admin/operation-logs?keyword=77&limit=50')
      .set('Authorization', 'Bearer ' + adminToken)
    expect(byId.status).toBe(200)
    expect(byId.body.data.logs.map(r => r.resource_id)).toEqual(['77'])

    const byDesc = await request(app).get('/api/admin/operation-logs?keyword=' + encodeURIComponent('停用') + '&limit=50')
      .set('Authorization', 'Bearer ' + adminToken)
    expect(byDesc.body.data.logs.map(r => r.resource_id)).toEqual(['5'])

    // 关键词也匹配动作（P0-22 原来断言的语义：参数被忽略时是「假通过」）
    const byAction = await request(app).get('/api/admin/operation-logs?keyword=update&limit=50')
      .set('Authorization', 'Bearer ' + adminToken)
    expect(byAction.body.data.logs.length, 'update_* 两条都要命中').toBe(2)

    const noHit = await request(app).get('/api/admin/operation-logs?keyword=zzz_no_such&limit=50')
      .set('Authorization', 'Bearer ' + adminToken)
    expect(noHit.body.data.logs.length, '关键词没命中就该是 0 条，不能回退成全量').toBe(0)

    // 操作日志列表也要回传业务时区
    expect(byId.body.data.timezone).toBe(tz)
  })

  it('LQ-10 导出行为审计这个动作本身会留一条操作日志', async () => {
    const { OperationLog } = models()
    const res = await request(app).get('/api/admin/audit-logs/export.csv')
      .set('Authorization', 'Bearer ' + adminToken)
    expect(res.status).toBe(200)
    // logOperation 在响应发出后用 setImmediate 落库（审计不能拖慢主流程），所以要等一下
    let rows = []
    for (let i = 0; i < 40; i++) {
      rows = await OperationLog.findAll({ where: { action: 'export', resource: 'audit_logs' } })
      if (rows.length) break
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    expect(rows.length, '审计员问「这份审计数据是谁导的」，要查得到').toBeGreaterThan(0)
    expect(rows[0].admin_username, '要记下是谁导的').toBeTruthy()
  })

  it('LQ-11 权限：非超管 403、无 token 401', async () => {
    const noToken = await request(app).get('/api/admin/audit-logs/export.csv')
    expect(noToken.status).toBe(401)
    const operator = await request(app).get('/api/admin/audit-logs/export.csv')
      .set('Authorization', 'Bearer ' + operatorToken)
    expect(operator.status).toBe(403)
    const operatorList = await request(app).get('/api/admin/audit-logs')
      .set('Authorization', 'Bearer ' + operatorToken)
    expect(operatorList.status).toBe(403)
  })

  it('LQ-12 纯函数：日期区间与 success 解析', () => {
    const range = buildCreatedAtRange('Asia/Bangkok', { start_date: '2026-12-08', end_date: '2026-12-08' })
    expect(range.ok).toBe(true)
    const start = localDayStartUtc('Asia/Bangkok', 2026, 12, 8)
    const end = localDayEndUtc('Asia/Bangkok', 2026, 12, 8)
    // Op.between 是 Symbol 键，Object.values 取不到
    const bounds = range.where[Object.getOwnPropertySymbols(range.where)[0]]
    expect(bounds[0].getTime()).toBe(start.getTime())
    expect(bounds[1].getTime()).toBe(end.getTime())

    expect(buildCreatedAtRange('Asia/Bangkok', {}).where).toBeNull()
    expect(buildCreatedAtRange('Asia/Bangkok', { start_date: '2026-02-31' }).ok).toBe(false)
    expect(buildCreatedAtRange('Asia/Bangkok', { start_date: '2026-12-09', end_date: '2026-12-08' }).code).toBe('RANGE_REVERSED')

    expect(parseSuccessFilter('true').value).toBe(true)
    expect(parseSuccessFilter('0').value).toBe(false)
    expect(parseSuccessFilter('').value).toBeNull()
    expect(parseSuccessFilter('maybe').ok).toBe(false)
  })
})
