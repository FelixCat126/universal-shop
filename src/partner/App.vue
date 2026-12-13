<template>
  <div class="partner-app-shell flex min-h-[100dvh] min-w-0 flex-col bg-[#f1f5f4] text-gray-900">
    <!-- 致命错误兜底：组件抛错时别白屏 -->
    <div
      v-if="fatalError"
      data-testid="partner-fatal-error"
      class="fixed inset-0 z-[100] bg-white/95 backdrop-blur flex flex-col items-center justify-center gap-4 px-6 text-center"
      role="alert"
    >
      <h2 class="text-lg font-semibold text-gray-900">{{ t('common.somethingWentWrong') }}</h2>
      <p class="text-sm text-gray-500 max-w-md">{{ t('common.tryAgainHint') }}</p>
      <p v-if="fatalError.message" class="text-xs text-gray-400 max-w-md break-words font-mono">{{ fatalError.message }}</p>
      <pre v-if="fatalError.stack" class="text-[10px] text-gray-300 max-w-md max-h-24 overflow-auto whitespace-pre-wrap break-words text-left">{{ fatalError.stack }}</pre>
      <button
        type="button"
        class="mt-2 px-5 py-2.5 rounded-lg bg-primary-600 text-white text-sm font-medium hover:opacity-90"
        @click="reloadPage"
      >
        {{ t('common.reload') }}
      </button>
    </div>
    <ToastContainer />
    <header
      v-if="showNav"
      class="sticky top-0 z-30 border-b border-primary-900/40 bg-primary-900/95 backdrop-blur-md supports-[backdrop-filter]:bg-primary-900/85"
      :style="{
        paddingTop: 'max(0px, env(safe-area-inset-top, 0px))',
        paddingRight: 'env(safe-area-inset-right, 0px)',
        paddingLeft: 'env(safe-area-inset-left, 0px)'
      }"
    >
      <!-- 移动端展开的菜单背后点击关闭 -->
      <div
        v-if="navMenuOpen"
        class="fixed inset-0 z-[20] bg-black/25 lg:hidden"
        aria-hidden="true"
        @click="closeNavMenu"
      />
      <div class="relative z-[21] max-w-6xl mx-auto px-3 sm:px-4 bg-primary-900/95 backdrop-blur-md supports-[backdrop-filter]:bg-primary-900/85">
        <div class="flex items-center gap-2 min-h-[3.25rem] sm:min-h-14 flex-nowrap">
          <!-- 品牌区：与登录页同一个标识（白底墨绿图形），两处保持一致 -->
          <div class="flex min-w-0 flex-1 items-center gap-2 py-1 lg:flex-none">
            <PartnerLogo
              box-class="h-8 w-8 rounded-lg bg-white text-primary-700"
              icon-class="h-5 w-5"
            />
            <p class="text-[15px] sm:text-base font-semibold tracking-tight text-white truncate">
              {{ t('nav.brand') }}
            </p>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <select
              v-model="localeModel"
              data-testid="partner-language-select"
              class="min-h-[44px] w-24 min-w-0 max-w-[7rem] touch-manipulation rounded-xl border-gray-200 bg-white px-2.5 py-1.5 text-xs shadow-sm min-[360px]:w-[6.5rem] sm:w-[7.5rem] sm:max-w-[8.25rem]"
              @change="onLocaleChange($event.target.value)"
            >
              <option value="zh-CN">{{ t('locale.zh') }}</option>
              <option value="en-US">{{ t('locale.en') }}</option>
              <option value="th-TH">{{ t('locale.th') }}</option>
            </select>
          </div>
          <!-- lg+ ：横向菜单；窄屏使用合集按钮，避免多语言导航互相挤压 -->
          <nav class="no-scrollbar hidden min-w-0 flex-1 items-center justify-end gap-1 overflow-x-auto lg:flex" :aria-label="t('nav.primaryAria')">
            <router-link
              to="/shop"
              class="inline-flex min-h-[44px] shrink-0 touch-manipulation items-center whitespace-nowrap rounded-lg px-2.5 text-sm font-medium text-primary-100 transition-colors hover:bg-white/15 hover:text-white sm:px-3"
              active-class="!bg-primary-100 !text-primary-700 hover:!bg-primary-100"
            >
              {{ t('nav.shop') }}
            </router-link>
            <router-link
              to="/orders"
              class="inline-flex min-h-[44px] shrink-0 touch-manipulation items-center whitespace-nowrap rounded-lg px-2.5 text-sm font-medium text-primary-100 transition-colors hover:bg-white/15 hover:text-white sm:px-3"
              active-class="!bg-primary-100 !text-primary-700 hover:!bg-primary-100"
            >
              {{ t('nav.orders') }}
            </router-link>
            <router-link
              to="/addresses"
              class="inline-flex min-h-[44px] shrink-0 touch-manipulation items-center whitespace-nowrap rounded-lg px-2.5 text-sm font-medium text-primary-100 transition-colors hover:bg-white/15 hover:text-white sm:px-3"
              active-class="!bg-primary-100 !text-primary-700 hover:!bg-primary-100"
            >
              {{ t('nav.addresses') }}
            </router-link>
            <router-link
              to="/password"
              class="inline-flex min-h-[44px] shrink-0 touch-manipulation items-center whitespace-nowrap rounded-lg px-2.5 text-sm font-medium text-primary-100 transition-colors hover:bg-white/15 hover:text-white sm:px-3"
              active-class="!bg-primary-100 !text-primary-700 hover:!bg-primary-100"
            >
              {{ t('nav.password') }}
            </router-link>
          </nav>
          <button
            type="button"
            class="hidden min-h-[44px] shrink-0 touch-manipulation items-center whitespace-nowrap rounded-lg px-3 text-sm font-medium text-primary-100 hover:bg-white/15 hover:text-white lg:inline-flex"
            @click="logout"
          >
            {{ t('nav.logout') }}
          </button>
          <!-- 移动端：菜单合集按钮 -->
          <button
            type="button"
            class="inline-flex min-h-[44px] min-w-[44px] shrink-0 touch-manipulation items-center justify-center rounded-xl border border-white/30 bg-white/10 text-white lg:hidden"
            :aria-expanded="navMenuOpen"
            :aria-label="navMenuOpen ? t('nav.menuCloseAria') : t('nav.menuAria')"
            @click="toggleNavMenu"
          >
            <XMarkIcon v-if="navMenuOpen" class="h-6 w-6" aria-hidden="true" />
            <Bars3Icon v-else class="h-6 w-6" aria-hidden="true" />
          </button>
        </div>
        <!-- 移动端：纵向展开的导航 -->
        <div
          v-show="navMenuOpen"
          class="my-2 space-y-1 rounded-xl border border-white/10 bg-white p-2 shadow-strong lg:hidden"
        >
          <router-link
            to="/shop"
            class="flex min-h-[44px] w-full touch-manipulation items-center rounded-lg px-3 py-3 text-base font-medium text-gray-800 [overflow-wrap:anywhere] hover:bg-gray-50"
            active-class="!bg-primary-50 !text-primary-800 font-semibold"
            @click="closeNavMenu"
          >
            {{ t('nav.shop') }}
          </router-link>
          <router-link
            to="/orders"
            class="flex min-h-[44px] w-full touch-manipulation items-center rounded-lg px-3 py-3 text-base font-medium text-gray-800 [overflow-wrap:anywhere] hover:bg-gray-50"
            active-class="!bg-primary-50 !text-primary-800 font-semibold"
            @click="closeNavMenu"
          >
            {{ t('nav.orders') }}
          </router-link>
          <router-link
            to="/addresses"
            class="flex min-h-[44px] w-full touch-manipulation items-center rounded-lg px-3 py-3 text-base font-medium text-gray-800 [overflow-wrap:anywhere] hover:bg-gray-50"
            active-class="!bg-primary-50 !text-primary-800 font-semibold"
            @click="closeNavMenu"
          >
            {{ t('nav.addresses') }}
          </router-link>
          <router-link
            to="/password"
            class="flex min-h-[44px] w-full touch-manipulation items-center rounded-lg px-3 py-3 text-base font-medium text-gray-800 [overflow-wrap:anywhere] hover:bg-gray-50"
            active-class="!bg-primary-50 !text-primary-800 font-semibold"
            @click="closeNavMenu"
          >
            {{ t('nav.password') }}
          </router-link>
          <div class="my-2 border-t border-gray-100" />
          <button
            type="button"
            class="flex min-h-[44px] w-full touch-manipulation items-center rounded-lg px-3 py-3 text-left text-base font-medium text-red-700 [overflow-wrap:anywhere] hover:bg-red-50"
            @click="onMobileLogout"
          >
            {{ t('nav.logout') }}
          </button>
        </div>
        <div
          v-if="showNav && welcomeDisplayName"
          class="-mx-3 sm:-mx-4 px-3 sm:px-4 pt-1 pb-2 border-t border-primary-700/30 bg-[#e6efed]"
        >
          <p class="text-sm leading-snug text-gray-600 [overflow-wrap:anywhere]">
            {{ t('nav.welcome', { name: welcomeDisplayName }) }}
          </p>
        </div>
      </div>
    </header>
    <!--
      路由视图：第 37 轮补上过渡 —— 原来**完全没有过渡**（硬切），
      切页时是"啪"一下换掉，比带动画的更像刷新。
      现在与另外两端同一套做法：重叠在场 + 只做 opacity → 无空白帧、无位移。
    -->
    <main
      class="w-full min-w-0 flex-1 pb-[max(1rem,env(safe-area-inset-bottom))]"
      :style="{
        paddingRight: 'env(safe-area-inset-right, 0px)',
        paddingLeft: 'env(safe-area-inset-left, 0px)'
      }"
    >
      <div class="route-stage">
        <router-view v-slot="{ Component, route }">
          <Transition name="page-fade">
            <component :is="Component" :key="route.path" class="page-shell" />
          </Transition>
        </router-view>
      </div>
    </main>
  </div>
