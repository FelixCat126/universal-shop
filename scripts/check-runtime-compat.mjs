#!/usr/bin/env node
/**
 * 生产依赖的**运行时兼容性**检查
 * ============================
 *
 * 逐个 import 启动必载的生产依赖，任何一个在当前 Node 上炸了 → 非零退出、中止部署。
 *
 * 同时核对 PM2 与 ecosystem.config.cjs 的 Node 运行时配置：
 *   - ecosystem.config.cjs 必须显式 `exec_mode: 'fork'` + 可执行且达标的 `interpreter`：
 *     cluster 模式由 PM2 守护进程 cluster.fork() 派生 worker，**完全忽略 interpreter**；
 *   - `kill_timeout`（若配置）必须大于应用优雅停机上限 15000ms，否则优雅停机未完成就被强杀；
 *   - 线上已存在的 PM2 实例只**如实告警**（不阻断）：exec_mode、pid、`/proc/<pid>/exe` 实际二进制版本。
 *     旧实例若是 cluster_mode / Node 18，正是本次部署要用 delete+start 修掉的状态，在这里硬拦会永远修不了。
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')

const CRITICAL = [
  'express',
  'express-rate-limit',
  'helmet',
  'cors',
  'pg',
  'sequelize',
  'ioredis',
  'file-type',
  'bcrypt',
  'sharp',
  'dotenv',
  'jsonwebtoken',
  'joi',
  'multer',
  'compression',
  'winston',
  'lru-cache'
]

const results = []
for (const name of CRITICAL) {
  try {
    await import(name)
    results.push({ name, ok: true })
  } catch (e) {
    results.push({ name, ok: false, error: String(e?.message || e).split('\n')[0].slice(0, 160) })
  }
}

const failed = results.filter(r => !r.ok)

console.log(`🔧 运行时兼容性检查（Node ${process.version}）`)
for (const r of results) {
  console.log(`   ${r.ok ? '✅' : '❌'} ${r.name}${r.ok ? '' : '  → ' + r.error}`)
}

const runtimeProblems = []
const runtimeWarnings = []

/** 解析 "v22.23.5" 这种版本号 → [major, minor, patch] */
function parseVersion (v) {
  const m = String(v || '').match(/v?(\d+)\.(\d+)\.(\d+)/)
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}

function cmpVersion (a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  }
  return 0
}

const engines = (() => {
  try {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
    return pkg.engines?.node || ''
  } catch {
    return ''
  }
})()
const REQUIRED_NODE = (() => {
  const m = engines.match(/>=\s*(\d+)\.(\d+)\.(\d+)/)
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [20, 9, 0]
})()
const REQUIRED_NODE_TEXT = REQUIRED_NODE.join('.')
const GRACEFUL_SHUTDOWN_MS = 15000

function versionOf (bin) {
  if (!bin || !String(bin).startsWith('/')) return null
  try {
    return execFileSync(bin, ['--version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 15_000
    }).trim()
  } catch {
    return null
  }
}

function hasPm2 () {
  try {
    execFileSync('pm2', ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15_000 })
    return true
  } catch (e) {
    return e?.code !== 'ENOENT'
  }
}

