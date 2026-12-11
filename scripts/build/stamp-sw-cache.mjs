#!/usr/bin/env node
/**
 * 构建后给 Service Worker 的缓存名盖**构建版本戳**（第 104 轮）
 * ==========================================================
 *
 * ## 为什么需要
 *
 * `src/portal/public/sw.js` 的 cache-first 只对 `/portal/assets/*`
 * （文件名带内容哈希）生效 —— 资源本身不会陈旧。但 `CACHE_NAME`
 * 原来是**写死的 `v1`**：cache-first 会把**每个历史版本**的哈希资源
 * 都留在用户机器上（每次部署约 300KB，几十次部署 ≈ 15MB，只增不减）。
 *
 * activate 里已经有「删掉 !== 当前缓存名」的清理逻辑 ——
 * 所以只要让缓存名**随部署变**，旧缓存就会自动清掉，不需要额外代码。
 *
 * ## 怎么做
 *
 * vite 对 `public/` 目录是**原样拷贝**（不走转换管线），
 * 所以在 build:portal 之后跑这个小脚本，把写死的 v1
 * 替换成 `v1-<构建时间戳>`。
 *
 * ## 用法
 *
 *   node scripts/build/stamp-sw-cache.mjs                # 用当前时间戳
 *   node scripts/build/stamp-sw-cache.mjs 1733913600000  # 显式指定（测试用）
 *
 * 找不到 dist/portal/sw.js 时**以非零退出**——构建管线要能感知失败。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const SW_FILE = path.join(ROOT, 'dist/portal/sw.js')

/**
 * 给 sw.js 内容盖缓存版本戳。
 * @param {string} content sw.js 的当前内容
 * @param {string|number} buildId 构建标识（时间戳）
 * @returns {string} 盖章后的内容（未找到 CACHE_NAME 时原样返回）
 */
export function stampSwCache (content, buildId) {
  /**
   * 可重复盖章：匹配裸 v1 **或** 上一枚构建戳。
   * （vite build 每次都会把 public/sw.js 原样拷贝回 dist ——
   *   所以重构建后 dist 里永远是裸 v1；但脚本自身要求可重复执行，
   *   直接对已盖章的文件重跑也不能静默失败。）
   */
  return content.replace(
    /const CACHE_NAME = 'universal-shop-portal-v1(?:-[0-9]+)?'/,
    `const CACHE_NAME = 'universal-shop-portal-v1-${buildId}'`
  )
}

export function main () {
  if (!fs.existsSync(SW_FILE)) {
    console.error(`❌ 找不到 ${SW_FILE} —— 请先执行 vite build（本脚本必须在 build:portal 之后跑）`)
    process.exit(1)
  }
  const original = fs.readFileSync(SW_FILE, 'utf8')
  const buildId = process.argv[2] || String(Date.now())
  const stamped = stampSwCache(original, buildId)

  if (stamped === original) {
    console.error('❌ 未找到 CACHE_NAME 常量 —— sw.js 的结构变了，请同步更新本脚本')
    process.exit(1)
  }

  fs.writeFileSync(SW_FILE, stamped)
  console.log(`✅ sw.js 缓存名已盖构建戳：universal-shop-portal-v1-${buildId}`)
}

const isCli = process.argv[1] && process.argv[1].endsWith('stamp-sw-cache.mjs')
if (isCli) main()
