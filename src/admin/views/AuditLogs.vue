<template>
  <div class="audit-logs">
    <el-card class="filter-card" shadow="never">
      <el-form :model="filters" class="filter-form">
        <el-row :gutter="20">
          <el-col :span="6">
            <el-form-item :label="t('auditLogs.actorType')">
              <el-select
                v-model="filters.actor_type"
                :placeholder="t('auditLogs.allActorTypes')"
                clearable
                style="width: 100%"
                @change="handleFilterChange"
              >
                <el-option
                  v-for="a in AUDIT_ACTOR_TYPES"
                  :key="a"
                  :label="actorTypeText(a)"
                  :value="a"
                />
              </el-select>
            </el-form-item>
          </el-col>

          <el-col :span="6">
            <el-form-item :label="t('auditLogs.event')">
              <el-select
                v-model="filters.event"
                :placeholder="t('auditLogs.allEvents')"
                clearable
                filterable
                style="width: 100%"
                @change="handleFilterChange"
              >
                <el-option
                  v-for="e in AUDIT_EVENTS"
                  :key="e"
                  :label="eventText(e)"
                  :value="e"
                />
              </el-select>
            </el-form-item>
          </el-col>

          <el-col :span="6">
            <el-form-item :label="t('auditLogs.resource')">
              <el-select
                v-model="filters.resource"
                :placeholder="t('auditLogs.allResources')"
                clearable
                filterable
                style="width: 100%"
                @change="handleFilterChange"
              >
                <el-option
                  v-for="r in AUDIT_RESOURCES"
                  :key="r"
                  :label="resourceText(r)"
                  :value="r"
                />
              </el-select>
            </el-form-item>
          </el-col>

          <el-col :span="6">
            <el-form-item :label="t('auditLogs.result')">
              <el-select
                v-model="filters.success"
                :placeholder="t('auditLogs.allResults')"
                clearable
                style="width: 100%"
                @change="handleFilterChange"
              >
                <el-option :label="t('auditLogs.success')" value="true" />
                <el-option :label="t('auditLogs.failed')" value="false" />
              </el-select>
            </el-form-item>
          </el-col>
        </el-row>

        <el-row :gutter="20">
          <el-col :span="6">
            <el-form-item :label="t('auditLogs.actor')">
              <el-input
                v-model="filters.actor"
                :placeholder="t('auditLogs.actorPlaceholder')"
                clearable
                @keyup.enter="handleFilterChange"
              />
            </el-form-item>
          </el-col>

          <el-col :span="6">
            <el-form-item :label="t('auditLogs.ip')">
              <el-input
                v-model="filters.ip"
                :placeholder="t('auditLogs.ipPlaceholder')"
                clearable
                @keyup.enter="handleFilterChange"
              />
            </el-form-item>
          </el-col>

          <el-col :span="12">
            <el-form-item :label="t('auditLogs.dateRange')">
              <el-date-picker
                v-model="dateRange"
                type="daterange"
                value-format="YYYY-MM-DD"
                range-separator="~"
                :start-placeholder="t('common.startDate')"
                :end-placeholder="t('common.endDate')"
                style="width: 100%"
                @change="handleFilterChange"
              />
            </el-form-item>
          </el-col>
        </el-row>

        <div class="filter-actions">
          <el-button type="primary" @click="handleFilterChange" :loading="loading">
            <AppIcon name="refresh" />
            {{ t('common.search') }}
          </el-button>
          <el-button @click="resetFilters">
            <AppIcon name="reset" />
            {{ t('common.reset') }}
          </el-button>
          <!-- 导出（第 98 轮）：口径与列表一致（同一套筛选条件），含 user_agent -->
          <el-button @click="exportCsv" :loading="exporting">
            <AppIcon name="download" />
            {{ t('auditLogs.exportCsv') }}
          </el-button>
        </div>
      </el-form>
    </el-card>

    <el-card class="table-card" shadow="never">
      <template #header>
        <div class="table-header">
          <span class="table-title">{{ t('auditLogs.title') }}</span>
          <span class="table-meta">
            <span class="table-info">{{ t('auditLogs.totalCount', { count: pagination.total }) }}</span>
            <span v-if="timezone" class="table-tz">{{ t('auditLogs.timezoneNote', { tz: timezone }) }}</span>
          </span>
        </div>
      </template>

      <el-table
        :data="logs"
        v-loading="loading"
        :aria-busy="loading"
        border
        stripe
        table-layout="fixed"
        style="width: 100%"
        row-key="id"
        :empty-text="t('common.noData')"
      >
        <el-table-column :label="t('auditLogs.time')" width="170">
          <template #default="{ row }">
            <span class="cell-time">{{ formatTime(row.created_at) }}</span>
          </template>
        </el-table-column>
        <el-table-column :label="t('auditLogs.actor')" min-width="160" show-overflow-tooltip>
          <template #default="{ row }">
            <el-tag :type="actorTagType(row.actor_type)" size="small">
              {{ actorTypeText(row.actor_type) }}
            </el-tag>
            <span class="actor-label">{{ row.actor_label || row.actor_id || '-' }}</span>
          </template>
        </el-table-column>
        <el-table-column :label="t('auditLogs.event')" min-width="200" show-overflow-tooltip>
          <template #default="{ row }">
            {{ eventText(row.event) }}
          </template>
        </el-table-column>
        <el-table-column :label="t('auditLogs.resource')" min-width="110" show-overflow-tooltip>
          <template #default="{ row }">
            <span v-if="row.resource">
              {{ resourceText(row.resource) }}
              <span v-if="row.resource_id" class="resource-id">#{{ row.resource_id }}</span>
            </span>
            <span v-else class="cell-muted">-</span>
          </template>
        </el-table-column>
        <el-table-column :label="t('auditLogs.result')" width="90">
          <template #default="{ row }">
            <el-tag :type="row.success ? 'success' : 'danger'" size="small">
              {{ row.success ? t('auditLogs.success') : t('auditLogs.failed') }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column :label="t('auditLogs.ip')" width="120" show-overflow-tooltip>
          <template #default="{ row }">
            <span class="cell-muted">{{ row.ip_address || '-' }}</span>
          </template>
        </el-table-column>
        <!-- 详情列（第 98 轮）：detail 是审计日志的**内容**（失败原因、订单号、金额都在里面），
           之前这一列根本不存在 —— 审计员只能看到"谁做了什么"，看不到"为什么/涉及哪一单" -->
        <el-table-column :label="t('auditLogs.detail')" min-width="260" show-overflow-tooltip>
          <template #default="{ row }">
            <span :title="detailTitle(row)">{{ detailSummary(row) }}</span>
          </template>
        </el-table-column>
        <el-table-column :label="t('common.actions')" width="110" fixed="right" class-name="col-actions">
          <template #default="{ row }">
            <el-button
              type="primary"
              size="small"
              link
              :disabled="loading"
              @click="showDetail(row)"
            >
              {{ t('auditLogs.viewDetails') }}
            </el-button>
          </template>
        </el-table-column>
      </el-table>

      <div class="pagination-wrapper">
        <el-pagination
          v-model:current-page="pagination.page"
          v-model:page-size="pagination.pageSize"
          :page-sizes="[20, 50, 100]"
          :total="pagination.total"
          :page-count="pagination.totalPages"
          layout="total, sizes, prev, pager, next, jumper"
          @size-change="handleSizeChange"
          @current-change="handleCurrentChange"
        />
      </div>
    </el-card>

    <!-- 详情对话框：完整字段 + detail + UA（UA 列表里裁掉了，取证时按需取） -->
    <el-dialog
      v-model="dialogVisible"
      :title="t('auditLogs.viewDetails')"
      width="60%"
      :close-on-click-modal="false"
    >
      <div v-if="currentLog" v-loading="detailLoading" class="log-detail">
        <el-descriptions :column="2" border>
          <el-descriptions-item :label="t('auditLogs.time')">{{ formatTime(currentLog.created_at) }}</el-descriptions-item>
          <el-descriptions-item :label="t('auditLogs.result')">
            <el-tag :type="currentLog.success ? 'success' : 'danger'" size="small">
              {{ currentLog.success ? t('auditLogs.success') : t('auditLogs.failed') }}
            </el-tag>
          </el-descriptions-item>
          <el-descriptions-item :label="t('auditLogs.actorType')">{{ actorTypeText(currentLog.actor_type) }}</el-descriptions-item>
          <el-descriptions-item :label="t('auditLogs.actor')">{{ currentLog.actor_label || currentLog.actor_id || '-' }}</el-descriptions-item>
          <el-descriptions-item :label="t('auditLogs.event')">{{ eventText(currentLog.event) }}</el-descriptions-item>
          <el-descriptions-item :label="t('auditLogs.eventRaw')">{{ currentLog.event }}</el-descriptions-item>
          <el-descriptions-item :label="t('auditLogs.resource')">
            {{ currentLog.resource ? resourceText(currentLog.resource) : '-' }}
            <span v-if="currentLog.resource_id" class="resource-id">#{{ currentLog.resource_id }}</span>
          </el-descriptions-item>
          <el-descriptions-item :label="t('auditLogs.ip')">{{ currentLog.ip_address || '-' }}</el-descriptions-item>
          <el-descriptions-item :label="t('operationLogs.userAgent')" :span="2">
            <div class="user-agent">{{ currentLog.user_agent || '-' }}</div>
          </el-descriptions-item>
        </el-descriptions>

        <div class="detail-json">
          <h4>{{ t('auditLogs.detail') }}</h4>
          <el-input
            type="textarea"
            :rows="10"
            :value="detailJson(currentLog)"
            readonly
            class="data-textarea"
          />
        </div>
      </div>
    </el-dialog>
  </div>
</template>

<script setup>
import AppIcon from '../components/AppIcon.vue'
import { ref, reactive, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import 'element-plus/es/components/message/style/css'

import { auditLogAPI } from '../api/auditLogs.js'
import { AUDIT_EVENTS, AUDIT_ACTOR_TYPES, AUDIT_RESOURCES } from '../constants/logFilters.js'
import { useAdminStore } from '../stores/admin.js'
import { formatBusinessDateTime } from '../utils/datetime.js'

const { t, tm } = useI18n()
const adminStore = useAdminStore()

const logs = ref([])
const loading = ref(false)
const exporting = ref(false)
const dateRange = ref([])
/** 业务时区（接口返回）：时间列与日期筛选共用同一口径 */
const timezone = ref('')
const filters = reactive({ actor_type: '', event: '', resource: '', success: '', actor: '', ip: '' })
const pagination = reactive({ page: 1, pageSize: 50, total: 0, totalPages: 1 })

const dialogVisible = ref(false)
const currentLog = ref(null)
const detailLoading = ref(false)

const actorTypeText = (type) => ({
  user: t('auditLogs.actorUser'),
  partner: t('auditLogs.actorPartner'),
  admin: t('auditLogs.actorAdmin'),
  system: t('auditLogs.actorSystem'),
  anonymous: t('auditLogs.actorAnonymous')
}[type] || type || '-')

/** 主体类型配色：admin 之前落到 info，与 system 同色，看不出区别 */
const actorTagType = (type) => ({
  user: 'primary',
  partner: 'success',
  admin: 'warning',
  system: 'info',
  anonymous: 'info'
}[type] || 'info')

/** 事件名含点号，t() 会按点路径解析 → 必须用 tm() 取原始字典再按键取值 */
const eventText = (event) => {
  if (!event) return '-'
  const dict = tm('auditLogs.events')
  const label = dict && dict[event]
  return typeof label === 'string' && label ? label : event
}

const resourceText = (resource) => {
  if (!resource) return '-'
  const dict = tm('auditLogs.resources')
  const label = dict && dict[resource]
  return typeof label === 'string' && label ? label : resource
}

/** detail 摘要：key=value 串，一眼能看出"为什么失败 / 涉及哪一单" */
const detailSummary = (row) => {
  const detail = row?.detail
  if (!detail || typeof detail !== 'object') return '-'
  const parts = Object.entries(detail).map(([k, v]) => {
    const text = v === null || v === undefined ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v))
    return k + '=' + text
  })
  return parts.length ? parts.join(' · ') : '-'
}

