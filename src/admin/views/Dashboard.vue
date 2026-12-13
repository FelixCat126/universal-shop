<template>
  <div class="dashboard">
    <div class="admin-module-toolbar">
      <el-button type="primary" :loading="loading" @click="loadStatistics">
        <AppIcon name="refresh" />
        {{ t('dashboard.refreshData') }}
      </el-button>
    </div>

    <!-- R178：先呈现订单、营收与待办，生产巡检保留在页面后段。 -->

    <!-- 今日待办：面板最该盯的一组数字 -->
    <section class="todo-section">
      <div class="section-heading">
        <h2 class="section-title">{{ t('dashboard.todayTodo') }}</h2>
        <span class="section-hint">{{ t('dashboard.todayTodoHint') }}</span>
      </div>
      <div class="todo-grid">
          <el-card class="stats-card admin-stagger" shadow="never" :style="{ '--ui-stagger-index': 4 }">
            <div class="stats-content">
              <div class="stats-value">
                <CountUp :value="overviewStats.todayOrders || 0" />
              </div>
              <div class="stats-label">{{ t('dashboard.todayOrders') }}</div>
            </div>
            <div class="stats-icon">
              <AppIcon name="calendar" :size="32" color="#409EFF"/>
            </div>
          </el-card>
          <el-card class="stats-card admin-stagger" shadow="never" :style="{ '--ui-stagger-index': 5 }">
            <div class="stats-content">
              <div
                class="stats-value stats-value--amount"
                :title="`${t('common.currency')}${overviewStats.todayAmount || '0.00'}`"
              >{{ t('common.currency') }}{{ overviewStats.todayAmount || '0.00' }}</div>
              <div class="stats-label">{{ t('dashboard.todayAmount') }}</div>
            </div>
            <div class="stats-icon">
              <AppIcon name="money" :size="32" color="#67C23A"/>
            </div>
          </el-card>
          <el-card
            class="stats-card stats-card--action admin-stagger"
            shadow="never"
            :style="{ '--ui-stagger-index': 6 }"
            :class="{ 'stats-card--zero': !overviewStats.pendingShipment }"
            role="button"
            tabindex="0"
            :aria-label="t('dashboard.pendingShipment')"
            @click="goOrders(['paid', 'shipping'])"
            @keydown.enter.prevent="goOrders(['paid', 'shipping'])"
            @keydown.space.prevent="goOrders(['paid', 'shipping'])"
          >
            <div class="stats-content">
              <div class="stats-value">
                <CountUp :value="overviewStats.pendingShipment || 0" />
              </div>
              <div class="stats-label">{{ t('dashboard.pendingShipment') }}</div>
              <div v-if="overviewStats.pendingShipment" class="stats-action-hint">
                {{ t('dashboard.goHandle') }}
                <AppIcon name="arrowRight" />
              </div>
            </div>
            <div class="stats-icon">
              <AppIcon name="truck" :size="32" color="#E6A23C"/>
            </div>
          </el-card>
          <el-card
            class="stats-card stats-card--action admin-stagger"
            shadow="never"
            :style="{ '--ui-stagger-index': 7 }"
            :class="{ 'stats-card--zero': !overviewStats.pendingPayment }"
            role="button"
            tabindex="0"
            :aria-label="t('dashboard.pendingPayment')"
            @click="goOrders(['pending'])"
            @keydown.enter.prevent="goOrders(['pending'])"
            @keydown.space.prevent="goOrders(['pending'])"
          >
            <div class="stats-content">
              <div class="stats-value">
                <CountUp :value="overviewStats.pendingPayment || 0" />
              </div>
              <div class="stats-label">{{ t('dashboard.pendingPayment') }}</div>
              <div v-if="overviewStats.pendingPayment" class="stats-action-hint">
                {{ t('dashboard.goHandle') }}
                <AppIcon name="arrowRight" />
              </div>
            </div>
            <div class="stats-icon">
              <AppIcon name="wallet" :size="32" color="#F56C6C"/>
            </div>
          </el-card>
          <el-card
            class="stats-card stats-card--action admin-stagger"
            shadow="never"
            :style="{ '--ui-stagger-index': 8 }"
            :class="{ 'stats-card--zero': !overviewStats.lowStock }"
            role="button"
            tabindex="0"
            :aria-label="t('dashboard.lowStock')"
            @click="goProducts('low')"
            @keydown.enter.prevent="goProducts('low')"
            @keydown.space.prevent="goProducts('low')"
          >
            <div class="stats-content">
              <div class="stats-value">
                <CountUp :value="overviewStats.lowStock || 0" />
              </div>
              <div class="stats-label">{{ t('dashboard.lowStock') }}</div>
              <div v-if="overviewStats.lowStock" class="stats-action-hint">
                {{ t('dashboard.goHandle') }}
                <AppIcon name="arrowRight" />
              </div>
            </div>
            <div class="stats-icon">
              <AppIcon name="box" :size="32" color="#F56C6C"/>
            </div>
          </el-card>
          <el-card
            class="stats-card stats-card--action admin-stagger"
            shadow="never"
            :style="{ '--ui-stagger-index': 9 }"
            :class="{ 'stats-card--zero': !overviewStats.outOfStock }"
            role="button"
            tabindex="0"
            :aria-label="t('dashboard.outOfStock')"
            @click="goProducts('out')"
            @keydown.enter.prevent="goProducts('out')"
            @keydown.space.prevent="goProducts('out')"
          >
            <div class="stats-content">
              <div class="stats-value">
                <CountUp :value="overviewStats.outOfStock || 0" />
              </div>
              <div class="stats-label">{{ t('dashboard.outOfStock') }}</div>
              <div v-if="overviewStats.outOfStock" class="stats-action-hint">
                {{ t('dashboard.goHandle') }}
                <AppIcon name="arrowRight" />
              </div>
            </div>
            <div class="stats-icon">
              <AppIcon name="warning" :size="32" color="#909399"/>
            </div>
          </el-card>
          <el-card
            class="stats-card stats-card--action admin-stagger"
            shadow="never"
            :style="{ '--ui-stagger-index': 10 }"
            :class="{ 'stats-card--zero': !overviewStats.stagnantProducts }"
            role="button"
            tabindex="0"
            :aria-label="t('dashboard.stagnantProducts')"
            @click="router.push('/products')"
            @keydown.enter.prevent="router.push('/products')"
            @keydown.space.prevent="router.push('/products')"
          >
            <div class="stats-content">
              <div class="stats-value">
                <CountUp :value="overviewStats.stagnantProducts || 0" />
              </div>
              <div class="stats-label">{{ t('dashboard.stagnantProducts') }}</div>
              <div v-if="overviewStats.stagnantProducts" class="stats-action-hint">
                {{ t('dashboard.goHandle') }}
                <AppIcon name="arrowRight" />
              </div>
            </div>
            <div class="stats-icon">
              <AppIcon name="box" :size="32" color="#E6A23C"/>
            </div>
          </el-card>
      </div>
    </section>

    <div class="stats-section">
      <div class="section-heading">
        <h2 class="section-title">{{ t('dashboard.allTime') }}</h2>
      </div>
      <el-row :gutter="16">
        <el-col :xs="12" :sm="12" :md="6" :lg="6">
          <el-card class="stats-card admin-stagger" shadow="never" :style="{ '--ui-stagger-index': 0 }">
            <div class="stats-content">
              <div class="stats-value">
                <CountUp :value="overviewStats.totalOrders || 0" />
              </div>
              <div class="stats-label">{{ t('dashboard.totalOrders') }}</div>
            </div>
            <div class="stats-icon">
              <AppIcon name="analytics" :size="32" color="#409EFF"/>
            </div>
          </el-card>
        </el-col>
        <el-col :xs="12" :sm="12" :md="6" :lg="6">
          <el-card class="stats-card admin-stagger" shadow="never" :style="{ '--ui-stagger-index': 1 }">
            <div class="stats-content">
              <div
                class="stats-value stats-value--amount"
                :title="`${t('common.currency')}${overviewStats.totalAmount || '0.00'}`"
              >{{ t('common.currency') }}{{ overviewStats.totalAmount || '0.00' }}</div>
              <div class="stats-label">{{ t('dashboard.totalAmount') }}</div>
            </div>
            <div class="stats-icon">
              <AppIcon name="money" :size="32" color="#67C23A"/>
            </div>
          </el-card>
        </el-col>
        <el-col :xs="12" :sm="12" :md="6" :lg="6">
          <el-card class="stats-card admin-stagger" shadow="never" :style="{ '--ui-stagger-index': 2 }">
            <div class="stats-content">
              <div class="stats-value">
                <CountUp :value="overviewStats.totalUsers || 0" />
              </div>
              <div class="stats-label">{{ t('dashboard.totalUsers') }}</div>
            </div>
            <div class="stats-icon">
              <AppIcon name="user" :size="32" color="#E6A23C"/>
            </div>
          </el-card>
        </el-col>
        <el-col :xs="12" :sm="12" :md="6" :lg="6">
          <el-card class="stats-card admin-stagger" shadow="never" :style="{ '--ui-stagger-index': 3 }">
            <div class="stats-content">
              <div class="stats-value">
                <CountUp :value="overviewStats.activeUsers || 0" />
              </div>
              <div class="stats-label">{{ t('dashboard.activeUsers') }}</div>
            </div>
            <div class="stats-icon">
              <AppIcon name="userCircle" :size="32" color="#F56C6C"/>
            </div>
          </el-card>
        </el-col>
      </el-row>
    </div>

    <!-- 趋势图表 -->
    <div class="charts-section">
      <el-row :gutter="16">
        <!-- 七天订单趋势 -->
        <el-col :xs="24" :sm="24" :md="12">
          <el-card class="chart-card" shadow="never">
            <template #header>
              <div class="chart-header">
                <h3>{{ t('dashboard.orderTrend') }}</h3>
                <span class="chart-subtitle">{{ t('dashboard.orderTrendSubtitle') }}</span>
              </div>
            </template>
            <div class="chart-container">
              <v-chart 
                v-if="orderTrendData.length > 0"
                class="chart" 
                :option="orderTrendOption"
                :loading="chartsLoading"
              />
              <div v-else class="no-data">{{ t('dashboard.noData') }}</div>
            </div>
          </el-card>
        </el-col>

        <!-- 七天注册用户趋势 -->
        <el-col :xs="24" :sm="24" :md="12">
          <el-card class="chart-card" shadow="never">
            <template #header>
              <div class="chart-header">
                <h3>{{ t('dashboard.userTrend') }}</h3>
                <span class="chart-subtitle">{{ t('dashboard.userTrendSubtitle') }}</span>
              </div>
            </template>
            <div class="chart-container">
              <v-chart 
                v-if="userTrendData.length > 0"
                class="chart" 
                :option="userTrendOption"
                :loading="chartsLoading"
              />
              <div v-else class="no-data">{{ t('dashboard.noData') }}</div>
            </div>
          </el-card>
        </el-col>
      </el-row>
    </div>

    <!--
      生产巡检状态（第 72 轮 / R178 紧凑下移）。
      备份、恢复演练、5xx、崩溃重启与弱口令结果全部保留，但不抢占经营数据首屏。
    -->
    <section class="health-section">
      <el-card class="health-card" shadow="never" :class="{ 'is-ok': healthCheck.available && healthCheck.ok }">
        <div class="health-head">
          <span class="health-title">
            <AppIcon name="warning" />
            {{ t('dashboard.productionHealth') }}
          </span>
          <span v-if="healthCheck.available" class="health-status" :class="healthCheck.ok ? 'ok' : 'bad'">
            {{ healthCheck.ok ? t('dashboard.healthAllOk') : t('dashboard.healthHasIssue', { count: healthCheck.failedCount }) }}
          </span>
          <span v-else class="health-status unknown">{{ t('dashboard.healthNotRun') }}</span>
        </div>
        <p v-if="!healthCheck.available" class="health-reason">{{ healthCheck.reason }}</p>
        <ul v-else class="health-list">
          <li v-for="c in healthCheck.checks" :key="c.name" :class="c.ok ? 'ok' : 'bad'">
            <span class="health-dot" aria-hidden="true">{{ c.ok ? '●' : '▲' }}</span>
            <span class="health-name">{{ c.name }}</span>
            <span class="health-reason">{{ c.reason }}</span>
          </li>
        </ul>
        <p v-if="healthCheck.checkedAt" class="health-time">
          {{ t('dashboard.healthCheckedAt', { time: healthCheck.checkedAt }) }}
        </p>
        <!-- 文件存在不等于巡检仍在运行；服务端与本地过期判定取或。 -->
        <p v-if="healthCheck.stale" class="health-stale" role="alert">
          {{ t('dashboard.healthStale') }}
          <span v-if="healthCheck.ageHours != null" class="health-stale-age">
            {{ t('dashboard.healthStaleAge', { hours: healthCheck.ageHours }) }}
          </span>
        </p>
      </el-card>
    </section>
  </div>
