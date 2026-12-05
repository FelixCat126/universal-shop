/**
 * 管理端「当前界面语言」的**唯一**口径（第 86 轮）
 * ================================================
 *
 * ## 为什么需要这一份
 *
 * 服务端消息降级（src/utils/serverMessageLocale.js）要按**界面语言**判断：
 * 界面是中文 → 用服务端那句（"库存不足"比通用的"操作失败"有用）；
 * 界面不是中文 → 把那句中文降级到 `messageRaw`，调用点走本地化文案。
 *
 * 降级有**两条**路（axios 拦截器 + fetch 补丁），两条路必须问**同一个**问题，
 * 否则就会出现"同一个错误，axios 那条路丢了原因、fetch 那条路留着原因"。
 *
 * ## 之前为什么对不上
 *
 *   · `src/admin/api/index.js` / `src/admin/api/products.js`：
 *     `localStorage.getItem('admin-language')`
 *     —— **启动时从不写**这个键（只有手动切语言才写），
 *        新浏览器里读到的是 `null` → `locale !== 'zh-CN'` → **中文界面里
 *        服务端的中文报错被静默丢掉**，只剩一句英文兜底。
 *
 *   · `src/admin/stores/admin.js`：
 *     `localStorage` 有值就用，没有就回落 `i18n.global.locale.value`
 *     —— i18n 的初始语言是 `resolveLocale(localStorage.getItem('admin-language'))`
 *        → 默认 `'zh-CN'` → **中文界面里服务端原文保留**。
 *
 * 同一个错误，**两条路给出两种结果** —— 这就是 M1。
 *
 * ## 现在的口径
 *
 * 两条路都调 `getAdminLocale()`：
 *
 *   1. `localStorage['admin-language']` 是**合法**语言码 → 用它
 *      （手动切过语言时，切换动作已经把新语言码写进去了）
 *   2. 否则 → 用 `i18n.global.locale.value`（**当前真正在显示**的语言）
 *      再过一遍 `resolveLocale`，脏值一律回退默认语言
 *
 * 这样"新浏览器首次进管理端（中文界面）"时，两条路都得到 `'zh-CN'`，
 * 服务端的中文原因**不会被丢掉**。
 */
import i18n, { resolveLocale, DEFAULT_LOCALE } from '../i18n/index.js'

/** 管理端支持的语言（与 i18n/index.js 一致；这里只是避免循环引用时的手抄） */
const SUPPORTED = ['zh-CN', 'th-TH', 'en-US']

/**
 * 当前管理端界面语言（永远是 SUPPORTED 里的一个）。
 *
 * @returns {'zh-CN'|'th-TH'|'en-US'}
 */
export function getAdminLocale () {
  // ① localStorage 里的语言码（手动切语言时写入）
  let raw = ''
  try {
    raw = (typeof localStorage !== 'undefined' && localStorage.getItem('admin-language')) || ''
  } catch {
    // localStorage 不可用（隐私模式 / SSR）→ 落到 i18n
    raw = ''
  }
  const stored = resolveLocale(raw, '')
  if (stored) return stored

  // ② 回落到 i18n **当前**语言（它才是界面上真正在显示的那个）
  let current = ''
  try {
    current = i18n.global.locale.value || ''
  } catch {
    current = ''
  }
  if (SUPPORTED.includes(current)) return current
  return DEFAULT_LOCALE
}

/** 这个界面语言下，服务端消息要不要降级（中文界面不降级） */
export function shouldDemoteServerMessage (locale = getAdminLocale()) {
  return locale !== 'zh-CN'
}
