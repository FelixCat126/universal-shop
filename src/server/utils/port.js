/**
 * 端口归一化
 * ==========
 *
 * 为什么需要：`process.env.PORT` 永远是**字符串**，而没配 PORT 的环境（测试、
 * 本地默认）拿到的是数字 3000。于是同一个接口的 `port` 字段：
 *   - 生产（有 PORT）→ `"3000"`（string）
 *   - 测试（无 PORT）→ `3000`（number）
 *
 * 契约文档没法写（写哪个都有一半环境是错的），监控 / 探针脚本按 number 解析
 * 也会在生产拿到字符串。第 87 轮生产验证实测抓到这处不一致。
 *
 * 规则：
 *   - 没配 / 空串 → 用 fallback（3000）
 *   - 不是整数 / 越界（<0 或 >65535）→ 用 fallback（不抛错：端口配错不该让进程起不来，
 *     但要让 `app.listen` 拿到一个能用的值）
 *   - `0` 保留（Node 里 0 表示"由系统分配空闲端口"）
 *
 * @param {string|number|undefined|null} raw
 * @param {number} [fallback=3000]
 * @returns {number}
 */
export function resolvePort (raw, fallback = 3000) {
  if (raw === undefined || raw === null || raw === '') return fallback
  const n = Number.parseInt(String(raw), 10)
  if (!Number.isInteger(n) || n < 0 || n > 65535) return fallback
  return n
}

export default { resolvePort }
