<template>
  <div class="auth-page flex min-h-screen flex-col justify-center bg-slate-50 px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
    <div class="auth-brand ui-slide-up mx-auto w-full max-w-md">
      <div class="flex justify-center">
        <div class="ui-scale-in flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-[0_8px_24px_rgba(37,99,235,0.2)]">
          <UserPlusIcon class="h-7 w-7" aria-hidden="true" />
        </div>
      </div>
      <h1 class="mt-5 text-center text-3xl font-bold tracking-tight text-slate-950">
        {{ t('user.createAccount') }}
      </h1>
      <p class="auth-auxiliary mt-2 text-center text-sm leading-6 text-slate-600">
        {{ t('common.or') }}
        <router-link to="/login" class="mx-1 inline-flex min-h-[44px] items-center rounded-lg px-1 font-semibold text-blue-700 transition-colors hover:text-blue-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
          {{ t('user.loginExistingAccount') }}
        </router-link>
      </p>
    </div>

    <div class="ui-slide-up mx-auto mt-6 w-full max-w-md" style="--ui-delay: 80ms">
      <div class="auth-card rounded-2xl border border-slate-200 bg-white px-5 py-6 shadow-[0_12px_40px_rgba(15,23,42,0.06)] sm:px-8 sm:py-8">
        <form @submit.prevent="handleSubmit" class="space-y-6">
          <!-- 昵称 -->
          <div>
            <label for="nickname" class="auth-label block text-sm font-medium text-slate-700">
              {{ t('user.nickname') }} <span class="text-red-500">*</span>
            </label>
            <div class="mt-1">
              <input
                id="nickname"
                v-model="form.nickname"
                type="text"
                required
                maxlength="50"
                class="auth-input ui-input-focus block h-11 min-h-[44px] w-full appearance-none rounded-lg border border-slate-300 px-3 py-2 text-base text-slate-900 placeholder-slate-400 focus:outline-none sm:text-sm"
                :class="{ 'border-red-300': errors.nickname }"
                :aria-invalid="!!errors.nickname"
                :aria-describedby="errors.nickname ? 'register-nickname-error' : undefined"
                :placeholder="t('user.nicknamePlaceholder')"
              >
              <p v-if="errors.nickname" id="register-nickname-error" role="alert" class="mt-1 text-xs text-red-600">{{ errors.nickname }}</p>
            </div>
          </div>

          <!-- 国家和手机号 -->
          <div>
            <label class="auth-label mb-1.5 block text-sm font-medium text-slate-700">
              {{ t('user.phone') }} <span class="text-red-500">*</span>
            </label>
            <div class="flex flex-col gap-2 sm:flex-row sm:items-stretch sm:gap-3">
              <div class="w-full shrink-0 sm:w-[7rem]">
                <CountrySelector
                  v-model="form.countryCode"
                  :placeholder="t('common.selectCountry')"
                  :error="errors.countryCode"
                  @country-change="handleCountryChange"
                />
              </div>
              <div class="min-w-0 flex-1 flex flex-col justify-start">
                <input
                  id="phone"
                  v-model="form.phone"
                  type="tel"
                  required
                  :maxlength="currentCountry?.phoneLengthMax || 11"
                  class="auth-input ui-input-focus block h-11 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-base leading-5 text-slate-900 placeholder-slate-400 focus:outline-none sm:text-sm"
                  :class="{ 'border-red-300': errors.phone }"
                  :aria-invalid="!!errors.phone"
                  :aria-describedby="errors.phone ? 'register-phone-error' : undefined"
                  :placeholder="t('user.phoneInputPlaceholder', { length: currentCountry?.phoneLengthText || '11' })"
                >
                <p v-if="errors.phone" id="register-phone-error" role="alert" class="mt-1 text-xs text-red-600">{{ errors.phone }}</p>
              </div>
            </div>
            <p v-if="currentCountry" class="auth-hint mt-1.5 text-xs leading-relaxed text-slate-500">
              {{ t('user.phoneRequirement', { country: currentCountry.name, length: currentCountry.phoneLengthText }) }}
            </p>
          </div>

          <!-- 邮箱 -->
          <div>
            <label for="email" class="auth-label block text-sm font-medium text-slate-700">
              {{ t('user.email') }}（{{ t('common.optional') }}）
            </label>
            <div class="mt-1">
              <input
                id="email"
                v-model="form.email"
                type="email"
                class="auth-input ui-input-focus block h-11 min-h-[44px] w-full appearance-none rounded-lg border border-slate-300 px-3 py-2 text-base text-slate-900 placeholder-slate-400 focus:outline-none sm:text-sm"
                :class="{ 'border-red-300': errors.email }"
                :aria-invalid="!!errors.email"
                :aria-describedby="errors.email ? 'register-email-error' : undefined"
                :placeholder="t('user.emailPlaceholder')"
              >
              <p v-if="errors.email" id="register-email-error" role="alert" class="mt-1 text-xs text-red-600">{{ errors.email }}</p>
            </div>
          </div>

          <!-- 密码 -->
          <div>
            <label for="password" class="auth-label block text-sm font-medium text-slate-700">
              {{ t('user.password') }} <span class="text-red-500">*</span>
            </label>
            <p class="auth-hint mt-1.5 text-xs leading-relaxed text-slate-500">{{ t('validation.passwordPolicyHint') }}</p>
            <div class="mt-1">
              <div class="relative">
                <input
                  id="password"
                  v-model="form.password"
                  :type="showPassword ? 'text' : 'password'"
                  required
                  autocomplete="new-password"
                  class="auth-input ui-input-focus block h-11 min-h-[44px] w-full appearance-none rounded-lg border border-slate-300 px-3 py-2 pr-12 text-base text-slate-900 placeholder-slate-400 focus:outline-none sm:text-sm"
                  :class="{ 'border-red-300': errors.password }"
                  :aria-invalid="!!errors.password"
                  :aria-describedby="errors.password ? 'register-password-error' : undefined"
                  :placeholder="t('user.passwordPlaceholder')"
                >
                <button
                  type="button"
                  aria-controls="password"
                  class="absolute inset-y-0 right-0 flex min-h-[44px] w-11 min-w-[44px] items-center justify-center rounded-r-lg text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
                  :aria-label="showPassword ? t('user.hidePassword') : t('user.showPassword')"
                  @click="showPassword = !showPassword"
                >
                  <EyeIcon v-if="!showPassword" class="h-5 w-5 text-current" aria-hidden="true" />
                  <EyeSlashIcon v-else class="h-5 w-5 text-current" aria-hidden="true" />
                </button>
              </div>
              <p v-if="errors.password" id="register-password-error" role="alert" class="mt-1 text-xs text-red-600">{{ errors.password }}</p>
            </div>
          </div>

          <!-- 确认密码 -->
          <div>
            <label for="confirmPassword" class="auth-label block text-sm font-medium text-slate-700">
              {{ t('user.confirmPassword') }} <span class="text-red-500">*</span>
            </label>
            <div class="mt-1">
              <div class="relative">
                <input
                  id="confirmPassword"
                  v-model="form.confirmPassword"
                  :type="showConfirmPassword ? 'text' : 'password'"
                  required
                  autocomplete="new-password"
                  class="auth-input ui-input-focus block h-11 min-h-[44px] w-full appearance-none rounded-lg border border-slate-300 px-3 py-2 pr-12 text-base text-slate-900 placeholder-slate-400 focus:outline-none sm:text-sm"
                  :class="{ 'border-red-300': errors.confirmPassword }"
                  :aria-invalid="!!errors.confirmPassword"
                  :aria-describedby="errors.confirmPassword ? 'register-confirm-error' : undefined"
                  :placeholder="t('user.confirmPasswordPlaceholder')"
                >
                <button
                  type="button"
                  aria-controls="confirmPassword"
                  class="absolute inset-y-0 right-0 flex min-h-[44px] w-11 min-w-[44px] items-center justify-center rounded-r-lg text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
                  :aria-label="showConfirmPassword ? t('user.hidePassword') : t('user.showPassword')"
                  @click="showConfirmPassword = !showConfirmPassword"
                >
                  <EyeIcon v-if="!showConfirmPassword" class="h-5 w-5 text-current" aria-hidden="true" />
                  <EyeSlashIcon v-else class="h-5 w-5 text-current" aria-hidden="true" />
                </button>
              </div>
              <p v-if="errors.confirmPassword" id="register-confirm-error" role="alert" class="mt-1 text-xs text-red-600">{{ errors.confirmPassword }}</p>
            </div>
          </div>

          <!-- 推荐码 -->
          <div>
            <label for="referralCode" class="auth-label block text-sm font-medium text-slate-700">
              {{ t('referral.code') }}
            </label>
            <div class="mt-1">
              <input
                id="referralCode"
                v-model="form.referralCode"
                type="text"
                class="auth-input ui-input-focus block h-11 min-h-[44px] w-full appearance-none rounded-lg border border-slate-300 px-3 py-2 text-base text-slate-900 placeholder-slate-400 focus:outline-none sm:text-sm"
                :placeholder="t('referral.placeholder')"
              >
              <p class="auth-hint mt-1.5 text-xs leading-relaxed text-slate-500">{{ t('referral.hint') }}</p>
            </div>
          </div>

          <!--
            条款与年龄确认（第 54 轮）

            ⚠️ 系统**无法核实身份与年龄**（没有证件验证、没有实名，
            连手机号都不是短信验证的）—— 所以这里做的是**自我声明**，
            并如实告诉用户"我们只能记录你的确认"。

            这不是形式主义：泰国的含尼古丁产品销售有 20 岁年龄限制，
            而本项目的主力品类正是这类商品。
          -->
          <div class="auth-consent space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
            <!--
              第 74 轮：44px 热区**只包住勾选框本身**，文字/链接移出 label。
              原来整块内容包在 <label> 里 → 点任何文字都会切换勾选，
              连「条款/隐私」链接都中招（点链接会顺手勾上同意框 —— 一次点击两个动作）。
            -->
            <div class="flex items-start gap-2 min-h-[44px] py-1 text-sm text-gray-700">
              <label class="shrink-0 inline-flex items-center justify-center h-11 w-11 cursor-pointer">
                <input
                  v-model="form.ageConfirmed"
                  type="checkbox"
                  class="h-5 w-5 rounded border-gray-300 text-blue-600 shrink-0"
                  :aria-label="t('consent.ageCheckbox')"
                >
              </label>
              <span class="min-w-0">
                {{ t('consent.ageCheckbox') }}
                <span class="block mt-0.5 text-xs text-gray-500">{{ t('consent.ageNotice') }}</span>
              </span>
            </div>
            <p v-if="errors.ageConfirmed" class="text-xs text-red-600">{{ errors.ageConfirmed }}</p>

            <div class="flex items-start gap-2 min-h-[44px] py-1 text-sm text-gray-700">
              <label class="shrink-0 inline-flex items-center justify-center h-11 w-11 cursor-pointer">
                <input
                  v-model="form.termsAccepted"
                  type="checkbox"
                  class="h-5 w-5 rounded border-gray-300 text-blue-600 shrink-0"
                  :aria-label="t('consent.termsLabel')"
                >
              </label>
              <span class="min-w-0">
                {{ t('consent.termsLabel') }}
                <router-link to="/terms" class="inline-flex min-h-[44px] items-center rounded px-0.5 text-blue-700 underline underline-offset-2 hover:text-blue-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">{{ t('consent.termsLink') }}</router-link> ·
                <router-link to="/returns" class="inline-flex min-h-[44px] items-center rounded px-0.5 text-blue-700 underline underline-offset-2 hover:text-blue-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">{{ t('consent.returnsLink') }}</router-link> ·
                <router-link to="/privacy" class="inline-flex min-h-[44px] items-center rounded px-0.5 text-blue-700 underline underline-offset-2 hover:text-blue-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">{{ t('consent.privacyLink') }}</router-link>
                <span class="block mt-0.5 text-xs text-gray-500">{{ t('consent.identityNotice') }}</span>
              </span>
            </div>
            <p v-if="errors.termsAccepted" class="text-xs text-red-600">{{ errors.termsAccepted }}</p>
          </div>

          <!-- 提交按钮 -->
          <div>
            <button
              type="submit"
              :disabled="isSubmitting"
              class="auth-primary-button ui-btn-ripple group relative flex min-h-[48px] w-full items-center justify-center rounded-xl border border-blue-600 bg-blue-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ArrowPathIcon v-if="isSubmitting" class="animate-spin -ml-1 mr-3 h-5 w-5 text-white" aria-hidden="true" />
              {{ isSubmitting ? t('common.loading') : t('user.createAccount') }}
            </button>
          </div>
        </form>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, computed } from 'vue'
