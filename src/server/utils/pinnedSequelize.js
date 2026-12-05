/**
 * 把 sequelize 绑定到**指定连接**上的门面（第 83 轮）
 * ==================================================
 *
 * ## 为什么需要它
 *
 * \`pg_advisory_lock\` 是**连接级**的锁。如果用
 * \`sequelize.query('SELECT pg_advisory_lock(...)')\` 拿锁，那条语句是**从池子里借一条连接**
 * 执行的，而紧接着的 sync / prepareSchema / 迁移又是**另外借的连接**：
 *
 *   1. 锁根本没罩住真正在跑的迁移 → 多实例并发部署时照样互相踩表；
 *   2. 更糟：解锁也可能落在**别的连接**上 —— \`pg_advisory_unlock\` 在错误的连接上
 *      只是返回 false（**不报错**），于是 \`catch(() => {})\` 永远不触发，
 *      那把锁就**永远留在池子里**，别的实例部署时会一直等下去。
 *
 * ## 机制
 *
 * Sequelize 的 \`sequelize.query(sql, { transaction })\` 会用 \`transaction.connection\`，
 * 而不是再从池子里借连接。所以把 options.transaction 指向我们手里那条连接，
 * 门面下的所有 query 就都落在同一条连接上。
 *
 * ⚠️ 这个 transaction 是**伪事务**：不 BEGIN、不 COMMIT —— 目的只是"固定连接"。
 * 这样 PG 的 DDL 照常执行（\`CREATE INDEX CONCURRENTLY\` 仍然可用，因为连接不在事务块里）；
 * 真正需要事务的地方（findOrCreate）仍然走 Sequelize 自己的真事务，不受影响。
 *
 * ## 谁在用
 *
 * - \`src/server/app.js\` 的 \`runSchemaPhase\`（启动时）
 * - \`scripts/production-deploy-setup.mjs\`（部署时）
 *
 * 两处**必须**用同一套实现 —— 历史上它们各写各的，部署脚本那一份就漏掉了"固定连接"。
 */
export function pinSequelizeToConnection (sequelize, connection) {
  const pinnedTransaction = { connection, finished: null }
  const facade = Object.create(sequelize)
  facade.query = (sql, options = {}) =>
    sequelize.query(sql, { ...options, transaction: pinnedTransaction })
  const baseQi = sequelize.getQueryInterface()
  const pinnedQi = Object.create(baseQi)
  pinnedQi.sequelize = facade
  facade.getQueryInterface = () => pinnedQi
  facade.pinnedTransaction = pinnedTransaction
  return facade
}
