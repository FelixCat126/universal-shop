<template>
  <div id="app" class="min-h-screen bg-[#f6f8fb] text-slate-900">
    <!-- 致命错误兜底：组件抛错时别白屏，给一句说明 + 重试 -->
    <div
      v-if="fatalError"
      class="fixed inset-0 z-[100] bg-white/95 backdrop-blur flex flex-col items-center justify-center gap-4 px-6 text-center"
      role="alert"
    >
      <svg class="h-14 w-14 text-red-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
      </svg>
      <h2 class="text-lg font-semibold text-gray-900">{{ t('common.somethingWentWrong') }}</h2>
      <p class="text-sm text-gray-500 max-w-md">{{ t('common.tryAgainHint') }}</p>
      <p v-if="fatalError.message" class="text-xs text-gray-400 max-w-md break-words font-mono">{{ fatalError.message }}</p>
      <pre v-if="fatalError.stack" class="text-[10px] text-gray-300 max-w-md max-h-24 overflow-auto whitespace-pre-wrap break-words text-left">{{ fatalError.stack }}</pre>
      <button
        type="button"
        class="mt-2 px-5 py-2.5 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
        @click="reloadPage"
      >
        {{ t('common.reload') }}
      </button>
    </div>
    <!-- 断网提示：弱网/离线时提醒用户，避免操作无反馈 -->
    <div
      v-if="isOffline"
      class="bg-red-50 border-b border-red-200 px-4 py-2 text-center text-xs font-medium text-red-700"
      role="status"
      aria-live="polite"
    >
      {{ t('common.networkUnstable') }}
    </div>
    <!-- 需要设置密码：横幅提示（不打断当前流程） -->
    <div
      v-if="userStore.mustResetPassword"
      class="bg-amber-50 border-b border-amber-200 px-4 py-2.5 flex flex-wrap items-center gap-2 justify-between"
      role="alert"
    >
      <span class="text-sm text-amber-900">{{ t('profile.passwordChangeNotice') }}</span>
      <button
        type="button"
        class="px-3 py-1.5 rounded-md bg-amber-600 text-white text-xs font-medium hover:bg-amber-700"
        @click="goSetPassword"
      >
        {{ t('profile.changePassword') }}
      </button>
    </div>

    <!-- 顶部导航栏（滚动时 backdrop-blur 渐变） -->
    <header
      class="sticky top-0 z-40 border-b border-slate-200/70 bg-white/80 backdrop-blur-xl transition-shadow duration-300"
      :class="{ 'shadow-sm': hasScrolled }"
    >
      <div class="mx-auto max-w-7xl px-3 sm:px-6 lg:px-8">
        <div class="flex h-16 min-w-0 items-center justify-between gap-2 sm:h-20 sm:gap-4">
          <!--
            品牌区（第 99 轮）：原来这里显示的是 `nav.home`（"首页"）——
            整个顶栏最显眼的位置写着"首页"，顾客**看不到店名**。
            现在显示站点名（与 <title> 后缀、og:site_name 同一个来源）。
            窄屏靠 truncate 兜底，不会把右侧按钮挤爆。
          -->
          <div class="min-w-0 flex-1">
            <router-link
              :to="{ name: 'Home' }"
              data-testid="brand"
              class="flex min-w-0 max-w-full items-center gap-2.5 rounded-xl px-1 py-1.5 text-slate-950 transition-colors hover:text-blue-700"
            >
              <span class="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-blue-600 text-white shadow-[0_4px_12px_rgba(37,99,235,0.22)] sm:h-10 sm:w-10">
                <ShoppingBagIcon class="h-5 w-5 sm:h-6 sm:w-6" aria-hidden="true" />
              </span>
              <span class="truncate text-base font-bold tracking-[-0.02em] sm:text-xl">{{ SITE.name }}</span>
            </router-link>
          </div>
          
          <!-- 右侧操作 -->
          <div class="flex min-w-0 shrink-0 items-center gap-1 sm:gap-3">
            <!--
              语言 + 币种：sm+ 留在顶栏，**移动端下沉到页脚**。
              原因（实测 390px 视口）：顶栏右区本来就占 306px，
              再加上触控热区提到 44px（购物车图标 +8px），
              已登录态还有「个人中心 + 退出」两个按钮 → 总宽会溢出容器约 13px。
              移动端把这两个次要设置放到页脚，顶栏只留导航与账号操作。
            -->
            <div class="hidden sm:flex flex-nowrap items-center gap-1 sm:gap-2">
              <span class="text-xs text-gray-500 whitespace-nowrap hidden lg:inline">{{ t('language.label') }}</span>
              <select
                v-model="currentLanguage"
                data-testid="language-select"
                @change="changeLanguage($event.target.value)"
                class="portal-lang-select rounded-lg border-slate-200 bg-white/80 text-slate-600 shadow-sm focus:border-blue-500 focus:ring-blue-500"
              >
                <option value="zh-CN">{{ t('language.chinese') }}</option>
                <option value="th-TH">{{ t('language.thai') }}</option>
                <option value="en-US">{{ t('language.english') }}</option>
              </select>

              <span class="text-xs text-gray-500 whitespace-nowrap hidden lg:inline">{{ t('exchangeDisplay.currency') }}</span>
              <select 
                :value="portalCurrency.selectedCode"
                class="portal-currency-select rounded-lg border-slate-200 bg-white/80 tabular-nums text-slate-600 shadow-sm focus:border-blue-500 focus:ring-blue-500"
                @change="onCurrencyChange($event.target.value)"
              >
                <option
                  v-for="opt in portalCurrency.options"
                  :key="opt.code"
                  :value="opt.code"
                >
                  {{ opt.label }}
                </option>
              </select>
            </div>
            
            <!-- 用户操作 -->
            <div class="flex items-center gap-1 sm:gap-2 shrink-0">
              <!--
                通知铃铛（第 54 轮）

                之前订单发货、售后结论、积分到账，用户**完全不知情** ——
                只能自己反复刷订单页。现在顶栏常驻一个铃铛 + 未读角标。

                仅登录后显示（通知是**个人**的）。
                点击直接进通知页 —— 移动端顶栏已经很挤，不做下拉面板。
              -->
              <router-link
                v-if="userStore.isAuthenticated"
                to="/notifications"
                class="relative inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-600 transition-colors hover:bg-slate-100 hover:text-blue-600 sm:h-10 sm:w-10"
                :aria-label="t('notifications.title')"
              >
                <BellIcon class="h-5 w-5" aria-hidden="true" />
                <span
                  v-if="unreadCount > 0"
                  class="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 bg-red-500 text-white text-[10px] rounded-full flex items-center justify-center"
                  aria-hidden="true"
                >{{ unreadCount > 99 ? '99+' : unreadCount }}</span>
              </router-link>

              <!-- 购物车 -->
              <router-link
                to="/cart"
                :aria-label="t('nav.cart')"
                class="relative inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 shadow-sm transition-colors hover:border-blue-200 hover:bg-blue-50 hover:text-blue-600 sm:h-10 sm:w-10"
              >
                <ShoppingCartIcon class="h-5 w-5 sm:h-6 sm:w-6" aria-hidden="true" />
                <span
                  v-if="cartStore.itemCount > 0"
                  class="absolute -right-1.5 -top-1.5 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full border-2 border-white bg-blue-600 px-1 text-[10px] font-bold leading-none text-white"
                >
                  {{ cartStore.itemCount }}
                </span>
              </router-link>
              
              <!-- 根据登录状态显示不同按钮 -->
              <template v-if="userStore.isAuthenticated">
                <router-link
                  to="/profile"
                  class="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 shadow-sm transition-colors hover:bg-slate-50 sm:min-h-0 sm:px-3 sm:text-sm"
                >
                  {{ t('nav.profile') }}
                </router-link>
                <button
                  type="button"
                  @click="handleLogout"
                  class="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-xl px-2.5 py-2 text-xs font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 sm:min-h-0 sm:px-3 sm:text-sm"
                >
                  {{ t('nav.logout') }}
                </button>
              </template>
              
              <template v-else>
                <router-link
                  to="/login"
                  class="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-xl px-2.5 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 sm:min-h-0 sm:px-3 sm:text-sm"
                >
                  {{ t('nav.login') }}
                </router-link>
                <router-link
                  to="/register"
                  class="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 sm:min-h-0 sm:px-4 sm:text-sm"
                >
                  {{ t('nav.register') }}
                </router-link>
              </template>
            </div>
          </div>
        </div>
      </div>
    </header>
    
    <!--
      路由视图：**无空档**的页面切换。

      原来用 `mode="out-in"` + 位移缩放动画（spring-page）：
        旧页向上缩小淡出 → 旧元素移除 → 新页从下方弹上来
      中间既没有旧页也没有新页（空白帧），加上位移/缩放本身，
      人眼读到的就是"页面在跳 / 在刷新"。

      现在：
        - 去掉 out-in → 新旧**同时在场**，新页在上层盖住旧页 → 永不空白
        - 只做 opacity（不做位移/缩放）→ 不再"跳"
        - 离开元素 absolute 定位 → 不占文档流 → 页面高度不因切换而塌
    -->
    <div class="route-stage">
      <router-view v-slot="{ Component, route }">
        <Transition name="page-fade">
          <!--
            第 64 轮：**class 挂在包裹层上**，不挂在路由组件上。

            为什么：Vue 的"属性透传"只在组件**单根**时自动生效。
            详情页有多个根（页头 / 加载中 / 有商品 / 没找到 / 相关推荐 /
            图片模态框 / 消息提示），于是 `class="page-shell"` **落不到页面上** ——
            连带 `.page-shell { background-color; min-height: 60vh }` 也没生效
            （页面少了一层底色与最小高度）。

            挂到包裹层上就与"页面是几根"无关了 ✓
            （key 挪到包裹层，路由切换的进出场动画照旧）。
          -->
          <div :key="route.path" class="page-shell">
            <component :is="Component" />
          </div>
        </Transition>
      </router-view>
    </div>

    <footer class="border-t border-slate-200/70 bg-white/80 py-4 text-center text-xs text-slate-500 sm:py-6">
      <!--
        移动端专属：语言 / 币种切换（桌面在顶栏，移动端下沉到这里 ——
        顶栏在 390px 下放不下，见上方顶栏注释）。
        保留完整入口，不能因为「藏起来」而让功能消失。
      -->
      <div class="sm:hidden mb-3 flex items-center justify-center gap-2">
        <select
          v-model="currentLanguage"
          data-testid="language-select"
          @change="changeLanguage($event.target.value)"
          :aria-label="t('language.label')"
          class="portal-lang-select rounded-lg border-slate-200 bg-white/80 text-slate-600 shadow-sm focus:border-blue-500 focus:ring-blue-500"
        >
          <option value="zh-CN">{{ t('language.chinese') }}</option>
          <option value="th-TH">{{ t('language.thai') }}</option>
          <option value="en-US">{{ t('language.english') }}</option>
        </select>
        <select
          :value="portalCurrency.selectedCode"
          :aria-label="t('exchangeDisplay.currency')"
          class="portal-currency-select rounded-lg border-slate-200 bg-white/80 tabular-nums text-slate-600 shadow-sm focus:border-blue-500 focus:ring-blue-500"
          @change="onCurrencyChange($event.target.value)"
        >
          <option
            v-for="opt in portalCurrency.options"
            :key="opt.code"
            :value="opt.code"
          >
            {{ opt.label }}
          </option>
        </select>
      </div>

      <!-- 链接加 min-h-[44px] 扩大触控热区（移动端易点），视觉尺寸不变 -->
      <div class="flex justify-center gap-1 sm:gap-4">
        <!--
          「全部商品」入口（第 68 轮）：列表页是可分享、可被抓取的 URL，
          光有首页那一个入口，对搜索引擎和对"把某个分类发给别人"的运营都不够。
        -->
        <router-link to="/products" class="inline-flex items-center min-h-[44px] px-2 hover:text-blue-600">{{ t('nav.allProducts') }}</router-link>
        <span aria-hidden="true" class="self-center">·</span>
        <router-link to="/terms" class="inline-flex items-center min-h-[44px] px-2 hover:text-blue-600">{{ t('legal.termsLink') }}</router-link>
        <span aria-hidden="true" class="self-center">·</span>
        <router-link to="/privacy" class="inline-flex items-center min-h-[44px] px-2 hover:text-blue-600">{{ t('legal.privacyLink') }}</router-link>
        <span aria-hidden="true" class="self-center">·</span>
        <router-link to="/returns" class="inline-flex items-center min-h-[44px] px-2 hover:text-blue-600">{{ t('legal.returnsLink') }}</router-link>
      </div>
    </footer>
    
    <!-- Toast 提示容器 -->
    <ToastContainer />

    <!-- Cookie / 本地存储告知横幅（第 54 轮） -->
    <CookieBanner />
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted, watch, onErrorCaptured } from 'vue'
import { BellIcon, ShoppingBagIcon, ShoppingCartIcon } from '@heroicons/vue/24/outline'
import { useI18n } from 'vue-i18n'
import { syncDocumentLang } from '../utils/htmlLang.js'
import { useRoute, useRouter } from 'vue-router'
import { fatalError, reportFatalError } from '../utils/fatalError.js'
import { useRoutePrefetch } from '../utils/routePrefetch.js'
import { useCartStore } from './stores/cart.js'
import { notificationAPI } from './api/notifications.js'
import { useUserStore } from './stores/user.js'
import ToastContainer from './components/ui/Toast/ToastContainer.vue'
import { useToast } from './composables/useToast.js'
import CookieBanner from './components/CookieBanner.vue'
import i18n from './i18n'
import { fetchAndApplyCurrencyUnit } from '../utils/currencyI18n.js'
import { setPageSeo, SITE } from './utils/seo.js'
import { ensureLocale, setAppLocale, resolveLocale } from './i18n/index.js'
import { usePortalCurrencyStore } from './stores/portalCurrency.js'

