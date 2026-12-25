<template>
  <div class="profile-page min-h-screen bg-slate-50 px-4 py-5 sm:p-8">
    <div class="ui-slide-up mx-auto max-w-6xl">
      <!-- 返回按钮 -->
      <div class="mb-6">
        <button 
          @click="router.go(-1)" 
          class="inline-flex min-h-[44px] items-center rounded-lg px-2 text-sm font-medium text-slate-600 transition-colors hover:bg-white hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          ← {{ t('common.back') }}
        </button>
      </div>

      <h1 class="mb-6 text-2xl font-bold tracking-tight text-slate-950 sm:mb-8 sm:text-3xl">{{ t('nav.profile') }}</h1>

      <!-- 用户信息卡片 -->
      <div class="profile-user-card mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_8px_30px_rgba(15,23,42,0.05)] sm:mb-8 sm:p-6">
        <div class="flex items-center space-x-4">
          <div class="w-16 h-16 bg-blue-100 rounded-full flex items-center justify-center text-2xl shrink-0 overflow-hidden ring-2 ring-gray-100">
            <img v-if="avatarDisplayUrl" :src="avatarDisplayUrl" alt="" class="w-full h-full object-cover" />
            <UserIcon v-else class="h-8 w-8 text-blue-400" />
          </div>
          <div class="flex-1 min-w-0">
            <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
              <p class="text-lg font-semibold text-gray-900">{{ displayNickname }}</p>
              <input
                ref="avatarFileInput"
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                class="hidden"
                @change="onAvatarFileChange"
              />
              <button
                type="button"
                class="inline-flex min-h-[44px] shrink-0 items-center rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:opacity-50"
                :disabled="avatarUploading"
                @click="avatarFileInput?.click()"
              >
                {{ avatarUploading ? t('profile.avatarUploading') : t('profile.changeAvatar') }}
              </button>
              <button
                v-if="userStore.user?.avatar_url"
                type="button"
                class="inline-flex min-h-[44px] shrink-0 items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50"
                :disabled="avatarUploading || profileSaving"
                @click="removeAvatar"
              >
                {{ t('profile.removeAvatar') }}
              </button>
            </div>
            <p class="text-xs text-gray-400 mt-1">{{ t('profile.avatarHint') }}</p>
            <p class="text-sm text-gray-600 mt-2">📱 {{ userStore.user?.phone || t('profile.phoneNotSet') }}</p>
            <p class="text-xs text-gray-400">📅 {{ t('profile.registerTime') }}: {{ formatDate(userStore.user?.created_at) }}</p>
          </div>
        </div>
      </div>

      <!-- 统计卡片 -->
      <div class="mb-6 grid grid-cols-2 gap-3 sm:gap-4 sm:mb-8 lg:grid-cols-4">
        <div class="profile-stat-card rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_4px_20px_rgba(15,23,42,0.035)] sm:p-6">
          <div class="flex items-center">
            <div class="h-8 w-8 text-green-600 flex items-center justify-center"><CheckCircleIcon class="h-8 w-8" /></div>
            <div class="ml-4">
              <p class="text-2xl font-semibold text-gray-900">{{ profileMetrics.order_count }}</p>
              <p class="text-sm text-gray-600">{{ t('profile.completedOrders') }}</p>
            </div>
          </div>
        </div>
        <div class="profile-stat-card rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_4px_20px_rgba(15,23,42,0.035)] sm:p-6">
          <div class="flex items-center">
            <div class="h-8 w-8 text-blue-600 flex items-center justify-center"><MapPinIcon class="h-8 w-8" /></div>
            <div class="ml-4">
              <p class="text-2xl font-semibold text-gray-900">{{ addresses.length }}</p>
              <p class="text-sm text-gray-600">{{ t('profile.shippingAddresses') }}</p>
            </div>
          </div>
        </div>
        <div class="profile-stat-card rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_4px_20px_rgba(15,23,42,0.035)] sm:p-6">
          <div class="flex items-center">
            <div class="h-8 w-8 text-purple-600 flex items-center justify-center"><CurrencyDollarIcon class="h-8 w-8" /></div>
            <div class="ml-4 min-w-0">
              <p class="text-2xl font-semibold text-gray-900">{{ t('product.currencyThbSymbol') }}{{ formatMoneyThb(profileMetrics.spent_thb) }}</p>
              <p class="text-sm text-gray-600">{{ t('profile.totalSpent') }}</p>
              <p class="text-xs text-gray-400">{{ t('profile.totalSpentHintThb') }}</p>
            </div>
          </div>
        </div>
        <div class="profile-stat-card rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_4px_20px_rgba(15,23,42,0.035)] sm:p-6">
          <div class="flex items-center">
            <div class="h-8 w-8 text-amber-600 flex items-center justify-center"><StarIcon class="h-8 w-8" /></div>
            <div class="ml-4">
              <p class="text-2xl font-semibold text-amber-900 tabular-nums">{{ profileMetrics.points_balance }}</p>
              <p class="text-sm text-gray-600">{{ t('profile.pointsBalanceTitle') }}</p>
            </div>
          </div>
        </div>
      </div>

      <!-- 标签导航 -->
      <div class="profile-main-card overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_8px_30px_rgba(15,23,42,0.05)]">
        <div class="border-b border-slate-200 bg-white p-3 sm:px-4">
          <!--
            横向可滚动（第 50 轮）：
            标签从 4 个加到 5 个（第 45 轮加了「我的售后」），
            再加上 `space-x-8`（32px 间隔）+ 图标 + 文案，
            在 393px 的手机上**必然排不下** → 整个页面被撑到 500px 宽 →
            连带把地址弹窗也推出屏幕（弹窗里的「添加」按钮点不到）。

            改成 `overflow-x-auto` + 标签 `shrink-0`：
            标签排不下时**标签条自己横向滚**，页面宽度不再被撑开。
            （`scrollbar-width: none` 是为了不显示滚动条；仍可滑动。）
          -->
          <nav class="profile-tabs flex gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1.5" style="scrollbar-width: none; -webkit-overflow-scrolling: touch;" :aria-label="t('nav.profile')">
            <button 
              type="button"
              :aria-current="activeTab === 'orders' ? 'page' : undefined"
              @click="activeTab = 'orders'" 
              :class="[
                'profile-tab flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-lg px-3 py-2.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
                activeTab === 'orders' 
                  ? 'bg-white text-blue-700 shadow-sm ring-1 ring-slate-200'
                  : 'text-slate-500 hover:bg-white/70 hover:text-slate-800'
              ]"
            >
              <ShoppingBagIcon class="w-5 h-5 mr-2" />
              {{ t('profile.myOrders') }}
            </button>
            <!-- 我的售后（第 45 轮）：让客户能看到自己提交的售后单被处理成什么状态 -->
            <button
              type="button"
              :aria-current="activeTab === 'afterSales' ? 'page' : undefined"
              @click="activeTab = 'afterSales'"
              :class="[
                'profile-tab flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-lg px-3 py-2.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
                activeTab === 'afterSales'
                  ? 'bg-white text-blue-700 shadow-sm ring-1 ring-slate-200'
                  : 'text-slate-500 hover:bg-white/70 hover:text-slate-800'
              ]"
            >
              <ExclamationCircleIcon class="w-5 h-5 mr-2" />
              {{ t('afterSale.tab') }}
            </button>
            <button 
              type="button"
              :aria-current="activeTab === 'addresses' ? 'page' : undefined"
              @click="activeTab = 'addresses'" 
              :class="[
                'profile-tab flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-lg px-3 py-2.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
                activeTab === 'addresses' 
                  ? 'bg-white text-blue-700 shadow-sm ring-1 ring-slate-200'
                  : 'text-slate-500 hover:bg-white/70 hover:text-slate-800'
              ]"
            >
              <MapPinIcon class="w-5 h-5 mr-2" />
              {{ t('profile.shippingAddresses') }}
            </button>
            <button
              type="button"
              :aria-current="activeTab === 'points' ? 'page' : undefined"
              @click="activeTab = 'points'"
              :class="[
                'profile-tab flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-lg px-3 py-2.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
                activeTab === 'points'
                  ? 'bg-white text-blue-700 shadow-sm ring-1 ring-slate-200'
                  : 'text-slate-500 hover:bg-white/70 hover:text-slate-800'
              ]"
            >
              <StarIcon class="w-5 h-5 mr-2" />
              {{ t('profile.pointsLedgerTab') }}
            </button>
            <button
              type="button"
              :aria-current="activeTab === 'coupons' ? 'page' : undefined"
              @click="activeTab = 'coupons'"
              :class="[
                'profile-tab flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-lg px-3 py-2.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
                activeTab === 'coupons'
                  ? 'bg-white text-blue-700 shadow-sm ring-1 ring-slate-200'
                  : 'text-slate-500 hover:bg-white/70 hover:text-slate-800'
              ]"
            >
              <TicketIcon class="w-5 h-5 mr-2" />
              {{ t('coupon.tab') }}
            </button>
            <button 
              type="button"
              :aria-current="activeTab === 'profile' ? 'page' : undefined"
              @click="activeTab = 'profile'" 
              :class="[
                'profile-tab flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-lg px-3 py-2.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
                activeTab === 'profile' 
                  ? 'bg-white text-blue-700 shadow-sm ring-1 ring-slate-200'
                  : 'text-slate-500 hover:bg-white/70 hover:text-slate-800'
              ]"
            >
              <UserIcon class="w-5 h-5 mr-2" />
              {{ t('user.profile') }}
            </button>
          </nav>
        </div>

        <!-- 标签内容区域 -->
        <div class="p-4 sm:p-6">
          <div v-if="activeTab === 'orders'">
            <div class="flex flex-wrap items-start justify-between gap-3 mb-3">
              <h3 class="text-lg font-medium text-gray-900">{{ t('profile.myOrders') }}</h3>
              <div class="flex flex-wrap items-end gap-3">
                <!--
                  「全部时间」（第 46 轮）：默认只看最近 3 个月，
                  早于 3 个月的订单**默认看不见** → 客户会以为记录丢了。
                  给一个"全部时间"的开关（后端空日期=不过滤 ✓）。
                -->
                <!-- 第 74 轮：44px 热区只包住勾选框本身，文字不再切换勾选 -->
                <div class="flex items-center self-end pb-2">
                  <label class="inline-flex items-center justify-center h-11 w-11 cursor-pointer">
                    <input v-model="ordersAllTime" type="checkbox" class="rounded border-gray-300" :aria-label="t('profile.allTime')" />
                  </label>
                  <span class="text-xs text-gray-600">{{ t('profile.allTime') }}</span>
                </div>
                <div class="flex flex-col">
                  <label class="text-xs text-gray-500">{{ t('profile.dateFrom') }}</label>
                  <input
                    v-model="ordersDateFrom"
                    type="date"
                    :disabled="ordersAllTime"
                    class="rounded border border-gray-300 px-2 py-1.5 text-sm disabled:opacity-50"
                  />
                </div>
                <div class="flex flex-col">
                  <label class="text-xs text-gray-500">{{ t('profile.dateTo') }}</label>
                  <input
                    v-model="ordersDateTo"
                    type="date"
                    :disabled="ordersAllTime"
                    class="rounded border border-gray-300 px-2 py-1.5 text-sm disabled:opacity-50"
                  />
                </div>
                <!--
                  订单状态筛选（第 46 轮）：后端早就支持 ?status=（逗号分隔多状态），
                  但前端**只有日期筛选** → 客户想看"我的退款中/已完成"只能靠日期硬筛。
                -->
                <div class="flex flex-col min-w-[200px]">
                  <label class="text-xs text-gray-500">{{ t('profile.orderStatusFilter') }}</label>
                  <div class="flex flex-wrap gap-1">
                    <button
                      v-for="opt in ORDER_STATUS_FILTERS"
                      :key="opt.value"
                      type="button"
                      class="px-2 py-1 rounded-full text-xs border transition-colors"
                      :class="ordersStatusFilter.includes(opt.value)
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white text-gray-600 border-gray-300 hover:border-gray-400'"
                      @click="toggleOrderStatus(opt.value)"
                    >
                      {{ opt.label }}
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  class="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                  :disabled="loadingOrders"
                  @click="applyOrderFilters"
                >
                  {{ t('profile.applyFilter') }}
                </button>
              </div>
            </div>
            <p class="text-xs text-gray-600 mb-4">
              {{
                t('profile.ordersRangeSpend', {
                  amount: `${t('product.currencyThbSymbol')}${formatMoneyThb(ordersSpentSum)}`
                })
              }}
            </p>

            <div v-if="loadingOrders" class="text-center py-8">
              <div class="inline-block animate-spin rounded-full h-6 w-6 border-b-2 border-blue-600"></div>
              <p class="mt-2 text-sm text-gray-500">{{ t('profile.loadingOrders') }}</p>
            </div>

            <template v-else-if="orders.length > 0">
              <div
                ref="ordersScrollRoot"
                class="max-h-[min(65vh,600px)] overflow-y-auto overscroll-contain space-y-4 rounded-lg border border-gray-100 p-3 pr-2"
              >
                <div
                  v-for="order in orders"
                  :key="order.id"
                  class="rounded-lg border p-4 transition-shadow hover:shadow-md"
                >
                  <div class="mb-2 flex justify-between items-start">
                    <div>
                      <div class="font-medium">{{ t('order.orderNo') }}: {{ order.order_no }}</div>
                      <div class="text-sm text-gray-600">{{ formatDateTime(order.created_at) }}</div>
                    </div>
                    <div class="text-right">
                      <div class="font-medium" v-if="order.payment_method === 'online'">
                        <div class="text-blue-600">{{ orderAmountMain(order).mainLabel }}</div>
                        <div class="text-xs text-gray-500">≈ {{ usdtHint(order) }} USDT</div>
                      </div>
                      <div class="font-medium" v-else-if="order.payment_method === 'points'">
                        <div class="text-amber-900">{{ orderAmountMain(order).mainLabel }}</div>
                      </div>
                      <div class="font-medium" v-else>
                        {{ orderAmountMain(order).mainLabel }}
                      </div>
                      <div :class="['text-sm', getStatusStyle(order.status)]">
                        {{ getStatusText(order.status) }}
                      </div>
                    </div>
                  </div>
                  <div class="text-sm text-gray-700">
                    {{ order.delivery_address }}
                    <span v-if="order.postal_code" class="ml-1">({{ t('address.postalCode') || '邮编' }}: {{ order.postal_code }})</span>
                  </div>
                  <div class="mt-2 flex flex-wrap justify-end gap-2">
                    <button
                      v-if="order.status === 'pending' && order.payment_method === 'online'"
                      type="button"
                      class="rounded border border-green-600 bg-green-600 px-3 py-1 text-xs font-medium text-white hover:bg-green-700"
                      @click="openOnlinePayForOrder(order)"
                    >
                      {{ t('order.goPay') }}
                    </button>
                    <!--
                      触控热区（第 66 轮）：`py-1` 的小按钮在手机上只有 **28px** 高，
                      低于 40px 的可点下限 → 拇指按不准。
                      改成 `min-h-[40px]`（内容垂直居中，视觉不变）。
                    -->
                    <button
                      type="button"
                      @click="viewOrderDetail(order.id)"
                      class="rounded border border-gray-300 px-3 py-1 text-xs min-h-[40px] inline-flex items-center hover:bg-gray-50"
                    >
                      {{ t('profile.viewDetails') }}
                    </button>
                    <!-- 再来一单：复购型商场的刚需 —— 老客户不该每次都重新挑一遍 -->
                    <button
                      type="button"
                      :disabled="reorderingId === order.id"
                      @click="reorder(order)"
                      class="rounded border border-blue-600 px-3 py-1 text-xs font-medium text-blue-700 min-h-[40px] inline-flex items-center hover:bg-blue-50 disabled:opacity-50"
                    >
                      {{ reorderingId === order.id ? t('order.reordering') : t('order.reorder') }}
                    </button>
                  </div>
                </div>
                <div ref="ordersLoadSentinel" class="h-1 w-full shrink-0" aria-hidden="true" />
                <div v-if="loadingMoreOrders" class="flex justify-center py-3">
                  <div class="h-6 w-6 animate-spin rounded-full border-b-2 border-blue-600"></div>
                </div>
                <p v-else-if="!ordersHasMore && orders.length > 0" class="py-2 text-center text-xs text-gray-400">
                  {{ t('profile.noMoreItems') }}
                </p>
              </div>
            </template>

            <div v-else class="py-12 text-center">
              <div class="mx-auto flex h-12 w-12 items-center justify-center text-gray-400"><ShoppingBagIcon class="h-12 w-12" /></div>
              <h3 class="mt-2 text-sm font-medium text-gray-900">{{ t('order.noOrders') }}</h3>
              <p class="mt-1 text-sm text-gray-500">{{ t('profile.noOrdersDesc') }}</p>
            </div>
          </div>

          <!-- 我的售后（第 45 轮）：售后闭环的"客户可见"那一端 -->
          <div v-else-if="activeTab === 'afterSales'">
            <div class="flex items-center justify-between mb-4">
              <h3 class="text-lg font-medium text-gray-900">{{ t('afterSale.title') }}</h3>
              <button
                type="button"
                class="text-sm text-blue-600 hover:text-blue-700"
                @click="loadMyAfterSales"
              >
                {{ t('common.refresh') }}
              </button>
            </div>

            <div v-if="loadingAfterSales" class="text-center py-8">
              <div class="inline-block animate-spin rounded-full h-6 w-6 border-b-2 border-blue-600"></div>
              <p class="mt-2 text-sm text-gray-500">{{ t('common.loading') }}</p>
            </div>

            <div v-else-if="myAfterSales.length === 0" class="text-center py-12 text-gray-500">
              {{ t('afterSale.listEmpty') }}
            </div>

            <div v-else class="space-y-3">
              <div
                v-for="item in myAfterSales"
                :key="item.id"
                class="border border-gray-200 rounded-lg p-4"
              >
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex items-center gap-2 text-sm text-gray-600">
                    <span class="text-gray-500">{{ t('afterSale.orderNo') }}:</span>
                    <span class="font-medium text-gray-900">{{ item.order?.order_no || `#${item.order_id}` }}</span>
                    <span class="px-2 py-0.5 rounded text-xs"
                      :class="item.type === 'refund' ? 'bg-amber-100 text-amber-700' : 'bg-blue-100 text-blue-700'">
                      {{ item.type === 'refund' ? t('afterSale.typeRefund') : t('afterSale.typeReturn') }}
                    </span>
                  </div>
                  <span class="px-2 py-0.5 rounded text-xs" :class="afterSaleStatusClass(item.status)">
                    {{ afterSaleStatusText(item.status) }}
                  </span>
                </div>
                <p class="mt-2 text-sm text-gray-700">{{ item.reason }}</p>
                <p v-if="item.admin_note" class="mt-2 text-xs text-gray-500">
                  {{ t('afterSale.adminNote') }}: {{ item.admin_note }}
                </p>
                <p class="mt-1 text-xs text-gray-400">
                  {{ t('afterSale.appliedAt') }}: {{ formatDate(item.created_at) }}
                </p>
              </div>
            </div>
          </div>

          <div v-else-if="activeTab === 'points'">
            <div class="flex flex-wrap items-start justify-between gap-3 mb-3">
              <h3 class="text-lg font-medium text-gray-900">{{ t('profile.pointsLedgerTab') }}</h3>
              <div class="flex flex-wrap items-end gap-3">
                <!-- 「全部时间」（第 46 轮）：积分流水同理，早于 3 个月的默认看不见 -->
                <div class="flex items-center self-end pb-2">
                  <label class="inline-flex items-center justify-center h-11 w-11 cursor-pointer">
                    <input v-model="pointsAllTime" type="checkbox" class="rounded border-gray-300" :aria-label="t('profile.allTime')" />
                  </label>
                  <span class="text-xs text-gray-600">{{ t('profile.allTime') }}</span>
                </div>
                <div class="flex flex-col">
                  <label class="text-xs text-gray-500">{{ t('profile.dateFrom') }}</label>
                  <input
                    v-model="pointsDateFrom"
                    type="date"
                    :disabled="pointsAllTime"
                    class="rounded border border-gray-300 px-2 py-1.5 text-sm disabled:opacity-50"
                  />
                </div>
                <div class="flex flex-col">
                  <label class="text-xs text-gray-500">{{ t('profile.dateTo') }}</label>
                  <input
                    v-model="pointsDateTo"
                    type="date"
                    :disabled="pointsAllTime"
                    class="rounded border border-gray-300 px-2 py-1.5 text-sm disabled:opacity-50"
                  />
                </div>
                <button
                  type="button"
                  class="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                  :disabled="loadingPointsTx"
                  @click="applyPointsFilters"
                >
                  {{ t('profile.applyFilter') }}
                </button>
              </div>
            </div>

            <div v-if="loadingPointsTx" class="py-8 text-center">
              <div class="inline-block h-6 w-6 animate-spin rounded-full border-b-2 border-blue-600"></div>
              <p class="mt-2 text-sm text-gray-500">{{ t('profile.loadingPointsLedger') }}</p>
            </div>

            <template v-else-if="pointTransactions.length > 0">
              <div
                ref="pointsScrollRoot"
                class="max-h-[min(65vh,600px)] overflow-y-auto overscroll-contain space-y-3 rounded-lg border border-gray-100 p-3 pr-2"
              >
                <div
                  v-for="tx in pointTransactions"
                  :key="tx.id"
                  class="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-amber-100 bg-amber-50/40 p-3"
                >
                  <div class="min-w-0 flex-1">
                    <div class="text-sm font-medium text-gray-900">{{ pointTxTitle(tx) }}</div>
                    <div class="mt-1 text-xs text-gray-600">
                      {{ formatDateTime(tx.created_at) }}
                      <span v-if="tx.order?.order_no" class="ml-2">{{ t('profile.pointTxOrderRef') }} {{ tx.order.order_no }}</span>
                    </div>
                    <p v-if="tx.note" class="mt-1 text-xs text-gray-500">{{ tx.note }}</p>
                  </div>
                  <div class="text-right tabular-nums">
                    <div
                      :class="tx.delta >= 0 ? 'text-green-700' : 'text-red-600'"
                      class="text-base font-semibold"
                    >
                      {{ tx.delta >= 0 ? '+' : '' }}{{ tx.delta }}
                    </div>
                    <div class="text-xs text-gray-500">{{ t('profile.pointTxBalanceAfter') }} {{ tx.balance_after }}</div>
                  </div>
                </div>
                <div ref="pointsLoadSentinel" class="h-1 w-full shrink-0" aria-hidden="true" />
                <div v-if="loadingMorePointsTx" class="flex justify-center py-3">
                  <div class="h-6 w-6 animate-spin rounded-full border-b-2 border-amber-600"></div>
                </div>
                <p v-else-if="!pointsHasMore && pointTransactions.length > 0" class="py-2 text-center text-xs text-gray-400">
                  {{ t('profile.noMoreItems') }}
                </p>
              </div>
            </template>

            <div v-else class="py-12 text-center">
              <p class="text-sm text-gray-500">{{ t('profile.noPointTransactions') }}</p>
            </div>
          </div>

          <div v-else-if="activeTab === 'coupons'">
            <!-- 领券中心 -->
            <div class="mb-8">
              <h3 class="text-lg font-medium text-gray-900 mb-3">{{ t('coupon.claimCenter') }}</h3>

              <div v-if="loadingAvailableCoupons" class="text-center py-8">
                <div class="inline-block animate-spin rounded-full h-6 w-6 border-b-2 border-blue-600"></div>
                <p class="mt-2 text-sm text-gray-500">{{ t('common.loading') }}</p>
              </div>

              <div v-else-if="availableCoupons.length > 0" class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div
                  v-for="tpl in availableCoupons"
                  :key="tpl.id"
                  class="flex rounded-lg border border-orange-200 bg-gradient-to-r from-orange-50 to-white overflow-hidden"
                >
                  <div class="flex w-24 shrink-0 flex-col items-center justify-center border-r border-dashed border-orange-200 bg-orange-500/10 px-2 py-3">
                    <span class="text-xl font-bold text-orange-600 tabular-nums">{{ t('product.currencyThbSymbol') }}{{ formatMoneyThb(tpl.amount) }}</span>
                    <span class="mt-1 text-xs text-orange-700 text-center">{{ couponMinSpendText(tpl) }}</span>
                  </div>
                  <div class="flex-1 min-w-0 p-3">
                    <div class="text-sm font-medium text-gray-900 truncate">{{ tpl.name }}</div>
                    <div class="mt-1 text-xs text-gray-500">{{ couponScopeText(tpl.scope) }}</div>
                    <div class="mt-1 text-xs text-gray-500">{{ t('coupon.validTo', { date: formatDate(tpl.valid_to) }) }}</div>
                    <div class="mt-1 text-xs text-gray-400">{{ couponRemainingText(tpl) }}</div>
                  </div>
                  <div class="flex items-center pr-3">
                    <button
                      type="button"
                      class="rounded-md px-3 py-1.5 text-sm font-medium text-white bg-orange-500 hover:bg-orange-600 disabled:cursor-not-allowed disabled:opacity-50"
                      :disabled="claimingCouponId === tpl.id"
                      @click="handleClaimCoupon(tpl)"
                    >
                      <span v-if="claimingCouponId === tpl.id">{{ t('coupon.claiming') }}</span>
                      <span v-else>{{ t('coupon.claim') }}</span>
                    </button>
                  </div>
                </div>
              </div>

              <div v-else class="py-8 text-center">
                <div class="mx-auto flex h-12 w-12 items-center justify-center text-3xl text-gray-400">🎟️</div>
                <p class="mt-2 text-sm text-gray-500">{{ t('coupon.noAvailable') }}</p>
              </div>
            </div>

            <!-- 我的券 -->
            <div>
              <h3 class="text-lg font-medium text-gray-900 mb-3">{{ t('coupon.myCoupons') }}</h3>
              <div class="flex space-x-2 mb-4">
                <button
                  v-for="s in ['unused', 'used', 'expired', 'void']"
                  :key="s"
                  type="button"
                  class="rounded-full px-3 py-1 text-sm border"
                  :class="couponStatusTab === s
                    ? 'border-blue-500 bg-blue-50 text-blue-600 font-medium'
                    : 'border-gray-300 text-gray-600 hover:border-gray-400'"
                  @click="couponStatusTab = s"
                >
                  {{ couponStatusLabel(s) }}
                </button>
              </div>

              <div v-if="loadingMyCoupons" class="text-center py-8">
                <div class="inline-block animate-spin rounded-full h-6 w-6 border-b-2 border-blue-600"></div>
                <p class="mt-2 text-sm text-gray-500">{{ t('common.loading') }}</p>
              </div>

              <div v-else-if="myCoupons.length > 0" class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div
                  v-for="c in myCoupons"
                  :key="c.id"
                  class="flex rounded-lg border overflow-hidden"
                  :class="c.status === 'unused'
                    ? 'border-orange-200 bg-gradient-to-r from-orange-50 to-white'
                    : 'border-gray-200 bg-gray-50 opacity-70'"
                >
                  <div
                    class="flex w-24 shrink-0 flex-col items-center justify-center border-r border-dashed px-2 py-3"
                    :class="c.status === 'unused' ? 'border-orange-200 bg-orange-500/10' : 'border-gray-200 bg-gray-100'"
                  >
                    <span
                      class="text-xl font-bold tabular-nums"
                      :class="c.status === 'unused' ? 'text-orange-600' : 'text-gray-500'"
                    >{{ t('product.currencyThbSymbol') }}{{ formatMoneyThb(c.amount) }}</span>
                    <span class="mt-1 text-xs text-center" :class="c.status === 'unused' ? 'text-orange-700' : 'text-gray-500'">
                      {{ couponMinSpendText(c) }}
                    </span>
                  </div>
                  <div class="flex-1 min-w-0 p-3">
                    <div class="flex items-center gap-2">
                      <span class="text-sm font-medium text-gray-900 truncate">{{ c.name }}</span>
                      <span
                        class="shrink-0 rounded px-1.5 py-0.5 text-xs"
                        :class="{
                          'bg-green-100 text-green-700': c.status === 'unused',
                          'bg-gray-200 text-gray-500': c.status === 'used',
                          'bg-gray-200 text-gray-400': c.status === 'expired',
                          'bg-red-100 text-red-600': c.status === 'void'
                        }"
                      >{{ couponStatusLabel(c.status) }}</span>
                    </div>
                    <div class="mt-1 text-xs text-gray-500">{{ couponScopeText(c.scope) }}</div>
                    <div class="mt-1 text-xs text-gray-500">{{ t('coupon.validTo', { date: formatDate(c.expire_at) }) }}</div>
                    <div v-if="c.status === 'used' && c.used_by_order_id" class="mt-1 text-xs text-gray-400">
                      {{ t('coupon.usedByOrder') }} #{{ c.used_by_order_id }}
                    </div>
                  </div>
                </div>
              </div>

              <div v-else class="py-12 text-center">
                <div class="mx-auto flex h-12 w-12 items-center justify-center text-3xl text-gray-400">🎟️</div>
                <p class="mt-2 text-sm text-gray-500">{{ t('coupon.noMine') }}</p>
              </div>
            </div>
          </div>

          <div v-else-if="activeTab === 'addresses'">
            <div class="flex justify-between items-center mb-4">
              <h3 class="text-lg font-medium text-gray-900">{{ t('profile.shippingAddresses') }}</h3>
              <button 
                @click="handleAddAddress"
                class="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700"
              >
                {{ t('address.add') }}
              </button>
            </div>

            <div v-if="loadingAddresses" class="text-center py-8">
              <div class="inline-block animate-spin rounded-full h-6 w-6 border-b-2 border-blue-600"></div>
              <p class="mt-2 text-sm text-gray-500">{{ t('profile.loadingAddresses') }}</p>
            </div>

            <div v-else-if="addresses.length > 0" class="space-y-4">
              <div 
                v-for="address in addresses" 
                :key="address.id"
                class="border rounded-lg p-4 hover:shadow-md transition-shadow"
                :class="{ 'border-blue-500 bg-blue-50': address.is_default }"
              >
                <div class="flex justify-between items-start">
                  <div class="flex-1">
                    <div class="flex items-center mb-2">
                      <h4 class="font-medium text-gray-900">{{ address.contact_name }}</h4>
                      <span class="ml-2 text-sm text-gray-600">
                        {{ formatPhoneDisplay(address.contact_phone, address.contact_country_code || '+66') }}
                      </span>
                      <span v-if="address.is_default" class="ml-2 px-2 py-1 text-xs bg-blue-100 text-blue-800 rounded">{{ t('profile.default') }}</span>
                    </div>
                    <p class="text-sm text-gray-700">
                      {{ formatAddress(address) }}
                    </p>
                                      <p class="text-xs text-gray-500 mt-1">
                    {{ address.address_type === 'home' ? t('order.addressHome') : (address.address_type === 'office' || address.address_type === 'company') ? t('order.addressCompany') : t('order.addressOther') }}
                  </p>
                  </div>
                  <div class="flex flex-col space-y-2 ml-4">
                    <button 
                      @click="editAddress(address)"
                      class="text-xs px-2 py-1 text-blue-600 border border-blue-300 rounded hover:bg-blue-50"
                    >
                      {{ t('common.edit') }}
                    </button>
                    <button 
                      v-if="!address.is_default"
                      @click="setDefaultAddress(address.id)"
                      class="text-xs px-2 py-1 text-green-600 border border-green-300 rounded hover:bg-green-50"
                    >
                      {{ t('profile.setDefault') }}
                    </button>
                    <button 
                      @click="deleteAddress(address.id)"
                      class="text-xs px-2 py-1 text-red-600 border border-red-300 rounded hover:bg-red-50"
                    >
                      {{ t('common.delete') }}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div v-else class="text-center py-12">
              <div class="mx-auto h-12 w-12 text-gray-400 flex items-center justify-center"><MapPinIcon class="h-12 w-12" /></div>
              <h3 class="mt-2 text-sm font-medium text-gray-900">{{ t('address.noAddresses') }}</h3>
              <p class="mt-1 text-sm text-gray-500">{{ t('profile.addAddressHint') }}</p>
              <div class="mt-6">
                <button 
                  @click="handleAddAddress"
                  class="inline-flex items-center px-4 py-2 border border-transparent shadow-sm text-sm font-medium rounded-md text-white bg-blue-600 hover:bg-blue-700"
                >
                  {{ t('address.add') }}
                </button>
              </div>
            </div>
          </div>

          <div v-else-if="activeTab === 'profile'" class="profile-settings-panel max-w-2xl">
            <h3 class="text-lg font-medium text-gray-900 mb-4">{{ t('user.profile') }}</h3>
            <form @submit.prevent="handleSaveProfile" class="space-y-4 max-w-lg">
              <div>
                <label class="block text-sm font-medium text-gray-700">{{ t('user.nickname') }}</label>
                <input 
                  v-model="profileForm.nickname" 
                  type="text" 
                  maxlength="50" 
                  class="mt-1 w-full border border-gray-300 rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent" 
                  :aria-invalid="!!profileErrors.nickname"
                  :aria-describedby="profileErrors.nickname ? 'profile-nickname-error' : undefined"
                  :placeholder="t('user.nicknamePlaceholder')" 
                />
                <p v-if="profileErrors.nickname" id="profile-nickname-error" role="alert" class="text-xs text-red-600 mt-1">{{ profileErrors.nickname }}</p>
              </div>
              <div>
                <label class="block text-sm font-medium text-gray-700">{{ t('user.email') }}（{{ t('common.optional') }}）</label>
                <input 
                  v-model="profileForm.email" 
                  type="email" 
                  class="mt-1 w-full border border-gray-300 rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent" 
                  :aria-invalid="!!profileErrors.email"
                  :aria-describedby="profileErrors.email ? 'profile-email-error' : undefined"
                  :placeholder="t('user.emailPlaceholder')" 
                />
                <p v-if="profileErrors.email" id="profile-email-error" role="alert" class="text-xs text-red-600 mt-1">{{ profileErrors.email }}</p>
              </div>
              <div class="pt-2 flex flex-col sm:flex-row gap-3 sm:items-center">
                <button
                  type="submit"
                  :disabled="profileSaving"
                  class="w-full sm:w-auto px-4 py-2.5 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50 text-base"
                >
                  {{ profileSaving ? t('profile.saving') : t('common.save') }}
                </button>
                <button
                  type="button"
                  class="w-full sm:w-auto px-4 py-2.5 border border-gray-300 rounded-md text-gray-800 hover:bg-gray-50 text-base font-medium"
                  @click="openPasswordModal"
                >
                  {{ t('profile.changePassword') }}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>

    <!-- 修改密码 -->
    <div
      v-if="showPasswordModal"
      :ref="passwordPanelRef"
      class="fixed inset-0 z-[60] flex flex-col justify-end sm:justify-center sm:items-center sm:p-4"
      aria-modal="true"
      role="dialog"
      aria-labelledby="profile-password-title"
      tabindex="-1"
    >
      <div class="fixed inset-0 bg-black/50 backdrop-blur-[1px]" @click.self="closePasswordModal" />
      <div
        class="relative z-10 w-full max-h-[min(92dvh,560px)] sm:max-h-[85vh] overflow-y-auto rounded-t-2xl sm:rounded-xl bg-white shadow-xl sm:w-full sm:max-w-md"
        :style="{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom, 0px))' }"
      >
        <div class="sticky top-0 z-[1] flex items-center justify-between border-b border-gray-100 bg-white px-4 py-3 sm:px-6 sm:rounded-t-xl">
          <h3 id="profile-password-title" class="text-lg font-semibold text-gray-900 pr-2">{{ t('profile.changePasswordTitle') }}</h3>
          <button
            type="button"
            class="shrink-0 rounded-full p-2 text-gray-500 hover:bg-gray-100"
            :aria-label="t('common.close')"
            @click="closePasswordModal"
          >
            ✕
          </button>
        </div>
        <form class="space-y-4 px-4 py-4 sm:px-6 sm:pb-5" @submit.prevent="submitPasswordChange">
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1">{{ t('profile.oldPassword') }}</label>
            <input
              v-model="passwordForm.old"
              type="password"
              autocomplete="current-password"
              class="block w-full text-base border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
              :aria-invalid="!!passwordErrors.old"
              :aria-describedby="passwordErrors.old ? 'profile-old-password-error' : undefined"
              :placeholder="t('profile.oldPassword')"
            >
            <p v-if="passwordErrors.old" id="profile-old-password-error" role="alert" class="text-xs text-red-600 mt-1">{{ passwordErrors.old }}</p>
          </div>
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1">{{ t('profile.newPassword') }}</label>
            <p class="text-xs text-gray-500 mb-2 leading-snug">{{ t('validation.passwordPolicyHint') }}</p>
            <input
              v-model="passwordForm.new"
              type="password"
              autocomplete="new-password"
              class="block w-full text-base border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
              :aria-invalid="!!passwordErrors.new"
              :aria-describedby="passwordErrors.new ? 'profile-new-password-error' : undefined"
              :placeholder="t('user.passwordPlaceholder')"
            >
            <p v-if="passwordErrors.new" id="profile-new-password-error" role="alert" class="text-xs text-red-600 mt-1">{{ passwordErrors.new }}</p>
          </div>
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1">{{ t('profile.confirmNewPassword') }}</label>
            <input
              v-model="passwordForm.confirm"
              type="password"
              autocomplete="new-password"
              class="block w-full text-base border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
              :aria-invalid="!!passwordErrors.confirm"
              :aria-describedby="passwordErrors.confirm ? 'profile-confirm-password-error' : undefined"
              :placeholder="t('validation.confirmPasswordRequired')"
            >
            <p v-if="passwordErrors.confirm" id="profile-confirm-password-error" role="alert" class="text-xs text-red-600 mt-1">{{ passwordErrors.confirm }}</p>
          </div>
          <div class="flex flex-col-reverse sm:flex-row sm:justify-end gap-3 pt-2">
            <button
              type="button"
              class="w-full sm:w-auto px-4 py-2.5 border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-50 text-base"
              @click="closePasswordModal"
            >
              {{ t('common.cancel') }}
            </button>
            <button
              type="submit"
              :disabled="passwordSubmitting"
              class="w-full sm:w-auto px-4 py-2.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 text-base font-medium"
            >
              {{ passwordSubmitting ? t('profile.changingPassword') : t('profile.confirmPasswordChange') }}
            </button>
          </div>
        </form>
      </div>
    </div>

    <div v-if="showAddressModal" class="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div class="fixed inset-0 bg-black bg-opacity-50" @click="closeAddressModal"></div>
      <div
        :ref="addressPanelRef"
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-address-title"
        tabindex="-1"
        class="bg-white p-6 rounded-lg shadow-xl z-10 w-full max-w-md max-h-[90vh] overflow-y-auto"
      >
        <h3 id="profile-address-title" class="text-lg font-medium mb-4">{{ editingAddress ? t('profile.editAddress') : t('address.add') }}</h3>
        
        <form @submit.prevent="saveAddress" class="space-y-4">
          <div>
            <label class="block text-sm font-medium text-gray-700">{{ t('order.contactName') }} *</label>
            <input
              v-model="addressForm.contact_name"
              type="text"
              required
              class="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-blue-500 focus:border-blue-500"
              :placeholder="t('order.contactNamePlaceholder')"
            />
          </div>

          <!-- 联系人手机号 -->
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1">{{ t('order.contactPhone') }} *</label>
            <div class="flex flex-col gap-2 sm:flex-row sm:items-stretch sm:gap-3">
              <div class="w-full shrink-0 sm:w-[7rem]">
                <CountrySelector
                  v-model="addressForm.contact_country_code"
                  :placeholder="t('common.selectCountry')"
                  @country-change="handleAddressCountryChange"
                />
              </div>
              <div class="min-w-0 flex-1 flex flex-col justify-start">
                <input
                  v-model="addressForm.contact_phone"
                  type="tel"
                  required
                  list="profile-address-phone-history"
                  autocomplete="tel-national"
                  class="block w-full h-10 px-3 border border-gray-300 rounded-md text-sm leading-5 text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  :placeholder="t('profile.addressPhoneComboPlaceholder')"
                />
                <datalist id="profile-address-phone-history">
                  <option
                    v-for="num in savedPhonesForCountry"
                    :key="num"
                    :value="num"
                  />
                </datalist>
              </div>
            </div>
          </div>

          <!-- 泰国三级联动地址选择器 -->
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-3">{{ t('order.addressRegion') }} *</label>
            <ThailandAddressSelector 
              v-model="addressRegion"
              @change="handleAddressRegionChange"
            />
          </div>


          <div>
            <label class="block text-sm font-medium text-gray-700">{{ t('order.detailAddress') }} *</label>
            <textarea
              v-model="addressForm.detail_address"
              required
              rows="3"
              class="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-blue-500 focus:border-blue-500"
              :placeholder="t('order.detailAddressPlaceholder')"
            ></textarea>
          </div>



          <div>
            <label class="block text-sm font-medium text-gray-700">{{ t('order.addressType') }}</label>
            <select
              v-model="addressForm.address_type"
              class="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-blue-500 focus:border-blue-500"
            >
              <option value="home">{{ t('order.addressHome') }}</option>
              <!-- 第 45 轮：规范值是 office（与模型注释/管理端一致）；company 为历史别名 -->
              <option value="office">{{ t('order.addressCompany') }}</option>
              <option value="other">{{ t('order.addressOther') }}</option>
            </select>
          </div>

          <div class="flex items-center">
            <!-- 第 74 轮：44px 热区只包住勾选框本身，文字不再切换勾选 -->
            <label class="inline-flex items-center justify-center h-11 w-11 cursor-pointer shrink-0">
              <input
                v-model="addressForm.is_default"
                type="checkbox"
                class="remember-me-checkbox h-5 w-5 text-blue-600 border-gray-300 rounded shrink-0"
                :aria-label="t('profile.setAsDefault')"
              />
            </label>
            <span class="ml-1 text-sm text-gray-700">{{ t('profile.setAsDefault') }}</span>
          </div>

          <!-- 按钮区 sticky（第 50 轮）：移动端这个弹窗比视口高（内容 ~980px，
               视口只有 ~730px），容器是 max-h-[90vh] overflow-y-auto →
               按钮在滚动区之外，用户填完表还得自己往下滚才看得见「添加」——
               而这是唯一的提交入口。改成 sticky 底栏：按钮永远贴在弹窗底部可见。
               （与同文件的「修改密码」弹窗一致 —— 它的标题就是 sticky 的。） -->
          <div
            class="sticky bottom-0 -mx-6 -mb-6 mt-4 flex justify-end space-x-3 border-t border-gray-100 bg-white px-6 py-3"
            style="padding-bottom: max(0.75rem, env(safe-area-inset-bottom, 0px))"
          >
            <button
              type="button"
              @click="closeAddressModal"
              :disabled="savingAddress"
              class="px-4 py-2 border border-gray-300 rounded-md text-gray-700 hover:bg-gray-50"
            >
              {{ t('common.cancel') }}
            </button>
            <button
              type="submit"
              :disabled="savingAddress"
              class="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50"
            >
              {{ savingAddress ? t('profile.saving') : (editingAddress ? t('profile.update') : t('profile.add')) }}
            </button>
          </div>
        </form>
      </div>
    </div>

    <!-- 在线支付订单待支付：再次扫码 -->
    <div v-if="onlinePayModalOpen" class="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div class="fixed inset-0 bg-black bg-opacity-50" @click="closeOnlinePayModal"></div>
      <div
        :ref="onlinePayPanelRef"
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-pay-title"
        tabindex="-1"
        class="bg-white p-6 rounded-lg shadow-xl z-10 w-full max-w-md"
      >
        <div class="text-center">
          <h3 id="profile-pay-title" class="text-lg font-medium mb-4">{{ t('payment.scanToPay') }}</h3>
          <div class="mb-4 p-4 bg-gray-50 rounded-lg">
            <div class="mb-3">
              <div class="text-sm text-gray-600">{{ t('order.amount') }}</div>
              <div class="text-2xl font-bold text-blue-600">{{ portalCurrency.formatThb(onlinePayThbFormatted) }}</div>
            </div>
            <div class="pt-3 border-t border-gray-200">
              <div class="text-sm text-gray-600">{{ t('payment.usdtAmount') }}</div>
              <div class="text-xl font-semibold text-green-600">{{ onlinePayUsdt }} USDT</div>
            </div>
          </div>
          <div class="mb-6 p-4 bg-gray-50 rounded-lg">
            <div class="w-48 h-48 mx-auto bg-white rounded-lg flex items-center justify-center border-2 border-dashed border-gray-300">
              <div v-if="onlinePayQr" class="w-full h-full flex items-center justify-center">
                <img
                  :src="config.buildStaticUrl(onlinePayQr)"
                  alt=""
                  class="max-w-full max-h-full object-contain rounded-lg"
                  @error="onlinePayQr = null"
                />
              </div>
              <div v-else class="text-center">
                <div class="text-6xl mb-2">📱</div>
                <div class="text-sm text-gray-500">{{ t('payment.scanToPay') }}</div>
              </div>
            </div>
          </div>
          <div class="mb-6 text-sm text-gray-600">
            <p>{{ t('payment.scanInstruction') }}</p>
            <p class="mt-1">{{ t('payment.confirmAfterPayment') }}</p>
          </div>
          <div class="flex space-x-3">
            <button
              type="button"
              :disabled="onlinePayConfirming"
              class="flex-1 px-4 py-2 border border-gray-300 rounded-md text-gray-700 hover:bg-gray-50 disabled:opacity-50"
              @click="closeOnlinePayModal"
            >
              {{ t('payment.cancel') }}
            </button>
            <button
              type="button"
              :disabled="onlinePayConfirming"
              class="flex-1 px-4 py-2 bg-green-600 text-white rounded-md hover:bg-green-700 disabled:opacity-50"
              @click="confirmOnlinePayInProfile"
            >
              {{ onlinePayConfirming ? t('common.submitting') : t('payment.complete') }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, watch, onUnmounted, nextTick } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { formatRecordedOrderAmount } from '../utils/orderBillingDisplay.js'
