/**
 * 巡检项数必须与脚本一致（docs/production-readiness.md ↔ scripts/production-health-check.mjs）
 * ============================================================
 *
 * ## 为什么要有这个门禁
 *
 * 文档里的"巡检有 15 项"和脚本里的实际项数早就对不上了
 * （体检时实测 16 项，之后又变成 17 项）——
 * 运维照着文档数，永远数不清自己到底巡检了几项；
 * 文档说 15 项、脚本跑 17 项，谁也不知道第 16、17 项是哪天加的。
 *
 * 这里把两份文件绑在一起：脚本加了一项、文档没改 → 本门禁红。
 *
 * 注意：脚本里还有一条名叫「巡检脚本」的记录 —— 那是**脚本自己出错时**
 * 落下来的失败占位（不是一项巡检），不计入项数。
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '../..')
const SCRIPT = path.join(ROOT, 'scripts/production-health-check.mjs')
const DOC = path.join(ROOT, 'docs/production-readiness.md')

/** 脚本里的巡检项名字（去掉「巡检脚本」这个失败占位） */
function scriptCheckNames () {
  const src = fs.readFileSync(SCRIPT, 'utf8')
  // 只认「往 checks 里 push 的项」（第 86 轮）：原来匹配任意 `name: '…'`，
  // 脚本里别的 name:（报告字段等）也会被算进项数 → 误报。
  const names = [...src.matchAll(/checks\.push\(\{\s*name:\s*'([^']+)'/g)].map(m => m[1])
  return [...new Set(names)].filter(n => n !== '巡检脚本')
}

/** 文档里写的项数（「巡检项（N 项）」） */
function docCheckCount () {
  const text = fs.readFileSync(DOC, 'utf8')
  const m = text.match(/巡检项（(\d+) 项）/)
  return m ? Number(m[1]) : null
}

describe('巡检项数与文档一致', () => {
  it('HC-1 docs/production-readiness.md 写的巡检项数 = 脚本里的实际项数', () => {
    const names = scriptCheckNames()
    expect(names.length, '应至少认出一个巡检项').toBeGreaterThan(0)

    const inDoc = docCheckCount()
    expect(
      inDoc,
      'docs/production-readiness.md 里找不到「巡检项（N 项）」这个写法 —— 改成它，门禁才认得'
    ).not.toBeNull()

    expect(
      inDoc,
      `文档写 ${inDoc} 项，脚本里实际 ${names.length} 项：\n  ${names.join('、')}\n` +
      '→ 改 docs/production-readiness.md 里的数字（它现在必须写成「巡检项（N 项）」），' +
      '或改脚本后同步文档'
    ).toBe(names.length)
  })
})
