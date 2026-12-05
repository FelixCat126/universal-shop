#!/usr/bin/env node
/**
 * 弱口令扫描（第 72 轮）
 * ========================
 *
 * ## 为什么需要
 *
 * 数据不变量里有一条「账号不得仍在使用**默认口令**」——
 * 但它只查"系统出厂密码"，**查不到用户自己设的弱口令**。
 *
 * 第 72 轮上线前的体检就撞上了这个缺口：
 *
 * ```
 * 合作方 test  → 密码 123456，且从未改密（可被接管后用该合作方的折扣下单）
 * 合作方 test1 → 密码 123456，0 单 0 地址（闲置账号）
 * 用户 +66646890729 → 密码 123456
 * 用户 +66646980563 → 密码 123456
 * ```
 *
 * 三个口令都是 `123456`。而生产短信通道未开 →
 * 客户**连自助重置都做不到**（忘记密码返回 503），只能靠运营手工重置。
 *
 * ## 它做什么（只读）
 *
 * 把候选口令逐个与库里的 bcrypt hash **离线比对**（不登录、不改状态、不输出 hash）。
 *
 * 候选表小而准（只放**真实被用过的**弱口令，不是通用字典）——
 * 通用字典在本项目里没有意义（口令是运营/客户自己设的）。
 *
 * ## 用法
 *
 *   node scripts/security/weak-password-scan.mjs
 *   node scripts/security/weak-password-scan.mjs --json
 *
 * 退出码：0 = 没命中；1 = 有账号用了弱口令
 *
 * ## 并发（第 86 轮：降开销）
 *
 * bcrypt 比对是 **CPU 密集**的（cost 10，每次 60~100ms）：
 * 候选 12 个 × 账号 N 个 ≈ **每秒 1 个账号** —— 账号涨上去，墙钟时间线性涨，
 * 巡检那边按账号数给的超时预算也扛不住。
 *
 * `bcrypt.compare` 本身是**异步**的（原生模块把活派给 libuv 线程池），
 * 所以**账号之间可以并发**：一次比 N 个账号，墙钟时间降到约 1/N。
 *
 * 不变的东西（**结果必须与并发前完全一致**）：
 *   · 账号集合、候选表 —— 一个字没改；
 *   · 判定口径 —— 仍是「候选逐个试，命中第一个就停」；
 *   · 账号**内部**仍是串行试候选（候选顺序决定报哪一个口令，并发试会不稳定）；
 *   · 输出结构与字段名 —— `{ scanned, hits: [{kind, account, password, mustReset}] }`；
 *   · 输出**顺序** —— 仍按账号在库里的顺序（不是完成顺序），便于人工比对与回归。
 *
 * 并发数：默认 8（`DEFAULT_CONCURRENCY`），可用环境变量 `WEAK_SCAN_CONCURRENCY` 调。
 * 另注：libuv 线程池默认只有 4 个线程 —— 不把池子调大，并发开再高也只是排队。
 * 想超过 4 路并行，要在**启动进程前**设好 `UV_THREADPOOL_SIZE`（见下方 ensureThreadpoolSize）。
 *
 * ## 处置
 *
 * 命中后**不要**直接改密码（客户会被锁在门外、而短信通道又不通）→
 * 用管理端的「重置密码」把账号置为"必须改密"，再**人工通知**账号持有人。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import dotenv from 'dotenv'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '../..')

dotenv.config({ path: path.join(ROOT, '.env') })

/**
 * 候选口令表。
 *
 * 刻意**短**：只放"这套系统里真的有人用过"的（2026-11-29 体检实测命中 123456）。
 * 放通用字典只会拖慢扫描（每次 bcrypt 比对 ~100ms）且几乎不会命中。
 */
export const CANDIDATES = [
  '123456',
  '888888',
  '666666',
  '111111',
  '000000',
  '12345678',
  '123123',
  'abc123',
  'admin123',
  'password',
  'Aa123456',
  'Aa@123456'
]

/** 默认同时比对的账号数 */
export const DEFAULT_CONCURRENCY = 8

/** 并发数的环境变量名 */
export const CONCURRENCY_ENV = 'WEAK_SCAN_CONCURRENCY'

/**
 * 要并发比对几个账号。
 *
 * 优先级：显式传入 > 环境变量 WEAK_SCAN_CONCURRENCY > 默认 8。
 * 非法值（0 / 负数 / 非数字）→ 退回默认（不报错）：扫描器要的是"能跑完"。
 */
