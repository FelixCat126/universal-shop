<template>
  <div class="auth-page flex min-h-screen flex-col justify-center bg-slate-50 px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
    <!-- 头部 -->
    <div class="auth-brand ui-slide-up mx-auto w-full max-w-md">
      <div class="flex justify-center">
        <div class="ui-scale-in flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-[0_8px_24px_rgba(37,99,235,0.2)]">
          <UserIcon class="h-7 w-7" aria-hidden="true" />
        </div>
      </div>
      <h1 class="mt-5 text-center text-3xl font-bold tracking-tight text-slate-950">
        {{ t('user.login') }}
      </h1>
      <p class="auth-auxiliary mt-2 text-center text-sm leading-6 text-slate-600">
        {{ t('user.noAccount') }}
        <router-link to="/register" class="mx-1 inline-flex min-h-[44px] items-center rounded-lg px-1 font-semibold text-blue-700 transition-colors hover:text-blue-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
          {{ t('user.goToRegister') }}
        </router-link>
      </p>
    </div>

    <!-- 登录表单 -->
    <div class="ui-slide-up mx-auto mt-6 w-full max-w-md" style="--ui-delay: 80ms">
      <div class="auth-card rounded-2xl border border-slate-200 bg-white px-5 py-6 shadow-[0_12px_40px_rgba(15,23,42,0.06)] sm:px-8 sm:py-8">
        <form class="space-y-6" @submit.prevent="handleLogin">
          <!-- 手机号登录 -->
          <div>
            <label for="phone" class="auth-label mb-1.5 block text-sm font-medium text-slate-700">
              {{ t('user.phone') }} <span class="text-red-500">*</span>
            </label>
            <div class="flex flex-col gap-2 sm:flex-row sm:items-stretch sm:gap-3">
              <div class="w-full shrink-0 sm:w-[7rem]">
                <CountrySelector
                  v-model="formData.countryCode"
                  :placeholder="t('common.selectCountry')"
                  :error="errors.countryCode"
                />
              </div>
              <div class="min-w-0 flex-1 flex flex-col justify-start">
                <input
                  id="phone"
                  v-model="formData.phone"
                  type="tel"
                  required
                  autocomplete="tel"
                  :maxlength="currentCountry?.phoneLengthMax || 11"
                  class="auth-input ui-input-focus block h-11 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-base leading-5 text-slate-900 placeholder-slate-400 focus:outline-none sm:text-sm"
                  :class="{ 'border-red-500': errors.phone }"
                  :aria-invalid="!!errors.phone"
                  :aria-describedby="errors.phone ? 'login-phone-error' : undefined"
                  :placeholder="t('user.phoneInputPlaceholder', { length: currentCountry?.phoneLengthText || '11' })"
                />
                <p v-if="errors.phone" id="login-phone-error" role="alert" class="mt-1 text-xs text-red-600">{{ errors.phone }}</p>
              </div>
            </div>
          </div>

          <!-- 密码 -->
          <div>
            <label for="password" class="auth-label block text-sm font-medium text-slate-700">
              {{ t('user.password') }}
            </label>
            <div class="mt-1 relative">
              <input
                id="password"
                v-model="formData.password"
                :type="showPassword ? 'text' : 'password'"
                autocomplete="current-password"
                required
                class="auth-input ui-input-focus block h-11 min-h-[44px] w-full appearance-none rounded-lg border border-slate-300 px-3 py-2 pr-12 text-base text-slate-900 placeholder-slate-400 focus:outline-none sm:text-sm"
                :class="{ 'border-red-500': errors.password }"
                :aria-invalid="!!errors.password"
                :aria-describedby="errors.password ? 'login-password-error' : undefined"
                :placeholder="t('user.passwordPlaceholder')"
              />
              <button
                type="button"
                @click="showPassword = !showPassword"
                class="absolute inset-y-0 right-0 flex w-11 min-w-[44px] items-center justify-center rounded-r-lg text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
                :aria-label="showPassword ? t('user.hidePassword') : t('user.showPassword')"
              >
                <EyeIcon v-if="!showPassword" class="h-5 w-5 text-current" />
                <EyeSlashIcon v-else class="h-5 w-5 text-current" />
              </button>
            </div>
            <p v-if="errors.password" id="login-password-error" role="alert" class="mt-2 text-sm text-red-600">
              {{ errors.password }}
            </p>
            <p class="auth-hint mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-500">
              <LightBulbIcon class="inline-block w-4 h-4 mr-1 align-text-bottom" aria-hidden="true" />{{ t('user.initialPasswordHint') }}
            </p>
          </div>

          <!-- 记住登录和忘记密码 -->
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center">
              <!-- 第 74 轮：44px 热区只包住勾选框本身，文字不再切换勾选 -->
              <label class="inline-flex items-center justify-center h-11 w-11 cursor-pointer shrink-0">
                <input
                  id="remember-me"
                  v-model="formData.rememberMe"
                  type="checkbox"
                  class="remember-me-checkbox h-5 w-5 text-blue-600 border-gray-300 rounded shrink-0"
                  :aria-label="t('user.rememberMe')"
                />
              </label>
              <span class="ml-1 text-sm text-gray-900">{{ t('user.rememberMe') }}</span>
            </div>

            <div class="text-sm">
              <!--
                第 99 轮：入口**常显**（原来短信没配就整个藏掉）。
                
                藏掉的理由当时是"后端必然 503 = 死链"，但第 55 轮起
                找回密码页已经有 `smsNotConfigured` 提示 + 禁用提交按钮 ——
                它现在会**告诉顾客该怎么办**（联系客服重置），不是死链。
                藏起来反而让顾客盯着登录框、不知道还有没有救。
                
                短信未开通时把文案换成"（联系客服重置）"，点进去之前就说清楚。
              -->
              <router-link
                to="/forgot-password"
                data-testid="forgot-password-link"
                class="auth-secondary-link inline-flex min-h-[44px] items-center rounded-lg px-2 font-medium text-blue-700 transition-colors hover:bg-blue-50 hover:text-blue-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                {{ smsConfigured ? t('user.forgotPassword') : t('user.forgotPasswordContact') }}
              </router-link>
            </div>
          </div>

          <!-- 滑块验证码（登录失败过多时服务端返回 428 触发） -->
          <div v-if="captchaVisible" class="auth-captcha flex w-full justify-center overflow-x-auto rounded-xl border border-slate-200 bg-slate-50 p-3">
            <SliderCaptcha ref="captchaRef" @verify="onCaptchaVerify" />
          </div>

          <!-- 登录按钮 -->
          <div>
            <button
              type="submit"
              :disabled="isLoading"
              class="auth-primary-button ui-btn-ripple flex min-h-[48px] w-full items-center justify-center rounded-xl border border-blue-600 bg-blue-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <div v-if="isLoading" class="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
              {{ isLoading ? t('common.loading') : t('user.login') }}
            </button>
          </div>

          <!-- 分割线 -->
          <div class="mt-6">
            <div class="relative">
              <div class="absolute inset-0 flex items-center">
                <div class="w-full border-t border-gray-300" />
              </div>
              <div class="relative flex justify-center text-sm">
                <span class="px-2 bg-white text-gray-500">{{ t('common.or') }}</span>
              </div>
            </div>
          </div>

          <!-- 快速注册链接 -->
          <div class="mt-6">
            <router-link
              to="/register"
              class="auth-outline-button flex min-h-[44px] w-full items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
            >
              <UserPlusIcon class="h-4 w-4 mr-2" />
              {{ t('user.createAccount') }}
            </router-link>
            <a
              :href="partnerHref"
              class="auth-tertiary-link mt-2 flex min-h-[44px] w-full items-center justify-center rounded-xl px-4 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              {{ t('user.partnerPortalLink') }}
            </a>
          </div>
        </form>
      </div>
    </div>

    <!-- 返回首页 -->
    <div class="mt-8 text-center">
      <router-link
        :to="{ name: 'Home' }"
        class="inline-flex items-center text-sm text-gray-600 hover:text-gray-500 py-2.5 -my-2.5 min-h-[44px]"
      >
        <ArrowLeftIcon class="h-4 w-4 mr-1" />
        {{ t('nav.backToHome') }}
      </router-link>
    </div>

    <!-- 消息提示 -->
    <Transition name="fade">
      <div 
        v-if="showMessage" 
        :class="messageClass"
        class="fixed top-20 left-1/2 z-40 max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-xl px-6 py-3 text-center shadow-lg"
        role="status"
        aria-live="polite"
      >
        {{ message }}
      </div>
    </Transition>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { LightBulbIcon } from '@heroicons/vue/24/outline'
