/**
 * 服务端消息的语言降级（第 81 轮）
 * ==================================
 *
 * ## 背景
 *
 * **后端的消息只有中文**（`src/server/utils/validationMessages.js` 明说了：
 * "后端没有 Accept-Language 处理"）。
 *
 * 前端有 140 多处是 `data.message || t('...')` —— **服务端的优先**。
 * 界面切到泰文/英文时，任何一条后端错误提示都会把**一整句中文**甩给用户。
 *
 * ## 这里守什么
 *
 *   · 只有**纯中文**的消息才降级（混着拉丁字母的 —— 商品名、订单号、错误码 —— 保留）
 *   · **界面是中文时不动**（服务端那句"库存不足"比通用的"操作失败"有用）
 *   · **成功响应也降级**（第 86 轮）：带 `data` 载荷的保留，纯文案型成功消息降级
 *   · 原文不丢：挪到 `messageRaw`
 */
import { describe, it, expect } from 'vitest'
import {
  looksChinese,
  demoteServerMessage,
  installServerMessageLocale
} from '../../src/utils/serverMessageLocale.js'

describe('服务端消息的语言降级', () => {
  it('looksChinese 只认纯中文', () => {
    expect(looksChinese('库存不足')).toBe(true)
    expect(looksChinese('合作方账号不可用，请联系管理员')).toBe(true)
    // 混着拉丁字母的 —— 是专有名词/编码，保留原文
    expect(looksChinese('SKU 库存不足')).toBe(false)
    expect(looksChinese('ORD1779468118144DP4KV7')).toBe(false)
    expect(looksChinese('Out of stock')).toBe(false)
    expect(looksChinese('')).toBe(false)
    expect(looksChinese(null)).toBe(false)
  })

  it('界面是中文 → 一律不动', () => {
    const payload = { success: false, message: '库存不足' }
    demoteServerMessage(payload, 'zh-CN')
    expect(payload.message).toBe('库存不足')
    expect(payload.messageRaw).toBeUndefined()
  })

  it('界面不是中文 → 降级，原文挪到 messageRaw', () => {
    const payload = { success: false, message: '库存不足' }
    demoteServerMessage(payload, 'th-TH')
    expect(payload.message, '中文消息应被摘掉，让调用点用本地化文案').toBeUndefined()
    expect(payload.messageRaw, '原文不能丢').toBe('库存不足')
  })

  it('非中文消息不降级（专有名词/编码保留）', () => {
    const payload = { success: false, message: 'SKU ABC-123 库存不足' }
    demoteServerMessage(payload, 'en-US')
    expect(payload.message).toBe('SKU ABC-123 库存不足')
    expect(payload.messageRaw).toBeUndefined()
  })

  it('成功响应：带 data 载荷的保留，纯文案的成功消息也降级（第 86 轮 · M11）', () => {
    // 带 data 载荷 → message 只是句前缀，信息在数据里 → 保留
    const withData = { success: true, message: '图片上传成功', data: { url: '/uploads/a.png' } }
    demoteServerMessage(withData, 'th-TH')
    expect(withData.message).toBe('图片上传成功')
    expect(withData.messageRaw).toBeUndefined()

    // 纯文案型成功消息（没有 data）→ 降级，否则非中文界面照样甩一句中文
    const pure = { success: true, message: '密码重置成功，请使用新密码登录' }
    demoteServerMessage(pure, 'th-TH')
    expect(pure.message, '纯文案型成功消息应被摘掉，让调用点用本地化文案').toBeUndefined()
    expect(pure.messageRaw, '原文不能丢').toBe('密码重置成功，请使用新密码登录')

    // 空 data（空对象/空数组）不算"有载荷" → 仍然降级
    const emptyData = { success: true, message: '操作成功', data: {} }
    demoteServerMessage(emptyData, 'en-US')
    expect(emptyData.message).toBeUndefined()
    expect(emptyData.messageRaw).toBe('操作成功')
  });

  it('中文界面下成功响应照样不动', () => {
    const ok = { success: true, message: '密码重置成功，请使用新密码登录' }
    demoteServerMessage(ok, 'zh-CN')
    expect(ok.message).toBe('密码重置成功，请使用新密码登录')
    expect(ok.messageRaw).toBeUndefined()
  })

  it('拦截器：200 里的 success:false 也要降级', async () => {
    // 造一个最小 axios 实例
    const handlers = { use: null }
    const instance = {
      interceptors: {
        response: {
          use (ok, err) { handlers.use = ok; handlers.err = err }
        }
      }
    }
    installServerMessageLocale(instance, () => 'th-TH')

    // 200 + success:false（后端有些接口用 200 带业务失败）
    const res = { status: 200, data: { success: false, message: '库存不足' } }
    handlers.use(res)
    expect(res.data.message).toBeUndefined()
    expect(res.data.messageRaw).toBe('库存不足')

    // 200 + success:true + 无 data → 纯文案型成功消息，也降级（第 86 轮）
    const okRes = { status: 200, data: { success: true, message: '操作成功' } }
    handlers.use(okRes)
    expect(okRes.data.message).toBeUndefined()
    expect(okRes.data.messageRaw).toBe('操作成功')

    // 200 + success:true + 有 data → 保留
    const okWithData = { status: 200, data: { success: true, message: '图片上传成功', data: { url: '/a.png' } } }
    handlers.use(okWithData)
    expect(okWithData.data.message).toBe('图片上传成功')

    // 错误分支（rejection）→ 降级
    const err = { response: { status: 400, data: { success: false, message: '起订量错误' } } }
    // 拦截器会把错误继续抛出去（这是它该做的），这里接住免得变成未处理的 rejection
    await expect(handlers.err(err)).rejects.toBe(err)
    expect(err.response.data.message).toBeUndefined()
    expect(err.response.data.messageRaw).toBe('起订量错误')
  })
})
