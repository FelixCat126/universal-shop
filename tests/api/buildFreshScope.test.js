/**
 * 构建新鲜度检查的**扫描范围**门禁（第 84 轮）
 * ============================================
 *
 * 这条门禁守两件事，都是第 84 轮实际踩过的：
 *   1. 不能把 `src/server` 算进"前端源码" —— 改一行后端代码就把部署拦下
 *   2. 必须**按 SPA** 分别比对（只改 portal、admin 刚构建过 → 不能判成全新鲜）
 *
 *   BF-1 源码目录清单里没有 src/server
 *   BF-2 三个 SPA 各有独立的 src/dist 配对
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(process.cwd())
const src = fs.readFileSync(path.join(ROOT, 'scripts/check-build-fresh.mjs'), 'utf8')

describe('构建新鲜度检查的扫描范围', () => {
  it('BF-1 前端源码目录里不含 src/server', () => {
    // 只看 SPAS / SHARED_SRC 这两个清单里的字面量
    const lists = src.match(/const (SPAS|SHARED_SRC) = \[[\s\S]*?\n\]/g) || []
    expect(lists.length, '找不到 SPAS / SHARED_SRC 清单').toBeGreaterThan(0)
    for (const block of lists) {
      expect(block, '清单里不该出现 src/server').not.toMatch(/src\/server/)
    }
  })

  it('BF-2 三个 SPA 各有独立的 src / dist 配对', () => {
    for (const spa of ['portal', 'admin', 'partner']) {
      expect(src, spa + ' 缺少 src 配对').toMatch(new RegExp("name: '" + spa + "'[\\s\\S]{0,80}src: \\['src/" + spa + "'\\]"))
      expect(src, spa + ' 缺少 dist 配对').toMatch(new RegExp("dist: 'dist/" + spa + "'"))
    }
  })
})
