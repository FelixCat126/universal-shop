#!/usr/bin/env node
/**
 * 清理 operation_logs 里的明文凭据（第 85 轮）
 * =============================================
 *
 * ## 为什么需要
 *
 * 第 84 轮发现生产已确认有 **2 条**明文临时密码落进了 operation_logs
 * （批量导入的 `created[].initialPassword`、重置密码的 `temporaryPassword`），
 * 而 operation_logs 的保留期是 730 天 ——
 * "以后不再写新的"不够，**已经写进去的还得清**。
 *
 * 之前没有清理工具：只能手工 UPDATE，而手写 UPDATE 很容易
 * 删错列、把整行 new_data 抹成 NULL（证据都没了）。
 *
 * ## 用法
 *
 *   node scripts/db/redact-operation-log-credentials.mjs           # **dry-run（默认）**
 *   node scripts/db/redact-operation-log-credentials.mjs --apply    # 真正执行
 *
 * 默认 dry-run：只打印**命中行数**与**动作名**，**绝不打印任何值**。
 * （值本身就是要清掉的东西；连"值的长度"都不该出现在终端日志里。）
 *
 * ## 怎么删
 *
 * 只删**凭证键**，其余字段（动作、资源、条数、失败原因…）一个字不动 ——
 * 审计表是证据，不能因为清凭证把证据也清了。
 *
 * 删哪些键：与服务器写入口径**同一套规则**（utils/auditData.js 的 stripCredentials），
 * 免得"写的时候按 A 规则、清的时候按 B 规则"。
 *
 * ⚠️ `operation_logs.new_data` / `old_data` 的列类型是 **json（不是 jsonb）**，
 * 所以更新时要用 `CAST(? AS json)`；不能直接用 jsonb 的 `-` 运算符。
 * （数组里的 `created[].initialPassword` 由 stripCredentials 递归处理。）
 */
import 'dotenv/config'
import sequelize from '../../src/server/config/database.js'
import { stripCredentials } from '../../src/server/utils/auditData.js'

const APPLY = process.argv.includes('--apply')
const LIMIT = Number((process.argv.find(a => a.startsWith('--limit=')) || '').replace('--limit=', '') || 100000)

/**
 * 预筛：只看 JSON 文本里**出现过凭证类键名**的行。
 *
 * 只是粗筛（真正的判定由 stripCredentials 做）——
 * 目的是别把整张审计表都拉进内存。
 */
const CREDENTIAL_KEY_HINT = '"[^"]*(password|passwd|token|secret|credential|api_?key|private_?key|otp|reset_?code|verification_?code|url)[^"]*"[[:space:]]*:'

const SELECT_CANDIDATES = `
  SELECT id, action, resource, new_data, old_data
  FROM operation_logs
  WHERE (new_data IS NOT NULL AND new_data::text ~* :hint)
     OR (old_data IS NOT NULL AND old_data::text ~* :hint)
  ORDER BY id
  LIMIT :limit
`

/**
 * 收集"被删掉的键路径"（只记路径，不记值）。
 *
 * 数组用 [] 表示：created[].initialPassword —— 一眼能看出是哪个数组里的。
 */
function collectRemovedKeys (before, after, path = '', out = new Set()) {
  if (before === null || typeof before !== 'object') return out
  const afterObj = (after !== null && typeof after === 'object') ? after : {}
  const isArray = Array.isArray(before)
  for (const [key, value] of Object.entries(before)) {
    const p = isArray ? `${path}[]` : (path ? `${path}.${key}` : key)
    if (!(key in afterObj)) {
      out.add(p)
      continue
    }
    collectRemovedKeys(value, afterObj[key], p, out)
  }
  return out
}

/** 把一行的两个 JSON 列都过一遍脱敏，返回 { newData, oldData, removed } */
function cleanRow (row) {
  const removed = new Set()
  const newData = row.new_data ? stripCredentials(row.new_data) : row.new_data
  const oldData = row.old_data ? stripCredentials(row.old_data) : row.old_data
  collectRemovedKeys(row.new_data, newData, '', removed)
  collectRemovedKeys(row.old_data, oldData, '', removed)
  return { newData, oldData, removed }
}

async function main () {
  console.log(`🔍 扫描 operation_logs 里的凭证键（${APPLY ? '**--apply：会真的改库**' : 'dry-run：只读，不改库'}）…`)

  const [rows] = await sequelize.query(SELECT_CANDIDATES, {
    replacements: { hint: CREDENTIAL_KEY_HINT, limit: LIMIT }
  })
  const candidates = Array.isArray(rows) ? rows : []

  const hits = []
  for (const row of candidates) {
    const { newData, oldData, removed } = cleanRow(row)
    if (removed.size === 0) continue
    hits.push({ row, newData, oldData, removed })
  }

  // 命中行数 + 动作名（**不打印任何值**）
  const actions = [...new Set(hits.map(h => h.row.action))].sort()
  console.log(`🔍 候选行 ${candidates.length} 条；**命中含凭证键的行 ${hits.length} 条**`)
  if (actions.length) console.log(`   涉及动作：${actions.join('、')}`)
  for (const h of hits) {
    console.log(`   #${h.row.id}  ${h.row.action}  (${h.row.resource || '-'})  移除键：${[...h.removed].join('、')}`)
  }
  if (candidates.length >= LIMIT) {
    console.warn(`⚠️ 命中候选达到 LIMIT=${LIMIT} —— 可能还有更多行没扫到，请分批处理（--limit 调大）`)
  }

  if (!APPLY) {
    console.log('ℹ️ dry-run 结束：数据库未改动（要真清请加 --apply）')
    return
  }
  if (hits.length === 0) {
    console.log('✅ 没有需要清理的行')
    return
  }

  let cleaned = 0
  for (const h of hits) {
    // new_data / old_data 的列类型是 json（不是 jsonb）→ 用 CAST(? AS json)
    await sequelize.query(
      'UPDATE operation_logs SET new_data = CAST(? AS json), old_data = CAST(? AS json) WHERE id = ?',
      { replacements: [JSON.stringify(h.newData ?? null), JSON.stringify(h.oldData ?? null), h.row.id] }
    )
    cleaned++
  }
  console.log(`✅ 已清理 ${cleaned} 行（凭证键已删除，其余字段原样保留）`)

  // 清理后再数一次（前后各一次计数）
  const [after] = await sequelize.query(SELECT_CANDIDATES, {
    replacements: { hint: CREDENTIAL_KEY_HINT, limit: LIMIT }
  })
  let remaining = 0
  for (const row of (Array.isArray(after) ? after : [])) {
    const { removed } = cleanRow(row)
    if (removed.size > 0) remaining++
  }
  console.log(`🔍 清理后仍命中凭证键的行：${remaining} 条`)
  if (remaining > 0) {
    console.error('❌ 仍有残留 —— 请检查上面的键名（可能是规则没覆盖到的新键）')
    process.exitCode = 1
  }
}

main()
  .catch((err) => {
    console.error('❌ 清理失败:', err?.message || err)
    process.exitCode = 1
  })
  .finally(async () => {
    await sequelize.close().catch(() => {})
  })
