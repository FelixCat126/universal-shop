/**
 * 日志类查询的「日期区间」条件（第 98 轮）
 * ==========================================
 *
 * ## 修的是什么 bug
 *
 * 操作日志 / 行为审计的日期筛选原来是这样写的：
 *
 * ```js
 * if (start_date && end_date) {
 *   where.created_at = { [Op.between]: [new Date(start_date), new Date(end_date)] }
 * }
 * ```
 *
 * 两个问题叠在一起：
 *
 * 1. **结束日整天被漏掉**。`new Date('2026-12-08')` 是当天 **00:00:00**，
 *    所以「12-01 ~ 12-08」实际只覆盖到 12-08 的零点 —— 8 号白天的记录**一条都查不到**。
 *    审计按天取证时，漏掉的正好是**最近那一天**，而那往往是最需要看的那天。
 * 2. **时区跟着服务器/UTC 走，不跟业务走**。`new Date('YYYY-MM-DD')` 按 UTC 解析，
 *    业务时区是 `Asia/Bangkok`（UTC+7）时，区间两端各偏 7 小时：
 *    起点是当地 07:00，终点是当地 07:00 —— 与运营在界面上看到的日历日对不上。
 *    项目里 `businessTimezone.js` 明确要求「日期范围筛选」与统计日分桶共用同一口径，
 *    日志页是漏改的一处。
 *
 * 现在统一走 `parseBusinessDayRange`（当地 00:00:00.000 ~ 23:59:59.999），
 * 并支持**只给一端**（原来必须两端都给，只选开始日期等于没筛）。
 *
 * ## 为什么非法日期要报错而不是忽略
 *
 * 静默忽略一个筛选条件，在审计场景里是危险的：审计员以为「已按 12-01 起筛过」，
 * 实际拿到的是全量数据，却不会收到任何提示。所以格式错、起止颠倒一律 400。
 */

import { Op } from 'sequelize'
import { parseBusinessDayRange } from './businessTimezone.js'

/** 日期串必须是真实存在的日历日（挡掉 2026-02-31 这种会被 Date 归一化的输入） */
function isRealCalendarDay (dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim())
  if (!m) return false
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  const probe = new Date(Date.UTC(y, mo - 1, d))
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === mo - 1 && probe.getUTCDate() === d
}

/**
 * 构造 created_at 的范围条件。
 *
 * @param {string} tz 业务时区（IANA 名）
 * @param {{ start_date?: string, end_date?: string }} query
 * @returns {{ ok: true, where: object|null } | { ok: false, code: string, message: string }}
 *   where 为 null 表示没有日期条件（两端都没给）
 */
export function buildCreatedAtRange (tz, { start_date, end_date } = {}) {
  const hasStart = start_date !== undefined && start_date !== null && String(start_date).trim() !== ''
  const hasEnd = end_date !== undefined && end_date !== null && String(end_date).trim() !== ''

  if (!hasStart && !hasEnd) return { ok: true, where: null }

  if (hasStart && !isRealCalendarDay(start_date)) {
    return { ok: false, code: 'INVALID_START_DATE', message: '开始日期格式无效（应为 YYYY-MM-DD）' }
  }
  if (hasEnd && !isRealCalendarDay(end_date)) {
    return { ok: false, code: 'INVALID_END_DATE', message: '结束日期格式无效（应为 YYYY-MM-DD）' }
  }

  const start = hasStart ? parseBusinessDayRange(tz, start_date) : null
  const end = hasEnd ? parseBusinessDayRange(tz, end_date) : null

  if (start && end && start.start.getTime() > end.end.getTime()) {
    return { ok: false, code: 'RANGE_REVERSED', message: '开始日期不能晚于结束日期' }
  }

  if (start && end) return { ok: true, where: { [Op.between]: [start.start, end.end] } }
  if (start) return { ok: true, where: { [Op.gte]: start.start } }
  return { ok: true, where: { [Op.lte]: end.end } }
}

/**
 * 解析「成功/失败」筛选。
 *
 * 只接受明确的真/假字面量；给了别的值（比如 `success=maybe`）就报错，
 * 而不是猜成 true —— 审计筛选猜错等于给错结论。
 *
 * @param {unknown} raw
 * @returns {{ ok: true, value: boolean|null } | { ok: false, code: string, message: string }}
 */
export function parseSuccessFilter (raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return { ok: true, value: null }
  const s = String(raw).trim().toLowerCase()
  if (s === 'true' || s === '1') return { ok: true, value: true }
  if (s === 'false' || s === '0') return { ok: true, value: false }
  return { ok: false, code: 'INVALID_SUCCESS', message: 'success 筛选只能是 true/false' }
}
