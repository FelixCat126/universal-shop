/**
 * 结构变更的数据库咨询锁（第 85 轮）
 * ==========================================
 *
 * ## 为什么要有这个模块
 *
 * `pg_advisory_lock` 是**连接级**的锁：只有在**同一条连接**上取锁、执行 DDL、解锁，
 * 锁才真正罩住那段结构变更 —— 否则多实例并发部署时照样互相踩表
 * （机制详见 utils/pinnedSequelize.js 的说明）。
 *
 * 早先只有两处走了这条"有锁"的路：
 *   - `src/server/app.js`（启动时）
 *   - `scripts/production-deploy-setup.mjs`（部署时）
 *
 * 而这两个入口**既不取锁、也不绑定执行器**：
 *   - `src/server/seeds/index.js` → `sequelize.sync()` 与 SQL 补丁
 *     都在**池子借来的连接**上跑；
 *   - `scripts/db/migrate-product-categories-production.mjs` →
 *     文件头写着"生产安全、可重复执行"，却同样没有锁。
 *
 * 于是"多实例同时部署 / 部署与种子同时跑"时，这些结构变更**锁罩不住**，
 * 可能互相踩表。现在统一到**同一把锁**（同一个 id）、同一套实现。
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { pinSequelizeToConnection } from './pinnedSequelize.js'
import { bindSchemaExecutor, resetSchemaExecutor } from './schemaExecutor.js'

/**
 * 部署/启动/种子共用的 advisory lock id。
 *
 * ⚠️ 这个值**不能改**：app.js、生产部署脚本、种子脚本、巡检脚本必须用同一把。
 * 换 id = 变成两把互不相干的锁 = 回到"锁罩不住"的状态。
 */
export const ADVISORY_LOCK_ID = 862427113

/**
 * 在一把咨询锁下执行结构变更，全程固定在**同一条连接**上。
 *
 * 做的事（与 app.js 的 runSchemaPhase 同一套语义）：
 *   1. 从池子里取一条**专属连接**，在它上面拿锁；
 *   2. 把 sequelize 绑到这条连接上（pinSequelizeToConnection）——
 *      回调里拿到的 facade，所有 query 都落在同一条连接上；
 *   3. 把 facade bind 成结构准备的执行器（bindSchemaExecutor）——
 *      prepareSchema / ensureProductCategoriesMigrate 里的 DDL 也落在同一条连接；
 *   4. 执行回调；
 *   5. **在同一条连接上解锁**，解锁失败必须抛错（锁没释放 = 之后所有部署都卡住）。
 *
 * @param {import('sequelize').Sequelize} sequelize
 * @param {(facade: import('sequelize').Sequelize) => Promise<unknown>} fn
 * @returns {Promise<unknown>} 回调的返回值
 */
/**
 * 同进程内**已经持有**这把锁时的现场（用于可重入，见下）。
 */
const lockContext = new AsyncLocalStorage()

/**
 * 在「外层已经持有这把锁」的上下文里执行 fn（给 app.js 这种自己取锁的入口用）。
 * 作用：让内层的 withSchemaLock 知道「锁已经在我手里」，不要再从池子里取第二条连接去取锁。
 */
export function runWithLockContext (facade, fn) {
  return lockContext.run({ facade }, fn)
}

export async function withSchemaLock (sequelize, fn) {
  /**
   * ⚠️ 可重入（第 86 轮在生产上踩过）：
   *   advisory lock 是**会话级**的。如果外层已经持有这把锁（例如
   *   `scripts/production-deploy-setup.mjs` 先取锁，再调 `DataSeeder.runProductionUpdate()`
   *   → `smartSync()` → 又走 `withSchemaLock`），内层再从池子里取**另一条连接**去
   *   `pg_advisory_lock` 就会**自己等自己**，一直到 statement_timeout（部署的数据库步骤
   *   就是这么卡死 5 分钟的）。
   *
   *   所以：同进程已持有 → 直接复用外层的连接门面（DDL 仍然落在同一条连接上），不再取锁，
   *   也不重新绑定/复位执行器（外层还等着用）。
   */
  // ⚠️ 只在**同一条异步链**上复用（第 86 轮修）：
  //   原来用模块级 `held` 标记，于是**并发**的第二个 withSchemaLock 会直接复用第一个的连接门面、
  //   跳过取锁（实测：第二个调用在第一个还在跑时就进去了）—— 并发 DDL 完全没有互斥。
  //   改用 AsyncLocalStorage：只有嵌套调用（外层 fn 内部）才复用，并发调用照常去等 advisory lock。
  const inherited = lockContext.getStore()
  if (inherited) {
    return await fn(inherited.facade)
  }

  const connection = await sequelize.connectionManager.getConnection()
  const facade = pinSequelizeToConnection(sequelize, connection)

  let locked = false
  let workError = null
  let result
  try {
    await connection.query(`SELECT pg_advisory_lock(${ADVISORY_LOCK_ID})`)
    locked = true
    /**
     * DDL 阶段**不能**沿用业务连接的 15s statement_timeout（第 86 轮在生产上踩过）：
     * `ALTER TABLE` 要拿 AccessExclusiveLock，线上有流量时等几秒很常见；
     * 15s 一到就被 cancel（57014）→ 部署的数据库步骤直接失败。
     *
     * 这里在**专属连接**上临时放宽到 300s，结束前 `RESET`（见下方），
     * 免得把放宽后的超时带回池子、影响业务查询。
     * （数据不变量的每条检查会自己 `SET LOCAL statement_timeout`，不受影响。）
     */
    await connection.query('SET statement_timeout = \'300s\'')
    bindSchemaExecutor(facade)
    try {
      result = await lockContext.run({ connection, facade }, () => fn(facade))
    } catch (err) {
      workError = err
    } finally {
      resetSchemaExecutor()
    }
  } catch (err) {
    // 拿锁失败（或回调之外的异常）：记下来，下面统一处理
    if (!workError) workError = err
  }

  /**
   * 解锁：必须在**同一条连接**上；没解锁成功必须报错（不能吞）。
   *
   * 为什么不用 finally 抛错：在 finally 里 throw 会**顶掉**真正的异常
   * （no-unsafe-finally），反而把根因藏起来 —— 所以这里顺序执行、显式分派。
   */
  let unlockError = null
  if (locked) {
    try {
      const unlockResult = await connection.query(
        `SELECT pg_advisory_unlock(${ADVISORY_LOCK_ID}) AS unlocked`
      )
      const unlocked = unlockResult?.rows?.[0]?.unlocked ?? unlockResult?.[0]?.unlocked
      if (unlocked !== true) {
        throw new Error('释放数据库咨询锁失败（pg_advisory_unlock 未生效）—— 锁仍被占用，后续部署会卡住')
      }
    } catch (err) {
      unlockError = err
    }
  }
  // 复位超时：这条连接要还给池子，不能把放宽后的 300s 带给业务查询
  try {
    await connection.query('RESET statement_timeout')
  } catch {
    /* 连接已坏，release 时会被丢弃 */
  }
  sequelize.connectionManager.releaseConnection(connection)

  // 主错误优先：解锁失败只记日志，不顶掉真正的根因
  if (workError) {
    if (unlockError) {
      console.error('❌ 释放数据库咨询锁失败（原始错误优先）:', unlockError.message)
    }
    throw workError
  }
  if (unlockError) throw unlockError
  return result
}
