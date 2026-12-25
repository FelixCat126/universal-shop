import crypto from 'crypto'
import { createSharedStore } from '../utils/sharedState.js'
import { sendSms, SMS_EVENTS } from './smsService.js'

const store = createSharedStore('password-reset-otp')
const otpAttempts = createSharedStore('password-reset-otp-fail')
const OTP_TTL_MS = 10 * 60 * 1000
const MAX_OTP_ATTEMPTS = 5

export function _resetPasswordResetStoresForTests () {
  return Promise.all([store.clear(), otpAttempts.clear()]).catch(() => {})
}

function hashOtp (otp) {
  return crypto.createHash('sha256').update(String(otp)).digest('hex')
}

/**
 * 下发 OTP 短信。
 *
 * 第 55 轮：改用**通用短信层**（`smsService.sendSms`）——
 * 之前这段逻辑是"密码重置专用"的（自己拼 URL、自己判断未配置），
 * 与业务事件短信各写一套通道协议，改协议要改两处。
 *
 * 行为保持不变：
 *   - 通道未配置 → 生产抛 503（OTP 是流程的一部分，不能没有）
 *   - 开发/测试环境不真发 → 返回 false，由调用方把 OTP 透出给前端
 *   - 通道报错 → 502
 *
 * `require: true` 表示"发送失败要抛错"（业务事件短信是 false —— 失败只记日志）。
 *
 * 语言不再硬编码英文：按区号推断（+66 泰语 / +86 中文 / 其它英文）——
 * 泰国用户收到英文验证码验证码是很别扭的。
 */
async function deliverOtp ({ countryCode, phone, otp }) {
  let result
  try {
    result = await sendSms({
      phone: `${countryCode}${phone}`,
      countryCode,
      template: SMS_EVENTS.PASSWORD_RESET,
      /**
       * dedupeKey = 本次 OTP：
       *
       * 每次重置都会**生成新 OTP 并覆盖旧的那个**（旧码立刻作废）。
       * 如果这里被冷却挡掉（不发短信），用户手上那条旧短信里的验证码
       * 已经作废、新码又没收到 —— **用户被锁死**，只能等冷却过去再试。
       * 所以每次重置必须是独立的冷却桶。
       */
      dedupeKey: otp,
      vars: { otp, minutes: 10 },
      require: true
    })
  } catch (error) {
    // 通用发送器不知道"这是重置密码"场景 → 由调用方把文案改成用户看得懂的
    if (error?.status === 503) {
      const err = new Error('短信服务未配置，暂时无法重置密码')
      err.status = 503
      throw err
    }
    throw error
  }
  // 开发/测试环境：通道未配置 → sendSms 在 require 模式下会抛 503，
  // 这里转成 false 让调用方把 OTP 透出（与第 55 轮之前的行为一致）
  return result.sent
}

export async function createPasswordResetOtp (user, countryCode, phone) {
  const otp = String(crypto.randomInt(100000, 1000000))
  const key = `${countryCode}:${phone}`

  // 先发送再入库：发送失败时抛错，不留下一个用户从未收到的有效 OTP。
  // （若先入库后发送，发送失败的 OTP 会在库里有效 10 分钟，形成可用但未送达的凭证）
  const sent = await deliverOtp({ countryCode, phone, otp })

  await store.set(key, {
    otpHash: hashOtp(otp),
    userId: user.id,
    expiresAt: Date.now() + OTP_TTL_MS
  }, OTP_TTL_MS)
  await otpAttempts.delete(key).catch(() => {})

  return { devOtp: sent ? null : otp }
}

export async function consumePasswordResetOtp (countryCode, phone, otp) {
  const key = `${countryCode}:${phone}`
  const row = await store.get(key).catch(() => null)
  if (!row || !row.otpHash) return null
  if (row.otpHash !== hashOtp(otp)) {
    // 猜错计次：连续 5 次错误直接作废该 OTP（防分布式 IP 爆破 6 位验证码）
    try {
      const attempts = await otpAttempts.increment(key, OTP_TTL_MS)
      if (attempts >= MAX_OTP_ATTEMPTS) {
        await store.delete(key)
        await otpAttempts.delete(key)
      }
    } catch { /* 计次存储故障不影响本次拒绝 */ }
    return null
  }
  // 原子「hash 匹配才删除并返回」：并发 10 次消费同一正确码只有 1 次能拿到 row
  const consumed = await store.consumeIfFieldEquals(key, 'otpHash', row.otpHash).catch(() => null)
  if (consumed) await otpAttempts.delete(key).catch(() => {})
  return consumed
}

