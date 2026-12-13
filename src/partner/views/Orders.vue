<template>
  <div class="max-w-3xl mx-auto px-3 sm:px-4 py-4 sm:py-6">
    <header class="mb-5 flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <p class="text-xs font-semibold uppercase tracking-[0.16em] text-primary-600">{{ t('nav.brand') }}</p>
        <h1 class="mt-1 text-xl font-bold tracking-tight text-gray-900 sm:text-2xl">{{ t('orders.title') }}</h1>
      </div>
      <button
        type="button"
        class="min-h-[44px] rounded-xl border border-gray-200 bg-white px-4 text-sm font-semibold text-gray-700 shadow-sm touch-manipulation hover:bg-gray-50 disabled:opacity-50"
        :disabled="loading || loadingMore"
        @click="refreshSameRange"
      >
        {{ t('orders.refresh') }}
      </button>
    </header>

    <!-- 下单日期筛选 -->
    <section class="partner-card mb-5 rounded-xl border border-gray-200/80 bg-white p-3.5 shadow-soft sm:p-4">
      <p class="mb-3 text-xs font-semibold text-gray-700">{{ t('orders.dateRangeLabel') }}</p>
      <div
        class="grid min-w-0 grid-cols-2 items-end gap-x-3 gap-y-3 sm:flex sm:flex-nowrap sm:gap-2 sm:overflow-x-auto sm:pb-0.5 sm:[-webkit-overflow-scrolling:touch]"
      >
        <div class="min-w-0 sm:flex-[1_1_0%]">
          <label class="mb-1.5 block truncate text-xs font-medium text-gray-500">{{ t('orders.dateFrom') }}</label>
          <input
            v-model="filterFrom"
            type="date"
            class="box-border min-h-[44px] w-full min-w-0 max-w-full rounded-xl border border-gray-200 bg-white px-2.5 text-base shadow-sm touch-manipulation focus:border-primary-500 focus:ring-primary-500 sm:px-3"
          />
        </div>
        <div class="min-w-0 sm:flex-[1_1_0%]">
          <label class="mb-1.5 block truncate text-xs font-medium text-gray-500">{{ t('orders.dateTo') }}</label>
          <input
            v-model="filterTo"
            type="date"
            class="box-border min-h-[44px] w-full min-w-0 max-w-full rounded-xl border border-gray-200 bg-white px-2.5 text-base shadow-sm touch-manipulation focus:border-primary-500 focus:ring-primary-500 sm:px-3"
          />
        </div>
        <div class="col-span-2 min-w-0 sm:col-span-1 sm:flex-[1_1_0%]">
          <label class="mb-1.5 block truncate text-xs font-medium text-gray-500">{{ t('orders.statusLabel') }}</label>
          <select
            v-model="filterStatus"
            :aria-label="t('orders.statusLabel')"
            class="box-border min-h-[44px] w-full min-w-0 max-w-full rounded-xl border border-gray-200 bg-white px-2.5 text-base shadow-sm touch-manipulation focus:border-primary-500 focus:ring-primary-500 sm:px-3"
          >
            <option value="">{{ t('orders.statusAll') }}</option>
            <option
              v-for="st in PARTNER_STATUSES"
              :key="st"
              :value="st"
            >{{ t(`orders.status.${st}`) }}</option>
          </select>
        </div>
        <div class="col-span-2 grid min-w-0 grid-cols-2 gap-2 sm:col-span-1 sm:flex sm:shrink-0">
          <button
            type="button"
            class="min-h-[44px] w-full min-w-0 shrink-0 whitespace-nowrap rounded-xl bg-primary-600 px-3 text-sm font-semibold text-white shadow-sm touch-manipulation hover:bg-primary-700 disabled:opacity-50 sm:w-auto sm:px-4"
            :disabled="loading || loadingMore"
            @click="applyFilters"
          >
            {{ t('orders.applyFilter') }}
          </button>
          <button
            type="button"
            data-testid="partner-orders-reset"
            class="min-h-[44px] w-full min-w-0 shrink-0 whitespace-nowrap rounded-xl border border-gray-200 bg-white px-3 text-sm font-semibold text-gray-700 shadow-sm touch-manipulation hover:bg-gray-50 focus-visible:outline-primary-500 disabled:opacity-50 sm:w-auto sm:px-4"
            :disabled="loading || loadingMore"
            @click="resetFilters"
          >
            {{ t('orders.reset') }}
          </button>
        </div>
      </div>
    </section>

    <div v-if="loading && !rows.length" class="flex flex-col items-center justify-center py-20 gap-3 text-gray-500">
      <span class="h-10 w-10 border-2 border-primary-200 border-t-primary-600 rounded-full animate-spin" aria-hidden="true" />
      <span class="text-sm">{{ t('orders.loading') }}</span>
    </div>

    <ul v-else class="space-y-3 pb-8">
      <li v-if="!rows.length" class="flex flex-col items-center py-14 text-center">
        <ClipboardDocumentListIcon class="h-12 w-12 text-gray-300" aria-hidden="true" />
        <p class="mt-3 text-sm text-gray-500">{{ t('orders.empty') }}</p>
        <router-link
          to="/"
          class="mt-4 inline-flex min-h-[44px] items-center rounded-xl bg-primary-600 px-5 text-sm font-semibold text-white hover:bg-primary-700 touch-manipulation"
        >
          {{ t('orders.emptyGoShop') }}
        </router-link>
      </li>
      <li
        v-for="order in rows"
        :key="order.id"
        class="partner-card partner-order-card overflow-hidden rounded-xl border border-gray-200/80 bg-white shadow-soft"
      >
        <details class="group">
          <summary
            class="cursor-pointer list-none touch-manipulation p-4 transition-colors hover:bg-gray-50/60 focus-visible:outline-primary-500 sm:p-5 [&::-webkit-details-marker]:hidden"
          >
            <div class="flex min-w-0 items-start justify-between gap-3">
              <div class="min-w-0">
                <p class="text-[11px] font-semibold uppercase tracking-wider text-gray-400">{{ t('orders.orderNumber') }}</p>
                <p class="mt-1 break-all font-mono text-sm font-semibold leading-relaxed text-gray-900 sm:text-[15px]">{{ order.order_no }}</p>
              </div>
              <span
                class="inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-xs font-semibold leading-5 ring-1 ring-inset ring-black/5"
                :class="statusClass(order.status)"
              >
                {{ statusLabel(order.status) }}
              </span>
            </div>

            <div class="mt-4 flex min-w-0 flex-wrap items-end justify-between gap-x-4 gap-y-3">
              <div class="min-w-0 flex-1">
                <p class="text-xs font-medium text-gray-400">{{ t('orders.placedAt') }}</p>
                <p class="mt-1 text-sm leading-relaxed text-gray-600 [overflow-wrap:anywhere]">{{ formatDt(order.created_at) }}</p>
              </div>
              <p class="max-w-full text-right text-xl font-bold tracking-tight text-primary-700 tabular-nums sm:text-2xl [overflow-wrap:anywhere]">฿{{ money(order.total_amount_thb) }}</p>
            </div>

            <div class="mt-4 flex flex-col gap-2 border-t border-gray-100 pt-3 sm:flex-row sm:items-center">
              <div class="flex min-w-0 flex-1 flex-wrap gap-2">
                <button
                  v-if="order.status === 'pending_payment'"
                  type="button"
                  class="min-h-[44px] min-w-0 flex-1 rounded-xl bg-primary-600 px-4 py-2 text-sm font-semibold leading-snug text-white shadow-sm touch-manipulation hover:bg-primary-700 sm:flex-none"
                  @click.prevent.stop="openPayForOrder(order)"
                >
                  {{ t('orders.goPay') }}
                </button>
                <!-- 再来一单：合作方是定期补货，上次订的货往往还是那些 -->
                <button
                  type="button"
                  :disabled="reorderingId === order.id"
                  class="min-h-[44px] min-w-0 flex-1 rounded-xl border border-primary-200 bg-white px-4 py-2 text-sm font-semibold leading-snug text-primary-700 touch-manipulation hover:bg-primary-50 disabled:opacity-50 sm:flex-none"
                  @click.prevent.stop="reorder(order)"
                >
                  {{ reorderingId === order.id ? t('orders.reordering') : t('orders.reorder') }}
                </button>
              </div>
              <span class="inline-flex min-h-[44px] w-full shrink-0 items-center justify-center gap-1.5 rounded-xl border border-primary-200 bg-white px-4 py-2 text-sm font-semibold text-primary-700 sm:ml-auto sm:w-auto">
                <span class="group-open:hidden">{{ t('orders.viewDetails') }}</span>
                <span class="hidden group-open:inline">{{ t('orders.hideDetails') }}</span>
                <ChevronDownIcon class="h-4 w-4 shrink-0 transition-transform duration-200 group-open:rotate-180" aria-hidden="true" />
              </span>
            </div>
          </summary>
          <div class="border-t border-gray-100 bg-gray-50/70 px-3 py-4 sm:px-4">
            <div v-if="order.delivery_address || order.notes" class="mb-3 space-y-2 rounded-xl border border-gray-100 bg-white px-3.5 py-3">
              <!--
                备注（第 46 轮）：合作方下单时写的备注，**两端都看不见**
                （管理端没有这列、这边也没显示）→ 备注等于没写。
              -->
              <p v-if="order.delivery_address" class="whitespace-pre-wrap text-xs leading-relaxed text-gray-600 [overflow-wrap:anywhere]">
                <span class="font-semibold text-gray-700">{{ t('orders.delivery') }}：</span>{{ order.delivery_address }}
              </p>
              <p v-if="order.notes" class="whitespace-pre-wrap text-xs leading-relaxed text-gray-600 [overflow-wrap:anywhere]">
                <span class="font-semibold text-gray-700">{{ t('orders.notes') }}：</span>{{ order.notes }}
              </p>
            </div>
            <ul class="divide-y divide-gray-100 overflow-hidden rounded-xl bg-white ring-1 ring-gray-200/70">
              <li v-for="it in order.items || []" :key="it.id" class="flex gap-3 p-3 text-sm sm:p-4">
                <div class="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-gray-100 ring-1 ring-gray-100">
                  <img
                    v-if="itemImg(it)"
                    :src="itemImg(it)"
                    :srcset="imageSrcSet(itemImg(it))"
                    alt=""
                    class="h-full w-full object-cover"
                    loading="lazy"
                  />
                </div>
                <div class="flex min-w-0 flex-1 flex-col gap-2 xs:flex-row xs:justify-between">
                  <div class="min-w-0 flex-1">
                    <p class="line-clamp-2 font-medium leading-snug text-gray-900 [overflow-wrap:anywhere]">
                      {{ it.product_name_snapshot || `${t('orders.unnamedProduct')} #${it.product_id}` }}
                    </p>
                    <p class="mt-1 text-xs text-gray-500">{{ t('orders.sku') }} {{ it.product_id }}</p>
                  </div>
                  <div class="shrink-0 text-left leading-relaxed text-gray-700 xs:text-right">
                    <p class="[overflow-wrap:anywhere]">
                      × {{ it.quantity }} · ฿{{ money(it.unit_price_thb) }}{{ t('orders.unit') }}
                    </p>
                    <p class="font-semibold text-gray-900 [overflow-wrap:anywhere]">{{ t('orders.subtotal') }} ฿{{ money(it.line_total_thb) }}</p>
                  </div>
                </div>
              </li>
              <li v-if="!(order.items && order.items.length)" class="p-6 text-center text-sm text-gray-400">
                {{ t('orders.noItems') }}
              </li>
            </ul>
          </div>
        </details>
      </li>
    </ul>

    <div
      v-if="rows.length && hasMore"
      ref="sentinelRef"
      data-testid="partner-order-sentinel"
      class="flex min-h-[52px] justify-center px-3 py-4"
      aria-live="polite"
    >
      <span v-if="loadingMore" class="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-sm font-medium text-gray-500" role="status">
        <span class="h-4 w-4 animate-spin rounded-full border-2 border-primary-200 border-t-primary-600" aria-hidden="true" />
        {{ t('orders.loadingMore') }}
      </span>
      <button
        v-else
        type="button"
        data-testid="partner-load-more"
        class="min-h-[44px] w-full max-w-xs rounded-xl border border-primary-200 bg-white px-5 py-2.5 text-sm font-semibold text-primary-700 shadow-sm touch-manipulation hover:border-primary-300 hover:bg-primary-50"
        @click="loadNextPage"
      >
        {{ t('orders.loadMore') }}
      </button>
    </div>
    <div v-else-if="rows.length && !hasMore" class="text-center py-3 text-xs text-gray-400">
      {{ t('orders.allLoaded') }}
    </div>

    <PartnerOnlinePayModal
      v-model="payModalOpen"
      :total-thb="payModalThb"
      :qr-path="payQRPath || ''"
      :exchange-rate-usd="payExchangeUsd"
      :confirming="payConfirming"
      @cancel="closePayModalOnly"
      @confirm="confirmPartnerOrderPay"
      @qr-error="onPayQrError"
    />
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronDownIcon, ClipboardDocumentListIcon } from '@heroicons/vue/24/outline'
import config from '../../config/index.js'
import { loadPublicConfig } from '../../utils/publicConfig.js'
import { usePartnerStore } from '../stores/partner.js'
import { useToast } from '../composables/useToast.js'
import { imageSrcSet } from '../../utils/imageVariants.js'
import PartnerOnlinePayModal from '../components/PartnerOnlinePayModal.vue'

