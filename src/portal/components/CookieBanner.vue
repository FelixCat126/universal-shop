<template>
  <!--
    Cookie / 本地存储告知横幅（第 54 轮）

    为什么需要：可商用商城在欧盟 GDPR / 泰国 PDPA 语境下，
    必须在**使用非必要存储前**告知用户。本站只用 localStorage 存
    登录态、语言与币种偏好（不用于广告追踪），所以这是一条**告知**而非拦截。

    为什么用 localStorage 而不是 Cookie：
    本站**根本没有用 Cookie**（认证走 Authorization 头 + localStorage），
    这条横幅告知的是"我们用了浏览器本地存储"这件事本身，
    状态存在哪儿无所谓 —— 与全站其它持久化保持一致即可（不引入 cookie 机制）。

    同意状态落盘（连"拒绝"也落）→ 不会每次打开都弹。
  -->
  <div
    v-if="visible"
    class="fixed bottom-0 inset-x-0 z-40 border-t border-gray-200 bg-white/95 backdrop-blur px-4 py-3 shadow-[0_-2px_8px_rgba(0,0,0,0.06)]"
    role="region"
    :aria-label="t('cookie.title')"
  >
    <!--
      布局（第 75 轮）：**标题与按钮同一行**，正文另起一行。
      原来手机端是"标题+正文+链接"一块、按钮再单独一行 →
      横幅在手机上占掉约 1/3 屏，**商品列表被挡在下面**（首次访客第一眼看到的是声明，不是货）。
      现在按钮右上、正文两行 → 省下一整行（约 48px）。
    -->
    <div class="mx-auto flex max-w-5xl flex-col gap-1.5">
      <div class="flex items-start justify-between gap-3">
        <p class="font-medium text-gray-900 text-sm">{{ t('cookie.title') }}</p>
        <button
          type="button"
          class="shrink-0 min-h-[44px] rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
          @click="accept"
        >
          {{ t('cookie.accept') }}
        </button>
      </div>
      <p class="text-xs leading-relaxed text-gray-600">
        {{ t('cookie.body') }}
        <!--
          链接单独占一行、给 32px 热区（ML-6 的底线）：
          塞进正文里它只有 20px 高（text-xs 的行高）→ 违反触控热区护栏。
        -->
        <router-link
          to="/privacy"
          class="mt-0.5 inline-flex items-center min-h-[32px] text-blue-600 underline hover:text-blue-700"
        >{{ t('legal.privacyLink') }}</router-link>
      </p>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { hasCookieConsent, recordCookieConsent } from '../utils/consent.js'

const { t } = useI18n()

const visible = ref(false)

function accept () {
  // 记录同意 + 广播（第 64 轮：手机端固定购买栏要知道横幅让位了）
  recordCookieConsent()
  visible.value = false
}

onMounted(() => {
  visible.value = !hasCookieConsent()
})
</script>
