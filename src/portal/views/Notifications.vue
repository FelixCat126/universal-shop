<template>
  <div class="notifications-page min-h-screen bg-slate-50">
    <div class="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-8">
    <!-- 标题区 -->
    <div class="notifications-header mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_6px_24px_rgba(15,23,42,0.04)] sm:p-5">
      <h1 class="text-xl font-bold tracking-tight text-slate-950 sm:text-2xl">{{ t('notifications.title') }}</h1>
      <div class="flex items-center gap-2">
        <button
          type="button"
          data-testid="notifications-mark-all-read"
          :disabled="unread === 0"
          class="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400 disabled:opacity-60 sm:text-sm"
          @click="markAllRead"
        >
          {{ t('notifications.markAllRead') }}
        </button>
      </div>
    </div>

    <!-- 未读提示 -->
    <p v-if="unread > 0" class="notifications-unread-summary mb-4 inline-flex rounded-full bg-blue-50 px-3 py-1.5 text-sm font-medium text-blue-800 ring-1 ring-inset ring-blue-100" role="status">
      {{ t('notifications.unreadCount', { count: unread }) }}
    </p>

    <!-- 列表 -->
    <div v-if="loading" class="rounded-2xl border border-slate-200 bg-white py-16 text-center text-slate-500" aria-busy="true">
      {{ t('common.loading') }}
    </div>

    <div
      v-else-if="rows.length === 0"
      class="notifications-empty rounded-2xl border border-slate-200 bg-white px-5 py-16 text-center shadow-[0_6px_24px_rgba(15,23,42,0.035)]"
    >
      <div class="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
        <BellIcon class="h-7 w-7" aria-hidden="true" />
      </div>
      <p class="text-sm font-medium text-slate-600">{{ t('notifications.empty') }}</p>
    </div>

    <ul v-else class="space-y-3">
      <li
        v-for="n in rows"
        :key="n.id"
        class="notification-card relative overflow-hidden rounded-2xl border bg-white p-4 pl-5 shadow-[0_4px_20px_rgba(15,23,42,0.035)] transition-[border-color,box-shadow] sm:p-5 sm:pl-6"
        :class="n.is_read ? 'notification-card--read border-slate-200' : 'notification-card--unread border-blue-200 bg-blue-50/60 shadow-[0_6px_24px_rgba(37,99,235,0.07)]'"
        :data-read="n.is_read ? 'true' : 'false'"
      >
        <div class="flex items-start gap-3">
          <span
            class="notification-status-dot mt-2 h-2.5 w-2.5 shrink-0 rounded-full ring-4"
            :class="n.is_read ? 'bg-slate-300 ring-slate-100' : 'bg-blue-600 ring-blue-100'"
            aria-hidden="true"
          />
          <div class="min-w-0 flex-1">
            <p
              class="notification-title break-words text-sm leading-6 sm:text-base"
              :class="n.is_read ? 'font-medium text-slate-700' : 'font-semibold text-slate-950'"
            >
              {{ contentOf(n).title }}
            </p>
            <p
              v-if="contentOf(n).body"
              class="notification-body mt-1.5 break-words text-xs leading-relaxed sm:text-sm"
              :class="n.is_read ? 'text-slate-500' : 'text-slate-700'"
            >
              {{ contentOf(n).body }}
            </p>
            <div class="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <time class="notification-time text-xs leading-6 text-slate-500" :datetime="n.created_at">
                {{ formatTime(n.created_at) }}
              </time>
              <button
                v-if="n.link && !n.is_read"
                type="button"
                class="notification-detail-link -my-1 inline-flex min-h-[44px] items-center rounded-lg px-2 text-sm font-semibold text-blue-700 underline decoration-blue-300 underline-offset-4 transition-colors hover:bg-blue-100/70 hover:text-blue-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                @click="open(n)"
              >{{ t('notifications.viewDetail') }}</button>
            </div>
          </div>
        </div>
      </li>
    </ul>

    <!--
      分页：门户端**不用 Element Plus**（三端里只有 admin 用了它）——
      这里如果写 <el-pagination>，组件未注册 → 渲染抛错 → 整个门户崩进兜底遮罩。
      所以用原生按钮。
    -->
    <div v-if="total > pageSize" class="mt-4 flex items-center justify-center gap-3">
      <button
        type="button"
        class="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40"
        :disabled="page <= 1"
        @click="goToPage(page - 1)"
      >
        {{ t('common.previous') }}
      </button>
      <span class="text-sm text-gray-600">{{ page }} / {{ totalPages }}</span>
      <button
        type="button"
        class="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40"
        :disabled="page >= totalPages"
        @click="goToPage(page + 1)"
      >
        {{ t('common.next') }}
      </button>
    </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import { BellIcon } from '@heroicons/vue/24/outline'
import { notificationAPI } from '../api/notifications.js'
import { formatAmountWithSymbol } from '../../shared/money.js'

