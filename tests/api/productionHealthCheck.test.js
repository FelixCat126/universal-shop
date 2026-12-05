/**
 * 生产巡检脚本的护栏（第 71 轮）
 * ================================
 *
 * 这个脚本是"**出事之前**才发现问题"的最后一道网：
 * 备份停了、演练没跑、接口开始 5xx、进程崩溃循环 —— 都得有人知道。
 *
 * 所以它的判定逻辑必须**可证伪**：每条判据都要能用构造的数据把它逼红。
 *
 * ## 用例
 *
 *   HC-1 备份：新鲜且够多 → 通过；太旧 / 只剩一份 / 一份都没有 → 转红
 *   HC-2 演练：通过且够新 → 通过；失败 / 太旧 / 从没跑过 → 转红
 *   HC-3 错误计数：只数窗口内、只数 error 级
 *   HC-4 汇总：任何一项红 → 整体红
 *   HC-5 告警文本：包含每一项的名字与原因
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {
  pickDailyBackups,
  checkBackups,
  checkDrill,
  countRecentErrors,
  summarize,
  formatAlert,
  readCrashRestartsSinceBaseline,
  checkInvariantsResult
} from '../../scripts/production-health-check.mjs'

const NOW = Date.parse('2026-11-29T12:00:00.000Z')
const hoursAgo = h => NOW - h * 3600000

describe('生产巡检：备份', () => {
  const entries = [
    { name: '20261129-024333', mtimeMs: hoursAgo(6), isDirectory: () => true },
    { name: '20261128-024306', mtimeMs: hoursAgo(30), isDirectory: () => true },
    { name: 'predeploy-20261008-092250.sql.gz', mtimeMs: hoursAgo(500), isDirectory: () => true }
  ]

  it('HC-1a 只认"每日备份"目录（predeploy 快照是文件，不算）', () => {
    const picked = pickDailyBackups(entries.filter(e => e.isDirectory()))
    expect(picked.map(p => p.name)).toEqual(['20261129-024333', '20261128-024306'])
  })

  it('HC-1b 新鲜且够多 → 通过', () => {
    const r = checkBackups(pickDailyBackups(entries.filter(e => e.isDirectory())), { nowMs: NOW })
    expect(r.ok).toBe(true)
    expect(r.count).toBe(2)
  })

  it('HC-1c 最新备份太旧 → 转红（定时任务可能挂了）', () => {
    const old = [{ name: 'x', mtimeMs: hoursAgo(72) }, { name: 'y', mtimeMs: hoursAgo(96) }]
    const r = checkBackups(old, { nowMs: NOW })
    expect(r.ok).toBe(false)
    expect(r.reason).toMatch(/小时没更新/)
  })

  it('HC-1d 只剩一份 → 转红（一份坏了就没了）', () => {
    const r = checkBackups([{ name: 'x', mtimeMs: hoursAgo(1) }], { nowMs: NOW })
    expect(r.ok).toBe(false)
    expect(r.reason).toMatch(/至少要/)
  })

  it('HC-1e 一份都没有 → 转红', () => {
    const r = checkBackups([], { nowMs: NOW })
    expect(r.ok).toBe(false)
  })
})

describe('生产巡检：恢复演练', () => {
  it('HC-2a 通过且够新 → 通过', () => {
    const text = '✅ 演练通过：30 张表恢复内容与备份快照完全一致\n🧹 临时库已删除: restore_drill_20261129155223'
    const r = checkDrill(text, { nowMs: NOW })
    expect(r.ok).toBe(true)
  })

  it('HC-2b 演练失败 → 转红', () => {
    const r = checkDrill('❌ 演练失败：备份不可用', { nowMs: NOW })
    expect(r.ok).toBe(false)
    expect(r.reason).toMatch(/失败/)
  })

  it('HC-2c 从没跑过 → 转红', () => {
    const r = checkDrill('', { nowMs: NOW })
    expect(r.ok).toBe(false)
    expect(r.reason).toMatch(/从没跑过/)
  })

  it('HC-2d 通过但太久以前 → 转红', () => {
    const text = '✅ 演练通过\n临时库已删除: restore_drill_20261001000000'
    const r = checkDrill(text, { nowMs: NOW, maxDrillAgeDays: 14 })
    expect(r.ok).toBe(false)
    expect(r.reason).toMatch(/天前/)
  })
})

describe('生产巡检：错误计数', () => {
  it('HC-3 只数窗口内的 error 级', () => {
    const lines = [
      JSON.stringify({ level: 'error', message: '新的错误', timestamp: new Date(hoursAgo(2)).toISOString() }),
      JSON.stringify({ level: 'error', message: '旧的错误', timestamp: new Date(hoursAgo(48)).toISOString() }),
      JSON.stringify({ level: 'info', message: '普通信息', timestamp: new Date(hoursAgo(1)).toISOString() })
    ]
    const r = countRecentErrors(lines, { windowHours: 24, nowMs: NOW })
    expect(r.count).toBe(1)
    expect(r.samples[0]).toContain('新的错误')
  })
})

describe('生产巡检：崩溃重启看增量，不看累计', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'health-baseline-'))
  const writeBaseline = (v) => {
    fs.mkdirSync(path.join(tmp, 'logs'), { recursive: true })
    fs.writeFileSync(path.join(tmp, 'logs/pm2-restart-baseline.txt'), String(v), 'utf8')
  }

  it('HC-6 累计 202 次但基线也是 202 → 部署后崩溃 0 次（部署 reload 不算崩溃）', () => {
    writeBaseline(202)
    expect(readCrashRestartsSinceBaseline(tmp, 202)).toBe(0)
  })

  it('HC-7 累计比基线多 3 → 部署后崩溃 3 次', () => {
    writeBaseline(202)
    expect(readCrashRestartsSinceBaseline(tmp, 205)).toBe(3)
  })

  it('HC-8 没有基线文件 → null（跳过，而不是拿累计值误报）', () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'health-nobase-'))
    expect(readCrashRestartsSinceBaseline(empty, 202)).toBe(null)
  })

  it('HC-9 拿不到当前重启数 → null', () => {
    writeBaseline(202)
    expect(readCrashRestartsSinceBaseline(tmp, null)).toBe(null)
  })
})

describe('生产巡检：汇总与告警', () => {
  it('HC-4 任何一项红 → 整体红', () => {
    const ok = summarize([
      { name: 'A', ok: true, reason: '' },
      { name: 'B', ok: false, reason: '坏了' }
    ])
    expect(ok.ok).toBe(false)
    expect(ok.failedCount).toBe(1)
    expect(ok.summary).toContain('B')

    const all = summarize([{ name: 'A', ok: true, reason: '' }])
    expect(all.ok).toBe(true)
  })

  it('HC-5 告警文本包含每一项', () => {
    const report = {
      ok: false,
      summary: '1/2 项异常：B',
      nowMs: NOW,
      checks: [
        { name: 'A', ok: true, reason: '正常' },
        { name: 'B', ok: false, reason: '坏了' }
      ]
    }
    const text = formatAlert(report)
    expect(text).toContain('A')
    expect(text).toContain('B')
    expect(text).toContain('坏了')
    expect(text).toContain('2026-11-29')
  })
})

/**
 * 第 86 轮补的用例：基线格式与数据不变量的退出码口径。
 *
 * 这两条都是**曾经长期误报**的源头：
 *   - 基线格式从"纯数字"变成"数字 + 时间戳"（写入方改了）→ 读取方必须两种都认；
 *   - 基线写空（pm2 失败）→ 必须当"未知"，不能当 0（否则增量 = 累计 → 永久误红）。
 */
