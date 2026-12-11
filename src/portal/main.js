import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
import i18n, { ensureLocale } from './i18n'
import { registerMotionParallax } from './composables/useScrollParallax.js'
import './style.css'

// 门户端应用启动

const app = createApp(App)
const pinia = createPinia()

// 使用Pinia状态管理
app.use(pinia)

// 使用国际化
app.use(i18n)

// 使用路由
app.use(router)

/**
 * 动画指令**按需注册**，不装全局插件。
 *
 * @vueuse/motion 有 325KB 源码（比 vue 本身还大），全局注册会让**每个页面**都背上它 ——
 * 而实际只有 Home 与商品详情两个页面用到 v-motion。
 * 改成在这两个组件里局部 import（`import { vMotion } from '@vueuse/motion'`，
 * Vue 会把 setup 里的 vMotion 解析成模板里的 v-motion），
 * 动画库就跟着那两个路由的 chunk 走 —— 登录/购物车/结算/个人中心都不再为它买单。
 */
registerMotionParallax(app)

/**
 * 全局 v-observe-visibility 指令：IntersectionObserver 实现懒加载/入场动画
 *
 * 用法：
 *   <div v-observe-visibility="onVisible" />  // 进入视口触发
 *   <div v-observe-visibility.once="onVisible" />  // 只触发一次
 *
 * 默认行为：添加 is-visible class，配合 CSS 使用
 * 0 依赖，浏览器原生 IntersectionObserver。
 */
const observeVisibilityDirective = {
  mounted (el, binding) {
    const once = binding.modifiers.once
    const callback = typeof binding.value === 'function' ? binding.value : null

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            if (callback) callback(entry)
            else el.classList.add('is-visible')
            if (once) io.disconnect()
          }
        }
      },
      { threshold: 0.1, rootMargin: '0px 0px -40px 0px' }
    )
    io.observe(el)
    el.__io__ = io
  },
  unmounted (el) {
    if (el.__io__) {
      el.__io__.disconnect()
      delete el.__io__
    }
  }
}
app.directive('observe-visibility', observeVisibilityDirective)

/**
 * 前端错误兜底：发新版后浏览器仍缓存旧 index.html，引用已不存在的旧 chunk，
 * 路由懒加载/预加载动态 import 会失败。检测到后整页刷新拉取新资源；
 * sessionStorage 记录上次刷新时间，10 秒内最多刷新一次，防止刷新循环。
 */
const CHUNK_RELOAD_KEY = 'portal:last-chunk-reload'

const isChunkLoadError = (err) => {
  const msg = String(err?.message || err || '')
  return /dynamically imported module|Importing a module script failed|error loading/i.test(msg)
}

const CHUNK_RELOAD_INTERVAL = 60 * 1000
let chunkReloadAttempted = false

/**
 * chunk 加载失败时刷新一次拿新版本。
 * 内存标记 + sessionStorage 时间戳双重节流：
 * chunk 真的缺失时反复刷新只会白屏闪屏，必须挡住。
 */
const reloadForStaleChunk = () => {
  if (chunkReloadAttempted) return
  chunkReloadAttempted = true
  try {
    const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0)
    if (last && Date.now() - last < CHUNK_RELOAD_INTERVAL) return
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()))
  } catch (e) {
    // sessionStorage 不可用（隐私模式等）时仅靠内存标记兜底
  }
  window.location.reload()
}

router.onError((err) => {
  if (!isChunkLoadError(err)) return
  reloadForStaleChunk()
})

// Vite 预加载失败同样走节流刷新兜底：
// 无节流的 reload 在 chunk 真的缺失时会无限刷新（白屏 + 页面不停闪）。
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault()
  reloadForStaleChunk()
})

/**
 * 语言包**先加载再挂载**（与 partner / admin 同一套做法，第 78 轮补齐）。
 *
 * ## 为什么门户以前不一样（后果是什么）
 *
 * `createI18n` 的初始 locale 直接取 localStorage，
 * 但 `messages` 里**只有 zh-CN** —— 于是：
 *
 *   1. 首帧渲染时 locale 已经是 'th-TH'，可 th-TH 的语言包还在下载
 *      → vue-i18n 回退到 zh-CN → **首帧必然是中文**
 *   2. 语言包到位后 App.vue 执行 `locale.value = savedLanguage`
 *      —— 那是**同值赋值**，Vue 的响应式**不触发** → 部分文案停在中文
 *      → 首屏出现「หน้าแรก（泰文）+ 登录/注册/用户协议（中文）」的混语
 *
 * partner / admin 早就是「先 ensureLocale 再 mount」，所以只有门户犯这个毛病。
 *
 * 现在：语言包在挂载前就位 → **首帧就是用户上次选的语言**；
 * 且 locale 是在 createI18n 之后**真的改过一次**（zh-CN → 目标语言），
 * 响应式正常触发，不会再有"一半一半"。
 */
ensureLocale(i18n.global.locale.value).finally(() => {
  app.mount('#app')
})

if (import.meta.env.PROD && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/portal/sw.js').catch(() => {})
  })
}

// 应用已挂载到DOM
