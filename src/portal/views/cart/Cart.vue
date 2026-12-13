<template>
  <div class="cart-page min-h-screen bg-slate-50">
    <!-- 二级页 slim 页头：全局 sticky 顶栏之上不再重复导航，仅保留返回/标题/清空 -->
    <div class="border-b border-slate-200/80 bg-white/90">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div class="flex items-center justify-between h-11">
          <button
            @click="goBack"
            class="flex items-center text-sm text-gray-600 hover:text-gray-900 py-2.5 -my-2.5 min-h-[44px]"
          >
            <ArrowLeftIcon class="h-4 w-4 mr-1.5" />
            {{ t('common.back') }}
          </button>

          <h1 class="text-sm font-medium text-gray-500">{{ t('cart.title') }} ({{ cartStore.itemCount }})</h1>

          <!-- 清空购物车按钮 -->
          <button
            v-if="!cartStore.isEmpty"
            @click="showClearModal = true"
            class="inline-flex min-h-[44px] items-center rounded-lg px-2 text-sm font-medium text-slate-500 transition-colors hover:bg-red-50 hover:text-red-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
          >
            {{ t('cart.clear') }}
          </button>
          <div v-else class="w-8"></div>
        </div>
      </div>
    </div>

    <!-- 加载状态：骨架屏 -->
    <div
      v-if="cartStore.isLoading"
      class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-8 space-y-4"
      aria-busy="true"
    >
      <div class="sk-list-item" v-for="i in 3" :key="i">
        <div class="sk-avatar" />
        <div class="sk-body">
          <div class="sk-line sk-line-lg w-3/4" />
          <div class="sk-line" />
          <div class="sk-line sk-line-sm w-1/2" />
        </div>
      </div>
    </div>

    <!-- 购物车内容 -->
    <div v-else class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-8">
      <!--
        库存检查失败横幅（第 8 轮）

        以前 checkStock() 的失败被完全丢掉（返回值没人接），页面继续显示
        **过期的库存数字** —— 用户看到的"还有 3 件"可能是几小时前的。
        这里把失败显式画出来，并给一个「重试」入口；
        检查没过之前**不允许结算**（免得带着过期库存下单）。
      -->
      <div
        v-if="stockCheckError"
        class="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 flex flex-wrap items-center gap-3 justify-between"
        role="alert"
      >
        <span class="text-sm text-red-800">{{ t('cart.stockCheckFailed') }}</span>
        <button
          type="button"
          class="px-3 py-1.5 rounded-md bg-red-600 text-white text-xs font-medium hover:bg-red-700 disabled:opacity-60"
          :disabled="stockChecking"
          @click="runStockCheck"
        >
          {{ stockChecking ? t('common.loading') : t('common.retry') }}
        </button>
      </div>

      <!-- 空购物车状态 -->
      <div v-if="cartStore.isEmpty" class="cart-empty-card ui-slide-up rounded-2xl border border-slate-200 bg-white px-5 py-12 text-center shadow-[0_8px_30px_rgba(15,23,42,0.04)] sm:py-16">
        <div class="mx-auto mb-5 flex h-20 w-20 items-center justify-center rounded-2xl bg-blue-50 text-blue-500">
          <ShoppingCartIcon class="h-full w-full" />
        </div>
        <h3 class="text-lg font-medium text-gray-900 mb-2">
          {{ t('cart.empty') }}
        </h3>
        <p class="text-gray-500 mb-6">
          {{ t('cart.emptyDesc') }}
        </p>
        <router-link
          :to="{ name: 'Home' }"
          class="ui-hover-lift inline-flex min-h-[44px] items-center rounded-xl border border-blue-600 bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
        >
          {{ t('cart.continue') }}
        </router-link>
      </div>

      <!-- 购物车商品列表 -->
      <div v-else class="lg:grid lg:grid-cols-12 lg:gap-x-12 lg:items-start">
        <!-- 商品列表区域 -->
        <div class="lg:col-span-7">
          <div class="space-y-4">
            <TransitionGroup name="cart-item" tag="div">
              <div
                v-for="item in cartStore.items"
                :key="item.id"
                class="cart-item-card rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_4px_20px_rgba(15,23,42,0.035)] transition-shadow hover:shadow-[0_10px_28px_rgba(15,23,42,0.07)] sm:p-5"
              >
                <!-- 失效商品/套餐：已被删除，展示占位并禁选，仅允许移除 -->
                <div v-if="isItemUnavailable(item)" class="flex items-center justify-between gap-4">
                  <div class="flex items-center space-x-4 min-w-0">
                    <img
                      :src="item.offShelf ? (item.bundle?.image || item.product?.image_url || defaultImage) : defaultImage"
                      alt=""
                      class="h-16 w-16 sm:h-20 sm:w-20 rounded-md object-cover opacity-50"
                    />
                    <div class="min-w-0">
                      <!-- 下架商品/套餐保留名称，用户能看出是哪一件需要删 -->
                      <h3 class="text-base sm:text-lg font-medium text-gray-400">
                        {{ item.offShelf ? (getCurrentLanguageValue(item.bundle || item.product, 'name') || t('cart.productUnavailable')) : t('cart.productUnavailable') }}
                      </h3>
                      <p class="text-sm text-gray-400 mt-1">
                        {{ item.offShelf ? t('cart.productOffShelf') : t('cart.productUnavailableDesc') }}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    @click="removeItem(item)"
                    :aria-label="t('cart.remove')"
                    :disabled="updating.has(item.id)"
                    class="cart-remove-button flex h-11 min-h-[44px] w-11 min-w-[44px] flex-shrink-0 items-center justify-center rounded-lg text-sm text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500 disabled:opacity-40"
                  >
                    <TrashIcon class="h-4 w-4" />
                  </button>
                </div>
                <!-- 组合套餐行：图/名/套餐标/组件摘要/数量步进/小计 -->
                <template v-else-if="item.bundle">
                <div class="cart-item-grid grid grid-cols-[4rem_minmax(0,1fr)_2.75rem] items-start gap-3 sm:grid-cols-[5rem_minmax(0,1fr)_auto_auto] sm:items-center sm:gap-4">
                  <!-- 套餐图片 -->
                  <div class="flex-shrink-0">
                    <img
                      :src="item.bundle.image || defaultImage"
                      :alt="getCurrentLanguageValue(item.bundle, 'name')"
                      class="h-16 w-16 sm:h-20 sm:w-20 rounded-md object-cover"
                    />
                  </div>

                  <!-- 套餐信息 -->
                  <div class="flex-1 min-w-0">
                    <div class="flex items-center gap-2">
                      <h3 class="text-base sm:text-lg font-medium text-gray-900 truncate">
                        {{ getCurrentLanguageValue(item.bundle, 'name') }}
                      </h3>
                      <span class="px-1.5 py-0.5 text-xs bg-purple-100 text-purple-700 rounded shrink-0">
                        {{ t('bundle.badge') }}
                      </span>
                    </div>
                    <p class="text-xs sm:text-sm text-gray-500 mt-1 line-clamp-2">
                      {{ bundleItemsSummary(item.bundle) }}
                    </p>
                    <div class="cart-stock-line mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span class="text-base sm:text-lg font-bold text-blue-600">
                        {{ portalCurrency.formatThb(item.price) }}
                      </span>
                      <span
                        v-if="bundleStock(item) != null"
                        class="ml-2 text-xs tabular-nums"
                        :class="bundleStock(item) === 0
                          ? 'text-red-600'
                          : bundleStock(item) > 10
                            ? 'text-green-600'
                            : 'text-orange-600'"
                      >
                        {{ t('bundle.stockLeft', { count: bundleStock(item) }) }}
                      </span>
                    </div>

                    <!-- 移动端：数量控制和小计 -->
                    <div class="mt-3 flex flex-wrap items-center justify-between gap-3 sm:hidden">
                      <div class="cart-quantity-group flex items-center gap-1.5">
                        <span class="text-sm text-gray-600">{{ t('product.quantity') }}:</span>
                        <button
                          type="button"
                        @click="decreaseQuantity(item)"
                          :aria-label="t('cart.decreaseQty')"
                          :disabled="item.quantity <= 1 || updating.has(item.id)"
                          class="flex h-11 min-h-[44px] w-11 min-w-[44px] items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 shadow-sm transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <MinusIcon class="h-4 w-4" />
                        </button>

                        <span class="w-10 text-center font-medium text-sm">
                          {{ item.quantity }}
                        </span>

                        <button
                          type="button"
                        :aria-label="t('product.quantity') + ' +'"
                        @click="increaseQuantity(item)"
                          :disabled="(bundleStock(item) != null && item.quantity >= bundleStock(item)) || updating.has(item.id)"
                          class="flex h-11 min-h-[44px] w-11 min-w-[44px] items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 shadow-sm transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <PlusIcon class="h-4 w-4" />
                        </button>
                      </div>

                      <div class="text-right">
                        <span class="text-sm text-gray-600">{{ t('cart.subtotal') }}:</span>
                        <span class="ml-1 text-lg font-bold text-gray-900">
                          {{ portalCurrency.formatThb(item.price * item.quantity) }}
                        </span>
                      </div>
                    </div>
                  </div>

                  <!-- 桌面端：数量操作 -->
                  <div class="cart-quantity-group hidden items-center gap-1.5 sm:flex">
                    <button
                      type="button"
                        @click="decreaseQuantity(item)"
                      :aria-label="t('cart.decreaseQty')"
                      :disabled="item.quantity <= 1 || updating.has(item.id)"
                      class="flex h-11 min-h-[44px] w-11 min-w-[44px] items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 shadow-sm transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <MinusIcon class="h-4 w-4" />
                    </button>

                    <span class="w-12 text-center font-medium">
                      {{ item.quantity }}
                    </span>

                    <button
                      type="button"
                        :aria-label="t('product.quantity') + ' +'"
                        @click="increaseQuantity(item)"
                      :disabled="(bundleStock(item) != null && item.quantity >= bundleStock(item)) || updating.has(item.id)"
                      class="flex h-11 min-h-[44px] w-11 min-w-[44px] items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 shadow-sm transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <PlusIcon class="h-4 w-4" />
                    </button>
                  </div>

                  <!-- 桌面端：小计和删除 -->
                  <div class="hidden sm:flex flex-col items-end space-y-2">
                    <span class="text-lg font-bold text-gray-900">
                      {{ portalCurrency.formatThb(item.price * item.quantity) }}
                    </span>
                    <button
                      type="button"
                    @click="removeItem(item)"
                      :aria-label="t('cart.remove')"
                      :disabled="updating.has(item.id)"
                      class="cart-remove-button flex h-11 min-h-[44px] w-11 min-w-[44px] items-center justify-center rounded-lg text-sm text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500 disabled:opacity-40"
                    >
                      <TrashIcon class="h-4 w-4" />
                    </button>
                  </div>

                  <!-- 移动端：删除按钮 -->
                  <div class="flex-shrink-0 sm:hidden">
                    <button
                      type="button"
                    @click="removeItem(item)"
                      :aria-label="t('cart.remove')"
                      :disabled="updating.has(item.id)"
                      class="cart-remove-button flex h-11 min-h-[44px] w-11 min-w-[44px] items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500 disabled:opacity-40"
                    >
                      <TrashIcon class="h-5 w-5" />
                    </button>
                  </div>
                </div>

                <!-- 套餐库存不足提示 -->
                <div v-if="bundleStock(item) != null && item.quantity > bundleStock(item)" class="mt-4 p-3 bg-orange-50 border border-orange-200 rounded-md">
                  <div class="flex">
                    <ExclamationTriangleIcon class="h-5 w-5 text-orange-400" />
                    <div class="ml-3">
                      <p class="text-sm text-orange-800">
                        {{ t('bundle.stockShortage', { count: bundleStock(item) }) }}
                      </p>
                    </div>
                  </div>
                </div>
                </template>
                <template v-else>
                <!-- 桌面端布局 -->
                <div class="cart-item-grid hidden sm:grid sm:grid-cols-[5rem_minmax(0,1fr)_auto_auto] sm:items-center sm:gap-4">
                  <!-- 商品图片 -->
                  <div class="flex-shrink-0">
                    <img
                      :src="item.product.image_url || defaultImage"
                      :alt="item.product.name"
                      class="h-20 w-20 rounded-md object-cover"
                    />
                  </div>

                  <!-- 商品信息 -->
                  <div class="flex-1 min-w-0">
                    <h3 class="text-lg font-medium text-gray-900 truncate">
                      {{ item.product.name }}
                    </h3>
                    <p class="text-sm text-gray-500 mt-1 line-clamp-2">
                      {{ item.product.description }}
                    </p>
                    <div class="cart-stock-line mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <!-- 有折扣时显示折扣价格 -->
                      <div v-if="item.product.discount && item.product.discount > 0" class="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span class="text-lg font-bold text-red-600">{{ portalCurrency.formatThb(item.price) }}</span>
                        <span class="text-sm text-gray-400 line-through">{{ portalCurrency.formatThb(item.product.price) }}</span>
                        <span class="px-1 py-0.5 text-xs bg-red-100 text-red-600 rounded">{{ item.product.discount }}%</span>
                      </div>
                      <!-- 无折扣时显示正常价格 -->
                      <div v-else>
                        <span class="text-lg font-bold text-blue-600">{{ portalCurrency.formatThb(item.price) }}</span>
                      </div>
                      <span
                        class="ml-2 text-xs tabular-nums"
                        :class="item.product.stock === 0
                          ? 'text-red-600'
                          : item.product.stock > 10
                            ? 'text-green-600'
                            : 'text-orange-600'"
                      >
                        {{ item.product.stock >= 1 && item.product.stock <= 10
                          ? t('product.stockRemaining', { stock: item.product.stock })
                          : t('product.stockCount', { count: item.product.stock }) }}
                      </span>
                    </div>
                  </div>

                  <!-- 数量操作 -->
                  <div class="cart-quantity-group flex items-center gap-1.5">
                    <button
                      type="button"
                        @click="decreaseQuantity(item)"
                      :aria-label="t('cart.decreaseQty')"
                      :disabled="item.quantity <= 1 || updating.has(item.id)"
                      class="flex h-11 min-h-[44px] w-11 min-w-[44px] items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 shadow-sm transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <MinusIcon class="h-4 w-4" />
                    </button>
                    
                    <span class="w-12 text-center font-medium">
                      {{ item.quantity }}
                    </span>
                    
                    <button
                      type="button"
                        :aria-label="t('product.quantity') + ' +'"
                        @click="increaseQuantity(item)"
                      :disabled="item.quantity >= item.product.stock || updating.has(item.id)"
                      class="flex h-11 min-h-[44px] w-11 min-w-[44px] items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 shadow-sm transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <PlusIcon class="h-4 w-4" />
                    </button>
                  </div>

                  <!-- 小计和删除 -->
                  <div class="flex flex-col items-end space-y-2">
                    <span class="text-lg font-bold text-gray-900">
                      {{ portalCurrency.formatThb(item.price * item.quantity) }}
                    </span>
                    <button
                      type="button"
                    @click="removeItem(item)"
                      :aria-label="t('cart.remove')"
                      :disabled="updating.has(item.id)"
                      class="cart-remove-button flex h-11 min-h-[44px] w-11 min-w-[44px] items-center justify-center rounded-lg text-sm text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500 disabled:opacity-40"
                    >
                      <TrashIcon class="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <!-- 移动端布局 -->
                <div class="sm:hidden">
                  <!-- 商品基本信息 -->
                  <div class="cart-item-grid grid grid-cols-[4rem_minmax(0,1fr)_2.75rem] gap-3">
                    <!-- 商品图片 -->
                    <div class="flex-shrink-0">
                      <img
                        :src="item.product.image_url || defaultImage"
                        :alt="item.product.name"
                        class="h-16 w-16 rounded-md object-cover"
                      />
                    </div>

                    <!-- 商品信息 -->
                    <div class="flex-1 min-w-0">
                      <h3 class="text-base font-medium text-gray-900 line-clamp-2">
                        {{ item.product.name }}
                      </h3>
                      <div class="cart-stock-line mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1">
                        <!-- 有折扣时显示折扣价格 -->
                        <div v-if="item.product.discount && item.product.discount > 0" class="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                          <span class="text-base font-bold text-red-600">{{ portalCurrency.formatThb(item.price) }}</span>
                          <span class="text-xs text-gray-400 line-through">{{ portalCurrency.formatThb(item.product.price) }}</span>
                          <span class="px-1 py-0.5 text-xs bg-red-100 text-red-600 rounded">{{ item.product.discount }}%</span>
                        </div>
                        <!-- 无折扣时显示正常价格 -->
                        <div v-else>
                          <span class="text-base font-bold text-blue-600">{{ portalCurrency.formatThb(item.price) }}</span>
                        </div>
                        <span
                          class="ml-2 text-xs tabular-nums"
                          :class="item.product.stock === 0
                            ? 'text-red-600'
                            : item.product.stock > 10
                              ? 'text-green-600'
                              : 'text-orange-600'"
                        >
                          {{ item.product.stock >= 1 && item.product.stock <= 10
                          ? t('product.stockRemaining', { stock: item.product.stock })
                          : t('product.stockCount', { count: item.product.stock }) }}
                        </span>
                      </div>
                    </div>

                    <!-- 删除按钮 -->
                    <div class="flex-shrink-0">
                      <button
                        type="button"
                    @click="removeItem(item)"
                        :aria-label="t('cart.remove')"
                        :disabled="updating.has(item.id)"
                        class="cart-remove-button flex h-11 min-h-[44px] w-11 min-w-[44px] items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500 disabled:opacity-40"
                      >
                        <TrashIcon class="h-5 w-5" />
                      </button>
                    </div>
                  </div>

                  <!-- 数量控制和小计 -->
                  <div class="mt-4 flex flex-wrap items-center justify-between gap-3">
                    <!-- 数量操作 -->
                    <div class="cart-quantity-group flex items-center gap-1.5">
                      <span class="text-sm text-gray-600">{{ t('product.quantity') }}:</span>
                      <button
                        type="button"
                        @click="decreaseQuantity(item)"
                        :aria-label="t('cart.decreaseQty')"
                        :disabled="item.quantity <= 1 || updating.has(item.id)"
                        class="flex h-11 min-h-[44px] w-11 min-w-[44px] items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 shadow-sm transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <MinusIcon class="h-4 w-4" />
                      </button>
                      
                      <span class="w-10 text-center font-medium text-sm">
                        {{ item.quantity }}
                      </span>
                      
                      <button
                        type="button"
                        :aria-label="t('product.quantity') + ' +'"
                        @click="increaseQuantity(item)"
                        :disabled="item.quantity >= item.product.stock || updating.has(item.id)"
                        class="flex h-11 min-h-[44px] w-11 min-w-[44px] items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 shadow-sm transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <PlusIcon class="h-4 w-4" />
                      </button>
                    </div>

                    <!-- 小计 -->
                    <div class="text-right">
                      <span class="text-sm text-gray-600">{{ t('cart.subtotal') }}:</span>
                      <span class="ml-1 text-lg font-bold text-gray-900">
                        {{ portalCurrency.formatThb(item.price * item.quantity) }}
                      </span>
                    </div>
                  </div>
                </div>

                <!-- 库存不足提示 -->
                <div v-if="item.quantity > item.product.stock" class="mt-4 p-3 bg-orange-50 border border-orange-200 rounded-md">
                  <div class="flex">
                    <ExclamationTriangleIcon class="h-5 w-5 text-orange-400" />
                    <div class="ml-3">
                      <p class="text-sm text-orange-800">
                        {{ t('product.outOfStock') }}，{{ t('product.stock') }} {{ item.product.stock }} {{ t('common.unit') }}
                      </p>
                    </div>
                  </div>
                </div>
                </template>
              </div>
            </TransitionGroup>
          </div>
        </div>

        <!-- 订单摘要区域 -->
        <div class="cart-summary-card mt-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_8px_30px_rgba(15,23,42,0.05)] sm:p-6 lg:sticky lg:top-20 lg:col-span-5 lg:mt-0">
          <h2 class="text-xl font-semibold tracking-tight text-slate-950">{{ t('order.summary') }}</h2>

          <div class="mt-6 space-y-4">
            <!-- 商品明细 -->
            <div class="flex items-center justify-between">
              <dt class="text-sm text-gray-600">{{ t('cart.itemCount') }}</dt>
              <dd class="text-sm font-medium text-gray-900">{{ cartStore.itemCount }} {{ t('common.unit') }}</dd>
            </div>

            <div class="flex items-center justify-between">
              <dt class="text-sm text-gray-600">{{ t('cart.subtotal') }}</dt>
              <dd class="text-sm font-medium text-gray-900">{{ portalCurrency.formatThb(cartStore.totalAmount) }}</dd>
            </div>

            <div class="flex items-center justify-between">
              <dt class="text-sm text-gray-600">{{ t('order.deliveryMode') }}</dt>
              <dd class="text-sm font-medium text-gray-900">{{ t('common.free') }}</dd>
            </div>

            <div class="mt-2 flex items-start justify-between gap-3 rounded-xl bg-blue-50/70 px-4 py-4">
              <dt class="shrink-0 text-base font-semibold text-slate-900">{{ t('cart.total') }}</dt>
              <dd class="min-w-0 text-right text-xl font-bold tracking-tight text-blue-700 tabular-nums [overflow-wrap:anywhere] sm:text-2xl">{{ portalCurrency.formatThb(cartStore.totalAmount) }}</dd>
            </div>
          </div>

          <!-- 结算按钮 -->
          <div class="mt-6">
            <button
              @click="goToCheckout"
              :disabled="cartStore.isEmpty || hasStockIssues || hasUnavailableItems || stockCheckError"
              class="min-h-[48px] w-full rounded-xl border border-blue-600 bg-blue-600 px-4 py-3 text-base font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {{ hasUnavailableItems ? t('cart.productUnavailable') : hasStockIssues ? t('cart.stockIssue') : stockCheckError ? t('cart.stockCheckFailed') : t('cart.checkout') }}
            </button>
          </div>

          <!-- 继续购物 -->
          <div class="mt-4 text-center">
            <router-link
              :to="{ name: 'Home' }"
              class="inline-flex min-h-[44px] items-center justify-center rounded-lg px-3 text-sm font-medium text-blue-700 transition-colors hover:bg-blue-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              {{ t('cart.continue') }}
              <span aria-hidden="true"> &rarr;</span>
            </router-link>
          </div>
        </div>
      </div>
    </div>

    <!-- 清空购物车确认模态框 -->
    <div 
      v-if="showClearModal" 
      class="fixed inset-0 z-50 overflow-y-auto"
      @click="showClearModal = false"
    >
      <div class="flex items-end justify-center min-h-screen pt-4 px-4 pb-20 text-center sm:block sm:p-0">
        <div class="fixed inset-0 bg-black bg-opacity-50 transition-opacity"></div>
        
        <div
          :ref="panelRef"
          role="dialog"
          aria-modal="true"
          aria-labelledby="clear-cart-title"
          tabindex="-1"
          class="inline-block align-bottom bg-white rounded-lg px-4 pt-5 pb-4 text-left overflow-hidden shadow-xl transform transition-all sm:my-8 sm:align-middle sm:max-w-lg sm:w-full sm:p-6"
        >
          <div class="sm:flex sm:items-start">
            <div class="mx-auto flex-shrink-0 flex items-center justify-center h-12 w-12 rounded-full bg-red-100 sm:mx-0 sm:h-10 sm:w-10">
              <ExclamationTriangleIcon class="h-6 w-6 text-red-600" />
            </div>
            <div class="mt-3 text-center sm:mt-0 sm:ml-4 sm:text-left">
              <h3 id="clear-cart-title" class="text-lg leading-6 font-medium text-gray-900">
                {{ t('cart.clear') }}
              </h3>
              <div class="mt-2">
                <p class="text-sm text-gray-500">
                  {{ t('cart.confirmClearMessage') }}
                </p>
              </div>
            </div>
          </div>
          <div class="mt-5 sm:mt-4 sm:flex sm:flex-row-reverse">
            <button
              @click="confirmClearCart"
              :disabled="clearing"
              class="w-full inline-flex justify-center rounded-md border border-transparent shadow-sm px-4 py-2 bg-red-600 text-base font-medium text-white hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-red-500 sm:ml-3 sm:w-auto sm:text-sm disabled:opacity-50"
            >
              {{ clearing ? t('cart.clearing') : t('cart.confirmClear') }}
            </button>
            <button
              @click="showClearModal = false"
              class="mt-3 w-full inline-flex justify-center rounded-md border border-gray-300 shadow-sm px-4 py-2 bg-white text-base font-medium text-gray-700 hover:text-gray-500 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 sm:mt-0 sm:w-auto sm:text-sm"
            >
              {{ t('common.cancel') }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- 消息提示 -->
    <Transition name="fade">
      <div 
        v-if="showMessage" 
        :class="messageClass"
        class="fixed top-20 left-1/2 transform -translate-x-1/2 px-6 py-3 rounded-lg shadow-lg z-40 flex items-center gap-4"
        role="status"
        aria-live="polite"
      >
        <span>{{ message }}</span>
        <!-- 撤销：误删了不用重新找一遍商品 -->
        <button
          v-if="undoAction"
          type="button"
          class="font-semibold underline underline-offset-2 hover:opacity-80 whitespace-nowrap"
          @click="runUndo"
        >
          {{ t('cart.undo') }}
        </button>
      </div>
    </Transition>
  </div>
</template>

<script setup>
import { ref, onMounted, computed } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useCartStore } from '../../stores/cart.js'
import { useModalDialog } from '../../composables/useModalDialog.js'
/**
 * 多语言字段取值走**共用实现**（第 82 轮）。
 *
 * 这个文件以前自己又写了一份 getCurrentLanguageValue：只认泰语、
 * 不认英语、也不认 `_zh` 兜底 —— 与门户其它页面（首页 / 详情 / 结算 /
 * 订单）不是同一套口径。现在只有 utils/language.js 一份实现，
 * 门禁 tests/vue/portalLanguageValue.test.js 守着这件事。
 */
