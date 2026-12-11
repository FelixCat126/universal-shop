/**
 * SW 缓存版本戳（第 104 轮）
 * ==========================
 *
 * ## 为什么要有
 *
 * Service Worker 对 `/portal/assets/*` 做 cache-first（文件名带内容哈希，
 * 资源本身不会陈旧），但 `CACHE_NAME` 原来写死 `v1` ——
 * 每次部署的历史哈希资源都留在用户机器上（每次约 300KB，只增不减）。
 *
 * activate 里已有「删除 !== 当前缓存名」的清理逻辑，
 * 所以只要缓存名**随部署变**，旧缓存自动清掉。
 *
 * ## 用例
 *
 *   SWC-1 裸 v1 会被盖上构建戳
 *   SWC-2 已盖章的文件能**重复盖章**（重构建必须能更新戳）
 *   SWC-3 结构变了（找不到常量）→ 原样返回，由 CLI 以非零退出报错
 *   SWC-4 build:portal 已接线（脚本必须在 vite build 之后跑）
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { stampSwCache } from '../../scripts/build/stamp-sw-cache.mjs'

const ROOT = path.resolve(__dirname, '../..')

describe('SW 缓存版本戳', () => {
  it('SWC-1 裸 v1 → 盖上构建戳', () => {
    const out = stampSwCache("const CACHE_NAME = 'universal-shop-portal-v1'", 1733913600000)
    expect(out).toContain("universal-shop-portal-v1-1733913600000")
  })

  it('SWC-2 已盖章的文件可重复盖章（重构建必须能更新戳）', () => {
    const stamped = "const CACHE_NAME = 'universal-shop-portal-v1-1733913600000'"
    const out = stampSwCache(stamped, 1797004000000)
    expect(out).toContain("universal-shop-portal-v1-1797004000000")
    expect(out).not.toContain('1733913600000')
  })

  it('SWC-3 结构变了 → 原样返回（CLI 端以非零退出报错）', () => {
    expect(stampSwCache('const OTHER = 1', 123)).toBe('const OTHER = 1')
  })

  it('SWC-4 build:portal 已接线盖章脚本', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
    expect(
      pkg.scripts['build:portal'],
      'build:portal 必须在 vite build 之后跑盖章脚本，否则 SW 缓存退回写死 v1（无限增长）'
    ).toContain('stamp-sw-cache.mjs')
  })
})
