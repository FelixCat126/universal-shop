<template>
  <div ref="checkoutPageRef" class="checkout-page min-h-screen overflow-x-clip bg-slate-50">
    <!-- 二级页 slim 页头：仅保留返回与标题，导航由全局 sticky 顶栏承担 -->
    <div class="border-b border-slate-200/80 bg-white/90">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div class="flex items-center h-11">
          <button
            @click="goBack"
            class="flex items-center text-sm text-gray-600 hover:text-gray-900 py-2.5 -my-2.5 min-h-[44px]"
          >
            <ArrowLeftIcon class="h-4 w-4 mr-1.5" />
            {{ t('common.back') }}
          </button>

          <h1 class="ml-4 text-sm font-medium text-gray-500">{{ t('order.confirmOrder') }}</h1>
        </div>
      </div>
    </div>

    <!-- 加载状态：骨架屏 -->
    <div v-if="loading" class="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-8 space-y-6">
      <div class="sk-list-item" v-for="i in 2" :key="i">
        <div class="sk-avatar" />
        <div class="sk-body">
          <div class="sk-line sk-line-lg w-3/4" />
          <div class="sk-line" />
        </div>
      </div>
    </div>

    <!-- 订单确认内容 -->
    <div v-else class="checkout-content ui-slide-up mx-auto max-w-6xl px-4 py-5 sm:px-6 sm:py-8 lg:px-8">
      <div class="checkout-grid min-w-0 gap-5 lg:grid lg:grid-cols-12 lg:gap-6">
        <!-- 主要内容区域 -->
        <div class="min-w-0 space-y-5 lg:col-span-8">
          <!-- 订单商品列表 -->
          <div class="checkout-card rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_6px_24px_rgba(15,23,42,0.04)] sm:p-6">
            <h2 class="checkout-section-title mb-5 flex items-center border-b border-slate-100 pb-4 text-lg font-semibold tracking-tight text-slate-950">
              <ShoppingBagIcon class="h-5 w-5 mr-2 text-blue-600" />
              {{ t('order.items') }} ({{ availableItemCount }} {{ t('common.unit') }})
            </h2>
            
            <!-- 失效商品提示：原来被静默过滤，用户不知道哪几件没下单 -->
            <div
              v-if="unavailableItems.length"
              class="checkout-alert mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
              role="status"
            >
              <p class="font-medium mb-1">
                {{ t('order.unavailableItemsTitle', { count: unavailableItems.length }) }}
              </p>
              <ul class="list-disc pl-5 space-y-0.5">
                <li v-for="item in unavailableItems" :key="item.id">
                  {{ itemName(item) }} × {{ item.quantity }}
                </li>
              </ul>
            </div>

            <!-- 库存不足提示：下单前就说清楚，别等后端 400 -->
            <div
              v-if="stockIssues.length"
              class="checkout-alert mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              role="alert"
            >
              <p class="font-medium mb-1">
                {{ t('order.stockInsufficientTitle', { count: stockIssues.length }) }}
              </p>
              <ul class="list-disc pl-5 space-y-0.5">
                <li v-for="issue in stockIssues" :key="issue.id">
                  {{ issue.name }}：{{ t('order.stockOnlyLeft', { stock: issue.stock }) }}
                </li>
              </ul>
            </div>

            <div class="space-y-4">
              <div
                v-for="item in availableCartItems"
                :key="item.id"
                class="checkout-item-summary grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/80 p-3 sm:grid-cols-[5rem_minmax(0,1fr)_auto] sm:gap-4"
              >
                <!-- 商品/套餐图片 -->
                <div class="flex-shrink-0">
                  <img
                    :src="itemImage(item)"
                    :alt="itemName(item)"
                    class="h-16 w-16 sm:h-20 sm:w-20 rounded-md object-cover"
                    loading="lazy"
                  />
                </div>

                <!-- 商品/套餐信息 -->
                <div class="flex-1 min-w-0">
                  <div class="flex flex-wrap items-center gap-2">
                    <h3 class="min-w-0 text-sm font-medium leading-snug text-slate-900 line-clamp-2 sm:text-base">
                      {{ itemName(item) }}
                    </h3>
                    <span
                      v-if="item.bundle"
                      class="px-1.5 py-0.5 text-xs bg-purple-100 text-purple-700 rounded shrink-0"
                    >
                      {{ t('bundle.badge') }}
                    </span>
                  </div>
                  <!-- 套餐组件行：组件名 × 数量 -->
                  <div v-if="item.bundle" class="text-xs text-gray-400 mt-0.5">
                    {{ bundleComponentsText(item.bundle) }}
                  </div>
                  <div class="text-xs sm:text-sm text-gray-500 mt-1">
                    {{ t('cart.price') }}: {{ portalCurrency.formatThb(item.price) }} × {{ item.quantity }}
                  </div>
                </div>

                <!-- 小计 -->
                <div class="col-start-2 text-left sm:col-start-auto sm:text-right">
                  <span class="text-sm font-bold text-slate-900 tabular-nums sm:text-base">
                    {{ portalCurrency.formatThb(item.price * item.quantity) }}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <!-- 收货信息 -->
          <div class="checkout-card rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_6px_24px_rgba(15,23,42,0.04)] sm:p-6">
            <h2 class="checkout-section-title mb-5 flex items-center border-b border-slate-100 pb-4 text-lg font-semibold tracking-tight text-slate-950">
              <MapPinIcon class="h-5 w-5 mr-2 text-blue-600" />
              {{ t('order.shippingInfo') }}
            </h2>
            
            <!-- 游客提示 -->
            <div v-if="!userStore.isLoggedIn" class="mb-4 p-3 bg-yellow-50 border border-yellow-200 rounded-lg">
              <div class="flex">
                <div class="flex-shrink-0">
                  <div class="text-yellow-400">ℹ️</div>
                </div>
                <div class="ml-3">
                  <p class="text-sm text-yellow-800">
                    {{ t('order.guestOrderHint') }}
                  </p>
                </div>
              </div>
            </div>
            
            <!-- 地址选择（仅登录用户） -->
            <div v-if="userStore.isLoggedIn" class="mb-6">
              <div class="flex items-center justify-between mb-3">
                <label class="block text-sm font-medium text-gray-700">
                  {{ t('order.selectAddress') }} <span class="text-red-500">*</span>
                </label>
                <button
                  @click="goToAddAddress"
                  class="inline-flex min-h-[44px] items-center rounded-lg px-2 text-sm font-medium text-blue-700 hover:bg-blue-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  + {{ t('address.addNew') }}
                </button>
              </div>
              <p
                v-if="selectedAddress?.is_default"
                class="mb-3 text-xs leading-5 text-slate-500"
                data-testid="checkout-default-address-hint"
              >
                {{ t('order.defaultAddressSelectedHint') }}
              </p>

              <!-- 加载地址中 -->
              <div v-if="loadingAddresses" class="text-center py-4">
                <div class="inline-block animate-spin rounded-full h-4 w-4 border-b-2 border-blue-600"></div>
                <span class="ml-2 text-sm text-gray-500">{{ t('address.loading') }}</span>
              </div>

              <!-- 地址列表 -->
              <div v-else-if="addresses.length > 0" class="space-y-3" role="radiogroup" :aria-label="t('order.selectAddress')">
                <div
                  v-for="address in addresses"
                  :key="address.id"
                  :id="`checkout-address-${address.id}`"
                  @click="selectAddress(address)"
                  role="radio"
                  :aria-checked="selectedAddress?.id === address.id"
                  :tabindex="addressTabIndex(address)"
                  @keydown="onAddressKeydown($event, address)"
                  class="checkout-address-card min-h-[44px] w-full cursor-pointer rounded-xl border p-4 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                  :class="{
                    'border-blue-500 bg-blue-50': selectedAddress?.id === address.id,
                    'border-gray-200 hover:border-gray-300': selectedAddress?.id !== address.id
                  }"
                >
                  <div class="flex items-start justify-between">
                    <div class="min-w-0 flex-1">
                      <div class="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span class="font-medium text-gray-900">{{ address.contact_name }}</span>
                        <span class="break-all text-sm text-slate-600">{{ address.contact_country_code }}{{ address.contact_phone }}</span>
                        <span v-if="address.is_default" class="rounded-full bg-green-50 px-2 py-1 text-xs text-green-800 ring-1 ring-inset ring-green-200">{{ t('address.default') }}</span>
                      </div>
                      <p class="text-sm text-gray-700">
                        {{ formatAddress(address) }}
                      </p>
                    </div>
                    <div class="ml-3">
                      <div class="w-4 h-4 rounded-full border-2 flex items-center justify-center"
                           :class="selectedAddress?.id === address.id ? 'border-blue-500' : 'border-gray-300'">
                        <div v-if="selectedAddress?.id === address.id" class="w-2 h-2 rounded-full bg-blue-500"></div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <!-- 登录用户无地址提示 -->
              <div v-else class="text-center py-12 border-2 border-dashed border-gray-300 rounded-lg">
                <MapPinIcon class="mx-auto h-10 w-10 text-gray-300 mb-3" aria-hidden="true" />
                <h3 class="text-lg font-medium text-gray-900 mb-2">{{ t('address.noAddresses') }}</h3>
                <p class="text-gray-500 mb-6">{{ t('address.pleaseAddFirst') }}</p>
                <button
                  @click="goToAddAddress"
                  class="inline-flex items-center px-6 py-3 border border-transparent text-base font-medium rounded-md text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500"
                >
                  <PlusIcon class="w-5 h-5 mr-2" aria-hidden="true" />
                  {{ t('address.add') }}
                </button>
                <p class="text-sm text-gray-400 mt-4">{{ t('address.autoReturn') }}</p>
              </div>
            </div>



            <!-- 游客：显示收货信息表单 -->
            <div v-if="!userStore.isLoggedIn" class="border-t pt-4">
              <h3 class="text-sm font-medium text-gray-700 mb-3">{{ t('order.fillShippingInfo') }}</h3>
              
              <!-- 联系人信息 -->
              <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 mb-4 sm:items-start">
                <!-- 联系人 -->
                <div>
                  <label for="checkout-contact-name" class="checkout-field-label mb-1.5 block text-sm font-medium text-slate-700">
                    {{ t('order.contactName') || '联系人' }} <span class="text-red-500">*</span>
                  </label>
                  <input
                    id="checkout-contact-name"
                    v-model="orderForm.contact_name"
                    type="text"
                    autocomplete="shipping name"
                    class="checkout-input block h-11 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-base leading-5 text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 sm:text-sm"
                    :class="{ 'border-red-500': errors.contact_name }"
                    :aria-invalid="!!errors.contact_name"
                    :aria-describedby="errors.contact_name ? 'checkout-name-error' : undefined"
                    :placeholder="t('order.contactNamePlaceholder')"
                  />
                  <p v-if="errors.contact_name" id="checkout-name-error" role="alert" class="text-red-500 text-xs mt-1">
                    {{ errors.contact_name }}
                  </p>
                </div>

                <!-- 联系电话 -->
                <div>
                  <label for="checkout-contact-phone" class="checkout-field-label mb-1.5 block text-sm font-medium text-slate-700">
                    {{ t('order.contactPhone') || '联系电话' }} <span class="text-red-500">*</span>
                  </label>
                  <div class="flex flex-col gap-2 sm:flex-row sm:items-stretch sm:gap-3">
                    <div class="w-full shrink-0 sm:w-[7rem]">
                      <CountrySelector
                        v-model="orderForm.contact_country_code"
                        :placeholder="t('common.selectCountry')"
                        @country-change="handleOrderCountryChange"
                      />
                    </div>
                    <div class="min-w-0 flex-1 flex flex-col justify-start">
                      <input
                        id="checkout-contact-phone"
                        v-model="orderForm.contact_phone"
                        type="tel"
                        autocomplete="shipping tel-national"
                        class="checkout-input block h-11 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-base leading-5 text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 sm:text-sm"
                        :class="{ 'border-red-500': errors.contact_phone }"
                        :aria-invalid="!!errors.contact_phone"
                        :aria-describedby="errors.contact_phone ? 'checkout-phone-error' : undefined"
                        :placeholder="t('common.phoneInputPlaceholder')"
                      />
                      <p v-if="errors.contact_phone" id="checkout-phone-error" role="alert" class="text-red-500 text-xs mt-1">
                        {{ errors.contact_phone }}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <!-- 地址信息 - 泰国三级联动地址选择器 -->
              <div class="mb-4">
                <label class="checkout-field-label mb-2 block text-sm font-medium text-slate-700">
                  {{ t('order.addressRegion') || '省市区选择' }} <span class="text-red-500">*</span>
                </label>
                <ThailandAddressSelector 
                  v-model="checkoutAddressRegion"
                  @change="handleCheckoutAddressRegionChange"
                />
                <p v-if="errors.province || errors.city || errors.district" class="text-red-500 text-xs mt-1">
                  {{ errors.province || errors.city || errors.district }}
                </p>
              </div>


              <!-- 详细地址 -->
              <div class="mb-4">
                <label for="checkout-detail-address" class="checkout-field-label mb-1.5 block text-sm font-medium text-slate-700">
                  {{ t('order.detailAddress') || '详细地址' }} <span class="text-red-500">*</span>
                </label>
                <textarea
                  id="checkout-detail-address"
                  v-model="orderForm.detail_address"
                  rows="3"
                  autocomplete="shipping street-address"
                  class="checkout-input min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 sm:text-sm"
                  :class="{ 'border-red-500': errors.detail_address }"
                  :aria-invalid="!!errors.detail_address"
                  :aria-describedby="errors.detail_address ? 'checkout-address-error' : undefined"
                  :placeholder="t('order.detailAddressPlaceholder')"
                ></textarea>
                <p v-if="errors.detail_address" id="checkout-address-error" role="alert" class="text-red-500 text-xs mt-1">
                  {{ errors.detail_address }}
                </p>
              </div>

              <!-- 地址类型 -->
              <div class="mb-4">
                <label for="checkout-address-type" class="checkout-field-label mb-1.5 block text-sm font-medium text-slate-700">
                  {{ t('order.addressType') || '地址类型' }}
                </label>
                <select
                  id="checkout-address-type"
                  v-model="orderForm.address_type"
                  class="checkout-input block h-11 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-base leading-5 text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 sm:text-sm"
                >
                  <option value="home">{{ t('order.addressHome') || '家庭' }}</option>
                  <!-- 第 45 轮：规范值是 office（与模型注释/管理端一致）；company 为历史别名 -->
                  <option value="office">{{ t('order.addressCompany') || '公司' }}</option>
                  <option value="other">{{ t('order.addressOther') || '其他' }}</option>
                </select>
              </div>

              <!-- 推荐码（可选） -->
              <div class="mb-4">
                <label for="checkout-referral-code" class="checkout-field-label mb-1.5 block text-sm font-medium text-slate-700">
                  {{ t('referral.code') || '推荐码' }} <span class="text-gray-400 text-xs">({{ t('common.optional') || '可选' }})</span>
                </label>
                <input
                  id="checkout-referral-code"
                  v-model="orderForm.referral_code"
                  type="text"
                  class="checkout-input min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 sm:text-sm"
                  :placeholder="t('referral.placeholder')"
                />
                <p class="text-gray-500 text-xs mt-1">
                  {{ t('referral.checkoutHint') || '填写推荐码可享受相关优惠，注册时将自动关联推荐人' }}
                </p>
              </div>
            </div>

            <!-- 支付方式 -->
            <div class="mt-6 pt-4 border-t">
              <label class="checkout-field-label mb-2 block text-sm font-medium text-slate-700">
                {{ t('order.paymentMethod') }} <span class="text-red-500">*</span>
              </label>
            <div class="space-y-3">
              <label class="flex items-center p-3 border rounded-lg cursor-pointer hover:bg-gray-50"
                     :class="[ orderForm.payment_method === 'cod' ? 'border-blue-500 bg-blue-50' : '', codDisabled ? 'opacity-50 cursor-not-allowed pointer-events-none' : '' ]"
                     @click="!codDisabled && (orderForm.payment_method = 'cod')">
                <input
                  v-model="orderForm.payment_method"
                  type="radio"
                  value="cod"
                  :disabled="codDisabled"
                  class="mr-3 text-blue-600"
                />
                <div class="flex-1">
                  <div class="flex items-center">
                    <span class="text-2xl mr-2">💰</span>
                    <span class="font-medium">{{ t('payment.cod') }}</span>
                  </div>
                  <p class="text-sm text-gray-500 mt-1">{{ t('payment.codDesc') }}</p>
                  <p v-if="codDisabled" class="text-xs text-red-500 mt-1">{{ t('payment.codDisabled') }}</p>
                </div>
              </label>
              
              <label class="flex items-center p-3 border rounded-lg cursor-pointer hover:bg-gray-50"
                     :class="{ 'border-blue-500 bg-blue-50': orderForm.payment_method === 'online' }"
                     @click="orderForm.payment_method = 'online'">
                <input
                  v-model="orderForm.payment_method"
                  type="radio"
                  value="online"
                  class="mr-3 text-blue-600"
                />
                <div class="flex-1">
                  <div class="flex items-center">
                    <span class="text-2xl mr-2">💳</span>
                    <span class="font-medium">{{ t('payment.online') }}</span>
                  </div>
                  <p class="text-sm text-gray-500 mt-1">{{ t('payment.onlineDesc') }}</p>
                </div>
              </label>

              <label
                v-if="showPointsRedeemCard"
                class="flex items-center p-3 border rounded-lg transition-colors select-none"
                :class="[
                  pointsOptionDisabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer hover:bg-gray-50',
                  orderForm.payment_method === 'points' && !pointsOptionDisabled ? 'border-blue-500 bg-blue-50' : 'border-gray-200'
                ]"
                @click="!pointsOptionDisabled && (orderForm.payment_method = 'points')"
              >
                <input
                  v-model="orderForm.payment_method"
                  type="radio"
                  value="points"
                  :disabled="pointsOptionDisabled"
                  class="mr-3 text-blue-600"
                />
                <div class="flex-1">
                  <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span class="text-2xl">⭐</span>
                    <span class="font-medium">{{ t('payment.pointsRedeem') }}</span>
                    <span
                      v-if="userStore.isLoggedIn && pointsBalanceReady"
                      class="text-sm text-amber-900 tabular-nums"
                    >
                      {{ t('payment.pointsBalanceLabel', { balance: pointsBalance }) }}
                    </span>
                  </div>
                  <p class="text-sm text-gray-500 mt-1">{{ t('payment.pointsRedeemDesc') }}</p>
                  <p
                    v-if="cartSupportsPointsPayment"
                    class="text-sm text-gray-700 mt-1 tabular-nums"
                  >
                    {{ t('payment.pointsOrderNeed', { need: orderPointsNeeded }) }}
                  </p>
                  <p v-if="pointsMixedCartBlocked" class="text-xs text-amber-800 mt-1">
                    {{ t('payment.pointsMixedCartHint') }}
                  </p>
                  <p v-if="cartHasBundle" class="text-xs text-amber-800 mt-1">
                    {{ t('payment.pointsBundleHint') }}
                  </p>
                  <p v-if="pointsInsufficientNotice" class="text-xs text-red-500 mt-1">
                    {{ pointsInsufficientNotice }}
                  </p>
                </div>
              </label>
            </div>
            </div>

            <!-- 订单备注 -->
            <div class="mt-4">
              <label for="checkout-order-notes" class="checkout-field-label mb-1.5 block text-sm font-medium text-slate-700">
                {{ t('order.notes') }}
              </label>
              <textarea
                id="checkout-order-notes"
                v-model="orderForm.notes"
                rows="2"
                class="checkout-input min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 sm:text-sm"
                :placeholder="t('order.notesPlaceholder')"
              ></textarea>
            </div>
          </div>
        </div>

        <!-- 订单摘要区域 -->
        <div class="mt-5 min-w-0 lg:col-span-4 lg:mt-0">
          <div class="checkout-summary-card rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_8px_30px_rgba(15,23,42,0.05)] sm:p-6 lg:sticky lg:top-20">
            <h3 class="mb-5 border-b border-slate-100 pb-4 text-xl font-semibold tracking-tight text-slate-950">{{ t('order.summary') }}</h3>

            <!-- 优惠券选择（积分换购与券互斥；仅登录用户可见） -->
            <div v-if="showCouponSelector" class="mb-4">
              <button
                type="button"
                class="w-full rounded-md border border-dashed border-gray-300 px-3 py-2 text-left text-sm hover:border-orange-400"
                @click="couponPickerOpen = !couponPickerOpen"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="inline-flex items-center gap-1 text-gray-600 shrink-0"><TicketIcon class="h-4 w-4" aria-hidden="true" />{{ t('coupon.select') }}</span>
                  <ChevronDownIcon
                    class="h-4 w-4 shrink-0 text-gray-400 transition-transform"
                    :class="{ 'rotate-180': couponPickerOpen }"
                    aria-hidden="true"
                  />
                </div>
                <!-- 选中券独占一行：避免窄栏下与标签同行重叠 -->
                <div v-if="selectedCoupon" class="mt-1 truncate font-medium text-orange-600">
                  {{ selectedCoupon.name }} -{{ portalCurrency.formatThb(Number(selectedCoupon.amount)) }}
                </div>
                <div v-else class="mt-1 text-gray-400">{{ t('coupon.none') }}</div>
              </button>

              <div v-if="couponPickerOpen" class="mt-2 max-h-64 overflow-y-auto rounded-md border border-gray-200">
                <div
                  class="flex cursor-pointer items-center justify-between px-3 py-2 text-sm hover:bg-gray-50"
                  :class="{ 'bg-gray-50 font-medium': !selectedCouponId }"
                  @click="selectCoupon(null)"
                >
                  <span>{{ t('coupon.none') }}</span>
                </div>
                <div v-if="loadingCoupons" class="border-t border-gray-100 px-3 py-3 text-sm text-gray-400">
                  {{ t('common.loading') }}
                </div>
                <div v-else-if="myUnusedCoupons.length === 0" class="border-t border-gray-100 px-3 py-3 text-sm text-gray-400">
                  {{ t('coupon.noUsable') }}
                </div>
                <div
                  v-for="c in myUnusedCoupons"
                  :key="c.id"
                  class="flex items-center justify-between gap-2 border-t border-gray-100 px-3 py-2 text-sm"
                  :class="[
                    couponDisabledForCurrentQuote(c) ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:bg-orange-50',
                    selectedCouponId === c.id ? 'bg-orange-50' : ''
                  ]"
                  @click="selectCoupon(c)"
                >
                  <div class="min-w-0">
                    <div class="truncate font-medium text-gray-900">{{ c.name }}</div>
                    <div class="mt-0.5 text-xs text-gray-500">
                      {{ couponMinSpendText(c) }} · {{ t('coupon.validTo', { date: formatCouponDate(c.expire_at) }) }}
                    </div>
                    <div v-if="couponDisabledForCurrentQuote(c)" class="mt-0.5 text-xs text-red-500">
                      {{ t('coupon.notEnough') }}
                    </div>
                  </div>
                  <span class="shrink-0 font-bold text-orange-600 tabular-nums">
                    -{{ portalCurrency.formatThb(Number(c.amount)) }}
                  </span>
                </div>
              </div>
            </div>

            <div class="space-y-3">
              <!-- 商品小计 -->
              <div class="flex justify-between">
                <span class="text-sm text-gray-600">{{ t('cart.subtotal') }}</span>
                <span class="text-sm font-medium">{{ portalCurrency.formatThb(summaryItemsTotal) }}</span>
              </div>

              <!-- 满减优惠（服务端报价；无报价/报价失败时不展示，摘要回退本地计算） -->
              <div v-if="orderForm.payment_method !== 'points' && quoteDiscount > 0" class="flex justify-between">
                <span class="text-sm text-gray-600 flex items-center flex-wrap gap-1">
                  <span>{{ t('checkout.promotionDiscount') }}</span>
                  <span
                    v-for="promo in appliedPromotions"
                    :key="promo.promotion_id"
                    class="px-1.5 py-0.5 text-xs bg-green-50 text-green-700 border border-green-200 rounded"
                  >{{ promo.name }}</span>
                </span>
                <span class="text-sm font-medium text-green-600 whitespace-nowrap tabular-nums">-{{ portalCurrency.formatThb(quoteDiscount) }}</span>
              </div>

              <!-- 优惠券优惠（服务端报价 applied_coupon；券不可用报价时 400 已自动取消选中） -->
              <div v-if="orderForm.payment_method !== 'points' && appliedCoupon" class="flex justify-between">
                <span class="text-sm text-gray-600 flex items-center flex-wrap gap-1">
                  <span>{{ t('coupon.discountLine') }}</span>
                  <span class="px-1.5 py-0.5 text-xs bg-green-50 text-green-700 border border-green-200 rounded">{{ appliedCoupon.name }}</span>
                </span>
                <span class="text-sm font-medium text-green-600 whitespace-nowrap tabular-nums">-{{ portalCurrency.formatThb(Number(appliedCoupon.amount)) }}</span>
              </div>

              <!-- 赠品（买多赠一，服务端报价 gifts；0 元不计入金额） -->
              <div
                v-for="(gift, index) in quoteGifts"
                :key="`${gift.product_id}-${index}`"
                class="flex justify-between"
              >
                <span class="text-sm text-gray-600 flex items-center flex-wrap gap-1 min-w-0">
                  <span>🎁</span>
                  <span class="truncate">{{ t('checkout.gift') }}: {{ gift.name }} × {{ gift.quantity }}</span>
                  <span
                    v-if="gift.promotion_name"
                    class="px-1.5 py-0.5 text-xs bg-green-50 text-green-700 border border-green-200 rounded"
                  >{{ gift.promotion_name }}</span>
                </span>
                <span class="text-sm font-medium text-green-600 whitespace-nowrap">{{ t('common.free') }}</span>
              </div>

              <!-- 运费 -->
              <div class="flex justify-between">
                <span class="text-sm text-gray-600">{{ t('order.shippingFee') }}</span>
                <span class="text-sm font-medium">{{ t('common.free') }}</span>
              </div>

              <template v-if="orderForm.payment_method === 'points' && cartSupportsPointsPayment">
                <div class="text-sm text-amber-900 whitespace-nowrap overflow-x-auto">
                  {{ t('payment.pointsOrderNeed', { need: orderPointsNeeded }) }}
                </div>
              </template>

              <div class="checkout-total mt-2 rounded-xl bg-blue-50/70 px-4 py-4 ring-1 ring-inset ring-blue-100">
                <!-- 积分支付：金额与标题同一行，说明单独一行，避免窄侧栏把「订单总计」等拆字 -->
                <template v-if="orderForm.payment_method === 'points' && cartSupportsPointsPayment">
                  <div class="flex flex-wrap justify-between gap-3 items-baseline">
                    <span class="text-lg font-semibold text-gray-900 shrink-0">{{ t('order.total') }}</span>
                    <span class="min-w-0 text-right text-xl font-bold text-amber-900 tabular-nums [overflow-wrap:anywhere]">{{ portalCurrency.formatThb('0.00') }}</span>
                  </div>
                  <p class="text-xs text-gray-600 mt-1.5 text-right leading-relaxed">
                    {{ t('payment.pointsPaySummary', { need: orderPointsNeeded }) }}
                  </p>
                </template>
                <div v-else class="flex flex-wrap justify-between gap-3 items-center">
                  <span class="text-lg font-semibold text-gray-900 shrink-0">{{ t('order.total') }}</span>
                  <span class="min-w-0 text-right text-xl font-bold text-blue-600 tabular-nums [overflow-wrap:anywhere]">{{ portalCurrency.formatThb(summaryPayable) }}</span>
                </div>
                <!-- 报价失败：上面的金额只是本地估算，必须说清楚 -->
                <p v-if="quoteFailed" class="mt-2 text-xs text-red-600 text-right leading-relaxed">
                  {{ t('checkout.quoteFailedHint') }}
                </p>
              </div>
            </div>

            <!--
              条款与年龄确认（第 54 轮）

              ⚠️ 放在**结算页**而不是只在注册页 ——
              游客的账号是**下单那一刻**由服务端自动创建的（createUserForOrder），
              注册页根本不会被触发 → 只加注册页 = 游客 100% 绕过。

              所以这里对所有人（登录 + 游客）都要求勾选，
              服务端在**建号之前**校验（否则会留下"号建好了、订单没成"的垃圾账号）。
            -->
            <div class="space-y-2">
              <!-- 第 74 轮：44px 热区只包住勾选框本身，文字/链接移出 label -->
              <div class="flex items-start gap-2 min-h-[44px] py-1 text-sm text-gray-700">
                <label class="shrink-0 inline-flex items-center justify-center h-11 w-11 cursor-pointer">
                  <input
                    v-model="orderForm.ageConfirmed"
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

              <div class="flex items-start gap-2 min-h-[44px] py-1 text-sm text-gray-700">
                <label class="shrink-0 inline-flex items-center justify-center h-11 w-11 cursor-pointer">
                  <input
                    v-model="orderForm.termsAccepted"
                    type="checkbox"
                    class="h-5 w-5 rounded border-gray-300 text-blue-600 shrink-0"
                    :aria-label="t('consent.termsLabel')"
                  >
                </label>
                <span class="min-w-0">
                  {{ t('consent.termsLabel') }}
                  <router-link to="/terms" class="inline-flex items-center min-h-[32px] text-blue-600 underline hover:text-blue-700">{{ t('consent.termsLink') }}</router-link> ·
                  <router-link to="/returns" class="inline-flex items-center min-h-[32px] text-blue-600 underline hover:text-blue-700">{{ t('consent.returnsLink') }}</router-link> ·
                  <router-link to="/privacy" class="inline-flex items-center min-h-[32px] text-blue-600 underline hover:text-blue-700">{{ t('consent.privacyLink') }}</router-link>
                  <span class="block mt-0.5 text-xs text-gray-500">{{ t('consent.identityNotice') }}</span>
                </span>
              </div>
            </div>

            <!-- 提交按钮 -->
            <div class="mt-6 space-y-3">
              <button
                type="button"
                @click="handleSubmitOrder"
                :disabled="submitting || cartStore.isEmpty || (userStore.isLoggedIn && !selectedAddress)"
                class="min-h-[48px] w-full rounded-xl border border-blue-600 bg-blue-600 px-4 py-3 font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span v-if="submitting">{{ t('common.submitting') }}</span>
                <span v-else>{{ t('order.submit') }}</span>
              </button>
              
              <router-link
                to="/cart"
                class="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-3 font-medium text-slate-700 transition-colors hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
              >
                {{ t('cart.backToCart') }}
              </router-link>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 支付二维码模态框 -->
    <div v-if="showPaymentModal" class="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div class="fixed inset-0 bg-black bg-opacity-50" @click="cancelOnlinePayment"></div>
      <div
        :ref="paymentPanelRef"
        role="dialog"
        aria-modal="true"
        aria-labelledby="checkout-pay-title"
        tabindex="-1"
        class="bg-white p-6 rounded-lg shadow-xl z-10 w-full max-w-md"
      >
        <div class="text-center">
          <h3 id="checkout-pay-title" class="text-lg font-medium mb-4">{{ t('payment.scanToPay') }}</h3>
          
          <!-- 订单金额 -->
          <div class="mb-4 p-4 bg-gray-50 rounded-lg">
            <!-- CNY金额 -->
            <div class="mb-3">
              <div class="text-sm text-gray-600">{{ t('order.amount') }}</div>
              <div class="text-2xl font-bold text-blue-600">{{ portalCurrency.formatThb(paymentModalThbDisplay) }}</div>
            </div>
            <!-- USDT金额 -->
            <div class="pt-3 border-t border-gray-200">
              <div class="text-sm text-gray-600">{{ t('payment.usdtAmount') }}</div>
              <div class="text-xl font-semibold text-green-600">{{ usdtAmount }} USDT</div>
            </div>
          </div>
          
          <!-- 二维码 -->
          <div class="mb-6 p-4 bg-gray-50 rounded-lg">
            <div class="w-48 h-48 mx-auto bg-white rounded-lg flex items-center justify-center border-2 border-dashed border-gray-300">
              <!-- 支付二维码图片 -->
              <div v-if="paymentQRCode" class="w-full h-full flex items-center justify-center">
                <img 
                  :src="getImageUrl(paymentQRCode)" 
                  :alt="t('payment.qrCode')" 
                  class="max-w-full max-h-full object-contain rounded-lg"
                  @error="handleQRCodeError"
                />
              </div>
              <!-- 默认显示 -->
              <div v-else class="text-center">
                <div class="text-6xl mb-2">📱</div>
                <div class="text-sm text-gray-500">{{ t('payment.scanToPay') }}</div>
                <div class="text-xs text-gray-400 mt-1">{{ t('payment.supportedMethods') }}</div>
              </div>
            </div>
            <!-- 保存二维码提示 -->
            <div v-if="paymentQRCode" class="mt-2 text-center">
              <div class="text-xs text-gray-500 bg-blue-50 px-3 py-2 rounded-md border border-blue-100">
                💡 {{ t('payment.qrCodeSaveTip') }}
              </div>
            </div>
          </div>
          
          <!-- 支付说明 -->
          <div class="mb-6 text-sm text-gray-600">
            <p>{{ t('payment.scanInstruction') }}</p>
            <p class="mt-1">{{ t('payment.rightClickToSave') }}</p>
            <p class="mt-1">{{ t('payment.confirmAfterPayment') }}</p>
          </div>
          
          <!-- 按钮组 -->
          <div class="flex space-x-3">
            <button
              type="button"
              :disabled="confirmingOnlinePayment"
              @click="cancelOnlinePayment"
              class="flex-1 px-4 py-2 border border-gray-300 rounded-md text-gray-700 hover:bg-gray-50 disabled:opacity-50"
            >
              {{ t('payment.cancel') }}
            </button>
            <button
              type="button"
              @click="completeOnlinePayment"
              :disabled="confirmingOnlinePayment"
              class="flex-1 px-4 py-2 bg-green-600 text-white rounded-md hover:bg-green-700 disabled:opacity-50"
            >
              {{ confirmingOnlinePayment ? t('common.submitting') : t('payment.complete') }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- 成功/错误消息 -->
    <div 
      v-if="message.show"
      :class="[
        'fixed top-4 right-4 z-50 p-4 rounded-lg shadow-lg max-w-sm',
        message.type === 'success' ? 'bg-green-100 border border-green-400 text-green-700' : 'bg-red-100 border border-red-400 text-red-700'
      ]"
    >
      <div class="flex">
        <CheckCircleIcon v-if="message.type === 'success'" class="h-5 w-5 mr-2" />
        <ExclamationCircleIcon v-else class="h-5 w-5 mr-2" />
        <span>{{ message.text }}</span>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { formatAmount } from '../../../shared/money.js'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useCartStore } from '../../stores/cart.js'