import { formatAmount } from '../../shared/money.js'
import { useUserStore } from '../stores/user.js'
import { usePortalCurrencyStore, loadPublicConfig } from '../stores/portalCurrency.js'
import { useCartStore } from '../stores/cart.js'
import { getAddresses, addAddress, updateAddress, deleteAddress as deleteAddressAPI, setDefaultAddress as setDefaultAddressAPI } from '../api/addresses.js'
import { getUserOrders, getOrderDetail, confirmOnlinePayment as confirmOnlinePaymentApi, getMyAfterSales } from '../api/orders.js'
import { getAvailableCoupons, claimCoupon, getMyCoupons } from '../api/coupons.js'
import { userAPI } from '../api/users.js'
import api from '../api/index.js'
import config from '../../config/index.js'
import CountrySelector from '../components/CountrySelector.vue'
import ThailandAddressSelector from '../components/ThailandAddressSelector.vue'
import { validatePhoneI18n, normalizePhoneInput, formatPhoneDisplay } from '../utils/phoneValidation.js'
import { useToast } from '../composables/useToast.js'
import { useModalDialog } from '../composables/useModalDialog.js'
import { describePasswordPolicyFailure } from '../utils/passwordPolicy.js'
import { extractListFromResponse } from '../utils/responseData.js'
import {
  CheckCircleIcon,
  MapPinIcon,
  CurrencyDollarIcon,
  StarIcon,
  ShoppingBagIcon,
  TicketIcon,
  UserIcon,
  ExclamationCircleIcon
} from '@heroicons/vue/24/outline'