/** 读取线上 PM2 universal-shop 的真实 exec_mode、interpreter 与运行进程二进制 */
function pm2LiveState () {
  if (!hasPm2()) return { status: 'no-pm2' }
  try {
    const raw = execFileSync('pm2', ['jlist'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20_000, maxBuffer: 4 * 1024 * 1024
    })
    const list = JSON.parse(raw)
    const p = (Array.isArray(list) ? list : []).find(x => x && x.name === 'universal-shop')
    if (!p) return { status: 'no-app' }
    const env = p.pm2_env || {}
    const pid = Number(p.pid) || 0
    let actualExe = ''
    if (pid > 0) {
      try {
        actualExe = execFileSync('readlink', ['-f', `/proc/${pid}/exe`], {
          encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 5_000
        }).trim()
      } catch { /* 非 Linux 或 /proc 不可用，退回 ps */ }
      if (!actualExe) {
        try {
          const comm = execFileSync('ps', ['-p', String(pid), '-o', 'comm='], {
            encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 5_000
          }).trim()
          actualExe = comm.split(/\s+/)[0] || ''
        } catch { /* 进程已退出 */ }
      }
    }
    return {
      status: 'ok',
      execMode: String(env.exec_mode || ''),
      interpreter: String(env.exec_interpreter || ''),
      pid,
      actualExe
    }
  } catch (e) {
    return { status: 'error', detail: String(e?.message || e).split('\n')[0].slice(0, 120) }
  }
}

// --- 1) 线上正在跑的 PM2 实例：只如实告警（不能在这里硬拦唯一修得好它的部署） ---
const live = pm2LiveState()
if (live.status === 'no-pm2') {
  console.log('   ⚠️  找不到 pm2 —— 跳过线上 PM2 实例核对（本地打包环境属正常）')
} else if (live.status === 'no-app') {
  console.log('   ⚠️  PM2 里没有 universal-shop —— 跳过线上 PM2 实例核对（首次部署前属正常）')
} else if (live.status !== 'ok') {
  console.log(`   ⚠️  读取 PM2 实例状态失败（${live.detail}）—— 线上实际运行时由部署后健康门禁校验`)
} else {
  const actualVersion = versionOf(live.actualExe)
  const interpVersion = versionOf(live.interpreter)
  console.log(`   ℹ️  PM2 线上实例：exec_mode=${live.execMode || '未知'}，pid=${live.pid || '未知'}，实际二进制=${live.actualExe || '未探测到'}（${actualVersion || '版本未探测'}），exec_interpreter=${live.interpreter || '未配置'}`)
  if (live.execMode !== 'fork_mode') {
    runtimeWarnings.push(
      `线上 universal-shop 当前 exec_mode=${live.execMode || '未知'}（非 fork_mode）：cluster 模式会忽略 interpreter；` +
      'pm2 reload 不会修改 exec_mode，必须由部署脚本 delete + pm2 start（带 exec_mode:fork 的配置）切换（部署后会严格核对 /api/health 的 node 版本）'
    )
  }
  if (live.actualExe && actualVersion && interpVersion && actualVersion !== interpVersion) {
    runtimeWarnings.push(
      `PM2 显示的 exec_interpreter 是 ${interpVersion}，但运行进程二进制实际是 ${live.actualExe}（${actualVersion}）——` +
      '这正是 cluster 模式忽略 interpreter 的典型假象，不能只看 pm2 describe 的 interpreter'
    )
  }
  if (live.execMode === 'fork_mode' && live.actualExe && !actualVersion) {
    runtimeWarnings.push(`未能探测到线上进程实际二进制（${live.actualExe}）的 Node 版本，请在部署后核对 /api/health 的 node 字段`)
  }
  if (actualVersion && cmpVersion(parseVersion(actualVersion), REQUIRED_NODE) < 0) {
    runtimeWarnings.push(
      `线上 universal-shop 进程实际运行在 Node ${actualVersion}（低于要求 ${REQUIRED_NODE_TEXT}）——` +
      '这是本次部署要纠正的旧状态；部署脚本会切到 fork + 指定 interpreter，并在部署后以健康门禁确认 node 版本'
    )
  }
}

