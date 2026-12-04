#!/usr/bin/env node
/**
 * 语言包「未翻译」扫描
 *
 * ## 为什么需要它
 *
 * 第 78 轮查出：管理端的**泰文/英文语言包从来没被真正加载过**
 * （`ensureLocale` 被 `currencyI18n` 的 merge 条目骗了）。
 * 也就是说 th-TH 那 1234 个 key **一次都没在浏览器里显示过** ——
 * 没人知道它翻没翻。
 *
 * 现在它可达了，就必须先查一遍：泰语界面里混着中文，是最伤的一种"半成品"。
 *
 * ## 判据
 *
 *   · 目标语言的值**与中文原值完全相同** → 100% 没翻（最硬的证据）
 *   · 目标语言的值里**还有中日韩汉字** → 可能是没翻，也可能是专有名词（弱证据）
 *
 * 两类分开报：第一类是要修的，第二类要人看。
 *
 * ## 用法
 *
 *   node scripts/audit/i18n-untranslated-scan.mjs
 *   node scripts/audit/i18n-untranslated-scan.mjs --app admin --locale th-TH
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

const APPS = ['portal', 'partner', 'admin']
const LOCALES = ['en-US', 'th-TH']

const CJK = /[㐀-鿿豈-﫿]/

function flatten (obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj || {})) {
    const key = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out)
    else out[key] = v
  }
  return out
}

/** 从语言包源码里解析出默认导出的对象（避免 import 触发运行时依赖） */
function loadLocale (file) {
  const src = fs.readFileSync(file, 'utf8')
  const m = src.match(/export\s+default\s+([\s\S]*?)\n\}/)
  if (!m) throw new Error(`无法解析 ${file}`)
  // eslint-disable-next-line no-new-func
  const obj = new Function(`return (${m[1].trim()}\n})`)()
  return flatten(obj)
}

const args = process.argv.slice(2)
const appArg = args.includes('--app') ? args[args.indexOf('--app') + 1] : null
const locArg = args.includes('--locale') ? args[args.indexOf('--locale') + 1] : null

const apps = appArg ? [appArg] : APPS
const locales = locArg ? [locArg] : LOCALES

let totalIdentical = 0
let totalWithCjk = 0

for (const app of apps) {
  const dir = path.join(ROOT, 'src', app, 'i18n')
  const zh = loadLocale(path.join(dir, 'zh-CN.js'))

  for (const locale of locales) {
    const file = path.join(dir, `${locale}.js`)
    if (!fs.existsSync(file)) continue
    const target = loadLocale(file)

    const identical = []
    const withCjk = []

    for (const [key, zhValue] of Object.entries(zh)) {
      const v = target[key]
      if (v === undefined) continue
      if (typeof v !== 'string') continue
      if (v === zhValue) {
        identical.push(key)
        continue
      }
      // 纯 ASCII 的中文原值会漏过上面那一条，这里再抓"值里还有汉字"
      if (CJK.test(v)) withCjk.push({ key, value: v.slice(0, 60) })
    }

    totalIdentical += identical.length
    totalWithCjk += withCjk.length

    console.log(`\n===== ${app} / ${locale} =====`)
    console.log(`总 key：${Object.keys(zh).length}`)
    console.log(`与中文**逐字相同**（确定没翻）：${identical.length}`)
    if (identical.length) {
      for (const k of identical.slice(0, 40)) console.log('  = ' + k)
      if (identical.length > 40) console.log(`  …… 还有 ${identical.length - 40} 条`)
    }
    console.log(`值里仍含汉字（需人工确认，可能是专有名词）：${withCjk.length}`)
    for (const it of withCjk.slice(0, 25)) console.log(`  ~ ${it.key} = ${it.value}`)
    if (withCjk.length > 25) console.log(`  …… 还有 ${withCjk.length - 25} 条`)
  }
}

console.log(`\n合计：逐字相同 ${totalIdentical} 条；仍含汉字 ${totalWithCjk} 条`)