const router = useRouter()
const route = useRoute()
const userStore = useUserStore()
const portalCurrency = usePortalCurrencyStore()
const { t } = useI18n()
const { success, error: showError, warning } = useToast()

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
      const postal = address.postal_code && address.postal_code.trim() ? ` ${address.postal_code.trim()}` : ''
      return `${regionPart} ${address.detail_address.trim()}${postal}`
    } else {
      return address.detail_address.trim()
    }
  }
  
  return regionPart || t('common.incompleteAddress')
}

// 页面状态
const activeTab = ref('orders')

// 与 URL ?tab= 同步（从结算页带 tab=orders 进入时可靠；同页仅改 query 时也会更新）
watch(
  () => route.query.tab,
  (tabParam) => {
    // 第 45 轮：新增「我的售后」页签（afterSales）
    if (tabParam && ['orders', 'afterSales', 'addresses', 'points', 'coupons', 'profile'].includes(String(tabParam))) {
      activeTab.value = String(tabParam)
    }
  },
  { immediate: true }
)

/**
 * ?force=password —— 强制打开改密弹窗。
 *
 * 用于「首次登录必须改密」的账号（游客自动注册 / 批量导入的客户）：
 * 用户的密码是系统随机生成的，自己根本不知道 —— 不强制改密，
 * 他会一直用着一个自己都不知道的密码（而且这个密码在数据库里是明文可读的哈希，
 * 拿到数据库就能登录）。
 */