import { useUserStore } from '../../stores/user.js'
import { usePortalCurrencyStore, loadPublicConfig } from '../../stores/portalCurrency.js'
import { createOrder, confirmOnlinePayment as confirmOnlinePaymentApi } from '../../api/orders.js'
import { getMyCoupons } from '../../api/coupons.js'
import { getAddresses } from '../../api/addresses.js'
import api from '../../api/index.js'
import config from '../../../config/index.js'

// 格式化地址显示
const formatAddress = (address) => {
  const parts = []
  
  // 只添加非空的省市区信息
  if (address.province && address.province.trim()) {
    parts.push(address.province.trim())
  }
  if (address.city && address.city.trim()) {
    parts.push(address.city.trim())
  }
  if (address.district && address.district.trim()) {
    parts.push(address.district.trim())
  }
  
  // 组合省市区，用空格分隔
  const regionPart = parts.join(' ')
  
  // 添加详细地址
  if (address.detail_address && address.detail_address.trim()) {
    if (regionPart) {
      return `${regionPart} ${address.detail_address.trim()}`
    } else {
      return address.detail_address.trim()
    }
  }
  
  return regionPart || t('common.incompleteAddress')
}
import {
  ArrowLeftIcon,
  ShoppingBagIcon,
  MapPinIcon,
  CheckCircleIcon,
  ExclamationCircleIcon,
  PlusIcon,
  ChevronDownIcon,
  TicketIcon
} from '@heroicons/vue/24/outline'
import getCurrentLanguageValue from '../../utils/language.js'
import CountrySelector from '../../components/CountrySelector.vue'
import ThailandAddressSelector from '../../components/ThailandAddressSelector.vue'
import { validatePhoneI18n } from '../../utils/phoneValidation.js'
import { useModalDialog } from '../../composables/useModalDialog.js'
import { extractListFromResponse } from '../../utils/responseData.js'

