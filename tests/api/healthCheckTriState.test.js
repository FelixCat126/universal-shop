/**
 * 巡检的「三态」门禁（第 86 轮）
 * =============================
 *
 * 以前 5 项检查只有一个二值判定：**没配** 和 **坏了** 都报红。
 * 服务器上没装备份 systemd 单元、没配 OSS 凭据时，这几项**永远红** ——
 * 于是告警疲劳：人学会忽略它们，于是「备份真挂了」也一起被忽略。
 *
 * 现在是三态：
 *   未配置（not-configured）→ 黄灯（ok:true / level:'warn'）
 *   坏了（fail）             → 红灯（ok:false）
 *   正常（ok）               → 绿灯
 *
 * 这条门禁把三态的**每个入口**都钉死：谁没配、谁坏了、报告里怎么计数。
 * ⚠️ 字段名是 `checkState`（不是 `state`）—— 报告里同时带 ok/level/checkState。
 */
import { describe, it, expect } from 'vitest'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** 允许用环境变量指向别处的脚本副本（反向验证时用 /tmp 里的副本） */
const SCRIPT = process.env.HEALTHCHECK_SCRIPT_PATH ||
  path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), 'scripts/production-health-check.mjs')

const {
  checkTimerActive,
  checkBackups,
  checkDrill,
  checkOffsiteMarker,
  checkInvariantsResult,
  summarize
} = await import(pathToFileURL(SCRIPT).href)

const NOW = Date.parse('2026-12-05T12:00:00.000Z')
const hoursAgo = h => NOW - h * 3600000

describe('三态：备份定时器（systemd 单元装没装 ≠ 有没有坏）', () => {
  it('T-1 单元根本没装（loadState=not-found）→ 黄灯 + not-configured', () => {
    const r = checkTimerActive(null, { loadState: 'not-found' })
    expect(r.ok).toBe(true)
    expect(r.level).toBe('warn')
    expect(r.checkState).toBe('not-configured')
    expect(r.reason).toMatch(/未安装/)
    expect(r.state).toBe(null)
  })

  it('T-2 单元被 mask（人为禁用）→ 黄灯 + not-configured', () => {
    const r = checkTimerActive(null, { loadState: 'masked' })
    expect(r.ok).toBe(true)
    expect(r.level).toBe('warn')
    expect(r.checkState).toBe('not-configured')
    expect(r.reason).toMatch(/mask/)
  })

  it('T-3 装了但 failed → 红灯 + fail（不是"没配"！）', () => {
    const r = checkTimerActive('failed', { loadState: 'loaded' })
    expect(r.ok).toBe(false)
    expect(r.checkState).toBe('fail')
    expect(r.state).toBe('failed')
    expect(r.reason).toMatch(/不是 active/)
  })

  it('T-4 装了但 inactive → 红灯 + fail', () => {
    const r = checkTimerActive('inactive', { loadState: 'loaded' })
    expect(r.ok).toBe(false)
    expect(r.checkState).toBe('fail')
    expect(r.state).toBe('inactive')
  })

  it('T-5 装了且 active → 绿灯', () => {
    const r = checkTimerActive('active', { loadState: 'loaded' })
    expect(r.ok).toBe(true)
    expect(r.level).toBeUndefined()
    expect(r.checkState).toBeUndefined()
    expect(r.reason).toMatch(/active/)
  })

  it('T-6 拿不到 systemd 状态（非 systemd 环境）→ 跳过，不是故障', () => {
    const r = checkTimerActive(null, { loadState: null })
    expect(r.ok).toBe(true)
    expect(r.level).toBe('warn')
    expect(r.checkState).toBe('skipped')
  })
})

describe('三态：每日备份', () => {
  const fresh = [
    { name: '20261129-024333', mtimeMs: hoursAgo(6) },
    { name: '20261128-024306', mtimeMs: hoursAgo(30) }
  ]

  it('B-1 没配备份入口 → 黄灯 + not-configured（哪怕一份备份都没有）', () => {
    const r = checkBackups([], { nowMs: NOW, configured: false })
    expect(r.ok).toBe(true)
    expect(r.level).toBe('warn')
    expect(r.checkState).toBe('not-configured')
    expect(r.count).toBe(0)
    expect(r.reason).toMatch(/未配置/)
  })

  it('B-2 没配备份入口时，即使有备份也仍然是"未配置"这一档', () => {
    const r = checkBackups(fresh, { nowMs: NOW, configured: false })
    expect(r.ok).toBe(true)
    expect(r.checkState).toBe('not-configured')
    expect(r.count).toBe(2)
  })

  it('B-3 配了却一份备份都没有 → 红灯（真的坏了）', () => {
    const r = checkBackups([], { nowMs: NOW, configured: true })
    expect(r.ok).toBe(false)
    expect(r.checkState).toBeUndefined()
    expect(r.reason).toMatch(/一份每日备份都没有/)
  })

  it('B-4 配了但备份太旧 → 红灯', () => {
    const r = checkBackups([{ name: 'x', mtimeMs: hoursAgo(72) }, { name: 'y', mtimeMs: hoursAgo(96) }], {
      nowMs: NOW,
      configured: true
    })
    expect(r.ok).toBe(false)
    expect(r.reason).toMatch(/小时没更新/)
  })
})

