<template>
  <div class="min-h-screen bg-gray-50 flex flex-col justify-center py-12 sm:px-6 lg:px-8">
    <!-- 头部 -->
    <div class="ui-slide-up sm:mx-auto sm:w-full sm:max-w-md">
      <div class="flex justify-center">
        <div class="w-16 h-16 bg-blue-600 rounded-full flex items-center justify-center ui-scale-in shadow-md">
          <KeyIcon class="w-8 h-8 text-white" />
        </div>
      </div>
      <h2 class="mt-6 text-center text-3xl font-extrabold text-gray-900">
        {{ t('user.forgotPassword') }}
      </h2>
      <p class="mt-2 text-center text-sm text-gray-600">
        {{ t('user.forgotPasswordHint') }}
      </p>
    </div>

    <!-- 表单 -->
    <div class="mt-8 sm:mx-auto sm:w-full sm:max-w-md ui-slide-up" style="--ui-delay: 80ms">
      <div class="bg-white py-8 px-4 shadow-md sm:rounded-lg sm:px-10">
        <form class="space-y-6" @submit.prevent="handleSubmit">
          <!-- 手机号 -->
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1">
              {{ t('user.phone') }} <span class="text-red-500">*</span>
            </label>
            <div class="flex flex-col gap-2 sm:flex-row sm:items-stretch sm:gap-3">
              <div class="w-full shrink-0 sm:w-[7rem]">
                <CountrySelector
                  v-model="form.countryCode"
                  :placeholder="t('common.selectCountry')"
                  :error="errors.countryCode"
                />
              </div>
              <div class="min-w-0 flex-1 flex flex-col justify-start">
                <input
                  id="reset-phone"
                  v-model="form.phone"
                  type="tel"
                  required
                  autocomplete="tel"
                  :maxlength="currentCountry?.phoneLengthMax || 11"
                  class="ui-input-focus block w-full h-10 px-3 border border-gray-300 rounded-md text-sm leading-5 text-gray-900 placeholder-gray-400 focus:outline-none"
                  :class="{ 'border-red-500': errors.phone }"
                  :aria-invalid="!!errors.phone"
                  :aria-describedby="errors.phone ? 'forgot-phone-error' : undefined"
                  :placeholder="t('user.phoneInputPlaceholder', { length: currentCountry?.phoneLengthText || '11' })"
                />
                <p v-if="errors.phone" id="forgot-phone-error" role="alert" class="mt-1 text-xs text-red-600">{{ errors.phone }}</p>
              </div>
            </div>
          </div>

          <!-- 滑块验证码 -->
          <div class="flex justify-center">
            <SliderCaptcha ref="captchaRef" @verify="onCaptchaVerify" />
          </div>

          <!-- 验证码 + 新密码（发送成功后才展开） -->
          <template v-if="otpSent">
            <div>
              <label for="reset-otp" class="block text-sm font-medium text-gray-700">
                {{ t('user.otpCode') }} <span class="text-red-500">*</span>
              </label>
              <div class="mt-1 flex gap-2">
                <input
                  id="reset-otp"
                  v-model="form.otp"
                  type="text"
                  inputmode="numeric"
                  required
                  maxlength="8"
                  class="ui-input-focus block w-full h-10 px-3 border border-gray-300 rounded-md text-sm leading-5 text-gray-900 placeholder-gray-400 focus:outline-none"
                  :class="{ 'border-red-500': errors.otp }"
                  :aria-invalid="!!errors.otp"
                  :aria-describedby="errors.otp ? 'forgot-otp-error' : undefined"
                  :placeholder="t('user.otpPlaceholder')"
                />
                <button
                  type="button"
                  class="shrink-0 rounded-md border border-gray-300 px-3 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                  :disabled="resendCooldown > 0"
                  @click="resendOtp"
                >
                  {{ resendCooldown > 0 ? `${resendCooldown}s` : t('user.resendOtp') }}
                </button>
              </div>
              <p v-if="errors.otp" id="forgot-otp-error" role="alert" class="mt-1 text-xs text-red-600">{{ errors.otp }}</p>
            </div>

            <div>
              <label for="reset-password" class="block text-sm font-medium text-gray-700">
                {{ t('user.newPassword') }} <span class="text-red-500">*</span>
              </label>
              <div class="mt-1 relative">
                <input
                  id="reset-password"
                  v-model="form.newPassword"
                  :type="showPassword ? 'text' : 'password'"
                  autocomplete="new-password"
                  required
                  class="ui-input-focus appearance-none block w-full px-3 py-2 pr-10 border border-gray-300 rounded-md placeholder-gray-400 focus:outline-none text-sm"
                  :class="{ 'border-red-500': errors.newPassword }"
                  :aria-invalid="!!errors.newPassword"
                  :aria-describedby="errors.newPassword ? 'forgot-password-error' : undefined"
                  :placeholder="t('user.newPasswordPlaceholder')"
                />
                <button
                  type="button"
                  class="absolute inset-y-0 right-0 flex items-center px-3 text-gray-400 hover:text-gray-600"
                  :aria-label="t('user.togglePassword')"
                  @click="showPassword = !showPassword"
                >
                  <EyeIcon v-if="showPassword" class="w-5 h-5" />
                  <EyeSlashIcon v-else class="w-5 h-5" />
                </button>
              </div>
              <p v-if="errors.newPassword" id="forgot-password-error" role="alert" class="mt-1 text-xs text-red-600">{{ errors.newPassword }}</p>
              <p class="mt-1 text-xs text-gray-500">{{ t('validation.passwordPolicyHint') }}</p>
            </div>
          </template>

            <!-- 错误 / 成功提示 -->
            <p v-if="!smsConfigured" class="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
              {{ t('user.smsNotConfigured') }}
            </p>
            <p v-if="errorMessage" class="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
              {{ errorMessage }}
            </p>
          <p v-if="successMessage" class="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">
            {{ successMessage }}
          </p>

          <button
            type="submit"
            :disabled="submitting || !smsConfigured"
            class="ui-btn-ripple w-full flex justify-center py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {{ submitting ? t('common.loading') : (otpSent ? t('user.resetPassword') : t('user.sendOtp')) }}
          </button>
        </form>
      </div>
    </div>

    <div class="mt-6 text-center">
      <router-link
        to="/login"
        class="inline-flex items-center text-sm text-gray-600 hover:text-gray-900 py-1.5 -my-1"
      >
        <ArrowLeftIcon class="w-4 h-4 mr-1" />
        {{ t('common.back') }}
      </router-link>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import {
  KeyIcon,
  EyeIcon,
  EyeSlashIcon,
  ArrowLeftIcon
} from '@heroicons/vue/24/outline'
import api from '../api/index.js'
import CountrySelector from '../components/CountrySelector.vue'
import SliderCaptcha from '../components/SliderCaptcha.vue'
import { useToast } from '../composables/useToast.js'
import { validatePhoneI18n, normalizePhoneInput, getCountryInfo, getPhoneLengthRange, getPhoneLengthText } from '../utils/phoneValidation.js'
import { describePasswordPolicyFailure } from '../utils/passwordPolicy.js'
import { loadPublicConfig } from '../../utils/publicConfig.js'

