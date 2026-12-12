<template>
  <div class="partner-orders-mgmt">
    <el-card>
      <el-form :inline="true" class="filters">
        <el-form-item :label="t('partnerOrdersMgmt.filterPartner')">
          <el-input
            v-model.trim="filters.partner_keyword"
            clearable
            :placeholder="t('partnerOrdersMgmt.filterPartnerPlaceholder')"
            style="width: 220px"
          />
        </el-form-item>
        <el-form-item :label="t('partnerOrdersMgmt.filterStatus')">
          <el-select
            v-model="filters.status"
            clearable
            style="width: 180px"
            :placeholder="t('partnerOrdersMgmt.filterStatusPlaceholder')"
          >
            <el-option v-for="s in statusOptions" :key="s" :label="partnerOrderStatusLabel(s)" :value="s" />
          </el-select>
        </el-form-item>
        <el-form-item :label="t('partnerOrdersMgmt.dateFrom')">
          <el-date-picker v-model="filters.from" type="date" value-format="YYYY-MM-DD" />
        </el-form-item>
        <el-form-item :label="t('partnerOrdersMgmt.dateTo')">
          <el-date-picker v-model="filters.to" type="date" value-format="YYYY-MM-DD" />
        </el-form-item>
        <el-form-item>
          <el-button type="primary" @click="search">{{ t('partnerOrdersMgmt.search') }}</el-button>
          <el-button @click="resetFilters">{{ t('partnerOrdersMgmt.reset') }}</el-button>
          <!-- 格式：xlsx 给人看；csv 给财务对账/ERP 导入（批发一次几百单，csv 又小又快） -->
          <el-select v-model="exportFormat" style="width: 130px">
            <el-option :label="t('exportTasks.formatXlsx')" value="xlsx" />
            <el-option :label="t('exportTasks.formatCsv')" value="csv" />
          </el-select>
          <el-button type="success" :loading="exporting" @click="exportXlsx">{{ t('partnerOrdersMgmt.export') }}</el-button>
        </el-form-item>
      </el-form>
    </el-card>

    <el-card style="margin-top: 16px">
      <el-table v-loading="loading" :aria-busy="loading" :data="orders" stripe border style="width: 100%" :empty-text="t('common.noData')">
        <el-table-column type="expand">
          <template #default="{ row }">
            <el-table :data="row.items || []" size="small" border style="margin: 8px 24px;">
              <el-table-column :label="t('partnerOrdersMgmt.productImage')" width="72" align="center">
                <template #default="{ row: it }">
                  <el-image
                    v-if="itemImg(it)"
                    :src="itemImg(it)"
                    fit="cover"
                    style="width: 48px; height: 48px; border-radius: 4px"
                    :preview-src-list="[itemImg(it)]"
                    preview-teleported
                  />
                  <span v-else class="text-gray-400">—</span>
                </template>
              </el-table-column>
              <el-table-column prop="product_id" :label="t('partnerOrdersMgmt.sku')" width="90" />
              <el-table-column prop="product_name_snapshot" :label="t('partnerOrdersMgmt.snapshotName')" min-width="160" />
              <el-table-column prop="quantity" :label="t('partnerOrdersMgmt.qty')" width="80" />
              <el-table-column prop="unit_price_thb" :label="t('partnerOrdersMgmt.unitPrice')" />
              <el-table-column prop="line_total_thb" :label="t('partnerOrdersMgmt.lineTotal')" />
            </el-table>
          </template>
        </el-table-column>
                <!--
          付款时间（第 46 轮）：运营之前**看不到**合作方什么时候确认付款
          （字段在库里、接口也返回了，只是表格没这一列）→ 催款、核对全靠问。
        -->
        <el-table-column :label="t('partnerOrdersMgmt.paidAt')" width="170">
          <template #default="{ row }">
            <span v-if="row.online_paid_at">{{ formatTime(row.online_paid_at) }}</span>
            <span v-else class="text-xs text-gray-400">-</span>
          </template>
        </el-table-column>
        <!-- 备注（第 46 轮）：合作方下单写的备注两端都看不见（只在导出里有） -->
        <el-table-column prop="notes" :label="t('partnerOrdersMgmt.notes')" min-width="160" show-overflow-tooltip />