import getCurrentLanguageValue from '../../utils/language.js'
import { usePortalCurrencyStore } from '../../stores/portalCurrency.js'
import { 
  ArrowLeftIcon, 
  ShoppingCartIcon, 
  MinusIcon, 
  PlusIcon,
  TrashIcon,
  ExclamationTriangleIcon
} from '@heroicons/vue/24/outline'

// 国际化（locale 不再需要：多语言字段取值统一走共用的 getCurrentLanguageValue）
const { t } = useI18n()

// 路由和状态
const router = useRouter()
const cartStore = useCartStore()
const portalCurrency = usePortalCurrencyStore()

// 响应式数据
const updating = ref(new Set())
const showClearModal = ref(false)
const clearing = ref(false)
const showMessage = ref(false)
const message = ref('')
const messageType = ref('success')
/** 撤销动作（删除商品后 5 秒内可撤销） */
const undoAction = ref(null)
/**
 * 库存检查失败（第 8 轮）
 *
 * 以前 checkStock() 的返回值没人接 → 失败被静默吞掉，
 * 页面继续显示**过期的库存数字**。这里显式记下来：
 * 有失败就画横幅、给「重试」，并且**不允许结算**。
 */
const stockCheckError = ref(false)
/** 正在重新检查库存 */
const stockChecking = ref(false)