watch(
  () => route.query.force,
  (forceParam) => {
    if (String(forceParam) === 'password') {
      // 只开弹窗，**不动 tab** —— tab 由 URL 的 ?tab= 决定
      // （游客下单完会带着 tab=orders 过来，强行切走会打断"看订单"）
      openPasswordModal()
    }
  },
  { immediate: true }
)

// 地址模态框状态
const showAddressModal = ref(false)
const editingAddress = ref(null)
// 每次打开弹窗都换新序号，使上一次保存的迟到响应失效
let addressModalSession = 0
let addressEditLookupSeq = 0

// 订单与时间筛选、滚动分页
const formatMoneyThb = (n) => {
  const x = Number(n)
  return Number.isFinite(x) ? x.toFixed(2) : '0.00'
}

const defaultThreeMonthRange = () => {
  const end = new Date()
  const start = new Date()
  start.setMonth(start.getMonth() - 3)
  const fmt = (d) => {
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, '0')
    const da = String(d.getDate()).padStart(2, '0')
    return `${y}-${m}-${da}`
  }
  return { start: fmt(start), end: fmt(end) }
}

const range0 = defaultThreeMonthRange()

const profileMetrics = ref({
  order_count: 0,
  spent_thb: 0,
  points_balance: 0
})

const loadingProfileMetrics = ref(false)

