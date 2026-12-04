#!/usr/bin/env node
/**
 * 区划数据与种子对齐（第 82 轮）
 * ==============================
 *
 * ## 它修的是什么
 *
 * 生产上 Lampang（ลำปาง）省下少了**一个县**：แม่ทะ / Mae Tha。
 *
 * 查下来不是有人改库，也不是运营停用的 —— 是**种子数据本身就录错了**：
 * 那一行同时有**三处**异常（全表仅此一处）：
 *
 *   · `postal_code: " Lampang"`  ← 邮编字段里塞了**省名**（还带个前导空格）
 *   · `sort_order: null`         ← 全表唯一一处没有排序值
 *   · `is_active: 0`             ← 全表唯一一处停用
 *
 * 而现实中 Mae Tha 确实是 Lampang 的县（10 个下级、邮编 52150）。
 * 它的 `sort_order` 本该是 **662** —— 正好夹在 Thoen=661 和 Sop Prap=663 中间。
 *
 * ## 后果
 *
 * 1. **当地顾客选不到自己的县** → 填不了地址 → **下不了单**
 * 2. 那 10 个下级仍能被 API 直接请求到 → 挂在**看不见的父级**下面（悬空数据）
 * 3. 用邮编查地址的接口查不到（那个字段里是省名）
 *
 * ## 口径（很重要）
 *
 * **以种子为准，但只改「种子里是干净的行」。**
 *
 * 种子本身可能就是错的（这次就是）—— 所以先把种子里不干净的行**修好**，
 * 再用它去校准库；而且脚本会**跳过**任何不满足下列条件的种子行：
 *
 *   · `is_active` 必须是 0/1
 *   · `postal_code` 必须是 null 或 5 位数字（不能是地名）
 *   · `sort_order` 不能是 null
 *   · `level` 必须是 1/2/3
 *
 * → 坏种子**不会**反向污染生产库。
 *
 * ## 用法
 *
 *   node scripts/db/sync-regions.mjs            # 先看会改哪些（dry-run）
 *   node scripts/db/sync-regions.mjs --apply    # 真改
 */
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

/** 种子行是否「干净到可以拿去校准库」 */
export function isSeedRowSane (row) {
  if (!row || typeof row !== 'object') return false
  if (![1, 2, 3].includes(row.level)) return false
  if (![0, 1].includes(row.is_active)) return false
  if (row.sort_order === null || row.sort_order === undefined) return false
  if (row.postal_code !== null && row.postal_code !== undefined) {
    if (!/^\d{5}$/.test(String(row.postal_code).trim())) return false
  }
  if (!row.name_local || !row.name_alias) return false
  return true
}

/** 要比对/校准的字段 */
const FIELDS = ['name_local', 'name_alias', 'level', 'parent_id', 'postal_code', 'sort_order', 'is_active']

