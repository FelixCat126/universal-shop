/**
 * 批次 4/5 合作方地址与跨标签/基础设施护栏测试
 * 覆盖：
 *   PA-1 Partner Addresses 保存防双击与迟到不关新弹层（含正对照）
 *   PA-2 Partner Addresses openEdit 先重置 regionModel；Partner 选择器单请求 + 旧省覆盖守卫
 *   INF-1 跨标签会话同步 createAuthStorageSync + 三端 store syncFromStorage（不写 storage 防乒乓）
 *   INF-2 游客购物车跨标签同步与加购前合并（不丢他标签新加商品）
 *   INF-3 手动币种标记：手动选成语言默认值也不被站点币种覆盖；无标记旧缓存仍走迁移
 *   INF-4 语言切换 setAppLocale 序号守卫（慢到的旧语言包不覆盖后选语言）
 *   INF-5 chunkLoadRecovery 节流与可见兜底页；routePrefetch 后台标记与失败可重试
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import zhCN from '@portal/i18n/zh-CN.js'
import { useUserStore } from '@portal/stores/user.js'
import { useAdminStore } from '@admin/stores/admin.js'
import { usePartnerStore } from '@partner/stores/partner.js'
import { useCartStore } from '@portal/stores/cart.js'
import { usePortalCurrencyStore } from '@portal/stores/portalCurrency.js'
import { createAuthStorageSync } from '@/utils/authStorageSync.js'
import {
  createChunkRecovery,
  renderChunkFallback,
  isBackgroundPrefetch
} from '@/utils/chunkLoadRecovery.js'
import { prefetchRoute } from '@/utils/routePrefetch.js'
import portalI18nDefault, { setAppLocale as setPortalLocale } from '@portal/i18n/index.js'
import adminI18nDefault, { setAppLocale as setAdminLocale } from '@admin/i18n/index.js'
import partnerI18nDefault, { setAppLocale as setPartnerLocale } from '@partner/i18n/index.js'
import PartnerAddresses from '@partner/views/Addresses.vue'
import PartnerThaiSelector from '@partner/components/ThailandAddressSelector.vue'

function deferred () {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const toastMocks = vi.hoisted(() => ({ success: vi.fn(), warning: vi.fn(), error: vi.fn() }))
vi.mock('@partner/composables/useToast.js', () => ({ useToast: () => toastMocks }))

const partnerI18n = createI18n({
  legacy: false, locale: 'zh-CN', missingWarn: false, fallbackWarn: false,
  messages: {
    'zh-CN': {
      ...zhCN,
      addresses: { ...zhCN.addresses, closeModal: '关闭' },
      common: { ...zhCN.common, loadFailed: '加载失败', retry: '重试' }
    }
  }
})

const flushAsync = async () => {
  await flushPromises()
  await new Promise(r => setTimeout(r, 10))
  await flushPromises()
}

describe('合作方地址弹层与地区选择器竞态', () => {
  let pinia
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    pinia = createPinia()
    setActivePinia(pinia)
    vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ success: true, data: [] }) })))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function fillValidForm (vm) {
    vm.form.recipient_name = 'R'
    vm.form.phone = '812345678'
    vm.form.phone_country_code = '+66'
    vm.form.province = 'Bangkok'
    vm.form.city = 'BKK'
    vm.form.district = 'Watthana'
    vm.form.postal_code = '10110'
    vm.form.detail = 'Road 1'
  }

  it('PA-1 保存挂起时双击只发 1 次请求；重开新弹层后旧保存返回不关新弹层（含正对照）', async () => {
    const store = usePartnerStore(pinia)
    const apiSpy = vi.spyOn(store, 'api').mockImplementation(async () => ({
      json: async () => ({ success: true, data: [] })
    }))
    const w = mount(PartnerAddresses, {
      global: {
        plugins: [pinia, partnerI18n],
        stubs: { ThailandAddressSelector: true, PhoneCountryCode: true }
      }
    })
    await flushPromises()

    // 正对照：单次保存成功会关闭弹层
    w.vm.openCreate()
    fillValidForm(w.vm)
    await w.vm.save()
    expect(w.vm.dialog).toBe(false)

    // 负向 1：挂起时双击只发一次 POST
    apiSpy.mockClear()
    const d = deferred()
    apiSpy.mockImplementationOnce(() => d.promise)
      .mockImplementation(async () => ({ json: async () => ({ success: true, data: [] }) }))
    w.vm.openCreate()
    fillValidForm(w.vm)
    const p1 = w.vm.save()
    const p2 = w.vm.save()
    const postCalls = apiSpy.mock.calls.filter(([, opts]) => opts?.method === 'POST')
    expect(postCalls.length, 'saving 锁必须在发请求前拦截第二次提交').toBe(1)

    // 负向 2：请求未回时重开新表单（用户已重新输入），旧保存返回不能关掉新弹层
    w.vm.openCreate()
    w.vm.form.recipient_name = '新草稿名字'
    d.resolve({ json: async () => ({ success: true }) })
    await Promise.all([p1, p2])
    await flushPromises()
    expect(w.vm.dialog).toBe(true)
    expect(w.vm.form.recipient_name).toBe('新草稿名字')
    w.unmount()
  })

  it('PA-2 openEdit 立即重置旧 regionModel；Partner 选择器切省单请求且旧响应不覆盖', async () => {
    const store = usePartnerStore(pinia)
    vi.spyOn(store, 'api').mockImplementation(async () => ({
      json: async () => ({ success: true, data: [] })
    }))
    const w = mount(PartnerAddresses, {
      global: {
        plugins: [pinia, partnerI18n],
        stubs: { ThailandAddressSelector: true, PhoneCountryCode: true }
      }
    })
    await flushPromises()
    w.vm.regionModel = { province: 99, district: 88, subDistrict: 77, postalCode: '99999' }
    w.vm.openEdit({ id: 5, recipient_name: 'X', phone: '812345678', phone_country_code: '+66', province: 'P', city: 'C', district: 'D', postal_code: '10110', detail: 'addr' })
    expect(w.vm.regionModel.province, 'openEdit 解析新地址地区期间不得残留上一地址的省 id').toBeNull()
    expect(w.vm.regionModel.district).toBeNull()
    w.unmount()

    // Partner 选择器独立挂载
    const dP1 = deferred()
    const dP2 = deferred()
    const fetchMock = vi.fn(async (url) => {
      if (url.includes('/provinces/1/districts')) return dP1.promise
      if (url.includes('/provinces/2/districts')) return dP2.promise
      return { json: async () => ({ success: true, data: [{ id: 1, name: 'BKK' }, { id: 2, name: 'CNX' }] }) }
    })
    vi.stubGlobal('fetch', fetchMock)
    const sw = mount(PartnerThaiSelector, {
      props: {
        modelValue: { province: null, district: null, subDistrict: null, postalCode: '' },
        'onUpdate:modelValue': (v) => sw.setProps({ modelValue: v })
      },
      global: { plugins: [partnerI18n] }
    })
    await flushAsync()
    fetchMock.mockClear()

    sw.vm.selectedProvince = 1
    sw.vm.handleProvinceChange()
    sw.vm.selectedProvince = 2
    sw.vm.handleProvinceChange()
    await flushAsync()

    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes('/provinces/1/districts')).length).toBe(1)
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes('/provinces/2/districts')).length).toBe(1)

    dP2.resolve({ json: async () => ({ success: true, data: [{ id: 222, name: 'P2-D' }] }) })
    await flushAsync()
    dP1.resolve({ json: async () => ({ success: true, data: [{ id: 111, name: 'P1-D' }] }) })
    await flushAsync()
    expect(sw.vm.districts.map(d => d.name)).toEqual(['P2-D'])
    sw.unmount()
  })
})

describe('跨标签、币种、语言与 chunk 基础设施', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('INF-1 createAuthStorageSync 跨标签登出清内存、跳登录一次且绝不回写 localStorage；换 token 同步不跳', () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    localStorage.setItem('token', 'tok-A')
    localStorage.setItem('user', JSON.stringify({ id: 1, nickname: 'A' }))
    const store = useUserStore(pinia)
    store.syncFromStorage()
    expect(store.token).toBe('tok-A')

    const setSpy = vi.spyOn(Storage.prototype, 'setItem')
    const navigate = vi.fn()
    const handler = createAuthStorageSync({ store, keys: ['token', 'user'], loginPath: '/portal/login', navigate })

    // 无关 storage key 不触发
    handler({ key: 'theme' })
    expect(setSpy).not.toHaveBeenCalled()

    // 其它标签登出
    localStorage.removeItem('token')
    localStorage.removeItem('user')
    handler({ key: 'token', newValue: null })
    expect(store.token).toBeNull()
    expect(store.user).toBeNull()
    expect(navigate).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith('/portal/login')
    expect(setSpy, '同步过程不能写 localStorage，否则会与另一标签互踢乒乓').not.toHaveBeenCalled()

    // 再次收到事件不重复跳
    handler({ key: 'token', newValue: null })
    expect(navigate).toHaveBeenCalledTimes(1)

    // 其它标签换账号登录（新 token）→ 同步新 token，不跳登录页
    navigate.mockClear()
    localStorage.setItem('token', 'tok-B')
    localStorage.setItem('user', JSON.stringify({ id: 2 }))
    handler({ key: 'token', newValue: 'tok-B' })
    expect(store.token).toBe('tok-B')
    expect(navigate).not.toHaveBeenCalled()

    // 另外两端 store 的 syncFromStorage 同样工作
    localStorage.setItem('admin_token', 'at-1')
    localStorage.setItem('admin_info', JSON.stringify({ id: 3, role: 'admin' }))
    const admStore = useAdminStore(pinia)
    admStore.syncFromStorage()
    expect(admStore.token).toBe('at-1')
    expect(admStore.isAdminOrAbove).toBe(true)

    localStorage.setItem('partner_token', 'pt-1')
    localStorage.setItem('partner_profile', JSON.stringify({ id: 7 }))
    const pStore = usePartnerStore(pinia)
    pStore.syncFromStorage()
    expect(pStore.token).toBe('pt-1')
    localStorage.removeItem('partner_token')
    pStore.syncFromStorage()
    expect(pStore.token).toBe('')
    expect(pStore.profile).toBeNull()
  })

  it('INF-2 游客购物车跨标签同步；加购前先合并他标签最新 storage，不丢他标签商品', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const userStore = useUserStore(pinia)
    userStore.token = null
    userStore.user = null
    const cart = useCartStore(pinia)

    // 他标签写入的购物车与本标签内存不同步 → storage 同步进内存
    localStorage.setItem('guest_cart', JSON.stringify([
      { id: 'g_101', product_id: 101, quantity: 2, price: 10 }
    ]))
    cart.syncGuestCartFromStorage()
    expect(cart.items.map(i => i.product_id)).toEqual([101])

    // 本标签内存仍是 101 时，另一标签又往 storage 里加了 202；此时本标签加 303 不能把 202 覆盖丢
    localStorage.setItem('guest_cart', JSON.stringify([
      { id: 'g_101', product_id: 101, quantity: 2, price: 10 },
      { id: 'g_202', product_id: 202, quantity: 1, price: 12 }
    ]))
    await cart.addToCart({ id: 303, name: 'P303', price: 20, stock: 100 }, 1)
    const saved = JSON.parse(localStorage.getItem('guest_cart')).map(i => i.product_id).sort()
    expect(saved).toEqual([101, 202, 303])

    // 跨标签收到其它标签删除商品的 storage 更新 → 内存也同步减少（不残留）
    localStorage.setItem('guest_cart', JSON.stringify([
      { id: 'g_303', product_id: 303, quantity: 1, price: 20 }
    ]))
    cart.syncGuestCartFromStorage()
    expect(cart.items.map(i => i.product_id)).toEqual([303])
  })

  it('INF-3 手动选成语言默认币种不被站点默认覆盖；无 manual 标记的旧缓存仍按迁移处理', () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const c1 = usePortalCurrencyStore(pinia)
    c1.siteCurrency = 'THB'
    c1.setCurrency('CNY') // 中文界面下手动选 CNY（恰好等于旧语言默认值）

    const c2 = usePortalCurrencyStore(pinia) // 同一 store 实例再模拟刷新恢复
    c2.applyDefaultForLocale('zh-CN')
    expect(c2.selectedCode).toBe('THB')
    c2.initFromStorage('zh-CN')
    expect(c2.selectedCode, '手动选过的 CNY 必须保留，不能被当成语言默认推导值').toBe('CNY')

    // 无标记的旧版自动缓存 CNY → 仍视为自动值，跟随站点 THB（兼容 PC-16 迁移）
    localStorage.removeItem('portal_currency_manual')
    localStorage.setItem('portal_currency', 'CNY')
    c2.initFromStorage('zh-CN')
    expect(c2.selectedCode).toBe('THB')
  })

  it('INF-4 setAppLocale 序号守卫：先发但慢到的旧语言包不覆盖后选的 zh-CN', async () => {
    for (const [i18nDefault, setAppLocale] of [
      [portalI18nDefault, setPortalLocale],
      [adminI18nDefault, setAdminLocale],
      [partnerI18nDefault, setPartnerLocale]
    ]) {
      await setAppLocale('zh-CN')
      const p1 = setAppLocale('en-US') // 需动态 import，较慢
      const p2 = setAppLocale('zh-CN') // 已加载，立即完成
      const [r1, r2] = await Promise.all([p1, p2])
      expect(r2).toBe(true)
      expect(r1, '过期请求应返回未应用（false）').toBe(false)
      expect(i18nDefault.global.locale.value).toBe('zh-CN')
    }
  })

  it('INF-5 createChunkRecovery 节流；renderChunkFallback 可点击重试；routePrefetch 后台标记与失败重试', async () => {
    const mem = new Map()
    const fakeStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) }
    const reload = vi.fn()
    let now = 1_000_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now)

    const rec = createChunkRecovery({ storageKey: 'test-chunk', intervalMs: 60_000, reload, getStorage: () => fakeStorage })
    expect(rec.tryReload()).toBe(true)
    expect(rec.tryReload()).toBe(false)
    expect(reload).toHaveBeenCalledTimes(1)
    now += 61_000
    expect(rec.tryReload()).toBe(true)
    expect(reload).toHaveBeenCalledTimes(2)
    nowSpy.mockRestore()

    // 兜底页渲染与按钮点击回调
    document.getElementById('chunk-recovery-fallback')?.remove()
    const onRetry = vi.fn()
    renderChunkFallback({ message: 'Load failed', buttonText: 'Refresh', onRetry })
    renderChunkFallback({ message: 'Load failed again', buttonText: 'Refresh', onRetry })
    const overlays = document.querySelectorAll('#chunk-recovery-fallback')
    expect(overlays.length, '重复调用不应叠加多个兜底遮罩').toBe(1)
    expect(overlays[0].getAttribute('role')).toBe('alert')
    const btn = overlays[0].querySelector('button')
    expect(btn.textContent).toBe('Refresh')
    btn.click()
    expect(onRetry).toHaveBeenCalledTimes(1)
    overlays[0].remove()

    // routePrefetch：预取进行中后台标记为 true，失败后可再次预取；成功后不重复预取
    let sawActiveInside = false
    let calls = 0
    const route = {
      path: '/prefetch-test-route',
      component: () => {
        calls++
        sawActiveInside = isBackgroundPrefetch()
        return calls === 1 ? Promise.reject(new Error('chunk 404')) : Promise.resolve({ default: {} })
      }
    }
    prefetchRoute(route)
    expect(sawActiveInside).toBe(true)
    expect(isBackgroundPrefetch()).toBe(true)
    await flushAsync()
    expect(isBackgroundPrefetch()).toBe(false)

    prefetchRoute(route) // 第二次应允许重试并成功
    await flushAsync()
    expect(calls).toBe(2)
    expect(isBackgroundPrefetch()).toBe(false)

    prefetchRoute(route) // 已成功，第三次命中缓存不再调用 component
    expect(calls).toBe(2)
  })
})
