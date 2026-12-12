<template>
  <div class="operation-logs">
    <el-card class="filter-card" shadow="never">
      <el-form :model="filters" class="filter-form">
        <el-row :gutter="20">
          <el-col :span="6">
            <el-form-item :label="t('operationLogs.administrator')">
              <el-select 
                v-model="filters.admin_id" 
                :placeholder="t('operationLogs.allAdmins')" 
                clearable 
                filterable
                @change="handleFilterChange"
                style="width: 100%"
              >
                <el-option
                  v-for="admin in administrators"
                  :key="admin.id"
                  :label="`${admin.username} (${admin.real_name || admin.username})`"
                  :value="admin.id"
                />
              </el-select>
            </el-form-item>
          </el-col>
          
          <el-col :span="6">
            <el-form-item :label="t('operationLogs.operationType')">
              <el-select 
                v-model="filters.action" 
                :placeholder="t('operationLogs.allOperations')" 
                clearable 
                filterable
                @change="handleFilterChange"
                style="width: 100%"
              >
                <el-option
                  v-for="a in OPERATION_ACTIONS"
                  :key="a"
                  :label="getActionText(a)"
                  :value="a"
                />
              </el-select>
            </el-form-item>
          </el-col>
          
          <el-col :span="6">
            <el-form-item :label="t('operationLogs.resourceType')">
              <el-select 
                v-model="filters.resource" 
                :placeholder="t('operationLogs.allResources')" 
                clearable 
                filterable
                @change="handleFilterChange"
                style="width: 100%"
              >
                <el-option
                  v-for="r in OPERATION_RESOURCES"
                  :key="r"
                  :label="getResourceText(r)"
                  :value="r"
                />
              </el-select>
            </el-form-item>
          </el-col>
          
          <el-col :span="6">
            <el-form-item :label="t('operationLogs.dateRange')">
              <el-date-picker
                v-model="dateRange"
                type="daterange"
                range-separator="~"
                :start-placeholder="t('common.startDate')"
                :end-placeholder="t('common.endDate')"
                value-format="YYYY-MM-DD"
                @change="handleDateRangeChange"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
        </el-row>
        <el-row :gutter="20">
          <el-col :span="8">
            <el-form-item :label="t('operationLogs.keyword')">
              <el-input
                v-model="filters.keyword"
                :placeholder="t('operationLogs.keywordPlaceholder')"
                clearable
                @keyup.enter="handleFilterChange"
              />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item :label="t('operationLogs.ipAddress')">
              <el-input
                v-model="filters.ip"
                :placeholder="t('operationLogs.ipPlaceholder')"
                clearable
                @keyup.enter="handleFilterChange"
              />
            </el-form-item>
          </el-col>
        </el-row>
        <div class="filter-actions">
          <el-button type="primary" @click="loadLogs" :loading="loading">
            <AppIcon name="refresh" />
            {{ t('operationLogs.refresh') }}
          </el-button>
          <el-button @click="resetFilters">
            <AppIcon name="reset" />
            {{ t('common.reset') }}
          </el-button>
          <!--
            导出 CSV（第 46 轮）：之前操作日志**只能看、不能导出** ——
            出事要留证 / 交给审计时，运营只能截图（或者干脆没有）。
            导出用当前这套筛选条件，口径与列表一致。
          -->
          <el-button @click="exportCsv" :loading="exporting">
            <AppIcon name="download" />
            {{ t('operationLogs.exportCsv') }}
          </el-button>
        </div>
      </el-form>
    </el-card>

    <el-card class="table-card" shadow="never">
      <template #header>
        <div class="table-header">
          <span class="table-title">{{ t('operationLogs.title') }}</span>
          <span class="table-meta">
            <span class="table-info">{{ t('operationLogs.totalCount', { count: pagination.total }) }}</span>
            <span v-if="timezone" class="table-tz">{{ t('operationLogs.timezoneNote', { tz: timezone }) }}</span>
          </span>
        </div>
      </template>
      <el-table 
        :data="logs" 
        v-loading="loading"
        :aria-busy="loading"
        stripe
        border
        table-layout="fixed"
        style="width: 100%"
        class="operation-logs-table"
        :default-sort="{ prop: 'created_at', order: 'descending' }"
      
            :empty-text="t('common.noData')">
        <el-table-column prop="admin_username" :label="t('operationLogs.admin')" width="120" />
        
        <!-- 表头用「操作类型」：与最右侧「操作」（行内按钮列）区分开，避免两个同名表头 -->
        <el-table-column prop="action" :label="t('operationLogs.operationType')" min-width="140" show-overflow-tooltip>
          <template #default="scope">
            <el-tag :type="getActionTagType(scope.row.action)" size="small">
              {{ getActionText(scope.row.action) }}
            </el-tag>
          </template>
        </el-table-column>
        
        <el-table-column prop="resource" :label="t('operationLogs.resource')" min-width="110" show-overflow-tooltip>
          <template #default="scope">
            {{ getResourceText(scope.row.resource) }}
          </template>
        </el-table-column>
        
        <el-table-column prop="resource_id" :label="t('operationLogs.id')" width="80">
          <template #default="scope">
            <span v-if="scope.row.resource_id" class="resource-id">
              #{{ scope.row.resource_id }}
            </span>
            <span v-else>-</span>
          </template>
        </el-table-column>
        
        <!-- 第 98 轮：这一列原来显示「动作 · 资源」，与左边「操作」「资源」两列**完全重复**（三列同信息），
             审计员一眼看不出哪列才是内容。改为显示服务端写入的原始描述（title 里是全文）。 -->
        <el-table-column :label="t('operationLogs.description')" min-width="220" show-overflow-tooltip>
          <template #default="scope">
            <span :title="scope.row.description || ''">{{ scope.row.description || '-' }}</span>
          </template>
        </el-table-column>
        
        <el-table-column prop="ip_address" :label="t('operationLogs.ipAddress')" width="120">
          <template #default="scope">
            {{ scope.row.ip_address || '-' }}
          </template>
        </el-table-column>
        
        <el-table-column prop="created_at" :label="t('operationLogs.time')" width="170">
          <template #default="scope">
            {{ formatDateTime(scope.row.created_at) }}
          </template>
        </el-table-column>
        
        <el-table-column :label="t('common.actions')" width="120" fixed="right" class-name="col-actions">
          <template #default="scope">
            <el-button 
              v-if="scope.row.old_data || scope.row.new_data"
              :disabled="loading"
              @click="showLogDetail(scope.row)" 
              type="primary" 
              size="small"
              link
            >
              {{ t('operationLogs.viewDetails') }}
            </el-button>
            <span v-else>-</span>
          </template>
        </el-table-column>
      </el-table>

      <!-- 分页 -->
      <div class="pagination-wrapper">
        <el-pagination
          v-model:current-page="pagination.page"
          v-model:page-size="pagination.limit"
          :page-sizes="[10, 20, 50, 100]"
          :total="pagination.total"
          :page-count="pagination.totalPages"
          layout="total, sizes, prev, pager, next, jumper"
          @size-change="handleSizeChange"
          @current-change="handleCurrentChange"
        />
      </div>
    </el-card>

    <!-- 详情对话框 -->
    <el-dialog
      v-model="dialogVisible"
      :title="`${t('operationLogs.details')} - ${currentLog?.admin_username}`"
      width="60%"
      :close-on-click-modal="false"
    >
      <div v-if="currentLog" class="log-detail">
        <el-descriptions :column="2" border>
          <el-descriptions-item :label="t('operationLogs.admin')">{{ currentLog.admin_username }}</el-descriptions-item>
          <el-descriptions-item :label="t('operationLogs.operation')">
            <el-tag :type="getActionTagType(currentLog.action)" size="small">
              {{ getActionText(currentLog.action) }}
            </el-tag>
          </el-descriptions-item>
          <el-descriptions-item :label="t('operationLogs.resource')">{{ getResourceText(currentLog.resource) }}</el-descriptions-item>
          <el-descriptions-item :label="t('operationLogs.id')">{{ currentLog.resource_id || '-' }}</el-descriptions-item>
          <el-descriptions-item :label="t('operationLogs.ipAddress')">{{ currentLog.ip_address || '-' }}</el-descriptions-item>
          <el-descriptions-item :label="t('operationLogs.time')">{{ formatDateTime(currentLog.created_at) }}</el-descriptions-item>
          <el-descriptions-item :label="t('operationLogs.details')" :span="2">{{ currentLog.description }}</el-descriptions-item>
          <el-descriptions-item :label="t('operationLogs.userAgent')" :span="2">
            <div class="user-agent">{{ currentLog.user_agent || '-' }}</div>
          </el-descriptions-item>
        </el-descriptions>

        <!-- 数据变更详情 -->
        <!-- 第 49 轮：详情按需取（列表不再带快照），取回前显示加载态 -->
        <div v-loading="detailLoading" class="log-detail-body">
        <div v-if="currentLog.old_data || currentLog.new_data" class="data-changes">
          <h4>{{ t('operationLogs.dataChangeDetail') }}</h4>
          <el-row :gutter="20">
            <el-col v-if="currentLog.old_data" :span="12">
              <h5>{{ t('operationLogs.beforeChange') }}</h5>
              <el-input
                type="textarea"
                :rows="15"
                :value="JSON.stringify(currentLog.old_data, null, 2)"
                readonly
                class="data-textarea"
              />
            </el-col>
            <el-col v-if="currentLog.new_data" :span="currentLog.old_data ? 12 : 24">
              <h5>{{ t('operationLogs.afterChange') }}</h5>
              <el-input
                type="textarea"
                :rows="15"
                :value="JSON.stringify(currentLog.new_data, null, 2)"
                readonly
                class="data-textarea"
              />
            </el-col>
          </el-row>
        </div>
        </div>
      </div>
    </el-dialog>
  </div>