import { ArrowPathIcon, EyeIcon, EyeSlashIcon, UserPlusIcon } from '@heroicons/vue/24/outline'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { userAPI } from '../api/users.js'
import { useUserStore } from '../stores/user.js'
import CountrySelector from '../components/CountrySelector.vue'
import { validatePhoneI18n, normalizePhoneInput, getCountryInfo, getPhoneLengthRange, getPhoneLengthText } from '../utils/phoneValidation.js'
import { useToast } from '../composables/useToast.js'
import { describePasswordPolicyFailure } from '../utils/passwordPolicy.js'

// 国际化
const { t } = useI18n()

const router = useRouter()
const userStore = useUserStore()
const { success, error: showError } = useToast()

// 表单数据
const form = reactive({
  nickname: '',
  countryCode: '+66',
  phone: '',
  email: '',
  password: '',
  confirmPassword: '',
  referralCode: '',
  // 条款与年龄确认（第 54 轮）：自我声明（系统无法核实身份/年龄）
  termsAccepted: false,
  ageConfirmed: false
})

// 表单错误
const errors = ref({})

// 状态
const isSubmitting = ref(false)
const showPassword = ref(false)
const showConfirmPassword = ref(false)

// 计算属性：当前选中的国家信息
const currentCountry = computed(() => {
  const countryInfo = getCountryInfo(form.countryCode)
  if (countryInfo) {
    return {
      ...countryInfo,
      // 翻译国家名称
      name: t(`country.${countryInfo.name}`),
      // phoneLength 为 [min, max] 范围：maxlength 取最大值，提示文案用范围文本
      phoneLengthMax: getPhoneLengthRange(form.countryCode).max,
      phoneLengthText: getPhoneLengthText(form.countryCode)
    }
  }
  return null
})