</template>

<script setup>
import AppIcon from '../components/AppIcon.vue'
import { ref, reactive, onMounted, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useAutoRefresh } from '../composables/useAutoRefresh.js'
import { ElMessage } from 'element-plus'
import 'element-plus/es/components/message/style/css'

import CountUp from '../components/CountUp.vue'

// 国际化
const { t } = useI18n()
const router = useRouter()
import { use } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import { LineChart, BarChart } from 'echarts/charts'
import {
  TitleComponent,
  TooltipComponent,
  LegendComponent,
  GridComponent
} from 'echarts/components'
import VChart from 'vue-echarts'

// 注册 ECharts 组件
use([
  CanvasRenderer,
  LineChart,
  BarChart,
  TitleComponent,
  TooltipComponent,
  LegendComponent,
  GridComponent
])

// 响应式数据
const loading = ref(false)
/**
 * 生产巡检状态（第 72 轮）：读服务器上的 logs/health-check.json
 * （由 universal-shop-health-check.timer 每日 09:10 写）。
 */
const healthCheck = ref({
  available: false,
  ok: false,
  checks: [],
  failedCount: 0,
  reason: '',
  /** 巡检结果是否已过期（第 8 轮） */
  stale: false,
  /** 距上次巡检的小时数 */
  ageHours: null
})
const chartsLoading = ref(false)