</template>

<script setup>
import AppIcon from '../components/AppIcon.vue'
import { OPERATION_ACTIONS, OPERATION_RESOURCES } from '../constants/logFilters.js'
import { ref, reactive, onMounted } from 'vue'

import { ElMessage } from 'element-plus'
import 'element-plus/es/components/message/style/css'
import { useI18n } from 'vue-i18n'
import { useAdminStore } from '../stores/admin.js'
import { formatBusinessDateTime } from '../utils/datetime.js'

const { t, te } = useI18n()

const adminStore = useAdminStore()

// 响应式数据
const loading = ref(false)
const logs = ref([])
const administrators = ref([])
const dialogVisible = ref(false)
const currentLog = ref(null)
/** 详情加载中（第 49 轮：按需取详情） */
const detailLoading = ref(false)
const dateRange = ref([])

// 筛选条件
const filters = reactive({
  admin_id: '',
  action: '',
  resource: '',
  keyword: '',
  ip: '',
  start_date: '',
  end_date: ''
})

/** 业务时区（接口返回）：时间列与日期筛选共用同一口径 */
const timezone = ref('')

// 分页信息
const pagination = reactive({
  page: 1,
  limit: 20,
  total: 0,
  totalPages: 0
})

// 获取操作日志
const exporting = ref(false)

