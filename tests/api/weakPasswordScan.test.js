/**
 * 弱口令扫描的护栏（第 72 轮）
 * ==============================
 *
 * 这个扫描器存在的理由：数据不变量只查"**默认口令**"，
 * 查不到"**用户自己设的弱口令**" ——
 * 而第 72 轮体检撞出来的 4 个弱口令账号（合作方 2 个 + 客户 2 个，全是 123456）
 * 正是这一类。
 *
 * ## 用例
 *
 *   WP-1 命中弱口令 → 报出来（含账号与命中哪个口令）
 *   WP-2 没命中 → 空结果
 *   WP-3 一个账号只报一次（不重复刷屏）
 *   WP-4 hash 坏了/为空 → 跳过，不能把扫描器搞崩
 *   WP-5 候选表短且不含真实系统密钥（不制造假命中）
 */
import { describe, it, expect } from 'vitest'
import bcrypt from 'bcrypt'
import { findWeakPasswords, asRows, CANDIDATES } from '../../scripts/security/weak-password-scan.mjs'

describe('弱口令扫描', () => {
  it('WP-0 行形状归一化（sequelize 的返回形状不固定）', () => {
    const rows = [{ account: 'a' }]
    expect(asRows([rows, { meta: 1 }])).toEqual(rows)
    expect(asRows(rows)).toEqual(rows)
    expect(asRows({ rows })).toEqual(rows)
    expect(asRows([{ rows }])).toEqual(rows)
    expect(asRows(null)).toEqual([])
    expect(asRows(undefined)).toEqual([])
  })

  it('WP-1 命中弱口令 → 报出账号与命中的口令', async () => {
    const hash = await bcrypt.hash('123456', 10)
    const hits = await findWeakPasswords([
      { kind: '合作方', account: 'test', hash, mustReset: true }
    ])
    expect(hits.length).toBe(1)
    expect(hits[0]).toMatchObject({ kind: '合作方', account: 'test', password: '123456', mustReset: true })
  })

  it('WP-2 没命中 → 空结果', async () => {
    const hash = await bcrypt.hash('一个很长的随机密码-9f2a!xQ', 10)
    const hits = await findWeakPasswords([
      { kind: '用户', account: 'u1', hash, mustReset: false }
    ])
    expect(hits.length).toBe(0)
  })

  it('WP-3 一个账号只报一次（不重复刷屏）', async () => {
    const hash = await bcrypt.hash('123456', 10)
    const hits = await findWeakPasswords([
      { kind: '用户', account: 'u1', hash, mustReset: false }
    ])
    expect(hits.length).toBe(1)
  })

  it('WP-4 hash 坏了/为空 → 跳过，不能把扫描器搞崩', async () => {
    const hits = await findWeakPasswords([
      { kind: '用户', account: 'bad', hash: 'not-a-bcrypt-hash', mustReset: false },
      { kind: '用户', account: 'empty', hash: '', mustReset: false },
      { kind: '用户', account: 'null', hash: null, mustReset: false }
    ])
    expect(Array.isArray(hits)).toBe(true)
    expect(hits.length).toBe(0)
  })

  it('WP-5 候选表短、且不含系统密钥类字符串（不制造假命中）', () => {
    expect(CANDIDATES.length).toBeLessThanOrEqual(20)
    // 不该把系统里的真密钥/口令放进来当"弱口令"
    for (const c of CANDIDATES) {
      expect(c.length).toBeGreaterThanOrEqual(4)
      expect(c).not.toMatch(/jwt|secret|admin@123456|test-jwt-secret/i)
    }
  })
})