// 默认图片
const defaultImage = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMzAwIiBoZWlnaHQ9IjMwMCIgdmlld0JveD0iMCAwIDMwMCAzMDAiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxyZWN0IHdpZHRoPSIzMDAiIGhlaWdodD0iMzAwIiBmaWxsPSIjRjNGNEY2Ii8+CjxwYXRoIGQ9Ik0xNTAgMTAwVjIwME0xMDAgMTUwSDIwMCIgc3Ryb2tlPSIjRDREMEQ4IiBzdHJva2Utd2lkdGg9IjQiLz4KPHN2Zz4K'

// 计算属性
const messageClass = computed(() => {
  return messageType.value === 'success' 
    ? 'bg-green-500 text-white' 
    : 'bg-red-500 text-white'
})

const hasStockIssues = computed(() => {
  return cartStore.items.some(item => {
    if (item.bundle) {
      const stock = bundleStock(item)
      return stock != null && item.quantity > stock
    }
    return item.product && item.quantity > item.product.stock
  })
})

// 失效商品/套餐（已被删除）存在时禁止结算，需先移除
const hasUnavailableItems = computed(() => {
  return cartStore.items.some(item => isItemUnavailable(item))
})

// 失效判定：商品行缺 product、套餐行缺 bundle，或加载时已标记 unavailable
const isItemUnavailable = (item) => item.unavailable || (!item.product && !item.bundle)

