#!/usr/bin/env node
/**
 * 生产环境部署后的数据库步骤（第 83 轮重写）
 * ==========================================
 *
 * 顺序：sync（仅建缺失表）→ prepareSchema（补列/索引/配置）→ 版本化迁移 → seeder。
 * seeder 会查 token_version 等新列，所以 prepareSchema 必须先跑。
 * 不重置管理员密码、不 DROP 业务表。
 *
 * ## 第 83 轮修的 bug：advisory lock 没罩住真正在跑的迁移
 *
 * \`pg_advisory_lock\` 是**连接级**的锁。旧实现用 \`sequelize.query(...)\` 拿锁 ——
 * 那是从池子里**借一条连接**执行的，而 sync / prepareSchema / 迁移又是另外借的连接：
 *   1. 锁没罩住迁移 → 多实例并发部署照样互相踩表；
 *   2. 解锁落在别的连接上只是返回 false（不报错），而旧代码 \`catch(() => {})\` 把它吞了
 *      → 那把锁**永远留在池子里**，之后所有部署都卡住。
 *
 * 现在：从池子里取**一条专属连接**，在它上面拿锁 → 用绑定到该连接的门面跑完所有 DDL
 * → 在**同一条连接**上解锁，解锁失败**必须抛错**（否则后续部署会一直卡住）。
 */
import 'dotenv/config'
import DataSeeder from '../src/server/seeds/index.js'
import sequelize from '../src/server/config/database.js'
import { prepareSchema } from '../src/server/utils/schemaEnsures.js'
import { runMigrations } from '../src/server/migrations/index.js'
import { pinSequelizeToConnection } from '../src/server/utils/pinnedSequelize.js'
import { bindSchemaExecutor, resetSchemaExecutor } from '../src/server/utils/schemaExecutor.js'
import { ADVISORY_LOCK_ID } from '../src/server/utils/schemaLock.js'

/**
 * 咨询锁 id **不再写死**（第 86 轮）。
 *
 * 以前这里写着一份字面量 862427113，靠"注释提醒"与 app.js / 迁移 CLI 保持一致 ——
 * 注释维持一致迟早会漂移：改了一处忘了另一处，两把互不相干的锁 = 锁罩不住。
 * 现在统一从 src/server/utils/schemaLock.js 导入**同一个常量**。
 */
const LOCK_ID = ADVISORY_LOCK_ID

await sequelize.authenticate()

const connection = await sequelize.connectionManager.getConnection()
const facade = pinSequelizeToConnection(sequelize, connection)

let locked = false
let workError = null
try {
  await connection.query('SELECT pg_advisory_lock(' + LOCK_ID + ')')
  locked = true

  // prepareSchema 通过执行器绑定到这条连接
  bindSchemaExecutor(facade)
  try {
    await facade.sync({ alter: false, transaction: facade.pinnedTransaction })
    await prepareSchema()

    const migrationResult = await runMigrations({ sequelize: facade })
    if (migrationResult.failed) {
      throw new Error('迁移失败 ' + migrationResult.failed.name + ': ' + migrationResult.failed.error)
    }
    if (migrationResult.applied.length) {
      console.log('✅ 已执行迁移: ' + migrationResult.applied.join(', '))
    }

    await DataSeeder.runProductionUpdate()
  } finally {
    resetSchemaExecutor()
  }
} catch (err) {
  workError = err
}

// 解锁必须在**同一条连接**上；没解锁成功必须报错（不能吞）
let unlockError = null
if (locked) {
  try {
    const unlockResult = await connection.query('SELECT pg_advisory_unlock(' + LOCK_ID + ') AS unlocked')
    const unlocked = unlockResult?.rows?.[0]?.unlocked ?? unlockResult?.[0]?.unlocked
    if (unlocked !== true) {
      throw new Error('释放数据库咨询锁失败（pg_advisory_unlock 未生效）—— 锁仍被占用，后续部署会卡住')
    }
  } catch (err) {
    unlockError = err
  }
}
sequelize.connectionManager.releaseConnection(connection)
await sequelize.close().catch(() => {})

// 主错误优先：解锁失败只提示，不顶掉真正的根因
if (workError) {
  if (unlockError) console.error('释放数据库咨询锁失败（原始错误优先）：' + unlockError.message)
  throw workError
}
if (unlockError) throw unlockError
