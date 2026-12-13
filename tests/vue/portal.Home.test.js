/**
 * 门户 Home：排序 URL / 分页与搜索返回上下文。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'
import { createI18n } from 'vue-i18n'
import { rememberScroll, restoreScroll } from '@/shared/scrollMemory.js'

const mocks = vi.hoisted(() => ({
  route: { name: 'Home', query: {}, fullPath: '/portal/' },
  replace: vi.fn(),
  push: vi.fn(),
  getProducts: vi.fn(),
  getProductCategories: vi.fn(),
  getBundles: vi.fn(),
  loadPublicConfig: vi.fn(),
  prefetchRoutesWhenIdle: vi.fn(),
  showError: vi.fn()
}))

vi.mock('vue-router', () => ({
  useRoute: () => mocks.route,
  useRouter: () => ({ replace: mocks.replace, push: mocks.push })
}))

vi.mock('@portal/api/products.js', () => ({
  productAPI: {
    getProducts: mocks.getProducts,
    getProductCategories: mocks.getProductCategories
  }
}))

vi.mock('@portal/api/bundles.js', () => ({
  bundleAPI: { getBundles: mocks.getBundles }
}))

vi.mock('@portal/stores/portalCurrency.js', () => ({
  usePortalCurrencyStore: () => ({ formatThb: value => String(value) }),
  loadPublicConfig: mocks.loadPublicConfig
}))

vi.mock('@portal/stores/cart.js', () => ({
  useCartStore: () => ({
    addToCart: vi.fn(),
    addBundleToCart: vi.fn()
  })
}))

vi.mock('@portal/composables/useToast.js', () => ({
  useToast: () => ({ showError: mocks.showError })
}))

vi.mock('@/utils/routePrefetch.js', () => ({
  prefetchRoutesWhenIdle: mocks.prefetchRoutesWhenIdle
}))

vi.mock('@vueuse/motion', () => ({
  MotionDirective: () => ({})
}))

const Home = (await import('@portal/views/Home.vue')).default

vi.stubGlobal('IntersectionObserver', class {
  observe () {}
  disconnect () {}
})

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  messages: {
    'zh-CN': {
      product: {
        sortBy: '商品排序',
        sortNewest: '最新上架',
        sortPriceAsc: '价格从低到高',
        sortPriceDesc: '价格从高到低'
      }
    }
  },
  missingWarn: false,
  fallbackWarn: false
})

const productRows = [
  { id: 1, name: 'Berry', price: 10, stock: 5 },
  { id: 2, name: 'Cloud', price: 20, stock: 5 }
]

function productResponse (params) {
  const products = params.name ? productRows.filter(p => p.name === params.name) : productRows
  return {
    data: {
      success: true,
      data: {
        products,
        total: products.length,
        page: params.page,
        pageSize: params.pageSize,
        totalPages: 3
      }
    }
  }
}

function mountHome ({ name = 'Home', query = {} } = {}) {
  const prefix = name === 'Products' ? '/portal/products' : '/portal/'
  const initialSearch = new URLSearchParams(query).toString()
  mocks.route = reactive({
    name,
    query: { ...query },
    fullPath: `${prefix}${initialSearch ? `?${initialSearch}` : ''}`
  })
  mocks.replace.mockImplementation(async ({ query: nextQuery }) => {
    mocks.route.query = { ...nextQuery }
    const search = new URLSearchParams(nextQuery).toString()
    mocks.route.fullPath = `${prefix}${search ? `?${search}` : ''}`
  })
  return mount(Home, {
    global: {
      plugins: [i18n],
      directives: { 'motion-parallax': {} },
      stubs: {
        ImageFade: { template: '<div class="image-fade-stub" />' },
        SkeletonCard: { template: '<div class="skeleton-card-stub" />' }
      }
    }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  sessionStorage.clear()
  mocks.getProducts.mockImplementation(async params => productResponse(params))
  mocks.getProductCategories.mockResolvedValue({
    data: { success: true, data: [{ id: 7, name: 'Drinks', product_count: 2 }] }
  })
  mocks.getBundles.mockResolvedValue({ data: { success: true, data: [] } })
  mocks.loadPublicConfig.mockResolvedValue({ home_banner: null })
  window.scrollTo = vi.fn()
})

describe('portal.Home sorting', () => {
  it('原生 select 同步排序 URL，切排序时从第 1 页重新请求并保留分类', async () => {
    const wrapper = mountHome({ name: 'Products', query: { category: '7' } })
    await flushPromises()

    const select = wrapper.get('select#product-sort')
    expect(select.attributes('aria-label')).toBe('商品排序')
    expect(mocks.getProducts).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 1, category_id: 7, sort: 'newest' }),
      undefined
    )

    window.dispatchEvent(new Event('scroll'))
    await new Promise(resolve => requestAnimationFrame(resolve))
    await flushPromises()
    expect(mocks.getProducts).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 2, category_id: 7, sort: 'newest' }),
      undefined
    )

    await select.setValue('price_desc')
    await flushPromises()

    expect(mocks.replace).toHaveBeenCalledWith({ query: { category: '7', sort: 'price_desc' } })
    expect(mocks.route.fullPath).toBe('/portal/products?category=7&sort=price_desc')
    expect(mocks.getProducts).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 1, category_id: 7, sort: 'price_desc' }),
      undefined
    )

    wrapper.unmount()
  })
})

describe('portal.Home search return context', () => {
  it.each([
    { name: 'Home', label: '/portal/' },
    { name: 'Products', label: '/portal/products' }
  ])('$label 搜索 → 详情 → 返回后恢复关键词、结果与滚动位置', async ({ name }) => {
    let wrapper = mountHome({ name })
    await flushPromises()

    const input = wrapper.get('input[type="text"]')
    await input.setValue('Berry')
    expect(mocks.replace).toHaveBeenCalledWith({ query: { q: 'Berry' } })
    await input.trigger('keydown.enter')
    await flushPromises()

    expect(mocks.getProducts.mock.lastCall[0]).toEqual(expect.objectContaining({
      page: 1,
      name: 'Berry',
      sort: 'newest'
    }))
    expect(wrapper.text()).toContain('Berry')
    expect(wrapper.text()).not.toContain('Cloud')

    Object.defineProperty(window, 'scrollY', { configurable: true, value: 640 })
    const listPath = mocks.route.fullPath
    rememberScroll(listPath, window.scrollY)
    await wrapper.get('a[href="/portal/products/1"]').trigger('click')
    expect(mocks.push).toHaveBeenCalledWith('/products/1')
    wrapper.unmount()

    wrapper = mountHome({ name, query: { q: 'Berry' } })
    await flushPromises()
    expect(wrapper.get('input[type="text"]').element.value).toBe('Berry')
    expect(mocks.getProducts.mock.lastCall[0]).toEqual(expect.objectContaining({
      page: 1,
      name: 'Berry'
    }))
    expect(wrapper.text()).toContain('Berry')
    expect(wrapper.text()).not.toContain('Cloud')

    restoreScroll(mocks.route.fullPath)
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 640, behavior: 'auto' })

    wrapper.unmount()
  })
})

describe('portal.Home route query navigation', () => {
  it('同路径清空 q/sort/category 后重置表单并重新请求', async () => {
    const wrapper = mountHome({ query: { q: 'Berry', sort: 'price_asc', category: '7' } })
    await flushPromises()
    expect(wrapper.get('input[type="text"]').element.value).toBe('Berry')
    expect(wrapper.get('select#product-sort').element.value).toBe('price_asc')

    mocks.route.query = {}
    await new Promise(resolve => setTimeout(resolve, 450))
    await flushPromises()

    expect(wrapper.get('input[type="text"]').element.value).toBe('')
    expect(wrapper.get('select#product-sort').element.value).toBe('newest')
    const last = mocks.getProducts.mock.lastCall[0]
    expect(last).toEqual(expect.objectContaining({ page: 1, sort: 'newest' }))
    expect(last.name).toBeUndefined()
    expect(last.category_id).toBeUndefined()
    wrapper.unmount()
  })
})