const PAGE_SIZE = 5

const { t, locale } = useI18n()
const partnerStore = usePartnerStore()
const toast = useToast()

const loading = ref(false)
const loadingMore = ref(false)
const rows = ref([])

/**
 * 再来一单：把历史订单里的商品按原数量加回订货清单。
 *
 * 合作方是**定期补货**，上次订的货往往还是那些 ——
 * 每次重新挑一遍费时又容易漏。这是刚需，不是锦上添花。
 *
 * 注意要用**当前**的价与库存（订单里的是下单那会儿的快照），
 * 所以按 id 回查商品（?ids=1,2,3），而不是直接用订单里的旧数据。
 */
const reorderingId = ref(null)

async function reorder (order) {
  if (reorderingId.value !== null) return
  const items = (order.items || []).filter(it => it.product_id)
  if (!items.length) {
    toast.error(t('orders.reorderNoItems'))
    return
  }
  reorderingId.value = order.id
  try {
    const ids = [...new Set(items.map(it => it.product_id))]
    const res = await partnerStore.api(`/products?ids=${ids.join(',')}&pageSize=100`)
    /**
     * ⚠️ `partnerStore.api()` 返回的是 **fetch 的 Response 对象**（不是解析后的 JSON）——
     * 所以必须先 `await res.json()`，再从 `data.products` 取。
     *
     * 之前这里写的是 `res?.data?.data?.products`（照抄门户的 axios 写法），
     * 而 Response 上没有 `.data` → products 恒为 [] → **「再来一单」100% 失效**，
     * 每次都弹「无法重新下单」。
     */
    const json = await res.json()
    const products = json?.data?.products || []
    const byId = new Map(products.map(p => [Number(p.id), p]))

    let added = 0
    let skipped = 0
    for (const it of items) {
      const product = byId.get(Number(it.product_id))
      if (!product) { skipped++; continue }
      let qty = Math.max(1, Number(it.quantity) || 1)
      const stock = Number(product.stock)
      if (Number.isFinite(stock) && stock > 0 && qty > stock) { skipped++; continue }

      // 起订量可能变过（上次订 10 件，现在 MOQ 提到 50）→ 向上取到合法数量
      const unit = Math.max(1, Number(product.moq_unit) || 1)
      const mult = Math.max(1, Number(product.moq_multiplier) || 1)
      if (qty < unit) qty = unit
      else if ((qty - unit) % mult !== 0) qty = unit + Math.ceil((qty - unit) / mult) * mult

      const r = partnerStore.addToCart(product, qty)
      if (r?.ok === false) {
        skipped++   // 超过 3 个 SKU / 数量不合规等
      } else {
        added++
      }
    }
    if (added > 0) {
      toast.success(t('orders.reorderDone', { added, skipped }))
    } else {
      toast.error(t('orders.reorderFailed'))
    }
  } catch (e) {
    console.error('再来一单失败', e)
    toast.error(t('orders.reorderFailed'))
  } finally {
    reorderingId.value = null
  }
}
const page = ref(1)
const total = ref(0)
const filterFrom = ref('')
const filterTo = ref('')
/** 状态筛选（合作方订单的全部合法状态） */
const filterStatus = ref('')
const PARTNER_STATUSES = ['pending_payment', 'submitted', 'processing', 'shipped', 'settled', 'cancelled']
const sentinelRef = ref(null)

