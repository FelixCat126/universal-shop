<template>
  <div class="min-h-screen bg-gray-50 flex flex-col justify-center py-12 sm:px-6 lg:px-8">
    <div class="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
      <div class="ui-scale-in bg-white py-8 px-4 shadow-md sm:rounded-lg sm:px-10 text-center">
        <!-- 404 图标（轻微漂浮） -->
        <div class="mx-auto flex items-center justify-center h-32 w-32 rounded-full bg-gradient-to-br from-red-50 to-red-100 mb-6 nf-float">
          <ExclamationTriangleIcon class="h-16 w-16 text-red-600" />
        </div>

        <!-- 错误信息 -->
        <h2 class="text-3xl font-bold text-gray-900 mb-2">
          {{ $t('error.notFound') }}
        </h2>

        <p class="text-gray-600 mb-8">
          {{ $t('error.notFoundDesc') }}
        </p>

        <!-- 操作按钮：主按钮 + 次按钮，桌面横排、移动端纵排 -->
        <div class="flex flex-col sm:flex-row gap-3">
          <button
            @click="$router.push({ name: 'Home' })"
            class="ui-btn-ripple flex-1 btn btn-primary"
          >
            {{ $t('common.home') }}
          </button>

          <button
            @click="$router.back()"
            class="flex-1 btn btn-outline"
          >
            {{ $t('common.back') }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ExclamationTriangleIcon } from '@heroicons/vue/24/outline'
import { useI18n } from 'vue-i18n'
import { onMounted, watch } from 'vue'
import { setPageSeo } from '../utils/seo.js'

const { t, locale } = useI18n()

// 跟随当前语言更新页面标题（第 86 轮 · L6）：
// 与 App.vue 走**同一个** setPageSeo()，格式统一成「标题 - Universal Shop」
const syncTitle = () => {
  setPageSeo({ title: t('error.notFound') })
}
onMounted(syncTitle)
watch(locale, syncTitle)
</script>

<style scoped>
/* 404 图标轻微漂浮 */
@keyframes nf-float {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-6px); }
}
.nf-float {
  animation: nf-float 3s ease-in-out infinite;
}

@media (prefers-reduced-motion: reduce) {
  .nf-float {
    animation: none;
  }
}
</style>