// 统计数据
const overviewStats = reactive({
  totalOrders: 0,
  totalAmount: '0.00',
  totalUsers: 0,
  activeUsers: 0,
  todayOrders: 0,
  todayAmount: '0.00',
  pendingShipment: 0,
  pendingPayment: 0,
  lowStock: 0,
  outOfStock: 0
})

/**
 * 待办卡深链：点一下直接进到**已经筛好**的列表。
 *
 * 卡上的数字和列表里的条数必须对得上 —— 否则用户会以为系统漏单。
 * 所以：
 *   待发货 = paid + shipping（两个状态一起筛，后端支持逗号分隔的多状态）
 *   待支付 = pending
 *   低库存 = 商品页 stockStatus=low（0 < stock <= 10）
 *   缺货   = 商品页 stockStatus=out（stock = 0）
 */
const goOrders = (statuses) => {
  router.push({ name: 'Orders', query: { status: statuses.join(',') } })
}

const goProducts = (stockStatus) => {
  router.push({ name: 'Products', query: { stockStatus } })
}

const orderTrendData = ref([])
const userTrendData = ref([])

// 订单趋势图表配置
const orderTrendOption = computed(() => ({
  tooltip: {
    trigger: 'axis',
    axisPointer: {
      type: 'cross'
    }
  },
  legend: {
    data: [t('dashboard.orderCount'), t('dashboard.orderAmount')]
  },
  xAxis: {
    type: 'category',
    data: orderTrendData.value.map(item => item.dateLabel)
  },
  yAxis: [
    {
      type: 'value',
      name: t('dashboard.orderCount'),
      position: 'left'
    },
    {
      type: 'value',
      name: t('dashboard.orderAmountUnit'),
      position: 'right'
    }
  ],
  series: [
    {
      name: t('dashboard.orderCount'),
      type: 'bar',
      data: orderTrendData.value.map(item => item.count),
      itemStyle: {
        color: '#409EFF'
      }
    },
    {
      name: t('dashboard.orderAmount'),
      type: 'line',
      yAxisIndex: 1,
      data: orderTrendData.value.map(item => parseFloat(item.amount)),
      itemStyle: {
        color: '#67C23A'
      },
      lineStyle: {
        width: 3
      }
    }
  ]
}))