// 门户端主应用组件已加载

// 国际化
const { locale, t } = useI18n()
const route = useRoute()
const router = useRouter()
// 路由 chunk 预取：鼠标移到链接上就把该页代码下载好，切换时不再白屏
useRoutePrefetch(router)

// 状态管理
const cartStore = useCartStore()
const userStore = useUserStore()
const { showToast } = useToast()

/**
 * 未读通知数（第 54 轮）：顶栏铃铛的角标。
 *
 * 拉取时机：登录后 + 每 60 秒（页面可见时才拉）。
 * 不用轮询通知列表本身 —— 角标只要一个数字，走轻量的 /unread-count。
 */
const unreadCount = ref(0)
let unreadTimer = null
let unreadSeq = 0

async function loadUnreadCount () {
  const seq = ++unreadSeq
  if (!userStore.isLoggedIn) {
    unreadCount.value = 0
    return
  }
  try {
    const res = await notificationAPI.unreadCount()
    if (seq !== unreadSeq) return
    unreadCount.value = Number(res.data?.data?.unread) || 0
  } catch {
    // 角标拉不到不影响主流程（顶栏照常显示，只是没数字）
    if (seq === unreadSeq) unreadCount.value = 0
  }
}

const portalCurrency = usePortalCurrencyStore()
const isOffline = ref(typeof navigator !== 'undefined' ? !navigator.onLine : false)
const onOnline = () => { isOffline.value = false }
const onOffline = () => { isOffline.value = true }

