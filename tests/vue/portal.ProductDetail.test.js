/**
 * ProductDetail 主图预览：原生按钮、键盘打开与现有 dialog 焦点管理。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { nextTick } from 'vue'

const mocks = vi.hoisted(() => ({
  getProduct: vi.fn(),
  getProducts: vi.fn(),
  push: vi.fn(),
  go: vi.fn(),
  setPageSeo: vi.fn()
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { id: '1' } }),
  useRouter: () => ({ push: mocks.push, go: mocks.go })
}))

vi.mock('@portal/api/products.js', () => ({
  productAPI: {
    getProduct: mocks.getProduct,
    getProducts: mocks.getProducts
  }
}))

vi.mock('@portal/stores/portalCurrency.js', () => ({
  usePortalCurrencyStore: () => ({ formatThb: value => String(value) })
}))

vi.mock('@portal/stores/cart.js', () => ({
  useCartStore: () => ({ addToCart: vi.fn() })
}))

vi.mock('@portal/utils/consent.js', () => ({
  hasCookieConsent: () => true,
  onCookieConsentAccepted: () => () => {}
}))

vi.mock('@portal/utils/seo.js', () => ({
  setPageSeo: mocks.setPageSeo,
  buildProductSeo: () => ({ title: 'Berry' })
}))

vi.mock('@vueuse/motion', () => ({
  MotionDirective: () => ({})
}))

const ProductDetail = (await import('@portal/views/product/ProductDetail.vue')).default

async function flushDialog () {
  await nextTick()
  await new Promise(resolve => setTimeout(resolve, 0))
  await nextTick()
}

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  messages: {
    'zh-CN': {
      product: {
        imagePreview: '预览商品图片',
        close: '关闭'
      }
    }
  },
  missingWarn: false,
  fallbackWarn: false
})

beforeEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = ''
  mocks.getProduct.mockResolvedValue({
    data: {
      success: true,
      data: {
        id: 1,
        name: 'Berry',
        price: 100,
        stock: 5,
        image_url: '/berry.jpg',
        related: []
      }
    }
  })
})

describe('portal.ProductDetail image dialog', () => {
  it('主图原生 button 支持 Enter 打开、Esc 关闭并把焦点还给触发按钮', async () => {
    const wrapper = mount(ProductDetail, {
      attachTo: document.body,
      global: {
        plugins: [i18n],
        stubs: {
          ImageFade: { template: '<div class="image-fade-stub" />' },
          SkeletonDetail: { template: '<div class="skeleton-detail-stub" />' },
          RouterLink: { template: '<a><slot /></a>' }
        }
      }
    })
    await flushPromises()

    const opener = wrapper.get('button[aria-label="预览商品图片"]')
    expect(opener.element.tagName).toBe('BUTTON')
    expect(opener.attributes('type')).toBe('button')
    opener.element.focus()
    expect(document.activeElement).toBe(opener.element)

    await opener.trigger('keydown.enter')
    await flushDialog()
    const dialog = wrapper.get('[role="dialog"][aria-modal="true"]')
    expect(dialog.attributes('aria-labelledby')).toBe('product-image-preview-title')
    const closeButton = wrapper.get('[role="dialog"] button')
    expect(document.activeElement, '打开后沿用 useModalDialog 聚焦弹窗内控件').toBe(closeButton.element)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushDialog()
    await flushPromises()

    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(document.activeElement, '关闭后焦点必须归还主图按钮').toBe(opener.element)

    wrapper.unmount()
  })
})