// 用户注册趋势图表配置
const userTrendOption = computed(() => ({
  tooltip: {
    trigger: 'axis'
  },
  xAxis: {
    type: 'category',
    data: userTrendData.value.map(item => item.dateLabel)
  },
  yAxis: {
    type: 'value',
    name: t('dashboard.newUsers')
  },
  series: [
    {
      name: t('dashboard.newUsers'),
      type: 'line',
      data: userTrendData.value.map(item => item.count),
      itemStyle: {
        color: '#E6A23C'
      },
      lineStyle: {
        width: 3
      },
      areaStyle: {
        color: {
          type: 'linear',
          x: 0,
          y: 0,
          x2: 0,
          y2: 1,
          colorStops: [{
            offset: 0, color: 'rgba(230, 162, 60, 0.3)'
          }, {
            offset: 1, color: 'rgba(230, 162, 60, 0.1)'
          }]
        }
      }
    }
  ]
}))

// 加载统计数据
/** 请求序号守卫（第 8 轮）：丢弃过期响应，而不是丢弃新请求 */
let dashboardLoadSeq = 0

const loadStatistics = async () => {
  // seq 必须在 try 外声明：finally 块会访问它
  const seq = ++dashboardLoadSeq
  try {
    loading.value = true
    chartsLoading.value = true
    
    // 使用管理员store的apiRequest方法
    const { useAdminStore } = await import('../stores/admin.js')
    const adminStore = useAdminStore()
    
    const response = await adminStore.apiRequest('/api/admin/statistics/comprehensive', {
      method: 'GET'
    })
    
    if (response.ok) {
      const data = await response.json()
      if (seq !== dashboardLoadSeq) return   // 已有更新的请求在途，丢弃过期响应
      if (data.success) {
        // 更新总览数据
        Object.assign(overviewStats, data.data.overview)
        
        // 更新趋势数据
        orderTrendData.value = data.data.orderTrend || []
        userTrendData.value = data.data.userTrend || []
      } else {
        ElMessage.error(data.message || t('dashboard.loadDataFailed'))
      }
    } else {
      const errorData = await response.json()
      ElMessage.error(errorData.message || t('dashboard.loadDataFailed'))
    }
  } catch (error) {
    console.error('加载统计数据失败:', error)
    ElMessage.error(t('dashboard.loadDataFailed'))
  } finally {
    if (seq === dashboardLoadSeq) {
      loading.value = false
      chartsLoading.value = false
    }
  }
}