import { useRouter, useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useUserStore } from '../stores/user.js'
import CountrySelector from '../components/CountrySelector.vue'
import SliderCaptcha from '../components/SliderCaptcha.vue'
import { validatePhoneI18n, normalizePhoneInput, getCountryInfo, getPhoneLengthRange, getPhoneLengthText } from '../utils/phoneValidation.js'
import { loadPublicConfig } from '../../utils/publicConfig.js'
import { safeRedirectPath } from '../../utils/safeRedirect.js'
import { 
  UserIcon, 
  EyeIcon, 
  EyeSlashIcon,
  UserPlusIcon,
  ArrowLeftIcon
} from '@heroicons/vue/24/outline'

// 国际化
const { t } = useI18n()

// 路由和状态
const router = useRouter()
const route = useRoute()
const userStore = useUserStore()

// 响应式数据
const isLoading = ref(false)
const showPassword = ref(false)
const showMessage = ref(false)
const message = ref('')
const messageType = ref('success')

/**
 * 改密后被登出 → 登录页要说明原因（第 48 轮）。
 *
 * 之前改密成功只是静默清 token，下一次请求 401 才被踢回登录页，
 * 用户看到的就是"莫名其妙被登出"。
 */
if (route.query.notice === 'password-changed') {
  message.value = t('profile.passwordChangedRelogin')
  messageType.value = 'info'
  showMessage.value = true
}
// 表单数据
const formData = ref({
  countryCode: '+66',
  phone: '',
  password: '',
  rememberMe: false
})

