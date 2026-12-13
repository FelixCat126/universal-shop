<template>
  <div class="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-6">
    <!--
      授信只读摘要（第 131 轮）：管理员手工记账，不参与下单判断。
      必须展示三个原始字段，不计算"可用额度"，避免让账面数字看起来像支付能力。
    -->
    <section
      v-if="partnerStore.token"
      data-testid="partner-credit-summary"
      aria-labelledby="partner-credit-title"
      class="partner-card partner-credit-summary mb-5 overflow-hidden rounded-xl border border-primary-100 bg-white shadow-soft"
    >
      <div class="flex items-start gap-3 border-b border-primary-100/80 bg-gradient-to-r from-primary-50 to-white px-4 py-3.5 sm:px-5">
        <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-600 text-white shadow-sm" aria-hidden="true">
          <CreditCardIcon class="h-5 w-5" />
        </div>
        <div class="min-w-0">
          <h2 id="partner-credit-title" class="text-base font-bold tracking-tight text-primary-800">{{ t('shop.creditTitle') }}</h2>
          <p class="mt-1 text-xs leading-relaxed text-gray-500 [overflow-wrap:anywhere]">{{ t('shop.creditReadonlyHint') }}</p>
        </div>
      </div>
      <div class="p-3.5 sm:p-4">
        <div
          v-if="!partnerStore.profileFresh"
          data-testid="partner-profile-stale"
          role="status"
          class="partner-alert flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800"
        >
          <span class="min-w-0 flex-1 [overflow-wrap:anywhere]">{{ partnerStore.profileLoading ? t('shop.profileRefreshing') : t('shop.profileStale') }}</span>
          <button
            type="button"
            data-testid="partner-profile-retry"
            class="min-h-[44px] shrink-0 rounded-lg border border-amber-200 bg-white px-3 text-sm font-semibold text-amber-900 touch-manipulation hover:bg-amber-100 disabled:opacity-50"
            :disabled="partnerStore.profileLoading"
            @click="partnerStore.refreshProfile"
          >
            {{ t('common.retry') }}
          </button>
        </div>
        <dl v-else class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3">
          <div class="min-w-0 rounded-xl border border-primary-100/80 bg-primary-50/45 px-3 py-3">
            <dt class="text-xs font-medium leading-relaxed text-gray-500">{{ t('shop.creditLimit') }}</dt>
            <dd data-testid="partner-credit-limit" class="mt-1 text-base font-bold leading-snug tracking-tight text-primary-800 tabular-nums sm:text-lg [overflow-wrap:anywhere]">
              {{ creditMoney(partnerStore.profile.credit_limit) }}
            </dd>
          </div>
          <div class="min-w-0 rounded-xl border border-primary-100/80 bg-primary-50/45 px-3 py-3">
            <dt class="text-xs font-medium leading-relaxed text-gray-500">{{ t('shop.creditUsed') }}</dt>
            <dd data-testid="partner-credit-used" class="mt-1 text-base font-bold leading-snug tracking-tight text-primary-800 tabular-nums sm:text-lg [overflow-wrap:anywhere]">
              {{ creditMoney(partnerStore.profile.credit_used) }}
            </dd>
          </div>
          <div class="col-span-2 min-w-0 rounded-xl border border-gray-100 bg-gray-50/80 px-3 py-3 sm:col-span-1 sm:border-primary-100/80 sm:bg-primary-50/45">
            <dt class="text-xs font-medium leading-relaxed text-gray-500">{{ t('shop.billingCycle') }}</dt>
            <dd data-testid="partner-billing-cycle" class="mt-1 text-base font-bold leading-snug tracking-tight text-gray-900 sm:text-lg [overflow-wrap:anywhere]">
              {{ billingCycleLabel }}
            </dd>
          </div>
        </dl>
      </div>
    </section>

    <div class="grid grid-cols-1 lg:grid-cols-5 gap-4 lg:gap-6">
      <!-- 移动端：商品在上；lg 仍为左栏 -->
      <section class="lg:col-span-3 space-y-3 sm:space-y-4 order-1 lg:order-1">
        <div class="partner-card flex flex-col gap-3 rounded-xl border border-gray-200/80 bg-white p-3.5 shadow-soft sm:flex-row sm:items-center sm:p-4">
          <h2 class="shrink-0 text-lg font-bold tracking-tight text-gray-900">
            {{ t('shop.title') }}
            <span class="mt-0.5 block text-xs font-normal leading-relaxed text-gray-500 sm:ml-2 sm:mt-0 sm:inline">{{ t('shop.priceNoteThb') }}</span>
          </h2>
          <div class="flex min-w-0 flex-1 flex-col gap-2 xs:flex-row">
            <input
              v-model.trim="keyword"
              type="search"
              enterkeyhint="search"
              :placeholder="t('shop.search')"
              class="min-h-[44px] min-w-0 flex-1 rounded-xl border-gray-300 px-3.5 py-2.5 text-base shadow-sm focus:border-primary-500 focus:ring-primary-500"
              @keyup.enter="runSearch"
            />
            <button
              type="button"
              class="min-h-[44px] rounded-xl bg-primary-600 px-5 text-sm font-semibold text-white shadow-sm touch-manipulation hover:bg-primary-700 sm:shrink-0"
              @click="runSearch"
            >
              {{ t('shop.searchBtn') }}
            </button>
          </div>
        </div>

        <div
          v-if="isAgent"
          class="rounded-xl border border-amber-200 bg-amber-50 text-amber-950 px-3 py-2.5 text-xs sm:text-sm leading-relaxed shadow-soft"
          role="status"
        >
          {{ t('shop.agentRuleBanner') }}
        </div>

        <!-- 分类 Tab（与零售门户首页一致：横滑滚动；列表区单独支持左右滑切换分类） -->
        <div
          v-if="categories.length"
          class="sticky top-0 z-20 -mx-3 sm:-mx-4 mb-3 px-3 sm:px-4 py-2 bg-gray-50/95 backdrop-blur-md border-b border-gray-200/90 shadow-[0_1px_0_rgba(0,0,0,0.04)]"
        >
          <div
            class="flex gap-2 overflow-x-auto overflow-y-hidden pb-1 -mx-1 px-1 touch-pan-x [scrollbar-width:thin]"
          >
            <!--
              「全部」是第一个 tab（id=null = 不筛选）——
              与零售门户首页一致（第 43 轮门户就是这么修的）。

              原来这里**直接自动选中第一个分类**并按它筛选：
              合作方一进商品页就被锁死在某个分类上，
              那个分类下**一个商品都没有**的话 → 页面只剩一句
              「暂无商品，请换个关键词试试」→ **一个商品都看不到** ✗
              （运营建了个新分类、还没来得及挂商品，合作方就"看不到货"了）
            -->
            <button
              v-for="c in categoryTabs"
              :key="c.id === null ? 'all' : c.id"
              type="button"
              class="shrink-0 px-4 py-2 rounded-full text-sm font-medium border transition-colors whitespace-nowrap touch-manipulation min-h-[44px]"
              :class="selectedCategoryId === c.id
                ? 'bg-primary-600 text-white border-primary-600 shadow'
                : 'bg-white text-gray-700 border-gray-300 hover:border-primary-400'"
              @click="selectCategory(c.id)"
            >
              {{ c.name }}
            </button>
          </div>
        </div>

        <!-- 商品列表区：左右滑切换分类（Tab 条仅横向滚动，手势不在该条上触发） -->
        <section
          class="partner-product-swipe-zone min-h-[8rem]"
          @touchstart.passive="onProductAreaTouchStart"
          @touchend.passive="onProductAreaTouchEnd"
        >
          <div v-if="loading" class="flex flex-col items-center justify-center py-16 text-gray-500 gap-3">
            <span class="h-10 w-10 border-2 border-primary-200 border-t-primary-600 rounded-full animate-spin" aria-hidden="true" />
            <span class="text-sm">{{ t('shop.loading') }}</span>
          </div>

          <ul v-else class="space-y-3">
            <li
              v-for="row in products"
              :key="row.id"
              class="partner-card partner-product-card overflow-hidden rounded-xl border border-gray-200/80 bg-white p-3.5 shadow-soft transition-shadow hover:shadow-medium sm:p-4"
            >
              <div class="flex min-w-0 items-start gap-3 sm:gap-4">
                <div class="h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-gray-100 ring-1 ring-gray-200/80 sm:h-28 sm:w-28">
                  <img
                    v-if="imgUrl(row.image)"
                    :src="imgUrl(row.image)"
                    :srcset="imageSrcSet(imgUrl(row.image))"
                    alt=""
                    class="h-full w-full object-cover"
                    loading="lazy"
                  />
                  <div v-else class="flex h-full w-full items-center justify-center p-2 text-center text-xs text-gray-400">
                    {{ t('shop.noImage') }}
                  </div>
                </div>
                <div class="min-w-0 flex-1">
                  <h3 class="line-clamp-2 text-[15px] font-semibold leading-snug text-gray-900 sm:text-base [overflow-wrap:anywhere]">{{ row.name || '-' }}</h3>
                  <p class="mt-2 text-lg font-bold leading-tight tracking-tight text-primary-700 tabular-nums sm:text-xl [overflow-wrap:anywhere]">
                    {{ thbMoney(row.unit_price_thb) }}
                  </p>
                  <p class="mt-2 text-xs leading-relaxed text-gray-500 [overflow-wrap:anywhere]">
                    <template v-if="canOrder(row)">
                      {{ t('shop.cartHint', { min: moqU(row), step: moqM(row) }) }}
                    </template>
                    <!--
                      库存不够起订量（第 71 轮）：
                      之前这里只给 `min=起订量 / max=库存`，库存 5 时是 **min > max 的非法区间**，
                      而且按钮不禁用 → 合作方点了才被后端拒「库存不足」。
                      现在后端直接给 `purchasable`，这里如实说"订不了、差多少"。
                    -->
                    <template v-else>
                      <span class="font-semibold text-amber-700">{{ t('shop.outOfStock') }}</span>
                      <span data-testid="partner-out-of-stock">{{ t('shop.outOfStockHint', { min: moqU(row) }) }}</span>
                    </template>
                  </p>
                </div>
              </div>
              <div class="mt-3.5 flex min-w-0 flex-col gap-2.5 border-t border-gray-100 pt-3 sm:ml-32 sm:mt-0 sm:flex-row sm:items-end sm:border-t-0 sm:pt-3">
                <div class="min-w-0 flex-1">
                  <label class="mb-1.5 block text-xs font-medium text-gray-600">{{ t('shop.qty') }}</label>
                  <div
                    data-testid="partner-product-quantity-controls"
                    class="grid min-w-0 max-w-full grid-cols-[44px_minmax(0,1fr)_44px_minmax(44px,auto)] items-stretch gap-1.5"
                  >
                    <button
                      type="button"
                      data-testid="partner-qty-decrease"
                      :aria-label="t('shop.decreaseQty')"
                      class="inline-flex h-11 min-h-[44px] w-11 shrink-0 items-center justify-center rounded-xl border border-gray-300 bg-white px-0 text-xl font-semibold text-gray-700 shadow-sm touch-manipulation hover:bg-gray-50 focus-visible:outline-primary-500 disabled:cursor-not-allowed disabled:opacity-50"
                      :disabled="!canDecreaseQty(row)"
                      @click="decreaseQty(row)"
                    >
                      <span aria-hidden="true">−</span>
                    </button>
                    <input
                      v-model.number="row._qty"
                      data-testid="partner-qty-input"
                      type="number"
                      :aria-label="t('shop.qty')"
                      :min="canOrder(row) ? moqU(row) : 1"
                      :max="canOrder(row) ? maxQty(row) : 1"
                      :step="moqM(row)"
                      :disabled="!canOrder(row)"
                      inputmode="numeric"
                      class="block min-h-[44px] w-full min-w-0 rounded-xl border-gray-300 px-2 py-2 text-center text-base shadow-sm touch-manipulation focus:border-primary-500 focus:ring-primary-500 disabled:cursor-not-allowed disabled:opacity-50"
                    />
                    <button
                      type="button"
                      data-testid="partner-qty-increase"
                      :aria-label="t('shop.increaseQty')"
                      class="inline-flex h-11 min-h-[44px] w-11 shrink-0 items-center justify-center rounded-xl border border-gray-300 bg-white px-0 text-xl font-semibold text-gray-700 shadow-sm touch-manipulation hover:bg-gray-50 focus-visible:outline-primary-500 disabled:cursor-not-allowed disabled:opacity-50"
                      :disabled="!canIncreaseQty(row)"
                      @click="increaseQty(row)"
                    >
                      <span aria-hidden="true">+</span>
                    </button>
                    <button
                      type="button"
                      data-testid="partner-qty-max"
                      :aria-label="t('shop.setMaxQty')"
                      class="inline-flex min-h-[44px] min-w-[44px] max-w-full shrink-0 items-center justify-center whitespace-nowrap rounded-xl border border-primary-200 bg-white px-2 text-xs font-semibold text-primary-700 shadow-sm touch-manipulation hover:bg-primary-50 focus-visible:outline-primary-500 disabled:cursor-not-allowed disabled:opacity-50"
                      :disabled="!canOrder(row) || maxMoqQty(row) === null"
                      @click="fillMaxQty(row)"
                    >
                      {{ t('shop.maxQty') }}
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  class="min-h-[44px] min-w-0 shrink-0 rounded-xl bg-primary-600 px-3 py-2 text-center text-sm font-semibold leading-snug text-white shadow-sm touch-manipulation hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50 sm:px-4"
                  :disabled="!canOrder(row)"
                  @click="add(row)"
                >
                  {{ canOrder(row) ? t('shop.addCart') : t('shop.outOfStock') }}
                </button>
              </div>
            </li>
            <!--
              第 48 轮：加载失败与"没有商品"分开 ——
              说清楚是加载失败并给一个重试入口，别让运营以为自己筛错了。
            -->
            <li v-if="loadError" class="text-center py-14 text-gray-500 text-sm">
              <p class="mb-3">{{ t('common.loadFailed') }}</p>
              <p class="mb-3 text-xs">{{ loadError }}</p>
              <button
                type="button"
                class="min-h-[44px] rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm touch-manipulation hover:bg-primary-700"
                @click="load"
              >
                {{ t('common.retry') }}
              </button>
            </li>
            <li v-else-if="!products.length" class="text-center py-14 text-gray-500 text-sm">{{ t('shop.noProducts') }}</li>
          </ul>

          <div v-if="total > pageSize" class="flex flex-wrap items-center justify-between gap-3 pt-2">
            <p class="text-xs text-gray-500">
              {{ t('shop.pagination', { total, page, pages: totalPages }) }}
            </p>
            <div class="flex items-center gap-2">
              <button
                type="button"
                class="touch-manipulation min-h-[44px] px-4 rounded-lg border border-gray-200 bg-white text-sm font-medium disabled:opacity-45"
                :disabled="page <= 1 || loading"
                @click="prevPage"
              >
                {{ t('shop.prev') }}
              </button>
              <button
                type="button"
                class="touch-manipulation min-h-[44px] px-4 rounded-lg border border-gray-200 bg-white text-sm font-medium disabled:opacity-45"
                :disabled="page >= totalPages || loading"
                @click="nextPage"
              >
                {{ t('shop.next') }}
              </button>
            </div>
          </div>
        </section>
      </section>

      <!-- 移动端：订货清单与结算在底部；lg 仍为右侧栏 -->
      <aside class="lg:col-span-2 order-2 lg:order-2">
        <div
          class="space-y-4 lg:sticky lg:top-24"
          :style="{ paddingBottom: 'max(0px, env(safe-area-inset-bottom, 0px))' }"
        >
          <div class="partner-card partner-cart-panel rounded-xl border border-gray-200/80 bg-white p-3.5 shadow-soft sm:p-4">
            <div class="mb-3 flex items-center justify-between gap-3">
              <h2 class="text-base font-bold tracking-tight text-gray-900">{{ t('shop.cartTitle') }}</h2>
              <span v-if="partnerStore.cart.length" class="inline-flex min-w-7 items-center justify-center rounded-full bg-primary-50 px-2.5 py-1 text-xs font-bold text-primary-700 ring-1 ring-inset ring-primary-100">
                {{ partnerStore.cart.length }}
              </span>
            </div>
            <ul v-if="partnerStore.cart.length" class="max-h-[42vh] divide-y divide-gray-100 overflow-y-auto overscroll-contain lg:max-h-[min(42vh,26rem)]">
              <li v-for="line in partnerStore.cart" :key="line.product_id" class="py-4 first:pt-1 last:pb-1">
                <div class="flex min-w-0 gap-3">
                  <div class="h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-gray-100 ring-1 ring-gray-200/80">
                    <img v-if="imgUrl(line.image)" :src="imgUrl(line.image)" alt="" class="h-full w-full object-cover" />
                  </div>
                  <div class="min-w-0 flex-1">
                    <p class="line-clamp-2 text-sm font-semibold leading-snug text-gray-900 [overflow-wrap:anywhere]">{{ line.name }}</p>
                    <p class="mt-1.5 text-sm font-semibold text-primary-700 tabular-nums [overflow-wrap:anywhere]">{{ thbMoney(line.unit_price_thb) }}</p>
                  </div>
                </div>
                <div class="mt-3 flex items-end gap-2 rounded-xl bg-gray-50/90 p-2">
                  <div class="min-w-0 flex-1">
                    <label class="mb-1 block text-xs font-medium text-gray-600">{{ t('shop.qty') }}</label>
                    <input
                      v-model.number="line.quantity"
                      type="number"
                      :min="moqU(line)"
                      :max="maxCartQty(line)"
                      :step="moqM(line)"
                      inputmode="numeric"
                      class="min-h-[44px] w-full min-w-0 rounded-lg border-gray-300 bg-white px-3 py-2 text-base shadow-sm touch-manipulation focus:border-primary-500 focus:ring-primary-500"
                      @change="chgQtyCommit(line)"
                    />
                  </div>
                  <button
                    type="button"
                    class="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-red-100 bg-white px-3 text-sm font-semibold text-red-600 touch-manipulation hover:border-red-200 hover:bg-red-50"
                    @click="partnerStore.removeFromCart(line.product_id)"
                  >
                    <TrashIcon class="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{{ t('shop.remove') }}</span>
                  </button>
                </div>
              </li>
            </ul>
            <p v-else class="rounded-xl border border-dashed border-gray-200 bg-gray-50/60 px-4 py-8 text-center text-sm leading-relaxed text-gray-400">{{ t('shop.cartEmpty') }}</p>
            <div class="mt-4 rounded-xl border border-primary-100 bg-primary-50/60 px-3.5 py-3">
              <div class="flex min-w-0 items-center justify-between gap-3">
                <span class="shrink-0 text-sm font-semibold text-primary-900">{{ t('shop.estTotal') }}</span>
                <strong class="min-w-0 text-right text-xl font-bold tracking-tight text-primary-700 tabular-nums sm:text-2xl [overflow-wrap:anywhere]">{{ thbMoney(cartSum) }}</strong>
              </div>
            </div>
          </div>

          <div class="partner-card space-y-3.5 rounded-xl border border-gray-200/80 bg-white p-3.5 shadow-soft sm:p-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 class="text-sm font-bold text-gray-900">{{ t('shop.addressTitle') }}</h3>
              <router-link to="/addresses" class="inline-flex min-h-[44px] items-center rounded-lg px-2 text-xs font-semibold text-primary-700 touch-manipulation hover:bg-primary-50">{{ t('shop.manageAddresses') }}</router-link>
            </div>
            <p class="text-xs leading-relaxed text-gray-500">{{ t('shop.addressHint') }}</p>
            <div v-if="addresses.length">
              <label class="mb-1.5 block text-xs font-semibold text-gray-700">{{ t('shop.selectAddress') }}</label>
              <select v-model.number="selectedAddressId" class="min-h-[44px] w-full min-w-0 rounded-xl border-gray-300 bg-white px-3 py-2.5 text-base shadow-sm touch-manipulation focus:border-primary-500 focus:ring-primary-500">
                <option v-for="a in addresses" :key="a.id" :value="a.id">{{ addressOneLine(a) }}</option>
              </select>
              <p
                v-if="selectedAddress?.is_default"
                data-testid="partner-default-address-hint"
                class="mt-1.5 text-xs leading-relaxed text-gray-500 [overflow-wrap:anywhere]"
              >
                {{ t('shop.defaultAddressSelected') }}
              </p>
              <pre v-if="selectedAddress" class="mt-2 max-w-full whitespace-pre-wrap rounded-xl border border-gray-100 bg-gray-50 p-3 font-sans text-xs leading-relaxed text-gray-700 [overflow-wrap:anywhere]">{{ formatAddressFull(selectedAddress) }}</pre>
            </div>
            <p v-else class="partner-alert rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-relaxed text-amber-800 [overflow-wrap:anywhere]">{{ t('shop.noAddress') }}</p>
            <div>
              <label class="mb-1.5 block text-xs font-semibold text-gray-700">{{ t('shop.notes') }}</label>
              <textarea v-model="checkout.notes" rows="2" :placeholder="t('shop.notesPh')" class="block min-h-[44px] w-full min-w-0 rounded-xl border-gray-300 px-3 py-2.5 text-base shadow-sm focus:border-primary-500 focus:ring-primary-500" />
            </div>
            <button
              type="button"
              :disabled="submitting || !partnerStore.cart.length || !selectedAddressId || (isAgent && cartDistinctSku > 3)"
              class="min-h-[48px] w-full rounded-xl bg-primary-600 px-4 py-3 text-base font-semibold text-white shadow-md shadow-primary-900/10 touch-manipulation hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50"
              @click="openConfirm"
            >
              {{ t('shop.submit') }}
            </button>
          </div>
        </div>
      </aside>
    </div>

    <Teleport to="body">
      <div
        v-if="confirmOpen"
        class="fixed inset-0 z-[100] flex items-end justify-center bg-black/50 p-0 backdrop-blur-sm sm:items-center sm:p-4"
        @click.self="confirmOpen = false"
      >
        <div
          :ref="confirmPanelRef"
          role="dialog"
          aria-modal="true"
          aria-labelledby="partner-confirm-title"
          tabindex="-1"
          class="partner-card partner-dialog max-h-[88vh] w-full overflow-y-auto rounded-t-2xl border border-gray-200/80 bg-white p-4 shadow-strong sm:max-w-lg sm:rounded-2xl sm:p-5"
          :style="{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }"
          @click.stop
        >
          <h3 id="partner-confirm-title" class="text-lg font-semibold text-gray-900">{{ t('shop.confirmTitle') }}</h3>
          <p class="text-xs text-gray-500 mt-1">{{ t('shop.confirmHint') }}</p>
          <div class="mt-4 space-y-2">
            <p class="text-xs font-medium text-gray-600">{{ t('shop.confirmAddress') }}</p>
            <pre class="max-w-full whitespace-pre-wrap rounded-xl border border-gray-100 bg-gray-50 p-3 font-sans text-sm leading-relaxed text-gray-800 [overflow-wrap:anywhere]">{{ selectedAddress ? formatAddressFull(selectedAddress) : '' }}</pre>
          </div>
          <div class="mt-4">
            <p class="text-xs font-medium text-gray-600 mb-2">{{ t('shop.confirmItems') }}</p>
            <ul class="space-y-2 max-h-48 overflow-y-auto">
              <li v-for="line in partnerStore.cart" :key="line.product_id" class="flex gap-2 text-sm border-b border-gray-100 pb-2">
                <img v-if="imgUrl(line.image)" :src="imgUrl(line.image)" class="w-10 h-10 rounded object-cover shrink-0" alt="" />
                <div class="min-w-0 flex-1">
                  <p class="line-clamp-2 font-medium leading-snug [overflow-wrap:anywhere]">{{ line.name }}</p>
                  <p class="text-xs text-gray-500">× {{ line.quantity }} · {{ thbMoney(line.unit_price_thb) }}</p>
                </div>
              </li>
            </ul>
            <p class="mt-3 flex flex-wrap items-baseline justify-end gap-x-2 gap-y-1 text-right text-sm text-gray-700">
              {{ t('shop.estTotal') }} <strong class="text-lg text-primary-700 tabular-nums [overflow-wrap:anywhere]">{{ thbMoney(cartSum) }}</strong>
            </p>
          </div>
          <div class="mt-5 flex flex-col gap-2 min-[420px]:flex-row">
            <button type="button" class="min-h-[48px] flex-1 rounded-xl border border-gray-200 bg-white px-4 py-3 font-semibold text-gray-700 touch-manipulation hover:bg-gray-50" @click="confirmOpen = false">
              {{ t('shop.confirmCancel') }}
            </button>
            <button type="button" class="min-h-[48px] flex-1 rounded-xl bg-primary-600 px-4 py-3 font-semibold text-white shadow-sm touch-manipulation hover:bg-primary-700 disabled:opacity-50" :disabled="submitting" @click="doSubmit">
              {{ submitting ? t('shop.submitting') : t('shop.confirmOk') }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <PartnerOnlinePayModal
      v-model="showPaymentModal"
      :total-thb="paidOrderThb"
      :qr-path="paymentQRCode || ''"
      :exchange-rate-usd="exchangeRateUsd"
      :confirming="submittingPay"
      @cancel="onAgentPayCancel"
      @confirm="finishAgentPaymentUi"
      @qr-error="handleQRCodeError"
    />
  </div>
</template>

<script setup>
/**
 * @typedef {import('../../types/api').Product} Product
 * @typedef {import('../../types/api').ProductCategory} ProductCategory
 */
import { ref, reactive, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { CreditCardIcon, TrashIcon } from '@heroicons/vue/24/outline'
import config from '../../config/index.js'
import { loadPublicConfig } from '../../utils/publicConfig.js'
import { formatPhoneDisplay } from '../../portal/utils/phoneValidation.js'
import { usePartnerStore } from '../stores/partner.js'
import { useToast } from '../composables/useToast.js'
import { imageSrcSet } from '../../utils/imageVariants.js'
import PartnerOnlinePayModal from '../components/PartnerOnlinePayModal.vue'
import { useModalDialog } from '../../portal/composables/useModalDialog.js'

const { t } = useI18n()
const router = useRouter()
const partnerStore = usePartnerStore()
const toast = useToast()

const loading = ref(false)
const submitting = ref(false)
const products = ref([])
/** 加载失败（第 48 轮）：与"没有商品"分开 */
const loadError = ref('')
const keyword = ref('')
const page = ref(1)
const pageSize = ref(10)
const total = ref(0)
const categories = ref([])
const selectedCategoryId = ref(null)
const productSwipeStart = ref({ x: 0, y: 0 })
const addresses = ref([])
const selectedAddressId = ref(null)
const confirmOpen = ref(false)

/**
 * 确认弹窗的无障碍行为（第 8 轮）
 *
 * 打开时聚焦第一个可聚焦元素、Esc 关闭、关闭后归还焦点。
 */
const { panelRef: confirmPanelRef } = useModalDialog(confirmOpen, () => {
  confirmOpen.value = false
})
const showPaymentModal = ref(false)
const paymentQRCode = ref(null)
const exchangeRateUsd = ref(0)
const paidOrderThb = ref(0)
const pendingPartnerOrderId = ref(null)
const submittingPay = ref(false)

// 下单幂等键：同一次下单意图共用一个 key，后端按用户作用域去重（重复提交返回首次订单）
function generateClientOrderKey () {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `cok_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
}
const clientOrderKey = ref(generateClientOrderKey())

const checkout = reactive({ notes: '' })

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)))
const cartSum = computed(() => partnerStore.cart.reduce((s, l) => s + Number(l.unit_price_thb) * Number(l.quantity), 0))
const isAgent = computed(() => partnerStore.isAgentPartner())
const cartDistinctSku = computed(() => new Set(partnerStore.cart.map((c) => c.product_id)).size)

const selectedAddress = computed(() => addresses.value.find((a) => a.id === selectedAddressId.value) || null)

function moqU (row) {
  return Math.max(1, Number(row.moq_unit) || 50)
}
function moqM (row) {
  return Math.max(1, Number(row.moq_multiplier) || 1)
}
/** 数量上限 = 库存（无库存信息时放开，但服务端会兜底校验） */
function maxQty (row) {
  const stock = Number(row.stock)
  return Number.isFinite(stock) && stock > 0 ? stock : undefined
}

function maxCartQty (line) {
  const stock = Number(line.stock)
  return Number.isFinite(stock) && stock >= 0 ? stock : undefined
}

/**
 * 这件货现在能不能订（第 71 轮）。
 *
 * 口径来自**后端**（`purchasable`）—— MOQ 规则只有后端知道全貌
 * （代理身份还有不同的起订量倍率），前端自己算会出现"界面说能订、点了被拒"。
 *
 * 兜底：老接口没有 `purchasable` 字段时，按「库存 ≥ 起订量」自己判断，
 * 至少不会再出现 `min > max` 的非法区间。
 */
function canOrder (row) {
  if (typeof row.purchasable === 'boolean') return row.purchasable
  const stock = Number(row.stock)
  return Number.isFinite(stock) && stock >= moqU(row)
}

/** 步进按钮只维护商品卡草稿；加入清单时仍由既有 store 做最终 MOQ/库存校验。 */
function draftQty (row) {
  const qty = Math.floor(Number(row._qty))
  return Number.isFinite(qty) ? Math.max(moqU(row), qty) : moqU(row)
}

/** 将任意手工数量先归一到 MOQ 序列，再向指定方向走一步。 */
function nextMoqQty (row, direction) {
  const unit = moqU(row)
  const step = moqM(row)
  const current = draftQty(row)
  const offset = current - unit
  const aligned = direction > 0
    ? unit + Math.ceil(offset / step) * step
    : unit + Math.floor(offset / step) * step
  // 已对齐时 +/− 才走一整步；未对齐时先归一到最近合法值。
  if (aligned === current) return current + (direction > 0 ? step : -step)
  return aligned
}

function canDecreaseQty (row) {
  return canOrder(row) && draftQty(row) > moqU(row)
}

function canIncreaseQty (row) {
  if (!canOrder(row)) return false
  const max = maxQty(row)
  return max === undefined || nextMoqQty(row, 1) <= max
}

function decreaseQty (row) {
  if (!canOrder(row)) return
  row._qty = Math.max(moqU(row), nextMoqQty(row, -1))
}

function increaseQty (row) {
  if (!canIncreaseQty(row)) return
  row._qty = nextMoqQty(row, 1)
}

/** 不超过库存的最大合法数量：先扣除清单已有数量，再按 MOQ 步长取整。 */
function maxMoqQty (row) {
  const max = maxQty(row)
  const unit = moqU(row)
  const step = moqM(row)
  const existing = partnerStore.cart.find(line => line.product_id === row.id)?.quantity || 0
  const remaining = max === undefined ? Number.POSITIVE_INFINITY : Math.max(0, max - existing)
  if (!Number.isFinite(max) || remaining < unit) return null
  return unit + Math.floor((remaining - unit) / step) * step
}

function fillMaxQty (row) {
  const qty = maxMoqQty(row)
  if (!canOrder(row) || qty === null) return
  row._qty = qty
}

function money (v) {
  const n = parseFloat(v)
  return Number.isFinite(n) ? n.toFixed(2) : '0.00'
}

function thbMoney (v) {
  return `฿${money(v)}`
}

// 财务字段"未知"不能显示成 0：0 是明确的仅现结/未使用，— 才表示资料还没带到。
function creditMoney (v) {
  if (v === null || v === undefined || v === '') return '—'
  const n = Number(v)
  return Number.isFinite(n) ? thbMoney(n) : '—'
}

const billingCycleLabel = computed(() => {
  const raw = partnerStore.profile?.billing_cycle_days
  if (raw === null || raw === undefined || raw === '') return '—'
  const days = Number(raw)
  if (!Number.isInteger(days) || days < 0) return '—'
  return days === 0 ? t('shop.cashOnly') : t('shop.billingCycleDays', { days })
})

function imgUrl (p) {
  if (!p) return ''
  return config.buildStaticUrl(p)
}

function partnerPhoneCc (a) {
  const c = a?.phone_country_code != null ? String(a.phone_country_code).trim() : ''
  if (c === '+86' || c === '+66' || c === '+60') return c
  return '+66'
}

function addressOneLine (a) {
  const tag = a.label ? `[${a.label}] ` : ''
  return `${tag}${a.recipient_name} · ${formatPhoneDisplay(a.phone, partnerPhoneCc(a))}`
}

function formatAddressFull (a) {
  if (!a) return ''
  const head = `${a.recipient_name}  ${formatPhoneDisplay(a.phone, partnerPhoneCc(a))}`
  const geoParts = [a.province, a.city, a.district].filter(Boolean)
  let geoLine = geoParts.join(' ')
  const pc = a.postal_code != null ? String(a.postal_code).trim() : ''
  if (pc) geoLine = geoLine ? `${geoLine} ${pc}` : pc
  return [head, geoLine, a.detail].filter(Boolean).join('\n')
}

async function loadCategories () {
  try {
    const res = await fetch(config.buildApiUrl('/api/product-categories'))
    if (!res.ok) return
    const json = await res.json()
    if (!json.success || !Array.isArray(json.data)) return
    const all = json.data
    // 第 99 轮：**空分类不展示**（点进去是空的、且没有出口 = 死路）。
    // 只在接口给了 product_count 时才筛，老接口保持原行为。
    categories.value = all.every((c) => typeof c.product_count === 'number')
      ? all.filter((c) => c.product_count > 0)
      : all
    const ids = categories.value.map((c) => Number(c.id)).filter((n) => Number.isFinite(n))
    if (!ids.length) return
    // ⚠️ 原来这里会**自动选中第一个分类**（`selectedCategoryId.value = ids[0]`）：
    // 合作方进商品页就被锁死在某个分类上，那个分类下没商品 → 列表是空的。
    // 现在默认「全部」（selectedCategoryId = null = 不筛选）；
    // 只有当已选分类**不存在了**（被删掉）才需要回落 —— 回落到「全部」而不是第一个。
    const cur = selectedCategoryId.value
    if (cur != null && !ids.includes(Number(cur))) {
      selectedCategoryId.value = null
    }
  } catch {
    /* ignore */
  }
}

function categoryTabLabel (c) {
  return c?.name != null ? String(c.name) : ''
}

/** 分类 tab 列表：第一个是「全部」（id=null = 不按分类筛选） */
const categoryTabs = computed(() => [
  { id: null, name: t('shop.allCategories') },
  ...categories.value.map((c) => ({ id: Number(c.id), name: categoryTabLabel(c) }))
])

async function selectCategory (id) {
  // id=null = 「全部」（不筛选）
  const n = id === null ? null : Number(id)
  if (n !== null && !Number.isFinite(n)) return
  if (selectedCategoryId.value === n) return
  selectedCategoryId.value = n
  page.value = 1
  await load()
}

const onProductAreaTouchStart = (e) => {
  const touch = e.touches?.[0] ?? e.changedTouches?.[0]
  if (!touch) return
  productSwipeStart.value = { x: touch.clientX, y: touch.clientY }
}

const onProductAreaTouchEnd = (e) => {
  if (categoryTabs.value.length < 2) return
  const touch = e.changedTouches?.[0]
  if (!touch) return
  const dx = touch.clientX - productSwipeStart.value.x
  const dyAbs = Math.abs(touch.clientY - productSwipeStart.value.y)
  if (Math.abs(dx) < 52 || dyAbs > 90) return
  // 基于 categoryTabs（含「全部」）—— 与门户首页第 43 轮的做法一致
  const idx = categoryTabs.value.findIndex((c) => c.id === selectedCategoryId.value)
  if (idx < 0) return
  if (dx < 0 && idx < categoryTabs.value.length - 1) {
    selectCategory(categoryTabs.value[idx + 1].id)
  } else if (dx > 0 && idx > 0) {
    selectCategory(categoryTabs.value[idx - 1].id)
  }
}

async function loadAddresses () {
  try {
    const res = await partnerStore.api('/addresses')
    const json = await res.json()
    if (!json.success) return
    addresses.value = json.data || []
    if (!selectedAddressId.value && addresses.value.length) {
      const def = addresses.value.find((x) => x.is_default)
      selectedAddressId.value = (def || addresses.value[0]).id
    }
  } catch {
    /* ignore */
  }
}

/**
 * 请求序号守卫：点搜索后立刻点分类 Tab 会并发发起两个请求，
 * 后到的旧请求会覆盖列表（出现"搜到的却是另一个分类"的商品）。
 */
let productLoadSeq = 0

/**
 * **输入即搜**（debounce 300ms）。
 *
 * 原来必须点「搜索」按钮或按回车才发起请求 —— 批发商一天要搜几十次商品，
 * 每次都多点一下是纯浪费。debounce 300ms 既避免了逐字符发请求，
 * 又让"打完字就出结果"成为默认行为；搜索按钮保留（习惯用回车/按钮的人不受影响）。
 */
let searchTimer = null
watch(keyword, () => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    page.value = 1
    load()
  }, 300)
})
onBeforeUnmount(() => clearTimeout(searchTimer))

async function load () {
  loading.value = true
  const seq = ++productLoadSeq
  try {
    const q = new URLSearchParams({ page: String(page.value), pageSize: String(pageSize.value) })
    if (keyword.value.trim()) q.set('name', keyword.value.trim())
    if (categories.value.length && selectedCategoryId.value != null) {
      q.set('category_id', String(selectedCategoryId.value))
    }
    const res = await partnerStore.api(`/products?${q.toString()}`)
    const json = await res.json()
    if (seq !== productLoadSeq) return // 已有更新的请求在途，丢弃过期响应
    if (!json.success) {
      loadError.value = json.message || t('common.loadFailed')
      toast.error(json.message || t('common.loadFailed'))
      return
    }
    products.value = (json.data.products || []).map((p) => ({
      ...p,
      _qty: moqU(p)
    }))
    total.value = json.data.pagination?.total ?? 0
    loadError.value = ''
  } catch (err) {
    /**
     * 之前这里**没有 catch**：partnerStore.api() 用 fetch，网络异常时
     * promise 会 reject → 异常逃逸成 unhandled rejection
     * （app.config.errorHandler 只接 Vue 生命周期错误，接不住这个）。
     * 结果：列表纹丝不动、连转圈都没有、**没有任何提示** ——
     * 运营会以为是自己筛选条件写错了，反复点搜索。
     */
    console.error('[partner] 加载商品失败:', err)
    // 第 48 轮：统一成可执行的说法（不甩 fetch 原文），并让列表区显示"加载失败 + 重试"
    loadError.value = t('common.networkUnstable')
    toast.error(t('common.networkUnstable'))
  } finally {
    if (seq === productLoadSeq) loading.value = false
  }
}

function runSearch () {
  page.value = 1
  load()
}

function prevPage () {
  page.value = Math.max(1, page.value - 1)
  load()
}

function nextPage () {
  page.value = Math.min(totalPages.value, page.value + 1)
  load()
}

function add (row) {
  // 兜底：按钮已禁用，但别只靠 UI —— 这里再挡一次，
  // 免得"点了才知道订不了"（第 71 轮）
  if (!canOrder(row)) {
    toast.warning(t('shop.outOfStock'))
    return
  }
  const q = typeof row._qty === 'number' ? row._qty : parseInt(row._qty, 10)
  const r = partnerStore.addToCart(row, q)
  if (!r.ok) {
    toast.warning(r.code === 'AGENT_MAX_3_SKU' ? t('shop.agentMaxSkuExceeded') : r.message)
    return
  }
  // 加进清单后直接给「去提交订单」入口：
  // 否则商家还要自己找到右侧清单面板 → 再找提交按钮 → 才能下单（多两次点击）。
  toast.success(t('shop.cartAdded'), 5000, {
    label: t('shop.goSubmit'),
    onClick: () => openConfirm()
  })
}

function chgQtyCommit (line) {
  const r = partnerStore.updateCartQty(line, line.quantity)
  if (!r.ok) toast.warning(r.message)
}

function openConfirm () {
  if (!selectedAddressId.value) {
    toast.warning(t('shop.noAddress'))
    return
  }
  if (partnerStore.isAgentPartner() && cartDistinctSku.value > 3) {
    toast.warning(t('shop.agentMaxSkuExceeded'))
    return
  }
  confirmOpen.value = true
}

async function loadPublicPaymentConfig () {
  // 共享缓存：30s 内重复打开支付弹窗不再请求
  const data = await loadPublicConfig()
  if (data) {
    paymentQRCode.value = data.payment_qrcode
    exchangeRateUsd.value = parseFloat(data.exchange_rate ?? data.exchange_rates?.USD ?? '0') || 0
  }
}

function handleQRCodeError () {
  paymentQRCode.value = null
}

async function finishAgentPaymentUi () {
  const oid = pendingPartnerOrderId.value
  if (!oid) {
    showPaymentModal.value = false
    return
  }
  submittingPay.value = true
  try {
    const res = await partnerStore.api(`/orders/${oid}/confirm-payment`, {
      method: 'POST',
      body: '{}'
    })
    const json = await res.json()
    if (!json.success) {
      toast.error(json.message || t('common.error'))
      return
    }
    pendingPartnerOrderId.value = null
    showPaymentModal.value = false
    paymentQRCode.value = null
    toast.success(t('payment.complete'))
    router.push('/orders')
  } catch (err) {
    console.error('[partner-shop] confirm payment failed:', err)
    toast.error(t('common.error'))
  } finally {
    submittingPay.value = false
  }
}

function onAgentPayCancel () {
  showPaymentModal.value = false
  router.push('/orders')
}

async function doSubmit () {
  submitting.value = true
  try {
    const body = {
      partner_address_id: selectedAddressId.value,
      items: partnerStore.cart.map((c) => ({ product_id: c.product_id, quantity: c.quantity })),
      notes: checkout.notes,
      client_order_key: clientOrderKey.value
    }
    const res = await partnerStore.api('/orders', { method: 'POST', body: JSON.stringify(body) })
    const json = await res.json()
    if (!json.success) {
      if (json.code === 'IDEMPOTENCY_KEY_REUSED') {
        // 原订单必须保留；当前修改后的清单也保留。换 key 后由用户明确再次提交，
        // 既不会吞掉修改，也不会在一次点击里未经确认直接建第二张单。
        clientOrderKey.value = generateClientOrderKey()
        confirmOpen.value = false
        toast.error(t('shop.idempotencyConflict'), 8000)
        return
      }
      // 其他失败保持同一幂等键：真正的网络重试仍由后端去重，避免双单。
      toast.error(json.message || t('common.error'))
      return
    }
    // 下单成功后更换幂等键：防止用户回退页面再次提交时撞同 key 拿到旧订单
    clientOrderKey.value = generateClientOrderKey()
    partnerStore.cart.splice(0)
    checkout.notes = ''
    confirmOpen.value = false
    const agent = partnerStore.isAgentPartner()
    const totalStr = json.data?.total_amount_thb
    const thb = parseFloat(totalStr)
    if (agent) {
      paidOrderThb.value = Number.isFinite(thb) ? thb : 0
      pendingPartnerOrderId.value = json.data?.id ?? null
      await loadPublicPaymentConfig()
      showPaymentModal.value = true
      toast.success(t('shop.orderPendingPay'))
      return
    }
    /**
     * 第 48 轮：下单成功后**给一个"去订单列表"的入口**。
     *
     * 之前只有一句"订单已提交"，用户还停在订货页 ——
     * 不知道订单去哪了、要不要再点一次（怕重复下单）。
     * 提示带上出口，路径就闭合了。
     */
    toast.success(t('shop.orderOk'), 6000, {
      label: t('shop.viewOrders'),
      onClick: () => router.push('/orders')
    })
  } catch (err) {
    // 网络/服务器错误同样保持幂等键不变，重试才会被后端去重
    console.error('[partner-shop] submit order failed:', err)
    toast.error(t('common.error'))
  } finally {
    submitting.value = false
  }
}

onMounted(async () => {
  await partnerStore.refreshProfile()
  await loadAddresses()
  await loadCategories()
  load()
})
</script>