describe('三态：恢复演练', () => {
  it('D-1 演练单元没装 → 黄灯 + not-configured（"没演练" ≠ "演练失败"）', () => {
    const r = checkDrill('', { nowMs: NOW, configured: false })
    expect(r.ok).toBe(true)
    expect(r.level).toBe('warn')
    expect(r.checkState).toBe('not-configured')
    expect(r.reason).toMatch(/未配置/)
  })

  it('D-2 配了却从没跑过 → 红灯', () => {
    const r = checkDrill('', { nowMs: NOW, configured: true })
    expect(r.ok).toBe(false)
    expect(r.reason).toMatch(/从没跑过/)
  })

  it('D-3 配了但最近一次演练失败 → 红灯', () => {
    const r = checkDrill('❌ 演练失败：备份不可用', { nowMs: NOW, configured: true })
    expect(r.ok).toBe(false)
    expect(r.reason).toMatch(/失败/)
  })
})

describe('三态：异地备份标记', () => {
  it('O-1 没配异地备份（没有标记文件）→ 黄灯 + not-configured', () => {
    const r = checkOffsiteMarker(null, { nowMs: NOW, configured: false })
    expect(r.ok).toBe(true)
    expect(r.level).toBe('warn')
    expect(r.checkState).toBe('not-configured')
    expect(r.ageHours).toBe(null)
    expect(r.reason).toMatch(/未配置/)
  })

  it('O-2 配了却一直没有标记 → 红灯 + fail', () => {
    const r = checkOffsiteMarker(null, { nowMs: NOW, configured: true })
    expect(r.ok).toBe(false)
    expect(r.checkState).toBe('fail')
    expect(r.reason).toMatch(/没有异地备份标记/)
  })

  it('O-3 有新鲜的标记 → 绿灯（配没配不影响这一档）', () => {
    const marker = { at: new Date(hoursAgo(1)).toISOString(), target: 'oss://bucket' }
    const r = checkOffsiteMarker(marker, { nowMs: NOW, configured: false })
    expect(r.ok).toBe(true)
    expect(r.ageHours).toBeCloseTo(1, 5)
    expect(r.reason).toMatch(/oss:\/\/bucket/)
  })

  it('O-4 标记太旧 → 红灯', () => {
    const marker = { at: new Date(hoursAgo(100)).toISOString(), target: 'oss://bucket' }
    const r = checkOffsiteMarker(marker, { nowMs: NOW, configured: true })
    expect(r.ok).toBe(false)
    expect(r.reason).toMatch(/小时没更新/)
  })
})

describe('三态：数据不变量（退出码口径）', () => {
  it('I-1 退出码 0 → 绿灯', () => {
    const r = checkInvariantsResult(0)
    expect(r.ok).toBe(true)
    expect(r.checkState).toBe('ok')
    expect(r.code).toBe(0)
  })

  it('I-2 退出码 1（数据真的违规）→ 红灯', () => {
    const r = checkInvariantsResult(1, '3 项检查有数据违规')
    expect(r.ok).toBe(false)
    expect(r.checkState).toBe('fail')
    expect(r.reason).toMatch(/3 项违规/)
  })

  it('I-3 退出码 2（没跑起来 / 环境不对）→ 黄灯，不是"数据坏了"', () => {
    const r = checkInvariantsResult(2)
    expect(r.ok).toBe(true)
    expect(r.level).toBe('warn')
    expect(r.checkState).toBe('warn')
    expect(r.reason).toMatch(/没跑起来/)
  })

  it('I-4 退出码 3（查询失败）→ 红灯（查不了 ≠ 没毛病）', () => {
    const r = checkInvariantsResult(3)
    expect(r.ok).toBe(false)
    expect(r.checkState).toBe('fail')
    expect(r.reason).toMatch(/查询失败/)
  })

  it('I-5 退出码 4（只有单条检查超时）→ 黄灯 + timeout（没查完 ≠ 数据坏了）', () => {
    // 每条检查现在有独立的 statement_timeout（默认 30s）；
    // 数据量涨上去后某条反连接跑不完是必然的 —— 报红并写「连接/权限问题」
    // 会让人去查数据库连通性，而真正的问题是「这条查询太重」。
    const r = checkInvariantsResult(4, '')
    expect(r.ok).toBe(true)
    expect(r.level).toBe('warn')
    expect(r.checkState).toBe('timeout')
    expect(r.code).toBe(4)
    expect(r.reason).toMatch(/超时/)
    expect(r.reason).toMatch(/不是数据坏了/)
  })

  it('I-6 六个退出码的分级必须各不相同：0 绿 / 1 红 / 2 黄 / 3 红 / 4 黄 / 其它红', () => {
    expect(checkInvariantsResult(0).checkState).toBe('ok')
    expect(checkInvariantsResult(1).checkState).toBe('fail')
    expect(checkInvariantsResult(2).checkState).toBe('warn')
    expect(checkInvariantsResult(3).checkState).toBe('fail')
    expect(checkInvariantsResult(4).checkState).toBe('timeout')
    // 没见过的退出码 → 红灯（不能默认放过）
    expect(checkInvariantsResult(9).ok).toBe(false)
    expect(checkInvariantsResult(9).checkState).toBe('fail')
  })
})