describe('生产巡检：基线格式与数据不变量退出码', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'health-baseline-fmt-'))
  const writeBaseline = (v) => {
    fs.mkdirSync(path.join(tmp, 'logs'), { recursive: true })
    fs.writeFileSync(path.join(tmp, 'logs/pm2-restart-baseline.txt'), String(v), 'utf8')
  }

  it('HC-10 新格式基线（数字 + 时间戳）→ 增量按基线算', () => {
    writeBaseline('202\n# baseline written at 2026-12-05T15:04:05Z\n')
    expect(readCrashRestartsSinceBaseline(tmp, 202)).toBe(0)
    expect(readCrashRestartsSinceBaseline(tmp, 205)).toBe(3)
  })

  it('HC-11 基线文件是空的 → null（未知），不能当成 0', () => {
    writeBaseline('')
    expect(readCrashRestartsSinceBaseline(tmp, 202)).toBe(null)
  })

  it('HC-12 数据不变量：退出码 1/2/3 的口径各不相同', () => {
    // 1 = 数据真的违规 → 红
    expect(checkInvariantsResult(1, '2 项检查有数据违规').ok).toBe(false)
    // 2 = 没跑起来（环境/参数不对）→ 黄（不是"数据坏了"）
    const notRun = checkInvariantsResult(2)
    expect(notRun.ok).toBe(true)
    expect(notRun.level).toBe('warn')
    // 3 = 查询失败 → 红（查不了 ≠ 没毛病）
    expect(checkInvariantsResult(3).ok).toBe(false)
    // 0 = 全部通过 → 绿
    expect(checkInvariantsResult(0).ok).toBe(true)
  })
})