const { t, locale } = useI18n()
const router = useRouter()
const { success: showToastSuccess } = useToast()

const form = reactive({
  countryCode: '+66',
  phone: '',
  otp: '',
  newPassword: ''
})
const errors = reactive({ countryCode: '', phone: '', otp: '', newPassword: '' })
const showPassword = ref(false)
const submitting = ref(false)
const otpSent = ref(false)
const errorMessage = ref('')
const successMessage = ref('')
const captchaRef = ref(null)
const resendCooldown = ref(0)
// 短信通道未部署时整个流程不可用：入口与直达 URL 都要拦住
const smsConfigured = ref(false)

let cooldownTimer = null

const currentCountry = computed(() => {
  const info = getCountryInfo(form.countryCode)
  if (!info) return null
  return {
    ...info,
    name: t(`country.${info.name}`),
    phoneLengthMax: getPhoneLengthRange(form.countryCode).max,
    phoneLengthText: getPhoneLengthText(form.countryCode)
  }
})

const clearErrors = () => {
  errors.countryCode = ''
  errors.phone = ''
  errors.otp = ''
  errors.newPassword = ''
  errorMessage.value = ''
  successMessage.value = ''
}

const startCooldown = () => {
  resendCooldown.value = 60
  if (cooldownTimer) clearInterval(cooldownTimer)
  cooldownTimer = setInterval(() => {
    resendCooldown.value -= 1
    if (resendCooldown.value <= 0) {
      clearInterval(cooldownTimer)
      cooldownTimer = null
    }
  }, 1000)
}

const validatePhone = () => {
  const result = validatePhoneI18n(form.phone, form.countryCode, t)
  if (!result.isValid) {
    errors.phone = result.message
    return false
  }
  errors.phone = ''
  return true
}