// 国际化
const { t } = useI18n()

const router = useRouter()
const cartStore = useCartStore()
const userStore = useUserStore()
const portalCurrency = usePortalCurrencyStore()

const pointsBalance = ref(0)
const pointsBalanceReady = ref(false)
const checkoutPageRef = ref(null)
const loading = ref(true)
const submitting = ref(false)
const loadingAddresses = ref(false)
const showPaymentModal = ref(false)
const paymentQRCode = ref(null)
const exchangeRate = ref(0) // USD/USDT 汇算比例，与后台 exchange_rates.USD 一致
const pendingOnlinePaymentOrderId = ref(null)
const pendingOnlinePaymentThb = ref(null)
const confirmingOnlinePayment = ref(false)

// 下单幂等键：同一次下单意图共用一个 key，后端按用户作用域去重（重复提交返回首次订单）
const generateClientOrderKey = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `cok_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
}
const clientOrderKey = ref(generateClientOrderKey())

// 地址数据
const addresses = ref([])
const selectedAddress = ref(null)

/** 记住"上次用的地址"（下次结算自动选中） */
const REMEMBERED_ADDRESS_KEY = 'portal_last_address_id'
const readRememberedAddressId = () => {
  try {
    const raw = localStorage.getItem(REMEMBERED_ADDRESS_KEY)
    return raw ? Number(raw) : null
  } catch (_) { return null }
}
const rememberAddressId = (id) => {
  try {
    if (id) localStorage.setItem(REMEMBERED_ADDRESS_KEY, String(id))
    else localStorage.removeItem(REMEMBERED_ADDRESS_KEY)
  } catch (_) { /* ignore */ }
}

// 默认图片
const defaultImage = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMjAwIiBoZWlnaHQ9IjIwMCIgdmlld0JveD0iMCAwIDIwMCAyMDAiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxyZWN0IHdpZHRoPSIyMDAiIGhlaWdodD0iMjAwIiBmaWxsPSIjRjNGNEY2Ii8+CjxwYXRoIGQ9Ik02MCA2MEgxNDBWMTQwSDYwVjYwWiIgc3Ryb2tlPSIjOUI5QkEwIiBzdHJva2Utd2lkdGg9IjIiIGZpbGw9Im5vbmUiLz4KPGNpcmNsZSBjeD0iODAiIGN5PSI4MCIgcj0iMTAiIGZpbGw9IiM5QjlCQTAiLz4KPHBhdGggZD0iTTkwIDEwMEwxMjAgNzBMMTMwIDgwTDEyMCAxMDBMOTAgMTAwWiIgZmlsbD0iIzlCOUJBMCIvPgo8L3N2Zz4K'

// 订单行展示：商品行取 product，套餐行取 bundle
const itemImage = (item) => (item.bundle ? item.bundle.image : item.product?.image_url) || defaultImage
const itemName = (item) => item.bundle ? getCurrentLanguageValue(item.bundle, 'name') : (item.product?.name || '')

// 套餐组件行文本：组件名 × 数量（组件名按当前语言取值；嵌套 product 与扁平 product_name 行均兼容）
const bundleComponentsText = (bundle) => {
  const items = Array.isArray(bundle?.items) ? bundle.items : []
  return items
    .map(it => {
      const p = it.product || { name: it.product_name, name_th: it.product_name_th }
      return `${getCurrentLanguageValue(p, 'name')} × ${it.quantity}`
    })
    .join(' + ')
}

// 订单表单
const orderForm = reactive({
  contact_name: '',
  contact_country_code: '+66',
  contact_phone: '',
  province: '',
  city: '',
  district: '',
  postal_code: '',
  detail_address: '',
  address_type: 'home',
  delivery_address: '', // 用于向后兼容，会自动组合生成
  payment_method: 'cod', // cod: 货到付款, online: 在线付款
  notes: '',
  referral_code: '', // 推荐码（可选）
  // 条款与年龄确认（第 54 轮）：自我声明（系统无法核实身份/年龄）
  termsAccepted: false,
  ageConfirmed: false
})

// 结算页面三级联动地址选择器数据
const checkoutAddressRegion = ref({
  province: null,
  district: null,
  subDistrict: null,
  postalCode: ''
})

// 超过2件禁用货到付款
const codDisabled = computed(() => cartStore.itemCount > 2)

// 失效商品/套餐（已被删除）不可下单，渲染与提交时均过滤掉
const availableCartItems = computed(() =>
  cartStore.items.filter(item => (item.product || item.bundle) && !item.unavailable)
)

/** 失效商品（商品被删除/下架）：会被排除在下单之外 —— 但要让用户知道 */
const unavailableItems = computed(() =>
  cartStore.items.filter(item => item.unavailable || !(item.product || item.bundle))
)

/**
 * 库存不足的商品。
 *
 * 购物车里的 stock 是加购那一刻的快照，久了会过期；
 * 与其等提交后端报 400（"商品 X 库存不足"），不如下单前就说清楚。
 */
const stockIssues = computed(() => {
  const issues = []
  for (const item of availableCartItems.value) {
    const stock = Number(item.product?.stock)
    const qty = Number(item.quantity || 0)
    if (!Number.isFinite(stock) || stock <= 0) continue
    if (qty > stock) {
      issues.push({ id: item.id, name: itemName(item), stock, quantity: qty })
    }
  }
  return issues
})

const availableItemCount = computed(() =>
  availableCartItems.value.reduce((total, item) => total + item.quantity, 0)
)

// 购物车是否含组合套餐（套餐与积分换购互斥）
const cartHasBundle = computed(() =>
  cartStore.items.some(it => !!it.bundle_id)
)

const cartSupportsPointsPayment = computed(() =>
  userStore.isLoggedIn &&
  !cartHasBundle.value &&
  cartStore.items.length > 0 &&
  cartStore.items.every(it => Number(it.product?.points || 0) > 0)
)

/** 购物车中至少有一款「可积分兑换」商品（用于在非纯积分车时也展示卡片） */
const cartHasPointsProduct = computed(() =>
  cartStore.items.some(it => Number(it.product?.points || 0) > 0)
)

/** 登录且车里有可积分商品或组合套餐时展示积分换购卡（含套餐时禁用并提示互斥）；全部为现金商品则不展示 */
const showPointsRedeemCard = computed(() =>
  userStore.isLoggedIn && cartStore.items.length > 0 && (cartHasPointsProduct.value || cartHasBundle.value)
)

/** 混入非积分商品时不可选，仅展示说明 */
const pointsMixedCartBlocked = computed(() =>
  cartHasPointsProduct.value && !cartSupportsPointsPayment.value
)

const orderPointsNeeded = computed(() =>
  cartStore.items.reduce(
    (s, item) => s + Number(item.product?.points || 0) * Number(item.quantity || 0),
    0
  )
)

const pointsInsufficientNotice = computed(() => {
  if (!cartSupportsPointsPayment.value || !pointsBalanceReady.value) return ''
  if (orderPointsNeeded.value <= 0) return ''
  if (pointsBalance.value >= orderPointsNeeded.value) return ''
  return t('payment.pointsInsufficient', {
    balance: pointsBalance.value,
    need: orderPointsNeeded.value
  })
})

const pointsOptionDisabled = computed(() =>
  !cartSupportsPointsPayment.value ||
  orderPointsNeeded.value <= 0 ||
  !!pointsInsufficientNotice.value
)

watch(
  [cartSupportsPointsPayment, pointsOptionDisabled, codDisabled],
  () => {
    if (orderForm.payment_method === 'points' && pointsOptionDisabled.value) {
      orderForm.payment_method = codDisabled.value ? 'online' : 'cod'
    }
  }
)

// 表单验证错误
const errors = reactive({
  contact_name: '',
  contact_phone: '',
  province: '',
  city: '',
  district: '',
  detail_address: ''
})

const CHECKOUT_ERROR_FIELD_ORDER = [
  'contact_name',
  'contact_phone',
  'province',
  'city',
  'district',
  'detail_address'
]
const CHECKOUT_ERROR_INPUT_IDS = {
  contact_name: 'checkout-contact-name',
  contact_phone: 'checkout-contact-phone',
  detail_address: 'checkout-detail-address'
}
const CHECKOUT_REGION_SELECT_INDEX = { province: 0, city: 1, district: 2 }

/** 本地与服务端字段错误共用：等红框和 aria 渲染后，聚焦填写顺序中的首个错误。 */
const focusFirstCheckoutError = async () => {
  await nextTick()
  const firstField = CHECKOUT_ERROR_FIELD_ORDER.find(field => errors[field])
  const page = checkoutPageRef.value
  if (!firstField || !page) return

  let target
  if (Object.prototype.hasOwnProperty.call(CHECKOUT_REGION_SELECT_INDEX, firstField)) {
    const selects = page.querySelectorAll('.thailand-address-selector select')
    target = selects[CHECKOUT_REGION_SELECT_INDEX[firstField]]
  } else {
    target = page.querySelector(`#${CHECKOUT_ERROR_INPUT_IDS[firstField]}`)
  }
  target?.focus()
}

