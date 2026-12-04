/**
 * 行政区划种子数据的完整性（第 82 轮）
 * ===================================
 *
 * ## 为什么要有这条
 *
 * 生产上 Lampang（ลำปาง）省**少了一个县**（แม่ทะ / Mae Tha）——
 * 当地顾客在地址选择器里**选不到自己的县** → 填不了地址 → **下不了单**。
 *
 * 根因不是有人改库，是**种子数据里那一行录错了**：
 * 邮编字段里塞了省名（`" Lampang"`）、`sort_order` 是 null、`is_active` 是 0
 * —— 全表**仅此一处**同时有这三处异常。
 *
 * 种子是**新装/重装时的数据来源**：坏种子会被原样导进新库。
 * 所以在**提交那一刻**就要挡住，而不是等生产上发现。
 *
 * ## 用例
 *
 *   RS-1 每行的字段都合法（邮编要么空要么 5 位数字、排序不为空、级别 1~3、启用标记 0/1）
 *   RS-2 父级都存在（不能指向不存在的 id）
 *   RS-3 每个省下面都有县、每个县下面都有区（不能有"空壳"省/县）
 *   RS-4 不存在「父级停用但子级启用」（子级就永远选不到）
 *   RS-5 规模符合预期（77 省 / 920 县 / 7440 区 = 8437）
 */
import { describe, it, expect } from 'vitest'
import { THAILAND_REGIONS_DATA as REGIONS } from '@server/seeds/thailandRegions.js'

const byId = new Map(REGIONS.map((r) => [r.id, r]))
const childrenOf = (id) => REGIONS.filter((r) => r.parent_id === id)

describe('行政区划种子数据', () => {
  it('RS-1 每行的字段都合法', () => {
    const problems = []
    for (const r of REGIONS) {
      if (![1, 2, 3].includes(r.level)) problems.push(`#${r.id} level=${r.level}`)
      if (![0, 1].includes(r.is_active)) problems.push(`#${r.id} is_active=${r.is_active}`)
      if (r.sort_order === null || r.sort_order === undefined) problems.push(`#${r.id} sort_order=null`)
      if (!r.name_local || !r.name_alias) problems.push(`#${r.id} 名称为空`)
      if (r.postal_code !== null && r.postal_code !== undefined) {
        const pc = String(r.postal_code).trim()
        // 邮编要么空、要么 5 位数字；出现地名/带空格的，就是录错了
        if (!/^\d{5}$/.test(pc)) problems.push(`#${r.id} ${r.name_alias} postal_code=${JSON.stringify(r.postal_code)}`)
      }
    }
    expect(
      problems.slice(0, 30).join('\n'),
      `种子里有 ${problems.length} 处字段不合法：\n${problems.slice(0, 30).join('\n')}`
    ).toBe('')
  })

  it('RS-2 父级都存在', () => {
    const orphans = REGIONS
      .filter((r) => r.parent_id !== null && r.parent_id !== undefined && !byId.has(r.parent_id))
      .map((r) => `#${r.id} ${r.name_alias} 的父级 ${r.parent_id} 不存在`)
    expect(orphans.join('\n'), `有 ${orphans.length} 条指向不存在的父级：\n${orphans.join('\n')}`).toBe('')
  })

  it('RS-3 每个省下面都有县、每个县下面都有区', () => {
    const problems = []
    for (const r of REGIONS) {
      if (r.level === 1 && childrenOf(r.id).filter((c) => c.level === 2).length === 0) {
        problems.push(`省 ${r.name_alias}(#${r.id}) 下面没有县`)
      }
      if (r.level === 2 && childrenOf(r.id).filter((c) => c.level === 3).length === 0) {
        problems.push(`县 ${r.name_alias}(#${r.id}) 下面没有区`)
      }
    }
    expect(problems.join('\n'), `有 ${problems.length} 个"空壳"：\n${problems.join('\n')}`).toBe('')
  })

  it('RS-4 不存在「父级停用但子级启用」', () => {
    const problems = []
    for (const r of REGIONS) {
      if (r.parent_id === null || r.parent_id === undefined) continue
      const parent = byId.get(r.parent_id)
      if (parent && parent.is_active === 0 && r.is_active === 1) {
        problems.push(`#${r.id} ${r.name_alias} 启用，但父级 #${parent.id} ${parent.name_alias} 停用 → 选不到`)
      }
    }
    expect(problems.join('\n'), `有 ${problems.length} 处悬空：\n${problems.join('\n')}`).toBe('')
  })

  it('RS-5 规模符合预期', () => {
    const count = (level) => REGIONS.filter((r) => r.level === level).length
    expect(REGIONS.length, '区划总条数变了 —— 确认是有意为之再改这里').toBe(8437)
    expect(count(1), '省的数量').toBe(77)
    expect(count(2), '县的数量').toBe(920)
    expect(count(3), '区的数量').toBe(7440)
  })
})
