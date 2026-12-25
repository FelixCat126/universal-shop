import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'

const mocks = vi.hoisted(() => ({
  push: vi.fn(), go: vi.fn(), createOrder: vi.fn(), confirmOnlinePayment: vi.fn(),
  getMyCoupons: vi.fn(), getAddresses: vi.fn(), apiGet: vi.fn(), apiPost: vi.fn(),
  loadPublicConfig: vi.fn(), loadCart: vi.fn(), clearCart: vi.fn(), setAuth: vi.fn(),
  cart: { items: [], itemCount: 1, totalAmount: 100, isEmpty: false }
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mocks.push, go: mocks.go, currentRoute: { value: { name: 'Checkout' } } })
}))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: key => key }) }))
vi.mock('@portal/utils/language.js', () => ({ default: (item, field) => item?.[field] || '' }))
vi.mock('@portal/stores/cart.js', () => ({
  useCartStore: () => ({
    items: mocks.cart.items, itemCount: mocks.cart.itemCount, totalAmount: mocks.cart.totalAmount,
    isEmpty: mocks.cart.isEmpty, loadCart: mocks.loadCart, clearCart: mocks.clearCart
  })
}))
vi.mock('@portal/stores/user.js', () => ({
  useUserStore: () => ({ isLoggedIn: false, setAuth: mocks.setAuth })
}))
vi.mock('@portal/stores/portalCurrency.js', () => ({
  usePortalCurrencyStore: () => ({ selectedCode: 'THB', formatThb: value => String(value) }),
  loadPublicConfig: mocks.loadPublicConfig
}))
vi.mock('@portal/api/orders.js', () => ({
  createOrder: mocks.createOrder, confirmOnlinePayment: mocks.confirmOnlinePayment
}))
vi.mock('@portal/api/coupons.js', () => ({ getMyCoupons: mocks.getMyCoupons }))
vi.mock('@portal/api/addresses.js', () => ({ getAddresses: mocks.getAddresses }))
vi.mock('@portal/api/index.js', () => ({ default: { get: mocks.apiGet, post: mocks.apiPost } }))

const Checkout = (await import('@portal/views/cart/Checkout.vue')).default
const wrappers = []

function mountCheckout () {
  const wrapper = mount(Checkout, {
    attachTo: document.body,
    global: {
      stubs: {
        'router-link': { template: '<a><slot /></a>' },
        CountrySelector: { template: '<select />' },
        ThailandAddressSelector: {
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
          template: `<div class="thailand-address-selector">
            <select data-region="province" @change="fillRegion"><option value="">p</option></select>
            <select data-region="city" @change="fillRegion"><option value="">c</option></select>
            <select data-region="district" @change="fillRegion"><option value="">d</option></select>
          </div>`
        }
      }
    }
  })
  wrappers.push(wrapper)
  return wrapper
}

async function prepareAndSubmit (wrapper) {
  await wrapper.get('#checkout-contact-name').setValue('Guest')
  await wrapper.get('#checkout-contact-phone').setValue('812345678')
  await wrapper.get('#checkout-detail-address').setValue('123 Test Road')
  await wrapper.get('[data-region="province"]').trigger('change')
  const boxes = wrapper.findAll('input[type="checkbox"]')
  await boxes[0].setValue(true)
  await boxes[1].setValue(true)
  const btn = wrapper.findAll('button').find(b => b.text() === 'order.submit')
  await btn.trigger('click')
  await flushPromises()
  await nextTick()
}

beforeEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = ''
  mocks.cart.items = [{ id: 'g1', product_id: 1, quantity: 1, price: 100, product: { id: 1, name: 'P', price: 100, stock: 20, points: 0 } }]
  mocks.loadCart.mockResolvedValue({})
  mocks.loadPublicConfig.mockResolvedValue({})
  mocks.getAddresses.mockResolvedValue({ data: { success: true, data: [] } })
  mocks.getMyCoupons.mockResolvedValue({ data: { data: [] } })
  mocks.apiGet.mockResolvedValue({ data: { success: true, data: { balance: 0 } } })
  mocks.apiPost.mockResolvedValue({ data: { success: true, data: { total_amount_thb: 100 } } })
})

afterEach(() => {
  while (wrappers.length) wrappers.pop().unmount()
})

describe('Checkout 幂等键冲突与非待支付订单防重处理', () => {
  it('FE-7 遇到 IDEMPOTENCY_KEY_REUSED（409）轮换新 key 并提示用户，下一次提交用新 key 成功', async () => {
    mocks.createOrder
      .mockRejectedValueOnce({ response: { status: 409, data: { code: 'IDEMPOTENCY_KEY_REUSED', message: '订单内容已修改' } } })
      .mockResolvedValueOnce({ data: { success: true, data: { order: { id: 99, payment_method: 'cod', status: 'shipping' } } } })

    const wrapper = mountCheckout()
    await flushPromises()
    await prepareAndSubmit(wrapper)

    expect(mocks.createOrder).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('order.idempotencyContentChanged')
    const firstKey = mocks.createOrder.mock.calls[0][0].client_order_key

    await prepareAndSubmit(wrapper)
    expect(mocks.createOrder).toHaveBeenCalledTimes(2)
    const secondKey = mocks.createOrder.mock.calls[1][0].client_order_key
    expect(secondKey).toBeTruthy()
    expect(secondKey).not.toBe(firstKey)
  })

  it('FE-8 幂等去重返回的订单已非 pending（已付/备货中）时不再弹出收款码支付窗', async () => {
    mocks.createOrder.mockResolvedValue({
      data: {
        success: true,
        deduplicated: true,
        data: { deduplicated: true, accountReused: true, order: { id: 55, payment_method: 'online', status: 'shipping' } }
      }
    })
    const wrapper = mountCheckout()
    await flushPromises()
    // 切到在线支付选项
    const onlineCard = wrapper.findAll('label, div').find(el => el.text().includes('online') || el.attributes('class')?.includes('cursor-pointer'))
    void onlineCard
    // 直接通过隐藏的 radio v-model 设置 online 支付
    const radios = wrapper.findAll('input[type="radio"]')
    const onlineInput = radios.find(r => r.element.value === 'online') || radios[1]
    if (onlineInput) await onlineInput.setValue(true)
    await nextTick()
    await prepareAndSubmit(wrapper)

    expect(mocks.createOrder).toHaveBeenCalled()
    // 去重后订单已非待支付：不应设置 pendingOnlinePaymentOrderId 弹出收款码支付窗
    expect(wrapper.text()).not.toContain('payment.complete')
  })
})
