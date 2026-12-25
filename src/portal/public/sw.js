// CACHE_NAME 由 scripts/build/stamp-sw-cache.mjs 在 build:portal 之后
// 盖上构建时间戳（universal-shop-portal-v1-<buildId>）——
// 每次部署缓存名变化，activate 会清掉旧版本缓存，防止用户机器上
// 历史哈希资源无限累积（第 104 轮）。
const CACHE_NAME = 'universal-shop-portal-v1'
const CACHE_LIMIT = 128

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      // 只清理本门户自己的旧版本缓存，绝不动同源其它应用（admin/partner）的 CacheStorage
      Promise.all(
        keys
          .filter((k) => k.startsWith('universal-shop-portal-') && k !== CACHE_NAME)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  )
})

async function trimCache (cache) {
  const keys = await cache.keys()
  const excess = keys.length - CACHE_LIMIT
  if (excess <= 0) return
  // Cache.keys() 按插入顺序返回；内容哈希资源只淘汰最旧的一批
  await Promise.all(keys.slice(0, excess).map((key) => cache.delete(key)))
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  // API 与上传动态资源绝不走 SW 缓存，避免业务数据/库存陈旧
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/uploads/')) {
    return
  }

  // 仅缓存同源静态资源（JS/CSS/字体/图标）
  if (url.origin === self.location.origin && url.pathname.startsWith('/portal/assets/')) {
    // 文件名已经带内容哈希，query 不参与资源身份，避免 ?v= 等参数重复占缓存
    const cacheKey = `${url.origin}${url.pathname}`
    const cachePromise = caches.open(CACHE_NAME)
    let cacheWrite = Promise.resolve()
    const responsePromise = (async () => {
      const cache = await cachePromise
      const cached = await cache.match(cacheKey)
      if (cached) return cached

      const res = await fetch(request)
      if (res && res.status === 200) {
        // clone 必须在返回响应前完成；写入和裁剪由 waitUntil 等待，不阻塞首屏响应
        cacheWrite = cache.put(cacheKey, res.clone())
          .then(() => trimCache(cache))
          .catch(() => {})
      }
      return res
    })()

    event.respondWith(responsePromise)
    // 响应结束后仍让 fetch 事件存活，直到 put + trim 完成，避免写入被中途终止
    event.waitUntil(responsePromise.then(() => cacheWrite).catch(() => {}))
  }
})
