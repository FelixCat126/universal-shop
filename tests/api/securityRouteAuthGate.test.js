/**
 * 路由鉴权覆盖门禁（第 108 轮）
 * ==============================
 *
 * ## 为什么要有
 *
 * Express 没有声明式路由保护 —— 每条路由的鉴权是**手工**挂在中间件链上的。
 * 漏挂一条，那个端点就是匿名可达的，而且：
 *   · 与挂了鉴权的路由长得几乎一样（code review 看不出）
 *   · 测试通常不会红（用例直接带令牌打）
 * 这是典型的"上线时没暴露、攻击者先发现"的隐患类别。
 *
 * 审计器：scripts/security/security-route-audit.mjs
 * （顺序感知：`router.use(authenticateAdmin)` 挂载点只影响其后注册的路由 ——
 *   adminRoutes 的挂载在第 140 行，之前的路由各自带鉴权）
 *
 * ## 用例
 *
 *   RA-1 全部路由都有鉴权或在白名单内
 *   RA-2 白名单条目仍然存在（防白名单腐化成"空条目"）
 *   RA-3 审计器自身的抽取器没有漏抽（路由总数与 grep 计数一致）
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  auditAllRoutes,
  extractRoutes,
  PUBLIC_ALLOWLIST
} from '../../scripts/security/security-route-audit.mjs'

const ROUTES_DIR = path.resolve(__dirname, '../../src/server/routes')

describe('路由鉴权覆盖门禁', () => {
  it('RA-1 全部路由都有鉴权或在白名单内', () => {
    const findings = auditAllRoutes()
    const report = findings
      .map((f) => `${f.file}: ${f.method} ${f.path}`)
      .join('\n')

    expect(
      findings.length,
      '有路由既无鉴权也不在白名单 —— 匿名可达的端点是攻击者的第一入口：\n' + report
    ).toBe(0)
  })

  it('RA-2 白名单条目仍然存在（防腐化）', () => {
    const stale = []
    for (const a of PUBLIC_ALLOWLIST) {
      const file = path.join(ROUTES_DIR, a.file)
      if (!fs.existsSync(file)) {
        stale.push(`${a.file} 文件已不存在`)
        continue
      }
      const routes = extractRoutes(fs.readFileSync(file, 'utf8'))
      const found = routes.some(
        (r) => r.method === a.method && r.routePath === a.path
      )
      if (!found) stale.push(`${a.file}: ${a.method} ${a.path} 已不存在`)
    }
    expect(
      stale.join('\n'),
      '白名单里有条目指向已删除的路由 —— 把它们从白名单删掉：\n' + stale.join('\n')
    ).toBe('')
  })

  it('RA-3 抽取器没有漏抽（与 grep 计数一致）', () => {
    // 抽取器如果漏抽（比如多行形态没配平括号），门禁就成了假绿。
    // 用 grep 的简单计数交叉验证：grep 命中数 ≥ 抽取数（grep 会多算注释里的，不会少算）。
    let grepCount = 0
    for (const f of fs.readdirSync(ROUTES_DIR)) {
      if (!f.endsWith('.js')) continue
      const src = fs.readFileSync(path.join(ROUTES_DIR, f), 'utf8')
      grepCount += (src.match(/router\.(get|post|put|patch|delete|all)\s*\(/g) || []).length
    }
    const extracted = fs
      .readdirSync(ROUTES_DIR)
      .filter((f) => f.endsWith('.js'))
      .flatMap((f) =>
        extractRoutes(fs.readFileSync(path.join(ROUTES_DIR, f), 'utf8'))
      ).length

    expect(
      extracted,
      `grep 计到 ${grepCount} 处路由注册，抽取器只抽到 ${extracted} 处 —— ` +
      '抽取器有漏抽（多半是括号配平被字符串里的括号破坏），门禁会假绿'
    ).toBeGreaterThanOrEqual(grepCount)
  })
})