const payModalOpen = ref(false)
const payModalOrderId = ref(null)
const payModalThb = ref(0)
const payQRPath = ref(null)
const payExchangeUsd = ref(0)
const payConfirming = ref(false)

let io = null
let ioCooldown = false

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / PAGE_SIZE)))
const hasMore = computed(() => page.value < totalPages.value)

function pad2 (n) {
  return String(n).padStart(2, '0')
}

/** 与服务端默认一致：UTC 日历日，同日向前推 3 个自然月 */
function defaultUtcRangeStrings () {
  const now = new Date()
  const y = now.getUTCFullYear()
  const m = now.getUTCMonth()
  const d = now.getUTCDate()
  const fromDate = new Date(Date.UTC(y, m - 3, d))
  return {
    from: `${fromDate.getUTCFullYear()}-${pad2(fromDate.getUTCMonth() + 1)}-${pad2(fromDate.getUTCDate())}`,
    to: `${y}-${pad2(m + 1)}-${pad2(d)}`
  }
}

function money (v) {
  const n = parseFloat(v)
  return Number.isFinite(n) ? n.toFixed(2) : '0.00'
}

function itemImg (it) {
  const p = it.product_image_snapshot
  if (!p) return ''
  return config.buildStaticUrl(p)
}

function formatDt (raw) {
  if (!raw) return '—'
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return String(raw)
  try {
    return new Intl.DateTimeFormat(locale.value === 'th-TH' ? 'th-TH' : locale.value === 'en-US' ? 'en-GB' : 'zh-CN', {
      dateStyle: 'short',
      timeStyle: 'short'
    }).format(d)
  } catch {
    return d.toLocaleString()
  }
}

