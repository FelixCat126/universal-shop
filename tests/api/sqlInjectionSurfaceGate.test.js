/**
 * SQL 注入面门禁（第 112 轮）
 * ============================
 *
 * ## 现状（逐点核实过，2026-12-12）
 *
 * 服务端有 33 处 SQL 模板插值（`literal(`\${...}`)` / `query(`...`)`），全部安全：
 *   · 数值类：插值前经 `Number.isInteger` 边界校验
 *     （cartController quantityNum 1~5000、orderController parseInt 订单行、
 *      productController stockDelta 数值差）
 *   · 字符串类：经 `sequelize.escape()` 显式转义
 *     （orderController revenueStatusSql 的状态值）
 *   · 内部配置：statement_timeout 等非用户输入
 *
 * ## 门禁规则
 *
 * SQL 模板插值表达式里**直接引用 `req.*`** 即红 ——
 * 原始用户输入必须先经校验（转成已验证的局部变量）或 escape，再进 SQL。
 * 这是防回潮门禁：今天安全的 33 处明天不会悄悄变成注入点。
 *
 * ## 用例
 *
 *   SI-1 控制器/服务里 SQL 模板插值无 `req.*` 直接引用
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '../..')

function collect (dir, acc = []) {
  if (!fs.existsSync(dir)) return acc
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'migrations') continue
      collect(full, acc)
    } else if (entry.name.endsWith('.js')) {
      acc.push(full)
    }
  }
  return acc
}

describe('SQL 注入面门禁', () => {
  it('SI-1 SQL 模板插值无 req.* 直接引用', () => {
    const files = [
      ...collect(path.join(ROOT, 'src/server/controllers')),
      ...collect(path.join(ROOT, 'src/server/services'))
    ]
    const findings = []
    for (const file of files) {
      const src = fs.readFileSync(file, 'utf8')
      // 反引号模板里含 ${...req.} 的插值 → 用户输入未经校验直插 SQL
      const re = /(?:literal|query)\s*\(\s*`[^`]*\$\{[^}]*req\.[^}]*\}[^`]*`/g
      let m
      while ((m = re.exec(src)) !== null) {
        const line = src.slice(0, m.index).split('\n').length
        findings.push(`${path.relative(ROOT, file)}:${line}`)
      }
    }
    expect(
      findings.join('\n'),
      'SQL 模板直接插值 req.*（原始用户输入未经验证就进 SQL）：\n' + findings.join('\n')
    ).toBe('')
  })
})