/** 导出当前筛选条件下的操作日志 CSV（第 46 轮） */
const exportCsv = async () => {
  if (exporting.value) return
  exporting.value = true
  try {
    const params = new URLSearchParams(
      Object.fromEntries(Object.entries(filters).filter(([, v]) => v))
    )
    const response = await adminStore.apiRequest(`/api/admin/operation-logs/export.csv?${params}`)
    if (!response.ok) {
      ElMessage.error(t('operationLogs.messages.exportFailed'))
      return
    }
    const blob = await response.blob()
    const url = window.URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'operation-logs.csv'
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    window.URL.revokeObjectURL(url)
    ElMessage.success(t('operationLogs.messages.exportSuccess'))
  } catch (error) {
    console.error('导出操作日志失败:', error)
    ElMessage.error(t('operationLogs.messages.exportFailed'))
  } finally {
    exporting.value = false
  }
}

/** 请求序号守卫（第 8 轮）：丢弃过期响应，而不是丢弃新请求 */
let operationLogLoadSeq = 0

const loadLogs = async () => {
  // seq 必须在 try 外声明：finally 块会访问它
  const seq = ++operationLogLoadSeq
  try {
    loading.value = true
    // 筛选/翻页时先清空旧行（第 86 轮 · M6）：
    // 旧行留着 → 运营以为那是新筛选的结果，据此改状态/删除 → **改错行**
    logs.value = []
    pagination.total = 0
    const params = new URLSearchParams({
      page: pagination.page,
      limit: pagination.limit,
      ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v))
    })
    
    const response = await adminStore.apiRequest(`/api/admin/operation-logs?${params}`)
    const data = await response.json()
    if (seq !== operationLogLoadSeq) return   // 已有更新的请求在途，丢弃过期响应
    
    if (data.success) {
      logs.value = data.data.logs
      pagination.total = data.data.total
      pagination.totalPages = data.data.totalPages
      if (data.data.timezone) timezone.value = data.data.timezone
    } else {
      if (seq !== operationLogLoadSeq) return
      ElMessage.error(t('operationLogs.messages.loadFailed') + ': ' + data.message)
    }
  } catch (error) {
    if (seq !== operationLogLoadSeq) return
    console.error('获取操作日志失败:', error)
    ElMessage.error(t('operationLogs.messages.loadFailed') + ': ' + error.message)
  } finally {
    if (seq === operationLogLoadSeq) loading.value = false
  }
}

// 获取管理员列表
const loadAdministrators = async () => {
  try {
    const response = await adminStore.apiRequest('/api/admin/administrators?limit=100')
    const data = await response.json()
    
    if (data.success) {
      administrators.value = data.data.administrators
    }
  } catch (error) {
    console.error('获取管理员列表失败:', error)
  }
}

