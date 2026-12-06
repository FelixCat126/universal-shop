/**
 * 迁移失败必须**可重试**（不能吞错后被记成"已应用"）
 * ========================================================
 *
 * 迁移框架只在 up() 抛错或返回 'skipped' 时**不写** schema_migrations。
 * 021 / 022 原来是 `catch → console.warn` 然后正常返回 →
 * 被记成"已应用" → 下次启动直接跳过 → 索引/列永远缺失，且没有任何补救路径。
 *
 * MR-1 up() 返回 'skipped' → 不写 schema_migrations（下次会重试）
 * MR-2 021 建索引失败 → 返回 'skipped'
 * MR-3 022 加列失败 → 返回 'skipped'
 * MR-4 021 跑完后索引**确实存在**
 * MR-5 022 跑完后列**确实存在**
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TestDatabase } from '../setup/test-database.js'
import { runMigrations, getAppliedMigrations, MIGRATIONS_TABLE } from '@server/migrations/index.js'
import migration021 from '@server/migrations/021_products_list_indexes.js'
import migration022 from '@server/migrations/022_products_description_i18n.js'

const sequelize = () => TestDatabase.getSequelize()

let tmpDir

beforeEach(async () => {
  await TestDatabase.clearAllData()
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'migration-retry-test-'))
})

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe('迁移失败可重试', () => {
  it('MR-1 up() 返回 skipped → 不写 schema_migrations', async () => {
    fs.writeFileSync(path.join(tmpDir, '001_probe.js'), [
      "export default { name: '001_probe', async up () { return 'skipped' } }"
    ].join('\n'), 'utf8')

    const result = await runMigrations({ sequelize: sequelize(), dir: tmpDir })
    expect(result.skipped).toContain('001_probe')
    expect(result.applied).not.toContain('001_probe')

    const applied = await getAppliedMigrations(sequelize())
    expect(applied, 'skipped 的迁移不能被记成已应用').not.toContain('001_probe')
  }, 30000)

  it('MR-7 up() 返回 skipped 的迁移必须进 deferred（「没做成」要能被看见）', async () => {
    // 第 86 轮补：deferred 是启动告警与巡检「迁移未应用」的唯一依据，
    // 以前没有任何门禁断言它 —— 有人把 result.deferred.push 删掉也没人发现。
    fs.writeFileSync(path.join(tmpDir, '002_probe.js'), [
      "export default { name: '002_probe', async up () { return 'skipped' } }"
    ].join('\n'), 'utf8')

    const result = await runMigrations({ sequelize: sequelize(), dir: tmpDir })
    expect(result.deferred, 'deferred 缺失 → 启动告警与巡检都看不到这条').toContain('002_probe')
    expect(result.applied).not.toContain('002_probe')
    expect(
      result.deferred.filter(n => result.applied.includes(n)),
      '同一条迁移不能既「没做成」又「已应用」'
    ).toEqual([])
  }, 30000)

  it('MR-8 migrate.mjs 在 deferred 非空时必须以非零码退出（否则部署会当成成功）', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../../scripts/db/migrate.mjs'), 'utf8')
    expect(src, 'migrate.mjs 里找不到 deferred 的处理').toMatch(/deferred/)
    expect(
      src,
      'deferred 非空必须 process.exitCode = 1 —— 否则「迁移没做成」会被部署当成成功'
    ).toMatch(/deferred\.length[\s\S]{0,240}exitCode\s*=\s*1/)
  })

  it('MR-2 021 建索引失败 → 返回 skipped（不吞错）', async () => {
    const failing = {
      query: async () => { throw new Error('permission denied for index') }
    }
    const outcome = await migration021.up({}, failing)
    expect(outcome, '失败必须返回 skipped，否则会被记成已应用').toBe('skipped')
  }, 30000)

  it('MR-3 022 加列失败 → 返回 skipped（不吞错）', async () => {
    const failing = {
      query: async () => { throw new Error('permission denied for table') }
    }
    const outcome = await migration022.up({}, failing)
    expect(outcome, '失败必须返回 skipped，否则会被记成已应用').toBe('skipped')
  }, 30000)

  it('MR-4 021 跑完后索引确实存在', async () => {
    const outcome = await migration021.up(sequelize().getQueryInterface(), sequelize())
    expect(outcome, '成功的迁移不应返回 skipped').not.toBe('skipped')

    const rows = await sequelize().query(
      `SELECT indexname FROM pg_indexes WHERE tablename = 'products' AND indexname IN ('idx_products_public_list','idx_products_public_list_category','idx_products_updated_at')`,
      { type: 'SELECT' }
    )
    const names = (Array.isArray(rows) ? rows : []).map(r => r.indexname)
    expect(names).toContain('idx_products_public_list')
    expect(names).toContain('idx_products_public_list_category')
    expect(names).toContain('idx_products_updated_at')
  }, 60000)

  it('MR-5 022 跑完后列确实存在', async () => {
    const outcome = await migration022.up(sequelize().getQueryInterface(), sequelize())
    expect(outcome, '成功的迁移不应返回 skipped').not.toBe('skipped')

    const rows = await sequelize().query(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'products' AND column_name IN ('description_th','description_en')`,
      { type: 'SELECT' }
    )
    const names = (Array.isArray(rows) ? rows : []).map(r => r.column_name)
    expect(names).toContain('description_th')
    expect(names).toContain('description_en')
  }, 60000)

  it('MR-6 迁移记录表存在（回归：框架本身没坏）', async () => {
    const rows = await sequelize().query(
      `SELECT name FROM ${MIGRATIONS_TABLE} LIMIT 1`,
      { type: 'SELECT' }
    )
    expect(Array.isArray(rows)).toBe(true)
  }, 30000)
})