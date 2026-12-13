/**
 * SW 缓存版本戳（第 104 轮）
 * ==========================
 *
 * ## 为什么要有
 *
 * Service Worker 对 `/portal/assets/*` 做 cache-first（文件名带内容哈希，
 * 资源本身不会陈旧），但 `CACHE_NAME` 原来写死 `v1` ——
 * 每次部署的历史哈希资源都留在用户机器上（每次约 300KB，只增不减）。
 *
 * activate 里已有「删除 !== 当前缓存名」的清理逻辑，
 * 所以只要缓存名**随部署变**，旧缓存自动清掉。
 *
 * ## 用例
 *
 *   SWC-1 裸 v1 会被盖上构建戳
 *   SWC-2 已盖章的文件能**重复盖章**（重构建必须能更新戳）
 *   SWC-3 结构变了（找不到常量）→ 原样返回，由 CLI 以非零退出报错
 *   SWC-4 build:portal 已接线（脚本必须在 vite build 之后跑）
 *   SWC-5~8 query 归一、事件生命周期、容量上限与旧缓存激活清理
 */
import { describe, it, expect, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { stampSwCache } from '../../scripts/build/stamp-sw-cache.mjs'

const ROOT = path.resolve(__dirname, '../..')
const CURRENT_CACHE = 'universal-shop-portal-v1'

function deferred () {
  let resolve
  const promise = new Promise(r => { resolve = r })
  return { promise, resolve }
}

function createCache () {
  const store = new Map()
  const keyOf = key => typeof key === 'string' ? key : key.url
  return {
    store,
    async match (key) { return store.get(keyOf(key)) },
    async put (key, response) { store.set(keyOf(key), response) },
    async keys () { return [...store.keys()].map(key => new Request(key)) },
    async delete (key) { return store.delete(keyOf(key)) }
  }
}

function createServiceWorker () {
  const source = fs.readFileSync(path.join(ROOT, 'src/portal/public/sw.js'), 'utf8')
  const listeners = {}
  const cacheMap = new Map()
  const getCache = name => {
    if (!cacheMap.has(name)) cacheMap.set(name, createCache())
    return cacheMap.get(name)
  }
  const claim = vi.fn(async () => {})
  const fetchMock = vi.fn(async request => new Response(`body:${request.url}`, { status: 200 }))
  const caches = {
    open: async name => getCache(name),
    keys: async () => [...cacheMap.keys()],
    delete: async name => cacheMap.delete(name)
  }
  const self = {
    location: new URL('https://shop.test/portal/'),
    clients: { claim },
    skipWaiting: vi.fn(),
    addEventListener (type, listener) { listeners[type] = listener }
  }

  vm.runInNewContext(source, { self, caches, fetch: fetchMock, URL, Request, Response })

  function dispatchFetch (pathname) {
    let responsePromise
    let lifetimePromise
    const event = {
      request: new Request(`https://shop.test${pathname}`),
      respondWith (promise) { responsePromise = Promise.resolve(promise) },
      waitUntil (promise) { lifetimePromise = Promise.resolve(promise) }
    }
    listeners.fetch(event)
    return { response: responsePromise, lifetime: lifetimePromise }
  }

  async function dispatchActivate () {
    let lifetime
    listeners.activate({ waitUntil (promise) { lifetime = Promise.resolve(promise) } })
    await lifetime
  }

  return {
    claim,
    dispatchActivate,
    dispatchFetch,
    fetchMock,
    getCache,
    hasCache: name => cacheMap.has(name)
  }
}

describe('SW 缓存版本戳', () => {
  it('SWC-1 裸 v1 → 盖上构建戳', () => {
    const out = stampSwCache("const CACHE_NAME = 'universal-shop-portal-v1'", 1733913600000)
    expect(out).toContain("universal-shop-portal-v1-1733913600000")
  })

  it('SWC-2 已盖章的文件可重复盖章（重构建必须能更新戳）', () => {
    const stamped = "const CACHE_NAME = 'universal-shop-portal-v1-1733913600000'"
    const out = stampSwCache(stamped, 1797004000000)
    expect(out).toContain("universal-shop-portal-v1-1797004000000")
    expect(out).not.toContain('1733913600000')
  })

  it('SWC-3 结构变了 → 原样返回（CLI 端以非零退出报错）', () => {
    expect(stampSwCache('const OTHER = 1', 123)).toBe('const OTHER = 1')
  })

  it('SWC-4 build:portal 已接线盖章脚本', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
    expect(
      pkg.scripts['build:portal'],
      'build:portal 必须在 vite build 之后跑盖章脚本，否则 SW 缓存退回写死 v1（无限增长）'
    ).toContain('stamp-sw-cache.mjs')
  })
})