// 响应式数据
const currentLanguage = computed({
  get: () => locale.value,
  set: (val) => {
    // 只认白名单里的语言码（第 78 轮：脏值会把整站语言带崩）
    const safe = resolveLocale(val, '')
    if (!safe) return
    // 语言包是按需加载的：切到未加载的语言前先把它拉下来，
    // 否则那一瞬间界面会显示成 fallback（中文）或裸 key
    setAppLocale(safe)
  }
})

/**
 * 致命错误兜底。
 *
 * 组件渲染抛错时 Vue 默认会把这块界面清空 → 用户看到的是**白屏**，
 * 既不知道出了什么事，也没法继续用。这里把它收住，渲染一个可操作的兜底页。
 */
onErrorCaptured((err, instance, info) => {
  reportFatalError(err, info)
  return false // 不再往上传，避免重复处理
})

function reloadPage () {
  window.location.reload()
}

// 顶栏滚动阴影
const hasScrolled = ref(false)
const onScroll = () => {
  hasScrolled.value = window.scrollY > 8
}

// 卸载时清理
onUnmounted(() => {
  window.removeEventListener('app:password-change-required', onPasswordChangeRequired)
  window.removeEventListener('scroll', onScroll)
  window.removeEventListener('online', onOnline)
  window.removeEventListener('offline', onOffline)
  window.removeEventListener('app:unread-count-refresh', loadUnreadCount)
  if (unreadTimer) {
    clearInterval(unreadTimer)
    unreadTimer = null
  }
})