/**
 * 把服务端的**字段级**校验错误映射到本地表单字段（第 48 轮）。
 *
 * 后端现在会返回 `details: [{ field, message }]`（field = 字段路径），
 * 这里按字段名对上号 → 红框直接标到那一栏，
 * 而不是弹一条"这里错了"的 toast 让用户自己找。
 *
 * 对不上的字段（前端没有这一栏）忽略 —— 那些仍走顶部提示。
 */
const applyServerFieldErrors = (details) => {
  if (!Array.isArray(details)) return false
  let applied = false
  for (const item of details) {
    const field = String(item?.field || '').split('.').pop()
    if (!field) continue
    if (Object.prototype.hasOwnProperty.call(errors, field)) {
      errors[field] = item.message || ''
      applied = true
    }
  }
  return applied
}

// 消息提示
const message = reactive({
  show: false,
  type: 'success',
  text: ''
})

// 计算订单总金额
const totalAmount = computed(() => {
  return cartStore.totalAmount
})

// 服务端报价（满减等促销由后端计算；失败静默回退本地计算，不影响下单）
const quote = ref(null)
/** 组件内所有定时器：卸载时统一清理，避免向已卸载组件发请求 / 劫持路由 */
const timers = new Set()
const trackTimer = (id) => { timers.add(id); return id }
/** 报价防抖定时器：单独持有，便于单独取消 */
let quoteTimer = null
const clearAllTimers = () => {
  for (const id of timers) clearTimeout(id)
  timers.clear()
  if (quoteTimer) { clearTimeout(quoteTimer); quoteTimer = null }
}
let quoteSeq = 0