// 套餐组件行归一：嵌套 product 或扁平 product_name/product_name_th 均兼容
const bundleComponentProduct = (it) => {
  if (it?.product) return it.product
  if (it && (it.product_name || it.product_name_th)) {
    return { name: it.product_name, name_th: it.product_name_th }
  }
  return {}
}

// 套餐组件摘要：A×1 + B×2（组件名按当前语言取值）
const bundleItemsSummary = (bundle) => {
  const items = Array.isArray(bundle?.items) ? bundle.items : []
  return items
    .map(it => `${getCurrentLanguageValue(bundleComponentProduct(it), 'name')}×${it.quantity}`)
    .join(' + ')
}

// 套餐可售套数（available_stock 缺失时返回 null，不展示库存、不限制步进）
const bundleStock = (item) => {
  const stock = Number(item?.bundle?.available_stock)
  return Number.isFinite(stock) ? stock : null
}

// 增加数量
const increaseQuantity = async (item) => {
  if (updating.value.has(item.id)) return
  
  updating.value.add(item.id)
  try {
    const result = await cartStore.updateQuantity(item.id, item.quantity + 1)
    if (!result.success) {
      showMessageToast(result.message, 'error')
    }
  } finally {
    updating.value.delete(item.id)
  }
}

// 减少数量
const decreaseQuantity = async (item) => {
  if (updating.value.has(item.id)) return
  
  updating.value.add(item.id)
  try {
    const result = await cartStore.updateQuantity(item.id, item.quantity - 1)
    if (!result.success) {
      showMessageToast(result.message, 'error')
    }
  } finally {
    updating.value.delete(item.id)
  }
}