const orders = ref([])
const loadingOrders = ref(false)
const ordersDateFrom = ref(range0.start)
const ordersDateTo = ref(range0.end)
/** 订单状态筛选（第 46 轮）：空数组 = 全部 */
const ordersStatusFilter = ref([])
/** 「全部时间」开关（第 46 轮）：勾上后不传日期 = 不按时间过滤 */
const ordersAllTime = ref(false)
const pointsAllTime = ref(false)
/** 可选状态（文案复用 order.status.*，与列表里的状态标签同一套） */
const ORDER_STATUS_VALUES = ['pending', 'paid', 'shipping', 'shipped', 'delivered', 'completed', 'cancelled']
const ORDER_STATUS_FILTERS = computed(() =>
  ORDER_STATUS_VALUES.map(value => ({ value, label: t(`order.status.${value}`) })))

/** 点一下切换某个状态的选中（空 = 全部） */
function toggleOrderStatus (value) {
  const list = ordersStatusFilter.value
  const idx = list.indexOf(value)
  if (idx >= 0) list.splice(idx, 1)
  else list.push(value)
  applyOrderFilters()
}
const ordersPage = ref(1)
const ordersPageSize = 15
const ordersTotal = ref(0)
const ordersSpentSum = ref(0)
const loadingMoreOrders = ref(false)
const ordersScrollRoot = ref(null)
const ordersLoadSentinel = ref(null)
const ordersHasMore = computed(() => orders.value.length < ordersTotal.value)

const onlinePayModalOpen = ref(false)
const onlinePayOrderId = ref(null)
const onlinePayThb = ref(null)
const onlinePayQr = ref(null)
const onlinePayExchangeRate = ref(0)
const onlinePayConfirming = ref(false)

const onlinePayThbFormatted = computed(() => {
  const x = parseFloat(String(onlinePayThb.value))
  return Number.isFinite(x) ? x.toFixed(2) : '0.00'
})

const onlinePayUsdt = computed(() => {
  const thb = parseFloat(onlinePayThbFormatted.value)
  const t = Number.isFinite(thb) ? thb : 0
  return formatAmount(t * onlinePayExchangeRate.value)
})

const pointTransactions = ref([])
const pointsDateFrom = ref(range0.start)
const pointsDateTo = ref(range0.end)
const pointsTxPage = ref(1)
const pointsTxPageSize = 20
const pointsTxTotal = ref(0)
const loadingPointsTx = ref(false)
const loadingMorePointsTx = ref(false)
const pointsScrollRoot = ref(null)
const pointsLoadSentinel = ref(null)
const pointsHasMore = computed(() => pointTransactions.value.length < pointsTxTotal.value)

let ordersIo = null
let pointsIo = null

// 优惠券：领券中心 + 我的券
const availableCoupons = ref([])
const loadingAvailableCoupons = ref(false)
const claimingCouponId = ref(null)
const myCoupons = ref([])
const loadingMyCoupons = ref(false)
const couponStatusTab = ref('unused')
const couponsLoaded = ref(false)

// 地址数据
const addresses = ref([])

// 地址表单数据
const addressForm = ref({
  contact_name: '',
  contact_country_code: '+66',
  contact_phone: '',
  province: '',
  city: '',
  district: '',
  postal_code: '',
  detail_address: '',
  address_type: 'home',
  is_default: false
})

const normalizeAddressCountryCode = (code) => {
  if (code == null || String(code).trim() === '') return '+66'
  const s = String(code).trim()
  return s.startsWith('+') ? s : `+${s.replace(/^\+/, '')}`
}

/** 当前区号下已保存的本地手机号（历史地址 + 账号绑定），供 datalist 选择，仍走 validatePhoneI18n */
const savedPhonesForCountry = computed(() => {
  const target = normalizeAddressCountryCode(addressForm.value.contact_country_code)
  const seen = new Set()
  const out = []
  const push = (p) => {
    const v = String(p ?? '').trim()
    if (!v || seen.has(v)) return
    seen.add(v)
    out.push(v)
  }
  for (const a of addresses.value) {
    if (normalizeAddressCountryCode(a.contact_country_code) !== target) continue
    push(a.contact_phone)
  }
  const u = userStore.user
  if (u?.phone && normalizeAddressCountryCode(u.country_code) === target) {
    push(u.phone)
  }
  return out
})

// 三级联动地址选择器数据
const addressRegion = ref({
  province: null,
  district: null,
  subDistrict: null,
  postalCode: ''
})

// 加载状态
const loadingAddresses = ref(false)
const savingAddress = ref(false)

// 个人资料编辑
const profileForm = ref({
  nickname: userStore.user?.nickname || '',
  email: userStore.user?.email || ''
})
const profileErrors = ref({
  nickname: '',
  email: ''
})
const profileSaving = ref(false)
const avatarFileInput = ref(null)
const avatarUploading = ref(false)

const showPasswordModal = ref(false)
const passwordSubmitting = ref(false)
const passwordForm = ref({
  old: '',
  new: '',
  confirm: ''
})
const passwordErrors = ref({
  old: '',
  new: '',
  confirm: ''
})

const openPasswordModal = () => {
  passwordForm.value = { old: '', new: '', confirm: '' }
  passwordErrors.value = { old: '', new: '', confirm: '' }
  showPasswordModal.value = true
}

const closePasswordModal = () => {
  showPasswordModal.value = false
  passwordSubmitting.value = false
}

const validatePasswordForm = () => {
  passwordErrors.value = { old: '', new: '', confirm: '' }
  let ok = true
  if (!passwordForm.value.old) {
    passwordErrors.value.old = t('profile.passwordOldRequired')
    ok = false
  }
  const next = passwordForm.value.new
  if (!next) {
    passwordErrors.value.new = t('validation.passwordRequired')
    ok = false
  } else {
    const fail = describePasswordPolicyFailure(next)
    if (fail === 'short') {
      passwordErrors.value.new = t('validation.passwordMinLength')
      ok = false
    } else if (fail === 'digit') {
      passwordErrors.value.new = t('validation.passwordNeedsDigit')
      ok = false
    } else if (fail === 'letter') {
      passwordErrors.value.new = t('validation.passwordNeedsLetter')
      ok = false
    }
  }
  if (passwordForm.value.confirm !== passwordForm.value.new) {
    passwordErrors.value.confirm = t('profile.passwordMismatch')
    ok = false
  }
  return ok
}

const submitPasswordChange = async () => {
  if (!validatePasswordForm()) return
  passwordSubmitting.value = true
  try {
    const res = await userAPI.changePassword({
      old_password: String(passwordForm.value.old),
      new_password: String(passwordForm.value.new)
    })
    if (res.data?.success) {
      /**
       * 第 48 轮：改密后**明确告诉用户"要重新登录"**并主动登出。
       *
       * 之前：服务端自增了 token_version（当前 token 立刻失效），
       * 但前端只弹一句"密码已更新"就继续留在页面上 →
       * 用户下一次随便点个什么 → 401 → 被**静默**踢回登录页，
       * 不知道发生了什么，还可能以为密码没改成功。
       *
       * 现在：提示 + 立刻登出并回登录页（带上说明），
       * 行为与后台一致（后台的文案就是"密码修改成功，请重新登录"）。
       */
      success(t('profile.passwordChangedRelogin'))
      closePasswordModal()
      userStore.clearAuth()
      await nextTick()
      router.push({ path: '/login', query: { notice: 'password-changed' } })
    } else {
      showError(res.data?.message || t('profile.passwordChangeFailed'))
    }
  } catch (err) {
    const msg =
      err.response?.data?.message ||
      err.message ||
      t('profile.passwordChangeFailed')
    showError(msg)
  } finally {
    passwordSubmitting.value = false
  }
}

const avatarDisplayUrl = computed(() => {
  const u = userStore.user?.avatar_url
  if (!u) return null
  return config.buildStaticUrl(u)
})

/**
 * 监听用户数据变化，更新表单。
 *
 * 不用 deep 监听：userStore.user 是整体替换的，deep 会让任意一次 store 更新
 * （updateProfile 的合并、checkAuth 回写、登录后购物车合并等）都强制回填昵称/邮箱，
 * 用户正在编辑但未保存的内容会被静默清空。
 * 改为只在「用户 id 变化」时回填（即切换账号），其余由 refreshUserInfo 显式回填。
 */
watch(() => userStore.user?.id, () => {
  const newUser = userStore.user
  if (newUser) {
    profileForm.value.nickname = newUser.nickname || ''
    profileForm.value.email = newUser.email || ''
  }
}, { immediate: true })

// 从数据库获取最新用户信息
let refreshUserSeq = 0

const refreshUserInfo = async () => {
  const seq = ++refreshUserSeq
  const userIdAtStart = userStore.user?.id
  const formSnapshot = {
    nickname: profileForm.value.nickname,
    email: profileForm.value.email
  }
  try {
    const response = await userAPI.getCurrentUser()
    // 已有更新的刷新请求，或请求期间账号已切换 → 丢弃旧响应
    if (seq !== refreshUserSeq) return
    const currentUserId = userStore.user?.id
    if (userIdAtStart && currentUserId && currentUserId !== userIdAtStart) return
    if (response.data.success && response.data.data) {
      // 再次确认接口返回的确实是发起时的同一个账号
      const payloadUserId = response.data.data.id
      if (userIdAtStart && payloadUserId && Number(payloadUserId) !== Number(userIdAtStart)) return
      userStore.user = response.data.data
      localStorage.setItem('user', JSON.stringify(response.data.data))

      // 用户在请求期间已经改过昵称/邮箱（表单 dirty）时不覆盖其输入，只更新 store
      const formUntouched =
        profileForm.value.nickname === formSnapshot.nickname &&
        profileForm.value.email === formSnapshot.email
      if (formUntouched) {
        profileForm.value.nickname = response.data.data.nickname || ''
        profileForm.value.email = response.data.data.email || ''
      }
    }
  } catch (error) {
    console.error('获取用户信息失败:', error)
  }
}