// 组件挂载时加载数据
/**
 * 面板自动刷新（60s）。
 *
 * 面板上有"今日营收""今日订单"—— 开着面板等人下单时，这些数字不会自己变，
 * 商家看到的是**十分钟前的营业额**，容易误判（"今天怎么一单都没有"）。
 *
 * 比订单页慢（数字没有订单列表那么急）。
 */
useAutoRefresh(loadStatistics, { intervalMs: 60_000 })

/**
 * 巡检结果的过期阈值（小时）
 *
 * 与服务端 `healthCheckController.js` 的 STALE_AFTER_HOURS 保持一致：
 * 定时器每日 09:10 跑一次 → 36 小时还没跑 = 至少漏了一次。
 *
 * 服务端一旦返回 stale 字段就以服务端为准（两边都算，取「或」）。
 */
const HEALTH_STALE_AFTER_HOURS = 36

/** 距 checkedAt 过了多少小时（算不出返回 null） */
const localAgeHours = (checkedAt) => {
  if (!checkedAt) return null
  const t = Date.parse(checkedAt)
  if (!Number.isFinite(t)) return null
  return Math.round((Date.now() - t) / (60 * 60 * 1000))
}

/**
 * 巡检结果是不是已经过期
 * @param {string|null} checkedAt 巡检完成时间（ISO）
 * @param {boolean|undefined} serverStale 服务端算好的 stale
 */
const isHealthCheckStale = (checkedAt, serverStale) => {
  if (serverStale === true) return true
  const age = localAgeHours(checkedAt)
  if (age == null) return false
  return age > HEALTH_STALE_AFTER_HOURS
}