// 更新页面标题
const updatePageTitle = () => {
  const routeName = route.name
  let titleKey = 'title.main'
  
  switch (routeName) {
  case 'Home':
    titleKey = 'title.home'
    break
  case 'Products':
    titleKey = 'title.products'
    break
  case 'Cart':
    titleKey = 'title.cart'
    break
  case 'Profile':
    titleKey = 'title.profile'
    break
  case 'Orders':
    titleKey = 'title.orders'
    break
  case 'ProductDetail':
    /**
       * 商品页的 title 由**商品数据**决定（商品名 + 价格），在 ProductDetail.vue
       * 数据加载完成后由 setPageSeo 写入。
       *
       * 这里**故意不覆盖**：原来这里落到 default 分支 → title 被改成
       * `title.main`（"您身边的购物优选专家"）→ **所有商品页共用同一个 title**，
       * 搜索引擎判定为重复页，且完全丢掉「商品名 + 价格」的长尾词流量。
       *
       * 但路由切走时仍要恢复默认标题 —— 否则从商品页跳到别的页会留着商品名。
       * 这里给一个通用占位（商品页真正的 title 会在数据到位后被覆盖）。
       */
    titleKey = 'title.productDetail'
    break
  default:
    titleKey = 'title.main'
  }

  // 路由 meta 里的 titleKey（第 8 轮：路由标题不再写死中文）
  // switch 里已覆盖的路由**优先**（保持既有 SEO 标题不变），
  // 其余路由（结算/注册/找回密码/审计…）用 route.* 的本地化标题。
  if (titleKey === 'title.main' && route.meta?.titleKey) {
    titleKey = route.meta.titleKey
  }

  /**
   * 标题统一走 `setPageSeo()`（第 86 轮 · L6）
   *
   * 原来这里写的是 `document.title = t(titleKey)`（**没有**站点名后缀），
   * 而 router 守卫 / NotFound / seo.js 三处各自写一遍、格式还不一样
   * （router 那句还紧跟着被这里的 watcher 覆盖 → 死代码）。
   * 现在**只有一个**入口写标题，格式统一成「标题 - Universal Shop」。
   */
  setPageSeo({ title: t(titleKey) })
}