// 表单验证错误
const errors = ref({})

// 滑块验证码（428 CAPTCHA_REQUIRED 时展示）
const captchaVisible = ref(false)
const captchaRef = ref(null)

// 短信通道是否可用：未配置时隐藏「忘记密码」入口（后端必然 503）
const smsConfigured = ref(false)

// 计算属性
const messageClass = computed(() => {
  return messageType.value === 'success' 
    ? 'bg-green-500 text-white' 
    : 'bg-red-500 text-white'
})

/** 开发环境门户在 :3001，合作方 dev 在 :3003；生产同源用 /partner/ */
const partnerHref = computed(() => {
  if (typeof window === 'undefined') return '/partner/'
  const { hostname, port } = window.location
  if (hostname === 'localhost' && port === '3001') {
    return 'http://localhost:3003/partner/'
  }
  return '/partner/'
})

const currentCountry = computed(() => {
  const countryInfo = getCountryInfo(formData.value.countryCode)
  if (countryInfo) {
    return {
      ...countryInfo,
      // 翻译国家名称
      name: t(`country.${countryInfo.name}`),
      // phoneLength 为 [min, max] 范围：maxlength 取最大值，提示文案用范围文本
      phoneLengthMax: getPhoneLengthRange(formData.value.countryCode).max,
      phoneLengthText: getPhoneLengthText(formData.value.countryCode)
    }
  }
  return null
})

// 表单验证
const validateForm = () => {
  errors.value = {}
  
  // 国家区号验证
  if (!formData.value.countryCode) {
    errors.value.countryCode = t('validation.countryRequired')
  }
  
  // 手机号验证
  if (!formData.value.phone) {
    errors.value.phone = t('validation.phoneRequired')
  } else {
    const phoneValidation = validatePhoneI18n(formData.value.phone, formData.value.countryCode, t)
    if (!phoneValidation.isValid) {
      errors.value.phone = phoneValidation.message
    }
  }
  
  // 验证密码（仅非空；兼容系统生成的纯数字初始口令等）
  if (!formData.value.password) {
    errors.value.password = t('validation.passwordRequired')
  }
  
  return Object.keys(errors.value).length === 0
}