/**
 * 拉巡检状态。
 *
 * 失败**不影响仪表盘**（它只是个提示）→ 出错就显示"未运行"，不弹错误。
 */
const loadHealthCheck = async () => {
  try {
    const { useAdminStore } = await import('../stores/admin.js')
    const adminStore = useAdminStore()
    const res = await adminStore.apiRequest('/api/admin/health-check', { method: 'GET' })
    if (!res.ok) return
    const body = await res.json()
    if (body.success && body.data) {
      const checkedAt = body.data.checkedAt || null
      healthCheck.value = {
        available: !!body.data.available,
        ok: !!body.data.ok,
        checks: body.data.checks || [],
        failedCount: body.data.failedCount || 0,
        reason: body.data.reason || '',
        checkedAt,
        // 过期判定（第 8 轮）：服务端字段 + 前端本地兜底，取或
        stale: isHealthCheckStale(checkedAt, body.data.stale),
        ageHours: body.data.ageHours ?? localAgeHours(checkedAt)
      }
    }
  } catch {
    /* 读不到就保持"未运行" */
  }
}

onMounted(() => {
  loadStatistics()
  loadHealthCheck()
})
</script>

<style scoped>
.dashboard {
  padding: 0;
}

/* R178：KPI、图表与巡检共用同一套轻量卡片语言。 */
.stats-card,
.chart-card,
.health-card {
  border: 1px solid var(--admin-card-border, #e2e8f0);
  border-radius: var(--admin-card-radius, 12px);
  background: #fff;
  box-shadow: var(--admin-card-shadow, 0 2px 8px rgba(15, 23, 42, 0.045));
}

.stats-card:hover,
.chart-card:hover {
  border-color: #d7e0ea;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.08);
}

.stats-section {
  margin-bottom: 20px;
}

/* 生产巡检状态卡：红绿一眼可辨，别做成"又一个要展开才看得懂的列表") */
.health-section {
  margin-bottom: 20px;
}

.health-card :deep(.el-card__body) {
  padding: 16px 20px;
}

.health-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.health-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
  color: #303133;
}

