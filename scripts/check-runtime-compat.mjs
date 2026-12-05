#!/usr/bin/env node
/**
 * 生产依赖的**运行时兼容性**检查
 * ============================
 *
 * ## 为什么需要这个脚本
 *
 * 第 41 轮升级依赖时踩过一次：把 file-type 从 21 升到 22，
 * 它依赖的 strtok3 用了 Node 20+ 才支持的正则标志（`/v`），
 * 而生产是 **Node 18.20.8** → 服务**启动即崩**，PM2 反复重启（200+ 次），
 * 直到人工发现才停下。
 *
 * 根因：**依赖能不能在当前 Node 上跑，只有 import 一下才知道**，
 * 而 `npm install` 不做任何这种检查 —— 它只管把包装上。
 *
 * 这个脚本在部署流程里（npm install 之后、重启服务之前）跑：
 * 逐个 import 生产依赖，任何一个在当前 Node 上炸了 → 立刻失败并中止部署，
 * **服务保持原样继续跑**（旧版本依赖还在 node_modules 里）。
 *
 * ## 用法
 *
 *   node scripts/check-runtime-compat.mjs
 *
 * 退出码：0 = 全部可加载；1 = 有不兼容（部署应中止）
 *
 * ## 第 85 轮补：PM2 运行时核对（M5）
 *
 * 上面那一圈检查的是**跑这个脚本的 node**（部署 shell 的 node）。
 * 但服务真正跑在哪个 node 上，取决于 **PM2 的 interpreter** ——
 * 以前 ecosystem.config.cjs 里**没有** interpreter 字段，
 * PM2 就会用**它自己那个 node** 启动应用；
 * 而 deploy-on-server.sh 每次都 `pm2 reload ecosystem.config.cjs`，
 * reload 会**重新应用**这份配置 → 应用的运行时被悄悄换成 PM2 的 node。
 *
 * 后果（同一台机器上同时装着 Node 18 和 Node 22 时）：
 *   PM2 装在系统 Node 18 下 → reload 后应用被重启到 Node 18
 *   → sharp@0.35.5（要求 Node >=20.9）**启动即崩**
 *   → 健康检查红 → 自动回滚 → 旧版本同样崩 → **死循环**。
 *
 * 而这个脚本原来只看部署 shell 的 node，**检不出这个错配**。
 * 现在补上对 `pm2 describe universal-shop` 的 exec_interpreter 的核对，
 * 并且核对**发布产物里 ecosystem.config.cjs 的 interpreter**（那才是 reload 之后真正生效的）。
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')

/**
 * 必须逐个 import 的生产依赖。
 * 挑的是"启动时一定会被加载"的那些 —— 它们炸了，服务根本起不来。
 */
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
    // 直接 import 包名：Node 会按包的 exports/main 解析入口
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

/* ---------------------------------------------------------------------------
 * 第 85 轮：PM2 运行时核对（M5）
 * ------------------------------------------------------------------------- */
const runtimeProblems = []
const runtimeWarnings = []

const ANSI = /\u001b\[[0-9;]*m/g

/** 解析 "v22.23.5" 这种版本号 → [major, minor, patch] */
function parseVersion (v) {
  const m = String(v || '').match(/v?(\d+)\.(\d+)\.(\d+)/)
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}

/** a < b → -1；a > b → 1；相等 → 0 */
function cmpVersion (a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  }
  return 0
}

/** package.json 的 engines.node → 最低版本要求 */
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

