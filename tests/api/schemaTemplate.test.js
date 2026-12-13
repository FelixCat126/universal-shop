import { describe, it, expect } from 'vitest'
import { QueryTypes } from 'sequelize'
import { Client } from 'pg'
import { TestDatabase } from '../setup/test-database.js'

async function objects (schema) {
  // 独立连接 + 固定 search_path：pg_get_expr/indexdef 才能在两个 schema 下按同一口径反序列化。
  const client = new Client({ connectionString: process.env.DATABASE_URL_TEST })
  await client.connect()
  try {
    await client.query(`SET search_path TO "${schema}"`)
    const query = async sql => {
      const result = await client.query(sql.replaceAll(':schema', '$1'), [schema])
      return result.rows
    }
    const tables = await query(`SELECT table_name FROM information_schema.tables
      WHERE table_schema=:schema AND table_type='BASE TABLE' ORDER BY table_name`)
    const columns = await query(`SELECT table_name,column_name,column_default,is_nullable,data_type,udt_name
      FROM information_schema.columns WHERE table_schema=:schema
      ORDER BY table_name,column_name`)
    const indexes = await query(`SELECT indexname,indexdef FROM pg_indexes
      WHERE schemaname=:schema ORDER BY indexname`)
    const constraints = await query(`SELECT conname,contype,pg_get_constraintdef(oid) AS definition
      FROM pg_constraint WHERE connamespace=:schema::regnamespace ORDER BY conname,contype`)
    const enums = await query(`SELECT t.typname,string_agg(e.enumlabel,',' ORDER BY e.enumsortorder) AS labels
      FROM pg_type t JOIN pg_enum e ON e.enumtypid=t.oid
      WHERE t.typnamespace=:schema::regnamespace GROUP BY t.typname ORDER BY t.typname`)
    const sequences = await query(`SELECT sequence_name FROM information_schema.sequences
      WHERE sequence_schema=:schema ORDER BY sequence_name`)
    return JSON.stringify({ tables, columns, indexes, constraints, enums, sequences })
      .replaceAll(schema, '<schema>')
  } finally {
    await client.end()
  }
}

describe('后端 schema 模板等价性', () => {
  it('ST-1 克隆与模板的表、列、索引、约束、enum、序列定义一致', async () => {
    const db = TestDatabase.getSequelize()
    const current = db.options.define.schema
    const template = process.env.TEST_SCHEMA_TEMPLATE
    expect(current).toBeTruthy()
    const currentObjects = await objects(current)
    if (template) {
      expect(currentObjects).toBe(await objects(template))
    } else {
      // 无 pg_dump 的回退路径也必须具备生产关键约束，不能退化成空壳 schema。
      const parsed = JSON.parse(currentObjects)
      expect(parsed.tables.length).toBeGreaterThan(20)
      expect(parsed.indexes.some(i => i.indexname === 'uniq_orders_user_client_key')).toBe(true)
      expect(parsed.indexes.some(i => i.indexname === 'uniq_partner_orders_partner_client_key')).toBe(true)
    }
  })

  it('ST-2 每个默认值序列的实际 OID 都属于当前文件 schema', async () => {
    const db = TestDatabase.getSequelize()
    const current = db.options.define.schema
    const template = process.env.TEST_SCHEMA_TEMPLATE
    const rows = await db.query(`SELECT c.table_name,c.column_name,
      pg_get_serial_sequence(c.table_name,c.column_name) AS sequence,
      sn.nspname AS sequence_schema
      FROM information_schema.columns c
      JOIN pg_class sc ON sc.oid=pg_get_serial_sequence(c.table_name,c.column_name)::regclass
      JOIN pg_namespace sn ON sn.oid=sc.relnamespace
      WHERE c.table_schema=:schema AND c.column_default LIKE 'nextval%'
      ORDER BY c.table_name,c.column_name`, {
      replacements: { schema: current },
      type: QueryTypes.SELECT
    })
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      expect(row.sequence_schema).toBe(current)
      if (template) expect(row.sequence).not.toContain(template)
    }
  })

  it('ST-3 模板恢复后连接仍指向当前 schema，裸 SQL 不会落到空 search_path', async () => {
    const db = TestDatabase.getSequelize()
    const current = db.options.define.schema
    const rows = await db.query('SELECT current_schema() AS schema', { type: QueryTypes.SELECT })
    expect(rows[0].schema).toBe(current)
    const tables = await db.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema=current_schema() AND table_name='after_sales'", {
      type: QueryTypes.SELECT
    })
    expect(tables[0].n).toBe(1)
  })
})
