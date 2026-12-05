/**
 * 023 —— 引用完整性体检需要的「外键子列索引」
 * =================================================
 *
 * ## 背景
 *
 * 数据不变量里有 8 条**无过滤的反连接**（order_item_order_exists 等）：
 *
 *   SELECT i.id FROM order_items i
 *   LEFT JOIN orders o ON o.id = i.order_id
 *   WHERE o.id IS NULL
 *
 * 在**大表**上它们只能走「全表扫描 + hash anti-join」（把整张父表哈希进内存），
 * 开销随订单量**线性增长** → 巡检（180 秒上限）会超时 →
 * 被判成「校验脚本跑不起来」。
 *
 * ## 为什么 PG 不会自动建这些索引
 *
 * PostgreSQL **不会**为外键约束的**子列**自动建索引 ——
 * 它只保证「父行被删时子行会被拦住」，不给子列建索引（这是有意为之：
 * 很多外键从来不会被用于查询）。
 * 所以这些反连接没有索引可用。
 *
 * ## 这次补什么
 *
 * 给下列**子列**建索引，让反连接有机会走 index anti-join / nested loop：
 *
 *   order_items(order_id)          → order_item_order_exists
 *   order_items(product_id)        → order_item_product_exists
 *   after_sales(order_id)          → after_sale_order_exists
 *   after_sales(user_id)           → after_sale_user_exists
 *   carts(product_id)              → cart_product_exists
 *   point_transactions(user_id)    → point_transaction_user_exists
 *   orders(user_id)                → order_user_exists
 *   partner_orders(partner_id)     → partner_order_partner_exists
 *
 * 外加「近期严格」那三条用到的列：
 *
 *   orders(created_at)             → recent_* 的时间窗口过滤列（三条都按它过滤）
 *   point_transactions(order_id)   → recent_order_points_redeemed_has_ledger 的 NOT EXISTS 探测列
 *
 * ## 幂等 & 不制造重复索引
 *
 * 建之前先查「这张表上有没有**以该列开头**的索引」
 * （用 pg_get_indexdef(indexrelid, 1, true) 取索引的第一列）：
 *
 *   - 有 → **不建**。模型声明的索引通常已经覆盖（例如 order_items_order_id、
 *     idx_point_tx_user_created(user_id, created_at)）——
 *     重复索引只会白占写入开销与存储。
 *   - 没有 → 建，名字固定在 idx_invref_* 命名空间里。
 *
 * 名字为什么不用模型里的默认名（如 order_items_order_id）：
 *   **down() 只能删自己建的索引**。若 down() 按默认名去删，
 *   会把「本来就有、不是本迁移建的」索引也删掉
 *   （测试库/新库由 sequelize.sync 建，模型声明的索引就叫那个默认名）。
 *   独立命名空间 = 删得干净，也删不伤别人。
 *
 * ## CONCURRENTLY
 *
 * 用 CONCURRENTLY 建（不锁写）。迁移执行器**不包事务**
 * （src/server/migrations/index.js 里直接 await migration.up(...)），
 * 部署/启动路径的 pinnedSequelize 是「伪事务」（不 BEGIN）→
 * 连接不在事务块里，CONCURRENTLY 可用（同 010 / 013 的做法）。
 *
 * CONCURRENTLY 失败可能留下 invalid 索引 → 先 DROP 再退回普通 CREATE INDEX。
 * ⚠️ 退化的那条（普通 CREATE INDEX）会拿 ACCESS EXCLUSIVE 锁 ——
 *    大表上会锁写，需在低峰执行。
 *
 * ## down()
 *
 * 只删本迁移自己建的索引（DROP INDEX IF EXISTS，幂等），别的索引一个都不动。
 */
import { QueryTypes } from 'sequelize'

/**
 * 本迁移负责的索引。
 * index：固定命名空间 idx_invref_*（down() 只删这些名字）。
 * check：哪条不变量检查用得上它（写在这里是为了以后能对照着删）。
 */
const TARGETS = [
  { table: 'order_items', column: 'order_id', index: 'idx_invref_order_items_order_id', check: 'order_item_order_exists' },
  { table: 'order_items', column: 'product_id', index: 'idx_invref_order_items_product_id', check: 'order_item_product_exists' },
  { table: 'after_sales', column: 'order_id', index: 'idx_invref_after_sales_order_id', check: 'after_sale_order_exists' },
  { table: 'after_sales', column: 'user_id', index: 'idx_invref_after_sales_user_id', check: 'after_sale_user_exists' },
  { table: 'carts', column: 'product_id', index: 'idx_invref_carts_product_id', check: 'cart_product_exists' },
  { table: 'point_transactions', column: 'user_id', index: 'idx_invref_point_transactions_user_id', check: 'point_transaction_user_exists' },
  { table: 'orders', column: 'user_id', index: 'idx_invref_orders_user_id', check: 'order_user_exists' },
  { table: 'partner_orders', column: 'partner_id', index: 'idx_invref_partner_orders_partner_id', check: 'partner_order_partner_exists' },
  { table: 'orders', column: 'created_at', index: 'idx_invref_orders_created_at', check: 'recent_*（近期窗口过滤列）' },
  { table: 'point_transactions', column: 'order_id', index: 'idx_invref_point_transactions_order_id', check: 'recent_order_points_redeemed_has_ledger' }
]

