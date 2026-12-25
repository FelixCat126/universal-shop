import { createSharedStore } from '../utils/sharedState.js'
import { verifyCaptcha } from '../utils/captcha.js'

/**
 * 登录失败追踪 + 验证码强制层（与 express-rate-limit 配合）
 *
 * - 限流挡住"短时间巨量请求"
 * - 本中间件挡住"低速密码爆破"：同一 IP+identity 连续失败 N 次以后必须带正确验证码
 * - 配置 REDIS_URL 后计数跨实例共享；未配置时使用单实例内存实现
 *
 * 设计取舍：登录成功只清精确键 ip::identity，不清松散键 ip::*——
 * 否则攻击者用"自己的账号登录成功"即可清零同 IP 下他人身份的失败计数，
 * 绕过验证码锁定。松散键按 TTL 自然过期；代价是共享出口（NAT）下的
 * 合法用户在 TTL 内可能仍需验证码，属可接受范围。
 */

const FAIL_WINDOW_MS = 10 * 60 * 1000
const FAIL_THRESHOLD = Number.parseInt(process.env.LOGIN_CAPTCHA_THRESHOLD || '5', 10)
/** 跨 IP 纯账号维度阈值：比单 IP 阈值略高，防 NAT 误伤，同时拦住代理池密码喷洒 */
const ACCOUNT_FAIL_THRESHOLD = Number.parseInt(process.env.LOGIN_ACCOUNT_CAPTCHA_THRESHOLD || '10', 10)

const failCache = createSharedStore('login-fail')

/**
 * 归一客户端 IP 维度：IPv6 聚到 /56（与 express-rate-limit 默认 ipv6Subnet=56 对齐），
 * 否则攻击者在同一个 /64 内轮换 2^64 个 /128 地址，loginGuard 的计数永远是 1。
 */
function normalizeIpForKey (rawIp) {
  const ip = String(rawIp || 'unknown').trim()
  if (!ip.includes(':')) return ip
  // 去 IPv6  zone id（如 %eth0）与方括号
  const clean = ip.replace(/^\[/, '').replace(/\]$/, '').split('%')[0]
  if (clean.toLowerCase().startsWith('::ffff:') && clean.includes('.')) {
    return clean.slice(7)
  }
  let parts = []
  if (clean.includes('::')) {
    const [head, tail] = clean.split('::')
    const h = head ? head.split(':').filter(Boolean) : []
    const t = tail ? tail.split(':').filter(Boolean) : []
    const missing = Math.max(0, 8 - h.length - t.length)
    parts = [...h, ...Array(missing).fill('0'), ...t]
  } else {
    parts = clean.split(':').filter(Boolean)
  }
  if (parts.length < 4) return ip
  const hex = (s) => (parseInt(s || '0', 16) || 0).toString(16).padStart(4, '0')
  const fourth = parseInt(parts[3], 16) || 0
  const fourth56 = (fourth & 0xff00).toString(16).padStart(4, '0')
  return `${hex(parts[0])}:${hex(parts[1])}:${hex(parts[2])}:${fourth56}::/56`
}

const normIp = (req) => normalizeIpForKey(req.ip || req.connection?.remoteAddress || 'unknown')
const buildKey = (req, identity) => `${normIp(req)}::${(identity || '').toString().toLowerCase()}`
const buildLooseKey = (req) => `${normIp(req)}::*`
const buildAccountKey = (identity) => `acct::${(identity || '').toString().trim().toLowerCase()}`

export async function getFailCount (req, identity) {
  const k = buildKey(req, identity)
  const ipK = buildLooseKey(req)
  const idK = identity ? buildAccountKey(identity) : null
  const [exact, loose, accountCount] = await Promise.all([
    failCache.get(k).catch(() => 0),
    failCache.get(ipK).catch(() => 0),
    idK ? failCache.get(idK).catch(() => 0) : Promise.resolve(0)
  ])
  const acctVal = Number(accountCount) || 0
  return Math.max(
    Number(exact) || 0,
    Number(loose) || 0,
    acctVal >= ACCOUNT_FAIL_THRESHOLD ? acctVal : 0
  )
}

export async function recordLoginFailure (req, identity) {
  const k = buildKey(req, identity)
  const ipK = buildLooseKey(req)
  const tasks = [
    failCache.increment(k, FAIL_WINDOW_MS),
    failCache.increment(ipK, FAIL_WINDOW_MS)
  ]
  if (identity && String(identity).trim()) {
    tasks.push(failCache.increment(buildAccountKey(identity), FAIL_WINDOW_MS))
  }
  await Promise.all(tasks)
}

// 只删当前 IP 的精确键与该账号维度计数；松散键 ip::* 保留并按 TTL 自然过期
export async function clearLoginFailures (req, identity) {
  const k = buildKey(req, identity)
  await failCache.delete(k)
  if (identity && String(identity).trim()) {
    await failCache.delete(buildAccountKey(identity)).catch(() => {})
  }
}

/**
 * 取登录请求里的 identity（用于建 key），优先 phone，其次 email/login。
 */
const extractIdentity = (req) => {
  const b = req.body || {}
  return (
    b.phone || b.login || b.email || b.username || ''
  ).toString()
}

/**
 * 失败次数 ≥ 阈值时，要求请求带 captcha_token + captcha_answer，
 * 校验失败/缺失返回 428（Precondition Required）+ 提示需要刷新验证码。
 */
export function requireCaptchaAfterFailures () {
  return async (req, res, next) => {
    try {
      const identity = extractIdentity(req)
      const failCount = await getFailCount(req, identity)
      if (failCount < FAIL_THRESHOLD) {
        return next()
      }
      const token = req.body?.captcha_token
      const answer = req.body?.captcha_answer
      if (!token || answer === undefined) {
        return res.status(428).json({
          success: false,
          code: 'CAPTCHA_REQUIRED',
          message: '为安全起见，请先完成滑块验证码'
        })
      }
      const valid = await verifyCaptcha(token, answer)
      if (!valid) {
        return res.status(428).json({
          success: false,
          code: 'CAPTCHA_INVALID',
          message: '验证码错误或已过期，请刷新重试'
        })
      }
      next()
    } catch (err) {
      next(err)
    }
  }
}

export const FAIL_THRESHOLD_VALUE = FAIL_THRESHOLD

/**
 * 测试用：清空内存计数器（生产无副作用）
 */
export function _resetLoginGuardForTests () {
  return failCache.clear()
}