// 组装登录请求体；captcha 存在时附带 captcha_token / captcha_answer
const buildLoginData = (captcha = null) => {
  const loginData = {
    password: formData.value.password,
    rememberMe: formData.value.rememberMe
  }

  loginData.country_code = formData.value.countryCode
  loginData.phone = normalizePhoneInput(formData.value.phone)

  if (captcha?.token) {
    loginData.captcha_token = captcha.token
    loginData.captcha_answer = captcha.answer
  }

  return loginData
}

// 统一处理登录结果：成功跳转；428 触发/刷新滑块验证码；其余弹错误提示
const handleLoginResult = (result) => {
  if (result.success) {
    // 隐藏并重置验证码，下次登录重新按 428 触发
    captchaVisible.value = false
    showMessageToast(t('user.loginSuccess'), 'success')

    // 延迟跳转，让用户看到成功消息
    setTimeout(() => {
      // 获取登录前的页面（需白名单校验，避免开放重定向），否则跳转到首页
      const redirectTo = safeRedirectPath(route.query.redirect, '/')
      router.push(redirectTo)
    }, 1000)
    return
  }

  if (result.status === 428) {
    if (result.code === 'CAPTCHA_REQUIRED') {
      // 已展示时保留当前题目（token 未消耗，仍可作答）
      captchaVisible.value = true
    } else if (result.code === 'CAPTCHA_INVALID') {
      // token 一次性，无论对错都已消耗：提示并自动换新题
      captchaVisible.value = true
      captchaRef.value?.showFailed()
    }
    return
  }

  showMessageToast(result.message || t('user.loginFailed'), 'error')
}

// 滑块松手：用同一表单数据 + captcha_token/answer 重试登录
const onCaptchaVerify = async (answer) => {
  const token = captchaRef.value?.token
  if (!token) return

  try {
    isLoading.value = true
    const result = await userStore.login(buildLoginData({ token, answer }))
    if (result.success) {
      captchaRef.value?.showSuccess()
    } else if (!(result.status === 428 && result.code === 'CAPTCHA_INVALID')) {
      // token 一次性（无论对错都已消耗）：密码错误等非验证码失败也先静默换新题，
      // 保证下次拖动用的是未消耗的新 token
      captchaRef.value?.refresh()
    }
    handleLoginResult(result)
  } catch (error) {
    console.error('Login error:', error)
    showMessageToast(t('error.network'), 'error')
  } finally {
    isLoading.value = false
  }
}

// 处理登录
const handleLogin = async () => {
  if (!validateForm()) {
    return
  }

  try {
    isLoading.value = true

    const result = await userStore.login(buildLoginData())
    handleLoginResult(result)

  } catch (error) {
    console.error('Login error:', error)
    showMessageToast(t('error.network'), 'error')
  } finally {
    isLoading.value = false
  }
}

// 显示消息提示
const showMessageToast = (msg, type = 'success') => {
  message.value = msg
  messageType.value = type
  showMessage.value = true

  setTimeout(() => {
    showMessage.value = false
  }, 3000)
}

// 公开配置里带 sms_configured：短信通道未部署时不展示「忘记密码」入口
onMounted(async () => {
  try {
    const cfg = await loadPublicConfig()
    smsConfigured.value = Boolean(cfg?.sms_configured)
  } catch {
    smsConfigured.value = false
  }
})
</script>

<style scoped>
.auth-input {
  transition: border-color 160ms ease, box-shadow 160ms ease, background-color 160ms ease;
}

.auth-input:focus {
  border-color: #3b82f6;
  box-shadow: 0 0 0 3px rgb(59 130 246 / 0.14);
}

.auth-captcha {
  min-width: 0;
  max-width: 100%;
}

/**
 * 复选框触控热区扩展。
 * 原生 checkbox 的 padding 不会扩大可点击区域（只会挤压视觉尺寸），
 * 用绝对定位的透明伪元素把热区撑到 44×44，视觉仍是 20px。
 */
.remember-me-checkbox {
  position: relative;
}
.remember-me-checkbox::after {
  content: '';
  position: absolute;
  top: 50%;
  left: 50%;
  width: 44px;
  height: 44px;
  transform: translate(-50%, -50%);
}

.fade-enter-active, .fade-leave-active {
  transition: opacity 0.3s ease;
}

.fade-enter-from, .fade-leave-to {
  opacity: 0;
}
</style>