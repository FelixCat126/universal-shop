#!/usr/bin/env node

/**
 * 迁移 CLI（第 83 轮补上）
 * ========================
 *
 * 版本化迁移框架早就有（schema_migrations + 顺序 + 幂等 + down 可选），
 * 但**没有任何运维入口** —— rollbackLastMigration 全仓只有测试在调，
 * 线上要回滚某条结构变更只能手写 SQL。
 *
 * 用法：
 *   node scripts/db/migrate.mjs status     # 已应用 / 待应用（只读）
 *   node scripts/db/migrate.mjs up         # 执行待运行的迁移
 *   node scripts/db/migrate.mjs rollback   # 回滚最后一个（该迁移必须实现 down）
 *
 * 连接串取 .env 的 DATABASE_URL（与服务器一致）。
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '../..')
dotenv.config({ path: path.join(ROOT, '.env') })

const { default: sequelize } = await import(path.join(ROOT, 'src/server/config/database.js'))
const mig = await import(path.join(ROOT, 'src/server/migrations/index.js'))
const { withSchemaLock } = await import(path.join(ROOT, 'src/server/utils/schemaLock.js'))

const cmd = process.argv[2] || 'status'

try {
  if (cmd === 'status') {
    // 用迁移模块自己的状态接口（单一真相来源），再补一条"库里有记录但目录里没文件"的体检
    const rows = await mig.listMigrationStatus({ sequelize })
    const appliedCount = rows.filter(r => r.applied).length
    console.log('已应用 ' + appliedCount + ' / 目录里共 ' + rows.length)
    for (const r of rows) {
      console.log((r.applied ? '  [已应用] ' : '  [待应用] ') + r.name + (r.hasDown ? '' : '（无 down，不能回滚）'))
    }
    const known = new Set(rows.map(r => r.name))
    const orphan = (await mig.getAppliedMigrations(sequelize)).filter(n => !known.has(n))
    if (orphan.length) {
      console.log('⚠️ 库里有记录但目录里没有对应文件：' + orphan.join(', '))
    }
  } else if (cmd === 'up') {
    /**
     * 结构变更必须在**同一把咨询锁**下、固定在**同一条连接**上执行（第 85 轮）。
     * 否则与部署/启动/种子并发时互相踩表 —— 这个入口原来完全没有锁。
     */
    const r = await withSchemaLock(sequelize, (facade) => mig.runMigrations({ sequelize: facade }))
    console.log('本次执行：' + (r.applied.join(', ') || '(无)'))
    console.log('已应用（跳过）：' + (r.skipped.filter(n => !r.deferred.includes(n)).join(', ') || '(无)'))
    if (r.deferred.length) {
      console.error('⚠️ 迁移未完成：' + r.deferred.join(', ') + ' —— 缺权限/表不存在；下次启动会重试')
      process.exitCode = 1
    }
    if (r.failed) {
      console.error('❌ 迁移失败：' + r.failed.name + ' —— ' + r.failed.error)
      console.error('   失败不写 schema_migrations，下次启动会重试（迁移必须自身幂等）')
      process.exitCode = 1
    }
  } else if (cmd === 'rollback') {
    // 回滚同样是结构变更 → 同样要锁（第 85 轮）
    const r = await withSchemaLock(sequelize, (facade) => mig.rollbackLastMigration({ sequelize: facade }))
    if (r.error) {
      console.error('❌ 回滚未执行：' + r.error)
      process.exitCode = 1
    } else {
      console.log('✅ 已回滚：' + r.rolledBack)
    }
  } else {
    console.error('未知命令：' + cmd + '（可用：status | up | rollback）')
    process.exitCode = 1
  }
} catch (e) {
  console.error('❌ ' + (e?.message || e))
  process.exitCode = 1
} finally {
  await sequelize.close().catch(() => {})
}