// 切换语言：**不**动展示币种。
// 语言是给人看的，币种是钱的事 —— 用户手动选过就尊重他，没选过就跟随站点配置的结算币种。
//
// ⚠️ 第 78 轮修的真实事故：
//   以前模板写的是 `@change="changeLanguage"` —— 原生 `<select>` 的 change 事件
//   传给回调的是 **Event 对象**，不是选中的值 → `localStorage.language`
//   被写成 `'[object Event]'` → 之后每次打开站点语言都废掉（回退中文），
//   页面上却没有任何提示。
//   现在模板传的是 `$event.target.value`；这里再挡一层：**只接受白名单里的语言码**，
//   宁可这次不落盘，也不能把脏值写进去把整站语言机制带崩。
const changeLanguage = (val) => {
  const lang = resolveLocale(val, '')
  if (!lang) return
  localStorage.setItem('language', lang)

  window.dispatchEvent(new CustomEvent('language-changed', {
    detail: { language: lang }
  }))
}

const onCurrencyChange = (code) => {
  portalCurrency.setCurrency(code)
}

// 登出
const handleLogout = async () => {
  try {
    await userStore.logout()
    // 注意：购物车状态清理现在由watch监听器自动处理
    // 强制跳转到门户首页并刷新页面以确保状态重置（须带 /portal/ base，勿用 '/'）
    window.location.href = router.resolve({ name: 'Home' }).href
  } catch (error) {
    console.error('登出失败:', error)
    // 即使出错也要跳转到首页
    window.location.href = router.resolve({ name: 'Home' }).href
  }
}

// 监听路由变化，更新页面标题
watch(() => route.name, () => {
  updatePageTitle()
}, { immediate: true })