<el-table-column prop="order_no" :label="t('partnerOrdersMgmt.orderNo')" width="130" />
        <el-table-column :label="t('partnerOrdersMgmt.partner')" width="110">
          <template #default="{ row }">{{ row.partner?.login }} {{ row.partner?.display_name ? `（${row.partner.display_name}）` : '' }}</template>
        </el-table-column>
        <el-table-column prop="total_amount_thb" :label="t('partnerOrdersMgmt.totalThb')" width="100">
          <template #default="{ row }">{{ formatTotalThb(row.total_amount_thb) }}</template>
        </el-table-column>
        <el-table-column prop="status" :label="t('partnerOrdersMgmt.status')" width="105">
          <template #default="{ row }">
            <div class="partner-order-status-cell">
              <el-select
                :model-value="row.status"
                size="small"
                placement="bottom-end"
                :teleported="true"
                :fit-input-width="false"
                popper-class="partner-order-status-popper"
                :disabled="isTerminalStatus(row.status)"
                @change="(v) => onStatusChange(row, v)"
              >
                <el-option v-for="s in statusOptionsFor(row.status)" :key="s" :label="partnerOrderStatusLabel(s)" :value="s" />
              </el-select>
            </div>
          </template>
        </el-table-column>
        <el-table-column prop="contact_name" :label="t('partnerOrdersMgmt.contactName')" width="90" />
        <el-table-column prop="contact_phone" :label="t('partnerOrdersMgmt.contactPhone')" width="140" show-overflow-tooltip>
          <template #default="{ row }">
            <span>{{ displayPartnerPhone(row) }}</span>
          </template>
        </el-table-column>
        <el-table-column :label="t('partnerOrdersMgmt.address')" width="150" show-overflow-tooltip>
          <template #default="{ row }">
            <span class="address-cell-oneline">{{ row.delivery_address || '—' }}</span>
          </template>
        </el-table-column>
        <el-table-column prop="created_at" :label="t('partnerOrdersMgmt.createdAt')" width="120">
          <template #default="{ row }">
            {{ formatCreatedAt(row.created_at) }}
          </template>
        </el-table-column>
      </el-table>
      <div class="pager">
        <el-pagination
          v-model:current-page="pagination.page"
          v-model:page-size="pagination.pageSize"
          :total="pagination.total"
          :page-count="pagination.totalPages"
          layout="total, prev, pager, next, jumper"
          @current-change="loadOrders"
          @size-change="onSizeChange"
        />
      </div>
    </el-card>
  </div>
</template>

