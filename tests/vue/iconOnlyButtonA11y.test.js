/**
 * 纯图标按钮必须有可读名字（第 76 轮）
 * =======================================
 *
 * ## 为什么需要
 *
 * 按钮里**只有图标、没有文字**时，屏幕阅读器读不出它是什么
 * （图标对它是"一张图"，不是"刷新"）→ 用户听到的是"按钮"。
 *
 * 第 74 轮把管理端图标从 Element Plus 换成 Heroicons 时，
 * 这种按钮更容易被忽略：图标形状变了，但**没有文字兜底**，
 * 于是"看不出/读不出这是什么"的问题被放大了。
 *
 * 扫到的三处（已修）：
 *   · 导出任务弹窗的"刷新"
 *   · 组合包编辑弹窗的"删除该商品"
 *   · 促销编辑弹窗的"删除该档位"
 *
 * ## 用例
 *
 *   A11Y-1 管理端/门户/合作方的**纯图标按钮**都必须有 aria-label 或 title
 *   A11Y-2 带文字的按钮不需要 aria-label（不能一刀切要求）
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const ROOT = resolve(process.cwd())

function walk (dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (p.endsWith('.vue')) out.push(p)
  }
  return out
}

const files = [
  ...walk(join(ROOT, 'src/admin')),
  ...walk(join(ROOT, 'src/portal')),
  ...walk(join(ROOT, 'src/partner'))
]

/**
 * 取出标签内的"文字内容"。
 *
 * ⚠️ **插值（`{{ t('x') }}`）就是文字** —— 它会渲染出可见文案，
 * 所以**不能**被当成"没有文字"。
 * （第一版把它一起剥掉了 → 把几十个正常按钮误判成"纯图标"。）
 */
function textOf (inner) {
  return inner
    .replace(/<[^>]+>/g, ' ')   // 去掉标签
    .replace(/\{\{[\s\S]*?\}\}/g, 'X') // 插值算文字
    .replace(/\s+/g, ' ')
    .trim()
}

const ICON_RE = /<el-icon|<AppIcon|<svg[\s>]/i

describe('纯图标按钮的无障碍名', () => {
  it('A11Y-1 仅图标按钮必须有 aria-label 或 title', () => {
    const problems = []
    for (const f of files) {
      const src = readFileSync(f, 'utf8')
      for (const m of src.matchAll(/<el-button\b([^>]*)>([\s\S]*?)<\/el-button>/g)) {
        const attrs = m[1]
        const inner = m[2]
        if (!ICON_RE.test(inner)) continue      // 有图标
        if (textOf(inner)) continue              // 但有文字 → 不算纯图标
        const hasName = /\baria-label\s*=/.test(attrs) || /\btitle\s*=/.test(attrs)
        if (!hasName) {
          const line = src.slice(0, m.index).split('\n').length
          problems.push(`${relative(ROOT, f).replace(/\\/g, '/')}:${line} 仅图标按钮没有 aria-label/title`)
        }
      }
    }
    expect(problems, '纯图标按钮必须有可读的名字（屏幕阅读器读不出图标）：\n' + problems.join('\n')).toEqual([])
  })

  it('A11Y-2 带文字的按钮不需要 aria-label（别一刀切）', () => {
    let withText = 0
    for (const f of files) {
      const src = readFileSync(f, 'utf8')
      for (const m of src.matchAll(/<el-button\b([^>]*)>([\s\S]*?)<\/el-button>/g)) {
        if (textOf(m[2])) withText++
      }
    }
    expect(withText, '应当能扫到带文字的按钮（说明解析器工作正常）').toBeGreaterThan(50)
  })
})
