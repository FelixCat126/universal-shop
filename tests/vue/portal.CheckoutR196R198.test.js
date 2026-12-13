import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  go: vi.fn(),
  createOrder: vi.fn(),
  confirmOnlinePayment: vi.fn(),
  getMyCoupons: vi.fn(),
  getAddresses: vi.fn(),
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  loadPublicConfig: vi.fn(),
  loadCart: vi.fn(),
  clearCart: vi.fn(),
  setAuth: vi.fn(),
  user: { isLoggedIn: false },
  cart: {
    items: [],
    itemCount: 1,
    totalAmount: 100,
    isEmpty: false
  }
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: mocks.push,
    go: mocks.go,
    currentRoute: { value: { name: 'Checkout' } }
  })
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: key => key })
}))

vi.mock('@portal/utils/language.js', () => ({
  default: (item, field) => item?.[field] || ''
}))

vi.mock('@portal/stores/cart.js', () => ({
  useCartStore: () => ({
    items: mocks.cart.items,
    itemCount: mocks.cart.itemCount,
    totalAmount: mocks.cart.totalAmount,
    isEmpty: mocks.cart.isEmpty,
    loadCart: mocks.loadCart,
    clearCart: mocks.clearCart
  })
}))

vi.mock('@portal/stores/user.js', () => ({
  useUserStore: () => ({
    isLoggedIn: mocks.user.isLoggedIn,
    setAuth: mocks.setAuth
  })
}))

vi.mock('@portal/stores/portalCurrency.js', () => ({
  usePortalCurrencyStore: () => ({
    selectedCode: 'THB',
    formatThb: value => String(value)
  }),
  loadPublicConfig: mocks.loadPublicConfig
}))

vi.mock('@portal/api/orders.js', () => ({
  createOrder: mocks.createOrder,
  confirmOnlinePayment: mocks.confirmOnlinePayment
}))

vi.mock('@portal/api/coupons.js', () => ({
  getMyCoupons: mocks.getMyCoupons
}))

vi.mock('@portal/api/addresses.js', () => ({
  getAddresses: mocks.getAddresses
}))

vi.mock('@portal/api/index.js', () => ({
  default: { get: mocks.apiGet, post: mocks.apiPost }
}))

const Checkout = (await import('@portal/views/cart/Checkout.vue')).default

const ThailandAddressSelectorStub = {
  emits: ['update:modelValue', 'change'],
  methods: {
    fillRegion () {
      const value = {
        provinceData: { name: 'Bangkok' },
        districtData: { name: 'Pathum Wan' },
        subDistrictData: { name: 'Pathum Wan' },
        postalCode: '10330'
      }
      this.$emit('update:modelValue', value)
      this.$emit('change', value)
    }
  },
  template: `
    <div class="thailand-address-selector">
      <select data-region="province" @change="fillRegion"><option value="">province</option></select>
      <select data-region="city" @change="fillRegion"><option value="">city</option></select>
      <select data-region="district" @change="fillRegion"><option value="">district</option></select>
    </div>
  `
}

const wrappers = []

function cartItem () {
  return {
    id: 'guest-item-1',
    product_id: 1,
    quantity: 1,
    price: 100,
    product: { id: 1, name: 'Berry', price: 100, stock: 20, points: 0 }
  }
}

function mountCheckout () {
  const wrapper = mount(Checkout, {
    attachTo: document.body,
    global: {
      stubs: {
        'router-link': { template: '<a><slot /></a>' },
        CountrySelector: { template: '<select aria-label="country" />' },
        ThailandAddressSelector: ThailandAddressSelectorStub
      }
    }
  })
  wrappers.push(wrapper)
  return wrapper
}

async function acceptConsents (wrapper) {
  const checkboxes = wrapper.findAll('input[type="checkbox"]')
  expect(checkboxes).toHaveLength(2)
  await checkboxes[0].setValue(true)
  await checkboxes[1].setValue(true)
}

async function submitOrder (wrapper) {
  const button = wrapper.findAll('button').find(item => item.text() === 'order.submit')
  expect(button).toBeDefined()
  await button.trigger('click')
  await flushPromises()
  await nextTick()
}

async function fillValidGuestForm (wrapper) {
  await wrapper.get('#checkout-contact-name').setValue('Guest')
  await wrapper.get('#checkout-contact-phone').setValue('812345678')
  await wrapper.get('[data-region="province"]').trigger('change')
  await wrapper.get('#checkout-detail-address').setValue('123 Test Road')
  await acceptConsents(wrapper)
}

beforeEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = ''
  localStorage.clear()
  sessionStorage.clear()
  mocks.user.isLoggedIn = false
  mocks.cart.items = [cartItem()]
  mocks.loadCart.mockResolvedValue({})
  mocks.clearCart.mockResolvedValue({})
  mocks.loadPublicConfig.mockResolvedValue({})
  mocks.getAddresses.mockResolvedValue({ data: { success: true, data: [] } })
  mocks.getMyCoupons.mockResolvedValue({ data: { data: [] } })
  mocks.apiGet.mockResolvedValue({ data: { success: true, data: { balance: 0 } } })
  mocks.apiPost.mockResolvedValue({ data: { success: true, data: {} } })
})