.health-status {
  font-size: 13px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 10px;
}
.health-status.ok { background: #f0fdf4; color: #15803d; }
.health-status.bad { background: #fef2f2; color: #b91c1c; }
.health-status.unknown { background: #f1f5f9; color: #475569; }

.health-list {
  margin: 12px 0 0;
  padding: 0;
  list-style: none;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px 24px;
}

.health-list li {
  display: grid;
  grid-template-columns: 14px minmax(88px, auto) minmax(0, 1fr);
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  font-size: 12px;
  line-height: 1.5;
  color: #606266;
}

.health-list li.ok .health-dot { color: #67c23a; }
.health-list li.bad .health-dot { color: #f56c6c; }
.health-list li.bad .health-name { color: #f56c6c; font-weight: 600; }

.health-reason { margin: 8px 0 0; font-size: 13px; color: #909399; }
.health-list .health-reason {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.health-time { margin: 8px 0 0; font-size: 12px; color: #a8abb2; }
.health-stale {
  margin: 8px 0 0;
  font-size: 13px;
  font-weight: 600;
  color: #e6a23c;
}
.health-stale-age { font-weight: 400; color: #a8abb2; margin-left: 6px; }

/* 今日待办：比"累计数据"更重要，所以放在更上面 */
.todo-section {
  margin-bottom: 24px;
}

/**
 * 待办卡用 CSS grid 而不是 el-row/el-col。
 *
 * 为什么：el-col 的 span 只有 24 等分可用，六张卡挤在一行时每张只有 ~87px ——
 * "低库存"三个字被挤成两行，"฿400.00" 直接撑出横向滚动条。
 * grid 可以按**可用宽度**决定每行几张：宽屏 6 张一排，窄屏 3 张、2 张，
 * 卡片宽度始终够放下数字和标签。
 */
.todo-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(164px, 1fr));
  gap: 16px;
}

.section-heading {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 12px;
}

.section-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: #303133;
}

.section-hint {
  font-size: 12px;
  color: #909399;
}

/* 可点击的待办卡：鼠标形状 + 焦点环，键盘也能用 */
.stats-card--action {
  cursor: pointer;
}

.stats-card--action:focus-visible {
  outline: 2px solid #409eff;
  outline-offset: 2px;
}

.stats-action-hint {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  margin-top: 6px;
  font-size: 12px;
  color: #409eff;
  opacity: 0;
  transform: translateX(-4px);
  transition: opacity 150ms cubic-bezier(0.4, 0, 0.2, 1),
    transform 150ms cubic-bezier(0.4, 0, 0.2, 1);
}

.stats-card--action:hover .stats-action-hint,
.stats-card--action:focus-visible .stats-action-hint {
  opacity: 1;
  transform: translateX(0);
}

/* 数字为 0 时淡化 —— 一眼看出"今天没待办"，而不是以为没加载出来 */
.stats-card--zero .stats-value,
.stats-card--zero .stats-label {
  color: #c0c4cc;
}

.stats-card--zero .stats-icon {
  opacity: 0.35;
}

/* 金额位数多，收紧一档保证五列布局下也完整可读。 */
.stats-value--amount {
  font-size: 20px;
  letter-spacing: -0.02em;
}

/* 极简高级风：stagger 入场（克制感） */
@keyframes admin-slide-up {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: translateY(0); }
}
.admin-stagger {
  animation: admin-slide-up 300ms cubic-bezier(0.22, 1, 0.36, 1) backwards;
  animation-delay: calc(var(--ui-stagger-index, 0) * 60ms);
}

.stats-card {
  position: relative;
  cursor: default;
  transition: transform 150ms cubic-bezier(0.4, 0, 0.2, 1),
    border-color 150ms cubic-bezier(0.4, 0, 0.2, 1),
    box-shadow 150ms cubic-bezier(0.4, 0, 0.2, 1);
  /* 用 min-height 而不是固定 height —— 待办卡多一行"去处理"提示，别把内容挤出去 */
  min-height: 112px;
}
.stats-card:hover {
  transform: translateY(-2px);
}

.stats-card :deep(.el-card__body) {
  padding: 18px;
  display: flex;
  align-items: center;
}

.stats-content {
  flex: 1;
  /* flex 子项默认 min-width:auto → 内容比容器宽时会撑出滚动条 */
  min-width: 0;
}

.stats-value {
  font-size: 28px;
  font-weight: 600;
  color: #303133;
  line-height: 1;
  margin-bottom: 8px;
  /* 窄屏允许必要时换行，但不能把金额悄悄截成 ฿400… */
  white-space: normal;
  overflow-wrap: anywhere;
  overflow: hidden;
}

.stats-label {
  font-size: 14px;
  color: #909399;
}

.stats-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 44px;
  height: 44px;
  margin-left: 12px;
  border-radius: 12px;
  background: #f8fafc;
}

/* 图表区域 */
.charts-section {
  margin-bottom: 20px;
}

.chart-card {
  height: 360px;
}

.chart-card :deep(.el-card__header) {
  padding: 16px 20px;
}

.chart-card :deep(.el-card__body) {
  padding: 0;
  height: calc(100% - 60px);
}

.chart-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.chart-header h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: #303133;
}

.chart-subtitle {
  font-size: 12px;
  color: #909399;
}

.chart-container {
  height: 100%;
  padding: 20px;
}

.chart {
  height: 100%;
  width: 100%;
}

.no-data {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: #909399;
  font-size: 14px;
}

/* 响应式设计 */
@media (max-width: 1200px) {
  .stats-card {
    margin-bottom: 20px;
  }
  
  .charts-section .el-col {
    margin-bottom: 20px;
  }
}

@media (max-width: 768px) {
  .stats-value {
    font-size: 24px;
  }

  .stats-value--amount {
    font-size: clamp(18px, 5.2vw, 24px);
    line-height: 1.15;
  }

  .stats-card :deep(.el-card__body) {
    padding: 14px;
  }

  .stats-icon {
    width: 36px;
    height: 36px;
    margin-left: 8px;
  }

  .chart-card {
    height: 300px;
  }

  .health-list {
    grid-template-columns: minmax(0, 1fr);
  }

  .health-card :deep(.el-card__body) {
    padding: 16px;
  }
}
</style>
