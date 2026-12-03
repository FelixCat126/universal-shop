import { loadPublicConfig } from './publicConfig.js'

/** 与 admin / portal i18n 的 locale 键一致 */
export const CURRENCY_I18N_LOCALES = ['zh-CN', 'en-US', 'th-TH']

/** 数据库存储的货币代码（与 config_key currency_unit 的值一致） */
export const CURRENCY_CODES = ['THB', 'USD', 'CNY', 'MYR']

/**
 * 金额前缀仅用符号；currencyName 为当前语言「名称 + 空格 + 符号」
 * @type {Record<string, Record<string, { currency: string, currencyName: string }>>}
 */
const DISPLAY_BY_LOCALE = {
  'zh-CN': {
    THB: { currency: '฿', currencyName: '泰铢 ฿' },
    USD: { currency: '$', currencyName: '美元 $' },
    CNY: { currency: '¥', currencyName: '人民币 ¥' },
    MYR: { currency: 'RM', currencyName: '马来西亚令吉 RM' }
  },
  'en-US': {
    THB: { currency: '฿', currencyName: 'Thai Baht ฿' },
    USD: { currency: '$', currencyName: 'US Dollar $' },
    CNY: { currency: '¥', currencyName: 'Chinese Yuan ¥' },
    MYR: { currency: 'RM', currencyName: 'Malaysian Ringgit RM' }
  },
  'th-TH': {
    THB: { currency: '฿', currencyName: 'บาทไทย ฿' },
    USD: { currency: '$', currencyName: 'ดอลลาร์สหรัฐ $' },
    CNY: { currency: '¥', currencyName: 'หยวนจีน ¥' },
    MYR: { currency: 'RM', currencyName: 'ริงกิตมาเลเซีย RM' }
  }
}

const FALLBACK = DISPLAY_BY_LOCALE['zh-CN'].THB

/**
 * 将历史配置（符号或写法）规范为 THB | USD | CNY，默认泰铢
 * @param {unknown} raw
 * @returns {'THB'|'USD'|'CNY'}
 */
export function normalizeCurrencyCode (raw) {
  if (raw == null || raw === '') return 'THB'
  const s = String(raw).trim()
  const u = s.toUpperCase()
  if (CURRENCY_CODES.includes(u)) return u
  if (s === '¥' || u === 'RMB' || s === '元' || u === '人民币') return 'CNY'
  if (s === 'RM' || u === 'RINGGIT') return 'MYR'
  if (s === '$' || s === '＄' || u === 'US$' || u === 'DOLLAR') return 'USD'
  if (s === '฿' || u === 'BAHT') return 'THB'
  return 'THB'
}

function displayFor (locale, code) {
  const c = normalizeCurrencyCode(code)
  return DISPLAY_BY_LOCALE[locale]?.[c] || DISPLAY_BY_LOCALE['zh-CN'][c] || FALLBACK
}

/**
 * 上一次应用的货币代码。
 *
 * 用来在**语言包加载之后**把货币文案补回去（见 applyCurrencyCodeToLocale）。
 */
let lastCurrencyCode = 'THB'

/**
 * @param {import('vue-i18n').I18n} i18n
 * @param {unknown} code
 */
export function applyCurrencyCodeToI18n (i18n, code) {
  if (!i18n?.global?.mergeLocaleMessage) return
  const c = normalizeCurrencyCode(code)
  lastCurrencyCode = c
  for (const loc of CURRENCY_I18N_LOCALES) {
    const row = displayFor(loc, c)
    i18n.global.mergeLocaleMessage(loc, {
      common: {
        currency: row.currency,
        currencyName: row.currencyName
      }
    })
  }
}

/**
 * 给**单个**语言补上货币文案（第 78 轮）。
 *
 * ## 为什么需要它
 *
 * `setLocaleMessage` 是**整段替换**（不是深合并）：
 * 语言包加载完成时会把这个语言的消息整个换掉 →
 * 之前 merge 进去的 `common.currency` 就被冲掉了 →
 * **切语言后金额符号会退回语言包里的默认值（฿）**，
 * 而站点实际结算币种可能是 USD。
 *
 * 所以语言包加载完要**再补一次**货币文案。
 *
 * @param {import('vue-i18n').I18n} i18n
 * @param {string} locale
 */
export function applyCurrencyCodeToLocale (i18n, locale) {
  if (!i18n?.global?.mergeLocaleMessage) return
  if (!CURRENCY_I18N_LOCALES.includes(locale)) return
  const row = displayFor(locale, lastCurrencyCode)
  i18n.global.mergeLocaleMessage(locale, {
    common: {
      currency: row.currency,
      currencyName: row.currencyName
    }
  })
}

/**
 * 组件内仅有 mergeLocaleMessage 时使用
 * @param {(locale: string, msg: object) => void} mergeLocaleMessage
 * @param {unknown} code
 */
export function mergeCurrencyCodeIntoLocales (mergeLocaleMessage, code) {
  if (typeof mergeLocaleMessage !== 'function') return
  const c = normalizeCurrencyCode(code)
  for (const loc of CURRENCY_I18N_LOCALES) {
    const row = displayFor(loc, c)
    mergeLocaleMessage(loc, {
      common: {
        currency: row.currency,
        currencyName: row.currencyName
      }
    })
  }
}

/** @deprecated 使用 applyCurrencyCodeToI18n */
export function applyCurrencyUnitToI18n (i18n, symbolOrCode) {
  applyCurrencyCodeToI18n(i18n, symbolOrCode)
}

/**
 * @param {import('vue-i18n').I18n} i18n
 * @param {string} [apiBase] 如 '' 表示同源 /api；空值时走 publicConfig 共享缓存
 */
export async function fetchAndApplyCurrencyUnit (i18n, apiBase = '') {
  try {
    let data = null
    if (apiBase) {
      // 兼容显式指定 apiBase 的旧用法：直连该地址，不走共享缓存
      const base = apiBase.replace(/\/$/, '')
      const res = await fetch(`${base}/api/system-config/public`)
      const json = await res.json()
      data = json?.success ? json.data : null
    } else {
      data = await loadPublicConfig()
    }
    if (data) {
      const code =
        data.currency_code != null && String(data.currency_code).trim() !== ''
          ? data.currency_code
          : data.currency_unit
      applyCurrencyCodeToI18n(i18n, code)
    } else {
      applyCurrencyCodeToI18n(i18n, 'THB')
    }
  } catch (e) {
    console.warn('加载货币单位配置失败，使用默认泰铢', e)
    applyCurrencyCodeToI18n(i18n, 'THB')
  }
}
