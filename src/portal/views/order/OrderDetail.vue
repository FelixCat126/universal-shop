<template>
  <div class="min-h-screen bg-gray-50">
    <!-- 二级页 slim 页头：仅保留返回与标题，导航由全局 sticky 顶栏承担 -->
    <div class="border-b border-gray-200 bg-gray-50">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div class="flex items-center h-11">
          <button
            @click="goBack"
            class="flex items-center text-sm text-gray-600 hover:text-gray-900 py-2.5 -my-2.5 min-h-[44px]"
          >
            <ArrowLeftIcon class="h-4 w-4 mr-1.5" />
            {{ t('common.back') }}
          </button>

          <h1 class="ml-4 text-sm font-medium text-gray-500">{{ t('order.orderDetail') }}</h1>
        </div>
      </div>
    </div>

    <!-- 加载状态：骨架屏 -->
    <div v-if="loading" class="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-8 space-y-6">
      <div class="sk-kpi" />
      <div class="sk-list-item">
        <div class="sk-avatar" />
        <div class="sk-body">
          <div class="sk-line sk-line-lg w-3/4" />
          <div class="sk-line" />
        </div>
      </div>
    </div>

    <!-- 错误状态 -->
    <div v-else-if="error" class="text-center py-12">
      <ExclamationTriangleIcon class="mx-auto h-12 w-12 text-gray-400 mb-4" />
      <h3 class="text-lg font-medium text-gray-900 mb-2">{{ t('error.loadFailed') }}</h3>
      <p class="text-gray-500 mb-4">{{ error }}</p>
      <button
        @click="loadOrderDetail"
        class="inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md text-white bg-blue-600 hover:bg-blue-700"
      >
        {{ t('common.retry') }}
      </button>
    </div>

    <!-- 订单详情内容 -->
    <div v-else-if="order" class="ui-slide-up max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-8">
      <!-- 订单状态卡片 -->
      <div class="bg-white rounded-lg shadow-sm border border-gray-200 p-4 sm:p-6 mb-6">
        <div class="flex items-center justify-between mb-4">
          <div>
            <h2 class="text-xl font-bold text-gray-900">{{ t('order.title') }} #{{ order.order_no }}</h2>
            <p class="text-sm text-gray-500 mt-1">
              {{ t('order.orderTime') }}: {{ formatDateTime(order.created_at) }}
            </p>
          </div>
          <div class="text-right">
            <span 
              :class="[
                'inline-flex items-center px-3 py-1 rounded-full text-sm font-medium',
                getStatusStyle(order.status)
              ]"
            >
              {{ getStatusText(order.status) }}
            </span>
            <div class="mt-3 flex flex-wrap gap-2 justify-end">
              <button
                v-if="order.payment_method === 'online' && order.status === 'pending'"
                type="button"
                class="inline-flex items-center px-3 py-1.5 rounded-md text-sm font-medium text-white bg-green-600 hover:bg-green-700"
                @click="openOnlinePayDetail"
              >
                {{ t('order.goPay') }}
              </button>
              <!-- 申请售后（第 45 轮）：后端接口一直都在，客户端此前**没有入口** -->
              <button
                v-if="canApplyAfterSale"
                type="button"
                class="inline-flex items-center px-3 py-1.5 rounded-md text-sm font-medium text-blue-700 border border-blue-600 hover:bg-blue-50"
                @click="openAfterSale"
              >
                {{ t('afterSale.apply') }}
              </button>
              <!--
                刷新（第 46 轮）：订单状态是**被别人推进的**（运营改状态、售后审核、
                合作方那边发货）→ 页面停在旧状态，客户得手动重开页面才知道。
                这里给一个显式刷新（不做轮询：轮询会在用户看详情时一直闪、耗流量）。
              -->
              <button
                type="button"
                class="inline-flex items-center px-3 py-1.5 rounded-md text-sm font-medium text-gray-600 border border-gray-300 hover:bg-gray-50 disabled:opacity-50"
                :disabled="loading"
                @click="loadOrderDetail"
              >
                {{ t('order.refresh') }}
              </button>
              <!-- 取消订单（第 45 轮）：客户自助取消（与后端状态机一致） -->
              <button
                v-if="canCancelOrder"
                type="button"
                class="inline-flex items-center px-3 py-1.5 rounded-md text-sm font-medium text-red-600 border border-red-300 hover:bg-red-50"
                :disabled="cancelling"
                @click="confirmCancelOrder"
              >
                {{ cancelling ? t('common.submitting') : t('order.cancelOrder') }}
              </button>
            </div>
            <div class="mt-2">
              <template v-if="order.payment_method === 'points'">
                <p class="text-lg font-bold text-amber-900">{{ t('payment.pointsRedeemedShort', { points: order.points_redeemed }) }}</p>
              </template>
              <template v-else-if="order.payment_method === 'online'">
                <div class="text-lg font-bold text-blue-600">{{ formattedOrder.mainLabel }}</div>
                <div class="text-sm text-green-600">≈ {{ usdtFromOrder }} USDT</div>
                <div v-if="formattedOrder.amountThb != null && order.currency_code !== 'THB'" class="text-sm text-gray-500">
                  (≈ {{ t('product.currencyThbSymbol') }}{{ formatAmount(formattedOrder.amountThb) }} THB)
                </div>
              </template>
              <template v-else>
                <p class="text-lg font-bold text-blue-600">{{ formattedOrder.mainLabel }}</p>
                <div v-if="formattedOrder.amountThb != null && order.currency_code !== 'THB'" class="text-sm text-gray-500">
                  (≈ {{ t('product.currencyThbSymbol') }}{{ formatAmount(formattedOrder.amountThb) }} THB)
                </div>
              </template>
            </div>
          </div>
        </div>


      </div>

      <!-- 收货信息 -->
      <div class="bg-white rounded-lg shadow-sm border border-gray-200 p-4 sm:p-6 mb-6">
        <h3 class="text-lg font-semibold mb-4 flex items-center">
          <MapPinIcon class="h-5 w-5 mr-2 text-blue-600" />
          {{ t('order.shippingInfo') }}
        </h3>
        
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div>
            <span class="font-medium text-gray-700">{{ t('order.recipient') }}:</span>
            <span class="ml-2 text-gray-900">{{ order.contact_name }}</span>
          </div>
          <div>
            <span class="font-medium text-gray-700">{{ t('order.contactPhone') }}:</span>
            <span class="ml-2 text-gray-900">{{ order.contact_phone }}</span>
          </div>
          <div class="sm:col-span-2">
            <span class="font-medium text-gray-700">{{ t('order.shippingAddress') }}:</span>
            <span class="ml-2 text-gray-900">{{ order.delivery_address }}</span>
          </div>
          <div v-if="order.postal_code">
            <span class="font-medium text-gray-700">{{ t('address.postalCode') || '邮编' }}:</span>
            <span class="ml-2 text-gray-900">{{ order.postal_code }}</span>
          </div>
          <div>
            <span class="font-medium text-gray-700">{{ t('order.deliveryMode') }}:</span>
            <span class="ml-2 text-gray-900">{{ getDeliveryModeText(order.delivery_mode) }}</span>
          </div>
          <!--
            订单备注（第 46 轮）：之前只在结算页下单时能填，下单后**改不了** ——
            客户填错了只能找客服。现在订单详情页可直接改（订单结束后不可改）。
          -->
          <div v-if="order.notes || canEditNotes">
            <span class="font-medium text-gray-700">{{ t('order.notes') }}:</span>
            <span v-if="!editingNotes" class="ml-2 text-gray-900">{{ order.notes || '-' }}</span>
            <div v-else class="mt-2">
              <textarea
                v-model="notesDraft"
                rows="3"
                maxlength="500"
                class="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                :placeholder="t('order.notesPlaceholder')"
              ></textarea>
              <div class="mt-2 flex gap-2">
                <button
                  type="button"
                  class="px-3 py-1.5 rounded-md bg-blue-600 text-white text-sm hover:bg-blue-700 disabled:opacity-50"
                  :disabled="savingNotes"
                  @click="saveNotes"
                >
                  {{ savingNotes ? t('common.submitting') : t('order.saveNotes') }}
                </button>
                <button
                  type="button"
                  class="px-3 py-1.5 rounded-md border border-gray-300 text-gray-700 text-sm hover:bg-gray-50"
                  @click="cancelEditNotes"
                >
                  {{ t('common.cancel') }}
                </button>
              </div>
            </div>
            <button
              v-if="!editingNotes && canEditNotes"
              type="button"
              class="ml-2 text-sm text-blue-600 hover:text-blue-800"
              @click="startEditNotes"
            >
              {{ t('order.editNotes') }}
            </button>
          </div>
        </div>
      </div>

      <!-- 商品列表 -->
      <div class="bg-white rounded-lg shadow-sm border border-gray-200 p-4 sm:p-6">
        <h3 class="text-lg font-semibold mb-4 flex items-center">
          <ShoppingBagIcon class="h-5 w-5 mr-2 text-blue-600" />
          {{ t('order.items') }}
        </h3>

        <div class="space-y-4">
          <div
            v-for="item in order.items"
            :key="item.id"
            class="flex items-center space-x-4 p-3 bg-gray-50 rounded-lg"
          >
            <!-- 商品图片 -->
            <div class="flex-shrink-0">
              <img
                :src="getImageUrl(item.product?.image_url) || defaultImage"
                :alt="item.product_name_zh || item.product?.name_zh"
                class="h-16 w-16 sm:h-20 sm:w-20 rounded-md object-cover"
                @error="handleImageError"
              />
            </div>

            <!-- 商品信息 -->
            <div class="flex-1 min-w-0">
              <h4 class="text-sm sm:text-base font-medium text-gray-900 line-clamp-2">
                {{ item.product_name || item.product?.name }}
                <span
                  v-if="item.is_gift"
                  class="ml-1 px-1.5 py-0.5 text-xs bg-green-50 text-green-700 border border-green-200 rounded whitespace-nowrap"
                >{{ t('checkout.giftTag') }}</span>
              </h4>
              <div class="flex items-center justify-between mt-2">
                <div class="text-xs sm:text-sm text-gray-500">
                  <!--
                    ⚠️ points_line_cost 是**行总额**（单价 × 数量），不是单价。
                    之前当"每件"显示又乘了一次数量 → 3 件 × 10 分显示成"每件 30 积分 × 3 = 90"，
                    而实际只扣 30 —— 顾客看到自己被扣了 3 倍积分。
                    这里直接显示行总额，不带数量。
                  -->
                  <template v-if="order.payment_method === 'points' && item.points_line_cost != null">
                    {{ t('order.linePointsRow', { points: item.points_line_cost }) }}
                  </template>
                  <template v-else>
                    {{ t('cart.price') }}: {{ formatLineRecordedFromThb(order, item.price) }} × {{ item.quantity }}
                  </template>
                </div>
                <div class="text-sm sm:text-base font-bold text-gray-900">
                  <template v-if="order.payment_method === 'points' && item.points_line_cost != null">
                    {{ t('order.linePointsSum', { points: Number(item.points_line_cost) }) }}
                  </template>
                  <template v-else>
                    <!-- 行金额用**权威行小计** line_total（组合包按权重分摊时
                         price × quantity 会丢除不尽的尾差，与实收对不上） -->
                    {{ formatLineRecordedFromThb(order, item.line_total ?? (item.price * item.quantity)) }}
                  </template>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 订单汇总 -->
        <div class="mt-6 pt-6 border-t border-gray-200">
          <div class="flex justify-between items-center">
            <span class="text-lg font-semibold text-gray-900">{{ t('order.total') }}</span>
            <template v-if="order.payment_method === 'points'">
              <span class="text-xl font-bold text-amber-900">{{ t('payment.pointsRedeemedShort', { points: order.points_redeemed }) }}</span>
            </template>
            <div v-else-if="order.payment_method === 'online'" class="text-right">
              <div class="text-xl font-bold text-blue-600">{{ formattedOrder.mainLabel }}</div>
              <div class="text-sm text-green-600">≈ {{ usdtFromOrder }} USDT</div>
            </div>
            <div v-else class="text-right">
              <span class="text-xl font-bold text-blue-600">{{ formattedOrder.mainLabel }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>



    <!-- 待支付在线单：再次扫码确认 -->
    <div v-if="onlinePayModalOpen" class="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div class="fixed inset-0 bg-black bg-opacity-50" @click="closeOnlinePayDetail"></div>
      <div
        :ref="onlinePayPanelRef"
        role="dialog"
        aria-modal="true"
        aria-labelledby="order-pay-title"
        tabindex="-1"
        class="bg-white p-6 rounded-lg shadow-xl z-10 w-full max-w-md"
      >
        <div class="text-center">
          <h3 id="order-pay-title" class="text-lg font-medium mb-4">{{ t('payment.scanToPay') }}</h3>
          <div class="mb-4 p-4 bg-gray-50 rounded-lg">
            <div class="mb-3">
              <div class="text-sm text-gray-600">{{ t('order.amount') }}</div>
              <div class="text-2xl font-bold text-blue-600">{{ portalCurrency.formatThb(onlinePayThbFmt) }}</div>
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
          <div class="flex space-x-3">
            <button
              type="button"
              class="flex-1 px-4 py-2 border border-gray-300 rounded-md disabled:opacity-50"
              :disabled="onlinePayBusy"
              @click="closeOnlinePayDetail"
            >
              {{ t('payment.cancel') }}
            </button>
            <button
              type="button"
              class="flex-1 px-4 py-2 bg-green-600 text-white rounded-md disabled:opacity-50"
              :disabled="onlinePayBusy"
              @click="confirmOnlinePayDetail"
            >
              {{ onlinePayBusy ? t('common.submitting') : t('payment.complete') }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- 申请售后弹窗（第 45 轮） -->
    <div v-if="afterSaleVisible" class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        :ref="afterSalePanelRef"
        role="dialog"
        aria-modal="true"
        aria-labelledby="order-after-sale-title"
        tabindex="-1"
        class="w-full max-w-md bg-white rounded-lg shadow-xl p-6"
      >
        <h3 id="order-after-sale-title" class="text-lg font-semibold text-gray-900 mb-4">{{ t('afterSale.applyTitle') }}</h3>
        <div class="space-y-4">
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1">{{ t('afterSale.type') }}</label>
            <div class="space-y-2">
              <label class="flex items-start gap-2 text-sm text-gray-700">
                <input v-model="afterSaleForm.type" type="radio" value="refund" class="mt-1" />
                <span>
                  <span class="font-medium">{{ t('afterSale.typeRefund') }}</span>
                  <span class="block text-xs text-gray-500">{{ t('afterSale.refundOnlyHint') }}</span>
                </span>
              </label>
              <label class="flex items-start gap-2 text-sm text-gray-700">
                <input v-model="afterSaleForm.type" type="radio" value="return" class="mt-1" />
                <span>
                  <span class="font-medium">{{ t('afterSale.typeReturn') }}</span>
                  <span class="block text-xs text-gray-500">{{ t('afterSale.returnHint') }}</span>
                </span>
              </label>
            </div>
          </div>
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1">{{ t('afterSale.reason') }}</label>
            <textarea
              v-model="afterSaleForm.reason"
              rows="4"
              maxlength="500"
              class="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              :placeholder="t('afterSale.reasonPlaceholder')"
            ></textarea>
            <p v-if="afterSaleError" class="mt-1 text-xs text-red-600">{{ afterSaleError }}</p>
          </div>
        </div>
        <div class="mt-6 flex gap-3">
          <button
            type="button"
            class="flex-1 px-4 py-2 border border-gray-300 rounded-md text-gray-700 hover:bg-gray-50 disabled:opacity-60"
            :disabled="afterSaleSubmitting"
            @click="closeAfterSaleDialog"
          >
            {{ t('common.cancel') }}
          </button>
          <button
            type="button"
            class="flex-1 px-4 py-2 bg-blue-600 text-white rounded-md disabled:opacity-50"
            :disabled="afterSaleSubmitting"
            @click="submitAfterSale"
          >
            {{ afterSaleSubmitting ? t('common.submitting') : t('afterSale.submit') }}
          </button>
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
import { ref, reactive, onMounted, computed, watch } from 'vue'
import { formatAmount } from '../../../shared/money.js'
import { useRouter, useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { getOrderDetail, confirmOnlinePayment as confirmOnlinePaymentApi, createAfterSale, cancelOrder as cancelOrderApi, updateOrderNotes } from '../../api/orders.js'
import {
  ArrowLeftIcon,
  ShoppingBagIcon,
  MapPinIcon,
  CheckCircleIcon,
  ExclamationCircleIcon,
  ExclamationTriangleIcon
} from '@heroicons/vue/24/outline'
import config from '../../../config/index.js'
import { formatRecordedOrderAmount, formatLineRecordedFromThb } from '../../utils/orderBillingDisplay.js'
import { useModalDialog } from '../../composables/useModalDialog.js'
import { usePortalCurrencyStore, loadPublicConfig } from '../../stores/portalCurrency.js'

const router = useRouter()
const route = useRoute()

// 国际化
const { t, locale } = useI18n()

const portalCurrency = usePortalCurrencyStore()

// 响应式数据
const loading = ref(true)
const error = ref('')
const order = ref(null)

const onlinePayModalOpen = ref(false)
const onlinePayQr = ref(null)
const onlinePayRate = ref(0)
const onlinePayBusy = ref(false)

const onlinePayThbFmt = computed(() => {
  const o = order.value
  if (!o) return '0.00'
  const x = parseFloat(o.total_amount_thb)
  return Number.isFinite(x) ? x.toFixed(2) : '0.00'
})

const onlinePayUsdt = computed(() => {
  const thb = parseFloat(onlinePayThbFmt.value)
  const t0 = Number.isFinite(thb) ? thb : 0
  return formatAmount(t0 * onlinePayRate.value)
})

// 默认图片
const defaultImage = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMjAwIiBoZWlnaHQ9IjIwMCIgdmlld0JveD0iMCAwIDIwMCAyMDAiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxyZWN0IHdpZHRoPSIyMDAiIGhlaWdodD0iMjAwIiBmaWxsPSIjRjNGNEY2Ii8+CjxwYXRoIGQ9Ik02MCA2MEgxNDBWMTQwSDYwVjYwWiIgc3Ryb2tlPSIjOUI5QkEwIiBzdHJva2Utd2lkdGg9IjIiIGZpbGw9Im5vbmUiLz4KPGNpcmNsZSBjeD0iODAiIGN5PSI4MCIgcj0iMTAiIGZpbGw9IiM5QjlCQTAiLz4KPHBhdGggZD0iTTkwIDEwMEwxMjAgNzBMMTMwIDgwTDEyMCAxMDBMOTAgMTAwWiIgZmlsbD0iIzlCOUJBMCIvPgo8L3N2Zz4K'

// 消息提示
const message = reactive({
  show: false,
  type: 'success',
  text: ''
})

// 显示消息
/**
 * 申请售后（第 45 轮）
 *
 * 后端的售后接口（申请 / 我的售后）一直都在，
 * 但客户端**从没调用过** → 客户根本没法发起售后，管理员也看不到（管理端入口同期补上）。
 */
const afterSaleVisible = ref(false)
const afterSaleSubmitting = ref(false)
const afterSaleError = ref('')
const afterSaleForm = reactive({ type: 'refund', reason: '' })

/**
 * 两个自定义弹窗的无障碍行为（第 8 轮）
 *
 * 打开时聚焦第一个可聚焦元素、Esc 关闭、关闭后归还焦点。
 */
const { panelRef: onlinePayPanelRef } = useModalDialog(onlinePayModalOpen, () => {
  onlinePayModalOpen.value = false
})
const { panelRef: afterSalePanelRef } = useModalDialog(afterSaleVisible, () => {
  closeAfterSaleDialog()
})

/** 可申请售后的订单状态（与后端 afterSaleController 的 REQUESTABLE_STATUSES 一致） */
const AFTER_SALE_REQUESTABLE = ['paid', 'shipping', 'shipped', 'delivered', 'completed']

/**
 * 订单备注可改（第 46 轮）：订单进入终态（已取消/已完成）后不可改。
 */
const editingNotes = ref(false)
const notesDraft = ref('')
const savingNotes = ref(false)

const canEditNotes = computed(() =>
  !!order.value && !['cancelled', 'completed'].includes(order.value.status))

function startEditNotes () {
  notesDraft.value = order.value?.notes || ''
  editingNotes.value = true
}

function cancelEditNotes () {
  editingNotes.value = false
  notesDraft.value = ''
}

async function saveNotes () {
  if (!order.value || savingNotes.value) return
  savingNotes.value = true
  try {
    const res = await updateOrderNotes(order.value.id, notesDraft.value.trim())
    if (res.data?.success) {
      order.value.notes = res.data.data?.notes ?? notesDraft.value.trim()
      editingNotes.value = false
      showMessage(t('order.notesUpdated'), 'success')
    } else {
      showMessage(res.data?.message || t('order.notesUpdateFailed'), 'error')
    }
  } catch (e) {
    showMessage(e?.response?.data?.message || t('order.notesUpdateFailed'), 'error')
  } finally {
    savingNotes.value = false
  }
}

const canApplyAfterSale = computed(() =>
  !!order.value && AFTER_SALE_REQUESTABLE.includes(order.value.status))

let afterSaleEpoch = 0

const closeAfterSaleDialog = () => {
  if (!afterSaleSubmitting.value) afterSaleVisible.value = false
}

function openAfterSale () {
  afterSaleEpoch += 1
  afterSaleError.value = ''
  afterSaleForm.type = 'refund'
  afterSaleForm.reason = ''
  afterSaleVisible.value = true
}

async function submitAfterSale () {
  if (afterSaleSubmitting.value || !order.value) return
  const reason = String(afterSaleForm.reason || '').trim()
  if (reason.length < 2) {
    afterSaleError.value = t('afterSale.reasonRequired')
    return
  }
  const epoch = afterSaleEpoch
  const orderId = order.value.id
  const type = afterSaleForm.type
  afterSaleSubmitting.value = true
  try {
    const res = await createAfterSale(orderId, { type, reason })
    if (res.data?.success) {
      if (epoch === afterSaleEpoch) afterSaleVisible.value = false
      showMessage(t('afterSale.applied'), 'success')
      await loadOrderDetail()
    } else if (epoch === afterSaleEpoch) {
      afterSaleError.value = res.data?.message || t('afterSale.submitFailed')
    }
  } catch (e) {
    if (epoch === afterSaleEpoch) {
      afterSaleError.value = e?.response?.data?.message || t('afterSale.submitFailed')
    }
  } finally {
    afterSaleSubmitting.value = false
  }
}

/**
 * 取消订单（第 45 轮）
 *
 * 可取消的状态与后端 ORDER_STATUS_TRANSITIONS 保持一致
 * （pending / paid / shipping 可取消；已发货之后不行）。
 */
const USER_CANCELLABLE_STATUSES = ['pending', 'paid', 'shipping']
const cancelling = ref(false)

const canCancelOrder = computed(() =>
  !!order.value && USER_CANCELLABLE_STATUSES.includes(order.value.status))

async function confirmCancelOrder () {
  if (!order.value || cancelling.value) return
  const ok = window.confirm(t('order.cancelConfirm'))
  if (!ok) return
  cancelling.value = true
  try {
    const res = await cancelOrderApi(order.value.id)
    if (res.data?.success) {
      showMessage(res.data.message || t('order.cancelled'), 'success')
      await loadOrderDetail()
    } else {
      showMessage(res.data?.message || t('order.cancelFailed'), 'error')
    }
  } catch (e) {
    showMessage(e?.response?.data?.message || t('order.cancelFailed'), 'error')
  } finally {
    cancelling.value = false
  }
}

const showMessage = (text, type = 'success') => {
  message.text = text
  message.type = type
  message.show = true
  
  setTimeout(() => {
    message.show = false
  }, 5000)
}

// 获取订单状态样式
const getStatusStyle = (status) => {
  const styles = {
    pending: 'bg-yellow-100 text-yellow-800',
    paid: 'bg-blue-100 text-blue-800',
    shipped: 'bg-purple-100 text-purple-800',
    shipping: 'bg-blue-100 text-blue-800',
    delivered: 'bg-green-100 text-green-800',
    completed: 'bg-green-100 text-green-800',
    cancelled: 'bg-red-100 text-red-800'
  }
  return styles[status] || 'bg-gray-100 text-gray-800'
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
  return statusMap[status] ?? (status != null && status !== '' ? String(status) : '—')
}

async function loadOnlinePayCfg () {
  // 共享缓存：30s 内重复打开支付弹窗不再请求
  const data = await loadPublicConfig()
  if (data) {
    onlinePayQr.value = data.payment_qrcode
    onlinePayRate.value = parseFloat(data.exchange_rate || '0.00')
  }
}

function openOnlinePayDetail () {
  if (!order.value || order.value.payment_method !== 'online' || order.value.status !== 'pending') return
  loadOnlinePayCfg()
  onlinePayModalOpen.value = true
}

function closeOnlinePayDetail () {
  if (onlinePayBusy.value) return
  onlinePayModalOpen.value = false
}

async function confirmOnlinePayDetail () {
  const id = order.value?.id
  if (!id) return
  onlinePayBusy.value = true
  try {
    const response = await confirmOnlinePaymentApi(id)
    if (!response.data?.success) {
      showMessage(response.data?.message || t('order.submitFailed'), 'error')
      return
    }
    onlinePayModalOpen.value = false
    showMessage(t('order.payConfirmOk'), 'success')
    await loadOrderDetail()
  } catch (err) {
    showMessage(err.response?.data?.message || t('order.loadDetailFailed'), 'error')
  } finally {
    onlinePayBusy.value = false
  }
}
const getDeliveryModeText = (mode) => {
  const texts = {
    standard: t('order.standardDelivery'),
    express: t('order.expressDelivery')
  }
  return texts[mode] || t('order.standardDelivery')
}

// 格式化日期时间
const formatDateTime = (dateString) => {
  if (!dateString) return ''
  
  const date = new Date(dateString)
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const targetDate = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  
  // 按当前 i18n 语言选择时间格式区域
  const localeMap = { 'zh-CN': 'zh-CN', 'en-US': 'en-US', 'th-TH': 'th-TH' }
  const timeStr = date.toLocaleTimeString(localeMap[locale.value] || 'en-US', { 
    hour: '2-digit', 
    minute: '2-digit' 
  })
  
  if (targetDate.getTime() === today.getTime()) {
    return `${t('order.today')} ${timeStr}`
  } else if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}-${date.getDate()} ${timeStr}`
  } else {
    return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()} ${timeStr}`
  }
}

const formattedOrder = computed(() =>
  order.value ? formatRecordedOrderAmount(order.value) : { currencyCode: 'THB', mainLabel: '—', amountThb: null }
)

const usdtFromOrder = computed(() => {
  const o = order.value
  if (!o) return '0.00'
  const thb = parseFloat(o.total_amount_thb)
  const r = parseFloat(o.exchange_rate)
  if (!(Number.isFinite(thb) && Number.isFinite(r))) return '0.00'
  return formatAmount(thb * r)
})

// 加载订单详情
const loadOrderDetail = async () => {
  loading.value = true
  error.value = ''
  
  try {
    const orderId = route.params.id
    if (!orderId) {
      throw new Error(t('order.orderIdRequired'))
    }

    const response = await getOrderDetail(orderId)
    
    if (response.data.success) {
      order.value = response.data.data
    } else {
      error.value = response.data.message || t('order.loadDetailFailed')
    }

  } catch (err) {
    console.error('加载订单详情失败:', err)
    error.value = err.response?.data?.message || t('error.network')
  } finally {
    loading.value = false
  }
}



// 返回上一页
const goBack = () => {
  router.go(-1)
}

// 获取完整的图片URL - 使用配置管理器
const getImageUrl = (imagePath) => {
  return config.buildStaticUrl(imagePath)
}

// 处理图片加载错误
const handleImageError = (event) => {
  console.warn('图片加载失败:', event.target.src)
  event.target.src = defaultImage
}

// 页面初始化
onMounted(() => {
  loadOrderDetail()
})

/**
 * 路由参数变了要重新加载。
 *
 * ⚠️ 同商品详情页：当前真正让页面换内容的是 App.vue 上
 * `<component :is="Component" :key="route.path" />`（路径一变组件重建）。
 * 这个 watch 是**双保险** —— 万一将来那个 key 被去掉，
 * 浏览器前进/后退在两笔订单之间切换时就会停在上一笔订单
 * （金额、状态全是旧的），而订单详情里能直接确认支付。
 */
watch(
  () => route.params.id,
  (newId, oldId) => {
    if (newId && newId !== oldId) loadOrderDetail()
  }
)
</script>

<style scoped>
.line-clamp-2 {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>