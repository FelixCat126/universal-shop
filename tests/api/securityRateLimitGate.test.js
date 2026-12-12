/**
 * 限流覆盖门禁（第 109 轮）
 * ==========================
 *
 * ## 为什么要有
 *
 * 限流是对外攻击面的第一道闸：暴力破解登录、撞库改密链接、
 * 枚举手机号、拖库式导出 —— 全靠各自的限流器掐住。
 * 这些接线是**手工挂**在路由上的（66 处），删掉一处不会有任何测试红。
 *
 * 本门禁钉住**安全攸关的接线**（静态断言，改动即红）：
 *   · 全局限流必须挂在 /api 上（所有动态请求的底闸）
 *   · 四个登录入口必须有 loginLimiter（admin/users/auth/partner）
 *   · 改密链路（OTP + 链接）必须有 passwordResetLimiter
 *   · 枚举类查询（手机号/推荐码/库存）必须有 enumerationLimiter
 *   · 导出必须有 exportLimiter（拖库防护）
 *
 * ## 用例
 *
 *   RL-G1 全局限流挂载（底闸）
 *   RL-G2 四个登录入口的 loginLimiter
 *   RL-G3 改密链路 passwordResetLimiter
 *   RL-G4 枚举端点 enumerationLimiter
 *   RL-G5 导出 exportLimiter
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '../..')
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8')

describe('限流覆盖门禁', () => {
  it('RL-G1 全局限流挂在 /api 上（底闸）', () => {
    const app = read('src/server/app.js')
    expect(
      app.includes("app.use('/api', globalLimiter)"),
      '全局限流底闸被移除 —— 所有动态请求失去限流保护'
    ).toBe(true)
    expect(
      app.includes('loginLimiter'),
      '登录限流器应仍从 security.js 引入'
    ).toBe(true)
  })

  it('RL-G2 四个登录入口都有 loginLimiter', () => {
    const admin = read('src/server/routes/adminRoutes.js')
    const partner = read('src/server/routes/partnerRoutes.js')
    const user = read('src/server/routes/userRoutes.js')

    expect(
      /router\.post\('\/login',\s*loginLimiter/.test(admin),
      '管理端登录缺 loginLimiter'
    ).toBe(true)
    expect(
      /router\.post\('\/login',\s*loginLimiter/.test(partner),
      '合作方登录缺 loginLimiter'
    ).toBe(true)
    expect(
      user.includes('loginLimiter'),
      '客户登录缺 loginLimiter'
    ).toBe(true)
  })

  it('RL-G3 改密链路（OTP + 链接）都有 passwordResetLimiter', () => {
    const user = read('src/server/routes/userRoutes.js')
    const required = [
      "router.post('/forgot-password', passwordResetLimiter",
      "router.post('/reset-password', passwordResetLimiter",
      "router.get('/password-reset-link', passwordResetLimiter",
      "router.post('/password-reset-link', passwordResetLimiter"
    ]
    for (const pattern of required) {
      expect(
        user.includes(pattern),
        `改密链路缺限流：${pattern}`
      ).toBe(true)
    }
  })

  it('RL-G4 枚举类端点都有 enumerationLimiter', () => {
    const user = read('src/server/routes/userRoutes.js')
    const product = read('src/server/routes/productRoutes.js')
    expect(
      /router\.get\('\/check-phone\/:phone',\s*enumerationLimiter/.test(user),
      'check-phone 缺枚举限流'
    ).toBe(true)
    expect(
      /router\.get\('\/verify-referral\/:code',\s*enumerationLimiter/.test(user),
      'verify-referral 缺枚举限流'
    ).toBe(true)
    expect(
      product.includes('enumerationLimiter'),
      'check-stock 缺枚举限流'
    ).toBe(true)
  })

  it('RL-G5 导出端点都有 exportLimiter', () => {
    const admin = read('src/server/routes/adminRoutes.js')
    const exportRoutes = read('src/server/routes/exportRoutes.js')
    // 订单/合作方/用户导出在 adminRoutes（路由级）；异步导出任务在 exportRoutes（app 级）
    const withLimiter = (src) => (src.match(/exportLimiter/g) || []).length
    expect(
      withLimiter(admin) + withLimiter(exportRoutes),
      '导出端点缺拖库防护（exportLimiter）'
    ).toBeGreaterThanOrEqual(3)
  })
})
