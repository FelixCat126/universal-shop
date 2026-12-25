import { createI18n } from 'vue-i18n'
import { applyCurrencyCodeToLocale } from '../../utils/currencyI18n.js'
import zhCN from './zh-CN.js'

/**
 * 语言包**按需加载**。
 *
 * 三种语言全打进首屏 = 92KB（zh 23 + th 44.5 + en 24.4），
 * 而同一时刻只用得到一种 —— 中文用户白下 69KB。
 *
 * 现在：默认语言（中文）随首屏一起走（零等待），
 * 其余两种在**切换到时**再动态加载（一个小 chunk，不影响首屏）。
 */
const LOADERS = {
  'th-TH': () => import('./th-TH.js'),
  'en-US': () => import('./en-US.js')
}

const messages = {
  'zh-CN': zhCN
}

/** 本站支持的语言（白名单） */
export const SUPPORTED_LOCALES = ['zh-CN', 'th-TH', 'en-US']
export const DEFAULT_LOCALE = 'zh-CN'

/**
 * 解析 localStorage 里存的语言码。
 *
 * ## 为什么必须白名单（不能直接信这个字段）
 *
 * 语言码是**用户能写坏**的字段。第 78 轮在生产实测到：
 *
 *   门户的语言下拉写的是 `@change="changeLanguage"`，
 *   而原生 `<select>` 的 change 事件传给回调的是 **Event 对象**，
 *   不是选中的值 →  `localStorage.language === '[object Event]'`。
 *
 * 后果：从那以后**每次打开站点语言都废掉**（回退中文），
 * 而页面上没有任何提示 —— 用户只会觉得"这站不支持泰语"。
 *
 * 与其相信这个字段，不如**只认白名单里的值**，其余一律回退默认：
 * 脏值最多让语言回退，不会把整站语言机制带崩。
 *
 * @param {*} raw localStorage 里读出来的原始值（可能是任意东西）
 * @param {string} fallback 非法时的回退语言
 * @returns {string} 合法的语言码
 */
export function resolveLocale (raw, fallback = DEFAULT_LOCALE) {
  const v = typeof raw === 'string' ? raw.trim() : ''
  return SUPPORTED_LOCALES.includes(v) ? v : fallback
}

const i18n = createI18n({
  legacy: false,
  locale: resolveLocale(localStorage.getItem('language')), // 默认中文
  fallbackLocale: DEFAULT_LOCALE,
  messages
})

/**
 * 已经**真正下载过**的语言。
 *
 * ## 为什么不能拿 `messages[locale]` 当"是否已加载"的判据（第 78 轮血泪）
 *
 * `messages` 这个对象是**交给 vue-i18n 的**（`createI18n({ messages })`），
 * 而 vue-i18n 会在运行中往里写东西 ——
 * `src/utils/currencyI18n.js` 的 `applyCurrencyCodeToI18n` 为了让金额符号
 * 跟着站点结算币种走，会给**每一个**支持的语言都 merge 一次：
 *
 *   mergeLocaleMessage('en-US', { common: { currency, currencyName } })
 *
 * 于是 `messages['en-US']` **变成了 truthy** —— 可它的内容只有 `common.currency`
 * 那两行，**真正的英文语言包根本没下载**。
 *
 * 后果（实测）：会话中把语言从泰文切到英文 →
 * `ensureLocale('en-US')` 以为"已加载"就直接返回 → 语言包永不下载
 * → 界面回退成**中文**（`fallbackLocale`），而 `<html lang>` 已经是 en-US。
 *
 * 管理端更严重：`main.js` 里 `fetchAndApplyCurrencyUnit` 先跑
 * （它给三个语言都 merge 了货币文案）→ 紧接着 `ensureLocale` 全部误判
 * → **泰文/英文语言包从来没被真正加载过**。
 *
 * 所以"是否已加载"必须由**我们自己**记账，不能问 vue-i18n。
 */
const loadedLocales = new Set(['zh-CN'])

/**
 * 确保某语言的消息已加载（没加载就动态 import）。
 * @param {string} locale
 * @returns {Promise<void>}
 */
export async function ensureLocale (locale) {
  if (!locale || loadedLocales.has(locale)) return
  const loader = LOADERS[locale]
  if (!loader) return
  try {
    const mod = await loader()
    if (!mod?.default) return
    loadedLocales.add(locale)
    messages[locale] = mod.default
    // setLocaleMessage 是**整段替换** → 会把 merge 进去的货币文案冲掉，
    // 所以加载完再补一次（第 78 轮）
    i18n.global.setLocaleMessage(locale, mod.default)
    applyCurrencyCodeToLocale(i18n, locale)
  } catch (e) {
    console.warn('语言包加载失败，回退到默认语言', locale, e)
  }
}

let localeSwitchSeq = 0

/**
 * 先加载语言包再应用界面 locale 的统一入口（带请求序号守卫）。
 * 快速连切语言时，慢到的旧语言包不会覆盖后选的新语言；加载失败也不切（避免 fallback 闪中文）。
 * @returns {Promise<boolean>} true = 已应用；false = 被更新的选择取代或加载失败/参数非法
 */
export async function setAppLocale (targetLocale) {
  const safe = resolveLocale(targetLocale, '')
  if (!safe) return false
  const seq = ++localeSwitchSeq
  await ensureLocale(safe)
  if (seq !== localeSwitchSeq || !loadedLocales.has(safe)) return false
  i18n.global.locale.value = safe
  return true
}

// 添加语言切换监听（另一个标签页改了语言）
window.addEventListener('storage', (e) => {
  if (e.key !== 'language' || !e.newValue) return
  // 同样过白名单：storage 事件里的值来自别的标签页，也可能是脏的
  const safe = resolveLocale(e.newValue, '')
  if (!safe) return
  setAppLocale(safe)
})

export default i18n
