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
        {{ t('user.resetPasswordTitle') }}
      </h2>
      <p class="mt-2 text-center text-sm text-gray-600">
        {{ t('user.resetPasswordHint') }}
      </p>
    </div>

    <!-- 表单 -->
    <div class="mt-8 sm:mx-auto sm:w-full sm:max-w-md ui-slide-up" style="--ui-delay: 80ms">
      <div class="bg-white py-8 px-4 shadow-md sm:rounded-lg sm:px-10">
        <!-- 链接无效 / 过期 -->
        <div v-if="checked && !linkValid" class="text-center py-4">
          <ExclamationCircleIcon class="w-12 h-12 text-amber-500 mx-auto" />
          <p class="mt-4 text-sm text-gray-700">{{ linkMessage }}</p>
          <router-link
            to="/portal/login"
            class="mt-6 inline-flex items-center justify-center min-h-[44px] rounded-lg bg-blue-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
          >
            {{ t('user.backToLogin') }}
          </router-link>
        </div>

        <!-- 校验中 -->
        <div v-else-if="!checked" class="py-10 text-center text-sm text-gray-500">
          {{ t('common.loading') }}
        </div>

        <!-- 设置新密码 -->
        <form v-else class="space-y-6" @submit.prevent="handleSubmit">
          <p v-if="linkAccount" class="text-sm text-gray-600 text-center">
            {{ t('user.resetPasswordFor', { account: linkAccount }) }}
          </p>

          <div>
            <label for="new-password" class="block text-sm font-medium text-gray-700 mb-1">
              {{ t('user.newPassword') }} <span class="text-red-500">*</span>
            </label>
            <div class="relative">
              <input
                id="new-password"
                v-model="form.password"
                :type="showPassword ? 'text' : 'password'"
                required
                autocomplete="new-password"
                class="block w-full rounded-lg border border-gray-300 px-3 py-2.5 pr-12 text-base focus:border-blue-500 focus:ring-blue-500"
                :placeholder="t('user.newPasswordPlaceholder')"
              >
              <button
                type="button"
                aria-controls="new-password"
                class="absolute inset-y-0 right-0 flex min-h-[44px] w-11 min-w-[44px] items-center justify-center rounded-r-lg text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
                :aria-label="showPassword ? t('user.hidePassword') : t('user.showPassword')"
                @click="showPassword = !showPassword"
              >
                <EyeIcon v-if="!showPassword" class="h-5 w-5 text-current" aria-hidden="true" />
                <EyeSlashIcon v-else class="h-5 w-5 text-current" aria-hidden="true" />
              </button>
            </div>
            <p class="mt-1 text-xs text-gray-500">{{ t('user.passwordPolicyHint') }}</p>
          </div>

          <div>
            <label for="confirm-password" class="block text-sm font-medium text-gray-700 mb-1">
              {{ t('user.confirmPassword') }} <span class="text-red-500">*</span>
            </label>
            <div class="relative">
              <input
                id="confirm-password"
                v-model="form.confirm"
                :type="showConfirmPassword ? 'text' : 'password'"
                required
                autocomplete="new-password"
                class="block w-full rounded-lg border border-gray-300 px-3 py-2.5 pr-12 text-base focus:border-blue-500 focus:ring-blue-500"
                :aria-invalid="!!errors.confirm"
                :aria-describedby="errors.confirm ? 'reset-confirm-error' : undefined"
                :placeholder="t('user.confirmPasswordPlaceholder')"
              >
              <button
                type="button"
                aria-controls="confirm-password"
                class="absolute inset-y-0 right-0 flex min-h-[44px] w-11 min-w-[44px] items-center justify-center rounded-r-lg text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
                :aria-label="showConfirmPassword ? t('user.hidePassword') : t('user.showPassword')"
                @click="showConfirmPassword = !showConfirmPassword"
              >
                <EyeIcon v-if="!showConfirmPassword" class="h-5 w-5 text-current" aria-hidden="true" />
                <EyeSlashIcon v-else class="h-5 w-5 text-current" aria-hidden="true" />
              </button>
            </div>
            <p v-if="errors.confirm" id="reset-confirm-error" role="alert" class="mt-1 text-xs text-red-600">{{ errors.confirm }}</p>
          </div>

          <p v-if="formError" class="text-sm text-red-600 text-center">{{ formError }}</p>

          <button
            type="submit"
            :disabled="submitting"
            class="w-full flex items-center justify-center min-h-[44px] rounded-lg bg-blue-600 px-4 py-2.5 text-base font-semibold text-white hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {{ submitting ? t('common.submitting') : t('user.saveNewPassword') }}
          </button>

          <router-link
            to="/portal/login"
            class="flex items-center justify-center min-h-[44px] text-sm text-gray-600 hover:text-gray-900"
          >
            {{ t('user.backToLogin') }}
          </router-link>
        </form>
      </div>
    </div>
  </div>
</template>

<script setup>
/**
 * 门户：用一次性链接设置新密码（第 77 轮）
 *
 * ## 解决的问题
 *
 * 客户忘记密码时的自助重置依赖**短信通道**，线上没配 → `forgot-password` 返回 503，
 * 客户**永远回不来**。运营只能"重置出一个临时密码、线下告知" ——
 * 但传达密码本身有风险（截图/转发 = 账号被接管）。
 *
 * 链接里只有随机令牌（不是密码），用户点开**自己设**密码：
 * 传达一个链接比传达一个密码安全，而且不依赖短信通道。
 *
 * 令牌：**一次性**（用掉即失效）+ 24 小时过期 + 库里只存哈希。
 */
import { ref, reactive, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { KeyIcon, ExclamationCircleIcon, EyeIcon, EyeSlashIcon } from '@heroicons/vue/24/outline'
import api from '../api/index.js'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()

const checked = ref(false)
const linkValid = ref(false)
const linkMessage = ref('')
const linkAccount = ref('')
const submitting = ref(false)
const showPassword = ref(false)
const showConfirmPassword = ref(false)
const formError = ref('')

const form = reactive({ password: '', confirm: '' })
const errors = reactive({ confirm: '' })

const token = () => String(route.query.token || '')

onMounted(async () => {
  try {
    const res = await api.get('/users/password-reset-link', { params: { token: token() } })
    if (res.data?.success && res.data.data?.valid) {
      linkValid.value = true
      linkAccount.value = res.data.data.account || ''
    } else {
      linkValid.value = false
      linkMessage.value = res.data?.data?.message || t('user.resetLinkInvalid')
    }
  } catch (e) {
    linkValid.value = false
    linkMessage.value = t('user.resetLinkInvalid')
  } finally {
    checked.value = true
  }
})

const handleSubmit = async () => {
  errors.confirm = ''
  formError.value = ''
  if (form.password !== form.confirm) {
    errors.confirm = t('user.passwordMismatch')
    return
  }
  submitting.value = true
  try {
    const res = await api.post('/users/password-reset-link', { token: token(), password: form.password })
    if (res.data?.success) {
      router.push('/portal/login?reset=1')
      return
    }
    formError.value = res.data?.message || t('user.resetPasswordFailed')
  } catch (e) {
    formError.value = e?.response?.data?.message || t('user.resetPasswordFailed')
  } finally {
    submitting.value = false
  }
}
</script>