<script setup>
import { reactive, ref, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import 'element-plus/es/components/message/style/css'
import config from '../../config/index.js'
import { useAdminStore } from '../stores/admin.js'

const { t, locale } = useI18n()

/** 时间格式化（与管理端其它页面一致：按当前语言显示） */
const formatTime = (dateString) => {
  if (!dateString) return '-'
  const d = new Date(dateString)
  if (Number.isNaN(d.getTime())) return String(dateString)
  return d.toLocaleString(locale.value)
}
const adminStore = useAdminStore()

const statusOptions = ['pending_payment', 'submitted', 'processing', 'shipped', 'settled', 'cancelled']

// 合作方订单状态机（与服务端 partnerAdminController 保持一致）：settled / cancelled 为终态
const STATUS_TRANSITIONS = {
  pending_payment: ['submitted', 'cancelled'],
  submitted: ['processing', 'cancelled'],
  processing: ['shipped', 'cancelled'],
  shipped: ['settled'],
  settled: [],
  cancelled: []
}

/** 每行可选状态：当前状态 + 合法目标状态（保留当前状态避免 el-select 显示异常） */
function statusOptionsFor (status) {
  const targets = STATUS_TRANSITIONS[status] || []
  return [status, ...targets]
}

/** 终态不可再改，禁用编辑入口 */
function isTerminalStatus (status) {
  return (STATUS_TRANSITIONS[status] || []).length === 0
}

const loading = ref(false)
const exporting = ref(false)
/** 导出格式：xlsx（默认）/ csv（财务对账） */
const exportFormat = ref('xlsx')
const orders = ref([])
const filters = reactive({
  partner_keyword: '',
  status: '',
  from: '',
  to: ''
})
const pagination = reactive({
  page: 1,
  pageSize: 20,
  total: 0,
  totalPages: 1
})

function buildQuery () {
  const q = new URLSearchParams({
    page: String(pagination.page),
    pageSize: String(pagination.pageSize)
  })
  const kw = String(filters.partner_keyword || '').trim()
  if (kw) q.set('partner_keyword', kw)
  if (filters.status) q.set('status', filters.status)
  if (filters.from) q.set('from', filters.from)
  if (filters.to) q.set('to', filters.to)
  return q.toString()
}

/**
 * 请求序号守卫：改筛选后立刻点分页会并发发起多个请求，
 * 旧响应后到会覆盖新结果 → 表格内容与分页器页码对不上。
 */
let partnerOrderLoadSeq = 0

async function loadOrders () {
  const seq = ++partnerOrderLoadSeq
  loading.value = true
  // 筛选/翻页时先清空旧行（第 86 轮 · M6）：
  // 旧行留着 → 运营以为那是新筛选的结果，据此改状态/删除 → **改错行**
  orders.value = []
  pagination.total = 0
  try {
    const res = await adminStore.apiRequest(`/api/admin/partner-orders?${buildQuery()}`)
    const json = await res.json()
    if (seq !== partnerOrderLoadSeq) return   // 已有更新的请求在途，丢弃过期响应
    if (json.success) {
      orders.value = json.data.orders || []
      pagination.total = json.data.pagination?.total ?? 0
      pagination.totalPages = json.data.pagination?.totalPages ?? 1
    } else {
      if (seq !== partnerOrderLoadSeq) return
      if (import.meta.env.DEV && json.message) console.warn('[partner-orders]', json.message)
      ElMessage.error(t('partnerOrdersMgmt.loadFailed'))
    }
  } catch {
    ElMessage.error(t('partnerOrdersMgmt.loadFailed'))
  } finally {
    if (seq === partnerOrderLoadSeq) loading.value = false
  }
}

function search () {
  pagination.page = 1
  loadOrders()
}

// 每页条数变更：回到第 1 页再加载，避免高页码超界
function onSizeChange () {
  pagination.page = 1
  loadOrders()
}

function resetFilters () {
  filters.partner_keyword = ''
  filters.status = ''
  filters.from = ''
  filters.to = ''
  pagination.page = 1
  loadOrders()
}

async function exportXlsx () {
  exporting.value = true
  try {
    const q = new URLSearchParams()
    const kw = String(filters.partner_keyword || '').trim()
    if (kw) q.set('partner_keyword', kw)
    if (filters.status) q.set('status', filters.status)
    if (filters.from) q.set('from', filters.from)
    if (filters.to) q.set('to', filters.to)
    if (exportFormat.value === 'csv') q.set('format', 'csv')
    const url = `${config.buildApiUrl('/api/admin/partner-orders/export')}?${q.toString()}`
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${adminStore.token}`
      }
    })
    if (!res.ok) {
      ElMessage.error(t('partnerOrdersMgmt.exportFail'))
      return
    }
    const blob = await res.blob()
    const link = document.createElement('a')
    link.href = window.URL.createObjectURL(blob)
    const ext = exportFormat.value === 'csv' ? 'csv' : 'xlsx'
    link.download = `partner_orders_${new Date().toISOString().slice(0, 10)}.${ext}`
    link.click()
    window.URL.revokeObjectURL(link.href)
  } catch {
    ElMessage.error(t('partnerOrdersMgmt.exportFail'))
  } finally {
    exporting.value = false
  }
}

async function onStatusChange (row, status) {
  try {
    const res = await adminStore.apiRequest(`/api/admin/partner-orders/${row.id}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status })
    })
    const json = await res.json()
    if (json.success) {
      row.status = status
      ElMessage.success(t('partnerOrdersMgmt.updateStatusOk'))
    } else {
      if (import.meta.env.DEV && json.message) console.warn('[partner-order-status]', json.message)
      ElMessage.error(t('partnerOrdersMgmt.statusUpdateFailed'))
      loadOrders()
    }
  } catch {
    ElMessage.error(t('partnerOrdersMgmt.statusUpdateFailed'))
    loadOrders()
  }
}

function itemImg (it) {
  const p = it?.product_image_snapshot
  if (!p) return ''
  return config.buildStaticUrl(p)
}

/** 总金额展示：null/非数值兜底为 '—'，避免 NaN */
function formatTotalThb (v) {
  const n = parseFloat(v)
  return Number.isFinite(n) ? n.toFixed(2) : '—'
}

function formatCreatedAt (raw) {
  if (!raw) return '—'
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return '—'
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function escapeRegExp (s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 兼容旧订单：联系电话列曾含「姓名 + 空格 + 号码」 */
function displayPartnerPhone (row) {
  let p = row.contact_phone != null ? String(row.contact_phone).trim() : ''
  if (!p) return '—'
  const name = row.contact_name != null ? String(row.contact_name).trim() : ''
  if (name) {
    p = p.replace(new RegExp(`^${escapeRegExp(name)}\\s+`), '').trim()
  }
  return p || '—'
}

function partnerOrderStatusLabel (code) {
  return t(`partnerOrdersMgmt.orderStatus.${code}`)
}

onMounted(() => {
  loadOrders()
})
</script>

<style scoped>
.pager {
  margin-top: 16px;
  display: flex;
  justify-content: flex-end;
}

.partner-order-status-cell {
  min-width: 0;
  padding-right: 2px;
  box-sizing: border-box;
}

.partner-order-status-cell :deep(.el-select) {
  width: 100%;
  max-width: 100%;
}

/* 地址列单行截断：配合 show-overflow-tooltip 出省略号 + 悬停看全文 */
.address-cell-oneline {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>

<style>
/* teleported dropdown：避免长文案下拉被挤窄 */
.partner-order-status-popper.el-select-dropdown,
.partner-order-status-popper.el-popper {
  min-width: 12rem;
}
</style>