export function resolveConcurrency (explicit) {
  const pick = (raw) => {
    const n = Number(String(raw).trim())
    if (Number.isFinite(n) && n > 0) return Math.floor(n)
    return null
  }
  if (explicit !== undefined && explicit !== null && String(explicit).trim() !== '') {
    const n = pick(explicit)
    if (n) return n
  }
  const raw = process.env?.[CONCURRENCY_ENV]
  if (raw !== undefined && String(raw).trim() !== '') {
    const n = pick(raw)
    if (n) return n
    console.warn(`⚠️  ${CONCURRENCY_ENV}=${raw} 不是正整数 —— 用默认值 ${DEFAULT_CONCURRENCY}`)
  }
  return DEFAULT_CONCURRENCY
}

/**
 * 把 libuv 线程池调大（并发要真的并行，线程池不能只有 4 个线程）。
 *
 * bcrypt 是原生模块，异步比对走的是 libuv 线程池 ——
 * 池子默认只有 4 个线程，并发开 8 也只是排队，不会更快。
 *
 * ⚠️ **在进程内设置通常来不及**（实测过）：
 *    libuv 在**第一次用到线程池**时就按 UV_THREADPOOL_SIZE 定大小，
 *    而 ESM 加载器读源文件就已经用到线程池 → 等本模块的代码跑起来，
 *    池子早就按默认的 4 个建好了。
 *    实测（本机 21 个账号 × 12 个候选）：
 *      模块内设置            → 有效并行 3.8 路，耗时 8477ms → 2215ms（3.8 倍）
 *      **进程启动前**设好变量 → 有效并行 8 路，耗时 8554ms → 1152ms（7.4 倍）
 *    → 想超过 4 路并行，必须由**调用方在启动进程前**设好 UV_THREADPOOL_SIZE
 *      （systemd unit 的 Environment= / 父进程环境）。
 *
 * 这里仍然设一次：某些加载路径（CommonJS 入口、--eval）下能生效；
 * 设了也无害（只是个环境变量）。
 */
export function ensureThreadpoolSize (concurrency) {
  const want = Number(concurrency)
  if (!Number.isFinite(want) || want <= 4) return
  const current = Number(process.env?.UV_THREADPOOL_SIZE || 0)
  if (!Number.isFinite(current) || current < want) {
    process.env.UV_THREADPOOL_SIZE = String(want)
  }
}

// 尽早定线程池大小（模块加载时还没跑过 bcrypt，也没有动态 import）
ensureThreadpoolSize(resolveConcurrency())

/**
 * 把 sequelize.query 的返回**归一化**成行数组。
 *
 * 为什么不能直接 `const [rows] = await query(...)`：
 * sequelize 的行形状**不稳定**（业务查询返回行对象数组，
 * 某些路径返回 [rows, metadata] 或 {rows}）——
 * 仓库里的 scripts/backup-db.mjs 早就记过这个坑（"行形状不稳定"）。
 * 所以这里不假设形状，三种都认。
 */
export function asRows (result) {
  if (!result) return []
  if (Array.isArray(result)) {
    if (result.length && Array.isArray(result[0])) return result[0]
    if (result.length && result[0] && typeof result[0] === 'object' && 'rows' in result[0]) {
      return asRows(result[0].rows)
    }
    return result
  }
  if (typeof result === 'object' && Array.isArray(result.rows)) return result.rows
  return []
}

/**
 * 比对一个账号：候选**按顺序**试，命中第一个就停。
 *
 * @returns {Promise<{kind:string, account:string, password:string, mustReset:boolean}|null>}
 */
async function checkOneAccount (bcrypt, acc, candidates) {
  if (!acc?.hash) return null
  for (const c of candidates) {
    let ok = false
    try {
      ok = await bcrypt.compare(c, acc.hash)
    } catch {
      ok = false
    }
    if (ok) {
      return {
        kind: acc.kind,
        account: acc.account,
        password: c,
        mustReset: !!acc.mustReset
      }
      // 一个账号只报第一个命中的（候选顺序决定报哪一个）
    }
  }
  return null
}

