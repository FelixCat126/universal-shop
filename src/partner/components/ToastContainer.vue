<template>
  <Teleport to="body">
    <div
      class="pointer-events-none fixed left-0 right-0 top-0 z-[9999] space-y-2 sm:left-auto sm:right-0 sm:w-full sm:max-w-md"
      :style="{
        paddingTop: 'max(0.75rem, env(safe-area-inset-top, 0px))',
        paddingRight: 'max(0.75rem, env(safe-area-inset-right, 0px))',
        paddingLeft: 'max(0.75rem, env(safe-area-inset-left, 0px))'
      }"
    >
      <TransitionGroup name="toast" tag="div">
        <ToastItem
          v-for="toast in toasts"
          :key="toast.id"
          :toast="toast"
          class="pointer-events-auto"
          @close="hideToast"
        />
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<script setup>
import { useToast } from '../composables/useToast.js'
import ToastItem from './ToastItem.vue'

const { toasts, hideToast } = useToast()
</script>

<style scoped>
.toast-enter-active,
.toast-leave-active {
  transition: all 0.3s ease;
}
.toast-enter-from {
  opacity: 0;
  transform: translateY(-8px);
}
.toast-leave-to {
  opacity: 0;
  transform: translateY(-8px) scale(0.98);
}
</style>
