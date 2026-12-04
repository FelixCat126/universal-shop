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
 *   · **成功响应不动**（成功提示常带数据："更新 5 个，新增 2 个"）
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

  it('只降级错误响应；成功响应原样保留', () => {
    // 成功：带数据的提示不能降级（降了就丢了"更新 5 个"这种信息）
    const ok = { success: true, message: '导入成功：更新 5 个，新增 2 个' }
    demoteServerMessage(ok, 'th-TH')
    expect(ok.message).toBe('导入成功：更新 5 个，新增 2 个')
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

    // 200 + success:true → 不动
    const okRes = { status: 200, data: { success: true, message: '操作成功' } }
    handlers.use(okRes)
    expect(okRes.data.message).toBe('操作成功')

    // 错误分支（rejection）→ 降级
    const err = { response: { status: 400, data: { success: false, message: '起订量错误' } } }
    // 拦截器会把错误继续抛出去（这是它该做的），这里接住免得变成未处理的 rejection
    await expect(handlers.err(err)).rejects.toBe(err)
    expect(err.response.data.message).toBeUndefined()
    expect(err.response.data.messageRaw).toBe('起订量错误')
  })
})
