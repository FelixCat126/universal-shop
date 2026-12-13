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
  showError: vi.fn(),
  addToCart: vi.fn(),
  addBundleToCart: vi.fn()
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
    addToCart: mocks.addToCart,
    addBundleToCart: mocks.addBundleToCart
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

function emptyProductResponse () {
  return {
    data: {
      success: true,
      data: { products: [], total: 0, page: 1, pageSize: 8, totalPages: 1 }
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
  mocks.addToCart.mockResolvedValue({ success: true, message: 'addSuccess' })
  mocks.addBundleToCart.mockResolvedValue({ success: true, message: 'addSuccess' })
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

describe('portal.Home R169~R172 storefront presentation', () => {
  it('R169/R170 工具卡与商品卡结构统一，加购和购买行为不变', async () => {
    const wrapper = mountHome()
    await flushPromises()

    const toolbar = wrapper.get('[data-testid="catalog-toolbar"]')
    expect(toolbar.classes()).toEqual(expect.arrayContaining(['rounded-2xl', 'border', 'bg-white']))
    expect(toolbar.get('input#product-search').attributes('aria-label')).toBeTruthy()
    expect(toolbar.get('select#product-sort').classes()).toContain('appearance-none')
    expect(toolbar.findAll('svg').length).toBeGreaterThanOrEqual(2)

    const card = wrapper.get('[data-testid="product-card"]')
    expect(card.attributes('href')).toBe('/portal/products/1')
    expect(card.classes()).toEqual(expect.arrayContaining([
      'rounded-xl', 'sm:rounded-2xl', 'border', 'bg-white', 'overflow-hidden'
    ]))
    expect(card.get('h3').classes()).toEqual(expect.arrayContaining(['line-clamp-2', 'break-words']))
    expect(card.get('[data-testid="product-add-to-cart"]').classes()).toContain('border')
    expect(card.get('[data-testid="product-buy-now"]').classes()).toContain('bg-blue-600')

    await card.get('[data-testid="product-add-to-cart"]').trigger('click')
    await flushPromises()
    expect(mocks.addToCart).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), 1)
    expect(mocks.push).not.toHaveBeenCalled()

    await card.get('[data-testid="product-buy-now"]').trigger('click')
    await flushPromises()
    expect(mocks.addToCart).toHaveBeenCalledTimes(2)
    expect(mocks.push).toHaveBeenCalledWith('/checkout')
    expect(mocks.push).not.toHaveBeenCalledWith('/products/1')
    wrapper.unmount()
  })

  it('R171 分类胶囊有明确 active/aria-pressed，点击仍按分类重新请求', async () => {
    const wrapper = mountHome()
    await flushPromises()

    const tabs = wrapper.get('[data-testid="category-tabs"]')
    expect(tabs.classes()).toEqual(expect.arrayContaining(['sticky', 'top-16', 'sm:top-20', 'backdrop-blur-xl']))
    const buttons = tabs.findAll('button')
    expect(buttons).toHaveLength(2)
    expect(buttons[0].attributes('aria-pressed')).toBe('true')
    expect(buttons[0].classes()).toContain('bg-blue-600')
    expect(buttons[1].attributes('aria-pressed')).toBe('false')

    await buttons[1].trigger('click')
    await flushPromises()
    expect(mocks.getProducts).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 1, category_id: 7 }),
      undefined
    )
    expect(buttons[0].attributes('aria-pressed')).toBe('false')
    expect(buttons[1].attributes('aria-pressed')).toBe('true')
    expect(buttons[1].classes()).toContain('bg-blue-600')
    wrapper.unmount()
  })

  it('R172 首次加载展示与新网格一致的 8 张骨架，完成后移除', async () => {
    let resolveProducts
    mocks.getProducts.mockImplementation(params => new Promise(resolve => {
      resolveProducts = () => resolve(productResponse(params))
    }))
    const wrapper = mountHome()
    await wrapper.vm.$nextTick()

    const loading = wrapper.get('[data-testid="products-loading"]')
    expect(loading.attributes('role')).toBe('status')
    expect(loading.findAll('.skeleton-card-stub')).toHaveLength(8)
    expect(loading.classes()).toEqual(expect.arrayContaining(['grid-cols-2', 'lg:grid-cols-3', 'xl:grid-cols-4']))

    resolveProducts()
    await flushPromises()
    expect(wrapper.find('[data-testid="products-loading"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-testid="product-card"]')).toHaveLength(2)
    wrapper.unmount()
  })

  it('R172 加载错误与真实空列表可区分，错误可重试', async () => {
    mocks.getProducts.mockRejectedValue(new Error('offline'))
    const wrapper = mountHome()
    await flushPromises()

    const errorState = wrapper.get('[data-testid="products-state"]')
    expect(errorState.attributes('data-state')).toBe('error')
    expect(errorState.attributes('role')).toBe('alert')
    expect(errorState.find('svg').exists()).toBe(true)

    mocks.getProducts.mockResolvedValue(emptyProductResponse())
    await errorState.get('button').trigger('click')
    await flushPromises()
    const emptyState = wrapper.get('[data-testid="products-state"]')
    expect(emptyState.attributes('data-state')).toBe('empty')
    expect(emptyState.attributes('role')).toBe('status')
    expect(emptyState.text()).toContain('product.noProducts')
    expect(emptyState.find('[data-testid="empty-show-all"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('R172 搜索空态有清除出口，分类空态保留全部商品出口', async () => {
    mocks.getProducts.mockImplementation(async params => (
      params.name || params.category_id ? emptyProductResponse() : productResponse(params)
    ))
    const wrapper = mountHome({ query: { q: 'Missing' } })
    await flushPromises()

    const searchState = wrapper.get('[data-testid="products-state"]')
    expect(searchState.attributes('data-state')).toBe('search-empty')
    await searchState.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="products-state"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-testid="product-card"]')).toHaveLength(2)

    const categoryTab = wrapper.get('[data-testid="category-tabs"]').findAll('button')[1]
    await categoryTab.trigger('click')
    await flushPromises()
    const categoryState = wrapper.get('[data-testid="products-state"]')
    expect(categoryState.attributes('data-state')).toBe('empty')
    const exit = categoryState.get('[data-testid="empty-show-all"]')
    await exit.trigger('click')
    await flushPromises()
    expect(mocks.getProducts.mock.lastCall[0].category_id).toBeUndefined()
    expect(wrapper.find('[data-testid="products-state"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('R192 清除按钮与历史 chips 均达到 44px 触控热区', async () => {
    localStorage.setItem('universal_shop_search_history', JSON.stringify(['Berry']))
    const wrapper = mountHome()
    await flushPromises()

    const historyChip = wrapper.get('button[class*="min-h-[44px]"]')
    expect(historyChip.exists()).toBe(true)
    const input = wrapper.get('input#product-search')
    await input.setValue('Berry')
    await new Promise(resolve => setTimeout(resolve, 450))
    await flushPromises()
    const clear = wrapper.get('button[aria-label="product.clearSearch"]')
    expect(clear.classes()).toEqual(expect.arrayContaining(['h-11', 'w-11']))
    expect(clear.attributes('aria-label')).toBe('product.clearSearch')
    wrapper.unmount()
  })
})