// 处理国家变更
const handleCountryChange = () => {
  // 当国家变更时，清空手机号以避免格式错误
  form.phone = ''
  // 清除手机号相关错误
  if (errors.value.phone) {
    delete errors.value.phone
  }
}

// 表单验证
const validateForm = () => {
  const newErrors = {}

  /**
   * 条款与年龄确认（第 54 轮）
   *
   * 不用原生 input 的 `required` 属性 —— 原生会弹浏览器默认提示，
   * 与本页其它字段的自定义错误样式**双弹**，观感不一致。
   * 这里统一走 errors 提示。
   */
  if (!form.termsAccepted) {
    newErrors.termsAccepted = t('consent.termsRequired')
  }
  if (!form.ageConfirmed) {
    newErrors.ageConfirmed = t('consent.ageRequired')
  }

  // 昵称验证
  if (!form.nickname) {
    newErrors.nickname = t('validation.nicknameRequired')
  } else if (form.nickname.length > 50) {
    newErrors.nickname = t('validation.nicknameMaxLength')
  }

  // 国家区号验证
  if (!form.countryCode) {
    newErrors.countryCode = t('validation.countryRequired')
  }

  // 手机号验证（必填）
  if (!form.phone) {
    newErrors.phone = t('validation.phoneRequired')
  } else {
    const phoneValidation = validatePhoneI18n(form.phone, form.countryCode, t)
    if (!phoneValidation.isValid) {
      newErrors.phone = phoneValidation.message
    }
  }

  // 邮箱验证（可选）
  if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) {
    newErrors.email = t('validation.email')
  }

  // 密码验证
  if (!form.password) {
    newErrors.password = t('validation.passwordRequired')
  } else {
    const fail = describePasswordPolicyFailure(form.password)
    if (fail === 'short') {
      newErrors.password = t('validation.passwordMinLength')
    } else if (fail === 'digit') {
      newErrors.password = t('validation.passwordNeedsDigit')
    } else if (fail === 'letter') {
      newErrors.password = t('validation.passwordNeedsLetter')
    }
  }

  // 确认密码验证
  if (!form.confirmPassword) {
    newErrors.confirmPassword = t('validation.confirmPasswordRequired')
  } else if (form.password !== form.confirmPassword) {
    newErrors.confirmPassword = t('validation.confirmPassword')
  }

  errors.value = newErrors
  return Object.keys(newErrors).length === 0
}

