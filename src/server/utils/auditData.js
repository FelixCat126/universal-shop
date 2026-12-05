/**
 * 审计日志（operation_logs）的写入口径
 * ====================================
 *
 * ## 为什么要有这个模块
 *
 * 操作日志记的是「谁在什么时候把什么改成了什么」—— 读者是审计与事后追责，
 * 不是攻击者。但原来的实现把**响应体原样**塞进 new_data，于是出了两件事：
 *
 *   1. **明文凭据进库**
 *      批量导入用户/合作方的响应里带 `created[].initialPassword`，
 *      管理端重置密码的响应里带 `temporaryPassword`，
 *      一次性改密链接的响应里带 `url`（内含 24 小时有效的一次性令牌）。
 *      这些都是**拿到就能用的凭证**，而 operation_logs 的保留期是 730 天。
 *
 *   2. **批量明细进库**
 *      列表响应（users / orders / partners / jobs…）整体落库 →
 *      表膨胀 + 手机号、地址等 PII 的第二份副本。
 *
 * 所以这里收口两条规则：
 *   - **脱敏**：凭证类键一律不进 new_data（递归，数组逐项）
 *   - **截断**：体量大或含数组的响应只记摘要，不记明细
 */

/**
 * 敏感键名（归一化后做**子串**匹配，大小写不敏感）。
 *
 * 为什么用子串而不是全等：字段名在不同接口里形态很多 ——
 * `password` / `password_hash` / `initialPassword` / `initial_password`
 * 都是同一个意思；`token` / `reset_token` / `accessToken` 同理。
 * 全等匹配会漏掉变体，漏掉就等于没防护。
 *
 * 'url' 在列表里：一次性改密链接的 `url` 里就带着令牌，
 * 但凡是键名叫 url 的都按"可能带令牌"处理（宁可多脱敏，不可漏脱敏）。
 *
 * 'code' 同理（一次性验证码 / 邀请码都叫 code）。
 */
const SENSITIVE_KEY_PARTS = [
  'password',
  'passwd',
  'token',
  'secret',
  'credential',
  'apikey',
  'privatekey',
  'otp',
  'url',
  'code'
]

/** 归一化键名：去掉分隔符与大小写差异（initialPassword / initial_password → initialpassword） */
function normalizeKey (key) {
  return String(key).toLowerCase().replace(/[^a-z0-9]/g, '')
}

/** 这个键是不是凭证类 */
export function isSensitiveKey (key) {
  const normalized = normalizeKey(key)
  if (!normalized) return false
  return SENSITIVE_KEY_PARTS.some(part => normalized.includes(part))
}

/** 递归深度上限：防"对象套对象套对象"把序列化拖垮 */
const MAX_DEPTH = 8

/**
 * 递归剥掉凭证类字段。
 *
 * 数组逐项处理；Date 转 ISO 字符串；Sequelize 实例走 toJSON()；
 * 二进制（Buffer）只留一个占位标记。
 *
 * @param {unknown} value
 * @param {number} [depth]
 * @returns {unknown} 脱敏后的副本（不修改入参）
 */
export function stripCredentials (value, depth = 0) {
  if (depth > MAX_DEPTH) return null
  if (value === null || value === undefined) return value
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value
  }
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) {
    return value.map(item => stripCredentials(item, depth + 1))
  }
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(value)) return '[binary]'
  if (typeof value === 'object') {
    // Sequelize 实例：直接取它的可序列化形态，避免把内部字段（dataValues 等）也记进去
    const plain = typeof value.toJSON === 'function' ? value.toJSON() : value
    if (plain !== value) return stripCredentials(plain, depth + 1)
    const out = {}
    for (const [key, val] of Object.entries(value)) {
      if (isSensitiveKey(key)) continue
      out[key] = stripCredentials(val, depth + 1)
    }
    return out
  }
  return value
}

/**
 * 超过这个字节数的响应体不再逐条落库（只记摘要）。
 *
 * 8KB 的理由：单条记录（改个分类、改个价格）通常只有几百字节；
 * 超过 8KB 基本可以确定是列表/明细了 —— 那类数据本来也不该进审计表。
 */
export const AUDIT_MAX_BYTES = 8 * 1024

/**
 * 把响应体变成"适合落库"的形态：
 *   - 数组 → 只记条数
 *   - 对象里有数组字段 → 只记各数组的条数（明细不进库）
 *   - 序列化后超过阈值 → 只记摘要
 *   - 其余 → 原样返回（后面统一脱敏）
 *
 * @param {unknown} detail 响应体的 data 字段
 * @returns {unknown}
 */
export function summarizeForAudit (detail) {
  if (detail === null || detail === undefined) return null
  if (Array.isArray(detail)) {
    return { truncated: true, count: detail.length }
  }
  if (typeof detail !== 'object') return detail

  const arrayFields = Object.entries(detail).filter(([, val]) => Array.isArray(val))

  let bytes = 0
  try {
    bytes = Buffer.byteLength(JSON.stringify(detail) ?? '', 'utf8')
  } catch {
    bytes = 0
  }

  if (arrayFields.length === 0 && bytes <= AUDIT_MAX_BYTES) {
    return detail
  }

  const counts = {}
  let total = 0
  for (const [key, val] of arrayFields) {
    counts[key] = val.length
    total += val.length
  }
  return {
    truncated: true,
    count: arrayFields.length ? total : null,
    counts: Object.keys(counts).length ? counts : undefined,
    bytes
  }
}

/**
 * 落库前的最后一道闸：先截断、再脱敏。
 *
 * 顺序很重要：先截断可以避免为了脱敏而把上万条明细整个遍历一遍。
 *
 * @param {unknown} detail
 * @returns {unknown} 可以直接写进 operation_logs.new_data 的值
 */
export function prepareAuditData (detail) {
  return stripCredentials(summarizeForAudit(detail))
}