function statusClass (status) {
  const map = {
    pending_payment: 'bg-yellow-100 text-yellow-900',
    submitted: 'bg-amber-100 text-amber-800',
    processing: 'bg-blue-100 text-blue-800',
    shipped: 'bg-indigo-100 text-indigo-800',
    settled: 'bg-emerald-100 text-emerald-800',
    cancelled: 'bg-gray-200 text-gray-700'
  }
  return map[status] || 'bg-gray-100 text-gray-700'
}

function statusLabel (status) {
  const key = `orders.status.${status}`
  const s = t(key)
  return s === key ? String(status || '—') : s
}

async function loadPublicPaymentConfigPay () {
  // 共享缓存：30s 内重复打开支付弹窗不再请求
  const data = await loadPublicConfig()
  if (data) {
    payQRPath.value = data.payment_qrcode
    payExchangeUsd.value =
      parseFloat(data.exchange_rate ?? data.exchange_rates?.USD ?? '0') || 0
  }
}

function onPayQrError () {
  payQRPath.value = null
}

function openPayForOrder (order) {
  payModalOrderId.value = order.id
  const thb = parseFloat(order.total_amount_thb)
  payModalThb.value = Number.isFinite(thb) ? thb : 0
  loadPublicPaymentConfigPay()
  payModalOpen.value = true
}

