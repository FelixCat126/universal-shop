/**
 * 健康探针（存活/就绪分离）+ 巡检结果过期可见
 * ============================================
 *
 * HP-1 /healthz：进程存活，**不碰数据库**
 * HP-2 /readyz：数据库可用才算就绪
 * HP-3 /api/health 保持兼容
 * HC-1 巡检结果超过 36 小时 → stale
 * HC-2 巡检结果是新的 → 不 stale
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import request from 'supertest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestHelpers } from '../helpers/test-helpers.js'

let adminToken
let tmpDir
let savedLogDir

beforeEach(async () => {
  await TestDatabase.clearAllData()
  const admin = await TestHelpers.createAdminUser({ role: 'super_admin' })
  adminToken = TestHelpers.generateAdminToken(admin)

  // 巡检结果文件读的是 LOG_DIR（logger 用的同一个目录变量）
  savedLogDir = process.env.LOG_DIR
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'health-check-test-'))
  process.env.LOG_DIR = tmpDir
})

afterEach(() => {
  if (savedLogDir === undefined) delete process.env.LOG_DIR
  else process.env.LOG_DIR = savedLogDir
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

/** 写一份巡检结果文件 */
function writeHealthCheck (payload) {
  fs.writeFileSync(path.join(tmpDir, 'health-check.json'), JSON.stringify(payload), 'utf8')
}

describe('健康探针与巡检新鲜度', () => {
  it('HP-1 /healthz：进程存活即 200（不查数据库）', async () => {
    const res = await request(app).get('/healthz')
    expect(res.status).toBe(200)
    expect(res.body.status).toBe('ok')
    expect(res.body.timestamp).toBeTruthy()
  }, 30000)

  it('HP-2 /readyz：数据库可用 → 200', async () => {
    const res = await request(app).get('/readyz')
    expect(res.status).toBe(200)
    expect(res.body.ready).toBe(true)
    /**
     * 第 85 轮：/readyz 的形状与 /api/health **一致**（success/ready/message/timestamp）。
     * 探针脚本（生产巡检、负载均衡、监控）只该有一套解析逻辑 ——
     * 早先 /readyz 只有 status/ready，换个探针就悄悄失配。
     */
    expect(res.body.success).toBe(true)
    expect(res.body.message).toBeTruthy()
    expect(res.body.timestamp).toBeTruthy()
  }, 30000)

  it('HP-3 /api/health 保持兼容', async () => {
    const res = await request(app).get('/api/health')
    expect(res.status).toBe(200)
    expect(res.body.success).toBe(true)
    expect(res.body.ready).toBe(true)
  }, 30000)

  it('HC-1 巡检结果过期 → stale 可见', async () => {
    const twoDaysAgo = Date.now() - 48 * 60 * 60 * 1000
    writeHealthCheck({ ok: true, nowMs: twoDaysAgo, checks: [{ name: '备份', ok: true }] })

    const res = await request(app)
      .get('/api/admin/health-check')
      .set('Authorization', `Bearer ${adminToken}`)
    expect(res.status).toBe(200)
    expect(res.body.data.available).toBe(true)
    expect(res.body.data.stale, '超过 36 小时的巡检结果必须标记为过期').toBe(true)
    expect(res.body.data.ageHours).toBeGreaterThan(36)
    expect(res.body.data.checkedAt).toBeTruthy()
  }, 30000)

  it('HC-2 巡检结果是新的 → 不 stale', async () => {
    writeHealthCheck({ ok: true, nowMs: Date.now(), checks: [{ name: '备份', ok: true }] })

    const res = await request(app)
      .get('/api/admin/health-check')
      .set('Authorization', `Bearer ${adminToken}`)
    expect(res.status).toBe(200)
    expect(res.body.data.stale).toBe(false)
    expect(res.body.data.ageHours).toBe(0)
  }, 30000)

  it('HC-3 没有巡检文件 → available:false（不是过期，是根本没跑）', async () => {
    const res = await request(app)
      .get('/api/admin/health-check')
      .set('Authorization', `Bearer ${adminToken}`)
    expect(res.status).toBe(200)
    expect(res.body.data.available).toBe(false)
  }, 30000)
})