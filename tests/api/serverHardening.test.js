/**
 * 后端加固（限流 / 密钥比较 / 验证码密钥 / CSV 脱敏 / 导入模式收敛 / 行校验）
 * ==================================================================
 *
 * SH-1 admin /me/password 挂 writeLimiter（自助改密被爆破）
 * SH-2 partner /me/password 挂 writeLimiter（同上）
 * SH-3 INIT_SECRET 用常量时间比较（时序攻击）
 * SH-4 验证码密钥：生产缺配置直接起不来；非生产从 JWT_SECRET 派生（不留固定字面量）
 * SH-5 CSV 公式注入防护只有一份实现（csvExporter 复用 sanitizeCell）
 * SH-6 导入模式归一收敛到 csvTable.js（三个服务原本各一份逐字相同的拷贝）
 * SH-7 合作方行的登录名判重在**行校验里**（validateUserRow 同口径）
 */
import { describe, it, expect } from 'vitest'
import { sanitizeCell } from '@server/utils/sanitizeCell.js'
import { csvCell } from '@server/utils/csvExporter.js'
import { normalizeImportMode as sharedNormalize, IMPORT_MODES as SHARED_MODES } from '@server/utils/csvTable.js'
import { normalizeImportMode as userNormalize } from '@server/services/userCsvService.js'
import { normalizeImportMode as partnerNormalize } from '@server/services/partnerCsvService.js'
import { normalizeImportMode as productNormalize } from '@server/services/productCsvService.js'
import { validatePartnerRow } from '@server/services/partnerCsvService.js'
import { safeCompareSecret } from '@server/utils/secretCompare.js'
import { resolveCaptchaSecret } from '@server/utils/captcha.js'
import adminRoutes from '@server/routes/adminRoutes.js'
import partnerRoutes from '@server/routes/partnerRoutes.js'

/** 取某条路由上的中间件名字（用来断言"挂了限流"） */
function handlerNames (router, method, path) {
  const layer = router.stack.find(l => l.route && l.route.path === path && l.route.methods[method])
  return layer ? layer.route.stack.map(s => s.handle?.name) : []
}

describe('后端加固', () => {
  it('SH-1 admin 自助改密挂了 writeLimiter', () => {
    const names = handlerNames(adminRoutes, 'put', '/me/password')
    expect(names.length).toBeGreaterThan(0)
    expect(names, 'PUT /api/admin/me/password 必须有限流（防会话被盗后爆破旧密码）').toContain('rateLimiter')
  })

  it('SH-2 partner 自助改密挂了 writeLimiter', () => {
    const names = handlerNames(partnerRoutes, 'put', '/me/password')
    expect(names.length).toBeGreaterThan(0)
    expect(names, 'PUT /api/partner/me/password 必须有限流').toContain('rateLimiter')
  })

  it('SH-3 INIT_SECRET 用常量时间比较', () => {
    expect(safeCompareSecret('abc', 'abc')).toBe(true)
    expect(safeCompareSecret('abc', 'abd')).toBe(false)
    // 长度不等不能抛异常（timingSafeEqual 对不等长会抛，而抛与不抛的耗时差本身就是泄露）
    expect(() => safeCompareSecret('abc', 'abcdef')).not.toThrow()
    expect(safeCompareSecret('abc', 'abcdef')).toBe(false)
    expect(safeCompareSecret('', '')).toBe(true)
    expect(safeCompareSecret(undefined, '')).toBe(true)
  })

  it('SH-4 验证码密钥：生产缺配置 → 启动失败；非生产 → 派生', () => {
    // 生产：缺 CAPTCHA_SECRET 直接抛错（与 config/jwtSecret.js 同一口径）
    expect(() => resolveCaptchaSecret({ NODE_ENV: 'production' })).toThrow(/CAPTCHA_SECRET/)
    expect(() => resolveCaptchaSecret({ NODE_ENV: 'production', CAPTCHA_SECRET: 'too-short' }))
      .toThrow(/CAPTCHA_SECRET/)
    const configured = 'k'.repeat(40)
    expect(resolveCaptchaSecret({ NODE_ENV: 'production', CAPTCHA_SECRET: configured })).toBe(configured)

    // env.example 里的示例值是**公开字面量**，当成密钥用等于没有密钥
    expect(() => resolveCaptchaSecret({
      NODE_ENV: 'production',
      CAPTCHA_SECRET: 'your-very-secure-captcha-secret-32+chars'
    })).toThrow(/CAPTCHA_SECRET/)

    // 非生产：从 JWT_SECRET 派生，且**不含任何固定字面量**
    const derived = resolveCaptchaSecret({ NODE_ENV: 'test', JWT_SECRET: 'j'.repeat(40) })
    expect(derived).not.toContain('dev-captcha-secret')
    expect(derived.length).toBeGreaterThanOrEqual(32)
    // 不同主密钥 → 不同子密钥（密钥边界仍然存在）
    const other = resolveCaptchaSecret({ NODE_ENV: 'test', JWT_SECRET: 'k'.repeat(40) })
    expect(other).not.toBe(derived)
  })

  it('SH-5 CSV 公式注入防护只有一份实现', () => {
    const cases = [
      '+66812345678', // 泰国手机号：**不能**被污染
      '-5',
      '0812345678',
      '=1+1',
      '@SUM(A1)',
      '|calc',
      '普通文本'
    ]
    for (const value of cases) {
      expect(csvCell(value), `csvCell 与 sanitizeCell 必须一致：${value}`).toBe(sanitizeCell(value))
    }
    // 关键回归：手机号绝不能被加撇号
    expect(csvCell('+66812345678')).toBe('+66812345678')
    expect(sanitizeCell('+66812345678')).toBe('+66812345678')
    // 公式必须被拦下
    expect(csvCell('=1+1')).toBe("'=1+1")
  })

  it('SH-6 导入模式归一收敛到 csvTable.js', () => {
    expect(userNormalize).toBe(sharedNormalize)
    expect(partnerNormalize).toBe(sharedNormalize)
    expect(productNormalize).toBe(sharedNormalize)
    expect(SHARED_MODES).toEqual(['strict', 'skip'])
    expect(sharedNormalize(undefined)).toBe('strict')
    expect(sharedNormalize('BOGUS')).toBe('strict')
    expect(sharedNormalize('SKIP')).toBe('skip')
  })

  it('SH-7 合作方行的登录名判重在行校验里', () => {
    const loginMap = new Map([['taken_login', 7]])

    const dup = validatePartnerRow({ login: 'taken_login', display_name: '商家' }, { loginMap })
    expect(dup.errors.some(e => String(e).includes('已被占用')), '新建撞名必须报错').toBe(true)

    // 自己不算占用（更新时登录名不变是正常的）
    const self = validatePartnerRow({ id: 7, login: 'taken_login' }, { loginMap })
    expect(self.errors.some(e => String(e).includes('已被占用'))).toBe(false)

    // 不给 existing 时不做唯一性判断（与 validateUserRow 同一口径）
    const noExisting = validatePartnerRow({ login: 'taken_login' }, null)
    expect(noExisting.errors.some(e => String(e).includes('已被占用'))).toBe(false)
  })
})