// 移除商品
const removeItem = async (item) => {
  if (updating.value.has(item.id)) return
  
  updating.value.add(item.id)
  try {
    const result = await cartStore.removeFromCart(item.id)
    if (result.success) {
      /**
       * 删除后给一个"撤销"入口。
       *
       * 误删（手滑点错、想删一件结果删了两件）之后，
       * 原来的做法是回到列表重新找一遍商品 —— 尤其在购物车很长时很烦。
       */
      showMessageToast(result.message, 'success', {
        run: () => restoreItem(item)
      })
    } else {
      showMessageToast(result.message, 'error')
    }
  } finally {
    updating.value.delete(item.id)
  }
}

/** 撤销删除：把商品按原数量加回去 */
const restoreItem = async (item) => {
  try {
    if (item.bundle_id) {
      await cartStore.addBundleToCart(item.bundle, item.quantity)
    } else if (item.product) {
      await cartStore.addToCart(item.product, item.quantity)
    }
  } catch (e) {
    console.error('撤销删除失败', e)
  }
}

/** 执行撤销并收起提示 */
const runUndo = () => {
  const action = undoAction.value
  undoAction.value = null
  action?.run?.()
}

// 确认清空购物车
const confirmClearCart = async () => {
  if (clearing.value) return
  
  try {
    clearing.value = true
    const result = await cartStore.clearCart()
    
    if (result.success) {
      showMessageToast(t('cart.clearSuccess'), 'success')
      showClearModal.value = false
    } else {
      showMessageToast(t('cart.clearFailed'), 'error')
    }
  } finally {
    clearing.value = false
  }
}