describe('SW asset 缓存行为', () => {
  it('SWC-5 内容哈希 asset 忽略 query，最新写入的响应可以命中', async () => {
    const sw = createServiceWorker()
    const first = sw.dispatchFetch('/portal/assets/app-a1b2c3.js?build=old')
    const networkResponse = await first.response
    await first.lifetime
    expect(networkResponse.status).toBe(200)

    const second = sw.dispatchFetch('/portal/assets/app-a1b2c3.js?build=new')
    const cached = await second.response
    await second.lifetime

    expect(await cached.text()).toBe('body:https://shop.test/portal/assets/app-a1b2c3.js?build=old')
    expect(sw.fetchMock).toHaveBeenCalledTimes(1)
    expect(sw.getCache(CURRENT_CACHE).store.has('https://shop.test/portal/assets/app-a1b2c3.js')).toBe(true)
    expect([...sw.getCache(CURRENT_CACHE).store.keys()].some(key => key.includes('?'))).toBe(false)
  })

  it('SWC-6 put 与 trim 都纳入 fetch waitUntil', async () => {
    const sw = createServiceWorker()
    const cache = sw.getCache(CURRENT_CACHE)
    for (let i = 0; i < 128; i++) {
      cache.store.set(`https://shop.test/portal/assets/old-${i}.js`, new Response('old'))
    }

    const putGate = deferred()
    const putEntered = deferred()
    const deleteGate = deferred()
    const deleteEntered = deferred()
    const originalPut = cache.put
    const originalDelete = cache.delete
    cache.put = async (...args) => {
      putEntered.resolve()
      await putGate.promise
      return originalPut(...args)
    }
    cache.delete = async (...args) => {
      deleteEntered.resolve()
      await deleteGate.promise
      return originalDelete(...args)
    }

    const event = sw.dispatchFetch('/portal/assets/newest.js')
    let lifetimeDone = false
    event.lifetime.then(() => { lifetimeDone = true })
    await putEntered.promise
    expect(lifetimeDone).toBe(false)

    putGate.resolve()
    await deleteEntered.promise
    expect(lifetimeDone, '裁剪尚未完成时 waitUntil 不能提前结束').toBe(false)

    deleteGate.resolve()
    await event.lifetime
    expect((await event.response).status).toBe(200)
    expect(cache.store.size).toBe(128)
    expect(cache.store.has('https://shop.test/portal/assets/newest.js')).toBe(true)
  })

  it('SWC-7 当前版本最多保留 128 个 asset，最新资源不被裁掉', async () => {
    const sw = createServiceWorker()
    for (let i = 0; i < 130; i++) {
      const event = sw.dispatchFetch(`/portal/assets/chunk-${i}.js`)
      await event.response
      await event.lifetime
    }

    const cache = sw.getCache(CURRENT_CACHE)
    expect(cache.store.size).toBe(128)
    expect(cache.store.has('https://shop.test/portal/assets/chunk-0.js')).toBe(false)
    expect(cache.store.has('https://shop.test/portal/assets/chunk-1.js')).toBe(false)
    expect(cache.store.has('https://shop.test/portal/assets/chunk-129.js')).toBe(true)

    const latest = sw.dispatchFetch('/portal/assets/chunk-129.js?ignored=1')
    expect((await latest.response).status).toBe(200)
    await latest.lifetime
    expect(sw.fetchMock, '第 131 次请求应命中最新缓存，不再回源').toHaveBeenCalledTimes(130)
  })

  it('SWC-8 activate 仍删除旧版本并保留当前版本', async () => {
    const sw = createServiceWorker()
    sw.getCache(CURRENT_CACHE)
    sw.getCache('universal-shop-portal-v1-1720000000000')

    expect(sw.hasCache(CURRENT_CACHE)).toBe(true)
    expect(sw.hasCache('universal-shop-portal-v1-1720000000000')).toBe(true)
    await sw.dispatchActivate()

    expect(sw.hasCache(CURRENT_CACHE)).toBe(true)
    expect(sw.hasCache('universal-shop-portal-v1-1720000000000')).toBe(false)
    expect(sw.fetchMock).not.toHaveBeenCalled()
    expect(sw.claim).toHaveBeenCalledTimes(1)
  })
})
