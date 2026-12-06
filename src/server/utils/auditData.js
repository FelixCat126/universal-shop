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
 *
 * ## 第 85 轮：修「第 84 轮自身引入的副作用」
 *
 *   - **脱敏改成「先白名单、后黑名单」**：黑名单原本对 `code`/`url` 做
 *     **子串**匹配 → `country_code`/`postal_code`/`currency_code`/
 *     `referral_code`/`avatar_url`/券码 全被判成凭证，整片抹掉
 *     （详见 SAFE_KEYS 的注释）。
 *   - **截断不再吞掉"需要留证"的失败明细**：原来"含数组就只记条数" →
 *     「第 7 行登录名已被占用」这类**失败原因彻底消失**，
 *     批量操作也看不出"哪几条没改成功"（详见 summarizeForAudit）。
 */

/**
 * 白名单：显式保留的**业务字段**（键名归一后**精确**匹配）。
 *
 * 为什么必须有白名单：黑名单是按词根子串匹配的，而 `code`/`url` 这两个词根
 * 在业务字段里太常见 ——
 *   country_code / contact_country_code / phone_country_code（手机号区号）
 *   postal_code（邮编）/ currency_code（币种）
 *   referral_code / referred_by_code（推荐码）
 *   avatar_url（头像）/ UserCoupon.code（券码）
 * 早先的子串黑名单把它们**整片**抹掉，后果是实打实的：
 *   - 订单审计看不到币种与邮编；
 *   - 用户审计看不到区号、推荐码、头像；
 *   - 券作废审计看不到券码 —— 而券快照的注释恰恰写着
 *     「拍下作废前的状态，才能看出这张券本来能用还是已用」。
 *
 * 所以规则改成：**先查白名单（命中就一定保留），再查黑名单**。
 *
 * `code` 也在白名单里：本仓库里裸 `code` 只有两种含义 ——
 * 券码（UserCoupon.code）与接口错误码（如 RATE_LIMITED），都不是凭证；
 * 真·一次性验证码另有各自动的名字（verificationCode / resetCode / smsCode /
 * captchaAnswer），那些在黑名单里精确挡住。
 */
const SAFE_KEYS = new Set([
  'countrycode',
  'postalcode',
  'currencycode',
  'referralcode',
  'referredbycode',
  'avatarurl',
  'code'
])

/**
 * 黑名单：真凭证（键名归一后**精确**匹配）。
 *
 * 为什么不按子串匹配了：`country_code` 里含 `code`、`avatar_url` 里含 `url`，
 * 子串匹配会把合法业务字段一起吃掉（见上面 SAFE_KEYS 的说明）。
 */
const CREDENTIAL_KEYS = new Set([
  'password',
  'passwd',
  'token',
  'secret',
  'credential',
  'apikey',
  'privatekey',
  'otp',
  'initialpassword',
  'temporarypassword',
  'resetcode',
  'verificationcode',
  'smscode',
  'verifycode',
  'captchaanswer',
  'captchatoken'
])

/**
 * 黑名单后缀：`xxxPassword` / `xxxToken` / `resetCode`…
 *
 * `url` 也在后缀里：一次性改密链接的 url 里带令牌（24h 有效、拿到就能用）。
 * 白名单优先，所以 `avatar_url` 这类业务地址仍然留下。
 */
const CREDENTIAL_SUFFIXES = new Set([
  'password',
  'passwd',
  'token',
  'secret',
  'credential',
  'apikey',
  'privatekey',
  'otp',
  'resetcode',
  'verificationcode',
  'url'
])

/** 黑名单前缀：passwordHash / resetToken / accessToken / bearerToken … */
const CREDENTIAL_PREFIXES = new Set([
  'password',
  'apikey',
  'privatekey',
  'resettoken',
  'verificationtoken',
  'accesstoken',
  'refreshtoken',
  'authtoken',
  'apitoken',
  'bearertoken',
  'idtoken'
])

/** 归一化键名：去掉分隔符与大小写差异（initialPassword / initial_password → initialpassword） */
function normalizeKey (key) {
  return String(key).toLowerCase().replace(/[^a-z0-9]/g, '')
}