describe('三态：汇总里的 notConfiguredCount', () => {
  it('S-1 未配置项单独计数，且**不影响**整体红绿', () => {
    const r = summarize([
      { name: '服务存活', ok: true, level: undefined, checkState: 'ok', reason: '正常' },
      { name: '磁盘使用率', ok: true, level: 'warn', checkState: 'warn', reason: '黄灯' },
      { name: '每日备份', ok: true, level: 'warn', checkState: 'not-configured', reason: '未配置' },
      { name: '异地备份', ok: true, level: 'warn', checkState: 'not-configured', reason: '未配置' }
    ])
    expect(r.ok).toBe(true)
    expect(r.failedCount).toBe(0)
    expect(r.notConfiguredCount).toBe(2)
    expect(r.total).toBe(4)
    expect(r.summary).toMatch(/未配置/)
    expect(r.summary).toMatch(/每日备份、异地备份/)
  })

  it('S-2 有红灯时整体红，未配置项照样单独计数', () => {
    const r = summarize([
      { name: '服务存活', ok: false, checkState: 'fail', reason: '连不上' },
      { name: '每日备份', ok: true, level: 'warn', checkState: 'not-configured', reason: '未配置' }
    ])
    expect(r.ok).toBe(false)
    expect(r.failedCount).toBe(1)
    expect(r.notConfiguredCount).toBe(1)
    expect(r.summary).toMatch(/1\/2 项异常/)
  })

  it('S-3 没有任何未配置项 → notConfiguredCount 为 0', () => {
    const r = summarize([
      { name: '服务存活', ok: true, checkState: 'ok', reason: '正常' },
      { name: '磁盘使用率', ok: true, level: 'warn', checkState: 'warn', reason: '黄灯' }
    ])
    expect(r.notConfiguredCount).toBe(0)
    expect(r.warnCount).toBe(1)
    expect(r.ok).toBe(true)
  })

  it('S-4 全部未配置 → 整体仍然是绿的（红只代表真事故）', () => {
    const r = summarize([
      { name: '每日备份', ok: true, level: 'warn', checkState: 'not-configured', reason: '未配置' },
      { name: '恢复演练', ok: true, level: 'warn', checkState: 'not-configured', reason: '未配置' }
    ])
    expect(r.ok).toBe(true)
    expect(r.failedCount).toBe(0)
    expect(r.notConfiguredCount).toBe(2)
  })
})

describe('三态：汇总的黄灯计数不重复计入未配置', () => {
  it('S-5 未配置项不再被数进 warnCount（否则读报告的人得自己减一遍）', () => {
    const r = summarize([
      { name: '服务存活', ok: true, checkState: 'ok', reason: '正常' },
      { name: '磁盘使用率', ok: true, level: 'warn', checkState: 'warn', reason: '黄灯' },
      { name: '每日备份', ok: true, level: 'warn', checkState: 'not-configured', reason: '未配置' },
      { name: '异地备份', ok: true, level: 'warn', checkState: 'not-configured', reason: '未配置' }
    ])
    expect(r.notConfiguredCount).toBe(2)
    expect(r.warnCount, '黄灯只算真黄灯，未配置单独计数').toBe(1)
    expect(r.summary).toMatch(/含 1 项黄灯：磁盘使用率/)
    expect(r.summary).toMatch(/含 2 项未配置：每日备份、异地备份/)
    expect(r.summary).not.toMatch(/含 3 项黄灯/)
  })
})
