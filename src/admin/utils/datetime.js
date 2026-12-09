/**
 * 后台时间展示（第 98 轮）
 * ==========================
 *
 * ## 为什么不用 `toLocaleString()`
 *
 * 日志/审计页原来写的是 `new Date(x).toLocaleString()`：
 *
 *   - **时区跟着审计员浏览器的时区走** —— 同一个事件，北京运营看到 09:00，
 *     曼谷运营看到 08:00，而日期筛选是按**业务时区**切的。两边对不上，
 *     审计员会以为"这条记录不在我筛的日期范围里"。
 *   - **格式随语言变** —— 中文是 `2026/12/8 09:00:00`，英文是 `12/8/2026, 9:00:00 AM`，
 *     排序、比对、抄进报告都不方便。
 *
 * 现在统一按**业务时区**（接口返回的 `timezone`，来自系统配置）输出
 * 固定格式 `YYYY-MM-DD HH:mm:ss` —— 界面上看到的日期，与筛选用的日期是同一个口径。
 */

/** 时区名是否可用（非法时区名会让 Intl 抛错） */
function usableTimeZone (tz) {
  if (!tz || typeof tz !== 'string') return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/**
 * 按业务时区格式化为 'YYYY-MM-DD HH:mm:ss'。
 *
 * @param {string|number|Date|null|undefined} value
 * @param {string} [tz] 业务时区（IANA 名）；不可用时退回浏览器本地时区
 * @returns {string} 无效输入返回 '-'，不抛错（列表里一行坏数据不能整页白屏）
 */
export function formatBusinessDateTime (value, tz) {
  if (value === null || value === undefined || value === '') return '-'
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  const options = {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }
  if (usableTimeZone(tz)) options.timeZone = tz
  const parts = new Intl.DateTimeFormat('en-CA', options).formatToParts(d)
  const pick = (type) => {
    const p = parts.find(x => x.type === type)
    return p ? p.value : '00'
  }
  // Intl 在午夜可能给出 '24'，归一到 '00'
  const hour = pick('hour') === '24' ? '00' : pick('hour')
  return `${pick('year')}-${pick('month')}-${pick('day')} ${hour}:${pick('minute')}:${pick('second')}`
}

export default formatBusinessDateTime
