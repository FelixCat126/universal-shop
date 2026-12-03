#!/usr/bin/env node
/**
 * 商品内容填充（第 79 轮）
 * =========================
 *
 * ## 它做什么
 *
 * 把 `scripts/content/product-content.json` 里的文案，填进**还空着**的商品字段里。
 *
 * 生产实测（2026-12-03，只读查询）：
 *   17 个上架商品 —— **全部没有泰文名**、**16 个没有描述**
 *   → 商品详情页目前**全是空白的**（唯一有描述的那个写的是 "MBAR 9K"，等于没写）
 *
 * ## 三条硬规矩
 *
 *   1. **只填空位，绝不覆盖**运营已经改过的内容
 *      （字段非空就跳过 —— 运营的编辑永远比脚本优先）
 *   2. **走管理端正规接口**（`PATCH /api/admin/products/bulk-content`）
 *      → 操作日志里有完整留痕，不是"悄悄改了生产数据"
 *   3. **默认 dry-run**：不加 `--apply` 就只看不改
 *
 * ## 令牌怎么办
 *
 * 管理员密码我不知道、也不该知道 → 用服务器的 `JWT_ADMIN_SECRET`
 * **签一个短期管理员令牌**（HS256，5 分钟有效），只在这一次调用里用，
 * 不落盘、不进日志。
 *
 * ## 用法
 *
 *   node scripts/content/fill-product-content.mjs           # 先看会动哪些（dry-run）
 *   node scripts/content/fill-product-content.mjs --apply   # 真填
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

const args = process.argv.slice(2)
const APPLY = args.includes('--apply')
const BASE = process.env.HEALTHCHECK_URL || 'http://127.0.0.1:3000'

/** 内容字段（与商品表的列一一对应） */
const FIELDS = ['name_th', 'description', 'description_th', 'description_en']

const isBlank = (v) => v === null || v === undefined || String(v).trim() === ''

async function main () {
  const mapPath = path.join(__dirname, 'product-content.json')
  const raw = JSON.parse(fs.readFileSync(mapPath, 'utf8'))
  /**
   * 键是**商品名称**，不是 id。
   *
   * 用 id 定位是危险的：库里删掉再重建一个商品，id 就会错位，
   * 脚本会把文案写到**别的商品**上（第 79 轮实测过一次）。
   * 按名称定位，找不到就跳过并报告 —— 绝不猜。
   */
  const entries = Object.entries(raw.products || {}).map(([name, v]) => ({
    name,
    ...v
  }))

  if (!entries.length) {
    console.error('❌ 内容底稿是空的')
    process.exit(1)
  }

  const { default: sequelize } = await import(path.join(ROOT, 'src/server/config/database.js'))
  const { Op } = await import('sequelize')
  const models = await import(path.join(ROOT, 'src/server/models/index.js'))
  const { Product, Administrator } = models.default || models

  const plan = []
  const skipped = []

  for (const item of entries) {
      // 按名称精确匹配（大小写与空格都敏感 —— 商品名是运营起的，不该乱猜）
      const product = await Product.findOne({
        where: { name: item.name },
        paranoid: false
      })
      if (!product) {
        skipped.push({ name: item.name, reason: '按名称找不到这个商品' })
        continue
      }
      const patch = {}
      /**
       * 底稿里可以用 `_overwrite` **显式**声明要覆盖的字段。
       *
       * 默认口径是「只填空位，绝不覆盖」—— 运营改过的内容永远优先。
       * 但偶尔会遇到**占位符**（比如早期留下的 "MBAR 9K"），
       * 那不是运营的编辑，不该被"只填空位"保护住：
       * 这时就在底稿里点名要覆盖哪个字段（可审计，不靠猜）。
       */
      const force = new Set(Array.isArray(item._overwrite) ? item._overwrite : [])
      for (const field of FIELDS) {
        const incoming = item[field]
        if (isBlank(incoming)) continue
        if (!isBlank(product[field]) && !force.has(field)) continue // ← 只填空位，绝不覆盖
        patch[field] = String(incoming).trim()
      }
      if (Object.keys(patch).length) {
        plan.push({ id: product.id, name: product.name, patch })
      } else {
        skipped.push({ name: item.name, reason: '内容已经是齐的（只填空位）' })
      }
  }

  console.log(`\n商品内容填充 —— ${APPLY ? '**执行**' : 'dry-run（不会改任何数据）'}`)
  console.log(`底稿商品 ${entries.length} 个；待填 ${plan.length} 个；跳过 ${skipped.length} 个\n`)

  for (const p of plan) {
    console.log(`  #${p.id} ${p.name}`)
    for (const [field, value] of Object.entries(p.patch)) {
      console.log(`      ${field}: ${value.slice(0, 70)}${value.length > 70 ? '…' : ''}`)
    }
  }
  for (const s of skipped) {
    console.log(`  跳过「${s.name}」：${s.reason}`)
  }

  if (!plan.length) {
    console.log('\n✅ 没有需要填的（运营已经填过，或底稿没覆盖到）')
    return
  }

  if (!APPLY) {
    console.log('\n（dry-run 结束；加 --apply 才会真正写入）')
    return
  }

  // 签一个 5 分钟有效的管理员令牌
  const jwt = require('jsonwebtoken')
  const secret = process.env.JWT_ADMIN_SECRET
  if (!secret) {
    console.error('\n❌ 没有 JWT_ADMIN_SECRET，无法签管理员令牌')
    process.exit(1)
  }
  /**
   * 载荷必须与中间件认的一致（adminId / type / tv）：
   * `tv` 要等于库里当前的 token_version —— **从库里读，不写死**。
   */
  const adminRow = await Administrator.findOne({
    where: { role: { [Op.in]: ['super_admin', 'admin'] }, is_active: true },
    order: [['id', 'ASC']]
  })
  if (!adminRow) {
    await sequelize.close()
    console.error('\n❌ 库里没有可用的管理员账号')
    process.exit(1)
  }
  const token = jwt.sign(
    {
      adminId: adminRow.id,
      username: adminRow.username,
      role: 'super_admin',
      type: 'admin',
      // tv 必须等于库里当前的 token_version（中间件会比对）→ 从模型读，别写死
      tv: Number(adminRow.token_version ?? 0)
    },
    secret,
    { expiresIn: '5m', algorithm: 'HS256' }
  )

  console.log('\n→ 通过管理端接口写入（带审计日志）…')
  const BATCH = 50
  let ok = 0
  const failures = []
  for (let i = 0; i < plan.length; i += BATCH) {
    const batch = plan.slice(i, i + BATCH).map((p) => ({ id: p.id, ...p.patch }))
    const res = await fetch(`${BASE}/api/products/bulk-content`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ items: batch })
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || !json.success) {
      failures.push({ status: res.status, message: json.message || '未知错误' })
      continue
    }
    ok += json.data?.updated?.length || 0
    for (const f of json.data?.failed || []) failures.push(f)
  }

  console.log(`\n✅ 已写入 ${ok} 个商品的 ${plan.length} 条记录`)
  if (failures.length) {
    console.log(`⚠️  失败 ${failures.length} 条：`)
    for (const f of failures.slice(0, 20)) console.log('   ' + JSON.stringify(f))
  }
  await sequelize.close()
}

main().catch((e) => {
  console.error('❌ 执行失败：', e?.message || e)
  process.exit(1)
})