// 优惠券：进入结算拉取一次我的未使用券；选中后带 user_coupon_id 重新报价
const myUnusedCoupons = ref([])
const loadingCoupons = ref(false)
const couponPickerOpen = ref(false)
const selectedCouponId = ref(null)

const showCouponSelector = computed(() =>
  userStore.isLoggedIn && orderForm.payment_method !== 'points'
)

const selectedCoupon = computed(() =>
  myUnusedCoupons.value.find(c => c.id === selectedCouponId.value) || null
)

const appliedCoupon = computed(() => {
  const ac = quote.value?.applied_coupon
  return ac && ac.amount != null ? ac : null
})

const formatCouponDate = (s) => (s ? new Date(s).toLocaleDateString() : '-')

const couponMinSpendText = (c) => {
  const min = Number(c?.min_spend)
  if (Number.isFinite(min) && min > 0) {
    return t('coupon.minSpend', { amount: portalCurrency.formatThb(min) })
  }
  return t('coupon.noMinSpend')
}

// 客户端预判：门槛未达则灰显（最终仍以服务端 quote 为准）
const couponDisabledForCurrentQuote = (c) => {
  const min = Number(c?.min_spend) || 0
  return min > 0 && summaryItemsTotal.value < min
}

const selectCoupon = (c) => {
  if (c && couponDisabledForCurrentQuote(c)) return
  selectedCouponId.value = c ? c.id : null
  couponPickerOpen.value = false
}

const clearSelectedCoupon = () => {
  selectedCouponId.value = null
}

const loadMyCoupons = async () => {
  if (!userStore.isLoggedIn) return
  loadingCoupons.value = true
  try {
    const res = await getMyCoupons({ status: 'unused' })
    myUnusedCoupons.value = extractListFromResponse(res)
  } catch (_e) {
    myUnusedCoupons.value = []
  } finally {
    loadingCoupons.value = false
  }
}

const quoteDiscount = computed(() => {
  const d = Number(quote.value?.discount_amount)
  return Number.isFinite(d) && d > 0 ? d : 0
})

const appliedPromotions = computed(() =>
  Array.isArray(quote.value?.applied_promotions) ? quote.value.applied_promotions : []
)

// 服务端报价返回的赠品行（买多赠一；价格 0 不计入金额，报价失败回退本地时为空不展示）
const quoteGifts = computed(() =>
  Array.isArray(quote.value?.gifts) ? quote.value.gifts : []
)

const summaryItemsTotal = computed(() => {
  const v = Number(quote.value?.items_total)
  return Number.isFinite(v) ? v : cartStore.totalAmount
})