// 监听语言变化，更新页面标题 + <html lang>
watch(() => locale.value, () => {
  updatePageTitle()
  syncDocumentLang(locale.value)
})

/**
 * 购物车合并结果 → 告诉用户（第 8 轮）
 *
 * 以前 mergeGuestCartOnLogin() 的**返回值没人接**，失败只 console.error →
 * 用户完全不知道「有 N 个商品没合并进去」。
 *
 * 现在：
 *   · 全部成功     → 一句「购物车已合并」
 *   · 部分失败     → 说明**有几个没合并进去**，并给「重试」入口
 *                   （失败的商品仍留在 localStorage，重试只重试它们）
 *   · 全部失败     → 错误提示 + 「重试」
 */
const notifyMergeResult = (result) => {
  if (!result || !result.message) return

  const params = result.messageParams || {}
  const i18nKey = `cart.${result.message}`
  const text = t(i18nKey, params)
  /**
   * t() 未命中会**原样返回 key**（插值参数也一起丢了）。
   *
   * 原来这里回落成裸 key（'mergeFailed'）→ 用户在界面上看到的是
   * 一个机器标识，而不是一句话。
   * 现在：兜底到一句**固定的本地化文案**（命中时插值参数照常生效）。
   */
  const message = (text === i18nKey || text.startsWith('cart.'))
    ? t('cart.mergeFailed')
    : text

  if (result.success && !result.failedCount) {
    showToast(message, 'success')
    return
  }

  // 部分/全部失败 → 错误提示 + 重试（留够时间让用户点「重试」）
  showToast(message, 'error', 8000, {
    label: t('common.retry'),
    onClick: () => { runCartMerge() }
  })
}

/** 执行合并并把结果告诉用户（登录监听与「重试」按钮共用） */
const runCartMerge = async () => {
  try {
    const result = await cartStore.mergeGuestCartOnLogin()
    notifyMergeResult(result)
    return result
  } catch (error) {
    console.error('❌ 购物车合并失败:', error)
    showToast(t('cart.mergeFailed'), 'error', 8000, {
      label: t('common.retry'),
      onClick: () => { runCartMerge() }
    })
    return null
  }
}

// 监听用户登录状态变化，处理购物车合并
watch(() => userStore.isLoggedIn, async (newValue, oldValue) => {
  // 从未登录变为已登录：合并游客购物车
  if (!oldValue && newValue) {
    await runCartMerge()
    // 登录后拉一次未读通知数（第 54 轮）
    loadUnreadCount()
  }

  // 从已登录变为未登录：清理购物车状态
  if (oldValue && !newValue) {
    try {
      cartStore.clearGuestCartOnLogout()
    } catch (error) {
      console.error('❌ 购物车清理失败:', error)
    }
  }
})

/**
 * 首次登录必须改密 → 直接把人送到改密弹窗。
 *
 * 账号来源：游客自动注册、运营批量导入客户 —— 密码都是系统随机生成的，
 * 用户自己都不知道。不引导他改密，他就一直用着一个自己都不知道的密码。
 * 标志位 must_reset_password 一直存在，但**前端从来没读过它**。
 */
/**
 * 服务端在账号级操作上返回 PASSWORD_CHANGE_REQUIRED → 直接把改密弹窗叫出来。
 * （横幅只是提示；真正被拦住的时候要把用户送到能解决的地方。）
 */
const onPasswordChangeRequired = () => {
  if (route.query.force === 'password') return
  router.push({ path: '/profile', query: { tab: 'profile', force: 'password' } })
}

/**
 * 需要改密 → 顶部横幅提示 + 一个按钮。
 *
 * 为什么**不自动跳转**：
 *   登录后往往紧接着有应用自己的导航（游客下单完 → /profile?tab=orders 看订单）。
 *   自动跳转会跟它**抢路由**，把用户从"刚下的订单"拽走 ——
 *   那个 E2E 就是这么被我的自动跳转打断的（实测：下单后被带到改密页）。
 *   横幅不打断任何流程，安全提示也不丢（账号的密码是系统随机生成的，
 *   运营和用户都不知道；不设的话这个账号等于没有密码保护）。
 */
const goSetPassword = () => {
  router.push({ path: '/profile', query: { tab: 'profile', force: 'password' } })
}