// 计算显示昵称
const displayNickname = computed(() => {
  // 优先使用用户数据中的昵称，如果没有则使用默认昵称
  return userStore.user?.nickname || t('profile.defaultNickname')
})

const orderAmountMain = (order) => {
  if (order.payment_method === 'points' && order.points_redeemed != null) {
    return { mainLabel: t('payment.pointsRedeemedShort', { points: order.points_redeemed }) }
  }
  return formatRecordedOrderAmount(order)
}

const usdtHint = (order) => {
  const thb = parseFloat(order.total_amount_thb)
  const r = parseFloat(order.exchange_rate)
  if (!(Number.isFinite(thb) && Number.isFinite(r))) return '0.00'
  return formatAmount(thb * r)
}

// 工具方法
const formatDate = (dateString) => {
  if (!dateString) return t('profile.unknown')
  const date = new Date(dateString)
  return date.toLocaleDateString()
}

// 格式化日期时间（包含时分秒）
const formatDateTime = (dateString) => {
  if (!dateString) return t('profile.unknown')
  const date = new Date(dateString)
  return date.toLocaleDateString() + ' ' + date.toLocaleTimeString()
}

// 获取订单状态样式
const getStatusStyle = (status) => {
  const styles = {
    pending: 'text-yellow-600',
    paid: 'text-blue-600',
    shipped: 'text-purple-600',
    shipping: 'text-blue-600',
    delivered: 'text-green-600',
    completed: 'text-green-600',
    cancelled: 'text-red-600'
  }
  return styles[status] || 'text-gray-600'
}

// 获取订单状态文本
const getStatusText = (status) => {
  const statusMap = {
    pending: t('order.status.pending'),
    paid: t('order.status.paid'),
    shipping: t('order.status.shipping'),
    shipped: t('order.status.shipped'),
    delivered: t('order.status.delivered'),
    completed: t('order.status.completed'),
    cancelled: t('order.status.cancelled')
  }
  if (status != null && status in statusMap) {
    return statusMap[status]
  }
  return status != null && status !== '' ? String(status) : '—'
}

async function loadOnlinePayConfig () {
  // 共享缓存：30s 内重复打开支付弹窗不再请求
  const data = await loadPublicConfig()
  if (data) {
    onlinePayQr.value = data.payment_qrcode
    onlinePayExchangeRate.value = parseFloat(data.exchange_rate || '0.00')
  }
}

function openOnlinePayForOrder (order) {
  if (order.payment_method !== 'online' || order.status !== 'pending') return
  onlinePayOrderId.value = order.id
  onlinePayThb.value = order.total_amount_thb
  loadOnlinePayConfig()
  onlinePayModalOpen.value = true
}

/**
 * 两个自定义弹窗的无障碍行为（第 8 轮）
 *
 * 打开时聚焦第一个可聚焦元素、Esc 关闭、关闭后归还焦点。
 */
const { panelRef: addressPanelRef } = useModalDialog(showAddressModal, () => {
  closeAddressModal()
})
/**
 * 改密弹窗（第 86 轮 · M4）：以前**没接** useModalDialog →
 * Esc 关不掉、焦点不管理、背景仍可 Tab 进去。
 */
const { panelRef: passwordPanelRef } = useModalDialog(showPasswordModal, () => {
  closePasswordModal()
})
const { panelRef: onlinePayPanelRef } = useModalDialog(onlinePayModalOpen, () => {
  onlinePayModalOpen.value = false
})

function closeOnlinePayModal () {
  if (onlinePayConfirming.value) return
  onlinePayModalOpen.value = false
}

async function confirmOnlinePayInProfile () {
  const id = onlinePayOrderId.value
  if (!id) return
  onlinePayConfirming.value = true
  try {
    const response = await confirmOnlinePaymentApi(id)
    if (!response.data?.success) {
      showError(response.data?.message || t('order.submitFailed'))
      return
    }
    onlinePayModalOpen.value = false
    onlinePayOrderId.value = null
    success(t('order.payConfirmOk'))
    await loadOrders({ reset: true })
    await loadProfileMetrics()
  } catch (error) {
    showError(error.response?.data?.message || t('order.submitFailedRetry'))
  } finally {
    onlinePayConfirming.value = false
  }
}

// 订单操作方法
const viewOrderDetail = (orderId) => {
  router.push(`/orders/${orderId}`)
}

/**
 * 再来一单：把历史订单里的商品按原数量加回购物车。
 *
 * 复购型商品（这里的主力是电子烟/批发 partner）的用户反复买同几样，
 * 每次重新挑一遍既费时间又容易漏 —— 这是刚需功能，不是锦上添花。
 *
 * 列表接口不返回明细（保持轻），点的时候再按需拉订单详情。
 */
const reorderingId = ref(null)
const cartStore = useCartStore()

const reorder = async (order) => {
  if (reorderingId.value !== null) return
  reorderingId.value = order.id
  try {
    const res = await getOrderDetail(order.id)
    const items = res?.data?.data?.items || []
    if (!items.length) {
      showError(t('order.reorderNoItems'))
      return
    }
    let added = 0
    let skipped = 0
    for (const item of items) {
      // 赠品是订单的附加行，不是正价购买记录；复购时不得再次加购
      if (item.is_gift) { skipped++; continue }
      const product = item.product
      if (!product || product.status !== 'active') { skipped++; continue }
      const qty = Math.max(1, Number(item.quantity) || 1)
      const stock = Number(product.stock)
      if (Number.isFinite(stock) && qty > stock) { skipped++; continue }
      const r = await cartStore.addToCart(product, qty)
      if (r?.success) added++
      else skipped++
    }
    if (added > 0) {
      const msg = skipped > 0
        ? t('order.reorderDonePartial', { added, skipped })
        : t('order.reorderDone', { added })
      if (skipped > 0) warning(msg)
      else success(msg)
    } else {
      showError(t('order.reorderFailed'))
    }
  } catch (e) {
    console.error('再来一单失败', e)
    showError(t('order.reorderFailed'))
  } finally {
    reorderingId.value = null
  }
}


const loadProfileMetrics = async () => {
  loadingProfileMetrics.value = true
  try {
    const res = await userAPI.getProfileMetrics()
    if (res.data?.success && res.data.data) {
      profileMetrics.value = {
        order_count: Number(res.data.data.order_count) || 0,
        spent_thb: Number(res.data.data.spent_thb) || 0,
        points_balance: Number(res.data.data.points_balance) || 0
      }
    }
  } catch (e) {
    console.error(e)
  } finally {
    loadingProfileMetrics.value = false
  }
}

/**
 * 请求序号守卫 + 筛选快照校验。
 *
 * 之前 busy 标志是**分模式**的（加载更多用 loadingMoreOrders、重新加载用 loadingOrders），
 * 两者互不排斥 → 「加载更多」（第 2 页，旧筛选）在途时改日期筛选并查询（第 1 页，新筛选），
 * 两个请求并发；旧的第 2 页后到 → concat 到新筛选的第 1 页后面
 * → 列表里出现**不属于当前筛选条件**的订单（用户会以为筛选没生效）。
 */
let ordersLoadSeq = 0

/**
 * @returns {Promise<boolean>} 本页是否成功取回（调用方据此回滚页码）
 */
const loadOrders = async ({ reset = false, append = false } = {}) => {
  // 只有「加载更多」拒绝并发重入；新的筛选/重置请求（非 append）绝不被 busy 丢弃，
  // 而是立即发起并通过 ordersLoadSeq 作废旧请求。
  if (append && (loadingOrders.value || loadingMoreOrders.value)) return false
  if (reset || !append) {
    ordersPage.value = 1
    if (!append) orders.value = []
  }
  const seq = ++ordersLoadSeq
  const reqPage = ordersPage.value
  const reqFrom = ordersAllTime.value ? '' : ordersDateFrom.value
  const reqTo = ordersAllTime.value ? '' : ordersDateTo.value
  const reqStatus = ordersStatusFilter.value.join(',')
  loadingOrders.value = !append
  if (append) loadingMoreOrders.value = true
  try {
    const response = await getUserOrders({
      page: reqPage,
      limit: ordersPageSize,
      created_from: reqFrom,
      created_to: reqTo,
      // 空 = 不传（后端不过滤）；多状态用逗号分隔（后端已支持）
      ...(reqStatus ? { status: reqStatus } : {})
    })
    // 过期响应直接丢弃：既防止旧结果覆盖新筛选，也防止旧页被追加到新列表
    if (seq !== ordersLoadSeq) return false
    if ((ordersAllTime.value ? '' : ordersDateFrom.value) !== reqFrom ||
        (ordersAllTime.value ? '' : ordersDateTo.value) !== reqTo) return false
    if (ordersStatusFilter.value.join(',') !== reqStatus) return false
    if (!response.data?.success) {
      if (!append) orders.value = []
      showError(response.data?.message || t('profile.loadOrdersFailed'))
      return false
    }
    const d = response.data.data
    const list = d.orders || []
    ordersTotal.value = d.total ?? 0
    ordersSpentSum.value = d.spent_thb_sum ?? 0
    if (append) {
      orders.value = orders.value.concat(list)
    } else {
      orders.value = list
    }
    await nextTick()
    if (seq !== ordersLoadSeq) return false
    setupOrdersIntersection()
    return true
  } catch (error) {
    console.error('加载订单失败:', error)
    if (seq !== ordersLoadSeq) return false
    if (!append) orders.value = []
    showError(t('profile.loadOrdersFailed'))
    return false
  } finally {
    if (seq === ordersLoadSeq) {
      loadingOrders.value = false
      loadingMoreOrders.value = false
    }
  }
}

const loadMoreOrders = async () => {
  if (loadingOrders.value || loadingMoreOrders.value) return
  if (!ordersHasMore.value) return
  const prevPage = ordersPage.value
  ordersPage.value += 1
  const p = loadOrders({ append: true })
  const seqThisLoad = ordersLoadSeq
  const ok = await p
  // 失败回滚页码 —— 但前提是本次 append 没有被新筛选/重置请求顶替（否则页码已被重置为 1）
  if (!ok && seqThisLoad === ordersLoadSeq) ordersPage.value = prevPage
}

const applyOrderFilters = () => {
  loadOrders({ reset: true })
}

const teardownOrdersIo = () => {
  if (ordersIo) {
    ordersIo.disconnect()
    ordersIo = null
  }
}

const setupOrdersIntersection = () => {
  teardownOrdersIo()
  const root = ordersScrollRoot.value
  const target = ordersLoadSentinel.value
  if (!root || !target || activeTab.value !== 'orders') return
  if (!ordersHasMore.value) return
  ordersIo = new IntersectionObserver(
    (entries) => {
      const hit = entries.some((e) => e.isIntersecting)
      if (!hit) return
      loadMoreOrders()
    },
    { root, rootMargin: '120px', threshold: 0 }
  )
  ordersIo.observe(target)
}

let pointsLoadSeq = 0

