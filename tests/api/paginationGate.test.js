/**
 * 分页覆盖门禁（第 113 轮）
 * ==========================
 *
 * ## 为什么要有
 *
 * 手搓分页（`parseInt(req.query.page)` + 不设上限的 limit）是
 * "深翻页打库"的经典来源：`pageSize=100000` 一次拖全表、
 * `page=99999999` 让 OFFSET 扫描丢弃近亿行。
 *
 * 项目约定：所有分页走 `resolvePagination`（默认上限 100、
 * 有 maxPage/maxOffset 上限，见 src/server/utils/pagination.js）。
 * 第 113 轮扫面确认：**零控制器绕过**。
 *
 * 本门禁守住两条：
 *   · PG-1 分页工具的上限逻辑不被移除
 *   · PG-2 不出现"用 page 参数却绕过 resolvePagination"的控制器
 *
 * ## 用例
 *
 *   PG-1 resolvePagination 仍有 maxPageSize 上限
 *   PG-2 无绕过 resolvePagination 的分页控制器
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '../..')

function collect (dir, acc = []) {
  if (!fs.existsSync(dir)) return acc
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) collect(full, acc)
    else if (entry.name.endsWith('.js')) acc.push(full)
  }
  return acc
}

describe('分页覆盖门禁', () => {
  it('PG-1 resolvePagination 仍有 pageSize 上限', () => {
    const src = fs.readFileSync(
      path.join(ROOT, 'src/server/utils/pagination.js'),
      'utf8'
    )
    expect(
      src.includes('maxPageSize = 100') || /maxPageSize\s*=\s*\d+/.test(src),
      '分页工具的 pageSize 上限被移除 —— pageSize=100000 可一次拖全表'
    ).toBe(true)
    expect(
      src.includes('Math.min'),
      '上限的 Math.min 收口被移除'
    ).toBe(true)
  })

  it('PG-2 无绕过 resolvePagination 的分页控制器', () => {
    const dir = path.join(ROOT, 'src/server/controllers')
    const findings = []
    for (const f of collect(dir)) {
      const src = fs.readFileSync(f, 'utf8')
      const usesPageQuery =
        /req\.query\.(page|limit)|parseInt\(req\.query\.(page|limit)/.test(src)
      const usesResolver = src.includes('resolvePagination')
      if (usesPageQuery && !usesResolver) {
        findings.push(path.relative(ROOT, f))
      }
    }
    expect(
      findings.join('\n'),
      '以下控制器手搓分页而未走 resolvePagination（深翻页可打库）：\n' +
      findings.join('\n')
    ).toBe('')
  })
})