/**
 * 切换账号：登录用户 id 变化（而不是登出再登录）时，
 * 上一个账号的服务端购物车行会残留在 store 里 ——
 * 新账号能看到别人的商品名/价格，改数量时还会用新 token 去改旧行 id。
 * 这里在用户 id 变化时重置购物车并重新拉取当前账号的购物车。
 */
watch(() => userStore.user?.id, async (newId, oldId) => {
  if (!newId || !oldId || newId === oldId) return
  try {
    await cartStore.resetForAccountSwitch()
  } catch (error) {
    console.error('❌ 切换账号后购物车重置失败:', error)
  }
})

// 初始化
onMounted(async () => {
  /**
   * 未读通知轮询（第 54 轮）：每 60 秒拉一次角标数字。
   *
   * 页面不可见时跳过（省流量，也避免后台标签页空转）。
   */
  loadUnreadCount()
  unreadTimer = setInterval(() => {
    if (document.visibilityState === 'visible') loadUnreadCount()
  }, 60_000)

  window.addEventListener('app:password-change-required', onPasswordChangeRequired)
  window.addEventListener('online', onOnline)
  window.addEventListener('offline', onOffline)
  window.addEventListener('app:unread-count-refresh', loadUnreadCount)
  // 顶栏滚动监听
  window.addEventListener('scroll', onScroll, { passive: true })

  // 从localStorage恢复语言设置，默认中文
  // ⚠️ 必须过白名单：localStorage 里的语言码可能已经被写坏了
  //    （第 78 轮实测到 '[object Event]'），脏值会让整站语言直接废掉。
  const savedLanguage = resolveLocale(localStorage.getItem('language'))
  localStorage.setItem('language', savedLanguage)

  // 语言包按需加载：恢复的语言若还没下过，先加载再切（避免闪一下 fallback）
  // （main.js 已在 mount 前预载过，这里是幂等兜底）
  await ensureLocale(savedLanguage)
  locale.value = savedLanguage
  // <html lang> 跟着界面语言走（保存的语言可能与默认值相同 → watcher 不触发，这里兜底）
  syncDocumentLang(locale.value)
  
  try {
    // 两者共用同一份 public 配置（in-flight 去重后实际只发一次请求），并行等待
    await Promise.all([
      fetchAndApplyCurrencyUnit(i18n, ''),
      portalCurrency.loadRates()
    ])
    portalCurrency.initFromStorage(locale.value)

    // 检查用户认证状态
    await userStore.checkAuth()
    
    // 初始化购物车数据
    await cartStore.loadCart()
    
    // 初始化页面标题
    updatePageTitle()
  } catch (error) {
    console.error('初始化失败:', error)
  }
})
</script>

<style scoped>
/* 顶栏语言/币种下拉：窄屏收窄，sm+ 略放宽，下拉展开仍显示完整 option 文案 */
/**
 * 移动端高度必须 ≥44px：早期 padding 只有 0.25rem，实测总高 28–30px，
 * 低于触控目标 32px 的下限，手指很难点中（iOS 建议 44px）。
 *
 * 之前这里设的是 36px —— 注释写着 44px、实现却是 36px（第 30 轮实测复核时才发现）。
 * 现统一到 44px；sm+ 仍用紧凑高度（桌面用鼠标，不靠触达面积）。
 */
.portal-lang-select {
  font-size: 0.75rem;
  line-height: 1.25rem;
  padding: 0.4375rem 0.375rem;
  min-height: 44px;
  min-width: 4.875rem;
}
.portal-currency-select {
  font-size: 0.75rem;
  line-height: 1.25rem;
  padding: 0.4375rem 0.25rem;
  min-height: 44px;
  min-width: 5.25rem;
  width: 5.25rem;
}
@media (min-width: 640px) {
  .portal-lang-select {
    font-size: 0.875rem;
    padding: 0.375rem 0.5rem;
    min-width: 6.25rem;
  }
  .portal-currency-select {
    font-size: 0.875rem;
    padding: 0.375rem 0.5rem;
    min-width: 6.75rem;
    width: auto;
  }
}
@media (min-width: 768px) {
  .portal-currency-select {
    min-width: 7.25rem;
  }
}
</style>