/** 跑一次命令拿版本号；拿不到返回 null */
function versionOf (bin) {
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

/** pm2 在不在 */
function hasPm2 () {
  try {
    execFileSync('pm2', ['--version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 15_000
    })
    return true
  } catch (e) {
    // ENOENT = 根本没装 pm2；其它错误（daemon 没起等）算"装了但用不了"
    return e?.code !== 'ENOENT'
  }
}

/** pm2 describe universal-shop → exec_interpreter 路径 */
function pm2Interpreter () {
  if (!hasPm2()) return { status: 'no-pm2' }
  let out
  try {
    out = execFileSync('pm2', ['describe', 'universal-shop'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 20_000,
      maxBuffer: 4 * 1024 * 1024
    })
  } catch (e) {
    return { status: 'no-app', detail: String(e?.stderr || e?.message || '').split('\n')[0].slice(0, 160) }
  }
  const m = String(out).replace(ANSI, '').match(/exec interpreter path:\s*(.+)/i)
  if (!m) return { status: 'unparsed' }
  return { status: 'ok', interpreter: m[1].trim() }
}

// --- 1) 线上正在跑的 PM2 应用用哪个 node ---
const pm2Info = pm2Interpreter()
let pm2Line = ''
if (pm2Info.status === 'no-pm2') {
  pm2Line = '⚠️  找不到 pm2 —— 没法核对 PM2 里 universal-shop 实际用的 node'
  console.log('   ' + pm2Line)
  console.log('      本机不是由 PM2 托管，或 pm2 不在 PATH；')
  console.log('      如果服务本该由 PM2 托管，请手工确认：pm2 describe universal-shop')
} else if (pm2Info.status === 'no-app') {
  pm2Line = '⚠️  PM2 里没有 universal-shop 这个应用 —— 跳过线上运行时核对'
  console.log('   ' + pm2Line)
  console.log('      首次部署前属正常；若服务本该由 PM2 托管，请检查 pm2 status')
} else if (pm2Info.status === 'unparsed') {
  pm2Line = '⚠️  解析不了 pm2 describe 的输出 —— 跳过线上运行时核对'
  console.log('   ' + pm2Line)
  console.log('      请手工核对：pm2 describe universal-shop')
} else {
  const interpVersion = versionOf(pm2Info.interpreter)
  if (!interpVersion) {
    runtimeProblems.push(
      'PM2 里 universal-shop 的 interpreter 不可用：' + pm2Info.interpreter +
      '（文件不存在或不可执行）—— 服务现在就是起不来的状态'
    )
    pm2Line = '❌ PM2 里的 universal-shop interpreter 不可用：' + pm2Info.interpreter
  } else {
    const v = parseVersion(interpVersion)
    const cur = parseVersion(process.version)
    pm2Line = 'PM2 里的 universal-shop 用的是 ' + interpVersion + '（interpreter=' + pm2Info.interpreter + '）'
    if (v && cmpVersion(v, REQUIRED_NODE) < 0) {
      // ⚠️ 只告警，不阻断：
      //    线上这个旧状态**正是本次部署要纠正的**（新的 ecosystem.config.cjs 写死了 interpreter），
      //    在这里 fail 会把"唯一能修好它的这次部署"拦下来 → 应用永远崩在旧 runtime 上。
      runtimeWarnings.push(
        'PM2 里的 universal-shop 跑在 ' + interpVersion + '（低于要求的 ' + REQUIRED_NODE_TEXT +
        '）—— 旧的线上状态；本次 pm2 reload 会按 ecosystem.config.cjs 纠正，若 reload 后仍不符请立刻手工核对'
      )
    } else if (cur && v && cur.join('.') !== v.join('.')) {
      runtimeWarnings.push(
        'PM2 里的 universal-shop 用 Node ' + interpVersion + '，本次部署用的是 Node ' + process.version +
        ' —— 两者不一致；reload 后会按 ecosystem.config.cjs 的 interpreter 统一'
      )
    }
  }
  console.log('   ' + pm2Line)
}

// --- 2) 发布产物里 ecosystem.config.cjs 的 interpreter（reload 后真正生效的那个） ---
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
        'reload 后可能把服务重启到不兼容的 node（如系统 Node 18，而本项目要求 ' + REQUIRED_NODE_TEXT + '）'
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
  }
} catch (e) {
  // 读不到配置不算失败（本地仓库里本来就没有，它由 package.sh 生成）
  console.log('   ⚠️  读 ecosystem.config.cjs 失败（跳过配置核对）：' + String(e?.message || e).split('\n')[0].slice(0, 120))
}
if (!ecosystemChecked) {
  console.log('   ⚠️  找不到 ecosystem.config.cjs（本地仓库里没有，它由 package.sh 生成）—— 跳过配置核对')
}

if (failed.length) {
  console.log('')
  console.error(`❌ ${failed.length} 个依赖在当前 Node（${process.version}）上无法加载：${failed.map(f => f.name).join(', ')}`)
  console.error('   → 这些版本与当前 Node 不兼容（常见原因：用了新 Node 才支持的正则/语法）')
  console.error('   → 请降级这些包，或先升级 Node 后再升依赖')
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