const summaryPayable = computed(() => {
  const thb = Number(quote.value?.payable_thb)
  if (Number.isFinite(thb)) return thb
  const billing = quote.value?.billing
  const amount = Number(billing?.amount)
  if (billing?.currency === 'THB' && Number.isFinite(amount)) return amount
  return totalAmount.value
})

/** 报价是否失败（失败时页面显示的金额只是本地估算，不是最终价） */
const quoteFailed = ref(false)

const fetchQuote = async () => {
  const seq = ++quoteSeq
  // 积分支付全额积分抵扣，不参与满减报价
  if (orderForm.payment_method === 'points') {
    quote.value = null
    return
  }
  // 套餐行按 bundle_id 提交，商品行按 product_id 提交
  const items = availableCartItems.value.map(item =>
    item.bundle_id
      ? { bundle_id: item.bundle_id, quantity: item.quantity }
      : { product_id: item.product_id, quantity: item.quantity }
  )
  if (items.length === 0) {
    quote.value = null
    return
  }
  const body = {
    items,
    payment_method: orderForm.payment_method,
    checkout_currency: portalCurrency.selectedCode
  }
  // 已选券且非积分支付时带券报价
  if (selectedCouponId.value) body.user_coupon_id = selectedCouponId.value
  try {
    const res = await api.post('/orders/quote', body)
    if (seq !== quoteSeq) return // 已有更新的报价请求，丢弃过期响应
    if (res.data?.success) quoteFailed.value = false
    quote.value = res.data?.success ? res.data.data : null
  } catch (error) {
    if (seq !== quoteSeq) return
    quote.value = null
    // 券不可用（400）：toast 服务端消息并自动取消选中，watch 会以无券重新报价
    if (body.user_coupon_id) {
      const msg = error.response?.data?.message
      clearSelectedCoupon()
      if (msg) showMessage(msg, 'error')
      quoteFailed.value = false
      return
    }
    /**
     * ⚠️ 报价失败**不能静默**。
     *
     * 静默的后果：quote 为空 → summaryPayable 回退到本地合计（**不含满减、不含券**）
     * → 页面上显示的是一个"看起来像最终价"的数字，
     * 而服务端下单时按满减后的金额扣 → **页面价 ≠ 订单实收**，
     * 用户按页面价付款、实收少了/多了，事后才发现 → 投诉、退款、对账扯皮。
     *
     * 所以：明确提示"报价未获取成功"，并在总计区标出"以实际下单金额为准"。
     */
    quoteFailed.value = true
    showMessage(t('checkout.quoteFailed'), 'error')
  }
}

// 购物车有效项/币种/支付方式/已选券变化时重新报价（300ms 防抖）
const loadQuote = () => {
  clearTimeout(quoteTimer)
  quoteTimer = trackTimer(setTimeout(fetchQuote, 300))
}

watch(
  () => [
    availableCartItems.value.map(item => `${item.bundle_id ? `b${item.bundle_id}` : item.product_id}:${item.quantity}`).join(','),
    orderForm.payment_method,
    portalCurrency.selectedCode,
    selectedCouponId.value
  ],
  loadQuote
)

// 积分换购与优惠券互斥：切换到积分支付时清空已选券
watch(
  () => orderForm.payment_method,
  (m) => {
    if (m === 'points') {
      clearSelectedCoupon()
      couponPickerOpen.value = false
    }
  }
)

const paymentModalThb = computed(() => {
  const p = pendingOnlinePaymentThb.value
  if (p != null && Number.isFinite(p)) return p
  return totalAmount.value
})

const paymentModalThbDisplay = computed(() =>
  Number.isFinite(Number(paymentModalThb.value)) ? formatAmount(paymentModalThb.value) : '0.00'
)

// 计算USDT金额（支付弹窗以内用订单底价 THB；未建单前兜底购物车合计）
const usdtAmount = computed(() => {
  const v = paymentModalThb.value * exchangeRate.value
  return Number.isFinite(v) ? v.toFixed(2) : '0.00'
})

// 显示消息
const showMessage = (text, type = 'success') => {
  message.text = text
  message.type = type
  message.show = true
  
  trackTimer(setTimeout(() => {
    message.show = false
  }, 5000))
}

// 获取完整的图片URL - 使用配置管理器
const getImageUrl = (imagePath) => {
  return config.buildStaticUrl(imagePath)
}

// 加载系统配置（共享缓存，避免与各页面重复请求）
const loadSystemConfig = async () => {
  const data = await loadPublicConfig()
  if (data) {
    paymentQRCode.value = data.payment_qrcode
    exchangeRate.value = parseFloat(data.exchange_rate || '0.00')
  }
}

// 加载用户地址（仅登录用户）
const loadAddresses = async () => {
  if (!userStore.isLoggedIn) {
    loadingAddresses.value = false
    return
  }
  
  try {
    loadingAddresses.value = true
    const response = await getAddresses()
    if (response.data.success) {
      addresses.value = response.data.data || []
      
      /**
       * 自动选地址，优先级：
       *   1. **上次下单用的地址**（很多人常寄同一个地址，但没把它设成默认）
       *   2. 默认地址
       *   3. 列表第一个
       * 原来只看 is_default —— 用户没设默认地址时**一个都不选**，
       * 还得自己点一下才能下单。
       */
      const rememberedId = readRememberedAddressId()
      const picked =
        (rememberedId && addresses.value.find(a => a.id === rememberedId)) ||
        addresses.value.find(addr => addr.is_default) ||
        addresses.value[0] ||
        null
      if (picked) {
        selectedAddress.value = picked
        // 自动填充表单
        orderForm.contact_name = picked.contact_name
        orderForm.contact_phone = picked.contact_phone
        orderForm.delivery_address = `${picked.province} ${picked.city} ${picked.district} ${picked.detail_address} ${picked.postal_code || ''}`.trim()
      }
    } else {
      addresses.value = []
    }
  } catch (error) {
    console.error('加载地址失败:', error)
    addresses.value = []
  } finally {
    loadingAddresses.value = false
  }
}

const loadPointsBalance = async () => {
  pointsBalanceReady.value = false
  if (!userStore.isLoggedIn) {
    pointsBalance.value = 0
    pointsBalanceReady.value = true
    return
  }
  try {
    const res = await api.get('/users/points/balance')
    pointsBalance.value = res.data?.success ? (Number(res.data.data?.balance) || 0) : 0
  } catch (_e) {
    pointsBalance.value = 0
  } finally {
    pointsBalanceReady.value = true
  }
}

// 处理订单国家变更
const handleOrderCountryChange = () => {
  // 当国家变更时，清空手机号以避免格式错误
  orderForm.contact_phone = ''
}

// 处理结算页面地址区域选择变化
const handleCheckoutAddressRegionChange = (regionData) => {
  // 更新表单中的省市区和邮编信息
  if (regionData.provinceData) {
    orderForm.province = regionData.provinceData.name
  } else {
    orderForm.province = ''
  }
  
  if (regionData.districtData) {
    orderForm.city = regionData.districtData.name
  } else {
    orderForm.city = ''
  }
  
  if (regionData.subDistrictData) {
    orderForm.district = regionData.subDistrictData.name
  } else {
    orderForm.district = ''
  }
  
  if (regionData.postalCode) {
    orderForm.postal_code = regionData.postalCode
  } else {
    orderForm.postal_code = ''
  }
  
  // 清除相关错误信息
  errors.province = ''
  errors.city = ''
  errors.district = ''
}

// 选择地址
const selectAddress = (address) => {
  selectedAddress.value = address
  rememberAddressId(address?.id)
  orderForm.contact_name = address.contact_name
  orderForm.contact_country_code = address.contact_country_code || '+66'
  orderForm.contact_phone = address.contact_phone
  orderForm.delivery_address = `${address.province} ${address.city} ${address.district} ${address.detail_address} ${address.postal_code || ''}`.trim()
}

// ARIA radio group：选中项 tabindex=0，其它项=-1，方向键按 roving tabindex 移动。
const addressTabIndex = (address) => {
  const activeId = selectedAddress.value?.id ?? addresses.value[0]?.id
  return address.id === activeId ? 0 : -1
}

const onAddressKeydown = async (event, address) => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    selectAddress(address)
    return
  }
  const navigationKeys = ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End']
  if (!navigationKeys.includes(event.key)) return
  event.preventDefault()
  const currentIndex = addresses.value.findIndex(item => item.id === address.id)
  if (currentIndex < 0) return
  let nextIndex = currentIndex
  if (event.key === 'Home') nextIndex = 0
  else if (event.key === 'End') nextIndex = addresses.value.length - 1
  else if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
    nextIndex = Math.min(addresses.value.length - 1, currentIndex + 1)
  } else {
    nextIndex = Math.max(0, currentIndex - 1)
  }
  const next = addresses.value[nextIndex]
  selectAddress(next)
  await nextTick()
  document.getElementById(`checkout-address-${next.id}`)?.focus()
}

// 去添加地址
/**
 * 去个人中心新增地址。
 *
 * `from=checkout` 告诉对方"我是从结算页来的" ——
 * 保存完地址要**自动跳回结算页**（结算页的文案就是这么承诺的：
 * 「添加地址后将自动返回结算页面」）。之前只跳过去、不回来，
 * 用户得自己再点一次"返回"，与文案不符。
 */
const goToAddAddress = () => {
  router.push('/profile?tab=addresses&from=checkout')
}

// 验证表单
const validateForm = () => {
  // 清空之前的错误
  Object.keys(errors).forEach(key => {
    errors[key] = ''
  })

  let isValid = true

  // 验证联系人
  if (!orderForm.contact_name.trim()) {
    errors.contact_name = t('validation.contactNameRequired')
    isValid = false
  }

  // 验证联系电话
  if (!orderForm.contact_phone.trim()) {
    errors.contact_phone = t('validation.contactPhoneRequired')
    isValid = false
  } else {
    const phoneValidation = validatePhoneI18n(orderForm.contact_phone.trim(), orderForm.contact_country_code, t)
    if (!phoneValidation.isValid) {
      errors.contact_phone = phoneValidation.message
      isValid = false
    }
  }

  // 验证省份
  if (!orderForm.province.trim()) {
    errors.province = t('validation.provinceRequired')
    isValid = false
  }

  // 验证城市
  if (!orderForm.city.trim()) {
    errors.city = t('validation.cityRequired')
    isValid = false
  }

  // 验证区县
  if (!orderForm.district.trim()) {
    errors.district = t('validation.districtRequired')
    isValid = false
  }

  // 验证详细地址
  if (!orderForm.detail_address.trim()) {
    errors.detail_address = t('validation.detailAddressRequired')
    isValid = false
  }

  return isValid
}