afterEach(() => {
  while (wrappers.length) wrappers.pop().unmount()
  document.body.innerHTML = ''
})

describe('R196 游客收货信息自动填充', () => {
  it('联系人、电话和详细地址使用 shipping autocomplete，v-model 不变', async () => {
    const wrapper = mountCheckout()
    await flushPromises()

    expect(wrapper.get('#checkout-contact-name').attributes('autocomplete')).toBe('shipping name')
    expect(wrapper.get('#checkout-contact-phone').attributes('autocomplete')).toBe('shipping tel-national')
    expect(wrapper.get('#checkout-detail-address').attributes('autocomplete')).toBe('shipping street-address')

    await wrapper.get('#checkout-contact-name').setValue('Autofill Guest')
    expect(wrapper.get('#checkout-contact-name').element.value).toBe('Autofill Guest')
  })
})

describe('R197 Checkout 字段错误聚焦', () => {
  it('本地校验在 nextTick 后按姓名、电话、省市区、详细地址顺序聚焦，并保留红框和 aria', async () => {
    const wrapper = mountCheckout()
    await flushPromises()
    await acceptConsents(wrapper)

    await submitOrder(wrapper)
    const name = wrapper.get('#checkout-contact-name')
    expect(document.activeElement).toBe(name.element)
    expect(name.attributes('aria-invalid')).toBe('true')
    expect(name.classes()).toContain('border-red-500')
    expect(wrapper.get('#checkout-name-error').attributes('role')).toBe('alert')
    expect(mocks.createOrder).not.toHaveBeenCalled()

    await name.setValue('Guest')
    await submitOrder(wrapper)
    expect(document.activeElement).toBe(wrapper.get('#checkout-contact-phone').element)

    await wrapper.get('#checkout-contact-phone').setValue('812345678')
    await submitOrder(wrapper)
    expect(document.activeElement).toBe(wrapper.get('[data-region="province"]').element)

    await wrapper.get('[data-region="province"]').trigger('change')
    await submitOrder(wrapper)
    const detail = wrapper.get('#checkout-detail-address')
    expect(document.activeElement).toBe(detail.element)
    expect(detail.attributes('aria-invalid')).toBe('true')
    expect(detail.classes()).toContain('border-red-500')
    expect(mocks.createOrder).not.toHaveBeenCalled()
  })

  it('success:false 的服务端字段错误按统一顺序聚焦到市区', async () => {
    mocks.createOrder.mockResolvedValue({
      data: {
        success: false,
        details: [
          { field: 'detail_address', message: 'detail invalid' },
          { field: 'city', message: 'city invalid' }
        ]
      }
    })
    const wrapper = mountCheckout()
    await flushPromises()
    await fillValidGuestForm(wrapper)
    await submitOrder(wrapper)

    expect(document.activeElement).toBe(wrapper.get('[data-region="city"]').element)
    expect(wrapper.get('#checkout-detail-address').attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('#checkout-address-error').text()).toBe('detail invalid')
  })

  it('异常响应中的服务端字段错误也聚焦到区县，而不是只弹消息', async () => {
    mocks.createOrder.mockRejectedValue({
      response: {
        data: {
          details: [
            { field: 'detail_address', message: 'detail invalid' },
            { field: 'district', message: 'district invalid' }
          ]
        }
      }
    })
    const wrapper = mountCheckout()
    await flushPromises()
    await fillValidGuestForm(wrapper)
    await submitOrder(wrapper)

    expect(document.activeElement).toBe(wrapper.get('[data-region="district"]').element)
    expect(wrapper.text()).toContain('district invalid')
  })
})

describe('R198 默认地址短提示', () => {
  it('上次使用地址仍优先；仅当前选中默认地址时显示提示', async () => {
    mocks.user.isLoggedIn = true
    const baseAddress = {
      contact_country_code: '+66',
      contact_phone: '812345678',
      province: 'Bangkok',
      city: 'Pathum Wan',
      district: 'Pathum Wan',
      detail_address: '123 Test Road',
      postal_code: '10330'
    }
    mocks.getAddresses.mockResolvedValue({
      data: {
        success: true,
        data: [
          { ...baseAddress, id: 1, contact_name: 'Default', is_default: true },
          { ...baseAddress, id: 2, contact_name: 'Remembered', is_default: false }
        ]
      }
    })
    localStorage.setItem('portal_last_address_id', '2')

    const wrapper = mountCheckout()
    await flushPromises()

    expect(wrapper.get('#checkout-address-2').attributes('aria-checked')).toBe('true')
    expect(wrapper.get('#checkout-address-1').attributes('aria-checked')).toBe('false')
    expect(wrapper.find('[data-testid="checkout-default-address-hint"]').exists()).toBe(false)

    await wrapper.get('#checkout-address-1').trigger('click')
    const hint = wrapper.get('[data-testid="checkout-default-address-hint"]')
    expect(hint.text()).toBe('order.defaultAddressSelectedHint')

    await wrapper.get('#checkout-address-2').trigger('click')
    expect(wrapper.find('[data-testid="checkout-default-address-hint"]').exists()).toBe(false)
  })
})
