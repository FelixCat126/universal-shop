/**
 * R135/R137/R138：门户个人中心的复购、地址保存会话与手机号提交。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'

const mocks = vi.hoisted(() => ({
  route: { query: { tab: 'orders' } },
  push: vi.fn(),
  go: vi.fn(),
  success: vi.fn(),
  showError: vi.fn(),
  warning: vi.fn(),
  addToCart: vi.fn(),
  getOrderDetail: vi.fn(),
  getUserOrders: vi.fn(),
  confirmOnlinePayment: vi.fn(),
  getMyAfterSales: vi.fn(),
  getAddresses: vi.fn(),
  addAddress: vi.fn(),
  updateAddress: vi.fn(),
  deleteAddress: vi.fn(),
  setDefaultAddress: vi.fn(),
  getAvailableCoupons: vi.fn(),
  claimCoupon: vi.fn(),
  getMyCoupons: vi.fn(),
  getCurrentUser: vi.fn(),
  getProfileMetrics: vi.fn(),
  getPointTransactions: vi.fn(),
  changePassword: vi.fn(),
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  checkAuth: vi.fn(),
  updateProfile: vi.fn(),
  clearAuth: vi.fn()
}))

const userStore = {
  user: { id: 2, nickname: 'B', email: '' },
  checkAuth: mocks.checkAuth,
  updateProfile: mocks.updateProfile,
  clearAuth: mocks.clearAuth
}

vi.mock('vue-router', () => ({
  useRoute: () => mocks.route,
  useRouter: () => ({ push: mocks.push, go: mocks.go })
}))

vi.mock('@portal/composables/useToast.js', () => ({
  useToast: () => ({ success: mocks.success, error: mocks.showError, warning: mocks.warning })
}))

vi.mock('@portal/stores/user.js', () => ({
  useUserStore: () => userStore
}))

vi.mock('@portal/stores/portalCurrency.js', () => ({
  usePortalCurrencyStore: () => ({ formatThb: (value) => String(value) }),
  loadPublicConfig: vi.fn(async () => ({}))
}))

vi.mock('@portal/stores/cart.js', () => ({
  useCartStore: () => ({ addToCart: mocks.addToCart })
}))

vi.mock('@portal/api/orders.js', () => ({
  getUserOrders: mocks.getUserOrders,
  getOrderDetail: mocks.getOrderDetail,
  confirmOnlinePayment: mocks.confirmOnlinePayment,
  getMyAfterSales: mocks.getMyAfterSales
}))

vi.mock('@portal/api/addresses.js', () => ({
  getAddresses: mocks.getAddresses,
  addAddress: mocks.addAddress,
  updateAddress: mocks.updateAddress,
  deleteAddress: mocks.deleteAddress,
  setDefaultAddress: mocks.setDefaultAddress
}))

vi.mock('@portal/api/coupons.js', () => ({
  getAvailableCoupons: mocks.getAvailableCoupons,
  claimCoupon: mocks.claimCoupon,
  getMyCoupons: mocks.getMyCoupons
}))

vi.mock('@portal/api/users.js', () => ({
  userAPI: {
    getCurrentUser: mocks.getCurrentUser,
    getProfileMetrics: mocks.getProfileMetrics,
    getPointTransactions: mocks.getPointTransactions,
    changePassword: mocks.changePassword
  }
}))

vi.mock('@portal/api/index.js', () => ({
  default: { get: mocks.apiGet, post: mocks.apiPost }
}))

const Profile = (await import('@portal/views/Profile.vue')).default

vi.stubGlobal('IntersectionObserver', class {
  observe () {}
  disconnect () {}
})

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  messages: { 'zh-CN': {} },
  missingWarn: false,
  fallbackWarn: false
})

const CountrySelectorStub = {
  name: 'CountrySelector',
  template: '<div class="country-selector-stub" />'
}

const ThailandAddressSelectorStub = {
  name: 'ThailandAddressSelector',
  template: '<div class="region-selector-stub" />'
}

function mountProfile () {
  return mount(Profile, {
    global: {
      plugins: [i18n],
      stubs: {
        CountrySelector: CountrySelectorStub,
        ThailandAddressSelector: ThailandAddressSelectorStub
      }
    }
  })
}

function deferred () {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const addressDialog = (wrapper) => wrapper.find('[aria-labelledby="profile-address-title"]')

async function fillAddressForm (wrapper, phone = '912345678') {
  const dialog = addressDialog(wrapper)
  await dialog.get('input[type="text"]').setValue('Tester')
  await dialog.get('input[type="tel"]').setValue(phone)
  await dialog.get('textarea').setValue('123 Test Road')
  wrapper.findComponent(ThailandAddressSelectorStub).vm.$emit('change', {
    provinceData: { name: 'Bangkok' },
    districtData: { name: 'Watthana' },
    subDistrictData: { name: 'Khlong Tan' },
    postalCode: '10110'
  })
  await flushPromises()
}

async function mountAddressEditor (query = { tab: 'addresses' }) {
  mocks.route.query = query
  const wrapper = mountProfile()
  await flushPromises()
  if (!addressDialog(wrapper).exists()) {
    const addButton = wrapper.findAll('button').find(button => button.text() === 'address.add')
    expect(addButton).toBeDefined()
    await addButton.trigger('click')
  }
  await fillAddressForm(wrapper)
  return wrapper
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.route.query = { tab: 'orders' }
  userStore.user = { id: 2, nickname: 'B', email: '' }
  mocks.checkAuth.mockResolvedValue(undefined)
  mocks.getCurrentUser.mockResolvedValue({ data: { success: true, data: userStore.user } })
  mocks.getProfileMetrics.mockResolvedValue({
    data: { success: true, data: { order_count: 0, spent_thb: 0, points_balance: 0 } }
  })
  mocks.getUserOrders.mockResolvedValue({
    data: { success: true, data: { orders: [], total: 0, spent_thb_sum: 0 } }
  })
  mocks.getAddresses.mockResolvedValue({ data: { success: true, data: [] } })
  mocks.getAvailableCoupons.mockResolvedValue({ data: { success: true, data: [] } })
  mocks.getMyCoupons.mockResolvedValue({ data: { success: true, data: [] } })
  mocks.getMyAfterSales.mockResolvedValue({ data: { success: true, data: [] } })
  mocks.apiGet.mockResolvedValue({ data: { success: true, data: [] } })
  mocks.addToCart.mockResolvedValue({ success: true })
})

describe('R135 Profile 再来一单', () => {
  it('只重放正价购买行，is_gift 赠品不得再次加购', async () => {
    const order = { id: 10, order_no: 'A10', status: 'completed', created_at: '2026-01-01' }
    mocks.getUserOrders.mockResolvedValue({
      data: { success: true, data: { orders: [order], total: 1, spent_thb_sum: 20 } }
    })
    mocks.getOrderDetail.mockResolvedValue({
      data: {
        data: {
          items: [
            {
              is_gift: true,
              quantity: 1,
              product: { id: 1, status: 'active', stock: 10, price: 0 }
            },
            {
              is_gift: false,
              quantity: 2,
              product: { id: 2, status: 'active', stock: 10, price: 10 }
            }
          ]
        }
      }
    })
    const wrapper = mountProfile()
    await flushPromises()

    const reorderButton = wrapper.findAll('button').find(button => button.text() === 'order.reorder')
    expect(reorderButton).toBeDefined()
    await reorderButton.trigger('click')
    await flushPromises()

    expect(mocks.getOrderDetail).toHaveBeenCalledWith(10)
    expect(mocks.addToCart).toHaveBeenCalledTimes(1)
    expect(mocks.addToCart).toHaveBeenCalledWith(
      expect.objectContaining({ id: 2 }),
      2
    )
    wrapper.unmount()
  })
})

describe('R137 Profile 地址保存会话', () => {
  it('保存中防重入，并禁止取消、遮罩与 Esc 关闭', async () => {
    const request = deferred()
    mocks.addAddress.mockReturnValue(request.promise)
    mocks.getAddresses.mockResolvedValue({ data: { success: true, data: [] } })
    const wrapper = await mountAddressEditor()
    const form = addressDialog(wrapper).get('form')

    await form.trigger('submit')
    expect(mocks.addAddress).toHaveBeenCalledTimes(1)
    await form.trigger('submit')
    expect(mocks.addAddress, '重复提交不得产生第二个请求').toHaveBeenCalledTimes(1)

    const cancelButton = addressDialog(wrapper).findAll('button')
      .find(button => button.text() === 'common.cancel')
    expect(cancelButton.attributes('disabled')).toBeDefined()
    await cancelButton.trigger('click')
    const backdrop = wrapper.findAll('div').find(element =>
      element.classes().includes('bg-opacity-50') && element.classes().includes('fixed')
    )
    await backdrop.trigger('click')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(addressDialog(wrapper).exists(), '保存完成前弹窗必须保持打开').toBe(true)

    request.resolve({ data: { success: true } })
    await flushPromises()
    expect(addressDialog(wrapper).exists()).toBe(false)
    expect(mocks.success).toHaveBeenCalledWith('profile.addressAdded')
    wrapper.unmount()
  })

  it('旧会话迟到成功不得关闭、提示、刷新或跳转；当前会话仍可正常保存', async () => {
    const oldRequest = deferred()
    mocks.addAddress.mockReturnValueOnce(oldRequest.promise)
    const wrapper = await mountAddressEditor({ tab: 'addresses', from: 'checkout' })
    await addressDialog(wrapper).get('form').trigger('submit')
    expect(mocks.addAddress).toHaveBeenCalledTimes(1)
    expect(mocks.getAddresses).toHaveBeenCalledTimes(1)

    // 模拟旧请求在途时新弹窗接管（真实界面中背景为 inert，这里直接派发以覆盖竞态）
    const reopenButton = wrapper.findAll('button').find(button => button.text() === 'address.add')
    await reopenButton.trigger('click')
    oldRequest.resolve({ data: { success: true } })
    await flushPromises()

    expect(addressDialog(wrapper).exists(), '旧响应不得关闭新会话弹窗').toBe(true)
    expect(mocks.success, '旧响应不得弹成功提示').not.toHaveBeenCalled()
    expect(mocks.getAddresses, '旧响应不得刷新新会话地址列表').toHaveBeenCalledTimes(1)
    expect(mocks.push, '旧响应不得把新会话跳回结算页').not.toHaveBeenCalled()

    mocks.addAddress.mockResolvedValueOnce({ data: { success: true } })
    await fillAddressForm(wrapper)
    await addressDialog(wrapper).get('form').trigger('submit')
    await flushPromises()
    expect(addressDialog(wrapper).exists()).toBe(false)
    expect(mocks.success).toHaveBeenCalledWith('profile.addressAdded')
    expect(mocks.getAddresses).toHaveBeenCalledTimes(2)
    expect(mocks.push).toHaveBeenCalledWith('/checkout')
    wrapper.unmount()
  })

  it('旧会话迟到失败不得在新弹窗显示错误', async () => {
    const oldRequest = deferred()
    mocks.addAddress.mockReturnValueOnce(oldRequest.promise)
    const wrapper = await mountAddressEditor()
    await addressDialog(wrapper).get('form').trigger('submit')
    const reopenButton = wrapper.findAll('button').find(button => button.text() === 'address.add')
    await reopenButton.trigger('click')

    oldRequest.reject(new Error('old request failed'))
    await flushPromises()

    expect(addressDialog(wrapper).exists()).toBe(true)
    expect(mocks.showError).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})

describe('R138 Profile 地址手机号提交', () => {
  it('地址保存使用规范化手机号，展示输入不被回写', async () => {
    mocks.addAddress.mockResolvedValue({ data: { success: false, message: 'failed' } })
    const wrapper = await mountAddressEditor()
    await fillAddressForm(wrapper, '912-345 678')

    await addressDialog(wrapper).get('form').trigger('submit')
    await flushPromises()

    expect(mocks.addAddress).toHaveBeenCalledWith(expect.objectContaining({
      contact_phone: '912345678'
    }))
    expect(addressDialog(wrapper).get('input[type="tel"]').element.value).toBe('912-345 678')
    wrapper.unmount()
  })
})
