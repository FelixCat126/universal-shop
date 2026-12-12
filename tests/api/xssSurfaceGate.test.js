/**
 * XSS 渲染面门禁（第 110 轮）
 * ============================
 *
 * ## 为什么要有
 *
 * 前端当前**完全没有**危险渲染原语：
 *   · v-html 零使用（Vue 模板默认转义，v-html 会绕过它）
 *   · innerHTML 赋值零使用
 *   · eval 零使用（服务端仅有的 Redis Lua eval 用静态脚本 + ARGV 传参）
 *
 * 这三类原语一旦被引入（哪怕"只是这一次"），用户可控内容就有了
 * 绕过转义的通道 —— 而且很难在 review 里注意到。
 * 本门禁让"引入危险原语"直接红。
 *
 * ## 用例
 *
 *   XS-1 前端无 v-html
 *   XS-2 前端无 innerHTML 赋值
 *   XS-3 服务端 Redis eval 只用静态脚本（无模板插值）
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '../..')

/** 递归收集文件 */
function collect (dir, exts, acc = []) {
  if (!fs.existsSync(dir)) return acc
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue
      collect(full, exts, acc)
    } else if (exts.some((e) => entry.name.endsWith(e))) {
      acc.push(full)
    }
  }
  return acc
}

const rel = (p) => path.relative(ROOT, p)

describe('XSS 渲染面门禁', () => {
  it('XS-1/XS-2 前端无 v-html、无 innerHTML 赋值', () => {
    const files = [
      ...collect(path.join(ROOT, 'src/portal'), ['.vue', '.js']),
      ...collect(path.join(ROOT, 'src/partner'), ['.vue', '.js']),
      ...collect(path.join(ROOT, 'src/admin'), ['.vue', '.js'])
    ]
    const findings = []
    for (const file of files) {
      const src = fs.readFileSync(file, 'utf8')
      if (/v-html/.test(src)) findings.push(`${rel(file)}: 使用了 v-html`)
      if (/\.innerHTML\s*=/.test(src)) findings.push(`${rel(file)}: innerHTML 赋值`)
    }
    expect(
      findings.join('\n'),
      '前端引入了危险渲染原语（用户可控内容可绕过转义）：\n' + findings.join('\n')
    ).toBe('')
  })

  it('XS-3 服务端 Redis eval 只用静态脚本', () => {
    const file = path.join(ROOT, 'src/server/utils/sharedState.js')
    const src = fs.readFileSync(file, 'utf8')
    // 每个 .eval( 的第一个参数必须是**全大写常量标识符**（静态 LUA 脚本名），
    // 值一律走 ARGV 传参 —— 不能是模板字符串/拼接（Lua 注入面）
    const calls = [...src.matchAll(/\.eval\(\s*([^,)]{1,60})/g)].map((m) => m[1].trim())
    expect(calls.length, '应至少存在 SETNX/INCREMENT 两处 eval').toBeGreaterThanOrEqual(2)
    const bad = calls.filter((c) => !/^[A-Z][A-Z_0-9]*$/.test(c))
    expect(
      bad.join('\n'),
      'Redis eval 的脚本参数不是静态常量（可能被注入 Lua）：\n' + bad.join('\n')
    ).toBe('')
  })
})
