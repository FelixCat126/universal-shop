import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { Client } from 'pg'

const execFileAsync = promisify(execFile)

/**
 * 每轮后端测试只完整建表一次；各文件随后把这份 DDL 恢复进自己的 schema。
 * pg_dump 不可用或模板不完整时明确回退原有 syncModels + prepareSchema。
 */
export default async function setupSchemaTemplate () {
  process.env.NODE_ENV = 'test'
  process.env.DATABASE_URL_TEST = process.env.DATABASE_URL_TEST ||
    'postgres://shop:shop@127.0.0.1:5432/shop_test'
  const runId = process.env.TEST_RUN_ID || `${process.pid}-${Date.now()}`
  process.env.TEST_RUN_ID = runId
  const template = `t_${process.pid}_${Date.now()}_template`
  const dumpFile = path.join(os.tmpdir(), `shop-test-schema-${runId}.sql`)
  let templateReady = false

  const dropTemplate = async () => {
    if (process.env.TEST_KEEP_SCHEMA_TEMPLATE === '1') {
      console.log(`⚠️ 保留调试模板 ${template} 与 ${dumpFile}`)
      return
    }
    const client = new Client({ connectionString: process.env.DATABASE_URL_TEST })
    try {
      await client.connect()
      await client.query(`DROP SCHEMA IF EXISTS "${template}" CASCADE`)
    } catch {
      // 清理失败只影响临时 schema；下轮 stale-schema 清理会再处理。
    } finally {
      await client.end().catch(() => {})
    }
    await fs.rm(dumpFile, { force: true })
    const dbName = new URL(process.env.DATABASE_URL_TEST).pathname.split('/').filter(Boolean).pop() || 'shop_test'
    await fs.rm(path.join(os.tmpdir(), `.shop-test-schema-${dbName}-${template}.marker`), { force: true })
  }

  try {
    // 多个迁移用 schema 限定的 public.gin_trgm_ops；这是数据库级测试前置，
    // 不属于任何单文件 schema。若库已安装扩展，IF NOT EXISTS 只是幂等检查。
    const extensionClient = new Client({ connectionString: process.env.DATABASE_URL_TEST })
    try {
      await extensionClient.connect()
      await extensionClient.query('SET search_path TO public')
      await extensionClient.query('CREATE EXTENSION IF NOT EXISTS pg_trgm')
    } finally {
      await extensionClient.end().catch(() => {})
    }

    const { default: sequelize } = await import('../../src/server/config/database.js')
    const { TestDatabase } = await import('./test-database.js')
    sequelize.options.define.schema = template
    sequelize.dialect.queryGenerator.options.schema = template
    TestDatabase.installSchemaHook(sequelize, template)
    TestDatabase.patchDescribeTableQuery(sequelize)
    TestDatabase.setSchema(template)
    await TestDatabase.initialize()
    await TestDatabase.syncModels()
    const { prepareSchema } = await import('../../src/server/utils/schemaEnsures.js')
    await prepareSchema()
    await TestDatabase.getSequelize().close()

    const { stdout } = await execFileAsync(
      process.env.PG_DUMP_BIN || 'pg_dump',
      [
        '--schema-only', '--no-owner', '--no-privileges',
        '--schema', template, process.env.DATABASE_URL_TEST
      ],
      { timeout: 60_000, maxBuffer: 64 * 1024 * 1024 }
    )
    if (!stdout.includes('CREATE TABLE') ||
        !stdout.includes('uniq_orders_user_client_key') ||
        !stdout.includes('uniq_partner_orders_partner_client_key')) {
      throw new Error('模板 DDL 缺表或幂等唯一索引')
    }
    await fs.writeFile(dumpFile, stdout, 'utf8')
    process.env.TEST_SCHEMA_TEMPLATE = template
    process.env.TEST_SCHEMA_TEMPLATE_SQL = dumpFile
    templateReady = true
    console.log(`⚡ 后端 schema 模板已生成：${template}；各文件仍使用独立 schema`)
  } catch (error) {
    delete process.env.TEST_SCHEMA_TEMPLATE
    delete process.env.TEST_SCHEMA_TEMPLATE_SQL
    console.warn(`⚠️ schema 模板不可用，回退逐文件完整建表：${error.message}`)
  }

  if (!templateReady) await dropTemplate()
  return async () => {
    await dropTemplate()
  }
}
