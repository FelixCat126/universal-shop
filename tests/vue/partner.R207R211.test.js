/**
 * R207–R211 合作方订货控件聚焦测试。
 * 只挂载 Shop / Orders 并模拟既有 store API，不覆盖下单与支付。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { nextTick } from 'vue'
import zhCN from '../../src/partner/i18n/zh-CN.js'
import enUS from '../../src/partner/i18n/en-US.js'
import thTH from '../../src/partner/i18n/th-TH.js'
import Shop from '../../src/partner/views/Shop.vue'
import Orders from '../../src/partner/views/Orders.vue'

const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  refreshProfile: vi.fn(),
  addToCart: vi.fn(),
  updateCartQty: vi.fn(),
  removeFromCart: vi.fn(),
  push: vi.fn(),
  loadPublicConfig: vi.fn(),
  fetch: vi.fn()
}))

let partnerStore

vi.mock('../../src/partner/stores/partner.js', () => ({
  usePartnerStore: () => partnerStore
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mocks.push })
}))

vi.mock('../../src/utils/publicConfig.js', () => ({
  loadPublicConfig: mocks.loadPublicConfig
}))

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  fallbackLocale: 'zh-CN',
  messages: {
    'zh-CN': zhCN,
    'en-US': enUS,
    'th-TH': thTH
  },
  missingWarn: false,
  fallbackWarn: false
})

const wrappers = []

function jsonResponse (data) {
  return { json: vi.fn(async () => data) }
}

function product (overrides = {}) {
  return {
    id: 1,
    name: 'MOQ product',
    unit_price_thb: 100,
    stock: 65,
    moq_unit: 50,
    moq_multiplier: 10,
    purchasable: true,
    image: '',
    ...overrides
  }
}

function address (overrides = {}) {
  return {
    id: 1,
    recipient_name: 'Tester',
    phone: '912345678',
    phone_country_code: '+66',
    province: 'Bangkok',
    city: 'Bangkok',
    district: 'Watthana',
    postal_code: '10110',
    detail: 'Test Road 1',
    is_default: true,
    ...overrides
  }
}

function mountOptions () {
  return {
    attachTo: document.body,
    global: {
      plugins: [i18n],
      stubs: {
        RouterLink: { template: '<a><slot /></a>' },
        PartnerOnlinePayModal: true
      }
    }
  }
}

async function mountShop ({ products = [product()], addresses = [address()] } = {}) {
  mocks.api.mockImplementation(async (url) => {
    if (url === '/addresses') return jsonResponse({ success: true, data: addresses })
    if (url.startsWith('/products?')) {
      return jsonResponse({
        success: true,
        data: { products, pagination: { total: products.length } }
      })
    }
    throw new Error(`Unexpected Shop API: ${url}`)
  })
  const wrapper = mount(Shop, mountOptions())
  wrappers.push(wrapper)
  await flushPromises()
  await nextTick()
  return wrapper
}

async function mountOrders () {
  mocks.api.mockImplementation(async (url) => {
    if (url.startsWith('/orders?')) {
      return jsonResponse({
        success: true,
        data: { orders: [], pagination: { total: 0 } }
      })
    }
    throw new Error(`Unexpected Orders API: ${url}`)
  })
  const wrapper = mount(Orders, mountOptions())
  wrappers.push(wrapper)
  await flushPromises()
  await nextTick()
  return wrapper
}

beforeEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = ''
  i18n.global.locale.value = 'zh-CN'
  partnerStore = {
    token: '',
    profile: {},
    profileFresh: true,
    profileLoading: false,
    cart: [],
    api: mocks.api,
    refreshProfile: mocks.refreshProfile,
    addToCart: mocks.addToCart,
    updateCartQty: mocks.updateCartQty,
    removeFromCart: mocks.removeFromCart,
    isAgentPartner: () => false
  }
  mocks.refreshProfile.mockResolvedValue({})
  mocks.loadPublicConfig.mockResolvedValue({})
  mocks.fetch.mockResolvedValue({ ok: false })
  vi.stubGlobal('fetch', mocks.fetch)
  vi.stubGlobal('IntersectionObserver', class {
    observe () {}
    disconnect () {}
  })
})

afterEach(() => {
  while (wrappers.length) wrappers.pop().unmount()
  vi.unstubAllGlobals()
})

describe('R207 商品数量 MOQ 步进', () => {
  it('按 moqM 增减，降到 moqU 后禁用减号，再增会超过库存时禁用加号', async () => {
    const wrapper = await mountShop()
    const input = wrapper.get('[data-testid="partner-qty-input"]')
    const decrease = wrapper.get('[data-testid="partner-qty-decrease"]')
    const increase = wrapper.get('[data-testid="partner-qty-increase"]')

    expect(input.element.value).toBe('50')
    expect(input.attributes('step')).toBe('10')
    expect(decrease.attributes('disabled')).toBeDefined()
    expect(increase.attributes('disabled')).toBeUndefined()

    await increase.trigger('click')
    expect(input.element.value).toBe('60')
    expect(decrease.attributes('disabled')).toBeUndefined()
    expect(increase.attributes('disabled'), '60 + 10 超过库存 65').toBeDefined()

    await decrease.trigger('click')
    expect(input.element.value).toBe('50')
    expect(decrease.attributes('disabled')).toBeDefined()
  })

  it('手工非步长值先归一，+ 到下一合法值、− 到上一合法值', async () => {
    const wrapper = await mountShop()
    const input = wrapper.get('[data-testid="partner-qty-input"]')
    await input.setValue('55')
    await wrapper.get('[data-testid="partner-qty-increase"]').trigger('click')
    expect(input.element.value).toBe('60')
    await input.setValue('55')
    await wrapper.get('[data-testid="partner-qty-decrease"]').trigger('click')
    expect(input.element.value).toBe('50')
  })
})

describe('R208 最大合法 MOQ 数量', () => {
  it('Max 向下取合法步进数量，无库存商品禁用', async () => {
    const available = product({ stock: 68 })
    const empty = product({ id: 2, stock: 0, purchasable: false })
    const wrapper = await mountShop({ products: [available, empty] })
    const inputs = wrapper.findAll('[data-testid="partner-qty-input"]')
    const maxButtons = wrapper.findAll('[data-testid="partner-qty-max"]')

    expect(maxButtons).toHaveLength(2)
    expect(maxButtons[1].attributes('disabled')).toBeDefined()
    await maxButtons[0].trigger('click')
    expect(inputs[0].element.value, '50 + floor((68 - 50) / 10) * 10').toBe('60')
    expect(inputs[1].element.value).toBe('50')
    expect(mocks.addToCart).not.toHaveBeenCalled()
  })
  it('Max 扣除清单已有数量，余量不足时禁用', async () => {
    partnerStore.cart.push({ product_id: 1, quantity: 50, stock: 100 })
    const wrapper = await mountShop({ products: [product({ stock: 100 })] })
    await wrapper.get('[data-testid="partner-qty-max"]').trigger('click')
    expect(wrapper.get('[data-testid="partner-qty-input"]').element.value).toBe('50')

    partnerStore.cart[0].quantity = 100
    await wrapper.get('[data-testid="partner-qty-input"]').setValue('1')
    await nextTick()
    expect(wrapper.get('[data-testid="partner-qty-max"]').attributes('disabled')).toBeDefined()
  })
})

describe('R209 默认地址选择提示', () => {
  it('仅已选地址为默认地址时显示，且三语文案完整', async () => {
    const other = address({ id: 2, is_default: false, recipient_name: 'Other' })
    const wrapper = await mountShop({ addresses: [address(), other] })
    const select = wrapper.get('select')
    const expected = {
      'zh-CN': '已选择默认地址，可切换',
      'en-US': 'Default address selected; you can change it',
      'th-TH': 'เลือกที่อยู่เริ่มต้นแล้ว สามารถเปลี่ยนได้'
    }

    for (const [locale, text] of Object.entries(expected)) {
      i18n.global.locale.value = locale
      await nextTick()
      expect(wrapper.get('[data-testid="partner-default-address-hint"]').text()).toBe(text)
    }

    await select.setValue('2')
    expect(wrapper.find('[data-testid="partner-default-address-hint"]').exists()).toBe(false)
  })

  it('地址簿没有默认地址时不显示提示', async () => {
    const wrapper = await mountShop({ addresses: [address({ is_default: false })] })
    expect(wrapper.find('[data-testid="partner-default-address-hint"]').exists()).toBe(false)
  })
})

describe('R210 Orders Reset', () => {
  it('恢复默认 UTC 日期、清空状态并重新请求第一页', async () => {
    const wrapper = await mountOrders()
    const dates = wrapper.findAll('input[type="date"]')
    const defaultFrom = dates[0].element.value
    const defaultTo = dates[1].element.value
    const status = wrapper.get('select')

    await dates[0].setValue('2020-01-02')
    await dates[1].setValue('2020-02-03')
    await status.setValue('shipped')
    await wrapper.get('[data-testid="partner-orders-reset"]').trigger('click')
    await flushPromises()

    expect(dates[0].element.value).toBe(defaultFrom)
    expect(dates[1].element.value).toBe(defaultTo)
    expect(status.element.value).toBe('')
    expect(mocks.api).toHaveBeenCalledTimes(2)

    const lastUrl = mocks.api.mock.calls.at(-1)[0]
    const query = new URL(lastUrl, 'https://partner.test').searchParams
    expect(query.get('page')).toBe('1')
    expect(query.get('from')).toBe(defaultFrom)
    expect(query.get('to')).toBe(defaultTo)
    expect(query.has('status')).toBe(false)
  })
})
