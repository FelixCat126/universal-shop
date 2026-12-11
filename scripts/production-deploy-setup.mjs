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
import { withSchemaLock } from '../src/server/utils/schemaLock.js'

await sequelize.authenticate()

let workError = null
try {
  /**
   * ⚠️ 必须走 `withSchemaLock`，**不能**自己手工 `pg_advisory_lock`（第 86 轮修）：
   *   手工取锁不会设置 schemaLock 模块里的「同进程已持有」标记，于是内层
   *   `DataSeeder.runProductionUpdate()` → `smartSync()` → `withSchemaLock`
   *   会在**另一条连接**上再取一次锁 —— advisory lock 是会话级的，
   *   结果是**自己等自己**，一直到 statement_timeout（生产上卡了 5 分钟）。
   *
   *   withSchemaLock 还会顺带把这条专属连接的 statement_timeout 放宽到 300s
   *   （DDL 等 AccessExclusiveLock 时不能被业务连接的 15s 杀掉）。
   */
  await withSchemaLock(sequelize, async (facade) => {
    if (process.env.MIGRATION_ONLY !== '1') {
      await facade.sync({ alter: false, transaction: facade.pinnedTransaction })
      await prepareSchema()
    } else {
      console.log('⏭️  MIGRATION_ONLY=1：跳过 sync 与 prepareSchema，仅执行版本化迁移')
    }

    const migrationResult = await runMigrations({ sequelize: facade })
    if (migrationResult.failed) {
      throw new Error('迁移失败 ' + migrationResult.failed.name + ': ' + migrationResult.failed.error)
    }
    if (migrationResult.applied.length) {
      console.log('✅ 已执行迁移: ' + migrationResult.applied.join(', '))
    }

    await DataSeeder.runProductionUpdate()
  })
} catch (err) {
  workError = err
}

await sequelize.close().catch(() => {})

if (workError) throw workError
