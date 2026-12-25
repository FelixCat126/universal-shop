/**
 * @typedef {import('../../types/api').Partner} Partner
 * @typedef {import('../../types/api').PartnerOrder} PartnerOrder
 * @typedef {import('../../types/api').PartnerAddress} PartnerAddress
 * @typedef {import('../../types/api').PartnerOrderItem} PartnerOrderItem
 * @typedef {import('../../types/api').PartnerOrderWithItems} PartnerOrderWithItems
 */
import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import config from '../../config/index.js'
import i18n from '../i18n/index.js'
import { demoteServerMessage } from '../../utils/serverMessageLocale.js'

/**
 * 合作方端的文案要走 i18n —— 之前这些提示全是**硬编码中文**
 * （MOQ / 库存 / 数量非法），英文与泰文用户看到的是中文。
 */
const t = (key, params) => i18n.global.t(key, params || {})

const TOKEN_KEY = 'partner_token'
const PROFILE_KEY = 'partner_profile'

/** 当前界面语言（i18n 实例是全局的；读不到就按中文处理） */
function currentLocale () {
  try {
    return i18n.global.locale.value || 'zh-CN'
  } catch {
    return 'zh-CN'
  }
}

/**
 * 服务端消息的语言降级（第 83 轮：合作方端也接上）。
 *
 * 第 81 轮只在门户/管理端接了（它们用 axios），合作方端用 `fetch` 所以没接。
 * 口径与共享工具一致：错误响应与**纯文案型成功响应**都降级
 * （带 data 载荷的成功响应保留），界面是中文时一律不动（服务端那句更具体）。
 *
 * 纯函数（不碰 fetch / store），便于门禁直接测。
 *
 * @param {number} status HTTP 状态码
 * @param {object|null} json 已解析的响应体
 * @param {string} locale 当前界面语言
 */
export function applyServerMessageLocale (status, json, locale) {
  if (!json || typeof json !== 'object') return json
  // 错误响应与**纯文案型成功响应**都降级（第 86 轮）：
  // 带 data 载荷的成功响应由 demoteServerMessage 自己放行。
  demoteServerMessage(json, locale)
  return json
}

/**
 * 登出时给用户看的原因（按界面语言）。
 *
 * 服务端对合作方 401/403 有**好几种**含义，不能只看状态码：
 *   401 缺少认证令牌 / 登录状态已失效
 *   403 无效的认证令牌 / 非合作方令牌 / **合作方账号不可用** / 强制改密
 * 所以按服务端那几句**固定文案**映射到本地化 key；认不出的走
 * "登录状态已失效"这种**不会误导**的兜底（宁可少说，别把"令牌无效"说成"账号被停用"）。
 *
 * 中文界面照旧用服务端原文（第 48 轮特意保留的"把原因带过去"）。
 *
 * @param {number} status
 * @param {string} serverMessage 服务端原文
 * @param {string} locale
 * @param {(key: string) => string} translate
 */
const NOTICE_KEYS = {
  // 键必须加引号：里面那几句含全角逗号，不是合法标识符
  '合作方账号不可用': 'login.accountDisabled',
  '无效的认证令牌': 'login.sessionExpired',
  '非合作方令牌': 'login.sessionExpired',
  '登录状态已失效，请重新登录': 'login.sessionExpired',
  '缺少认证令牌': 'login.sessionExpired'
}

export function logoutNotice (status, serverMessage, locale, translate) {
  if (locale === 'zh-CN') return serverMessage || ''
  const key = NOTICE_KEYS[String(serverMessage || '').trim()]
  return translate(key || 'login.sessionExpired')
}

/**
 * 把响应体里的服务端中文消息降级后，重新造一个等价的 Response。
 *
 * 调用点都是 `res.json()` → 换个同状态的 Response 即可，调用点一个字不用改。
 * 只处理 JSON；只读一次 body（用 clone），失败就原样返回。
 */
