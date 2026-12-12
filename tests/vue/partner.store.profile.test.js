/** 第 148 轮：缓存资料只能恢复展示，不能伪装成已成功刷新。 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { usePartnerStore } from '../../src/partner/stores/partner.js'

const cached = {
  id: 7,
  account_kind: 'dealer',
  credit_limit: '100000.00',
  credit_used: '12500.00',
  billing_cycle_days: 30
}

let store
beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  localStorage.setItem('partner_profile', JSON.stringify(cached))
  setActivePinia(createPinia())
  store = usePartnerStore()
  store.setToken('valid-token')
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('partner profile freshness', () => {
  it('PF-1 localStorage 恢复后明确是 stale', () => {
    expect(store.profile.credit_limit).toBe('100000.00')
    expect(store.profileFresh).toBe(false)
  })

  it('PF-2 /me 失败保留缓存但标失败，重试成功立即替换新值', async () => {
    global.fetch = vi.fn().mockRejectedValueOnce(new Error('offline'))
    expect(await store.refreshProfile()).toBeNull()
    expect(store.profile.credit_limit).toBe('100000.00')
    expect(store.profileFresh).toBe(false)
    expect(store.profileRefreshFailed).toBe(true)
    expect(store.profileLoading).toBe(false)

    const fresh = { ...cached, credit_limit: '200000.00', billing_cycle_days: 45 }
    global.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true, data: fresh }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    }))
    expect((await store.refreshProfile()).credit_limit).toBe('200000.00')
    expect(store.profile.credit_limit).toBe('200000.00')
    expect(store.profile.billing_cycle_days).toBe(45)
    expect(store.profileFresh).toBe(true)
    expect(store.profileRefreshFailed).toBe(false)
  })

  it('PF-3 非 2xx/非 success 同样不得标 fresh', async () => {
    global.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: false }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    }))
    expect(await store.refreshProfile()).toBeNull()
    expect(store.profileFresh).toBe(false)
    expect(store.profileRefreshFailed).toBe(true)
  })

  it('PF-4 新请求成功后，旧请求失败不得把新资料重新标 stale', async () => {
    let rejectOld
    let resolveNew
    global.fetch = vi.fn()
      .mockReturnValueOnce(new Promise((resolve, reject) => { rejectOld = reject }))
      .mockReturnValueOnce(new Promise((resolve) => { resolveNew = resolve }))
    const oldRequest = store.refreshProfile()
    const newRequest = store.refreshProfile()
    const fresh = { ...cached, credit_limit: '200000.00', billing_cycle_days: 45 }
    resolveNew(new Response(JSON.stringify({ success: true, data: fresh }), {
      status: 200, headers: { 'Content-Type': 'application/json' }
    }))
    await newRequest
    expect(store.profileFresh).toBe(true)

    rejectOld(new Error('old request failed late'))
    expect(await oldRequest).toBeNull()
    expect(store.profile.credit_limit).toBe('200000.00')
    expect(store.profileFresh).toBe(true)
    expect(store.profileRefreshFailed).toBe(false)
    expect(store.profileLoading).toBe(false)
  })

  it('PF-5 新请求成功后，旧请求迟到成功也不得回写旧额度', async () => {
    let resolveOld
    let resolveNew
    global.fetch = vi.fn()
      .mockReturnValueOnce(new Promise((resolve) => { resolveOld = resolve }))
      .mockReturnValueOnce(new Promise((resolve) => { resolveNew = resolve }))
    const oldRequest = store.refreshProfile()
    const newRequest = store.refreshProfile()
    resolveNew(new Response(JSON.stringify({
      success: true, data: { ...cached, credit_limit: '200000.00' }
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    await newRequest

    resolveOld(new Response(JSON.stringify({
      success: true, data: { ...cached, credit_limit: '50000.00' }
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    expect(await oldRequest).toBeNull()
    expect(store.profile.credit_limit).toBe('200000.00')
    expect(store.profileFresh).toBe(true)
    expect(store.profileLoading).toBe(false)
  })

  it('PF-6 A 的 /me 在途时登录 B，A 迟到 401 不得登出 B', async () => {
    let resolveOld
    global.fetch = vi.fn()
      .mockReturnValueOnce(new Promise((resolve) => { resolveOld = resolve }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        success: true,
        data: { token: 'token-B', partner: { ...cached, id: 8, credit_limit: '300000.00' } }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }))

    const oldRequest = store.refreshProfile()
    const login = await store.login('partner-b', 'Abcd1234')
    expect(login.success).toBe(true)
    expect(store.token).toBe('token-B')

    resolveOld(new Response(JSON.stringify({ success: false, message: '登录状态已失效' }), {
      status: 401, headers: { 'Content-Type': 'application/json' }
    }))
    expect(await oldRequest).toBeNull()
    expect(store.token).toBe('token-B')
    expect(store.profile.id).toBe(8)
    expect(store.profile.credit_limit).toBe('300000.00')
    expect(store.profileFresh).toBe(true)
    expect(sessionStorage.getItem('partner_login_notice')).toBeNull()
  })
})
