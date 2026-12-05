/**
 * 合作方端的服务端消息降级（第 83 轮）
 * =====================================
 *
 * ## 背景
 *
 * 第 81 轮只在门户 / 管理端接了服务端消息降级（它们用 axios），
 * 合作方端用 fetch 所以**没接** —— 界面切到泰文/英文时，
 * 服务端的中文错误提示照样整句甩给用户。
 *
 * 本轮接上，并保留第 48 轮特意做的"把服务端原因带到登录页"：
 * 只是那个原因现在**按界面语言**给（中文界面照旧用服务端原文）。
 *
 * ## 用例
 *
 *   PL-1 错误响应降级 / 成功响应不动 / 中文界面不动 / 非中文消息不降级
 *   PL-2 登出原因按界面语言本地化（**不能只看状态码**：403 有四种含义）
 *   PL-3 三个语言包都有 login.sessionExpired
 *   PL-4 store 真的接上了（不是只导出了两个函数）
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { applyServerMessageLocale, logoutNotice } from '../../src/partner/stores/partner.js'

const ROOT = resolve(process.cwd())
const translate = (key) => 'T:' + key

describe('合作方端：服务端消息降级', () => {
  it('PL-1 错误响应降级、成功响应不动、中文界面不动', () => {
    // 泰文界面 + 错误 → 降级到 messageRaw
    const err = { success: false, message: '库存不足' }
    applyServerMessageLocale(400, err, 'th-TH')
    expect(err.message, '泰文界面不该再拿到中文提示').toBeUndefined()
    expect(err.messageRaw, '原文不能丢').toBe('库存不足')

    // 成功响应：**带 data 载荷**的保留（信息在数据里）
    const ok = { success: true, message: '下单成功', data: { id: 1 } }
    applyServerMessageLocale(200, ok, 'th-TH')
    expect(ok.message).toBe('下单成功')

    // 成功响应：**纯文案型**的也降级（第 86 轮）—— 不然非中文界面照样甩中文
    const pure = { success: true, message: '下单成功' }
    applyServerMessageLocale(200, pure, 'th-TH')
    expect(pure.message).toBeUndefined()
    expect(pure.messageRaw).toBe('下单成功')

    // 200 但 success:false 也要降级
    const soft = { success: false, message: '起订量不足' }
    applyServerMessageLocale(200, soft, 'th-TH')
    expect(soft.message).toBeUndefined()
    expect(soft.messageRaw).toBe('起订量不足')

    // 中文界面一律不动（服务端那句更具体）
    const zh = { success: false, message: '库存不足' }
    applyServerMessageLocale(400, zh, 'zh-CN')
    expect(zh.message).toBe('库存不足')

    // 混着拉丁字母的（SKU / 订单号 / 错误码）保留原文
    const mixed = { success: false, message: 'SKU 库存不足' }
    applyServerMessageLocale(400, mixed, 'th-TH')
    expect(mixed.message).toBe('SKU 库存不足')

    // 非对象原样返回
    expect(applyServerMessageLocale(500, null, 'th-TH')).toBeNull()
  })

  it('PL-2 登出原因按界面语言本地化（不能只看状态码）', () => {
    // 中文界面：服务端原文（第 48 轮特意保留）
    expect(logoutNotice(403, '合作方账号不可用', 'zh-CN', translate)).toBe('合作方账号不可用')

    // 账号停用 → accountDisabled
    expect(logoutNotice(403, '合作方账号不可用', 'th-TH', translate)).toBe('T:login.accountDisabled')
    expect(logoutNotice(403, '合作方账号不可用', 'en-US', translate)).toBe('T:login.accountDisabled')

    // 403 但不是账号停用 → 绝不能说成"账号被停用"
    expect(logoutNotice(403, '无效的认证令牌', 'th-TH', translate)).toBe('T:login.sessionExpired')
    expect(logoutNotice(403, '非合作方令牌', 'th-TH', translate)).toBe('T:login.sessionExpired')

    // 401
    expect(logoutNotice(401, '登录状态已失效，请重新登录', 'th-TH', translate)).toBe('T:login.sessionExpired')
    expect(logoutNotice(401, '缺少认证令牌', 'th-TH', translate)).toBe('T:login.sessionExpired')

    // 认不出的文案 → 不会误导的兜底
    expect(logoutNotice(403, '请先修改密码', 'th-TH', translate)).toBe('T:login.sessionExpired')
    expect(logoutNotice(403, '', 'th-TH', translate)).toBe('T:login.sessionExpired')
  })

  it('PL-3 三个语言包都有 login.sessionExpired', () => {
    for (const locale of ['zh-CN', 'en-US', 'th-TH']) {
      const src = readFileSync(resolve(ROOT, 'src/partner/i18n/' + locale + '.js'), 'utf8')
      expect(src, locale + ' 缺 login.sessionExpired（登出提示要用）').toMatch(/sessionExpired:/)
    }
  })

  it('PL-4 store 真的接上了（不是只导出两个函数）', () => {
    const src = readFileSync(resolve(ROOT, 'src/partner/stores/partner.js'), 'utf8')
    expect(src, '应引入共享的降级工具').toMatch(/import \{ demoteServerMessage \} from '\.\.\/\.\.\/utils\/serverMessageLocale\.js'/)
    expect(src, 'api() 应返回降级后的响应').toMatch(/return demotedResponse\(res\)/)
    expect(src, 'login() 应走降级').toMatch(/applyServerMessageLocale\(res\.status, raw, currentLocale\(\)\)/)
    expect(src, '登出原因应本地化').toMatch(/logoutNotice\(res\.status, serverMessage, currentLocale\(\), t\)/)
  })
})