async function main () {
  const { default: sequelize } = await import(path.join(ROOT, 'src/server/config/database.js'))
  // 模型要在**数据库连接建好之后**再 import（模型的定义会用到 sequelize 实例）
  await import(path.join(ROOT, 'src/server/models/index.js'))
  const models = await import(path.join(ROOT, 'src/server/models/index.js'))
  const AdministrativeRegion = models.AdministrativeRegion || models.default?.AdministrativeRegion

  const seedMod = await import(path.join(ROOT, 'src/server/seeds/thailandRegions.js'))
  const seed = seedMod.THAILAND_REGIONS_DATA || seedMod.default
  if (!Array.isArray(seed)) {
    console.error('❌ 种子数据不是数组')
    process.exit(1)
  }

  const rows = await AdministrativeRegion.findAll({ paranoid: false, raw: true })
  const byId = new Map(rows.map((r) => [r.id, r]))

  /**
   * 前置校验：**库里的数据集必须和种子是同一代**。
   *
   * 为什么要这条：测试库里装的是**旧版 800 条**区划数据（"Sing Buri"、"Bang Rak-2"…），
   * 而现在的种子是**完整 8437 条**（id 全不一样）——
   * 此时"以种子为准"会把整张表改成另一个意思的数据集。
   *
   * 所以：种子必须能覆盖库里绝大多数 id，否则**拒绝执行**。
   */
  const seedById = new Map(seed.map((s2) => [s2.id, s2]))
  /**
   * 比"id 覆盖"更严：**同名率**。
   *
   * 只看 id 会骗人：测试库里 id=48 是「บางรัก-2」（旧数据集的**子区**），
   * 而现在的种子里 id=48 是「สิงห์บุรี」（**省**）—— id 存在，含义完全不同。
   * 所以要看**同一个 id 下的名称与级别是否一致**。
   */
  const covered = rows.filter((r) => {
    const s2 = seedById.get(r.id)
    return s2 && s2.name_alias === r.name_alias && Number(s2.level) === Number(r.level)
  }).length
  const coverage = rows.length ? covered / rows.length : 0
  if (coverage < 0.99) {
    console.error(
      `\n❌ 拒绝执行：种子里只有 ${(coverage * 100).toFixed(1)}% 的记录与库里**同名同级别**（要求 ≥ 99%）。\n` +
      '   这说明**库里的区划数据集与种子不是同一代**（比如库里是旧版 800 条、种子是完整 8437 条）——\n' +
      '   此时"以种子为准"会把整张表改成另一个意思的数据。\n' +
      '   请先确认两边的数据集来源一致，再重跑。'
    )
    await sequelize.close()
    process.exit(1)
  }

  const fixes = []
  const skippedSeed = []

  for (const s of seed) {
    if (!isSeedRowSane(s)) {
      skippedSeed.push(s)
      continue
    }
    const db = byId.get(s.id)
    if (!db) continue // 库里没有这条（可能是被删过）—— 不擅自加回来
    const diff = {}
    for (const f of FIELDS) {
      const a = db[f] === undefined ? null : db[f]
      const b = s[f] === undefined ? null : s[f]
      if (String(a) !== String(b)) diff[f] = { from: a, to: b }
    }
    if (Object.keys(diff).length) fixes.push({ id: s.id, name: s.name_alias, diff })
  }

  console.log(`\n区划数据对齐 —— ${APPLY ? '**执行**' : 'dry-run（不会改任何数据）'}`)
  console.log(`种子 ${seed.length} 条；干净 ${seed.length - skippedSeed.length} 条；` +
    `库里有差异 ${fixes.length} 条；种子里不干净而跳过 ${skippedSeed.length} 条\n`)

  if (skippedSeed.length) {
    console.log('⚠️  以下种子行不满足「干净」条件，已跳过（不拿它去校准库）：')
    for (const s of skippedSeed.slice(0, 20)) {
      console.log(`   #${s.id} ${s.name_alias}（level=${s.level} postal=${JSON.stringify(s.postal_code)} sort=${JSON.stringify(s.sort_order)} active=${s.is_active}）`)
    }
  }

  for (const f of fixes) {
    console.log(`  #${f.id} ${f.name}`)
    for (const [field, d] of Object.entries(f.diff)) {
      console.log(`      ${field}: ${JSON.stringify(d.from)} → ${JSON.stringify(d.to)}`)
    }
  }

  if (!fixes.length) {
    console.log('\n✅ 库里的区划数据已经与种子一致')
    await sequelize.close()
    return
  }

  if (!APPLY) {
    console.log('\n（dry-run 结束；加 --apply 才会真正写入）')
    await sequelize.close()
    return
  }

  let done = 0
  for (const f of fixes) {
    const patch = {}
    for (const [field, d] of Object.entries(f.diff)) patch[field] = d.to
    await AdministrativeRegion.update(patch, { where: { id: f.id } })
    done++
  }
  console.log(`\n✅ 已修正 ${done} 条区划记录`)

  await sequelize.close()
}

main().catch((e) => {
  console.error('❌ 执行失败：', e?.message || e)
  process.exit(1)
})
