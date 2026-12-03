/**
 * 商品文案底稿的自检（第 79 轮）
 * =============================
 *
 * `scripts/content/product-content.json` 是**会被写进生产库**的东西，
 * 所以它自己也要有门禁。
 *
 * ## 为什么要有这条
 *
 * 底稿最初是**按商品 id** 定位的 —— 结果在测试库里，
 * id 9~12 恰好是 e2e 夹具，脚本把「มิกซ์เบอร์รี่」这类文案
 * **写到了 e2e 测试商品上**（实测过一次）。
 *
 * id 会错位（删了再建，id 就不是原来那个），所以改成按**商品名称**定位；
 * 这条测试守住"键必须是名称"这个前提。
 *
 * ## 用例
 *
 *   CM-1 键是**商品名称**（不能是数字 id）
 *   CM-2 每个商品四个字段都非空
 *   CM-3 三种语言的文案**不串味**（泰文描述里不该有中文，英文里不该有泰文/中文）
 *   CM-4 描述里出现的事实必须是包装上印着的那些（品牌 / 规格 / 口味）
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'

const ROOT = path.resolve(__dirname, '../..')
const map = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'scripts/content/product-content.json'), 'utf8')
)

const CJK = /[㐀-鿿]/
const THAI = /[฀-๿]/

describe('商品文案底稿', () => {
  it('CM-1 键是商品名称，不是 id', () => {
    const keys = Object.keys(map.products || {})
    expect(keys.length, '底稿不能是空的').toBeGreaterThan(0)
    for (const key of keys) {
      expect(
        /^\d+$/.test(key),
        `底稿的键「${key}」是数字 —— 那是商品 id。` +
        'id 会错位（删了再建商品，id 就换了），按 id 定位会把文案写到别的商品上。'
      ).toBe(false)
    }
  })

  it('CM-2 每个商品四个字段都非空', () => {
    const problems = []
    for (const [name, v] of Object.entries(map.products || {})) {
      for (const field of ['name_th', 'description', 'description_th', 'description_en']) {
        if (!v[field] || !String(v[field]).trim()) {
          problems.push(`${name}.${field}`)
        }
      }
    }
    expect(problems.join('\n'), '这些字段是空的：\n' + problems.join('\n')).toBe('')
  })

  it('CM-3 三种语言的文案不串味', () => {
    const problems = []
    for (const [name, v] of Object.entries(map.products || {})) {
      if (CJK.test(v.description_th || '')) problems.push(`${name}.description_th 含中文`)
      if (THAI.test(v.description_en || '')) problems.push(`${name}.description_en 含泰文`)
      if (CJK.test(v.description_en || '')) problems.push(`${name}.description_en 含中文`)
      if (THAI.test(v.description || '')) problems.push(`${name}.description 含泰文`)
      // name_th 本来就该是泰文（这是它的定义）；但它不该夹中文
      if (!THAI.test(v.name_th || '')) problems.push(`${name}.name_th 不含泰文（泰文名必须是泰文）`)
      if (CJK.test(v.name_th || '')) problems.push(`${name}.name_th 含中文`)
    }
    expect(problems.join('\n'), '文案串味了：\n' + problems.join('\n')).toBe('')
  })

  it('CM-4 描述里出现的事实必须是包装上印着的那些', () => {
    /**
     * 包装图上印着：MBAR 9K / Salt hub / 9000 PUFF / 口味名。
     *
     * 电池容量、尼古丁含量、保质期这些**图上没写**，
     * 一旦写进商品描述就是虚假宣传 —— 这里直接禁掉。
     */
    const FORBIDDEN = [
      /mAh/i, /มิลลิแอมป์/, /นิโคติน/, /nicotine/i,
      /\d+\s*mg/, /\d+\s*มก\./, /保质期/, /shelf\s*life/i, /expiry/i
    ]
    const problems = []
    for (const [name, v] of Object.entries(map.products || {})) {
      for (const field of ['description', 'description_th', 'description_en']) {
        for (const re of FORBIDDEN) {
          if (re.test(v[field] || '')) {
            problems.push(`${name}.${field} 命中 ${re}`)
          }
        }
      }
    }
    expect(
      problems.join('\n'),
      '描述里写了包装上没有的参数（那是虚假宣传）：\n' + problems.join('\n')
    ).toBe('')
  })
})