</template>

<script setup>
import { computed, ref, watch, onMounted, onUnmounted, onErrorCaptured } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { syncDocumentLang } from '../utils/htmlLang.js'
import { ensureLocale, resolveLocale } from './i18n/index.js'
import { Bars3Icon, XMarkIcon } from '@heroicons/vue/24/outline'
import ToastContainer from './components/ToastContainer.vue'
import { usePartnerStore } from './stores/partner.js'
import { fatalError, reportFatalError } from '../utils/fatalError.js'
import { useRoutePrefetch } from '../utils/routePrefetch.js'
import PartnerLogo from './components/PartnerLogo.vue'

const route = useRoute()
const router = useRouter()
// 路由 chunk 预取：切换批发页面时不再白屏
useRoutePrefetch(router)
const partnerStore = usePartnerStore()
const { t, locale } = useI18n()

/**
 * 语言下拉的绑定值（第 78 轮）。
 *
 * 以前直接 `v-model="locale"` —— 那一改**同步**把 locale 换掉了，
 * 可目标语言包还在下载 → 那一瞬间界面回退成中文（闪一下）。
 * 现在改成「先拉语言包，再切 locale」（与登录页一致）。
 */
const localeModel = computed({
  get: () => locale.value,
  set: (v) => {
    const safe = resolveLocale(v, '')
    if (!safe) return
    ensureLocale(safe).then(() => { locale.value = safe })
  }
})

