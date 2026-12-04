/**
 * 模板里不许有硬编码中文（第 80 轮）
 * ======================================
 *
 * ## 为什么要有这条
 *
 * 第 78 轮最大的发现：管理端的**泰文/英文语言包从来没被真正加载过** ——
 * 那些翻好的文案白维护了几个月。
 *
 * 这条守的是另一半：**没走 i18n 的硬编码中文**。
 * 语言包再完美，界面里写死的「数据变更详情」「订单备注」也会在切到泰文时
 * 留在原地 —— 变成"泰语界面里夹着一个中文标签"。
 *
 * 第 80 轮实测：清掉 7 处之后，管理端/门户/合作方三端的模板里
 * **只剩 2 处中文**，而且那 2 处是**语言名本身**（见下面的白名单）。
 *
 * ## 白名单
 *
 * 语言下拉里的「中文」选项 —— 那是**这门语言的名字**，
 * 泰语界面里它也该写作「中文」（就像泰语写 ไทย、中文写 中文）。
 * 这不是"没翻译"，是**不该翻译**。
 */
import { describe, it, expect } from 'vitest'
import path from 'path'
import { scanHardcodedChinese, APPS } from '../../scripts/i18n/hardcoded-chinese-scan.mjs'

/** 允许的硬编码中文（逐条写明为什么） */
const ALLOW = [
  {
    file: 'src/admin/views/Login.vue',
    text: '中文',
    why: '语言下拉里的语言名本身（中文这门语言就叫「中文」）'
  },
  {
    file: 'src/admin/components/Layout.vue',
    text: '中文',
    why: '语言下拉里的语言名本身（中文这门语言就叫「中文」）'
  }
]

const isAllowed = (file, text) =>
  ALLOW.some((a) => a.file === file && a.text === text)

describe('模板里不许有硬编码中文', () => {
  for (const app of APPS) {
    it(`${app} 端：模板文案都走了 i18n`, () => {
      const hits = scanHardcodedChinese(app)
      const problems = hits
        .filter((h) => !isAllowed(h.file, h.text))
        .map((h) => `${h.file} [${h.kind}] ${h.text}`)

      expect(
        problems.join('\n'),
        `${app} 端有 ${problems.length} 处硬编码中文 —— ` +
        '切到泰文/英文界面时它们会留在原地（语言包再全也管不到写死的字）：\n' +
        problems.join('\n')
      ).toBe('')
    })
  }

  it('白名单里的每一项都还在（别让白名单变成"空条目"）', () => {
    const all = APPS.flatMap((app) => scanHardcodedChinese(app))
    for (const a of ALLOW) {
      const found = all.some((h) => h.file === a.file && h.text === a.text)
      expect(
        found,
        `白名单里的「${a.file} / ${a.text}」已经不存在了 —— ` +
        `把它从白名单删掉（${a.why}）`
      ).toBe(true)
    }
  })
})
