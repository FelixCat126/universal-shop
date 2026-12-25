import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), clearAuth: vi.fn()
}))
const userMock = vi.hoisted(() => ({ logged: true }))

vi.mock('@portal/api/index.js', () => ({
  default: { get: apiMocks.get, post: apiMocks.post, put: apiMocks.put, delete: apiMocks.delete }
}))

vi.mock('@portal/stores/user.js', () => ({
  useUserStore: () => ({
    get isLoggedIn () { return userMock.logged },
    clearAuth: () => localStorage.removeItem('token')
  })
}))

const { useCartStore } = await import('@portal/stores/cart.js')
const { useToast } = await import('@portal/composables/useToast.js')
const adminApiMod = await import('../../src/admin/api/index.js')
const adminProductsApiMod = await import('../../src/admin/api/products.js')
const portalUsersApiMod = await import('../../src/portal/api/users.js')

function deferred () {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
  sessionStorage.clear()
  vi.clearAllMocks()
  userMock.logged = true
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('前端并发与跨会话竞态护栏', () => {
  it('FE-1 两个 toast 交错隐藏后全部移除，不残留透明可点击节点', () => {
    vi.useFakeTimers()
    const { toasts, showToast, clearToasts } = useToast()
    clearToasts()
    vi.advanceTimersByTime(400)

    showToast('A', 'info', 2000)
    vi.advanceTimersByTime(10)
    showToast('B', 'info', 2100)
    vi.advanceTimersByTime(2500)

    expect(toasts.value, '旧 index splice 会让第二个 toast 永久残留').toHaveLength(0)
  })

  it('FE-2 购物车改数量跨 await 按 id 重定位，并发删除前面一行时不会改错后面的行', async () => {
    const cart = useCartStore()
    cart.items = [
      { id: 11, product_id: 101, quantity: 1, product: { stock: 50 } },
      { id: 12, product_id: 102, quantity: 1, product: { stock: 50 } },
      { id: 13, product_id: 103, quantity: 1, product: { stock: 50 } }
    ]
    const slowPut = deferred()
    apiMocks.put.mockReturnValue(slowPut.promise)
    apiMocks.delete.mockResolvedValue({ data: { success: true } })

    const updating = cart.updateQuantity(12, 5)
    // B(12) 的 PUT 尚未返回，A(11) 已被先删除 → B 现在位于 index 0，C 位于 index 1
    await cart.removeFromCart(11)
    slowPut.resolve({ data: { success: true } })
    await updating

    expect(cart.items.map(i => i.id)).toEqual([12, 13])
    expect(cart.items.find(i => i.id === 12).quantity).toBe(5)
    expect(cart.items.find(i => i.id === 13).quantity, '旧下标 items[1] 会错改到 C 的数量').toBe(1)
  })

  it('FE-3 loadCart 旧响应不能覆盖后发请求的结果，旧失败也不能清空新列表', async () => {
    const cart = useCartStore()
    const first = deferred()
    const second = deferred()
    apiMocks.get.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)

    const p1 = cart.loadCart()
    const p2 = cart.loadCart()
    second.resolve({ data: { success: true, data: [{ id: 2, product_id: 102, quantity: 1, product: { price: 100, stock: 10 } }] } })
    await p2
    first.resolve({ data: { success: true, data: [{ id: 1, product_id: 101, quantity: 1, product: { price: 100, stock: 10 } }] } })
    await p1

    expect(cart.items.map(i => i.id)).toEqual([2])
  })

  it('FE-4 三条 axios 请求通道（admin / products / portal users）：旧 token 迟到的 401 不清新 token，当前 token 的 401 仍清凭据', async () => {
    const cases = [
      { client: adminApiMod.default, key: 'admin_token', path: '/orders' },
      { client: adminProductsApiMod.default, key: 'admin_token', path: '/products' },
      { client: portalUsersApiMod.usersHttpClient, key: 'token', path: '/api/users/points/balance' }
    ]
    for (const { client, key, path } of cases) {
      localStorage.clear()
      localStorage.setItem(key, 'tokenA')
      await client.get(path, {
        adapter: async (cfg) => {
          localStorage.setItem(key, 'tokenB')
          throw { response: { status: 401, data: {} }, config: cfg }
        }
      }).catch(() => {})
      expect(localStorage.getItem(key), `${path} 旧 401 不得删掉新 token B`).toBe('tokenB')

      await client.get(path, {
        adapter: async (cfg) => {
          throw { response: { status: 401, data: {} }, config: cfg }
        }
      }).catch(() => {})
      expect(localStorage.getItem(key), `${path} 当前 token 的 401 应清掉失效凭据`).toBeNull()
    }
    await flushPromises()
  })

  it('FE-5 管理端离线刷新不主动登出；apiRequest 旧 token 401 不清新会话，当前 token 401 仍登出', async () => {
    localStorage.setItem('admin_token', 'adminA')
    localStorage.setItem('admin_info', JSON.stringify({ id: 1, username: 'admin' }))
    const { useAdminStore } = await import('../../src/admin/stores/admin.js')
    const store = useAdminStore()

    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockImplementationOnce(async () => {
        store.token = 'adminB'
        localStorage.setItem('admin_token', 'adminB')
        return { status: 401, json: async () => ({ message: 'unauthorized' }) }
      })
      .mockResolvedValueOnce({ status: 401, json: async () => ({ message: 'expired' }) })
    vi.stubGlobal('fetch', fetchMock)

    await store.validateToken()
    expect(localStorage.getItem('admin_token'), '离线/网络异常不得删除本地登录凭据').toBe('adminA')

    const staleRes = await store.apiRequest('/api/admin/orders')
    expect(staleRes.status).toBe(401)
    expect(localStorage.getItem('admin_token'), 'A 的迟到 401 不得清掉 B 的 token').toBe('adminB')

    await expect(store.apiRequest('/api/admin/orders')).rejects.toThrow()
    expect(localStorage.getItem('admin_token'), 'B 自己的 401 必须登出').toBeNull()
  })

  it('FE-6 合作方登出会调用服务端吊销接口并清本地会话', async () => {
    localStorage.setItem('partner_token', 'ptok123')
    localStorage.setItem('partner_profile', JSON.stringify({ id: 7, login: 'p7' }))
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true }) })
    vi.stubGlobal('fetch', fetchMock)
    const { usePartnerStore } = await import('../../src/partner/stores/partner.js')
    const store = usePartnerStore()
    store.logout()

    const urls = fetchMock.mock.calls.map(c => String(c[0]))
    expect(urls.some(u => u.includes('/api/partner/logout'))).toBe(true)
    expect(localStorage.getItem('partner_token')).toBeNull()
  })
})