const loadPointTransactions = async ({ reset = false, append = false } = {}) => {
  if (append && (loadingPointsTx.value || loadingMorePointsTx.value)) return false
  if (reset || !append) {
    pointsTxPage.value = 1
    if (!append) pointTransactions.value = []
  }
  const seq = ++pointsLoadSeq
  const reqPage = pointsTxPage.value
  const reqFrom = pointsAllTime.value ? '' : pointsDateFrom.value
  const reqTo = pointsAllTime.value ? '' : pointsDateTo.value
  loadingPointsTx.value = !append
  if (append) loadingMorePointsTx.value = true
  try {
    const res = await userAPI.getPointTransactions({
      page: reqPage,
      limit: pointsTxPageSize,
      // 「全部时间」时不传日期（后端空日期 = 不过滤）
      created_from: reqFrom,
      created_to: reqTo
    })
    if (seq !== pointsLoadSeq) return false
    if ((pointsAllTime.value ? '' : pointsDateFrom.value) !== reqFrom ||
        (pointsAllTime.value ? '' : pointsDateTo.value) !== reqTo) return false
    if (!res.data?.success) {
      if (!append) pointTransactions.value = []
      return false
    }
    const d = res.data.data
    const items = d.items || []
    pointsTxTotal.value = d.total ?? 0
    if (append) {
      pointTransactions.value = pointTransactions.value.concat(items)
    } else {
      pointTransactions.value = items
    }
    await nextTick()
    if (seq !== pointsLoadSeq) return false
    setupPointsIntersection()
    return true
  } catch (e) {
    console.error(e)
    if (seq !== pointsLoadSeq) return false
    if (!append) pointTransactions.value = []
    showError(t('profile.loadPointsLedgerFailed'))
    return false
  } finally {
    if (seq === pointsLoadSeq) {
      loadingPointsTx.value = false
      loadingMorePointsTx.value = false
    }
  }
}

const loadMorePointsTx = async () => {
  if (loadingPointsTx.value || loadingMorePointsTx.value) return
  if (!pointsHasMore.value) return
  const prevPage = pointsTxPage.value
  pointsTxPage.value += 1
  const p = loadPointTransactions({ append: true })
  const seqThisLoad = pointsLoadSeq
  const ok = await p
  // 失败回滚页码（仅当本次 append 仍是最新请求，未被更新的筛选/重置请求顶替）
  if (!ok && seqThisLoad === pointsLoadSeq) pointsTxPage.value = prevPage
}

const applyPointsFilters = () => {
  loadPointTransactions({ reset: true })
}

const teardownPointsIo = () => {
  if (pointsIo) {
    pointsIo.disconnect()
    pointsIo = null
  }
}

const setupPointsIntersection = () => {
  teardownPointsIo()
  const root = pointsScrollRoot.value
  const target = pointsLoadSentinel.value
  if (!root || !target || activeTab.value !== 'points') return
  if (!pointsHasMore.value) return
  pointsIo = new IntersectionObserver(
    (entries) => {
      const hit = entries.some((e) => e.isIntersecting)
      if (!hit) return
      loadMorePointsTx()
    },
    { root, rootMargin: '120px', threshold: 0 }
  )
  pointsIo.observe(target)
}

const pointTxTitle = (tx) => {
  if (tx.type === 'earn_purchase') return t('profile.pointTypeEarn')
  if (tx.type === 'redeem_order') return t('profile.pointTypeRedeem')
  if (tx.type === 'refund_cancel') return t('profile.pointTypeRefund')
  if (tx.type === 'revoke_cancel') return t('profile.pointTypeRevoke')
  return tx.type || '—'
}

// scope 在服务端可能是对象或 JSON 字符串，统一归一后取文案
const parseCouponScope = (scope) => {
  if (scope == null) return { type: 'all', ids: [] }
  if (typeof scope === 'object') return scope
  try {
    return JSON.parse(scope)
  } catch (_) {
    return { type: 'all', ids: [] }
  }
}

const couponScopeText = (scope) => {
  const s = parseCouponScope(scope)
  if (s.type === 'category') return t('coupon.scopeCategory')
  if (s.type === 'product') return t('coupon.scopeProduct')
  return t('coupon.scopeAll')
}

const couponMinSpendText = (coupon) => {
  const min = Number(coupon?.min_spend)
  if (Number.isFinite(min) && min > 0) {
    return t('coupon.minSpend', { amount: `${t('product.currencyThbSymbol')}${formatMoneyThb(min)}` })
  }
  return t('coupon.noMinSpend')
}

const couponRemainingText = (tpl) => {
  if (tpl?.remaining == null) return t('coupon.unlimited')
  return t('coupon.remaining', { n: Number(tpl.remaining) || 0 })
}

const couponStatusLabel = (status) => {
  if (status === 'used') return t('coupon.statusUsed')
  if (status === 'expired') return t('coupon.statusExpired')
  // 已作废（管理端把误发的券作废）：用户必须能看到自己的券被作废了
  if (status === 'void') return t('coupon.statusVoid')
  return t('coupon.statusUnused')
}

// 领取按钮态：已领（达到每人限领）> 已领完 > 可领取
/**
 * 领券按钮（第 46 轮简化）。
 *
 * 原来这里有三个态：claim / claimed（我已领过）/ soldOut（已领完），
 * 但服务端 `/api/coupons/available` 的语义是"**此刻能领的**券" ——
 * 已领完的和我已领过的**根本不会出现在这个列表里**（既有契约，
 * 见 tests/api/couponContract.test.js CC-4 与 tests/integration/coupon.test.js CP-2），
 * 所以后两种态**永远不可达** → 是死代码。
 *
 * 现在列表里的券**都能领** → 按钮只需要"领取中禁用"这一个状态。
 * 用户想看自己领过哪些券，去「我的券」里看（那里本来就是准的）。
 */

const loadAvailableCoupons = async () => {
  loadingAvailableCoupons.value = true
  try {
    const res = await getAvailableCoupons()
    if (res.data?.success) {
      availableCoupons.value = extractListFromResponse(res)
    } else {
      availableCoupons.value = []
      showError(res.data?.message || t('coupon.loadFailed'))
    }
  } catch (e) {
    console.error('加载可领取优惠券失败:', e)
    availableCoupons.value = []
    showError(t('coupon.loadFailed'))
  } finally {
    loadingAvailableCoupons.value = false
  }
}

const loadMyCoupons = async () => {
  loadingMyCoupons.value = true
  try {
    const res = await getMyCoupons({ status: couponStatusTab.value })
    if (res.data?.success) {
      myCoupons.value = extractListFromResponse(res)
    } else {
      myCoupons.value = []
      showError(res.data?.message || t('coupon.loadFailed'))
    }
  } catch (e) {
    console.error('加载我的优惠券失败:', e)
    myCoupons.value = []
    showError(t('coupon.loadFailed'))
  } finally {
    loadingMyCoupons.value = false
  }
}

const loadCouponsTab = async () => {
  await Promise.all([loadAvailableCoupons(), loadMyCoupons()])
  couponsLoaded.value = true
}

const handleClaimCoupon = async (tpl) => {
  if (!tpl?.id || claimingCouponId.value === tpl.id) return
  claimingCouponId.value = tpl.id
  try {
    const res = await claimCoupon(tpl.id)
    if (res.data?.success) {
      success(res.data.message || t('coupon.claimSuccess'))
      // 同步本地计数，无需整表刷新即可反映「已领/剩余」变化
      tpl.claimed_by_me = (Number(tpl.claimed_by_me) || 0) + 1
      if (tpl.remaining != null) tpl.remaining = Math.max(0, Number(tpl.remaining) - 1)
      if (couponStatusTab.value === 'unused') await loadMyCoupons()
    } else {
      showError(res.data?.message || t('coupon.claimFailed'))
    }
  } catch (e) {
    showError(e.response?.data?.message || t('coupon.claimFailed'))
  } finally {
    claimingCouponId.value = null
  }
}

/**
 * 我的售后（第 45 轮）
 *
 * 售后的后端接口一直都在，但客户端**从没调用过**：
 * 客户没法发起售后，也看不到自己提交的售后被处理成什么状态。
 */
const myAfterSales = ref([])
const loadingAfterSales = ref(false)

const AFTER_SALE_STATUS_MAP = {
  pending: 'afterSale.statusPending',
  approved: 'afterSale.statusApproved',
  rejected: 'afterSale.statusRejected',
  received: 'afterSale.statusReceived'
}

const afterSaleStatusText = (status) => t(AFTER_SALE_STATUS_MAP[status] || 'afterSale.statusPending')

const afterSaleStatusClass = (status) => ({
  pending: 'bg-amber-100 text-amber-700',
  approved: 'bg-blue-100 text-blue-700',
  rejected: 'bg-red-100 text-red-700',
  received: 'bg-green-100 text-green-700'
}[status] || 'bg-gray-100 text-gray-700')

const loadMyAfterSales = async () => {
  try {
    loadingAfterSales.value = true
    const response = await getMyAfterSales()
    if (response.data?.success) {
      myAfterSales.value = Array.isArray(response.data.data) ? response.data.data : []
    } else {
      myAfterSales.value = []
    }
  } catch (e) {
    myAfterSales.value = []
    console.error('加载售后列表失败:', e?.response?.data?.message || e?.message)
  } finally {
    loadingAfterSales.value = false
  }
}

watch(couponStatusTab, () => {
  if (activeTab.value === 'coupons') loadMyCoupons()
})

// 加载地址列表
const loadAddresses = async () => {
  try {
    loadingAddresses.value = true
    const response = await getAddresses()
    if (response.data.success) {
      addresses.value = response.data.data || []
    } else {
      addresses.value = []
      console.error('加载地址失败:', response.data.message)
    }
  } catch (error) {
    console.error('加载地址失败:', error)
    addresses.value = []
    showError(t('profile.loadAddressesFailed'))
  } finally {
    loadingAddresses.value = false
  }
}

// 地址管理方法
const openAddressModal = () => {
  addressModalSession += 1
  // 新会话接管弹窗后，旧保存的 finally 不得再操作这个标志
  savingAddress.value = false
  showAddressModal.value = true
}

const closeAddressModal = () => {
  if (savingAddress.value) return
  showAddressModal.value = false
}

const handleAddAddress = () => {
  addressEditLookupSeq += 1
  editingAddress.value = null
  resetAddressForm()
  openAddressModal()
}

// 处理地址国家变更
const handleAddressCountryChange = () => {
  // 当国家变更时，清空手机号以避免格式错误
  addressForm.value.contact_phone = ''
}