// --- 2) 发布产物 ecosystem.config.cjs：这次要启动的配置，不合格直接阻断 ---
let ecosystemChecked = false
try {
  const require = createRequire(import.meta.url)
  const candidates = [
    path.join(ROOT, 'ecosystem.config.cjs'),
    path.join(process.cwd(), 'ecosystem.config.cjs')
  ]
  const cfgPath = candidates.find(p => {
    try {
      return readFileSync(p, 'utf8').length > 0
    } catch {
      return false
    }
  })
  if (cfgPath) {
    ecosystemChecked = true
    const cfg = require(cfgPath)
    const app = (cfg?.apps || [])[0]
    const interp = app?.interpreter
    if (!interp) {
      runtimeProblems.push(
        'ecosystem.config.cjs 没有 interpreter 字段 —— PM2 会用**它自己那个 node** 启动应用，' +
        '可能把服务重启到不兼容的 node（如系统 Node 18，而本项目要求 ' + REQUIRED_NODE_TEXT + '）'
      )
      console.log('   ❌ ecosystem.config.cjs 没有 interpreter 字段')
    } else {
      const iv = versionOf(interp)
      if (!iv) {
        runtimeProblems.push(
          'ecosystem.config.cjs 的 interpreter 不可用：' + interp +
          '（文件不存在或不可执行）—— 部署后应用起不来'
        )
        console.log('   ❌ ecosystem.config.cjs 的 interpreter 不可用：' + interp)
      } else {
        const v = parseVersion(iv)
        console.log('   ✅ ecosystem.config.cjs 的 interpreter：' + interp + '（' + iv + '）')
        if (v && cmpVersion(v, REQUIRED_NODE) < 0) {
          runtimeProblems.push(
            'ecosystem.config.cjs 的 interpreter 是 ' + iv + '，低于要求的 ' + REQUIRED_NODE_TEXT +
            '（sharp@0.35.5 要求 Node >=20.9）—— 应用会启动即崩'
          )
        }
      }
    }
    if (app?.exec_mode !== 'fork') {
      runtimeProblems.push(
        `ecosystem.config.cjs 的 exec_mode 必须是 'fork'（当前为 ${JSON.stringify(app?.exec_mode ?? null)}）——` +
        'cluster 模式由 PM2 守护进程 cluster.fork() 派生 worker，会忽略 interpreter，写了 Node 22 也会拿 PM2 的 Node 跑'
      )
      console.log(`   ❌ ecosystem.config.cjs 的 exec_mode 不是 'fork'：${app?.exec_mode}`)
    } else {
      console.log('   ✅ ecosystem.config.cjs 的 exec_mode：fork')
    }
    if (app?.kill_timeout !== undefined && Number(app.kill_timeout) <= GRACEFUL_SHUTDOWN_MS) {
      runtimeProblems.push(
        `ecosystem.config.cjs 的 kill_timeout=${app.kill_timeout} 必须大于应用优雅停机上限 ${GRACEFUL_SHUTDOWN_MS}ms，否则优雅停机未完成就被 PM2 强杀`
      )
    }
  }
} catch (e) {
  console.log('   ⚠️  读 ecosystem.config.cjs 失败（跳过配置核对）：' + String(e?.message || e).split('\n')[0].slice(0, 120))
}
if (!ecosystemChecked) {
  console.log('   ⚠️  找不到 ecosystem.config.cjs（本地仓库里没有，它由 package.sh 生成）—— 跳过配置核对')
}

if (failed.length) {
  console.log('')
  console.error(`❌ ${failed.length} 个依赖在当前 Node（${process.version}）上无法加载：${failed.map(f => f.name).join(', ')}`)
  console.error('   → 部署应当中止：服务会保持旧版本依赖继续运行，不做无谓的重启风暴')
  process.exit(1)
}

if (runtimeProblems.length) {
  console.log('')
  console.error('❌ 运行时配置有问题（部署应当中止）：')
  for (const p of runtimeProblems) console.error('  - ' + p)
  process.exit(1)
}

if (runtimeWarnings.length) {
  console.log('')
  console.warn('⚠️  运行时提醒（不阻断部署）：')
  for (const w of runtimeWarnings) console.warn('  - ' + w)
}

console.log('')
console.log('✅ 全部生产依赖在当前 Node 上可加载')
process.exit(0)