/**
 * 查「这张表在不在」+「有没有以该列开头的索引」。
 *
 * 为什么看「第一列」而不是「包含这一列」：
 *   索引 (user_id, status) 能服务按 user_id 的查找（首列可单独用），
 *   但索引 (status, user_id) **不能**服务按 user_id 的查找 ——
 *   首列不等值时，PG 用不上后面的列。
 *
 * @returns {Promise<{tableExists: boolean, covered: boolean, indexes: string[]}>}
 */
async function statusOf (sequelize, target) {
  const rows = await sequelize.query(
    `SELECT to_regclass(:table) IS NOT NULL AS table_exists,
            (SELECT count(*) FROM pg_index ix
              WHERE ix.indrelid = to_regclass(:table)
                AND lower(pg_get_indexdef(ix.indexrelid, 1, true)) = lower(:column)) AS covering,
            (SELECT array_agg(i.relname) FROM pg_index ix
              JOIN pg_class i ON i.oid = ix.indexrelid
              WHERE ix.indrelid = to_regclass(:table)) AS index_names`,
    {
      type: QueryTypes.SELECT,
      replacements: { table: target.table, column: target.column }
    }
  )
  const list = Array.isArray(rows?.[0]) ? rows[0] : (Array.isArray(rows) ? rows : [])
  const row = list[0] || {}
  return {
    tableExists: row.table_exists === true || row.table_exists === 't',
    covered: Number(row.covering || 0) > 0,
    indexes: Array.isArray(row.index_names) ? row.index_names : []
  }
}

/**
 * 建索引：CONCURRENTLY 优先，失败退回普通建法（与 010 / 013 同一套处理）。
 *
 * 为什么能退回：CONCURRENTLY 失败会留下 invalid 索引 → 先 DROP 再普通建。
 * ⚠️ 普通建法会拿 ACCESS EXCLUSIVE 锁（大表上锁写，低峰执行）。
 */
async function createIndex (sequelize, name, clause) {
  try {
    await sequelize.query(`CREATE INDEX CONCURRENTLY IF NOT EXISTS ${name} ${clause}`)
  } catch (e) {
    console.warn(`⚠️  ${name} 并发建索引失败（${e.message}），改用普通建索引`)
    await sequelize.query(`DROP INDEX IF EXISTS ${name}`).catch(() => {})
    await sequelize.query(`CREATE INDEX IF NOT EXISTS ${name} ${clause}`)
  }
}

export default {
  name: '023_invref_child_column_indexes',
  async up (queryInterface, sequelize) {
    const created = []
    const alreadyThere = []
    const failed = []

    for (const target of TARGETS) {
      const status = await statusOf(sequelize, target)
      if (!status.tableExists) {
        failed.push(`${target.table}（表不存在）`)
        continue
      }
      if (status.covered) {
        // 已有等效索引（模型声明的、或以前别的迁移建的）→ 不重复建
        alreadyThere.push(`${target.table}(${target.column})`)
        continue
      }
      try {
        await createIndex(sequelize, target.index, `ON ${target.table} (${target.column})`)
        created.push(target.index)
      } catch (e) {
        console.warn(`⚠️  ${target.index} 创建失败：${e.message}`)
        failed.push(`${target.index}（${e.message}）`)
      }
    }

    if (created.length) console.log(`✅ 已补子列索引：${created.join(', ')}`)
    if (alreadyThere.length) console.log(`ℹ️  已有等效索引（不重复建）：${alreadyThere.join(', ')}`)

    /**
     * 收尾校验：每个目标列都真的有「以它开头的索引」才算这次迁移成功。
     * 语句没报错 ≠ 索引真建出来了（表还没建、权限不足、CONCURRENTLY 留了
     * invalid 索引……）—— 没建出来就返回 'skipped'：迁移框架**不写记录**，
     * 下次启动会重试（而不是把「没做成」记成「已完成」）。
     */
    const missing = []
    for (const target of TARGETS) {
      const status = await statusOf(sequelize, target)
      if (!status.tableExists) {
        missing.push(`${target.table}（表不存在）`)
      } else if (!status.covered) {
        missing.push(`${target.table}(${target.column})`)
      }
    }
    if (missing.length) {
      console.warn(`⚠️  子列索引缺失：${missing.join(', ')}（本次不记为已应用，下次启动会重试）`)
      return 'skipped'
    }
  },

  async down (queryInterface, sequelize) {
    // 只删本迁移自己建的索引（idx_invref_* 命名空间）——
    // 别人早就有的索引（模型声明的等）一个都不动。
    for (const target of TARGETS) {
      await sequelize.query(`DROP INDEX IF EXISTS ${target.index}`).catch(() => {})
    }
  }
}
