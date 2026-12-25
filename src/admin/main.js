import { createApp } from 'vue'
// Element Plus 样式改为**按需引入**（vite.admin.config.js 的 Components 插件）：
// 整包 CSS 有 350KB 且是渲染阻塞的，登录页用不到那么多。
// JS API（ElMessage 等）的样式由各使用处显式 import。
import { createPinia } from 'pinia'

import router from './router'
import { fetchAndApplyCurrencyUnit } from '../utils/currencyI18n.js'
import App from './App.vue'
import './styles/admin-ui-overrides.css'

// i18n 实例（语言包按需加载，见 src/admin/i18n/index.js）
import i18n, { ensureLocale } from './i18n/index.js'
import { reportFatalError } from '../utils/fatalError.js'
import { useAdminStore } from './stores/admin.js'
import { createAuthStorageSync } from '../utils/authStorageSync.js'
import { createChunkRecovery, isBackgroundPrefetch, renderChunkFallback } from '../utils/chunkLoadRecovery.js'

const app = createApp(App)

// 未捕获的组件错误：收进兜底页，别让用户对着白屏
app.config.errorHandler = (err, instance, info) => {
  reportFatalError(err, info)
}

// 注册所有Element Plus图标
// 图标不再全局注册：每个 .vue 都已按需 import 自己用到的图标，
// 全局注册会把 290 个图标全打进首屏包（见 vite.admin.config.js 的按需引入说明）。
// Element Plus 组件本身由 unplugin-vue-components 自动按需引入。

// 发版后旧页面持有的 chunk 哈希已失效，动态 import 会失败：自动刷新拉取新资源
// sessionStorage 时间戳节流（60s 内最多刷一次），防止部署异常时无限刷新循环
const CHUNK_RELOAD_KEY = 'admin-chunk-reload-at'
const CHUNK_RELOAD_INTERVAL = 60 * 1000
const chunkRecovery = createChunkRecovery({
  storageKey: CHUNK_RELOAD_KEY,
  intervalMs: CHUNK_RELOAD_INTERVAL
})

const recoverStaleChunk = () => {
  if (!chunkRecovery.tryReload()) {
    renderChunkFallback({
      message: i18n.global.t('common.error'),
      buttonText: i18n.global.t('common.refresh')
    })
  }
}

const isChunkLoadError = (error) =>
  /dynamically imported module|importing a module script failed|failed to fetch/i.test(error?.message || '')

router.onError((error) => {
  if (isChunkLoadError(error)) {
    recoverStaleChunk()
    return
  }
  console.error('路由错误:', error)
})

window.addEventListener('vite:preloadError', (event) => {
  if (isBackgroundPrefetch()) return
  event.preventDefault()
  recoverStaleChunk()
})

const pinia = createPinia()
app.use(pinia)
// Element Plus 不再整包 app.use —— 组件由 unplugin-vue-components 自动按需引入
app.use(i18n)
app.use(router)

const adminBase = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '')
window.addEventListener('storage', createAuthStorageSync({
  store: useAdminStore(pinia),
  keys: ['admin_token', 'admin_info'],
  loginPath: `${adminBase}/login`
}))

fetchAndApplyCurrencyUnit(i18n, '').finally(() => {
  // 语言包按需加载：首屏要用哪种语言就先把它拉下来（默认中文已在首屏包里，零等待）
  ensureLocale(i18n.global.locale.value).finally(() => {
    app.mount('#app')
  })
})