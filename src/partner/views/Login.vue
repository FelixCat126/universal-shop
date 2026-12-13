<template>
  <!--
    账号被停用/会话失效时，上一页把服务端的原因存到了 sessionStorage（第 48 轮），
    这里显示出来 —— 别让用户看着"莫名被登出"。
  -->
  <div
    v-if="loginNotice"
    class="mb-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"
  >
    {{ loginNotice }}
  </div>

  <div class="relative min-h-[100dvh] overflow-hidden flex flex-col bg-gradient-to-br from-slate-900 via-slate-800 to-primary-900 text-white">
    <div aria-hidden="true" class="pointer-events-none absolute inset-0 overflow-hidden">
      <div class="absolute -top-24 -right-24 h-64 w-64 rounded-full bg-primary-500/25 blur-3xl" />
      <div class="absolute bottom-0 left-0 h-72 w-72 rounded-full bg-cyan-500/10 blur-3xl" />
    </div>

    <div class="relative flex-1 flex flex-col min-h-0 py-10 sm:py-12 px-4 sm:px-6">
      <div class="w-full max-w-md mx-auto text-center animate-fade-in">
        <!--
          标识：**白色实底方块 + 墨绿图形**。
          原来这里是"白色图标画在 15% 不透明白底上"——实测对比度 **1.0**，
          等于看不见（WCAG AA 要求 4.5:1，图形至少要 3:1）。
          换成白底实色后对比度约 12:1，在深色背景上非常清楚。
        -->
        <div class="flex justify-center">
          <PartnerLogo
            box-class="h-16 w-16 rounded-2xl bg-white text-primary-700 shadow-strong ring-1 ring-black/5"
            icon-class="h-10 w-10"
          />
        </div>
        <!-- 标题分两层：品牌名 + 这道门是干什么的（原来只有"合作方登录"这种功能描述） -->
        <h1 class="mt-6 text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
          {{ t('nav.brand') }}
        </h1>
        <p class="mt-2 text-sm sm:text-base text-slate-300 font-medium">
          {{ t('login.subtitle') }}
        </p>
      </div>

      <div class="mt-8 w-full max-w-md mx-auto flex-1 flex flex-col justify-center">
        <div class="rounded-2xl bg-white shadow-strong ring-1 ring-black/5 p-6 sm:p-8 text-gray-900 animate-slide-up">
          <form class="space-y-5" @submit.prevent="onSubmit">
            <div>
              <label class="block text-sm font-medium text-gray-700 mb-1">{{ t('login.loginName') }}</label>
              <input
                v-model.trim="login"
                type="text"
                autocomplete="username"
                required
                :placeholder="t('login.placeholderLogin')"
                class="block w-full rounded-xl border-gray-300 shadow-sm focus:border-primary-500 focus:ring-primary-500 text-base py-3 px-3.5 placeholder:text-gray-400"
              />
            </div>
            <div>
              <label class="block text-sm font-medium text-gray-700 mb-1">{{ t('login.password') }}</label>
              <div class="relative">
                <input
                  v-model="password"
                  :type="showPassword ? 'text' : 'password'"
                  autocomplete="current-password"
                  required
                  :placeholder="t('login.placeholderPwd')"
                  class="block min-h-[44px] w-full rounded-xl border-gray-300 py-3 pl-3.5 pr-12 text-base shadow-sm placeholder:text-gray-400 focus:border-primary-500 focus:ring-primary-500"
                />
                <button
                  type="button"
                  class="absolute inset-y-0 right-0 flex min-h-[44px] min-w-[44px] touch-manipulation items-center justify-center rounded-lg p-2 text-gray-400 hover:text-gray-600"
                  :aria-label="t('login.hintPwd')"
                  @click="showPassword = !showPassword"
                >
                  <EyeIcon v-if="!showPassword" class="w-5 h-5" />
                  <EyeSlashIcon v-else class="w-5 h-5" />
                </button>
              </div>
            </div>
            <SliderCaptcha
              v-if="showCaptcha"
              ref="captchaRef"
              class="pt-1"
              @verify="onCaptchaVerify"
            />
            <button
              type="submit"
              :disabled="loading"
              class="w-full inline-flex justify-center items-center rounded-xl bg-primary-600 px-4 py-3.5 text-base font-semibold text-white shadow-sm hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 disabled:opacity-60 disabled:cursor-not-allowed touch-manipulation min-h-[48px]"
            >
              <span v-if="loading" class="inline-flex items-center gap-2">
                <span
                  class="h-5 w-5 border-2 border-white/35 border-t-white rounded-full animate-spin"
                  aria-hidden="true"
                />
                {{ t('login.logging') }}
              </span>
              <span v-else>{{ t('login.loginBtn') }}</span>
            </button>
          </form>
        </div>
      </div>

      <div
        class="mt-auto pt-6 w-full max-w-md mx-auto flex flex-row justify-between items-center gap-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      >
        <p class="text-left text-xs text-slate-300 flex-1 min-w-0 leading-snug">
          {{ t('login.forgotHint') }}
        </p>
        <select
          v-model="localeModel"
          data-testid="partner-language-select"
          class="shrink-0 text-xs rounded-lg px-2.5 py-1.5 min-h-[44px] bg-white/90 border border-white/40 text-slate-800 min-w-[7.75rem] max-w-[10rem] touch-manipulation"
          @change="persistLocale($event.target.value)"
        >
          <option class="text-gray-900" value="zh-CN">{{ t('locale.zh') }}</option>
          <option class="text-gray-900" value="en-US">{{ t('locale.en') }}</option>
          <option class="text-gray-900" value="th-TH">{{ t('locale.th') }}</option>
        </select>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ensureLocale, resolveLocale } from '../i18n/index.js'