// 提交订单
const handleSubmitOrder = async () => {
  if (submitting.value) return

  /**
   * 条款与年龄确认（第 54 轮）：**下单前必须确认**。
   *
   * 这是对**所有人**的要求（含登录用户）——
   * 游客的账号是下单时才自动创建的，所以注册页的勾选框覆盖不到他们。
   */
  if (!orderForm.termsAccepted) {
    showMessage(t('consent.termsRequired'), 'error')
    return
  }
  if (!orderForm.ageConfirmed) {
    showMessage(t('consent.ageRequired'), 'error')
    return
  }

  // 登录用户必须选择地址
  if (userStore.isLoggedIn && !selectedAddress.value) {
    showMessage(t('address.pleaseAddFirst'), 'error')
    return
  }

  // 验证表单（仅对游客进行表单验证）
  if (!userStore.isLoggedIn && !validateForm()) {
    showMessage(t('order.pleaseCompleteShippingInfo'), 'error')
    await focusFirstCheckoutError()
    return
  }

  // 检查购物车是否为空
  if (cartStore.isEmpty) {
    showMessage(t('cart.emptyCannotSubmit'), 'error')
    return
  }

  // 购物车内商品全部失效（已被删除）时无法提交
  if (availableCartItems.value.length === 0) {
    showMessage(t('cart.productUnavailable'), 'error')
    return
  }

  //
  // ⚠️ 这里原来还有一段「游客下单前查手机号是否已注册」的预检，**已删除**（第 8 轮）。
  //
  // 原因：后端为了堵住「公开手机号枚举 oracle」，把
  // GET /api/users/check-phone/:phone 改成了**恒定形状**
  // （{ exists: false, registered: null, ... }，不查库、不泄露是否注册过）
  // → 那段预检**永远不会再触发**（exists 恒为 false），只是一次白跑的网络请求。
  //
  // 真正的拦截在服务端：POST /api/orders 时游客手机号已注册会被拒
  // （「该手机号已被注册，无法自动注册」）→ 见 submitOrder 里的处理。
  
  // 积分换购：直接提交订单（金额记为 0，后端扣积分）
  if (orderForm.payment_method === 'points') {
    if (pointsOptionDisabled.value) {
      showMessage(t('payment.pointsSubmitBlocked'), 'error')
      return
    }
    await submitOrder()
    return
  }

  await submitOrder()
}

/**
 * 服务端「这个手机号已经注册过了」的业务错误（第 8 轮）
 *
 * ## 背景
 *
 * 结算页原来有一段「游客下单前查手机号是否已注册」的预检
 * （GET /api/users/check-phone/:phone）。后端为了堵住「公开手机号枚举 oracle」，
 * 把那个接口改成了**恒定形状**（exists 恒为 false）→ 预检**永远不会触发**，
 * 只是一次白跑的网络请求 → 已删除（第 8 轮）。
 *
 * 真正的拦截在服务端：POST /api/orders 时，游客手机号若已注册会被拒
 * （userController.createUserForOrder 抛「该手机号已被注册，无法自动注册」）。
 *
 * ## 为什么还认得出来
 *
 * 服务端没给错误码，只有中文 message。界面不是中文时 serverMessageLocale 会把
 * 那句中文**降级**（message 被删、原文挪进 messageRaw）——
 * 原文**不丢**，所以内部判断仍然可靠；
 * 但**上屏的永远是本地化文案**（不会给泰文/英文用户甩一句中文）。
 */
const PHONE_REGISTERED_PATTERN = /已被注册|无法自动注册/

/** 这份响应是不是「手机号已注册」 */
const isPhoneRegisteredError = (data) => {
  if (!data || typeof data !== 'object') return false
  // 第 84 轮：服务端给了结构化 code 就按 code 判（不再依赖中文原文）
  if (data.code === 'PHONE_ALREADY_REGISTERED') return true
  // 兼容老服务端 / 滚动发布窗口：仍认中文原文（降级后 messageRaw 里还在）
  const raw = data.messageRaw || data.message || ''
  return PHONE_REGISTERED_PATTERN.test(String(raw))
}

/**
 * 跳登录前暂存的结算信息（第 86 轮 · M10）
 *
 * 「手机号已注册」→ 游客没法自动注册 → 必须去登录。
 * 原来 `router.push('/login')` **不带 redirect** → 登录完回到首页，
 * 用户辛辛苦苦填的收货信息**全没了**，只能从头再来一遍。
 *
 * 这里把**非敏感**的表单字段暂存在 sessionStorage（同源、关标签页即失效），
 * 登录后回到结算页时再填回去。
 *
 * ⚠️ 只存下面 CHECKOUT_PENDING_FIELDS 里列出的字段：
 *    **不存**账号、令牌、支付信息，也**不存**备注（自由文本，可能夹带敏感内容）。
 */
const CHECKOUT_PENDING_KEY = 'checkout_pending_form'

/** 允许暂存的字段（白名单：只存表单字段，不存任何账号/令牌/支付信息） */
const CHECKOUT_PENDING_FIELDS = [
  'contact_name',
  'contact_country_code',
  'contact_phone',
  'province',
  'city',
  'district',
  'detail_address',
  'postal_code',
  'address_type',
  'delivery_address',
  'payment_method',
  'referral_code'
]

/** 把当前填好的结算信息暂存起来 */
const stashCheckoutForm = () => {
  try {
    const snapshot = {}
    for (const key of CHECKOUT_PENDING_FIELDS) {
      const value = orderForm[key]
      if (typeof value === 'string' && value) snapshot[key] = value
    }
    sessionStorage.setItem(CHECKOUT_PENDING_KEY, JSON.stringify(snapshot))
  } catch (e) {
    // sessionStorage 不可用（隐私模式）→ 就这样，用户重填
  }
}

/** 登录后回到结算页：把暂存的结算信息填回去 */
const restoreCheckoutForm = () => {
  try {
    const raw = sessionStorage.getItem(CHECKOUT_PENDING_KEY)
    if (!raw) return false
    // 先删掉：只恢复一次，避免下次进来又被旧数据盖住
    sessionStorage.removeItem(CHECKOUT_PENDING_KEY)
    const snapshot = JSON.parse(raw)
    if (!snapshot || typeof snapshot !== 'object') return false
    let restored = false
    for (const key of CHECKOUT_PENDING_FIELDS) {
      const value = snapshot[key]
      if (typeof value === 'string' && value) {
        orderForm[key] = value
        restored = true
      }
    }
    return restored
  } catch (e) {
    return false
  }
}

/**
 * 「手机号已注册」→ 本地化提示 + 引导去登录（游客没法自动注册了）
 *
 * 第 86 轮 · M10：带上 redirect，登录后**回到结算页**，
 * 并把填好的收货信息暂存 → 登录后自动填回。
 */
const showPhoneRegisteredHint = () => {
  showMessage(t('user.phoneRegisteredLoginFirst'), 'error')
  stashCheckoutForm()
  trackTimer(setTimeout(() => {
    if (router.currentRoute.value.name === 'Checkout') {
      router.push({ path: '/login', query: { redirect: '/checkout' } })
    }
  }, 2000))
}

