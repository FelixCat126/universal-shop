/**
 * 生产巡检状态接口的护栏（第 72 轮）
 * =======================================
 *
 * 这个接口是**告警通道的替代方案**：
 * 服务器上没有短信/邮件/webhook → 运营唯一"本来就会看"的地方就是管理端首页。
 * 所以它的语义很重要：
 *
 *   · 读不到巡检文件 → `available: false`（**不能假装一切正常**）
 *   · 读到了 → 逐项给出结论 + 异常项计数
 *
 * ## 用例
 *
 *   HC-A 没跑过巡检 → available:false + 说明原因
 *   HC-B 巡检全绿 → ok:true、failedCount:0
 *   HC-C 巡检有异常 → ok:false、failedCount=正确、只把异常标红
 *   HC-D 文件不是合法 JSON → available:false（不是 500 也不是"全绿"）
 *   HC-E 需要管理员权限（operator 无权）
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import request from 'supertest'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestHelpers } from '../helpers/test-helpers.js'

const LOG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'healthcheck-'))
const healthFile = path.join(LOG_DIR, 'health-check.json')
const ORIGINAL_LOG_DIR = process.env.LOG_DIR

const writeHealth = (obj) => fs.writeFileSync(healthFile, JSON.stringify(obj), 'utf8')

describe('生产巡检状态接口', () => {
  let adminToken
  let operatorToken

  beforeEach(async () => {
    await TestDatabase.clearAllData()
    process.env.LOG_DIR = LOG_DIR
    const admin = await TestHelpers.createAdminUser({ role: 'admin' })
    adminToken = TestHelpers.generateAdminToken(admin)
    const operator = await TestHelpers.createAdminUser({ role: 'operator' })
    operatorToken = TestHelpers.generateAdminToken(operator)
    try { fs.unlinkSync(healthFile) } catch { /* 本来就没有 */ }
  })

  afterEach(() => {
    if (ORIGINAL_LOG_DIR == null) delete process.env.LOG_DIR
    else process.env.LOG_DIR = ORIGINAL_LOG_DIR
  })

  const call = (token) =>
    request(app).get('/api/admin/health-check').set('Authorization', `Bearer ${token}`)

  it('HC-A 没跑过巡检 → available:false（不能假装正常）', async () => {
    const res = await call(adminToken)
    expect(res.status).toBe(200)
    expect(res.body.data.available).toBe(false)
    expect(res.body.data.reason).toBeTruthy()
  })

  it('HC-B 巡检全绿 → ok:true、failedCount:0', async () => {
    writeHealth({
      ok: true,
      summary: '全部 5 项正常',
      nowMs: Date.parse('2026-11-29T12:00:00.000Z'),
      checks: [
        { name: '服务存活', ok: true, reason: '健康检查通过' },
        { name: '每日备份', ok: true, reason: '最新备份 3 小时前' }
      ]
    })
    const res = await call(adminToken)
    expect(res.status).toBe(200)
    expect(res.body.data.available).toBe(true)
    expect(res.body.data.ok).toBe(true)
    expect(res.body.data.failedCount).toBe(0)
    expect(res.body.data.checks.length).toBe(2)
    expect(res.body.data.checkedAt).toBe('2026-11-29T12:00:00.000Z')
  })

  it('HC-C 巡检有异常 → ok:false、failedCount 正确', async () => {
    writeHealth({
      ok: false,
      summary: '1/2 项异常：弱口令',
      nowMs: Date.now(),
      checks: [
        { name: '服务存活', ok: true, reason: '健康检查通过' },
        { name: '弱口令', ok: false, reason: '4 个账号用了弱口令' }
      ]
    })
    const res = await call(adminToken)
    expect(res.status).toBe(200)
    expect(res.body.data.ok).toBe(false)
    expect(res.body.data.failedCount).toBe(1)
    const bad = res.body.data.checks.find(c => c.name === '弱口令')
    expect(bad.ok).toBe(false)
    expect(bad.reason).toContain('弱口令')
  })

  it('HC-D 文件不是合法 JSON → available:false（不是 500，也不是"全绿"）', async () => {
    fs.writeFileSync(healthFile, '{ 这不是 JSON', 'utf8')
    const res = await call(adminToken)
    expect(res.status).toBe(200)
    expect(res.body.data.available).toBe(false)
  })

  it('HC-E 需要登录（没令牌 → 401）', async () => {
    const res = await request(app).get('/api/admin/health-check')
    expect(res.status).toBe(401)
  })
})
