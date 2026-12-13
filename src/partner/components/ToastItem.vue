<template>
  <div
    data-testid="toast"
    :role="toast.type === 'error' || toast.type === 'warning' ? 'alert' : 'status'"
    :aria-live="toast.type === 'error' || toast.type === 'warning' ? 'assertive' : 'polite'"
    aria-atomic="true"
    :class="[
      'partner-toast w-full sm:min-w-[20rem] max-w-md p-3 sm:p-4 rounded-xl border border-l-4 bg-white shadow-strong backdrop-blur-sm',
      'transform transition-all duration-300 ease-in-out',
      toastClasses,
      { 'opacity-0 scale-95': !toast.visible }
    ]"
  >
    <div class="flex items-start gap-3">
      <div class="shrink-0">
        <component :is="iconComponent" :class="['w-5 h-5', iconClasses]" />
      </div>
      <div class="flex-1 min-w-0">
        <p :class="['text-sm font-medium leading-relaxed [overflow-wrap:anywhere]', textClasses]">{{ toast.message }}</p>
        <!-- 可选操作按钮：例：加入清单后直接「去提交订单」，少点两次 -->
        <button
          v-if="toast.action && toast.action.label"
          type="button"
          class="mt-2 inline-flex min-h-[44px] touch-manipulation items-center rounded-lg border border-primary-100 bg-primary-50 px-3 py-2 text-sm font-semibold text-primary-800 shadow-sm hover:bg-primary-100"
          @click="onAction"
        >
          {{ toast.action.label }}
        </button>
      </div>
      <button
        type="button"
        class="-my-2 -mr-2 flex min-h-[44px] min-w-[44px] shrink-0 touch-manipulation items-center justify-center rounded-full"
        :class="closeButtonClasses"
        @click="$emit('close', toast.id)"
        :aria-label="$t('common.close')"
      >
        <XMarkIcon class="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
    <div v-if="toast.duration > 0" class="mt-2 h-1 bg-black/10 rounded-full overflow-hidden">
      <div
        :class="['h-full rounded-full', progressClasses]"
        :style="{ animation: `toast-progress ${toast.duration}ms linear forwards` }"
      />
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'

import {
  CheckCircleIcon,
  ExclamationTriangleIcon,
  XCircleIcon,
  InformationCircleIcon,
  XMarkIcon
} from '@heroicons/vue/24/outline'

const props = defineProps({
  toast: { type: Object, required: true }
})

const emit = defineEmits(['close'])

/** 点击提示条上的操作按钮（如「去提交订单」）→ 执行后关掉提示 */
function onAction () {
  props.toast.action?.onClick?.()
  emit('close', props.toast.id)
}

const iconComponent = computed(() => {
  const icons = {
    success: CheckCircleIcon,
    error: XCircleIcon,
    warning: ExclamationTriangleIcon,
    info: InformationCircleIcon
  }
  return icons[props.toast.type] || InformationCircleIcon
})

const toastClasses = computed(() => {
  const c = {
    success: 'border-green-200 border-l-green-500',
    error: 'border-red-200 border-l-red-500',
    warning: 'border-amber-200 border-l-amber-500',
    info: 'border-blue-200 border-l-blue-500'
  }
  return c[props.toast.type] || c.info
})

const iconClasses = computed(() => {
  const c = {
    success: 'text-green-500',
    error: 'text-red-500',
    warning: 'text-yellow-500',
    info: 'text-blue-500'
  }
  return c[props.toast.type] || c.info
})

const textClasses = computed(() => {
  const c = {
    success: 'text-green-800',
    error: 'text-red-800',
    warning: 'text-yellow-800',
    info: 'text-blue-800'
  }
  return c[props.toast.type] || c.info
})

const closeButtonClasses = computed(() => {
  const c = {
    success: 'text-green-600 hover:bg-green-100',
    error: 'text-red-600 hover:bg-red-100',
    warning: 'text-yellow-600 hover:bg-yellow-100',
    info: 'text-blue-600 hover:bg-blue-100'
  }
  return c[props.toast.type] || c.info
})

const progressClasses = computed(() => {
  const c = {
    success: 'bg-green-400',
    error: 'bg-red-400',
    warning: 'bg-yellow-400',
    info: 'bg-blue-400'
  }
  return c[props.toast.type] || c.info
})
</script>

<style scoped>
@keyframes toast-progress {
  from {
    width: 100%;
  }
  to {
    width: 0%;
  }
}
</style>
