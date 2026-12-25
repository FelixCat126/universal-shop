/**
 * 门户批次 5 竞态与显示修复组件测试（NR-1~NR-9）
 *
 * 每个负向守卫都带正对照（正常更新确实生效），并用 deferred 精确控制响应到达顺序。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import zhCN from '@portal/i18n/zh-CN.js'
import enUS from '@portal/i18n/en-US.js'
import { formatAmount } from '@/shared/money.js'
import Notifications from '@portal/views/Notifications.vue'
import Profile from '@portal/views/Profile.vue'
import Home from '@portal/views/Home.vue'
import Register from '@portal/views/Register.vue'
import OrderDetail from '@portal/views/order/OrderDetail.vue'
import PortalThaiSelector from '@portal/components/ThailandAddressSelector.vue'

function deferred () {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const mocks = vi.hoisted(() => {
  const route = { name: 'Home', query: {}, params: { id: '1' }, fullPath: '/portal/' }
  const userStore = { user: { id: 2, nickname: 'B', email: '' }, token: 'tok', isLoggedIn: true }
  return {
    route,
    userStore,
    push: vi.fn(),
    replace: vi.fn(),
    toastSuccess: vi.fn(),
    showError: vi.fn(),
    toastWarn: vi.fn(),
    elError: vi.fn(),
    nList: vi.fn(),
    nUnread: vi.fn(),
    nMarkRead: vi.fn(),
    nMarkAll: vi.fn(),
    pGetProducts: vi.fn(),
    pGetCats: vi.fn(),
    pGetBundles: vi.fn(),
    getUserOrders: vi.fn(),
    getOrderDetail: vi.fn(),
    getPointTransactions: vi.fn(),
    getCurrentUser: vi.fn(),
    getProfileMetrics: vi.fn(),
    getAddresses: vi.fn(),
    apiGet: vi.fn(),
    register: vi.fn()
  }
})

vi.mock('vue-router', () => ({
  useRoute: () => mocks.route,
  useRouter: () => ({ push: mocks.push, replace: mocks.replace, go: vi.fn() })
}))
vi.mock('@portal/composables/useToast.js', () => ({
  useToast: () => ({ success: mocks.toastSuccess, error: mocks.showError, showError: mocks.showError, warning: mocks.toastWarn })
}))
vi.mock('@portal/stores/user.js', () => ({ useUserStore: () => mocks.userStore }))
vi.mock('@portal/stores/portalCurrency.js', () => ({
  usePortalCurrencyStore: () => ({ formatThb: (v) => String(v) }),
  loadPublicConfig: vi.fn(async () => ({}))
}))
vi.mock('@portal/stores/cart.js', () => ({ useCartStore: () => ({ addToCart: vi.fn(), addBundleToCart: vi.fn() }) }))
vi.mock('@portal/api/notifications.js', () => ({
  notificationAPI: { list: mocks.nList, unreadCount: mocks.nUnread, markRead: mocks.nMarkRead, markAllRead: mocks.nMarkAll }
}))
vi.mock('@portal/api/products.js', () => ({ productAPI: { getProducts: mocks.pGetProducts, getProductCategories: mocks.pGetCats } }))
vi.mock('@portal/api/bundles.js', () => ({ bundleAPI: { getBundles: mocks.pGetBundles } }))
vi.mock('@portal/api/orders.js', () => ({
  getUserOrders: mocks.getUserOrders,
  getOrderDetail: mocks.getOrderDetail,
  confirmOnlinePayment: vi.fn(),
  getMyAfterSales: vi.fn(async () => ({ data: { success: true, data: [] } })),
  createAfterSale: vi.fn(async () => ({ data: { success: true } })),
  cancelOrder: vi.fn(),
  updateOrderNotes: vi.fn()
}))
vi.mock('@portal/api/addresses.js', () => ({
  getAddresses: mocks.getAddresses,
  addAddress: vi.fn(),
  updateAddress: vi.fn(),
  deleteAddress: vi.fn(),
  setDefaultAddress: vi.fn()
}))
vi.mock('@portal/api/coupons.js', () => ({
  getAvailableCoupons: vi.fn(async () => ({ data: { success: true, data: [] } })),
  claimCoupon: vi.fn(),
  getMyCoupons: vi.fn(async () => ({ data: { success: true, data: [] } }))
}))
vi.mock('@portal/api/users.js', () => ({
  userAPI: {
    getCurrentUser: mocks.getCurrentUser,
    getProfileMetrics: mocks.getProfileMetrics,
    getPointTransactions: mocks.getPointTransactions,
    changePassword: vi.fn(),
    register: mocks.register
  }
}))
vi.mock('@portal/api/index.js', () => ({ default: { get: mocks.apiGet, post: vi.fn(), put: vi.fn(), delete: vi.fn() } }))
vi.mock('@/utils/routePrefetch.js', () => ({ prefetchRoutesWhenIdle: vi.fn() }))
vi.mock('@/shared/scrollMemory.js', () => ({ inRestoreWindow: () => false }))
vi.mock('@vueuse/motion', () => ({ MotionDirective: () => ({}) }))
vi.mock('element-plus', () => ({ ElMessage: { error: mocks.elError, success: vi.fn(), warning: vi.fn() } }))

const i18nZh = createI18n({
  legacy: false, locale: 'zh-CN', fallbackLocale: 'zh-CN',
  messages: { 'zh-CN': zhCN }, missingWarn: false, fallbackWarn: false
})
const i18nEn = createI18n({
  legacy: false, locale: 'en-US', fallbackLocale: 'zh-CN',
  messages: { 'zh-CN': zhCN, 'en-US': enUS }, missingWarn: false, fallbackWarn: false
})

const simpleStubs = { CountrySelector: true, ThailandAddressSelector: true, 'router-link': { template: '<a><slot /></a>' } }

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  mocks.route.query = {}
  mocks.route.name = 'Home'
  mocks.route.params = { id: '1' }
  mocks.replace.mockImplementation(async ({ query } = {}) => {
    if (query) mocks.route.query = { ...query }
  })
  mocks.userStore.user = { id: 2, nickname: 'B', email: '' }

  mocks.nUnread.mockResolvedValue({ data: { data: { unread: 3 } } })
  mocks.nList.mockImplementation(({ page }) => Promise.resolve({
    data: { data: { notifications: [{ id: page * 1000, type: 'system', data: {}, created_at: '2026-01-01' }], total: 100 } }
  }))
  mocks.nMarkRead.mockResolvedValue({ data: { success: true } })
  mocks.nMarkAll.mockResolvedValue({ data: { success: true } })

  mocks.pGetProducts.mockImplementation(async (params) => ({
    data: { success: true, data: { products: [{ id: params.page * 10, name: 'P', price: 10, stock: 5 }], total: 40, page: params.page, pageSize: params.pageSize, totalPages: 4 } }
  }))
  mocks.pGetCats.mockResolvedValue({ data: { success: true, data: [] } })
  mocks.pGetBundles.mockResolvedValue({ data: { success: true, data: [] } })

  mocks.getUserOrders.mockResolvedValue({ data: { success: true, data: { orders: [{ id: 1 }], total: 1 } } })
  mocks.getPointTransactions.mockResolvedValue({ data: { success: true, data: { items: [{ id: 'init' }], total: 60 } } })
  mocks.getCurrentUser.mockImplementation(async () => ({ data: { success: true, data: { ...mocks.userStore.user } } }))
  mocks.getProfileMetrics.mockResolvedValue({ data: { success: true, data: {} } })
  mocks.getAddresses.mockResolvedValue({ data: { success: true, data: [] } })
  mocks.apiGet.mockImplementation(async () => ({ data: { success: true, data: [] } }))
  mocks.getOrderDetail.mockResolvedValue({
    data: { success: true, data: { id: 1, status: 'paid', total_amount_thb: '123.45', exchange_rate: '0.03456789' } }
  })
  window.scrollTo = vi.fn()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('批次 5 门户竞态与显示修复', () => {
  it('NR-1 Notifications 乱序翻页只认最新响应，失败回滚页码（含正常翻页正对照）', async () => {
    const w = mount(Notifications, { global: { plugins: [i18nZh] } })
    await flushPromises()
    expect(w.vm.rows[0].id).toBe(1000)

    const d2 = deferred()
    const d3 = deferred()
    mocks.nList.mockReset()
      .mockImplementationOnce(() => d2.promise)
      .mockImplementationOnce(() => d3.promise)
    w.vm.goToPage(2)
    w.vm.goToPage(3)
    d3.resolve({ data: { data: { notifications: [{ id: 3003 }], total: 100 } } })
    await flushPromises()
    d2.resolve({ data: { data: { notifications: [{ id: 2002 }], total: 100 } } })
    await flushPromises()
    expect(w.vm.page).toBe(3)
    expect(w.vm.rows[0].id, '第 2 页的迟到响应不能覆盖第 3 页列表').toBe(3003)

    // 翻到第 4 页失败 → 页码回滚到 3，列表不被清空
    mocks.nList.mockRejectedValueOnce(new Error('net down'))
    w.vm.goToPage(4)
    await flushPromises()
    expect(w.vm.page).toBe(3)
    expect(w.vm.rows[0].id).toBe(3003)
    w.unmount()
  })

  it('NR-2 Notifications 全部已读与单条已读立即派发未读刷新事件', async () => {
    const spy = vi.fn()
    window.addEventListener('app:unread-count-refresh', spy)
    try {
      const w = mount(Notifications, { global: { plugins: [i18nZh] } })
      await flushPromises()
      await w.vm.markAllRead()
      expect(mocks.nMarkAll).toHaveBeenCalledTimes(1)
      expect(spy.mock.calls.length).toBeGreaterThanOrEqual(1)

      spy.mockClear()
      await w.vm.open({ id: 8, link: '/orders/8' })
      expect(mocks.nMarkRead).toHaveBeenCalledWith(8)
      expect(spy).toHaveBeenCalledTimes(1)
      w.unmount()
    } finally {
      window.removeEventListener('app:unread-count-refresh', spy)
    }
  })

  it('NR-3 Profile 订单加载在途时新筛选不被 busy 丢弃，旧响应不覆盖新筛选', async () => {
    const w = mount(Profile, { global: { plugins: [i18nZh], stubs: simpleStubs } })
    await flushPromises()

    const dOld = deferred()
    mocks.getUserOrders.mockReset()
      .mockImplementationOnce(() => dOld.promise)
      .mockImplementationOnce(async () => ({ data: { success: true, data: { orders: [{ id: 902 }], total: 1 } } }))

    const p1 = w.vm.loadOrders({ reset: true })
    w.vm.applyOrderFilters()
    expect(mocks.getUserOrders, 'loadingOrders 为 true 时新筛选也必须立即发出新请求').toHaveBeenCalledTimes(2)

    dOld.resolve({ data: { success: true, data: { orders: [{ id: 901 }], total: 1 } } })
    await Promise.all([p1])
    await flushPromises()
    expect(w.vm.orders[0].id).toBe(902)
    w.unmount()
  })

  it('NR-3b Profile 翻页失败回滚页码，且并发新筛选重置后旧翻页失败不把页码写回旧值', async () => {
    mocks.getUserOrders.mockImplementation(async ({ page }) => ({
      data: { success: true, data: { orders: [{ id: 'page-' + page }], total: 100 } }
    }))
    const w = mount(Profile, { global: { plugins: [i18nZh], stubs: simpleStubs } })
    await flushPromises()
    // 初始页码是 1，先翻到第 2 页成功
    await w.vm.loadMoreOrders()
    expect(w.vm.ordersPage).toBe(2)

    // 场景 1：普通失败回滚到 2
    mocks.getUserOrders.mockRejectedValueOnce(new Error('net'))
    await w.vm.loadMoreOrders()
    expect(w.vm.ordersPage, '第 3 页失败后页码必须回滚回 2').toBe(2)

    // 场景 2：append 第 3 页挂起期间执行 applyOrderFilters（重置 page=1），append 随后失败也不得把页码写回 2
    const d3 = deferred()
    mocks.getUserOrders.mockImplementationOnce(() => d3.promise)
      .mockImplementationOnce(async () => ({ data: { success: true, data: { orders: [{ id: 'filtered-p1' }], total: 100 } } }))
    const appendP = w.vm.loadMoreOrders()
    w.vm.applyOrderFilters()
    await flushPromises()
    expect(w.vm.ordersPage).toBe(1)
    d3.reject(new Error('late append fail'))
    await appendP
    await flushPromises()
    expect(w.vm.ordersPage, '被新筛选顶替的旧 append 失败不得覆盖新筛选的页码 1').toBe(1)
    w.unmount()
  })

  it('NR-4 Profile 积分旧 append 不拼进新列表；refreshUserInfo 不覆盖 dirty 表单（含未 dirty 正对照）', async () => {
    const w = mount(Profile, { global: { plugins: [i18nZh], stubs: simpleStubs } })
    await flushPromises()

    // 积分 append 迟到场景：直接调 loadPointTransactions append 拿 seq
    const dApp = deferred()
    mocks.getPointTransactions.mockReset()
      .mockImplementationOnce(() => dApp.promise)
      .mockImplementationOnce(async () => ({ data: { success: true, data: { items: [{ id: 'new-1' }], total: 1 } } }))
    const pApp = w.vm.loadPointTransactions({ append: true })
    const pReset = w.vm.loadPointTransactions({ reset: true })
    dApp.resolve({ data: { success: true, data: { items: [{ id: 'old-append' }], total: 60 } } })
    await Promise.all([pApp, pReset])
    expect(w.vm.pointTransactions.map(x => x.id)).toEqual(['new-1'])

    // refreshUserInfo dirty 保护
    mocks.userStore.user = { id: 2, nickname: '服务端原昵称', email: 'a@b.c' }
    w.vm.profileForm.nickname = '服务端原昵称'
    w.vm.profileForm.email = 'a@b.c'
    const dUser = deferred()
    mocks.getCurrentUser.mockReset().mockImplementationOnce(() => dUser.promise)
    const pu = w.vm.refreshUserInfo()
    w.vm.profileForm.nickname = '用户刚敲的新昵称'
    dUser.resolve({ data: { success: true, data: { id: 2, nickname: '服务端新昵称', email: 'a@b.c' } } })
    await pu
    expect(w.vm.profileForm.nickname, '表单 dirty 时服务端返回不得覆盖用户正在输入的内容').toBe('用户刚敲的新昵称')
    expect(mocks.userStore.user.nickname).toBe('服务端新昵称')

    // 正对照：表单未改动时正常回填服务端最新值
    mocks.getCurrentUser.mockResolvedValueOnce({ data: { success: true, data: { id: 2, nickname: '最新昵称', email: 'new@b.c' } } })
    await w.vm.refreshUserInfo()
    expect(w.vm.profileForm.nickname).toBe('最新昵称')
    w.unmount()
  })

  it('NR-5 Home clearSearch 只发一次完整列表请求，不触发 watcher 自中止与 400ms 补发', async () => {
    const w = mount(Home, {
      global: { plugins: [i18nZh], directives: { 'motion-parallax': {} }, stubs: { ImageFade: true, SkeletonCard: true } }
    })
    await flushPromises()
    w.vm.searchQuery = 'Berry'
    w.vm.searchNow()
    await flushPromises()
    mocks.pGetProducts.mockClear()

    w.vm.clearSearch()
    await new Promise(r => setTimeout(r, 460))
    await flushPromises()
    expect(mocks.pGetProducts.mock.calls.length, '清除搜索只能发 1 次请求，400ms 后不应再补发').toBe(1)
    expect(mocks.pGetProducts.mock.calls[0][0].name).toBeUndefined()
    expect(w.vm.searching).toBe(false)
    w.unmount()
  })

  it('NR-6 Home loadNextPage 分页失败回滚页码，下次重试仍取第 2 页（含成功正对照）', async () => {
    const w = mount(Home, {
      global: { plugins: [i18nZh], directives: { 'motion-parallax': {} }, stubs: { ImageFade: true, SkeletonCard: true } }
    })
    await flushPromises()
    expect(w.vm.currentPage).toBe(1)

    mocks.pGetProducts.mockRejectedValueOnce(new Error('network down'))
    await w.vm.loadNextPage()
    await flushPromises()
    expect(w.vm.currentPage, '第 2 页加载失败后页码必须回滚回 1，不能跳页丢第 2 页').toBe(1)

    await w.vm.loadNextPage()
    await flushPromises()
    expect(w.vm.currentPage).toBe(2)
    expect(mocks.pGetProducts.mock.calls.at(-1)[0].page).toBe(2)
    w.unmount()
  })

  it('NR-7 Register 非中文下收到 PHONE_ALREADY_REGISTERED（message 已被降级）显示专属英文提示', async () => {
    mocks.register.mockRejectedValueOnce({
      response: { status: 400, data: { success: false, code: 'PHONE_ALREADY_REGISTERED', messageRaw: '该手机号已被注册' } }
    })
    const w = mount(Register, { global: { plugins: [i18nEn], stubs: simpleStubs } })
    await flushPromises()

    w.vm.form.nickname = 'Tester'
    w.vm.form.countryCode = '+66'
    w.vm.form.phone = '812345678'
    w.vm.form.password = 'Abcd1234'
    w.vm.form.confirmPassword = 'Abcd1234'
    w.vm.form.termsAccepted = true
    w.vm.form.ageConfirmed = true

    await w.vm.handleSubmit()
    expect(mocks.register).toHaveBeenCalledTimes(1)
    expect(mocks.showError).toHaveBeenLastCalledWith(enUS.user.phoneAlreadyRegistered)
    expect(mocks.showError.mock.calls.at(-1)[0]).not.toContain('该手机号已被注册')
    w.unmount()
  })

  it('NR-8 USDT 展示统一两位小数（Profile 与 OrderDetail），不再输出长浮点尾巴', async () => {
    const pw = mount(Profile, { global: { plugins: [i18nZh], stubs: simpleStubs } })
    await flushPromises()
    const expected = formatAmount(123.45 * 0.03456789)
    const s = pw.vm.usdtHint({ total_amount_thb: '123.45', exchange_rate: '0.03456789' })
    expect(s).toBe(expected)
    expect(s).toMatch(/^\d+\.\d{2}$/)
    pw.unmount()

    const dw = mount(OrderDetail, { global: { plugins: [i18nZh], stubs: { routerLink: { template: '<a><slot /></a>' } } } })
    await flushPromises()
    expect(dw.vm.usdtFromOrder).toBe(expected)
    expect(dw.vm.usdtFromOrder).toMatch(/^\d+\.\d{2}$/)
    dw.unmount()
  })

  it('NR-9 门户 ThailandAddressSelector 切省只拉一次 districts，旧省迟到响应不覆盖新省', async () => {
    const dP1 = deferred()
    const dP2 = deferred()
    mocks.apiGet.mockReset().mockImplementation(async (url) => {
      if (url.endsWith('/administrative-regions/provinces')) {
        return { data: { success: true, data: [{ id: 1, name: 'BKK' }, { id: 2, name: 'CNX' }] } }
      }
      if (url.includes('/provinces/1/districts')) return dP1.promise
      if (url.includes('/provinces/2/districts')) return dP2.promise
      return { data: { success: true, data: [] } }
    })

    const w = mount(PortalThaiSelector, {
      props: {
        modelValue: { province: null, district: null, subDistrict: null, postalCode: '' },
        'onUpdate:modelValue': (v) => w.setProps({ modelValue: v })
      },
      global: { plugins: [i18nZh] }
    })
    await flushPromises()
    mocks.apiGet.mockClear()

    w.vm.selectedProvince = 1
    w.vm.handleProvinceChange()
    w.vm.selectedProvince = 2
    w.vm.handleProvinceChange()
    await nextTick()

    const p1Calls = mocks.apiGet.mock.calls.filter(([u]) => String(u).includes('/provinces/1/districts'))
    const p2Calls = mocks.apiGet.mock.calls.filter(([u]) => String(u).includes('/provinces/2/districts'))
    expect(p1Calls.length, '选省 1 只能触发 1 次 districts 请求（消除 @change + watcher 双请求）').toBe(1)
    expect(p2Calls.length, '选省 2 只能触发 1 次 districts 请求').toBe(1)

    dP2.resolve({ data: { success: true, data: [{ id: 22, name: 'DistrictOfP2' }] } })
    await flushPromises()
    dP1.resolve({ data: { success: true, data: [{ id: 11, name: 'DistrictOfP1' }] } })
    await flushPromises()
    expect(w.vm.districts.map(d => d.name)).toEqual(['DistrictOfP2'])
    w.unmount()
  })
})