const detailTitle = (row) => {
  const detail = row?.detail
  if (!detail) return ''
  try {
    return JSON.stringify(detail)
  } catch {
    return ''
  }
}

const detailJson = (row) => {
  const detail = row?.detail
  if (!detail) return ''
  try {
    return JSON.stringify(detail, null, 2)
  } catch {
    return String(detail)
  }
}

const formatTime = (value) => formatBusinessDateTime(value, timezone.value)

/**
 * 请求序号守卫（第 8 轮）：**丢弃过期响应**，而不是丢弃新请求。
 * 旧写法 `if (loading.value) return` 会让"改了筛选条件"的新请求被整个丢掉 →
 * 表格显示旧筛选结果，而筛选器上是新条件（对不上）。
 */
let auditLogLoadSeq = 0

const loadLogs = async () => {
  const seq = ++auditLogLoadSeq
  loading.value = true
  // 筛选/翻页时先清空旧行（第 86 轮 · M6）：旧行留着 → 审计员以为那是新筛选的结果
  logs.value = []
  pagination.total = 0
  try {
    const params = {
      page: pagination.page,
      limit: pagination.pageSize,
      ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v))
    }
    if (dateRange.value && dateRange.value.length === 2) {
      params.start_date = dateRange.value[0]
      params.end_date = dateRange.value[1]
    }
    const res = await auditLogAPI.list(params)
    const data = res.data
    if (seq !== auditLogLoadSeq) return
    if (data.success) {
      logs.value = data.data.logs || []
      pagination.total = data.data.total || 0
      pagination.totalPages = data.data.totalPages || Math.max(1, Math.ceil(pagination.total / pagination.pageSize))
      if (data.data.timezone) timezone.value = data.data.timezone
    } else {
      if (seq !== auditLogLoadSeq) return
      ElMessage.error(data.message || t('auditLogs.messages.loadFailed'))
    }
  } catch (error) {
    if (seq !== auditLogLoadSeq) return
    console.error('加载行为审计日志失败:', error)
    ElMessage.error(error?.response?.data?.message || t('auditLogs.messages.loadFailed'))
  } finally {
    if (seq === auditLogLoadSeq) loading.value = false
  }
}

