/**
 * 管理端分页稳定门禁（第 139 轮跨页根因）
 *
 * loader 清空旧 total 时，Element Plus 会把 pageCount 暂时算成 1，并把
 * currentPage>1 自动夹回 1，形成 page=2 → page=1 的第二次请求。
 * 解决：total 可以清零用于提示，但分页器必须绑定独立的稳定 totalPages。
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '../..')
const VIEWS = path.join(ROOT, 'src/admin/views')

describe('admin pagination page-count stability', () => {
  it('AP-1 清 total 的列表必须用独立 totalPages 驱动分页器', () => {
    const files = fs.readdirSync(VIEWS).filter((f) => f.endsWith('.vue'))
    const scanned = []
    const failures = []
    for (const file of files) {
      const src = fs.readFileSync(path.join(VIEWS, file), 'utf8')
      if (!src.includes('<el-pagination') || !/pagination\.total\s*=\s*0/.test(src)) continue
      scanned.push(file)
      if (!src.includes(':page-count="pagination.totalPages"')) {
        failures.push(`${file}: 缺少稳定 :page-count`)
      }
      if (!/pagination\.totalPages\s*=/.test(src) && !/totalPages\s*:/.test(src)) {
        failures.push(`${file}: totalPages 没有初始化/赋值`)
      }
    }
    expect(scanned.length, '扫描范围异常，至少应覆盖订单/售后/日志/合作方等 7 页').toBeGreaterThanOrEqual(7)
    expect(failures, failures.join('\n')).toEqual([])
  })
})