/** 滑块验证通过 → 拿到 token/answer，发起 OTP 请求 */
const onCaptchaVerify = async (answer) => {
  const token = captchaRef.value?.token
  if (!token) return
  submitting.value = true
  clearErrors()
  try {
    const { data } = await api.post('/users/forgot-password', {
      country_code: form.countryCode,
      phone: normalizePhoneInput(form.phone),
      captcha_token: token,
      captcha_answer: answer
    })
    if (data?.success) {
      otpSent.value = true
      successMessage.value = data.message || t('user.otpSent')
      showToastSuccess(data.message || t('user.otpSent'))
      captchaRef.value?.showSuccess()
      startCooldown()
      // 开发环境后端会回传 dev_otp，便于本地验证完整流程
      if (data.dev_otp) {
        form.otp = String(data.dev_otp)
        successMessage.value += ` (dev: ${data.dev_otp})`
      }
    } else {
      errorMessage.value = data?.message || t('common.error')
      captchaRef.value?.showFailed()
      captchaRef.value?.refresh()
    }
  } catch (err) {
    const status = err.response?.status
    const data = err.response?.data
    if (status === 428) {
      // 验证码无效/过期：重置滑块让用户重来
      errorMessage.value = data?.message || t('user.captchaInvalid')
      captchaRef.value?.showFailed()
      captchaRef.value?.refresh()
    } else {
      errorMessage.value = data?.message || t('common.error')
    }
  } finally {
    submitting.value = false
  }
}

/**
 * 重发验证码：滑块 token 是一次性消费，服务端核销后不可复用，
 * 因此重发必须让用户重新拖动滑块（不能静默用旧 token 重试）
 */
const resendOtp = () => {
  if (resendCooldown.value > 0) return
  if (!validatePhone()) return
  otpSent.value = false
  form.otp = ''
  errorMessage.value = ''
  successMessage.value = t('user.otpResendHint')
  captchaRef.value?.refresh()
}

const handleSubmit = async () => {
  clearErrors()

  if (!otpSent.value) {
    // 未发送验证码：校验手机号后等滑块触发
    if (!validatePhone()) return
    if (!captchaRef.value) {
      errorMessage.value = t('user.captchaInvalid')
      return
    }
    captchaRef.value?.showFailed()
    return
  }

  if (!form.otp) {
    errors.otp = t('user.otpRequired')
    return
  }
  const policy = describePasswordPolicyFailure(form.newPassword)
  if (policy) {
    const keyMap = {
      short: 'validation.passwordMinLength',
      digit: 'validation.passwordNeedsDigit',
      letter: 'validation.passwordNeedsLetter'
    }
    errors.newPassword = t(keyMap[policy] || 'validation.password')
    return
  }

  submitting.value = true
  try {
    const { data } = await api.post('/users/reset-password', {
      country_code: form.countryCode,
      phone: normalizePhoneInput(form.phone),
      otp: form.otp,
      new_password: form.newPassword
    })
    if (data?.success) {
      showToastSuccess(data.message || t('user.passwordResetOk'))
      router.push('/login')
    } else {
      routeResetError(data, t('user.otpInvalid'))
    }
  } catch (err) {
    const data = err.response?.data
    routeResetError(data, t('common.error'))
  } finally {
    submitting.value = false
  }
}

/**
 * 把「重置密码」的服务端错误分到**具体字段**上（第 8 轮）
 *
 * ## 为什么不能用文案分流
 *
 * 原来是 `if (/验证码|otp/i.test(msg))` —— 靠**中文文案**判断。
 * 但服务端消息只有中文，非中文界面会被 `serverMessageLocale` **降级**
 * （`message` 被删掉、原文挪进 `messageRaw`）→
 * 泰文/英文界面下 `msg` 变成通用提示 → **验证码错误落到了密码框上**。
 *
 * ## 现在的分流依据（**不依赖文案**）
 *
 *   1. 服务端给了机器可读的 `code` / `field` / `errors[].field` → 直接用
 *   2. 兜底：用**本地同一套**密码策略再判一次
 *      （`describePasswordPolicyFailure` 与服务端逐条对齐，
 *        有 `tests/vue/passwordPolicyParity.test.js` 守着）
 *      → 策略不通过 = 密码问题（落 newPassword）；否则 = 验证码问题（落 otp）
 *
 * @param {object|undefined} data 服务端响应体
 * @param {string} fallback 没有可用文案时的兜底
 */
const RESET_ERROR_CODE_FIELD = {
  OTP_INVALID: 'otp',
  OTP_EXPIRED: 'otp',
  INVALID_OTP: 'otp',
  VERIFICATION_CODE_INVALID: 'otp',
  PASSWORD_POLICY_FAILED: 'newPassword',
  WEAK_PASSWORD: 'newPassword',
  // 第 86 轮 · M8：服务端还有别的策略类 code，一律落 newPassword
  PASSWORD_TOO_SHORT: 'newPassword',
  PASSWORD_TOO_WEAK: 'newPassword',
  INVALID_PASSWORD: 'newPassword'
}

