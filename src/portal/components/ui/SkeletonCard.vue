<template>
  <div class="sk-card" aria-hidden="true">
    <div class="sk-image" />
    <div class="sk-body">
      <div class="sk-title">
        <div class="sk-line sk-line-lg w-3/4" />
        <div class="sk-line sk-line-lg w-1/2" />
      </div>
      <div class="sk-footer">
        <div class="sk-meta">
          <div class="sk-line sk-line-price w-1/2" />
          <div class="sk-line sk-line-sm w-1/4" />
        </div>
        <div class="sk-actions">
          <div class="sk-button" />
          <div class="sk-button sk-button-primary" />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
// 商品卡片骨架：图片、标题、价格库存与双按钮均与 portal Home 新卡片对齐
// 用法：<SkeletonCard v-for="i in 8" :key="i" />
</script>