/**
 * 这个键是不是凭证类。
 *
 * 顺序很重要：**白名单优先**（country_code / 券码 之类必须留下），
 * 再按黑名单的精确 / 后缀 / 前缀规则判定。
 */
export function isSensitiveKey (key) {
  const normalized = normalizeKey(key)
  if (!normalized) return false
  if (SAFE_KEYS.has(normalized)) return false
  if (CREDENTIAL_KEYS.has(normalized)) return true
  for (const suffix of CREDENTIAL_SUFFIXES) {
    if (normalized.endsWith(suffix)) return true
  }
  for (const prefix of CREDENTIAL_PREFIXES) {
    if (normalized.startsWith(prefix)) return true
  }
  return false
}

/** 递归深度上限：防"对象套对象套对象"把序列化拖垮 */
const MAX_DEPTH = 8

/** 深度超限时的占位符：不能返回 null —— 那看起来像"本来就没有值" */
const DEPTH_TRUNCATED = '[truncated]'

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
  if (depth > MAX_DEPTH) return DEPTH_TRUNCATED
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
 * 响应体里"哪些条目没成功"的字段名。
 *
 * 为什么单独认这几个键：它们是**需要留证**的部分 ——
 * 批量导入的「第 7 行登录名已被占用」、批量改订单状态的「哪几条没改成功」，
 * 都只能靠它们追溯。早先的截断只记条数 → 这些信息**整段消失**，
 * 事后既说不清"哪几条没成"，也说不清"为什么"。
 */
const FAILURE_DETAIL_KEYS = ['failed', 'skipped', 'errors', 'invalid']

/** 失败明细最多留几条（多出来的只记条数，不塞明细） */
export const AUDIT_MAX_FAILURE_ITEMS = 50

/** 失败明细里要保留的字段：定位信息 + 原因（其余字段不进审计表） */
const FAILURE_ITEM_FIELDS = ['id', 'rowNumber', 'reason', 'code']

/** 单条失败原因最多留多少字（原因文本可能是整个 SQL 报错） */
const MAX_REASON_LENGTH = 300

/** 量一下序列化后的字节数 */
function measureBytes (value) {
  try {
    return Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8')
  } catch {
    return 0
  }
}

/**
 * 从一条失败明细里挑出"定位信息 + 原因"。
 *
 * 只留 id / 行号 / 原因 / code —— 定位一条失败需要的就是这些；
 * 昵称、手机号等 PII 不重复进审计表（原因文本里该有的信息已经有了）。
 */
export function pickFailureItem (item) {
  if (item === null || item === undefined) return null
  if (typeof item !== 'object') {
    return { reason: String(item).slice(0, MAX_REASON_LENGTH) }
  }
  const out = {}
  for (const key of FAILURE_ITEM_FIELDS) {
    if (!(key in item)) continue
    const value = item[key]
    if (value === null || value === undefined) continue
    if (typeof value === 'object') continue
    out[key] = typeof value === 'string' ? value.slice(0, MAX_REASON_LENGTH) : value
  }
  /**
   * 预览模式的失败行把原因放在 `errors`（字符串数组）里 ——
   * 不接住它，"第 7 行登录名已被占用"这条线索就只剩一个行号。
   */
  if (out.reason === undefined && Array.isArray(item.errors)) {
    const text = item.errors.filter(e => typeof e === 'string').join('；')
    if (text) out.reason = text.slice(0, MAX_REASON_LENGTH)
  }
  return Object.keys(out).length ? out : null
}

/**
 * 失败明细摘要：最多 50 条。
 *
 * @param {unknown} list 原始失败数组
 * @returns {object[]|undefined} 去凭证后的失败明细（空数组返回 undefined）
 */
export function summarizeFailureList (list) {
  if (!Array.isArray(list) || list.length === 0) return undefined
  const items = []
  for (const raw of list.slice(0, AUDIT_MAX_FAILURE_ITEMS)) {
    const picked = pickFailureItem(raw)
    if (picked) items.push(picked)
  }
  return items
}

/**
 * 失败明细被截掉了几条（0 = 没截）。
 */
export function failureTruncatedCount (list) {
  if (!Array.isArray(list)) return 0
  return Math.max(0, list.length - AUDIT_MAX_FAILURE_ITEMS)
}