const showNav = computed(() => route.name !== 'PartnerLogin')

const navMenuOpen = ref(false)

const welcomeDisplayName = computed(() => {
  const p = partnerStore.profile
  if (!p) return ''
  const dn = typeof p.display_name === 'string' ? p.display_name.trim() : ''
  if (dn) return dn
  const login = typeof p.login === 'string' ? p.login.trim() : ''
  return login || ''
})

function toggleNavMenu () {
  navMenuOpen.value = !navMenuOpen.value
}

function closeNavMenu () {
  navMenuOpen.value = false
}

function onMobileLogout () {
  closeNavMenu()
  logout()
}

/**
 * 持久化语言选择（第 78 轮）。
 *
 * 用**事件里带的新值**而不是 `locale.value`：
 * locale 是异步切过去的（先拉语言包），事件触发时它还是旧值。
 */
function onLocaleChange (lang) {
  const safe = resolveLocale(lang, '')
  if (!safe) return
  localStorage.setItem('partner-locale', safe)
}

function logout () {
  partnerStore.logout()
  router.push('/login')
}

watch(
  () => route.fullPath,
  () => closeNavMenu()
)

/**
 * 切语言时：
 *  1) 更新浏览器标签页标题 —— 之前**从不更新**，切到泰文/英文后标签页
 *     还写着中文"合作方门户 · 订货"（多标签时尤其明显）；
 *  2) 同步 <html lang> —— 否则浏览器以为内容是中文，
 *     屏幕阅读器用中文音读规则念泰文、泰文字体回退也可能出错。
 */
watch(
  () => locale.value,
  (val) => {
    syncDocumentLang(val)
    document.title = t('appTitle')
  },
  { immediate: true }
)

function onKeydown (e) {
  if (e.key === 'Escape') closeNavMenu()
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
})

onErrorCaptured((err, instance, info) => {
  reportFatalError(err, info)
  return false
})

function reloadPage () {
  window.location.reload()
}
</script>
