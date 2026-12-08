/**
 * 合作方口令哈希守卫（第 96 轮）
 * =================================
 *
 * ## 事故
 *
 * `Partner` 的钩子原来这样判断「这个值是不是已经哈希过」：
 *
 *   if (row.password && !row.password.startsWith('$2')) { hash }
 *
 * 而随机临时密码（`utils/temporaryPassword.js`）的字符集里有 `$`（SPECIAL）和 `2`（DIGITS），
 * 12 位随机串**有机会以 `$2` 开头**（约 1/4000）→ 钩子跳过哈希 →
 *   1. **明文口令入库**（安全问题）；
 *   2. 这个账号用初始密码**永远登不进去**（bcrypt.compare(明文, 明文) 必然 false）。
 * 部署回归里的 `partnerCsv.test.js` PCV-9 就是撞上这个才红的。
 *
 * `User` / `Administrator` 是无条件哈希，没有这个问题。
 *
 * ## 这里守什么
 *
 *   PH-1 以 `$2` 开头但**不是**合法 bcrypt 哈希的明文 → 必须被哈希，且能用它登录
 *   PH-2 传入**已经是**合法 bcrypt 哈希的值 → 不许二次哈希（值保持不变）
 *   PH-3 普通明文 → 正常哈希（回归）
 *   PH-4 更新路径（beforeUpdate）同样两条
 */
import { describe, it, expect } from 'vitest'
import bcrypt from 'bcrypt'
import { TestDatabase } from '../setup/test-database.js'

const BCRYPT_RE = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/

async function createPartner (password) {
  const { Partner } = TestDatabase.getSequelize().models
  return Partner.create({
    login: 'ph_' + Math.random().toString(36).slice(2, 10),
    password,
    account_kind: 'dealer',
    discount_percent: 0,
    is_active: true
  })
}

describe('合作方口令哈希守卫', () => {
  it('PH-1 以 $2 开头但不是合法哈希的明文，必须被哈希且能登录', async () => {
    const plain = '$2ab$not-a-real-hash'
    const p = await createPartner(plain)
    expect(p.password, '明文不能入库').not.toBe(plain)
    expect(p.password).toMatch(BCRYPT_RE)
    expect(await p.validatePassword(plain)).toBe(true)
  })

  it('PH-2 已经是合法 bcrypt 哈希的值，不许二次哈希', async () => {
    const plain = 'Abcd1234'
    const hash = await bcrypt.hash(plain, 10)
    const p = await createPartner(hash)
    expect(p.password, '合法哈希必须原样保留').toBe(hash)
    expect(await p.validatePassword(plain)).toBe(true)
  })

  it('PH-3 普通明文正常哈希（回归）', async () => {
    const plain = 'Abcd1234'
    const p = await createPartner(plain)
    expect(p.password).toMatch(BCRYPT_RE)
    expect(await p.validatePassword(plain)).toBe(true)
    expect(await p.validatePassword('wrong')).toBe(false)
  })

  it('PH-4 更新路径：以 $2 开头的明文要哈希；合法哈希不再哈希', async () => {
    const { Partner } = TestDatabase.getSequelize().models
    const p = await createPartner('Abcd1234')

    const tricky = '$2xy$still-not-a-hash'
    p.password = tricky
    await p.save()
    const reloaded1 = await Partner.findByPk(p.id)
    expect(reloaded1.password).toMatch(BCRYPT_RE)
    expect(await reloaded1.validatePassword(tricky)).toBe(true)

    const hash = await bcrypt.hash('Zzzz9999', 10)
    reloaded1.password = hash
    await reloaded1.save()
    const reloaded2 = await Partner.findByPk(p.id)
    expect(reloaded2.password, '合法哈希必须原样保留').toBe(hash)
    expect(await reloaded2.validatePassword('Zzzz9999')).toBe(true)
  })
})