const router = useRouter()
const { t, locale } = useI18n()

const rows = ref([])
const loading = ref(false)
const unread = ref(0)
const page = ref(1)
const pageSize = 20
const total = ref(0)

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize)))

const goToPage = (p) => {
  if (p < 1 || p > totalPages.value) return
  const prevPage = page.value
  page.value = p
  load(p, prevPage)
}

/**
 * 把通知渲染成文案。
 *
 * 为什么在前端渲染（而不是后端存字符串）：
 * 后端**没有 i18n 框架**，存字符串会导致通知只有一种语言 ——
 * 泰国用户会收到中文通知。所以后端只存结构化数据（type + data），
 * 这里按当前 locale 渲染。
 */
function contentOf (n) {
  const d = n.data || {}
  switch (n.type) {
  case 'order_status': {
    const statusKey = `notifications.orderStatus.${d.status}`
    const title = t(statusKey, {
      order_no: d.order_no || '',
      amount: d.amount != null ? formatAmountWithSymbol(d.amount, '฿') : ''
    })
    const body = d.tracking_number
      ? t('notifications.orderStatus.tracking', { tracking: d.tracking_number })
      : ''
    return { title, body }
  }
  case 'after_sale': {
    const statusKey = `notifications.afterSale.${d.status}`
    return {
      title: t(statusKey, { order_no: d.order_no || '' }),
      body: t('notifications.afterSale.hint')
    }
  }
  case 'points': {
    const delta = Number(d.delta) || 0
    return {
      title: t('notifications.points.title', { points: Math.abs(delta) }),
      body: t('notifications.points.hint')
    }
  }
  case 'coupon': {
    return {
      title: t('notifications.coupon.title', { name: d.template_name || '' }),
      body: t('notifications.coupon.hint')
    }
  }
  case 'payment': {
    return {
      title: t('notifications.payment.title', { order_no: d.order_no || '' }),
      body: t('notifications.payment.hint')
    }
  }
  default:
    return { title: t('notifications.system.title'), body: d.message || '' }
  }
}

const formatTime = (v) => {
  if (!v) return '-'
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return String(v)
  // 按界面语言格式化（而不是跟随浏览器语言）
  const loc = locale.value === 'th-TH' ? 'th-TH' : (locale.value === 'en-US' ? 'en-GB' : 'zh-CN')
  try {
    return new Intl.DateTimeFormat(loc, {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit'
    }).format(d)
  } catch {
    return d.toLocaleString()
  }
}

let loadSeq = 0
const markingAll = ref(false)

function notifyUnreadRefresh () {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('app:unread-count-refresh'))
  }
}

async function load (targetPage = page.value, fallbackPage = page.value) {
  const seq = ++loadSeq
  const reqPage = targetPage
  page.value = targetPage
  loading.value = true
  try {
    const res = await notificationAPI.list({ page: reqPage, pageSize })
    if (seq !== loadSeq) return
    const data = res.data?.data || {}
    rows.value = Array.isArray(data.notifications) ? data.notifications : []
    total.value = Number(data.total) || 0
  } catch (e) {
    if (seq !== loadSeq) return
    // 当前页加载失败：回滚页码，避免页码与列表内容错位
    if (page.value === reqPage) page.value = fallbackPage
    ElMessage.error(e?.response?.data?.message || t('notifications.loadFailed'))
  } finally {
    if (seq === loadSeq) loading.value = false
  }
  if (seq === loadSeq) await loadUnread()
}

async function loadUnread () {
  try {
    const res = await notificationAPI.unreadCount()
    unread.value = Number(res.data?.data?.unread) || 0
  } catch {
    unread.value = 0
  }
}

async function markAllRead () {
  if (unread.value === 0 || markingAll.value) return
  markingAll.value = true
  try {
    await notificationAPI.markAllRead()
    notifyUnreadRefresh() // 顶栏角标立即刷新，不等 60s 轮询
    await load()
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || t('notifications.markAllReadFailed'))
  } finally {
    markingAll.value = false
  }
}

/** 点"查看详情"：标记已读 + 跳到订单/售后页 */
async function open (n) {
  try {
    await notificationAPI.markRead(n.id)
    notifyUnreadRefresh() // 单条已读同样立即刷新顶栏角标
  } catch {
    // 标记失败不阻断跳转
  }
  if (n.link) {
    // 新数据存 vue-router 内部路径；存量数据可能带 base 路径 /portal，最多剥离一次。
    router.push(n.link.replace(/^\/portal(?=\/|$)/, '') || '/')
  } else {
    await load()
  }
}

onMounted(load)
</script>

<style scoped>
.notification-card--unread::before {
  position: absolute;
  inset: 0 auto 0 0;
  width: 3px;
  background: #2563eb;
  content: '';
}

.notification-card--read {
  box-shadow: 0 2px 12px rgb(15 23 42 / 0.025);
}

.notification-time {
  font-variant-numeric: tabular-nums;
}
</style>