const editAddress = async (address) => {
  if (!address) return
  const lookupSeq = ++addressEditLookupSeq
  editingAddress.value = { ...address }
  // 填充表单数据：布尔值 false 不能用 `|| ''`（会把 is_default 变成空串导致 BOOLEAN 报错）
  Object.keys(addressForm.value).forEach(key => {
    addressForm.value[key] = key === 'is_default' ? Boolean(address[key]) : (address[key] ?? '')
  })
  
  // 根据省市区名称查找对应的ID
  try {
    let provinceId = null
    let districtId = null
    let subDistrictId = null
    
    // 如果有省份名称，查找省份ID
    if (address.province) {
      const provincesResponse = await api.get('/administrative-regions/provinces', {
        params: { locale: 'zh-CN' }
      })
      if (provincesResponse.data.success) {
        const province = provincesResponse.data.data.find(p => p.name === address.province || p.name_alias === address.province)
        if (province) {
          provinceId = province.id
          
          // 如果有城市名称，查找城市ID
          if (address.city) {
            const districtsResponse = await api.get(`/administrative-regions/provinces/${provinceId}/districts`, {
              params: { locale: 'zh-CN' }
            })
            if (districtsResponse.data.success) {
              const district = districtsResponse.data.data.find(d => d.name === address.city || d.name_alias === address.city)
              if (district) {
                districtId = district.id
                
                // 如果有区县名称，查找区县ID
                if (address.district) {
                  const subDistrictsResponse = await api.get(`/administrative-regions/districts/${districtId}/sub-districts`, {
                    params: { locale: 'zh-CN' }
                  })
                  if (subDistrictsResponse.data.success) {
                    const subDistrict = subDistrictsResponse.data.data.find(s => s.name === address.district || s.name_alias === address.district)
                    if (subDistrict) {
                      subDistrictId = subDistrict.id
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    
    // 异步地区反解期间用户可能已打开新地址或编辑了另一地址：旧序列不得覆盖新弹窗
    if (lookupSeq !== addressEditLookupSeq) return
    // 设置地址选择器的值
    addressRegion.value = {
      province: provinceId,
      district: districtId,
      subDistrict: subDistrictId,
      postalCode: address.postal_code || ''
    }
  } catch (error) {
    if (lookupSeq !== addressEditLookupSeq) return
    console.error('查找地址ID失败:', error)
    // 如果查找失败，至少设置邮编
    addressRegion.value = {
      province: null,
      district: null,
      subDistrict: null,
      postalCode: address.postal_code || ''
    }
  }

  if (lookupSeq !== addressEditLookupSeq) return
  openAddressModal()
}

const resetAddressForm = () => {
  
  addressForm.value = {
    contact_name: '',
    contact_country_code: '+66',
    contact_phone: '',
    province: '',
    city: '',
    district: '',
    postal_code: '',
    detail_address: '',
    address_type: 'home',
    is_default: false
  }
  addressRegion.value = {
    province: null,
    district: null,
    subDistrict: null,
    postalCode: ''
  }
  
}

// 处理地址区域选择变化
const handleAddressRegionChange = (regionData) => {
  
  // 更新表单中的省市区和邮编信息
  if (regionData.provinceData && regionData.provinceData.name) {
    addressForm.value.province = regionData.provinceData.name
  } else {
    addressForm.value.province = ''
  }
  
  if (regionData.districtData && regionData.districtData.name) {
    addressForm.value.city = regionData.districtData.name
  } else {
    addressForm.value.city = ''
  }
  
  if (regionData.subDistrictData && regionData.subDistrictData.name) {
    addressForm.value.district = regionData.subDistrictData.name
  } else {
    addressForm.value.district = ''
  }
  
  if (regionData.postalCode) {
    addressForm.value.postal_code = regionData.postalCode
  } else {
    addressForm.value.postal_code = ''
  }
  
}

const saveAddress = async () => {
  if (savingAddress.value) return

  // 基本表单验证
  if (!addressForm.value.contact_name.trim()) {
    showError(t('validation.contactNameRequired'))
    return
  }
  if (!addressForm.value.contact_phone.trim()) {
    showError(t('validation.contactPhoneRequired'))
    return
  }

  // 验证手机号格式
  const phoneValidation = validatePhoneI18n(addressForm.value.contact_phone, addressForm.value.contact_country_code, t)
  if (!phoneValidation.isValid) {
    showError(phoneValidation.message)
    return
  }
  if (!addressForm.value.province.trim() || !addressForm.value.city.trim()) {
    showError(t('profile.provinceAndCityRequired'))
    return
  }
  if (!addressForm.value.detail_address.trim()) {
    showError(t('validation.detailAddressRequired'))
    return
  }

  // 请求期间允许旧弹窗被程序化替换，但旧响应不得影响新会话
  const session = addressModalSession
  const target = editingAddress.value
  const payload = {
    ...addressForm.value,
    contact_phone: normalizePhoneInput(addressForm.value.contact_phone)
  }
  const fromCheckout = !target && route.query.from === 'checkout'
  const isCurrentSave = () => session === addressModalSession && editingAddress.value === target
  savingAddress.value = true

  try {
    const response = target
      ? await updateAddress(target.id, payload)
      : await addAddress(payload)

    if (!isCurrentSave()) return

    if (response.data.success) {
      success(target ? t('profile.addressUpdated') : t('profile.addressAdded'))
      showAddressModal.value = false
      await loadAddresses() // 重新加载地址列表
      if (!isCurrentSave()) return
      /**
       * 从结算页过来新增地址的 → **自动跳回结算页**（第 46 轮）。
       * 结算页的文案「添加地址后将自动返回结算页面」一直承诺着这件事，
       * 但之前保存完只停在个人中心，用户得自己再点一次"返回"。
       */
      if (fromCheckout) {
        router.push('/checkout')
      }
    } else {
      showError(response.data.message || t('profile.saveAddressFailed'))
    }
  } catch (error) {
    if (!isCurrentSave()) return
    console.error('保存地址失败:', error)
    showError(t('profile.saveAddressFailed'))
  } finally {
    if (isCurrentSave()) savingAddress.value = false
  }
}

const deleteAddress = async (addressId) => {
  if (!addressId) return
  
  const address = addresses.value.find(a => a.id === addressId)
  const confirmText = address?.is_default 
    ? t('profile.confirmDeleteDefault')
    : t('profile.confirmDeleteAddress')
  
  if (!confirm(confirmText)) return
  
  try {
    const response = await deleteAddressAPI(addressId)
    if (response.data.success) {
      success(t('profile.addressDeleted'))
      await loadAddresses() // 重新加载地址列表
    } else {
      showError(response.data.message || t('profile.deleteAddressFailed'))
    }
  } catch (error) {
    console.error('删除地址失败:', error)
    showError(t('profile.deleteAddressFailed'))
  }
}

// 个人资料验证
const validateProfile = () => {
  profileErrors.value.nickname = ''
  profileErrors.value.email = ''
  
  let isValid = true
  
  if (!profileForm.value.nickname || profileForm.value.nickname.trim().length === 0) {
    profileErrors.value.nickname = t('validation.nicknameRequired')
    isValid = false
  } else if (profileForm.value.nickname.trim().length > 50) {
    profileErrors.value.nickname = t('validation.nicknameMaxLength')
    isValid = false
  }
  
  if (profileForm.value.email && !/^\S+@\S+\.\S+$/.test(profileForm.value.email)) {
    profileErrors.value.email = t('validation.email')
    isValid = false
  }
  
  return isValid
}

const onAvatarFileChange = async (e) => {
  const input = e.target
  const file = input?.files?.[0]
  if (input) input.value = ''
  if (!file) return

  const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
  if (!allowed.includes(file.type)) {
    showError(t('profile.avatarInvalidType'))
    return
  }
  if (file.size > 2 * 1024 * 1024) {
    showError(t('profile.avatarTooLarge'))
    return
  }

  avatarUploading.value = true
  try {
    const fd = new FormData()
    fd.append('avatar', file)
    const res = await api.post('/upload/avatar', fd, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
    if (!res.data?.success) {
      showError(res.data?.message || t('profile.avatarUploadFailed'))
      return
    }
    const url = res.data.data?.url
    const upd = await userStore.updateProfile({
      nickname: profileForm.value.nickname.trim(),
      email: profileForm.value.email.trim(),
      avatar_url: url
    })
    if (upd.success) {
      await refreshUserInfo()
      success(t('profile.avatarUpdated'))
    } else {
      showError(upd.message || t('profile.avatarUploadFailed'))
    }
  } catch (err) {
    console.error(err)
    showError(t('profile.avatarUploadFailed'))
  } finally {
    avatarUploading.value = false
  }
}

const removeAvatar = async () => {
  if (!userStore.user?.avatar_url) return
  avatarUploading.value = true
  try {
    const upd = await userStore.updateProfile({
      nickname: profileForm.value.nickname.trim(),
      email: profileForm.value.email.trim(),
      avatar_url: null
    })
    if (upd.success) {
      await refreshUserInfo()
      success(t('profile.avatarRemoved'))
    } else {
      showError(upd.message || t('profile.saveFailed'))
    }
  } catch (err) {
    console.error(err)
    showError(t('profile.saveFailed'))
  } finally {
    avatarUploading.value = false
  }
}

// 保存个人资料
const handleSaveProfile = async () => {
  if (!validateProfile()) return
  
  try {
    profileSaving.value = true
    
    const updateData = {
      nickname: profileForm.value.nickname.trim(),
      // 空串 = "清空邮箱"（服务端：不传=保持原值，传空串=清空）
      email: profileForm.value.email.trim()
    }
    
    const response = await userStore.updateProfile(updateData)
    
    if (response.success) {
      // 保存成功后，从数据库重新获取最新的用户信息
      await refreshUserInfo()
      success(t('user.profileUpdated'))
    } else {
      showError(response.message || t('profile.saveFailed'))
    }
  } catch (error) {
    console.error('保存个人资料失败:', error)
    showError(t('profile.saveFailed'))
  } finally {
    profileSaving.value = false
  }
}

const setDefaultAddress = async (addressId) => {
  if (!addressId) return
  
  try {
    const response = await setDefaultAddressAPI(addressId)
    if (response.data.success) {
      success(t('profile.defaultAddressSet'))
      await loadAddresses() // 重新加载地址列表
    } else {
      showError(response.data.message || t('profile.setDefaultFailed'))
    }
  } catch (error) {
    console.error('设置默认地址失败:', error)
    showError(t('profile.setDefaultFailed'))
  }
}

// 页面加载时获取数据
onMounted(async () => {
  // 确保用户数据已加载，如果没有则尝试从localStorage恢复
  if (!userStore.user) {
    await userStore.checkAuth()
  }

  await refreshUserInfo()

  await Promise.all([
    loadProfileMetrics(),
    loadOrders({ reset: true }),
    loadAddresses()
  ])

  await nextTick()
  /**
   * ⚠️ `watch(activeTab, ...)` 没有 immediate —— 而 tab 参数的 watcher 是
   * `{ immediate: true }`，也就是说**直接带 ?tab=xxx 打开页面**时，
   * activeTab 在 setup 期间就被改掉了，activeTab 的 watcher 根本不会触发。
   *
   * 已有的页签（points / coupons / orders）各自在下面显式补了一次加载，
   * 所以它们没出问题；但**新增页签时必须同样补上**，
   * 否则"直接打开 ?tab=xxx"会是空的（页签在、数据永远不来）。
   * （第 45 轮做「我的售后」页签时踩到了：直接打开 ?tab=afterSales 列表是空的。）
   */
  if (activeTab.value === 'points') {
    await loadPointTransactions({ reset: true })
  } else if (activeTab.value === 'coupons') {
    await loadCouponsTab()
  } else if (activeTab.value === 'afterSales') {
    await loadMyAfterSales()
  } else if (activeTab.value === 'orders') {
    setupOrdersIntersection()
  }

  /**
   * 从结算页过来新增地址的（第 50 轮）：**直接打开地址表单**。
   *
   * 原来：从结算页点「添加地址」→ 跳到个人中心的地址列表 → 用户还要**再点一次**
   * 「添加收货地址」才能填 —— 明明就是"来添加地址的"，却先落到一个列表页。
   * （结算页的文案还写着"添加地址后将自动返回结算页面"，用户会以为点一下就到了。）
   */
  if (activeTab.value === 'addresses' && route.query.from === 'checkout') {
    handleAddAddress()
  }
})

watch(activeTab, async (tab) => {
  await nextTick()
  if (tab === 'orders') {
    setupOrdersIntersection()
    teardownPointsIo()
  } else if (tab === 'points') {
    teardownOrdersIo()
    if (pointTransactions.value.length === 0 && !loadingPointsTx.value) {
      await loadPointTransactions({ reset: true })
    } else {
      setupPointsIntersection()
    }
  } else if (tab === 'coupons') {
    teardownOrdersIo()
    teardownPointsIo()
    if (!couponsLoaded.value) {
      await loadCouponsTab()
    }
  } else if (tab === 'afterSales') {
    // 第 45 轮：进入「我的售后」时拉一次（售后单数量少，不做无限滚动）
    teardownOrdersIo()
    teardownPointsIo()
    await loadMyAfterSales()
  } else {
    teardownOrdersIo()
    teardownPointsIo()
  }
})

onUnmounted(() => {
  teardownOrdersIo()
  teardownPointsIo()
})
</script>


<style scoped>
.profile-tabs::-webkit-scrollbar {
  display: none;
}

.profile-stat-card,
.profile-user-card {
  min-width: 0;
}

.profile-stat-card p {
  overflow-wrap: anywhere;
}

@media (max-width: 479px) {
  .profile-stat-card > .flex {
    align-items: flex-start;
  }

  .profile-stat-card .ml-4 {
    min-width: 0;
    margin-left: 0.75rem;
  }
}

/**
 * 复选框触控热区扩展：用透明伪元素把热区撑到 44×44，视觉尺寸不变。
 * 原生 checkbox 的 padding 不会扩大可点击区域（只会挤压视觉尺寸）。
 */
.remember-me-checkbox {
  position: relative;
}
.remember-me-checkbox::after {
  content: '';
  position: absolute;
  top: 50%;
  left: 50%;
  width: 44px;
  height: 44px;
  transform: translate(-50%, -50%);
}
</style>
