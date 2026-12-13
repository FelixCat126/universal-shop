/** R165 注册礼与自助领券必须保持同一锁顺序，避免模板/用户锁环。 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

describe('register gift lock order', () => {
  it('CLO-1 注册礼先锁模板，再锁用户', () => {
    const file = path.resolve(__dirname, '../../src/server/services/couponService.js')
    const src = fs.readFileSync(file, 'utf8')
    const start = src.indexOf('async function claimRegisterGiftCoupon')
    const end = src.indexOf('export async function grantRegisterGiftCoupons', start)
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const body = src.slice(start, end)
    const templateLock = body.indexOf('lockTemplate(templateId, transaction)')
    const userLock = body.indexOf('User.findByPk(userId')
    expect(templateLock, '未找到模板锁').toBeGreaterThan(-1)
    expect(userLock, '未找到用户锁').toBeGreaterThan(-1)
    expect(templateLock, '锁顺序反了会与自助领券形成模板/用户锁环').toBeLessThan(userLock)
  })
})
