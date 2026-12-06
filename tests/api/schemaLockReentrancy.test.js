/**
 * withSchemaLock 同进程可重入门禁（第 86 轮修的死锁）
 * =======================================================
 *
 * advisory lock 是**会话级**的。外层已经持有这把锁时，内层再从池子里取**另一条连接**
 * 去 `pg_advisory_lock` 就会**自己等自己**，一直到 statement_timeout。
 *
 * 这次在生产上就是这么把部署卡死的：
 *   `scripts/production-deploy-setup.mjs` 先取锁 → 调 `DataSeeder.runProductionUpdate()`
 *   → `smartSync()` → `withSchemaLock` 又取一次 → 5 分钟后 57014 超时。
 *
 * 修法：同进程已持有 → 直接复用外层的连接门面，不再取锁。
 *
 * ⚠️ 前提：同一个进程里不会有**并发**的 withSchemaLock（所有调用点都是顺序的）。
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { withSchemaLock, ADVISORY_LOCK_ID } from '../../src/server/utils/schemaLock.js'
import sequelize from '../../src/server/config/database.js'

describe('withSchemaLock 可重入', () => {
  it('SL-1 外层持锁时内层不再取锁（不会自己等自己）', async () => {
    const started = Date.now()
    const result = await withSchemaLock(sequelize, async (outer) => {
      return await withSchemaLock(sequelize, async (inner) => {
        // 内层拿到的必须是**外层那条连接**的门面（DDL 仍然落在同一条连接上）
        return inner === outer ? 'same-facade' : 'different-facade'
      })
    })
    expect(result).toBe('same-facade')
    // 死锁的话会一直等到 statement_timeout（默认 15s）才报错
    expect(Date.now() - started, '内层不该等锁').toBeLessThan(10_000)
  }, 30_000)

  it('SL-2 结束后锁已释放（另一条连接能取到）', async () => {
    const conn = await sequelize.connectionManager.getConnection()
    try {
      const r = await conn.query(`SELECT pg_try_advisory_lock(${ADVISORY_LOCK_ID}) AS got`)
      const got = r?.rows?.[0]?.got ?? r?.[0]?.got
      expect(got, '锁没释放 —— 之后所有部署都会卡住').toBe(true)
      await conn.query(`SELECT pg_advisory_unlock(${ADVISORY_LOCK_ID})`)
    } finally {
      sequelize.connectionManager.releaseConnection(conn)
    }
  }, 30_000)

  it('SL-5 并发调用不能复用门面（第二个必须等第一个释放锁）', async () => {
    // 第 86 轮修：原来用模块级 held 标记，并发的第二个调用会**直接复用**第一个的连接门面、
    // 跳过取锁（实测第二个在第一个还在跑时就进了临界区）→ 并发 DDL 完全没有互斥。
    // 现在用 AsyncLocalStorage：只有嵌套调用才复用，并发调用必须等 advisory lock。
    const order = []
    let firstFacade = null
    const p1 = withSchemaLock(sequelize, async (facade) => {
      firstFacade = facade
      order.push('A-start')
      await new Promise(r => setTimeout(r, 300))
      order.push('A-end')
      return 'a'
    })
    await new Promise(r => setTimeout(r, 60)) // 让 A 先拿到锁
    const p2 = withSchemaLock(sequelize, async (facade) => {
      order.push('B-start')
      expect(facade, '并发调用不能复用 A 的门面').not.toBe(firstFacade)
      return 'b'
    })
    const [a, b] = await Promise.all([p1, p2])
    expect([a, b]).toEqual(['a', 'b'])
    expect(order, 'B 必须等 A 结束（不能并发进临界区）').toEqual(['A-start', 'A-end', 'B-start'])
  }, 30000)

  it('SL-3 顺序两次调用互不干扰（第二次正常取锁）', async () => {
    const a = await withSchemaLock(sequelize, async () => 'a')
    const b = await withSchemaLock(sequelize, async () => 'b')
    expect([a, b]).toEqual(['a', 'b'])
  }, 30_000)

  it('SL-4 部署数据库脚本必须走 withSchemaLock，不能自己手工 pg_advisory_lock', async () => {
    // 手工取锁不会设置「同进程已持有」标记 → 内层 smartSync() 的 withSchemaLock
    // 会在另一条连接上再取一次锁 → 自己等自己直到超时（生产上卡死 5 分钟）。
    const src = fs.readFileSync(
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../scripts/production-deploy-setup.mjs'),
      'utf8'
    )
    const code = src.split('\n').filter(l => !l.trim().startsWith('*') && !l.trim().startsWith('//')).join('\n')
    expect(code, '部署脚本必须用 withSchemaLock').toMatch(/withSchemaLock\(/)
    expect(code, '不能再手工取 advisory lock（否则可重入标记不会设置）').not.toMatch(/pg_advisory_lock\(/)
  })
})