export function getPasswordResetStatus () {
  return { smsConfigured: Boolean(process.env.SMS_WEBHOOK_URL) }
}

/**
 * 一次性改密链接（第 77 轮）
 * =============================
 *
 * ## 为什么要有（而不用"临时密码"）
 *
 * 客户忘记密码的自助重置依赖**短信通道**，线上没配 → `forgot-password` 直接 503。
 * 运营侧唯一的兜底是"重置出一个临时密码、线下告知"——
 * 但**传达一个密码**本身有风险：截图、被转发（泰国商家日常用 LINE/WhatsApp），
 * 一旦泄露就是**账号直接被接管**。
 *
 * 改密链接把这件事变安全：
 *   · 链接里**不含密码**，只有一个随机令牌
 *   · 用户点开**自己设**新密码（运营不用记、也不会传达错）
 *   · 24 小时过期
 *   · **一次性**：令牌取到即删（下面的 consume）
 *
 * ## 为什么不用 JWT（无状态）
 *
 * JWT 做不到"一次性"（除非再存 jti 黑名单）→ 而"一次性"恰恰是这里最要紧的性质。
 * 用现有的共享 store（Redis / 内存）存哈希后的令牌：
 * 取到即删 = 天然一次性 ✓
 *
 * ## 令牌怎么生成
 *
 * 32 字节随机 → base64url。明文只在生成时返回一次（给运营复制链接），
 * **库里只存哈希**（与 OTP 一致）。
 */
const RESET_LINK_TTL_MS = 24 * 60 * 60 * 1000

function hashLinkToken (token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex')
}

/**
 * 令牌格式：`<userId>.<secret>`
 *
 * 为什么要带 userId：公开端点（客户点链接改密）**不能让用户传 userId**
 * —— 那等于任何人都能猜别人的账号。而 userId 本身不是秘密（它是自增 id），
 * 真正的秘密是 `secret`（32 字节随机）→ 猜到 userId 也没用，猜到 secret 才行。
 */
export function parseResetLinkToken (token) {
  const raw = String(token || '')
  const dot = raw.indexOf('.')
  if (dot <= 0) return null
  const userId = parseInt(raw.slice(0, dot), 10)
  const secret = raw.slice(dot + 1)
  if (!Number.isInteger(userId) || userId <= 0 || !secret) return null
  return { userId, secret }
}

/**
 * 生成一次性改密令牌（明文）。
 * @returns {string} 明文令牌（只在这里出现一次）
 */
function currentLinkKey (userId) {
  return `link-current:${userId}`
}

export async function createPasswordResetLink (user) {
  const secret = crypto.randomBytes(32).toString('base64url')
  // 每个用户只保留一个当前有效链接槽位：生成新链接自动作废旧链接，
  // 避免 IM 转发/截图泄露过的旧链接在 24h 内继续有效。
  await store.set(
    currentLinkKey(user.id),
    { userId: user.id, tokenHash: hashLinkToken(secret) },
    RESET_LINK_TTL_MS
  )
  return `${user.id}.${secret}`
}

/**
 * 校验令牌是否可用（**不消费**）—— 页面打开时先问一次。
 * @returns {Promise<{userId:number}|null>}
 */
export async function peekPasswordResetLink (token) {
  const parsed = parseResetLinkToken(token)
  if (!parsed) return null
  const row = await store.get(currentLinkKey(parsed.userId)).catch(() => null)
  if (!row || row.tokenHash !== hashLinkToken(parsed.secret)) return null
  return row
}

/**
 * 消费一次性改密令牌：原子比较 tokenHash 后删除，用过/并发重放都立即失效。
 * @returns {Promise<{userId:number}|null>}
 */
export async function consumePasswordResetLink (token) {
  const parsed = parseResetLinkToken(token)
  if (!parsed) return null
  return store.consumeIfFieldEquals(currentLinkKey(parsed.userId), 'tokenHash', hashLinkToken(parsed.secret))
    .catch(() => null)
}

/** 任何密码变更（自助改密、管理员重置、OTP/链接重置）后调用，吊销该用户未使用的改密链接 */
export async function revokePasswordResetLinks (userId) {
  if (!userId) return
  await store.delete(currentLinkKey(userId)).catch(() => {})
}
