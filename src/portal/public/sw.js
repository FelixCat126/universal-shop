// CACHE_NAME 由 scripts/build/stamp-sw-cache.mjs 在 build:portal 之后
// 盖上构建时间戳（universal-shop-portal-v1-<buildId>）——
// 每次部署缓存名变化，activate 会清掉旧版本缓存，防止用户机器上
// 历史哈希资源无限累积（第 104 轮）。
const CACHE_NAME = 'universal-shop-portal-v1'

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  )
})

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
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached
        return fetch(request).then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone()
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {})
          }
          return res
        })
      })
    )
  }
})
