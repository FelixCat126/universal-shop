/**
 * 语言码解析（resolveLocale）+ 语言包预载顺序（第 78 轮）
 * ======================================================
 *
 * ## 背景
 *
 * 生产实测（2026-12-03）：门户的语言下拉把 **Event 对象**写进了 localStorage
 * （原生 `<select>` 的 change 事件传的是 Event，不是选中的值）：
 *
 *   localStorage.language === '[object Event]'
 *
 * 从那以后每次打开站点语言都废掉（回退中文），页面无任何提示。
 *
 * 根因有两层：
 *   1. **没人校验**这个字段 —— 它是"用户能写坏的字段"，却被直接信任
 *   2. 门户是三端里唯一**没有在 mount 之前预载语言包**的
 *      → 首帧回退中文 + `locale.value = 同值` 不触发响应式 → **一半泰文一半中文**
 *
 * ## 本文件守什么
 *
 *   · resolveLocale 只认白名单，脏值一律回退默认（三端一致）
 *   · 三端的语言白名单必须一致（不然某一端会偷偷回退）
 *   · main.js 里**先 ensureLocale 再 mount**（结构性护栏）
 *
 * 「首屏真的没有混语」由 e2e `portal-language-switch.spec.js` 守
 * （LG-2 / LG-P2）—— 那是真实浏览器里的用户可见事实。
 */
import { describe, it, expect, beforeEach } from 'vitest'
import fs from 'fs'
import path from 'path'

const ROOT = path.resolve(__dirname, '../..')

const APPS = [
  { app: 'portal', dir: 'src/portal/i18n', main: 'src/portal/main.js' },
  { app: 'partner', dir: 'src/partner/i18n', main: 'src/partner/main.js' },
  { app: 'admin', dir: 'src/admin/i18n', main: 'src/admin/main.js' }
]

/** 真正会把语言机制带崩的脏值 */
const GARBAGE = [
  '[object Event]',
  'undefined',
  'null',
  '',
  '   ',
  'fr-FR',
  'th',
  '../th-TH'
]

describe('语言码解析（resolveLocale）', () => {
  beforeEach(() => {
    try { localStorage.clear() } catch (e) { /* ignore */ }
  })

  for (const { app, dir } of APPS) {
    it(`${app} 端：合法语言码原样返回`, async () => {
      const mod = await import(path.join(ROOT, dir, 'index.js'))
      for (const loc of mod.SUPPORTED_LOCALES) {
        expect(mod.resolveLocale(loc), `${loc} 应当被接受`).toBe(loc)
      }
    })

    it(`${app} 端：脏值一律回退默认（不认就是不认）`, async () => {
      const mod = await import(path.join(ROOT, dir, 'index.js'))
      for (const bad of GARBAGE) {
        expect(
          mod.resolveLocale(bad),
          `${app} 端不该接受脏语言码 ${JSON.stringify(bad)}`
        ).toBe(mod.DEFAULT_LOCALE)
      }
      // 非字符串（Event 对象、数字、null）同样拒收
      for (const bad of [null, undefined, 123, {}, [], () => {}]) {
        expect(mod.resolveLocale(bad), `${app} 端不该接受非字符串语言码`).toBe(mod.DEFAULT_LOCALE)
      }
    })

    it(`${app} 端：可以显式指定回退值（门户用它来"拒收脏值"）`, async () => {
      const mod = await import(path.join(ROOT, dir, 'index.js'))
      expect(mod.resolveLocale('[object Event]', '')).toBe('')
      expect(mod.resolveLocale('th-TH', '')).toBe('th-TH')
    })
  }

  it('三端的语言白名单必须一致', async () => {
    const sets = await Promise.all(APPS.map(async ({ app, dir }) => {
      const mod = await import(path.join(ROOT, dir, 'index.js'))
      return { app, locales: [...mod.SUPPORTED_LOCALES].sort() }
    }))
    const first = sets[0].locales.join(',')
    for (const s of sets) {
      expect(s.locales.join(','), `${s.app} 的语言白名单与 ${sets[0].app} 不一致`).toBe(first)
    }
  })
})

describe('「已加载」不能靠 messages[locale] 判断（第 78 轮的真凶）', () => {
  /**
   * ## 场景
   *
   * `src/utils/currencyI18n.js` 为了让金额符号跟着站点结算币种走，
   * 会给**每一个**支持的语言都 `mergeLocaleMessage` 一次：
   *
   *   mergeLocaleMessage('en-US', { common: { currency, currencyName } })
   *
   * 这会在 vue-i18n 的 messages 里造出一个**只含 common.currency** 的
   * 'en-US' 条目 —— 它是 truthy 的。
   *
   * 如果 `ensureLocale` 用 `messages[locale]` 判断"是否已加载"，
   * 就会**跳过真正的语言包** → 切到该语言时界面回退成中文，
   * 而 `<html lang>` 已经是目标语言。
   *
   * 这条测试直接把触发条件摆出来：先 merge 一次，再调 ensureLocale，
   * 然后断言**真正的语言包**（nav.login）确实到位了。
   */
  for (const { app, dir } of APPS) {
    it(`${app} 端：messages 里已有零散条目时，ensureLocale 仍会加载真正的语言包`, async () => {
      const mod = await import(path.join(ROOT, dir, 'index.js'))

      // 模拟 currencyI18n 的行为（给每个支持的语言都 merge 货币文案）
      mod.default.global.mergeLocaleMessage('en-US', {
        common: { currency: '฿', currencyName: 'บาทไทย ฿' }
      })

      // 触发条件：messages['en-US'] 已经是 truthy
      const polluted = mod.default.global.getLocaleMessage('en-US')
      expect(polluted, '测试前提不成立：mergeLocaleMessage 没写进去').toBeTruthy()
      expect(polluted.nav, '测试前提不成立：这条应当只是一个残缺条目').toBeUndefined()

      await mod.ensureLocale('en-US')

      const loaded = mod.default.global.getLocaleMessage('en-US')
      /**
       * 判据与语言包结构无关：
       * 残缺条目只有 `common` 一个 key；真正的语言包有几百个。
       */
      const sections = Object.keys(loaded || {}).filter((k) => k !== 'common')
      expect(
        sections.length,
        `${app} 端：真正的 en-US 语言包没有被加载（现在只有 ${Object.keys(loaded || {}).length} 个 key，` +
        '且只有货币文案那一段 —— 界面会退回中文）'
      ).toBeGreaterThan(0)
    })
  }
})

describe('语言包预载顺序（main.js）', () => {
  for (const { app, main } of APPS) {
    it(`${app} 端：必须先 ensureLocale 再 app.mount`, () => {
      const src = fs.readFileSync(path.join(ROOT, main), 'utf8')
      const ensureAt = src.indexOf('ensureLocale(')
      const mountAt = src.indexOf('app.mount(')

      expect(ensureAt, `${app} 的 main.js 里没有 ensureLocale(...) 调用 —— 语言包必须在挂载前预载`).toBeGreaterThan(-1)
      expect(
        mountAt,
        `${app} 的 main.js 里找不到 app.mount`
      ).toBeGreaterThan(-1)
      expect(
        ensureAt < mountAt,
        `${app} 的 main.js 里 app.mount 出现在 ensureLocale 之前 —— ` +
        '首帧会用回退语言渲染，随后 locale 又不触发刷新 → 出现"一半泰文一半中文"。' +
        '（第 78 轮：门户就是这个毛病，partner/admin 早就修好了）'
      ).toBe(true)
    })
  }
})