// 去结算
const goToCheckout = () => {
  if (cartStore.isEmpty || hasStockIssues.value || hasUnavailableItems.value) return
  router.push('/checkout')
}

// 返回上一页
const goBack = () => {
  router.go(-1)
}

// 显示消息提示
const showMessageToast = (msg, type = 'success', undo = null, params = {}) => {
  // 如果消息是键名，则进行国际化转换
  const translatedMsg = getTranslatedMessage(msg, params)
  message.value = translatedMsg
  messageType.value = type
  undoAction.value = undo
  showMessage.value = true
  
  setTimeout(() => {
    showMessage.value = false
  }, 3000)
}

/**
 * 获取国际化消息
 *
 * key 是 **i18n key**（store 返回的裸 key，如 'addSuccess' / 'mergePartial'），
 * 不是中文原文 —— 中文原文在非中文界面里会原样甩给用户。
 *
 * 以前这里是**手写映射表**，漏一个键就**原样回显 key**（用户看到 'mergePartial'）。
 * 现在：映射表命中就用它；没命中回落到 `t('cart.<key>')`；
 * 仍没命中才原样返回 key（并且会在这里暴露出来，不会静默）。
 *
 * @param {string} key 裸 key
 * @param {object} params 插值参数（如 { count }）
 */
const getTranslatedMessage = (key, params = {}) => {
  if (!key) return ''

  const messageMap = {
    'addSuccess': () => t('cart.addSuccess'),
    'addFailed': () => t('cart.addFailed'),
    'updateSuccess': () => t('cart.updateSuccess'),
    'updateFailed': () => t('cart.updateFailed'),
    'removeSuccess': () => t('cart.removeSuccess'),
    'removeFailed': () => t('cart.removeFailed'),
    'clearSuccess': () => t('cart.clearSuccess'),
    'clearFailed': () => t('cart.clearFailed'),
    'itemNotFound': () => t('cart.itemNotFound'),
    'stockInsufficientSimple': () => t('cart.stockInsufficientSimple'),
    'stockCheckFailed': () => t('cart.stockCheckFailed'),
    'guestCartInvalid': () => t('cart.guestCartInvalid'),
    'mergeFailed': () => t('cart.mergeFailed'),
    'mergeSuccess': () => t('cart.mergeSuccess'),
    'mergePartial': () => t('cart.mergePartial', params)
  }

  const fn = messageMap[key]
  if (fn) return fn()

  // 回落：t('cart.<key>')；未命中时 vue-i18n 会原样返回 'cart.<key>'
  const fallback = t(`cart.${key}`, params)
  return fallback === `cart.${key}` ? key : fallback
}