function closePayModalOnly () {
  payModalOpen.value = false
}

async function confirmPartnerOrderPay () {
  const oid = payModalOrderId.value
  if (!oid) return
  payConfirming.value = true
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
    payModalOpen.value = false
    payModalOrderId.value = null
    toast.success(t('payment.complete'))
    await loadFirstPage()
  } catch (err) {
    console.error('[partner-orders] confirm payment failed:', err)
    toast.error(t('common.error'))
  } finally {
    payConfirming.value = false
  }
}

function disconnectIo () {
  if (io) {
    io.disconnect()
    io = null
  }
}

function setupIo () {
  disconnectIo()
  const el = sentinelRef.value
  // 老 WebView 没有 IntersectionObserver 时，保留可见的「加载更多」按钮兜底。
  if (!el || typeof IntersectionObserver === 'undefined') return
  io = new IntersectionObserver(
    (entries) => {
      const hit = entries.some((e) => e.isIntersecting)
      if (!hit || ioCooldown) return
      if (!hasMore.value || loading.value || loadingMore.value) return
      ioCooldown = true
      loadNextPage().finally(() => {
        setTimeout(() => {
          ioCooldown = false
        }, 200)
      })
    },
    { root: null, rootMargin: '160px', threshold: 0 }
  )
  io.observe(el)
}

/**
 * 请求序号守卫 + 筛选快照校验：
 * 无限滚动加载第 2 页时改日期筛选，第 2 页（旧筛选）后到会被 concat 到
 * 新筛选的第 1 页里，列表出现不属于当前筛选的订单。
 */
