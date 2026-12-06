/**
 * e2e 清理助手的「重试」不能吞错（第 86 轮）
 * ============================================
 *
 * `tests/e2e/admin-csv-import.spec.js` 的 `deleteImportedProduct` 有一段重试：
 * 下拉菜单项可能因为表格行重渲染被销毁（trace 里见过 `element was detached from the DOM`），
 * 所以点不到就关掉菜单、重新点一次「操作」，最多三次。
 *
 * ⚠️ 这段重试必须**最后一次抛出** —— 否则「下拉真的打不开」这种真 bug 会被当成抖动吞掉，
 * 测试永远绿。这里用静态断言把它钉住。
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '../..')
const SPEC = path.join(ROOT, 'tests/e2e/admin-csv-import.spec.js')

describe('e2e 清理助手的重试语义', () => {
  const src = fs.readFileSync(SPEC, 'utf8')

  it('ER-1 重试循环最后一次必须 throw（不能吞错）', () => {
    expect(src, '必须有重试循环').toMatch(/for \(let attempt = 1; attempt <= 3/)
    expect(src, '最后一次失败必须抛出，否则真 bug 会被当成抖动吞掉').toMatch(/if \(attempt === 3\) throw e/)
  })

  it('ER-2 重试前必须先关掉可能还开着的菜单并等待（避免连开多个下拉）', () => {
    expect(src, '重试前要按 Escape 关菜单').toMatch(/keyboard\.press\('Escape'\)/)
    expect(src, '重试前要等待').toMatch(/waitForTimeout\(/)
  })

  it('ER-3 菜单项必须限定在**可见**的 popper 里（固定列会渲染隐藏副本行）', () => {
    expect(src, '必须限定可见 popper，否则会点到隐藏副本里的菜单项').toMatch(/el-dropdown__popper:visible/)
  })
})