async function demotedResponse (res) {
  try {
    const locale = currentLocale()
    if (locale === 'zh-CN') return res
    const contentType = res.headers.get('content-type') || ''
    if (!contentType.includes('application/json')) return res
    const json = await res.clone().json()
    demoteServerMessage(json, locale)
    return new Response(JSON.stringify(json), {
      status: res.status,
      statusText: res.statusText,
      // 不沿用原 headers：content-length 已经不准了
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    })
  } catch {
    return res
  }
}

function clearRetailAuth () {
  localStorage.removeItem('token')
  localStorage.removeItem('user')
}

export const usePartnerStore = defineStore('partner', () => {
  const token = ref(localStorage.getItem(TOKEN_KEY) || '')
  const profile = ref(null)
  const profileFresh = ref(false)
  const profileLoading = ref(false)
  const profileRefreshFailed = ref(false)
  let profileRefreshSeq = 0
  const cart = ref([])

  /** 是否代理账号（影响 MOQ 与每单 SKU 上限） */
  function isAgentPartner () {
    return profile.value?.account_kind === 'agent'
  }

  try {
    const raw = localStorage.getItem(PROFILE_KEY)
    if (raw) profile.value = JSON.parse(raw)
  } catch {
    localStorage.removeItem(PROFILE_KEY)
  }

  const isLoggedIn = computed(() => !!token.value)

  function persistProfile (p) {
    profile.value = p
    if (p) {
      localStorage.setItem(PROFILE_KEY, JSON.stringify(p))
    } else {
      localStorage.removeItem(PROFILE_KEY)
    }
  }

  function setToken (t) {
    token.value = t
    if (t) localStorage.setItem(TOKEN_KEY, t)
    else localStorage.removeItem(TOKEN_KEY)
  }

  async function api (path, options = {}) {
    // 响应回来前可能已换账号；旧凭证的 401/403 不得登出新会话（第 148 轮）。
    const requestToken = token.value
    const headers = {
      'Content-Type': 'application/json',
      ...options.headers
    }
    if (requestToken) {
      headers.Authorization = `Bearer ${requestToken}`
    }
    const normalized = path.startsWith('/') ? path : `/${path}`
    const url = config.buildApiUrl(`/api/partner${normalized}`)
    const res = await fetch(url, { ...options, headers })
    if ((res.status === 401 || res.status === 403) && requestToken &&
        requestToken === token.value && localStorage.getItem(TOKEN_KEY) === requestToken) {
      /**
       * 401 = token 过期/无效；**403 = 账号被运营禁用**（partnerAuthMiddleware 返回
       * "合作方账号不可用"）。
       *
       * 之前只处理 401 → 账号被禁用后，前端只在某一次请求弹个 toast，
       * **人还停在旧页面上**，看着像"系统没反应"（其他接口全 403）。
       * 两种情况都该直接登出 + 回登录页。
       */
      /**
       * 第 48 轮：**把服务端说的原因带过去**，别让用户看着一个"莫名登出"。
       *
       * 服务端在 403 时会说明原因（"合作方账号不可用，请联系管理员"），
       * 之前直接丢掉 → 用户只看到登录页，不知道是账号被停用了还是自己操作错了。
       * 现在把原因存到 sessionStorage，登录页读出来显示 ✓
       */
      let serverMessage = ''
      try {
        const body = await res.clone().json()
        if (body?.message) serverMessage = body.message
      } catch { /* 响应体不是 JSON 就跳过，不影响登出流程 */ }
      sessionStorage.setItem(
        'partner_login_notice',
        logoutNotice(res.status, serverMessage, currentLocale(), t)
      )
      if (serverMessage) sessionStorage.setItem('partner_login_notice_raw', serverMessage)
      logout()
      if (typeof window !== 'undefined' && !window.location.pathname.includes('/login')) {
        window.location.href = `${import.meta.env.BASE_URL || '/'}login`
      }
    }
    return demotedResponse(res)
  }

  async function refreshProfile () {
    if (!token.value) {
      profileFresh.value = false
      return null
    }
    const seq = ++profileRefreshSeq
    const requestToken = token.value
    const isCurrent = () => seq === profileRefreshSeq && token.value === requestToken
    profileLoading.value = true
    profileRefreshFailed.value = false
    try {
      const res = await api('/me')
      const json = await res.json()
      if (!isCurrent()) return null
      if (json.success && json.data) {
        persistProfile(json.data)
        profileFresh.value = true
        return json.data
      }
      profileFresh.value = false
      profileRefreshFailed.value = true
      return null
    } catch {
      if (!isCurrent()) return null
      profileFresh.value = false
      profileRefreshFailed.value = true
      return null
    } finally {
      if (isCurrent()) profileLoading.value = false
    }
  }

  async function login (loginName, password, captcha) {
    clearRetailAuth()
    try {
      const body = { login: loginName, password }
      if (captcha && captcha.token) {
        body.captcha_token = captcha.token
        body.captcha_answer = Math.round(Number(captcha.answer) || 0)
      }
      const res = await fetch(config.buildApiUrl('/api/partner/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
      const raw = await res.json().catch(() => null)
      const json = applyServerMessageLocale(res.status, raw, currentLocale())
      // 失败次数过多触发滑块验证：把 code 透传给视图层
      if (res.status === 428) {
        return { success: false, code: json?.code || 'CAPTCHA_REQUIRED', message: json?.message || '' }
      }
      if (!json || !json.success) {
        // 不再兜一句硬编码中文：视图层是 r.message || t('login.loginFail')
        return { success: false, code: json?.code, message: json?.message || '' }
      }
      profileRefreshSeq++
      setToken(json.data.token)
      persistProfile(json.data.partner)
      profileFresh.value = true
      profileRefreshFailed.value = false
      profileLoading.value = false
      cart.value = []
      return { success: true }
    } catch (error) {
      // 网络异常等：记录日志并返回空 message，由调用方用 i18n 文案提示
      console.error('[partner] login failed:', error)
      return { success: false, message: '' }
    }
  }

  function logout () {
    // 服务端吊销 JWT（best-effort）：防止本标签退出后旧 token 在其它标签仍可用
    try {
      const activeToken = token.value || localStorage.getItem(TOKEN_KEY)
      if (activeToken) {
        fetch(config.buildApiUrl('/api/partner/logout'), {
          method: 'POST',
          headers: { Authorization: `Bearer ${activeToken}` },
          keepalive: true
        }).catch(() => {})
      }
    } catch { /* 本地登出优先 */ }
    profileRefreshSeq++
    setToken('')
    persistProfile(null)
    profileFresh.value = false
    profileRefreshFailed.value = false
    profileLoading.value = false
    cart.value = []
  }

  function addToCart (product, quantity) {
    if (isAgentPartner()) {
      const ids = new Set(cart.value.map((c) => c.product_id))
      if (!ids.has(product.id) && ids.size >= 3) {
        return { ok: false, code: 'AGENT_MAX_3_SKU' }
      }
    }
    const q = Math.floor(Number(quantity))
    if (!q || q < 1) return { ok: false, message: t('shop.qtyInvalid') }
    // 数量不得超过库存（否则界面金额失真；服务端仍会兜底拒绝）
    const stock = Number(product.stock)
    if (Number.isFinite(stock) && stock >= 0 && q > stock) {
      return { ok: false, message: t('shop.stockExceeded', { count: stock }) }
    }
    const u = Math.max(1, Number(product.moq_unit) || 50)
    const m = Math.max(1, Number(product.moq_multiplier) || 1)
    if (q < u || (q - u) % m !== 0) {
      return { ok: false, message: t('shop.moqWarn', { unit: u, step: m }) }
    }
    const existing = cart.value.find((c) => c.product_id === product.id)
    if (existing) {
      const nq = existing.quantity + q
      if (nq < u || (nq - u) % m !== 0) {
        return { ok: false, code: 'MOQ_MERGED', message: t('shop.moqMerged', { unit: u, step: m }) }
      }
      // 第 144 轮：单次 q 没超库存，不代表合并后的 nq 也没超。
      if (Number.isFinite(stock) && stock >= 0 && nq > stock) {
        return { ok: false, code: 'STOCK_EXCEEDED', message: t('shop.stockExceeded', { count: stock }) }
      }
      existing.quantity = nq
      existing.stock = stock
      existing._lastValidQuantity = nq
    } else {
      cart.value.push({
        product_id: product.id,
        name: product.name || '',
        image: product.image,
        unit_price_thb: product.unit_price_thb,
        moq_unit: u,
        moq_multiplier: m,
        stock,
        quantity: q,
        _lastValidQuantity: q
      })
    }
    return { ok: true }
  }

  function removeFromCart (productId) {
    cart.value = cart.value.filter((c) => c.product_id !== productId)
  }

  /**
   * 改清单行的数量（MOQ 起订量 / 步长约束）。
   *
   * ⚠️ 非法值必须**回写**回去。
   * 输入框是 v-model 直接绑在 line.quantity 上的，用户改完的瞬间
   * 非法值已经进了 store —— 之前这里只 return 不回写，于是：
   *   1) 侧栏「预估合计」按非法数量算（金额显示错）；
   *   2) 点「提交订单」把非法数量发给后端 → 400 起订量错误，
   *      用户填了半天白填，而且报错文案和前端提示对不上。
   * 所以校验不通过时把数量**拉回最近的合法值**（起订量），
   * 界面与提交内容始终一致。
   */
  function updateCartQty (line, quantity) {
    const u = Math.max(1, Number(line.moq_unit) || 50)
    const m = Math.max(1, Number(line.moq_multiplier) || 1)
    const q = Math.floor(Number(quantity))
    const previous = Number.isInteger(Number(line._lastValidQuantity))
      ? Number(line._lastValidQuantity)
      : u
    if (!Number.isFinite(q) || q < 1) {
      line.quantity = u
      line._lastValidQuantity = u
      return { ok: false, message: t('shop.qtyInvalidReset', { unit: u }) }
    }
    if (q < u || (q - u) % m !== 0) {
      line.quantity = u
      line._lastValidQuantity = u
      return { ok: false, message: t('shop.moqReset', { unit: u, step: m }) }
    }
    const stock = Number(line.stock)
    if (Number.isFinite(stock) && stock >= 0 && q > stock) {
      // v-model 已经改写了显示值；超库存时回到修改前的合法数量，不能让合计先失真。
      line.quantity = previous
      return { ok: false, code: 'STOCK_EXCEEDED', message: t('shop.stockExceeded', { count: stock }) }
    }
    line.quantity = q
    line._lastValidQuantity = q
    return { ok: true }
  }

  /** 跨标签 storage 事件同步：只更新内存 ref，不写 localStorage */
  function syncFromStorage () {
    token.value = localStorage.getItem(TOKEN_KEY) || ''
    if (!token.value) {
      profile.value = null
      cart.value = []
      return
    }
    try {
      profile.value = JSON.parse(localStorage.getItem(PROFILE_KEY) || 'null')
    } catch {
      profile.value = null
    }
  }

  return {
    syncFromStorage,
    token,
    profile,
    profileFresh,
    profileLoading,
    profileRefreshFailed,
    cart,
    isLoggedIn,
    login,
    logout,
    api,
    /**
     * 换 token —— 改密后服务端会发新的（token_version 自增 → 旧 token 立即失效），
     * 必须对外暴露，否则改密成功后当前会话会自己把自己踢下线。
     */
    setToken,
    addToCart,
    removeFromCart,
    updateCartQty,
    persistProfile,
    refreshProfile,
    isAgentPartner
  }
})
