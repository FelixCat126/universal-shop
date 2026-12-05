#!/usr/bin/env node

/**
 * 检查前端构建产物是否比**前端源码**新（防止部署/测试用旧包）
 * ==============================================================
 *
 * ## 为什么需要
 *
 * 改完 src/ 却忘了 `npm run build:all` —— 部署上去的是**上一次**的产物，
 * 功能"没生效"，而且很难第一时间联想到是构建没跑。
 *
 * ## 第 84 轮修的两个粒度问题（都踩过）
 *
 * 1. **不能把后端源码算进来**：旧实现扫整个 `src/`，于是改一行
 *    `src/server/seeds/index.js` 也会判成"产物过期"，把部署拦下
 *    （后端代码根本不进 dist）。现在只扫三个 SPA + 前端共享目录。
 * 2. **按 SPA 分别比**：旧实现拿"全局最新源码"比"全局最新产物" ——
 *    只改 portal、但 admin 恰好刚构建过，就会误判成"全部新鲜"。
 *    现在每个 SPA 各比各的（共享目录改动则三个都算过期）。
 *
 * 用法：
 *   node scripts/check-build-fresh.mjs          # 有过期则退出码 1
 *   node scripts/check-build-fresh.mjs --quiet  # 只在失败时输出
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const QUIET = process.argv.includes('--quiet')

/** 三个 SPA：各自的源码目录与产物目录 */
const SPAS = [
  { name: 'portal', src: ['src/portal'], dist: 'dist/portal' },
  { name: 'admin', src: ['src/admin'], dist: 'dist/admin' },
  { name: 'partner', src: ['src/partner'], dist: 'dist/partner' }
]

/**
 * 前端共享源码：任一改动，三个 SPA 都要重建。
 * ⚠️ 刻意**不包含** `src/server`（后端代码不进 dist）。
 */
const SHARED_SRC = ['src/utils', 'src/shared']

const SRC_FILTER = (name) => /\.(js|vue|css|scss)$/.test(name)
const DIST_FILTER = (name) => /\.(js|css|html)$/.test(name)

/** 递归收集文件与最新修改时间 */
function scan (dir, filter, acc = { files: 0, newest: 0, newestPath: '' }) {
  let entries = []
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return acc
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      scan(full, filter, acc)
    } else if (entry.isFile() && (!filter || filter(entry.name))) {
      const st = fs.statSync(full)
      acc.files++
      if (st.mtimeMs > acc.newest) {
        acc.newest = st.mtimeMs
        acc.newestPath = path.relative(ROOT, full)
      }
    }
  }
  return acc
}

function newestOf (dirs, filter) {
  let acc = { files: 0, newest: 0, newestPath: '' }
  for (const d of dirs) acc = scan(path.join(ROOT, d), filter, acc)
  return acc
}

const shared = newestOf(SHARED_SRC, SRC_FILTER)
const stale = []
const missing = []

for (const spa of SPAS) {
  const src = newestOf([...spa.src, ...SHARED_SRC], SRC_FILTER)
  const dist = newestOf([spa.dist], DIST_FILTER)
  if (src.files === 0) continue
  if (dist.files === 0) {
    missing.push(spa.name + '（' + spa.dist + ' 为空）')
    continue
  }
  if (src.newest > dist.newest) {
    stale.push({
      spa: spa.name,
      src: src.newestPath,
      srcNewest: src.newest,
      dist: dist.newestPath,
      distNewest: dist.newest
    })
  }
}

if (missing.length) {
  console.error('❌ 没有找到构建产物 —— 先跑 npm run build:all：')
  for (const m of missing) console.error('   - ' + m)
  process.exit(1)
}

if (stale.length) {
  if (!QUIET) {
    console.error('❌ 构建产物比前端源码旧 —— 部署/测试用的会是上一次的包！')
    for (const s of stale) {
      console.error('   [' + s.spa + '] 最新源码：' + s.src)
      console.error('   [' + s.spa + '] 旧产物：  ' + s.dist)
    }
    console.error('   请先执行：npm run build:all')
  }
  process.exit(1)
}

if (!QUIET) {
  const sharedNote = shared.files ? '（含共享目录 ' + SHARED_SRC.join(' / ') + '）' : ''
  console.log('✅ 三个 SPA 的构建产物都是最新的' + sharedNote)
}
