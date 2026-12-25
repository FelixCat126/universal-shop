import { createRouter, createWebHistory } from 'vue-router'
import { rememberScroll, restoreScroll, markRestored } from '../shared/scrollMemory.js'
import { usePartnerStore } from './stores/partner.js'
import i18n from './i18n/index.js'
import { createAuthStorageSync } from '../utils/authStorageSync.js'
import { createChunkRecovery, isBackgroundPrefetch, renderChunkFallback } from '../utils/chunkLoadRecovery.js'

const router = createRouter({
  history: createWebHistory('/partner/'),
  routes: [
    {
      path: '/login',
      name: 'PartnerLogin',
      component: () => import('./views/Login.vue'),
      meta: { public: true }
    },
    {
      path: '/shop',
      name: 'PartnerShop',
      component: () => import('./views/Shop.vue')
    },
    {
      path: '/addresses',
      name: 'PartnerAddresses',
      component: () => import('./views/Addresses.vue')
    },
    {
      path: '/orders',
      name: 'PartnerOrders',
      component: () => import('./views/Orders.vue')
    },
    {
      path: '/password',
      name: 'PartnerPassword',
      component: () => import('./views/Password.vue')
    },
    { path: '/', redirect: '/shop' },
    {
      // 不带 meta.public：未登录访问未知路径仍由守卫跳登录，已登录才显示 404
      path: '/:pathMatch(.*)*',
      name: 'PartnerNotFound',
      component: () => import('./views/NotFound.vue')
    }
  ]
})

const CHUNK_RELOAD_KEY = 'partner-chunk-reload'
const chunkRecovery = createChunkRecovery({
  storageKey: CHUNK_RELOAD_KEY,
  intervalMs: 60_000
})

function isChunkLoadError (error) {
  const msg = String((error && error.message) || error || '')
  return /dynamically imported module|module script failed|error loading chunk|vite:preloadError/i.test(msg)
}

function recoverChunk () {
  if (!chunkRecovery.tryReload()) {
    console.error('[partner-router] chunk 加载失败且节流窗口内已自动刷新过，展示手动重试兜底页')
    renderChunkFallback({
      message: i18n.global.t('common.loadFailed'),
      buttonText: i18n.global.t('common.retry')
    })
  }
}

router.onError((error) => {
  if (isChunkLoadError(error)) {
    recoverChunk()
  } else {
    console.error('[partner-router] navigation error:', error)
  }
})

// 导航成功即清除重载标记，避免影响后续正常的 chunk 失败重试
router.afterEach(() => {
  try {
    sessionStorage.removeItem(CHUNK_RELOAD_KEY)
  } catch {
    /* ignore */
  }
})

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    if (isBackgroundPrefetch()) return
    event.preventDefault()
    recoverChunk()
  })

  // 跨标签登录态同步（partner_token / partner_profile）：惰性取 store，避开模块加载早于 pinia 安装
  window.addEventListener('storage', createAuthStorageSync({
    store: () => usePartnerStore(),
    keys: ['partner_token', 'partner_profile'],
    loginPath: '/partner/login'
  }))
}

router.beforeEach((to, from, next) => {
  const store = usePartnerStore()
  if (!to.meta.public && !store.token) {
    next({ path: '/login', query: { redirect: to.fullPath } })
    return
  }
  if (to.name === 'PartnerLogin' && store.token) {
    next('/shop')
    return
  }
  /**
   * 强制改密：账号是运营用初始口令建的（CSV 批量导入 / 管理端重置），
   * 在换成自己的密码之前只能停在改密页 —— 服务端也会拦，这里是前端的第一道。
   */
  if (store.token && store.profile?.must_reset_password && to.name !== 'PartnerPassword') {
    next({ path: '/password' })
    return
  }
  next()
})

/**
 * 滚动位置记忆（第 42 轮）：列表页 → 详情页 → 返回时，位置回到离开前的地方。
 * 只对 meta.keepScroll 的路由生效（详情/结算页不恢复，用户要看到顶部）。
 */
router.beforeEach((to, from) => {
  if (from.meta && from.meta.keepScroll) {
    rememberScroll(from.fullPath, window.scrollY)
  }
  return true
})

router.afterEach((to) => {
  if (to.meta && to.meta.keepScroll) {
    // 先标记"刚恢复"，让列表页的无限滚动在恢复窗口内不要自动加载下一页
    markRestored()
    restoreScroll(to.fullPath)
  }
})

export default router