/**
 * 在一批账号里找出用了弱口令的。
 *
 * ## 并发
 *
 * 账号之间**并发**比对（bcrypt.compare 是异步的，走 libuv 线程池），
 * 账号**内部**仍然串行试候选。
 *
 * 为什么账号内部不并发：候选顺序**决定报哪一个口令**（第一个命中的那个）。
 * 并发试候选时，若两个候选同时命中，报哪一个就变成"看谁先回来"——
 * 结果不稳定，回归比对就失去意义了。
 *
 * ## 输出顺序
 *
 * 结果按**账号在入参里的顺序**返回（不是完成顺序）——
 * 并发完成顺序是乱的，直接 push 会让输出每次都不一样。
 *
 * @param {Array<{kind:string, id:number, account:string, hash:string, mustReset:boolean}>} accounts
 * @param {string[]} [candidates]
 * @param {{concurrency?: number}} [options]
 * @returns {Promise<Array<{kind:string, account:string, password:string, mustReset:boolean}>>}
 */
export async function findWeakPasswords (accounts, candidates = CANDIDATES, options = {}) {
  const bcrypt = require('bcrypt')
  const list = Array.isArray(accounts) ? accounts : []
  const concurrency = resolveConcurrency(options?.concurrency)
  ensureThreadpoolSize(concurrency)

  // 每个槽位对应一个账号 → 结果顺序 = 账号顺序（与完成顺序无关）
  const hits = new Array(list.length).fill(null)
  let cursor = 0
  const worker = async () => {
    for (;;) {
      const i = cursor++
      if (i >= list.length) return
      hits[i] = await checkOneAccount(bcrypt, list[i], candidates)
    }
  }

  const workers = []
  const n = Math.min(concurrency, list.length)
  for (let i = 0; i < n; i++) workers.push(worker())
  await Promise.all(workers)

  return hits.filter(Boolean)
}

async function main () {
  const args = process.argv.slice(2)
  const jsonOut = args.includes('--json')
  const { default: sequelize } = await import(path.join(ROOT, 'src/server/config/database.js'))
  await import(path.join(ROOT, 'src/server/models/index.js'))

  try {
    const users = asRows(await sequelize.query(
      'SELECT username AS account, password AS hash, must_reset_password AS "mustReset" FROM users'
    ))
    const partners = asRows(await sequelize.query(
      'SELECT login AS account, password AS hash, must_reset_password AS "mustReset" FROM partners'
    ))
    const admins = asRows(await sequelize.query(
      'SELECT username AS account, password AS hash, must_reset_password AS "mustReset" FROM administrators'
    ))

    const accounts = [
      ...(users || []).map(a => ({ kind: '用户', ...a })),
      ...(partners || []).map(a => ({ kind: '合作方', ...a })),
      ...(admins || []).map(a => ({ kind: '管理员', ...a }))
    ]

    const hits = await findWeakPasswords(accounts)

    const report = { scanned: accounts.length, hits }
    /**
     * 结果**写文件**（--out）：stdout 里混着 winston 的 JSON 日志行，
     * 调用方靠"从 stdout 里截一段 JSON"来解析会踩坑（实测报
     * "Unexpected token { in JSON at position 81" —— 截到的是日志行）。
     */
    const outPath = (args.find(a => a.startsWith('--out=')) || '').replace('--out=', '')
    if (outPath) {
      try {
        fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true })
        fs.writeFileSync(path.resolve(outPath), JSON.stringify(report, null, 2), 'utf8')
      } catch (e) {
        console.error(`⚠️ 写结果文件失败：${e.message}`)
      }
    }
    if (jsonOut) {
      console.log(JSON.stringify(report, null, 2))
    } else {
      console.log(`🔐 弱口令扫描：查了 ${accounts.length} 个账号（${CANDIDATES.length} 个候选）`)
      console.log('='.repeat(60))
      if (!hits.length) {
        console.log('  ✅ 没有账号使用弱口令')
      } else {
        for (const h of hits) {
          console.log(`  ⚠️  ${h.kind}「${h.account}」的密码是弱口令${h.mustReset ? '（且**从未改密**）' : ''}`)
        }
        console.log('='.repeat(60))
        console.log('  处置：用管理端「重置密码」把它置为必须改密，再人工通知账号持有人')
        console.log('  ⚠️ 不要直接改密码 —— 生产短信通道未开，改了他们收不到通知就进不来了')
      }
    }
    process.exitCode = hits.length ? 1 : 0
  } catch (e) {
    console.error('❌ 弱口令扫描出错：', e?.message || e)
    process.exitCode = 2
  } finally {
    await sequelize.close().catch(() => {})
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main()
}