// 提交表单
const handleSubmit = async () => {
  if (!validateForm()) {
    return
  }

  try {
    isSubmitting.value = true

    const userData = {
      nickname: form.nickname,
      country_code: form.countryCode,
      phone: normalizePhoneInput(form.phone),
      email: form.email || undefined,
      password: form.password,
      referral_code: form.referralCode || undefined,
      // 条款与年龄确认（第 54 轮）：服务端会强制这两个为 true
      terms_accepted: true,
      age_confirmed: true
    }

    const response = await userAPI.register(userData)

    if (response.data.success) {
      // 通过 userStore 写入认证信息：同步更新 Pinia 内存态，
      // 并触发 App.vue 的登录监听（导航状态、游客购物车合并）
      userStore.setAuth(response.data.data.user, response.data.data.token)
      
      success(t('user.registerSuccess'))
      
      // 跳转到首页
      router.push({ name: 'Home' })
    }
  } catch (error) {
    console.error('Registration failed:', error)

    // 按稳定错误码本地化（非中文界面下服务端中文 message 会被降级挪到 messageRaw，
    // 不能依赖 message 显示，否则只剩通用“注册失败请稍后重试”）
    const data = error.response?.data
    const rawMsg = String(data?.messageRaw || data?.message || '')
    if (data?.code === 'PHONE_ALREADY_REGISTERED' ||
        (data?.code === 'DUPLICATE' && (/手机|phone/i.test(rawMsg) || !rawMsg))) {
      showError(t('user.phoneAlreadyRegistered'))
    } else if (data?.code === 'EMAIL_ALREADY_REGISTERED') {
      showError(t('user.emailAlreadyRegistered'))
    } else if (data?.message) {
      showError(t('user.registerFailed') + ': ' + data.message)
    } else {
      showError(t('user.registerFailed') + '，' + t('error.tryLater'))
    }
  } finally {
    isSubmitting.value = false
  }
}
</script>

<style scoped>
.auth-input {
  transition: border-color 160ms ease, box-shadow 160ms ease, background-color 160ms ease;
}

.auth-input:focus {
  border-color: #3b82f6;
  box-shadow: 0 0 0 3px rgb(59 130 246 / 0.14);
}

.auth-consent {
  overflow-wrap: anywhere;
}
</style>