let orderLoadSeq = 0

/**
 * @returns {Promise<'success'|'failed'|'stale'>}
 * 只有当前请求的真实网络失败才允许调用方回滚页码；过期响应不能改新会话状态。
 */
async function fetchOrders (append) {
  if (!filterFrom.value || !filterTo.value) {
    const d = defaultUtcRangeStrings()
    filterFrom.value = d.from
    filterTo.value = d.to
  }

  if (append) loadingMore.value = true
  else loading.value = true

  // 快照本次请求的筛选条件与页码，响应回来后校验一致才允许写入
  const reqSeq = ++orderLoadSeq
  const reqFrom = filterFrom.value
  const reqTo = filterTo.value
  const reqPage = page.value
  const reqStatus = filterStatus.value

  try {
    const q = new URLSearchParams({
      page: String(reqPage),
      pageSize: String(PAGE_SIZE),
      from: reqFrom,
      to: reqTo
    })
    if (reqStatus) q.set('status', reqStatus)
    const res = await partnerStore.api(`/orders?${q}`)
    const json = await res.json()
    // 先判过期，再处理 success：旧失败也不能清空新列表或弹过时错误。
    if (reqSeq !== orderLoadSeq) return 'stale'
    if (filterFrom.value !== reqFrom || filterTo.value !== reqTo) return 'stale'
    if (filterStatus.value !== reqStatus) return 'stale'
    if (!json.success) {
      toast.error(json.message || t('common.error'))
      if (!append) {
        rows.value = []
        total.value = 0
      }
      return 'failed'
    }
    const list = json.data.orders || []
    total.value = json.data.pagination?.total ?? 0
    if (append) rows.value = rows.value.concat(list)
    else rows.value = list
    return 'success'
  } catch {
    if (reqSeq !== orderLoadSeq) return 'stale'
    toast.error(t('common.error'))
    if (!append) {
      rows.value = []
      total.value = 0
    }
    return 'failed'
  } finally {
    if (reqSeq === orderLoadSeq) {
      if (append) loadingMore.value = false
      else loading.value = false
      await nextTick()
      setupIo()
    }
  }
}

async function loadFirstPage () {
  page.value = 1
  // 新首页取代任何在途追加；旧追加的 finally 不得再动新会话的 loading 状态。
  loadingMore.value = false
  await fetchOrders(false)
  await nextTick()
  await fillShortViewport()
}

async function loadNextPage () {
  if (!hasMore.value || loading.value || loadingMore.value) return
  const targetPage = page.value + 1
  page.value = targetPage
  /**
   * 只有当前请求真实失败才回滚；stale 表示支付成功/筛选刷新已开启新会话，
   * 此时把新首页 page=1 减成 0 会让下次重复追加第一页（第 147 轮竞态）。
   */
  const status = await fetchOrders(true)
  if (status === 'failed' && page.value === targetPage) page.value = targetPage - 1
  if (status === 'stale') return
  await nextTick()
  await fillShortViewport()
}

/** 首屏项少、哨兵已在视口内时连拉几页，避免必须微动才翻页 */
async function fillShortViewport () {
  let guard = 0
  while (guard++ < 12 && hasMore.value && !loading.value && !loadingMore.value) {
    const el = sentinelRef.value
    if (!el) break
    const r = el.getBoundingClientRect()
    if (r.top > window.innerHeight + 200) break
    const targetPage = page.value + 1
    page.value = targetPage
    const status = await fetchOrders(true)
    if (status === 'stale') break
    if (status === 'failed') {
      if (page.value === targetPage) page.value = targetPage - 1
      break
    }
    await nextTick()
  }
}

function applyFilters () {
  if (!filterFrom.value || !filterTo.value) {
    toast.warning(t('orders.dateRequired'))
    return
  }
  loadFirstPage()
}

function refreshSameRange () {
  loadFirstPage()
}

function resetFilters () {
  const d = defaultUtcRangeStrings()
  filterFrom.value = d.from
  filterTo.value = d.to
  filterStatus.value = ''
  loadFirstPage()
}

onMounted(async () => {
  const d = defaultUtcRangeStrings()
  filterFrom.value = d.from
  filterTo.value = d.to
  await loadFirstPage()
})

onUnmounted(() => {
  disconnectIo()
})
</script>
