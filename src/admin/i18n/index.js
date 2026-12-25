import { createI18n } from 'vue-i18n'
import { applyCurrencyCodeToLocale } from '../../utils/currencyI18n.js'
import zhCN from './zh-CN.js'

/**
 * 管理端语言包**按需加载**。
 *
 * 三种语言全打进首屏 = 131KB（zh 34 + th 62 + en 35），
 * 而同一时刻只用一种 —— 中文用户白下 97KB。
 *
 * 默认语言（中文）随首屏走（零等待），其余两种切到时再动态加载。
 */
const LOADERS = {
  'th-TH': () => import('./th-TH.js'),
  'en-US': () => import('./en-US.js')
}

const messages = {
  'zh-CN': zhCN
}

/** 管理端支持的语言（白名单） */
export const SUPPORTED_LOCALES = ['zh-CN', 'th-TH', 'en-US']
export const DEFAULT_LOCALE = 'zh-CN'

/**
 * 解析 localStorage 里存的语言码（只认白名单）。
 *
 * 第 78 轮：门户端实测到语言码被写成 `'[object Event]'`
 * （原生 select 的 change 事件传的是 Event，不是值），
 * 之后整站语言静默废掉。语言码是**能被写坏的字段**，
 * 所以三端统一：脏值一律回退默认，不让它把语言机制带崩。
 */
export function resolveLocale (raw, fallback = DEFAULT_LOCALE) {
  const v = typeof raw === 'string' ? raw.trim() : ''
  return SUPPORTED_LOCALES.includes(v) ? v : fallback
}

const i18n = createI18n({
  legacy: false,
  locale: resolveLocale(localStorage.getItem('admin-language')),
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
 * 后果（实测）：会话中把语言切到英文 → `ensureLocale('en-US')` 以为"已加载"
 * 就直接返回 → 语言包永不下载 → 界面回退成**中文**（fallbackLocale），
 * 而 `<html lang>` 已经是 en-US。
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

export default i18n
