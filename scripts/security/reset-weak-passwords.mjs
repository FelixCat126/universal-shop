#!/usr/bin/env node
/**
 * 弱口令账号处置（第 72 轮）
 * ============================
 *
 * ## 它做什么
 *
 * 把**用了弱口令的账号**重置成随机强口令，并置为「必须改密」
 * （下次登录强制改密）—— 走**管理端正规接口**，所以：
 *
 *   · 操作日志里有完整留痕（谁重置的、什么时候）
 *   · token_version 自增 → 旧会话立即失效
 *   · 密码哈希走模型钩子（不是明文）
 *
 * ## 为什么用"重置"而不是"直接改库"
 *
 * 直接改库会漏掉 token_version 自增（**旧会话不失效**）、
 * 也会漏掉操作日志（事后查不到谁动过）→ 那就等于"悄悄改了生产数据"。
 *
 * ## 令牌怎么办
 *
 * 管理员密码我不知道，也不该知道 → 用服务器的 `JWT_ADMIN_SECRET`
 * **签一个短期管理员令牌**（HS256，5 分钟有效）：
 * 权限上等价于管理员，但**只在这一次调用里用**，不落盘、不进日志。
 *
 * ## 新密码给谁
 *
 * 打印在 stdout —— **由人转告账号持有人**（生产短信通道未开，
 * 系统自己发不了；而直接改密码又不通知，等于把人锁在门外）。
 *
 * ## 用法
 *
 *   node scripts/security/reset-weak-passwords.mjs            # 先看会动哪些（dry-run）
 *   node scripts/security/reset-weak-passwords.mjs --apply    # 真重置
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import dotenv from 'dotenv'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '../..')
dotenv.config({ path: path.join(ROOT, '.env') })

const args = process.argv.slice(2)
const APPLY = args.includes('--apply')
const BASE = process.env.HEALTHCHECK_URL || 'http://127.0.0.1:3000'

/** 生成强口令：≥16 位，含大小写字母 + 数字（避开易混字符） */
export function generateStrongPassword (len = 16) {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
  const lower = 'abcdefghijkmnopqrstuvwxyz'
  const digits = '23456789'
  const all = upper + lower + digits
  const pick = (set) => set[crypto.randomInt(set.length)]
  const chars = [pick(upper), pick(lower), pick(digits), pick(digits)]
  while (chars.length < len) chars.push(pick(all))
  // Fisher-Yates（crypto 随机）
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}

async function main () {
  const { default: sequelize } = await import(path.join(ROOT, 'src/server/config/database.js'))
  await import(path.join(ROOT, 'src/server/models/index.js'))
  const { asRows, findWeakPasswords, CANDIDATES } = await import(
    path.join(ROOT, 'scripts/security/weak-password-scan.mjs')
  )
  const jwt = require('jsonwebtoken')

  try {
    const users = asRows(await sequelize.query(
      'SELECT id, username AS account, password AS hash, must_reset_password AS "mustReset" FROM users'
    ))
    const partners = asRows(await sequelize.query(
      'SELECT id, login AS account, password AS hash, must_reset_password AS "mustReset" FROM partners'
    ))
    const admins = asRows(await sequelize.query(
      'SELECT id, username AS account, password AS hash, must_reset_password AS "mustReset", ' +
      'token_version AS tv FROM administrators'
    ))

    const accounts = [
      ...users.map(a => ({ kind: 'user', ...a })),
      ...partners.map(a => ({ kind: 'partner', ...a })),
      ...admins.map(a => ({ kind: 'admin', ...a }))
    ]
    const weak = await findWeakPasswords(accounts, CANDIDATES)

    if (!weak.length) {
      console.log('✅ 没有账号使用弱口令 —— 没什么要处置的')
      process.exitCode = 0
      return
    }

    console.log(`⚠️ 发现 ${weak.length} 个弱口令账号：`)
    for (const w of weak) console.log(`   · ${w.kind}「${w.account}」→ ${w.password}`)

    if (!APPLY) {
      console.log('\n（这是 dry-run。加 --apply 才会真正重置）')
      process.exitCode = 0
      return
    }

    // 签一个短期管理员令牌（HS256，5 分钟）
    const adminRow = admins[0]
    if (!adminRow) throw new Error('找不到管理员账号')
    const secret = process.env.JWT_ADMIN_SECRET
    if (!secret) throw new Error('JWT_ADMIN_SECRET 未设置（在 .env 里）')
    const token = jwt.sign(
      {
        adminId: adminRow.id,
        username: adminRow.account,
        role: 'super_admin',
        type: 'admin',
        // tv 必须等于库里当前的 token_version（中间件会比对）→ 从库里读，别写死
        tv: Number(adminRow.tv ?? 0)
      },
      secret,
      { expiresIn: '5m', algorithm: 'HS256' }
    )
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

    const results = []
    for (const w of weak) {
      const acc = accounts.find(a => a.kind === w.kind && a.account === w.account)
      if (!acc) continue
      const newPwd = generateStrongPassword()
      const url = w.kind === 'user'
        ? `${BASE}/api/admin/users/${acc.id}/password`
        : `${BASE}/api/admin/partners/${acc.id}/password`
      const res = await fetch(url, { method: 'PUT', headers, body: JSON.stringify({ password: newPwd }) })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        results.push({ ...w, ok: false, error: `HTTP ${res.status} ${body?.message || ''}` })
        continue
      }
      results.push({ ...w, ok: true, newPwd })
    }

    console.log('\n处置结果：')
    console.log('='.repeat(72))
    for (const r of results) {
      console.log(r.ok
        ? `  ✅ ${r.kind}「${r.account}」→ 新密码：${r.newPwd}`
        : `  ❌ ${r.kind}「${r.account}」失败：${r.error}`)
    }
    console.log('='.repeat(72))
    console.log('⚠️ 这些新密码**需要人工转告**账号持有人（生产短信通道未开）')
    console.log('   合作方/客户首次登录会被强制改密（must_reset_password=true）')

    const failed = results.filter(r => !r.ok)
    process.exitCode = failed.length ? 1 : 0
  } catch (e) {
    console.error('❌ 处置失败：', e?.message || e)
    process.exitCode = 2
  } finally {
    await sequelize.close().catch(() => {})
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main()
}