/** 导出当前筛选条件下的行为审计 CSV（第 98 轮新增） */
const exportCsv = async () => {
  if (exporting.value) return
  exporting.value = true
  try {
    const params = new URLSearchParams(
      Object.fromEntries(Object.entries(filters).filter(([, v]) => v))
    )
    if (dateRange.value && dateRange.value.length === 2) {
      params.set('start_date', dateRange.value[0])
      params.set('end_date', dateRange.value[1])
    }
    const response = await adminStore.apiRequest('/api/admin/audit-logs/export.csv?' + params.toString())
    if (!response.ok) {
      ElMessage.error(t('auditLogs.messages.exportFailed'))
      return
    }
    const blob = await response.blob()
    const url = window.URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'audit-logs.csv'
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    window.URL.revokeObjectURL(url)
    ElMessage.success(t('auditLogs.messages.exportSuccess'))
  } catch (error) {
    console.error('导出行为审计失败:', error)
    ElMessage.error(t('auditLogs.messages.exportFailed'))
  } finally {
    exporting.value = false
  }
}

/** 查看详情：按需取（列表裁掉了 user_agent） */
const showDetail = async (row) => {
  currentLog.value = row
  dialogVisible.value = true
  detailLoading.value = true
  try {
    const res = await auditLogAPI.detail(row.id)
    const data = res.data
    if (data.success && data.data) {
      currentLog.value = { ...currentLog.value, ...data.data }
    }
  } catch (error) {
    console.error('读取行为审计详情失败:', error)
    ElMessage.error(t('auditLogs.messages.detailFailed'))
  } finally {
    detailLoading.value = false
  }
}