import { EyeIcon, EyeSlashIcon } from '@heroicons/vue/24/outline'
import PartnerLogo from '../components/PartnerLogo.vue'
import { usePartnerStore } from '../stores/partner.js'
import { useToast } from '../composables/useToast.js'
import SliderCaptcha from '../components/SliderCaptcha.vue'
import { safeRedirectPath } from '../../utils/safeRedirect.js'

const route = useRoute()
const router = useRouter()
const partnerStore = usePartnerStore()
const toast = useToast()
const { t, locale } = useI18n()

const localeModel = computed({
  get: () => locale.value,
  set: (v) => {
    // 语言包按需加载：先拉下来再切
    const safe = resolveLocale(v, '')
    if (!safe) return
    ensureLocale(safe).then(() => { locale.value = safe })
  }
})

/**
 * 持久化语言选择。
 *
 * ⚠️ 第 78 轮修的真实 bug：以前这里读的是 `locale.value`，
 * 而 `localeModel` 的 setter 是**异步**的（先拉语言包再切 locale）
 * → change 事件触发时 locale 还是**旧值** → 存进 localStorage 的是旧语言
 * → 用户选了泰文，刷新后又变回原来的语言。
 *
 * 现在用**事件里带的新值**（`$event.target.value`），并过白名单。
 */
function persistLocale (lang) {
  const safe = resolveLocale(lang, '')
  if (!safe) return
  localStorage.setItem('partner-locale', safe)
}

const login = ref('')
const password = ref('')
const loading = ref(false)
const showPassword = ref(false)
const showCaptcha = ref(false)
const captchaRef = ref(null)

/**
 * 上一页留下的登出原因（第 48 轮）。
 *
 * 账号被运营停用时，服务端 403 会说明原因；合作方端的请求层把它存到
 * sessionStorage，这里读出来显示 —— 否则用户只看到登录页，不知道发生了什么。
 */
const loginNotice = ref('')
try {
  loginNotice.value = sessionStorage.getItem('partner_login_notice') || ''
  if (loginNotice.value) sessionStorage.removeItem('partner_login_notice')
} catch { /* 隐私模式下没有 sessionStorage，忽略 */ }

async function runLogin (captcha) {
  loading.value = true
  try {
    const r = await partnerStore.login(login.value, password.value, captcha)
    if (r.success) {
      captchaRef.value?.succeed()
      toast.success(t('login.loginSuccess'))
      // 白名单校验，避免开放重定向
      const red = safeRedirectPath(route.query.redirect, '/shop')
      router.push(red)
      return
    }
    if (r.code === 'CAPTCHA_INVALID') {
      // 拼图位置不对：组件提示失败并自动换新图
      showCaptcha.value = true
      captchaRef.value?.fail()
      return
    }
    if (r.code === 'CAPTCHA_REQUIRED') {
      // token 一次性：已展示验证码时先换新，未展示则挂载组件（onMounted 自动加载）
      if (showCaptcha.value && captchaRef.value) captchaRef.value.refresh()
      showCaptcha.value = true
      return
    }
    // 第 48 轮：账号被停用要说清楚（后端给 code，前端用自己语言说这句话）
    if (r.code === 'ACCOUNT_DISABLED') {
      toast.error(t('login.accountDisabled'))
      return
    }
    toast.error(r.message || t('login.loginFail'))
    if (showCaptcha.value) captchaRef.value?.refresh()
  } catch (err) {
    console.error('[partner-login] submit failed:', err)
    toast.error(t('login.loginFail'))
  } finally {
    loading.value = false
  }
}

function onSubmit () {
  if (loading.value) return
  runLogin(null)
}

function onCaptchaVerify (x) {
  if (loading.value) return
  const token = captchaRef.value?.token
  if (!token) {
    captchaRef.value?.refresh()
    return
  }
  runLogin({ token, answer: x })
}
</script>
