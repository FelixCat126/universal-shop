/**
 * 语言包不许留"半成品"（第 78 轮）
 * ====================================
 *
 * ## 为什么要有这条
 *
 * 第 78 轮查出：管理端的**泰文/英文语言包从来没被真正加载过**，
 * 那 1234 个 key 一次都没在浏览器里出现过。
 *
 * 这就带来一个问题：**没人知道它翻没翻**。
 * 万一某个 key 忘了翻，界面上就是"泰语里夹一句中文" ——
 * 而这种问题**只有真的把语言切过去才看得见**，
 * 平时（默认中文）根本发现不了。
 *
 * 所以把"目标语言里不许残留中文"变成一条**可以自动查**的门禁。
 *
 * ## 判据
 *
 *   · 目标语言的值里**还有汉字** → 违规（除非在下面的白名单里）
 *   · 与中文**逐字相同** → 也报出来（那是"确定没翻"的硬证据）
 *
 * 白名单只放**本来就该一样**的：
 *   · 语言名本身（中文 / ไทย / English）
 *   · 货币符号（฿ ¥ $ RM）
 *   · 缩写（SKU / IP / ID / XLSX）
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'

const ROOT = path.resolve(__dirname, '../..')
const CJK = /[㐀-鿿豈-﫿]/

const APPS = [
  { app: 'portal', dir: 'src/portal/i18n' },
  { app: 'partner', dir: 'src/partner/i18n' },
  { app: 'admin', dir: 'src/admin/i18n' }
]

const LOCALES = ['en-US', 'th-TH']

/**
 * 白名单：**按 key 后缀 / 精确 key** 匹配。
 *
 * 刻意不用「值在某个集合里」来放行 ——
 * 那会让"忘了翻译的那一条恰好也含某个字"蒙混过关。
 */
const ALLOW_EXACT = new Set([
  // 语言名本身
  'common.chinese', 'common.thai', 'common.english',
  'language.chinese', 'language.thai', 'language.english',
  'locale.zh', 'locale.en', 'locale.th',
  // 货币符号
  'common.currency', 'product.currencyThbSymbol',
  'product.fxUSD', 'product.fxCNY', 'product.fxMYR',
  // 缩写
  'orders.sku', 'partnerOrdersMgmt.sku', 'auditLogs.ip',
  'operationLogs.id', 'users.id', 'exportTasks.formatXlsx'
])

/** 后缀白名单：形如 xxx.sku / xxx.id / xxx.ip 这类缩写字段 */
const ALLOW_SUFFIX = ['.sku', '.id', '.ip', '.url', '.uuid', '.code']

function flatten (obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj || {})) {
    const key = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out)
    else out[key] = v
  }
  return out
}

function loadLocale (file) {
  const src = fs.readFileSync(file, 'utf8')
  const m = src.match(/export\s+default\s+([\s\S]*?)\n\}/)
  if (!m) throw new Error(`无法解析 ${file}`)
  // eslint-disable-next-line no-new-func
  const obj = new Function(`return (${m[1].trim()}\n})`)()
  return flatten(obj)
}

const allowed = (key) =>
  ALLOW_EXACT.has(key) || ALLOW_SUFFIX.some((s) => key.endsWith(s))

describe('语言包不许留半成品', () => {
  for (const { app, dir } of APPS) {
    /**
     * 第 83 轮：`zh` 不要在 describe 体里解析 ——
     * describe 的回调在**收集阶段**执行，语言包一旦解析失败会让整份门禁崩成
     * "no tests"（看不出是哪个文件坏了）。挪进用例里，失败信息就直白了。
     */
    for (const locale of LOCALES) {
      it(`${app} / ${locale}：没有"忘了翻"的条目`, () => {
        const target = loadLocale(path.join(ROOT, dir, `${locale}.js`))

        const leftovers = []
        for (const [key, value] of Object.entries(target)) {
          if (typeof value !== 'string') continue
          if (allowed(key)) continue
          if (!CJK.test(value)) continue
          leftovers.push(`${key} = ${value.slice(0, 40)}`)
        }

        expect(
          leftovers.join('\n'),
          `${app}/${locale} 有 ${leftovers.length} 条仍是中文（切到该语言就能看见）：\n` +
          leftovers.join('\n')
        ).toBe('')
      })

      it(`${app} / ${locale}：没有"与中文逐字相同"的条目（白名单除外）`, () => {
        const zh = loadLocale(path.join(ROOT, dir, 'zh-CN.js'))
        const target = loadLocale(path.join(ROOT, dir, `${locale}.js`))

        const identical = []
        for (const [key, value] of Object.entries(zh)) {
          if (typeof value !== 'string') continue
          if (allowed(key)) continue
          if (target[key] === value) identical.push(`${key} = ${value.slice(0, 40)}`)
        }

        expect(
          identical.join('\n'),
          `${app}/${locale} 有 ${identical.length} 条与中文**逐字相同**（确定没翻）：\n` +
          identical.join('\n')
        ).toBe('')
      })
    }
  }
})
