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
 * 在一批账号里找出用了弱口令的。
 *
 * @param {Array<{kind:string, id:number, account:string, hash:string, mustReset:boolean}>} accounts
 * @param {string[]} [candidates]
 * @returns {Promise<Array<{kind:string, account:string, password:string, mustReset:boolean}>>}
 */
export async function findWeakPasswords (accounts, candidates = CANDIDATES) {
  const bcrypt = require('bcrypt')
  const hits = []
  for (const acc of accounts) {
    if (!acc?.hash) continue
    for (const c of candidates) {
      let ok = false
      try {
        ok = await bcrypt.compare(c, acc.hash)
      } catch {
        ok = false
      }
      if (ok) {
        hits.push({
          kind: acc.kind,
          account: acc.account,
          password: c,
          mustReset: !!acc.mustReset
        })
        break // 一个账号只报第一个命中的
      }
    }
  }
  return hits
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