/**
 * 服务端给出的字段名 → 本地 errors 的键。
 *
 * 第 86 轮 · M8 补上「策略」相关的字段：
 * 服务端可能把策略错误放在 `field: 'policy'` / `policy: { message }`
 * / `policy_message` 里 —— 不映射的话就会掉进 OTP 分支，
 * **密码框上的错误被显示到验证码框上**。
 */
const FIELD_TO_ERROR_KEY = {
  otp: 'otp',
  code: 'otp',
  verification_code: 'otp',
  newPassword: 'newPassword',
  new_password: 'newPassword',
  password: 'newPassword',
  policy: 'newPassword',
  password_policy: 'newPassword'
}

/**
 * 服务端把「密码策略的原因」放在哪些字段里。
 *
 * 优先级：policy.message → policy_message → data.message
 * （message 在非中文界面会被降级掉，所以优先用 policy 里的原文）
 */
const readPolicyMessage = (data) => {
  if (!data || typeof data !== 'object') return ''
  if (data.policy && typeof data.policy === 'object' && typeof data.policy.message === 'string') {
    return data.policy.message
  }
  if (typeof data.policy_message === 'string') return data.policy_message
  if (typeof data.policy === 'string') return data.policy
  if (typeof data.message === 'string') return data.message
  return ''
}

/** 从服务端响应里取出「机器可读」的字段名（没有就返回 null） */
const readErrorField = (data) => {
  if (!data || typeof data !== 'object') return null
  if (typeof data.field === 'string') return data.field
  if (typeof data.code === 'string' && RESET_ERROR_CODE_FIELD[data.code]) {
    return RESET_ERROR_CODE_FIELD[data.code]
  }
  if (Array.isArray(data.errors) && data.errors.length) {
    const f = data.errors[0]?.field
    if (typeof f === 'string') return f
  }
  // 第 86 轮 · M8：服务端把策略信息放在 policy / policy_message 里
  if (data.policy && typeof data.policy === 'object') {
    if (typeof data.policy.field === 'string') return data.policy.field
    return 'policy'
  }
  if (typeof data.policy_message === 'string') return 'policy'
  return null
}

/** 本地密码策略的失败原因 → i18n key */
const POLICY_KEY_MAP = {
  short: 'validation.passwordMinLength',
  digit: 'validation.passwordNeedsDigit',
  letter: 'validation.passwordNeedsLetter'
}

/**
 * 把服务端错误落到对应字段上。
 *
 * 落点顺序（第 86 轮 · M8）：
 *
 *   1. 服务端给了**机器可读**的字段（code / field / errors[].field / policy）
 *      → 直接用；密码策略类一律落 `newPassword`（原来会掉进 OTP 分支，
 *      把「密码太短」显示到**验证码框**上）
 *   2. 兜底：先用**本地**密码策略判断当前密码是否不满足策略
 *      → 能判断就落 `newPassword`
 *   3. 再落到 `otp`（这个端点上服务端能拒的只有验证码/策略两类）
 */
const routeResetError = (data, fallback) => {
  const field = readErrorField(data)
  const key = field ? FIELD_TO_ERROR_KEY[field] : null

  // 服务端给了机器可读字段 → 直接用
  if (key) {
    if (key === 'newPassword') {
      // 中文界面：用服务端那句（更具体）；非中文界面：服务端那句已被降级删掉
      // → 换成本地化文案（别把 policy.message / messageRaw 的中文甩给泰文/英文用户）
      const local = describePasswordPolicyFailure(form.newPassword)
      const zh = locale.value === 'zh-CN'
      errors.newPassword = data?.message ||
        (zh ? readPolicyMessage(data) : '') ||
        (local ? t(POLICY_KEY_MAP[local] || 'validation.password') : t('validation.password'))
    } else {
      errors[key] = data?.message || fallback
    }
    return
  }

  // 兜底 1：本地再判一次密码策略（与服务端逐条对齐）
  const policy = describePasswordPolicyFailure(form.newPassword)
  if (policy) {
    errors.newPassword = t(POLICY_KEY_MAP[policy] || 'validation.password')
    return
  }

  // 兜底 2：其余情况按验证码处理（这个端点上服务端能拒的只有验证码/策略两类）
  errors.otp = data?.message || t('user.otpInvalid')
}

onMounted(async () => {
  // 默认区号：优先浏览器推断，其次泰国
  try {
    const region = navigator.language?.split('-')[1]
    const info = getCountryInfo(`+${region}`)
    if (info) form.countryCode = `+${region}`
  } catch {
    form.countryCode = '+66'
  }
  // 短信通道是否可用（公开配置下发 sms_configured）
  try {
    const cfg = await loadPublicConfig()
    smsConfigured.value = Boolean(cfg?.sms_configured)
  } catch {
    smsConfigured.value = false
  }
})

onBeforeUnmount(() => {
  if (cooldownTimer) clearInterval(cooldownTimer)
})
</script>
