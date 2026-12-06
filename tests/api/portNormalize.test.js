/**
 * 端口归一化（utils/port.js）
 * ==========================
 *
 * PN-1 没配 PORT → fallback 3000（数字）
 * PN-2 PORT 是字符串 '3000' → 数字 3000（生产就是这个形态）
 * PN-3 非法值（'abc' / 负数 / 超过 65535 / 小数）→ fallback，不抛错
 * PN-4 PORT='0' 保留（Node 里 0 = 由系统分配空闲端口）
 * PN-5 /api/health 与 /readyz 的 port 字段在**任何**环境都必须是 number
 * PN-6 app.js 的 PORT 必须走 resolvePort（不许改回 process.env.PORT || 3000）
 */
import { describe, it, expect } from 'vitest'
import request from 'supertest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolvePort } from '@server/utils/port.js'
import app from '@server/app.js'

describe('端口归一化', () => {
  it('PN-1 没配 PORT → 3000', () => {
    expect(resolvePort(undefined)).toBe(3000)
    expect(resolvePort(null)).toBe(3000)
    expect(resolvePort('')).toBe(3000)
  })

  it('PN-2 字符串端口 → 数字', () => {
    expect(resolvePort('3000')).toBe(3000)
    expect(resolvePort('8080')).toBe(8080)
    expect(resolvePort(3000)).toBe(3000)
  })

  it('PN-3 非法值 → fallback（不抛错）', () => {
    expect(resolvePort('abc')).toBe(3000)
    expect(resolvePort('-1')).toBe(3000)
    expect(resolvePort('70000')).toBe(3000)
    expect(resolvePort('80.5')).toBe(80) // parseInt 取整，仍是合法端口
    expect(resolvePort('abc', 4000)).toBe(4000)
  })

  it('PN-4 PORT=0 保留（系统分配空闲端口）', () => {
    expect(resolvePort('0')).toBe(0)
    expect(resolvePort(0)).toBe(0)
  })

  it('PN-5 /api/health 与 /readyz 的 port 必须是 number', async () => {
    const health = await request(app).get('/api/health')
    expect(health.status).toBe(200)
    expect(typeof health.body.port, '/api/health 的 port 必须是 number').toBe('number')

    const ready = await request(app).get('/readyz')
    expect(ready.status).toBe(200)
    expect(typeof ready.body.port, '/readyz 的 port 必须是 number').toBe('number')
  }, 30000)

  it('PN-6 app.js 的 PORT 必须走 resolvePort（不许改回 process.env.PORT || 3000）', () => {
    // 单元测试跑在没有 PORT 的环境里，PN-5 抓不到"生产是字符串"这种形态；
    // 这条从源码上钉住：谁把 PORT 改回环境变量直取，谁就会让生产的 port 变回 string。
    const appPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../src/server/app.js')
    const src = fs.readFileSync(appPath, 'utf8')
    expect(src).toMatch(/const PORT = resolvePort\(process\.env\.PORT\)/)
    expect(src, '不许出现 process.env.PORT || 3000 这种未归一的写法')
      .not.toMatch(/process\.env\.PORT\s*\|\|/)
  })
})