// 显示日志详情
/**
 * 查看详情（第 49 轮）：**按需取**详情。
 *
 * 列表接口现在不再带 `old_data` / `new_data`（两个 JSONB 快照，每页 50 行全带是纯浪费），
 * 所以点开某一行时单独取一次详情 ✓
 */
const showLogDetail = async (log) => {
  currentLog.value = log
  dialogVisible.value = true
  detailLoading.value = true
  try {
    const res = await adminStore.apiRequest(`/api/admin/operation-logs/${log.id}`)
    const data = await res.json()
    if (data.success && data.data) {
      currentLog.value = { ...currentLog.value, ...data.data }
    }
  } catch (error) {
    console.error('读取操作日志详情失败:', error)
  } finally {
    detailLoading.value = false
  }
}

// 处理筛选条件变更
const handleFilterChange = () => {
  pagination.page = 1
  loadLogs()
}

// 处理日期范围变更
const handleDateRangeChange = (dates) => {
  if (dates && dates.length === 2) {
    filters.start_date = dates[0]
    filters.end_date = dates[1]
  } else {
    filters.start_date = ''
    filters.end_date = ''
  }
  handleFilterChange()
}

// 重置筛选条件
const resetFilters = () => {
  Object.assign(filters, {
    admin_id: '',
    action: '',
    resource: '',
    keyword: '',
    ip: '',
    start_date: '',
    end_date: ''
  })
  dateRange.value = []
  pagination.page = 1
  loadLogs()
}

// 分页大小变更
const handleSizeChange = (size) => {
  pagination.limit = size
  pagination.page = 1
  loadLogs()
}

// 当前页变更
const handleCurrentChange = (page) => {
  pagination.page = page
  loadLogs()
}

// 获取操作类型标签类型
const getActionTagType = (action) => {
  const typeMap = {
    'login': 'info',
    'create': 'success',
    'update': 'warning',
    'delete': 'danger',
    'reset': 'warning'
  }
  const baseAction = action.split('_')[0]
  return typeMap[baseAction] || 'info'
}

// 获取操作类型文本（服务端 action 枚举可能扩展，未知项用可读回退，避免整段 i18n 路径露在界面上）
const getActionText = (action) => {
  if (!action) return '—'
  const key = `operationLogs.actions.${action}`
  if (te(key)) return t(key)
  return String(action).replace(/_/g, ' ')
}

// 获取资源类型文本
const getResourceText = (resource) => {
  if (!resource) return '—'
  const key = `operationLogs.resources.${resource}`
  if (te(key)) return t(key)
  return String(resource).replace(/_/g, ' ')
}

/**
 * 格式化日期时间（第 98 轮）：按**业务时区**输出固定格式 YYYY-MM-DD HH:mm:ss。
 *
 * 原来是 `toLocaleString()` —— 时区跟着审计员浏览器走、格式跟着语言变，
 * 与「按业务时区切日」的日期筛选对不上（审计员会以为记录不在所筛日期内）。
 */
const formatDateTime = (dateString) => formatBusinessDateTime(dateString, timezone.value)

// 页面加载
onMounted(() => {
  Promise.all([
    loadLogs(),
    loadAdministrators()
  ])
})
</script>

<style scoped>
.operation-logs {
  padding: 0;
}

.filter-card,
.table-card {
  margin-bottom: 20px;
}

.filter-actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
  padding-top: 12px;
  border-top: 1px solid var(--el-border-color-lighter);
}

.table-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-weight: 600;
  color: #303133;
}

.table-title {
  font-weight: 600;
  color: #303133;
}

.table-meta {
  display: flex;
  align-items: center;
  gap: 12px;
}

.table-info {
  font-size: 13px;
  color: #909399;
  font-weight: normal;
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

.resource-id {
  font-family: monospace;
  color: #666;
}

.log-detail {
  max-height: 70vh;
  overflow-y: auto;
}

.data-changes {
  margin-top: 20px;
}

.data-changes h4 {
  margin: 0 0 15px 0;
  color: #333;
  font-size: 16px;
}

.data-changes h5 {
  margin: 0 0 8px 0;
  color: #666;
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

/* 筛选表单样式 */
.filter-form .el-form-item {
  margin-bottom: 16px;
}

.filter-form .el-form-item__label {
  font-weight: 500;
}

.filter-card {
  margin-bottom: 16px;
}

/* 响应式布局 */
@media (max-width: 768px) {
  .operation-logs {
    padding: 10px;
  }
  
}
</style>