/**
 * 清空购物车弹窗的无障碍行为（第 8 轮）
 *
 * 打开时聚焦第一个可聚焦元素、Esc 关闭、关闭后归还焦点。
 */
const { panelRef } = useModalDialog(showClearModal, () => {
  showClearModal.value = false
})

/**
 * 检查库存（第 8 轮）
 *
 * 失败**必须显式处理**：以前返回值没人接 → 失败被静默吞掉，
 * 页面继续显示过期库存，用户到下单才知道。
 */
const runStockCheck = async () => {
  if (stockChecking.value) return
  stockChecking.value = true
  try {
    const result = await cartStore.checkStock()
    stockCheckError.value = !(result && result.success)
  } catch (error) {
    console.error('库存检查失败:', error)
    stockCheckError.value = true
  } finally {
    stockChecking.value = false
  }
}

// 组件挂载时加载购物车数据
onMounted(async () => {
  await cartStore.loadCart()
  // 检查库存状态（失败要提示 + 可重试）
  await runStockCheck()
})
</script>

<style scoped>
.fade-enter-active, .fade-leave-active {
  transition: opacity 0.3s ease;
}

.fade-enter-from, .fade-leave-to {
  opacity: 0;
}

.cart-item-enter-active, .cart-item-leave-active {
  transition: opacity 240ms cubic-bezier(0.4, 0, 0.2, 1),
    transform 240ms cubic-bezier(0.34, 1.4, 0.64, 1); /* spring 感 */
}

.cart-item-enter-from {
  opacity: 0;
  transform: translateY(-12px) scale(0.98);
}
.cart-item-leave-to {
  opacity: 0;
  transform: translateX(-24px) scale(0.96);
}
.cart-item-leave-active {
  position: absolute;
  width: 100%;
}

.cart-item-move {
  transition: transform 240ms cubic-bezier(0.34, 1.4, 0.64, 1);
}

.line-clamp-2 {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.cart-item-grid > *,
.cart-item-card {
  min-width: 0;
}

.cart-stock-line {
  min-width: 0;
  overflow-wrap: anywhere;
}

.cart-quantity-group {
  flex-shrink: 0;
}

.cart-quantity-group > span[aria-hidden='true'] {
  min-width: 2rem;
}

@media (max-width: 639px) {
  .cart-summary-card {
    position: static;
  }
}
</style>