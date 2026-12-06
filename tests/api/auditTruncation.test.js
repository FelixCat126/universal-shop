/**
 * 审计摘要里的「失败明细被截断了多少条」必须保留（第 86 轮修）
 * =========================================================
 *
 * 失败明细有 50 条上限（一次导入可能失败上千行，全塞进审计表会把表撑大）。
 * 关键是**必须写明被截掉了多少** —— 否则读审计的人看到 50 条就以为只有 50 条。
 *
 * 第 86 轮修的 bug：`summarizeForAudit` 的**摘要路径**（响应里还有别的明细数组、
 * 或体积超限时）会对**已经截断过**的数组再算一次 `failureTruncatedCount`，
 * 恒为 0（50-50），于是截断计数在这条路径上丢了。
 */
import { describe, it, expect } from 'vitest'
import { summarizeForAudit } from '@server/utils/auditData.js'

describe('审计摘要的截断计数', () => {
  const failed = Array.from({ length: 120 }, (_, i) => ({
    id: i + 1,
    rowNumber: i + 2,
    reason: '登录名已被占用'
  }))

  it('AT-1 走「原样保留」路径时也要带 failedTruncated', () => {
    const out = summarizeForAudit({ success: false, failed })
    expect(Array.isArray(out.failed)).toBe(true)
    expect(out.failed.length, '失败明细上限 50 条').toBe(50)
    expect(out.failedTruncated, '120 条只留 50 条，必须写明被截掉 70 条').toBe(70)
  })

  it('AT-2 走「摘要」路径（响应里还有别的明细数组）时也必须带 failedTruncated', () => {
    // 有非失败的明细数组 → 触发摘要分支；以前这里对已截断的数组再算一次，恒为 0
    const out = summarizeForAudit({ success: false, failed, items: [{ id: 1 }, { id: 2 }] })
    expect(out.truncated, '应当走摘要分支').toBe(true)
    expect(Array.isArray(out.failed)).toBe(true)
    expect(out.failed.length).toBe(50)
    expect(out.failedTruncated, '摘要路径把截断计数弄丢了（第 86 轮修的就是这条）').toBe(70)
  })
})