/**
 * 把失败明细限量：条数上限 + 体积上限。
 *
 * 条数上限：一次导入可能失败上千行，全塞进审计表会把表撑大。
 * 体积上限：单条原因可能很长，50 条也可能超 8KB —— 超出就从最长的那组里砍。
 *
 * @param {object} detail
 * @returns {object} 复制后的对象（失败数组已限量，并补了 xxxTruncated 计数）
 */
function limitFailureDetails (detail) {
  const out = { ...detail }
  const keys = []
  for (const key of FAILURE_DETAIL_KEYS) {
    const list = detail[key]
    if (!Array.isArray(list) || list.length === 0) continue
    out[key] = summarizeFailureList(list)
    const truncated = failureTruncatedCount(list)
    if (truncated > 0) out[`${key}Truncated`] = truncated
    keys.push(key)
  }
  if (keys.length === 0) return out

  // 体积预算：失败明细也不能把审计表撑爆
  let bytes = measureBytes(out)
  while (bytes > AUDIT_MAX_BYTES) {
    let target = null
    for (const key of keys) {
      if (!Array.isArray(out[key]) || out[key].length === 0) continue
      if (!target || out[key].length > out[target].length) target = key
    }
    if (!target) break
    out[target] = out[target].slice(0, -1)
    out[`${target}Truncated`] = (out[`${target}Truncated`] || 0) + 1
    bytes = measureBytes(out)
  }
  return out
}

/**
 * 把响应体变成"适合落库"的形态：
 *   - 数组 → 只记条数
 *   - 对象里有明细数组字段 → 只记各数组的条数（明细不进库），
 *     但**失败/跳过的明细要留下**（去凭证后的 id/行号/原因）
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

  /**
   * Sequelize 实例：先取它的可序列化形态。
   *
   * 为什么必须先转：实例的**自有属性**是 dataValues / _changed / _options 这些内部字段，
   * 属性本身是原型上的 getter —— 直接展开（{ ...instance }）会得到
   * `{ dataValues: {...} }`，业务字段（name / price…）全都不见了。
   * （分类改名的审计就曾因此只记下 dataValues，new_data 里看不到新名字。）
   */
  const source = (typeof detail.toJSON === 'function' && !(detail instanceof Date))
    ? detail.toJSON()
    : detail

  // 先限量失败明细（体积上限要在这之前算，否则会被误判成"超大响应"）
  const limited = limitFailureDetails(source)
  const entries = Object.entries(limited)
  const arrayEntries = entries.filter(([, val]) => Array.isArray(val))
  const failureEntries = arrayEntries.filter(([key]) => FAILURE_DETAIL_KEYS.includes(key))
  const detailEntries = arrayEntries.filter(([key]) => !FAILURE_DETAIL_KEYS.includes(key))

  const bytes = measureBytes(limited)

  // 没有明细数组、体量不大 → 原样保留（失败明细只限条数）
  if (detailEntries.length === 0 && bytes <= AUDIT_MAX_BYTES) {
    return limited
  }

  const counts = {}
  let total = 0
  for (const [key, val] of arrayEntries) {
    counts[key] = val.length
    total += val.length
  }

  const summary = {
    truncated: true,
    count: arrayEntries.length ? total : null,
    counts: Object.keys(counts).length ? counts : undefined,
    bytes
  }

  /**
   * 失败/跳过的明细：留下"哪几条没成功 + 为什么"。
   *
   * 为什么不能整段丢掉：批量导入失败时，"第 7 行登录名已被占用"是唯一的线索；
   * 批量改订单状态时，"哪几条没改成功、为什么"是唯一的线索。
   * 只剔凭证字段，不剔原因文本。
   */
  for (const [key, val] of failureEntries) {
    const items = summarizeFailureList(val)
    if (items && items.length) summary[key] = items
    // ⚠️ 必须用 limitFailureDetails **已经算好**的计数（第 86 轮修）：
    //   这里再对**已截断**的 val 调 failureTruncatedCount 恒为 0（50-50），
    //   于是「被截断了多少条」在摘要路径上丢了 —— 读审计的人看到 50 条就以为只有 50 条。
    const truncated = Number(limited[`${key}Truncated`]) || 0
    if (truncated > 0) summary[`${key}Truncated`] = truncated
  }
  return summary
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
