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
              <el-input
                v-model="filters.resource"
                :placeholder="t('auditLogs.resourcePlaceholder')"
                clearable
                @keyup.enter="handleFilterChange"
              />
            </el-form-item>
          </el-col>

          <el-col :span="6">
            <el-form-item :label="t('auditLogs.dateRange')">
              <el-date-picker
                v-model="dateRange"
                type="daterange"
                value-format="YYYY-MM-DD"
                range-separator="~"
                start-placeholder="start"
                end-placeholder="end"
                style="width: 100%"
                @change="handleFilterChange"
              />
            </el-form-item>
          </el-col>
        </el-row>
        <div class="filter-actions">
          <el-button type="primary" @click="loadLogs" :loading="loading">
            <AppIcon name="refresh" />
            {{ t('common.search') }}
          </el-button>
          <el-button @click="resetFilters">
            <AppIcon name="reset" />
            {{ t('common.reset') }}
          </el-button>
        </div>
      </el-form>
    </el-card>

    <el-card class="table-card" shadow="never">
      <template #header>
        <div class="table-header">
          <span>{{ t('auditLogs.title') }}</span>
          <span class="table-info">{{ t('auditLogs.total') }} {{ pagination.total }}</span>
        </div>
      </template>

      <el-table
        :data="logs"
        v-loading="loading"
        :aria-busy="loading"
        border
        stripe
        style="width: 100%"
        row-key="id"
      
            :empty-text="t('common.noData')">
        <el-table-column prop="id" label="ID" width="80" />
        <el-table-column :label="t('auditLogs.actor')" min-width="150">
          <template #default="{ row }">
            <el-tag :type="actorTagType(row.actor_type)" size="small">
              {{ actorTypeText(row.actor_type) }}
            </el-tag>
            <span class="ml-2 text-sm text-gray-700">{{ row.actor_label || '-' }}</span>
          </template>
        </el-table-column>
        <el-table-column :label="t('auditLogs.event')" min-width="220" show-overflow-tooltip>
          <template #default="{ row }">
            {{ eventText(row.event) }}
          </template>
        </el-table-column>
        <el-table-column :label="t('auditLogs.resource')" min-width="150">
          <template #default="{ row }">
            <span v-if="row.resource">{{ row.resource }}<span v-if="row.resource_id" class="text-gray-400">#{{ row.resource_id }}</span></span>
            <span v-else class="text-gray-400">-</span>
          </template>
        </el-table-column>
        <el-table-column :label="t('auditLogs.result')" width="90">
          <template #default="{ row }">
            <el-tag :type="row.success ? 'success' : 'danger'" size="small">
              {{ row.success ? t('auditLogs.success') : t('auditLogs.failed') }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column :label="t('auditLogs.ip')" width="140">
          <template #default="{ row }">
            <span class="text-xs text-gray-600">{{ row.ip_address || '-' }}</span>
          </template>
        </el-table-column>
        <el-table-column :label="t('auditLogs.time')" width="180">
          <template #default="{ row }">
            <span class="text-xs text-gray-600">{{ formatTime(row.created_at) }}</span>
          </template>
        </el-table-column>
      </el-table>

      <div class="pagination-wrapper">
        <el-pagination
          v-model:current-page="pagination.page"
          v-model:page-size="pagination.pageSize"
          :page-sizes="[20, 50, 100]"
          :total="pagination.total"
          layout="total, sizes, prev, pager, next, jumper"
          @size-change="handleSizeChange"
          @current-change="loadLogs"
        />
      </div>
    </el-card>
  </div>
</template>

<script setup>
import AppIcon from '../components/AppIcon.vue'
import { ref, reactive, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import 'element-plus/es/components/message/style/css'

import { auditLogAPI } from '../api/auditLogs.js'
import { AUDIT_EVENTS, AUDIT_ACTOR_TYPES } from '../constants/logFilters.js'

const { t, tm, locale } = useI18n()

const logs = ref([])
const loading = ref(false)
const dateRange = ref([])
const filters = reactive({ actor_type: '', event: '', resource: '' })
const pagination = reactive({ page: 1, pageSize: 50, total: 0 })

const actorTypeText = (type) => ({
  user: t('auditLogs.actorUser'),
  partner: t('auditLogs.actorPartner'),
  admin: t('auditLogs.actorAdmin'),
  system: t('auditLogs.actorSystem'),
  anonymous: t('auditLogs.actorAnonymous')
}[type] || type || '-')

const eventText = (event) => {
  if (!event) return '-'
  const dict = tm('auditLogs.events')
  const label = dict && dict[event]
  return typeof label === 'string' && label ? label : event
}

const actorTagType = (type) => ({
  user: 'primary',
  partner: 'success',
  system: 'info',
  anonymous: 'warning'
}[type] || 'info')

const formatTime = (dateString) => {
  if (!dateString) return '-'
  const d = new Date(dateString)
  if (Number.isNaN(d.getTime())) return String(dateString)
  return d.toLocaleString(locale.value)
}

/**
 * 请求序号守卫（第 8 轮）
 *
 * 以前这里是 `if (loading.value) return` —— **在途就丢弃新请求**：
 * 用户改了筛选条件、旧请求还在飞 → 新请求被整个丢掉 →
 * 表格显示**旧筛选结果**，而筛选器上显示的是**新条件**（对不上）。
 *
 * 现在改成序号守卫：**丢弃过期响应**，而不是丢弃新请求。
 * 与 admin Products.vue / Orders.vue 同一套模式。
 */
let auditLogLoadSeq = 0

const loadLogs = async () => {
  // seq 必须在 try 外声明：finally 块会访问它
  const seq = ++auditLogLoadSeq
  loading.value = true
  // 筛选/翻页时先清空旧行（第 86 轮 · M6）：
  // 旧行留着 → 运营以为那是新筛选的结果，据此改状态/删除 → **改错行**
  logs.value = []
  // 同步清总数（第 86 轮）：否则加载窗口内「共 N 条」还是上一套筛选的结果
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
    if (seq !== auditLogLoadSeq) return   // 已有更新的请求在途，丢弃过期响应
    if (data.success) {
      logs.value = data.data.logs || []
      pagination.total = data.data.total || 0
    } else {
      if (seq !== auditLogLoadSeq) return
      ElMessage.error(data.message || t('auditLogs.messages.loadFailed'))
    }
  } catch (error) {
    if (seq !== auditLogLoadSeq) return
    console.error('加载行为审计日志失败:', error)
    ElMessage.error(t('auditLogs.messages.loadFailed'))
  } finally {
    if (seq === auditLogLoadSeq) loading.value = false
  }
}

const handleFilterChange = () => {
  pagination.page = 1
  loadLogs()
}

const handleSizeChange = () => {
  pagination.page = 1
  loadLogs()
}

const resetFilters = () => {
  filters.actor_type = ''
  filters.event = ''
  filters.resource = ''
  dateRange.value = []
  pagination.page = 1
  loadLogs()
}

onMounted(loadLogs)
</script>