const handleFilterChange = () => {
  pagination.page = 1
  loadLogs()
}

const handleSizeChange = (size) => {
  pagination.pageSize = size
  pagination.page = 1
  loadLogs()
}

const handleCurrentChange = (page) => {
  pagination.page = page
  loadLogs()
}

const resetFilters = () => {
  Object.assign(filters, { actor_type: '', event: '', resource: '', success: '', actor: '', ip: '' })
  dateRange.value = []
  pagination.page = 1
  loadLogs()
}

onMounted(loadLogs)
</script>

<style scoped>
.audit-logs {
  padding: 0;
}

.filter-card,
.table-card {
  margin-bottom: 16px;
}

.filter-form .el-form-item {
  margin-bottom: 16px;
}

.filter-actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 4px;
  padding-top: 12px;
  border-top: 1px solid var(--el-border-color-lighter);
}

.table-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.table-title {
  font-weight: 600;
  color: #303133;
}

.table-meta {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 13px;
  color: #909399;
}

.table-tz {
  font-size: 12px;
  color: #a8abb2;
}

.pagination-wrapper {
  margin-top: 20px;
  display: flex;
  justify-content: center;
}

.actor-label {
  margin-left: 8px;
  font-size: 13px;
  color: #606266;
}

.resource-id {
  margin-left: 4px;
  font-family: monospace;
  color: #909399;
}

.cell-time {
  font-family: 'Monaco', 'Menlo', 'Ubuntu Mono', monospace;
  font-size: 12px;
  color: #606266;
}

.cell-muted {
  color: #909399;
  font-size: 12px;
}

.log-detail {
  max-height: 70vh;
  overflow-y: auto;
}

.detail-json {
  margin-top: 20px;
}

.detail-json h4 {
  margin: 0 0 8px 0;
  color: #333;
  font-size: 14px;
}

.data-textarea {
  font-family: 'Monaco', 'Menlo', 'Ubuntu Mono', monospace;
  font-size: 12px;
}

.user-agent {
  max-width: 100%;
  word-break: break-all;
  color: #666;
  font-size: 12px;
  line-height: 1.4;
}
</style>