// 实际提交订单
const submitOrder = async () => {
  // 提交前先自查库存：把"下单失败"提前成"这里还剩几件"
  if (stockIssues.value.length) {
    showMessage(t('order.stockInsufficientTitle', { count: stockIssues.value.length }), 'error')
    return
  }
  submitting.value = true

  try {
    // 准备订单数据（过滤失效商品；套餐行按 bundle_id 提交）
    const orderData = {
      items: availableCartItems.value.map(item =>
        item.bundle_id
          ? { bundle_id: item.bundle_id, quantity: item.quantity }
          : { product_id: item.product_id, quantity: item.quantity }
      ),
      contact_name: orderForm.contact_name.trim(),
      contact_phone: `${orderForm.contact_country_code}${orderForm.contact_phone.trim()}`,
      delivery_address: userStore.isLoggedIn 
        ? orderForm.delivery_address.trim() // 登录用户使用已选择的地址
        : `${orderForm.province.trim()} ${orderForm.city.trim()} ${orderForm.district ? orderForm.district.trim() : ''} ${orderForm.detail_address.trim()} ${orderForm.postal_code ? orderForm.postal_code.trim() : ''}`.trim(), // 游客组合地址（包含邮编）
      payment_method: orderForm.payment_method,
      notes: orderForm.notes.trim(),
      clear_cart: true, // 提交订单后清空购物车
      client_order_key: clientOrderKey.value, // 幂等键：失败重试保持同 key 才能被后端去重
      // 条款与年龄确认（第 54 轮）：服务端会强制这两个为 true
      terms_accepted: true,
      age_confirmed: true,
      // 登录用户传递地址ID，游客用户传递省市区信息
      ...(userStore.isLoggedIn ? {
        address_id: selectedAddress.value?.id // 传递选中的地址ID
      } : {
        province: orderForm.province.trim(),
        city: orderForm.city.trim(),
        district: orderForm.district ? orderForm.district.trim() : '',
        detail_address: orderForm.detail_address.trim(),
        postal_code: orderForm.postal_code ? orderForm.postal_code.trim() : ''
      }),
      // 传递推荐码
      referral_code: orderForm.referral_code && orderForm.referral_code.trim() ? orderForm.referral_code.trim() : null,
      checkout_currency: portalCurrency.selectedCode,
      // 已选抵扣券（积分支付互斥，未选不传）
      ...(selectedCouponId.value && orderForm.payment_method !== 'points'
        ? { user_coupon_id: selectedCouponId.value }
        : {})
    }


    // 记住这次用的地址：下次结算直接选中它（哪怕用户没手动点过）
    rememberAddressId(selectedAddress.value?.id)

    // 调用API创建订单
    const response = await createOrder(orderData)

    if (response.data.success) {
      // 下单成功后更换幂等键：防止用户回退页面再次提交时撞同 key 拿到旧订单
      clientOrderKey.value = generateClientOrderKey()
      // 下单成功后清空已选券（券已被核销，留在本地状态会导致重复报价）
      clearSelectedCoupon()
      await cartStore.loadCart()
      const payload = response.data.data || {}

      if (orderForm.payment_method === 'online' && payload.order?.status === 'pending') {
        const ord = payload.order
        if (!ord?.id) {
          showMessage(t('order.submitFailed'), 'error')
          return
        }
        if (payload.autoRegistered && payload.user && payload.token) {
          // 先清空游客购物车（此刻仍是游客态，clearCart 走 localStorage 分支、不碰服务器购物车），
          // 否则 setAuth 触发 App.vue 的登录合并会把已下单商品重新合并进新账号（幽灵购物车）
          await cartStore.clearCart()
          userStore.setAuth(payload.user, payload.token)
          const phone = payload.user.phone
          const password = phone.slice(-8)
          showMessage(t('user.accountCreatedPassword', { password }), 'success')
        }
        pendingOnlinePaymentOrderId.value = ord.id
        pendingOnlinePaymentThb.value = parseFloat(ord.total_amount_thb)
        if (!Number.isFinite(pendingOnlinePaymentThb.value)) pendingOnlinePaymentThb.value = 0
        await loadSystemConfig()
        showMessage(t('order.onlinePayCreated'), 'success')
        showPaymentModal.value = true
        return
      }

      // 带订单号（第 118 轮）：响应丢失后重试的场景里顾客可能**未登录**
      // （重试命中去重时服务端按安全设计不发 token）—— 订单号是顾客
      // 联系客服查询订单的唯一凭据，必须展示。
      const orderNo = payload.order?.order_no
      showMessage(
        orderNo
          ? t('order.submitSuccessNo', { orderNo })
          : t('order.submitSuccess'),
        'success'
      )
      if (payload.autoRegistered && payload.user && payload.token) {
        // 同在线支付分支：setAuth 前清空游客购物车，避免登录合并把已下单商品塞回新账号
        await cartStore.clearCart()
        userStore.setAuth(payload.user, payload.token)
        const phone = payload.user.phone
        const password = phone.slice(-8)
        showMessage(t('user.accountCreatedPassword', { password }), 'success')
        await nextTick()
        trackTimer(setTimeout(() => {
          if (router.currentRoute.value.name === 'Checkout') {
            router.push({ path: '/profile', query: { tab: 'orders' } })
          }
        }, 500))
      } else if (payload.accountReused) {
        /**
         * 账号是**复用**的（同一手机号之前已建过账号）→ 服务端**不会**给 token
         * （任何知道这个手机号的人都能触发复用，发 token 等于交出账号会话）。
         * 订单已经创建成功，这里引导用户用自己的手机号 + 初始密码登录查看。
         */
        showMessage(
          t('order.accountReusedHint', { phone: payload.user?.phone || '' }),
          'info'
        )
        trackTimer(setTimeout(() => {
          if (router.currentRoute.value.name === 'Checkout') router.push('/login')
        }, 2000))
      } else if (!userStore.isLoggedIn) {
        showMessage(t('common.autoRegisterFailed'), 'error')
        trackTimer(setTimeout(() => {
          if (router.currentRoute.value.name === 'Checkout') router.push('/register')
        }, 2000))
      } else {
        await nextTick()
        await router.push({ path: '/profile', query: { tab: 'orders' } })
      }
    } else {
      // 提交失败保持同一幂等键：用户点重试时被后端幂等去重，避免产生重复订单（设计意图）
      /**
       * 游客手机号已注册 → 服务端拒绝自动注册（第 8 轮：预检已删，拦截挪到这里）
       */
      if (isPhoneRegisteredError(response.data)) {
        showPhoneRegisteredHint()
        return
      }
      /**
       * 第 48 轮：服务端返回字段级错误时，**标到对应表单项**，
       * 并且提示语说清楚是哪个字段（而不是笼统一句"提交失败"）。
       */
      if (applyServerFieldErrors(response.data?.details)) {
        showMessage(t('order.fixHighlightedFields'), 'error')
        await focusFirstCheckoutError()
      } else {
        showMessage(response.data.message || t('order.submitFailed'), 'error')
      }
    }

  } catch (error) {
    // 网络/服务器错误保持幂等键不变，重试才会被后端去重
    console.error('提交订单失败:', error)
    /**
     * 同幂等键但内容已改（如超时后改了地址/支付方式再提交）→ 后端拒绝复用旧 key（409）。
     * 轮换新 key 并明确告知用户再点一次，既不拿旧单冒充新单，也不会把用户卡死在同一个 key 上。
     */
    if (error.response?.status === 409 && error.response?.data?.code === 'IDEMPOTENCY_KEY_REUSED') {
      clientOrderKey.value = generateClientOrderKey()
      showMessage(t('order.idempotencyContentChanged'), 'error')
      return
    }
    /**
     * 游客手机号已注册 → 服务端拒绝自动注册（第 8 轮：预检已删，拦截挪到这里）
     */
    if (isPhoneRegisteredError(error.response?.data)) {
      showPhoneRegisteredHint()
      return
    }
    if (applyServerFieldErrors(error.response?.data?.details)) {
      showMessage(t('order.fixHighlightedFields'), 'error')
      await focusFirstCheckoutError()
      return
    }
    const serverMessage = error.response?.data?.message
    /**
     * 第 48 轮：不要把 axios 的原文（"Network Error" / "timeout of 10000ms exceeded"）
     * 甩给用户 —— 那不是他能处理的信息。统一成"网络不稳，请重试"这类可执行的说法。
     */
    const errorMessage = serverMessage || t('order.submitFailedRetry')
    showMessage(errorMessage, 'error')
  } finally {
    submitting.value = false
  }
}

// 完成在线付款（仅确认已创建的待支付订单）
const completeOnlinePayment = async () => {
  const id = pendingOnlinePaymentOrderId.value
  if (!id) {
    showPaymentModal.value = false
    return
  }
  confirmingOnlinePayment.value = true
  try {
    const response = await confirmOnlinePaymentApi(id)
    if (!response.data?.success) {
      showMessage(response.data?.message || t('order.submitFailed'), 'error')
      return
    }
    showPaymentModal.value = false
    pendingOnlinePaymentOrderId.value = null
    pendingOnlinePaymentThb.value = null
    showMessage(t('order.payConfirmOk'), 'success')
    await nextTick()
    await router.push({ path: '/profile', query: { tab: 'orders' } })
  } catch (error) {
    console.error(error)
    showMessage(error.response?.data?.message || t('order.submitFailedRetry'), 'error')
  } finally {
    confirmingOnlinePayment.value = false
  }
}

const cancelOnlinePayment = () => {
  if (confirmingOnlinePayment.value) return
  showPaymentModal.value = false
  pendingOnlinePaymentOrderId.value = null
  pendingOnlinePaymentThb.value = null
  router.push({ path: '/profile', query: { tab: 'orders' } })
}

/**
 * 支付二维码弹窗的无障碍行为（第 8 轮）
 *
 * 打开时聚焦第一个可聚焦元素、Esc 关闭、关闭后归还焦点。
 * Esc 只**关弹窗**（不触发取消付款的副作用 —— 那是点遮罩/取消按钮的事）。
 */
const { panelRef: paymentPanelRef } = useModalDialog(showPaymentModal, () => {
  showPaymentModal.value = false
})

// 处理二维码加载错误
const handleQRCodeError = () => {
  console.warn('支付二维码加载失败，显示默认内容')
  paymentQRCode.value = null
}


// 返回上一页
const goBack = () => {
  router.go(-1)
}

// 页面初始化
onMounted(async () => {
  try {
    // 并行加载购物车数据、地址数据和系统配置
    await Promise.all([
      cartStore.loadCart(),
      loadAddresses(),
      loadSystemConfig(),
      loadPointsBalance(),
      loadMyCoupons()
    ])
    if (codDisabled.value && orderForm.payment_method === 'cod') {
      orderForm.payment_method = 'online'
    }

    /**
     * 恢复「跳登录前暂存」的结算信息（第 86 轮 · M10）。
     *
     * 必须放在 loadAddresses() **之后**：登录用户会自动选中已保存的地址并
     * 覆盖表单，而用户从游客流程带回来的地址才是他刚才填的 → 以它为准。
     */
    restoreCheckoutForm()

    // 初次报价（满减摘要）
    loadQuote()
    
    // 如果购物车为空，跳转到购物车页面
    if (cartStore.isEmpty) {
      showMessage(t('cart.emptyCannotSubmit'), 'error')
      trackTimer(setTimeout(() => {
        if (router.currentRoute.value.name === 'Checkout') router.push('/cart')
      }, 2000))
      return
    }

  } catch (error) {
    console.error('加载页面数据失败:', error)
    showMessage(t('error.loadFailed'), 'error')
  } finally {
    loading.value = false
  }
})

// 卸载时清理所有定时器：避免向已卸载组件发请求、避免延迟跳转劫持路由
onUnmounted(() => {
  clearAllTimers()
})
</script>

<style scoped>
.line-clamp-2 {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.checkout-grid,
.checkout-card,
.checkout-summary-card,
.checkout-item-summary > * {
  min-width: 0;
}

.checkout-input {
  max-width: 100%;
}

.checkout-address-card p,
.checkout-item-summary,
.checkout-alert {
  overflow-wrap: anywhere;
}

.checkout-address-card[aria-checked='true'] {
  box-shadow: 0 0 0 1px rgb(59 130 246 / 0.12);
}

@media (max-width: 639px) {
  .checkout-content {
    width: 100%;
  }
}
</style>