<template>
  <div class="users-management">
    <!-- 搜索和筛选 -->
    <div class="filter-section">
      <el-card>
        <el-form :model="searchForm" inline class="search-form">
          <el-form-item :label="t('users.email')">
            <el-input
              v-model="searchForm.email"
              :placeholder="t('users.enterEmail')"
              clearable
              style="width: 200px"
            />
          </el-form-item>
          
          <el-form-item :label="t('users.phone')">
            <el-input
              v-model="searchForm.phone"
              :placeholder="t('users.enterPhone')"
              clearable
              style="width: 200px"
            />
          </el-form-item>
          
          <el-form-item :label="t('users.referralCode')">
            <el-input
              v-model="searchForm.referral_code"
              :placeholder="t('users.enterReferralCode')"
              clearable
              style="width: 200px"
            />
          </el-form-item>
          
          <el-form-item>
            <el-button type="primary" @click="handleSearch" :loading="isLoading">
              <AppIcon name="search" />
              {{ t('users.search') }}
            </el-button>
            <el-button @click="resetSearch">
              <AppIcon name="refresh" />
              {{ t('users.reset') }}
            </el-button>
          </el-form-item>
        </el-form>
      </el-card>
    </div>

    <div class="admin-module-toolbar">
      <el-button type="success" @click="openExportTasks('users')">
        <AppIcon name="download" />
        {{ t('users.exportUsers') }}
      </el-button>
      <!-- CSV 批量导入客户（运营手上有一份客户名单要变成账号） -->
      <el-button @click="openCsvImport">
        <AppIcon name="upload" />
        {{ t('csv.importTitle') }}
      </el-button>
      <el-button @click="exportCsv">
        <AppIcon name="download" />
        {{ t('csv.exportTitle') }}
      </el-button>
    </div>

    <!-- CSV 导入对话框 -->
    <CsvImportDialog
      ref="csvImportRef"
      type="users"
      subject-key="nickname"
      :hint="t('users.csvHint')"
      :valid-columns="userCsvColumns"
      @imported="loadUsers"
    />

    <!-- 异步导出任务（大数据量走后台生成，避免请求超时） -->
    <ExportTaskDialog
      v-model="showExportTasks"
      :default-type="exportTaskType"
      :params="exportParams"
    />

    <!-- 用户统计 -->
    <div class="stats-section">
      <el-row :gutter="20">
        <el-col :span="6">
          <el-card class="stats-card">
            <div class="stats-content">
              <div class="stats-value">{{ totalUsers }}</div>
              <div class="stats-label">{{ t('users.totalUsers') }}</div>
            </div>
            <AppIcon name="user" class="stats-icon"/>
          </el-card>
        </el-col>
        <el-col :span="6">
          <el-card class="stats-card">
            <div class="stats-content">
              <div class="stats-value">{{ todayRegistrations }}</div>
              <div class="stats-label">{{ t('users.newUsersToday') }}</div>
            </div>
            <AppIcon name="plus" class="stats-icon"/>
          </el-card>
        </el-col>
        <el-col :span="6">
          <el-card class="stats-card">
            <div class="stats-content">
              <div class="stats-value">{{ weekRegistrations }}</div>
              <div class="stats-label">{{ t('users.newUsersThisWeek') }}</div>
            </div>
            <AppIcon name="analytics" class="stats-icon"/>
          </el-card>
        </el-col>
        <el-col :span="6">
          <el-card class="stats-card">
            <div class="stats-content">
              <div class="stats-value">{{ monthRegistrations }}</div>
              <div class="stats-label">{{ t('users.newUsersThisMonth') }}</div>
            </div>
            <AppIcon name="calendar" class="stats-icon"/>
          </el-card>
        </el-col>
      </el-row>
    </div>

    <!-- 用户列表 -->
    <div class="table-section">
      <el-card>
        <template #header>
          <div class="table-header">
            <span>{{ t('users.title') }}</span>
            <span class="table-info">{{ t('users.totalUsers') }} {{ totalUsers }}</span>
          </div>
        </template>

        <div class="table-wrapper">
          <el-table
          :data="userList"
          v-loading="isLoading"
          :aria-busy="isLoading"
          stripe
          border
          style="width: 100%"
          :default-sort="{ prop: 'created_at', order: 'descending' }"
          table-layout="fixed"
          class="user-table"
        
            :empty-text="t('common.noData')">
          <el-table-column prop="id" :label="t('users.id')" width="60" align="center" />

          <el-table-column :label="t('users.nickname')" width="165" min-width="145">
            <template #default="scope">
              <div class="user-nickname-cell">
                <el-avatar
                  :size="44"
                  :src="adminAvatarSrc(scope.row.avatar_url)"
                  class="user-list-avatar"
                >
                  {{ nicknameInitial(scope.row.nickname) }}
                </el-avatar>
                <div class="user-nickname-text">
                  <span class="nickname-line" :title="scope.row.nickname || ''">
                    {{ scope.row.nickname || t('common.notSet') }}
                  </span>
                </div>
              </div>
            </template>
          </el-table-column>

          <el-table-column :label="t('users.phone')" width="160" min-width="150">
            <template #default="scope">
              <div class="user-phone">
                <div class="phone-display" v-if="scope.row.phone">
                  <CountryFlag :country-code="scope.row.country_code || '+66'" />
                  <span class="country-code">{{ scope.row.country_code || '+66' }}</span>
                  <span class="phone-number">{{ scope.row.phone }}</span>
                </div>
                <span v-else class="no-phone">{{ t('common.notSet') }}</span>
              </div>
            </template>
          </el-table-column>

          <el-table-column :label="t('users.email')" width="165" min-width="145">
            <template #default="scope">
              <div class="user-email">
                {{ scope.row.email || t('common.notSet') }}
              </div>
            </template>
          </el-table-column>

          <el-table-column :label="t('users.referredBy')" width="100" min-width="90">
            <template #default="scope">
              <div class="referrer-info">
                <span v-if="scope.row.referred_by_code" class="referrer-code">
                  {{ scope.row.referred_by_code }}
                </span>
                <span v-else class="no-referrer">{{ t('common.none') }}</span>
              </div>
            </template>
          </el-table-column>

          <el-table-column :label="t('users.status')" width="90" align="center">
            <template #default="scope">
              <el-tag 
                :type="scope.row.is_active ? 'success' : 'danger'"
                size="small"
              >
                {{ scope.row.is_active ? t('users.active') : t('users.inactive') }}
              </el-tag>
            </template>
          </el-table-column>

          <el-table-column :label="t('users.registrationTime')" width="145" align="center">
            <template #default="scope">
              <div class="registration-time">
                <div class="datetime">{{ formatDateTime(scope.row.created_at) }}</div>
              </div>
            </template>
          </el-table-column>

          <el-table-column :label="t('users.actions')" width="110" align="center" fixed="right" class-name="col-actions">
            <template #default="scope">
              <!-- 加载中禁用（第 86 轮 · M6）：旧行还在时操作会作用在错的行上 -->
              <el-dropdown trigger="click" :disabled="isLoading" @command="(cmd) => handleUserAction(cmd, scope.row)">
                <el-button size="small" :loading="scope.row.updating">
                  {{ t('users.actions') }}<AppIcon name="chevronDown" class="el-icon--right"/>
                </el-button>
                <template #dropdown>
                  <el-dropdown-menu>
                    <el-dropdown-item command="detail">{{ t('users.viewDetails') }}</el-dropdown-item>
                    <el-dropdown-item command="orders">{{ t('users.viewOrders') }}</el-dropdown-item>
                    <el-dropdown-item
                      v-if="adminStore.isAdminOrAbove"
                      command="toggle"
                      divided
                      :disabled="scope.row.updating"
                    >
                      {{ scope.row.is_active ? t('users.ban') : t('users.unban') }}
                    </el-dropdown-item>
                    <!--
                      重置客户密码与注销账号都是**账号级高危操作**，后端要求 admin/super_admin
                      （adminRoutes.js: requireUserAdmin）。原来界面不拦 → 操作员点了只得到
                      "权限不足"。现在按后端同一把尺子隐藏。
                    -->
                    <el-dropdown-item
                      v-if="adminStore.isAdminOrAbove"
                      command="resetPassword"
                      divided
                      :disabled="!scope.row.is_active"
                    >
                      {{ t('users.resetPassword') }}
                    </el-dropdown-item>
                    <!--
                      一次性改密链接（第 77 轮）：
                      客户自助重置依赖短信通道，线上没配 → 只能靠这条。
                      链接里只有随机令牌（不是密码），用户点开自己设密码 ——
                      传达链接比传达密码安全（转发/截图都不等于泄露账号）。
                    -->
                    <el-dropdown-item
                      v-if="adminStore.isAdminOrAbove"
                      command="createResetLink"
                      :disabled="!scope.row.is_active"
                    >
                      {{ t('users.createResetLink') }}
                    </el-dropdown-item>
                    <!--
                      注销账号（第 46 轮）：之前**只有客户能自助注销**（要输密码），
                      运营遇到"客户要求删号"只能手工改库。
                      这里是匿名化（历史订单/积分保留），不是物理删数据。
                    -->
                    <el-dropdown-item
                      v-if="adminStore.isAdminOrAbove"
                      command="delete"
                      divided
                      :disabled="!scope.row.is_active"
                    >
                      {{ t('users.deleteAccount') }}
                    </el-dropdown-item>
                  </el-dropdown-menu>
                </template>
              </el-dropdown>
            </template>
          </el-table-column>
        </el-table>
        </div>

        <!-- 分页 -->
        <div class="pagination-wrapper">
          <el-pagination
            v-model:current-page="currentPage"
            v-model:page-size="pageSize"
            :page-sizes="[10, 20, 50, 100]"
            :small="false"
            :disabled="isLoading"
            :background="true"
            layout="total, sizes, prev, pager, next, jumper"
            :total="totalUsers"
            @size-change="handleSizeChange"
            @current-change="handleCurrentChange"
          />
        </div>
      </el-card>
    </div>

    <!-- 用户详情对话框 -->
    <el-dialog
      v-model="showUserDialog"
      :title="t('users.userDetails')"
      width="800px"
      :before-close="closeUserDialog"
    >
      <div v-if="selectedUser" class="user-detail">
        <!-- Basic Information -->
        <div class="detail-section">
          <h4 class="section-title">{{ t('users.basicInfo') }}</h4>
          <el-descriptions :column="2" border>
            <el-descriptions-item :label="t('users.id')">{{ selectedUser.id }}</el-descriptions-item>
            <el-descriptions-item :label="t('users.nickname')" :span="2">
              <div class="detail-nickname-row">
                <el-avatar
                  :size="56"
                  :src="adminAvatarSrc(selectedUser.avatar_url)"
                  class="detail-user-avatar"
                >
                  {{ nicknameInitial(selectedUser.nickname) }}
                </el-avatar>
                <span class="detail-nickname-text">{{ selectedUser.nickname || t('common.notSet') }}</span>
              </div>
            </el-descriptions-item>
            <el-descriptions-item :label="t('users.email')">{{ selectedUser.email }}</el-descriptions-item>
            <el-descriptions-item :label="t('users.phone')">
              <div v-if="selectedUser.phone" class="phone-detail">
                <CountryFlag :country-code="selectedUser.country_code || '+66'" />
                <span class="country-code">{{ selectedUser.country_code || '+66' }}</span>
                <span class="phone-number">{{ selectedUser.phone }}</span>
              </div>
              <span v-else>{{ t('common.notSet') }}</span>
            </el-descriptions-item>
            <el-descriptions-item :label="t('users.referredBy')">
              <el-tag v-if="selectedUser.referred_by_code" type="info">{{ selectedUser.referred_by_code }}</el-tag>
              <span v-else class="text-gray">{{ t('common.none') }}</span>
            </el-descriptions-item>
            <el-descriptions-item :label="t('users.registrationTime')" :span="2">
              {{ formatDateTime(selectedUser.created_at) }}
            </el-descriptions-item>
            <el-descriptions-item :label="t('common.updateTime')" :span="2">
              {{ formatDateTime(selectedUser.updated_at) }}
            </el-descriptions-item>
          </el-descriptions>
        </div>

        <!-- Address Information -->
        <div class="detail-section">
          <h4 class="section-title">
            {{ t('users.addresses') }}
            <el-tag v-if="!loadingAddresses" type="info" size="small">
              {{ t('users.addressCount') }}: {{ userAddresses.length }}
            </el-tag>
          </h4>
          
          <div v-if="loadingAddresses" class="loading-container">
            <AppIcon name="refresh" class="is-loading"/>
            <span>{{ t('common.loading') }}</span>
          </div>
          
          <div v-else-if="userAddresses.length === 0" class="no-data">
            <el-empty :description="t('users.noAddresses')" />
          </div>
          
          <div v-else class="address-list">
            <el-card 
              v-for="address in userAddresses" 
              :key="address.id" 
              class="address-card"
              shadow="hover"
            >
              <div class="address-header">
                <div class="contact-info">
                  <span class="contact-name">{{ address.contact_name }}</span>
                  <div class="contact-phone">
                    <CountryFlag :country-code="address.contact_country_code || '+66'" />
                    <span class="country-code">{{ address.contact_country_code || '+66' }}</span>
                    <span class="phone-number">{{ address.contact_phone }}</span>
                  </div>
                </div>
                <div class="address-tags">
                  <el-tag v-if="address.is_default" type="success" size="small">
                    {{ t('users.defaultAddress') }}
                  </el-tag>
                  <el-tag type="info" size="small">
                    {{ getAddressTypeText(address.address_type) }}
                  </el-tag>
                </div>
              </div>
              
              <div class="address-content">
                <div class="full-address">
                  <AppIcon name="location" />
                  <span>{{ formatAddress(address) }}</span>
                </div>
                <div v-if="address.postal_code" class="postal-code">
                  <span class="label">{{ t('users.postalCode') }}:</span>
                  <span class="value">{{ address.postal_code }}</span>
                </div>
              </div>
            </el-card>
          </div>
        </div>
      </div>
      
      <template #footer>
        <el-button @click="closeUserDialog">{{ t('common.close') }}</el-button>
        <el-button
          v-if="selectedUser"
          type="primary"
          @click="goUserOrders(selectedUser); closeUserDialog()"
        >
          {{ t('users.viewOrders') }}
        </el-button>
      </template>
    </el-dialog>
    <!-- 重置密码结果：临时密码只在这里显示一次 -->
    <el-dialog
      v-model="resetDialogVisible"
      :title="t('users.resetPasswordTitle')"
      width="480px"
      :close-on-click-modal="false"
    >
      <el-alert
        :title="t('users.resetPasswordHint')"
        type="warning"
        :closable="false"
        show-icon
      />
      <div class="reset-password-value">
        <code>{{ resetPasswordValue }}</code>
        <el-button size="small" @click="copyResetPassword">{{ t('users.copyPassword') }}</el-button>
      </div>
      <p class="reset-password-note">{{ t('users.resetPasswordNote') }}</p>
      <template #footer>
        <el-button type="primary" @click="resetDialogVisible = false">{{ t('common.confirm') }}</el-button>
      </template>
    </el-dialog>
    <!-- 一次性改密链接（第 77 轮）：链接只显示一次，让运营复制给客户 -->
    <el-dialog
      v-model="resetLinkDialogVisible"
      :title="t('users.createResetLinkTitle')"
      width="520px"
      :close-on-click-modal="false"
    >
      <el-alert
        :title="t('users.createResetLinkHint')"
        type="info"
        :closable="false"
        show-icon
      />
      <div class="reset-password-value">
        <code>{{ resetLinkValue }}</code>
        <el-button size="small" @click="copyResetLink">{{ t('users.copyLink') }}</el-button>
      </div>
      <p class="reset-password-note">{{ t('users.createResetLinkNote') }}</p>
      <template #footer>
        <el-button type="primary" @click="resetLinkDialogVisible = false">{{ t('common.confirm') }}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import AppIcon from '../components/AppIcon.vue'
import { useAdminStore } from '../stores/admin.js'
import { ref, onMounted, computed } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import 'element-plus/es/components/message/style/css'
import 'element-plus/es/components/message-box/style/css'

import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { userAPI } from '../api/users.js'
import CountryFlag from '../components/CountryFlag.vue'
import CsvImportDialog from '../components/CsvImportDialog.vue'
import api from '../api/index.js'
import ExportTaskDialog from '../components/ExportTaskDialog.vue'
import { usePersistentFilters } from '../composables/usePersistentFilters.js'
import { useAutoSearch } from '../composables/useAutoSearch.js'

// 管理端 store（模板里要用 adminStore.isAdminOrAbove 等权限判断）
const adminStore = useAdminStore()

const { t, locale } = useI18n()
const router = useRouter()

const adminAvatarSrc = (url) => {
  if (!url) return undefined
  if (url.startsWith('http://') || url.startsWith('https://')) return url
  return url
}

const nicknameInitial = (name) => {
  const s = (name && String(name).trim()) || ''
  if (!s) return '?'
  const ch = s[0]
  return /[\u4e00-\u9fff]/.test(ch) ? ch : ch.toUpperCase()
}

// 用户管理页面已加载

// 使用store
// 响应式数据
const isLoading = ref(false)
// 异步导出任务对话框
const showExportTasks = ref(false)
const exportTaskType = ref('users')
const userList = ref([])
const totalUsers = ref(0)
const currentPage = ref(1)
const pageSize = ref(20)

// 后端新增用户统计（新契约 /api/admin/users 响应的 stats 字段）；无该字段时回退到当前页计算
const serverStats = ref(null)

// 搜索表单
const searchForm = usePersistentFilters('users', {

  email: '',
  phone: '',
  referral_code: ''
})

// 导出沿用当前列表的筛选条件，保证「导出的就是列表里看到的那批」
const exportParams = computed(() => ({
  email: searchForm.email || undefined,
  phone: searchForm.phone || undefined,
  referral_code: searchForm.referral_code || undefined
}))

// 用户详情对话框
const showUserDialog = ref(false)
const selectedUser = ref(null)
const userAddresses = ref([])
const loadingAddresses = ref(false)

// 统计数据计算
const todayRegistrations = computed(() => {
  const s = serverStats.value
  if (s && Number.isFinite(Number(s.today))) return Number(s.today)

  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const tomorrow = new Date(today)
  tomorrow.setDate(tomorrow.getDate() + 1)
  
  return userList.value.filter(user => {
    const userDate = new Date(user.created_at)
    return userDate >= today && userDate < tomorrow
  }).length
})

const weekRegistrations = computed(() => {
  const s = serverStats.value
  if (s && Number.isFinite(Number(s.week))) return Number(s.week)

  const now = new Date()
  const startOfWeek = new Date(now)
  startOfWeek.setDate(now.getDate() - now.getDay()) // 本周开始（周日）
  startOfWeek.setHours(0, 0, 0, 0)
  
  return userList.value.filter(user => {
    const userDate = new Date(user.created_at)
    return userDate >= startOfWeek
  }).length
})

const monthRegistrations = computed(() => {
  const s = serverStats.value
  if (s && Number.isFinite(Number(s.month))) return Number(s.month)

  const now = new Date()
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1)
  
  return userList.value.filter(user => {
    const userDate = new Date(user.created_at)
    return userDate >= startOfMonth
  }).length
})

// 加载用户列表
/* ---------------- CSV 批量导入 / 导出 ---------------- */

const csvImportRef = ref(null)
const openCsvImport = () => {
  csvImportRef.value?.open()
}

/** 预览表里"可导入行"显示的列（与后端 CSV 列一致） */
const userCsvColumns = [
  { key: 'nickname', label: t('users.nickname'), minWidth: 120 },
  { key: 'phone', label: t('users.phone'), width: 130 },
  { key: 'email', label: t('users.email'), minWidth: 160 }
]

/** 导出用户为 CSV（财务/运营核对名单用） */
const exportCsv = async () => {
  try {
    const res = await api.get('/admin/users/export.csv', { responseType: 'blob' })
    const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `users-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || t('common.error'))
  }
}

/**
 * 请求序号守卫：连续点「下一页」会并发发起多个请求，
 * 慢的那个后到会覆盖快的 → **表格内容和分页器页码对不上**
 * （运营以为漏了数据），导出/改状态还会作用在错的行上。
 */
let userLoadSeq = 0

const loadUsers = async () => {
  const seq = ++userLoadSeq
  try {
    isLoading.value = true
    // 筛选/翻页时先清空旧行（第 86 轮 · M6）：
    // 旧行留着 → 运营以为那是新筛选的结果，据此改状态/删除 → **改错行**
    userList.value = []
    totalUsers.value = 0
    const params = {
      page: currentPage.value,
      pageSize: pageSize.value,
      email: searchForm.email || undefined,
      phone: searchForm.phone || undefined,
      referral_code: searchForm.referral_code || undefined
    }
    
    const response = await userAPI.getAllUsers(params)
    if (seq !== userLoadSeq) return   // 已有更新的请求在途，丢弃过期响应

    if (response.data.success) {
      userList.value = response.data.data.users
      totalUsers.value = response.data.data.pagination.total
      serverStats.value = response.data.data?.stats || null
      // 用户数据加载完成

      // 操作后当前页可能超出新的总页数，自动回退到最后一页再加载
      const totalPages = Math.ceil(totalUsers.value / pageSize.value)
      if (totalPages > 0 && currentPage.value > totalPages) {
        currentPage.value = totalPages
        await loadUsers()
        return
      }
    } else {
      ElMessage.error(t('users.messages.loadFailed') + ': ' + response.data.message)
    }
  } catch (error) {
    console.error('加载用户数据失败:', error)
    ElMessage.error(t('users.messages.loadFailed') + ': ' + (error.response?.data?.message || error.message))
  } finally {
    if (seq === userLoadSeq) isLoading.value = false
  }
}

// 搜索用户
const handleSearch = () => {
  autoSearch?.markSearched?.()
  currentPage.value = 1
  loadUsers()
}

// 筛选条件改动 → 自动搜索（debounce 300ms），省掉每次"打字后再点搜索"
const autoSearch = useAutoSearch(searchForm, handleSearch)

// 重置搜索
const resetSearch = () => {
  Object.assign(searchForm, {
    email: '',
    phone: '',
    referral_code: ''
  })
  currentPage.value = 1
  loadUsers()
  autoSearch?.markSearched?.()
}

// 打开导出任务对话框
const openExportTasks = (type = 'users') => {
  exportTaskType.value = type
  showExportTasks.value = true
}

// 跳转订单管理并按该用户筛选
const goUserOrders = (user) => {
  if (!user?.id) return
  const phone = user.phone
    ? `${user.country_code || ''}${user.phone}`
    : ''
  const keyword = phone || user.nickname || user.username || String(user.id)
  router.push({ name: 'Orders', query: { keyword } })
}

// 操作列下拉菜单统一分发：窄列 + fixed 共存，避免宽操作列遮挡业务列
const handleUserAction = (command, row) => {
  if (command === 'detail') return viewUserDetail(row)
  if (command === 'orders') return goUserOrders(row)
  if (command === 'toggle') return toggleUserStatus(row)
  if (command === 'resetPassword') return resetUserPassword(row)
  if (command === 'createResetLink') return createResetLink(row)
  if (command === 'delete') return deleteUserAccount(row)
}

/**
 * 管理端辅助重置客户密码。
 *
 * 客户忘记密码时的自助重置依赖短信通道（线上没配 → 永远回不来），
 * 这里补上运营侧的兜底：临时密码 + 首次登录强制改密。
 */
const resetDialogVisible = ref(false)
const resetPasswordValue = ref('')
/** 一次性改密链接（第 77 轮） */
const resetLinkDialogVisible = ref(false)
const resetLinkValue = ref('')

const resetUserPassword = async (user) => {
  try {
    await ElMessageBox.confirm(
      t('users.resetPasswordConfirm', { name: user.nickname || user.username || user.id }),
      t('users.resetPasswordTitle'),
      { type: 'warning', confirmButtonText: t('common.confirm'), cancelButtonText: t('common.cancel') }
    )
  } catch {
    return
  }

  try {
    const res = await userAPI.resetPassword(user.id)
    if (res?.data?.success) {
      resetPasswordValue.value = res.data.data.temporaryPassword
      resetDialogVisible.value = true
    } else {
      ElMessage.error(res?.data?.message || t('common.error'))
    }
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || t('common.error'))
  }
}

/**
 * 生成一次性改密链接（第 77 轮）。
 *
 * 不弹确认框：它**不改密码**（不改任何账号状态），
 * 只是生成一个链接给客户 —— 拿到链接的人才能改密。
 */
const createResetLink = async (user) => {
  try {
    const res = await userAPI.createPasswordResetLink(user.id)
    if (res?.data?.success) {
      resetLinkValue.value = res.data.data.url
      resetLinkDialogVisible.value = true
    } else {
      ElMessage.error(res?.data?.message || t('common.error'))
    }
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || t('common.error'))
  }
}

const copyResetLink = async () => {
  try {
    await navigator.clipboard.writeText(resetLinkValue.value)
    ElMessage.success(t('common.copySuccess'))
  } catch {
    ElMessage.error(t('common.error'))
  }
}

const copyResetPassword = async () => {
  try {
    await navigator.clipboard.writeText(resetPasswordValue.value)
    ElMessage.success(t('common.copySuccess'))
  } catch {
    ElMessage.error(t('common.error'))
  }
}

// 查看用户详情
/**
 * 注销用户（第 46 轮）：匿名化 + 停用 + 会话立即失效。
 * 二次确认，且必须打"注销"两个字，避免误点。
 */
const deleteUserAccount = async (user) => {
  try {
    await ElMessageBox.confirm(
      t('users.deleteAccountConfirm', { nickname: user.nickname || user.username || user.id }),
      t('users.deleteAccountTitle'),
      {
        confirmButtonText: t('users.deleteAccountConfirmBtn'),
        cancelButtonText: t('common.cancel'),
        type: 'warning'
      }
    )
  } catch {
    return // 用户取消
  }
  try {
    const response = await adminStore.apiRequest(`/api/admin/users/${user.id}`, {
      method: 'DELETE'
    })
    const data = await response.json()
    if (data.success) {
      ElMessage.success(t('users.deleteAccountSuccess'))
      await loadUsers()
    } else {
      ElMessage.error(data.message || t('users.deleteAccountFailed'))
    }
  } catch (error) {
    ElMessage.error(error?.message || t('users.deleteAccountFailed'))
  }
}

const viewUserDetail = async (user) => {
  selectedUser.value = user
  showUserDialog.value = true
  
  // 加载用户地址
  await loadUserAddresses(user.id)
}

/**
 * 加载用户地址（详情弹层里的次级 loader）
 *
 * 也有请求序号守卫（第 86 轮 · M5）：连续点两个用户 → 两个地址请求并发，
 * 慢的那个后到会覆盖快的 → **弹层里显示的是上一个用户的地址**。
 */
let userAddressLoadSeq = 0

const loadUserAddresses = async (userId) => {
  // seq 必须在 try 外声明：finally 块会访问它
  const seq = ++userAddressLoadSeq
  try {
    loadingAddresses.value = true
    userAddresses.value = []

    const response = await userAPI.getUserAddresses(userId)
    if (seq !== userAddressLoadSeq) return   // 已有更新的请求在途，丢弃过期响应
    if (response.data.success) {
      userAddresses.value = response.data.data || []
    } else {
      if (seq !== userAddressLoadSeq) return
      console.error('获取用户地址失败:', response.data.message)
    }
  } catch (error) {
    if (seq !== userAddressLoadSeq) return
    console.error('获取用户地址失败:', error)
    ElMessage.error(t('users.messages.addressLoadFailed'))
  } finally {
    if (seq === userAddressLoadSeq) loadingAddresses.value = false
  }
}

// 关闭用户详情对话框
const closeUserDialog = () => {
  showUserDialog.value = false
  selectedUser.value = null
  userAddresses.value = []
}

// 获取地址类型文本
const getAddressTypeText = (type) => {
  const typeMap = {
    'home': t('users.home'),
    'office': t('users.office'),
    'company': t('users.office'), // 第 45 轮：历史别名
    'other': t('users.other')
  }
  return typeMap[type] || t('users.other')
}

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
  
  // 如果没有分离的省市区信息，使用full_address作为后备
  if (!regionPart && address.full_address) {
    return address.full_address
  }
  
  return regionPart || '地址信息不完整'
}

// 切换用户状态（启用/禁用）
const toggleUserStatus = async (user) => {
  const confirmMessage = user.is_active ? t('users.messages.confirmBan') : t('users.messages.confirmUnban')
  
  try {
    await ElMessageBox.confirm(
      confirmMessage,
      t('common.confirm'),
      {
        confirmButtonText: t('common.confirm'),
        cancelButtonText: t('common.cancel'),
        type: 'warning'
      }
    )
    
    // 设置加载状态
    user.updating = true
    
    // 调用API更新用户状态
    
    const response = await adminStore.apiRequest(`/api/admin/users/${user.id}/status`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        is_active: !user.is_active
      })
    })
    
    if (response.ok) {
      const data = await response.json()
      if (data.success) {
        // 更新本地数据
        user.is_active = !user.is_active
        const successMessage = user.is_active ? t('users.messages.unbanSuccess') : t('users.messages.banSuccess')
        ElMessage.success(successMessage)
      } else {
        const failMessage = user.is_active ? t('users.messages.banFailed') : t('users.messages.unbanFailed')
        ElMessage.error(data.message || failMessage)
      }
    } else {
      const errorData = await response.json()
      const failMessage = user.is_active ? t('users.messages.banFailed') : t('users.messages.unbanFailed')
      ElMessage.error(errorData.message || failMessage)
    }
    
  } catch (error) {
    if (error !== 'cancel') {
      console.error('用户状态切换失败:', error)
      const failMessage = user.is_active ? t('users.messages.banFailed') : t('users.messages.unbanFailed')
      ElMessage.error(failMessage)
    }
  } finally {
    user.updating = false
  }
}

// 分页处理
const handleSizeChange = (size) => {
  pageSize.value = size
  currentPage.value = 1
  loadUsers()
}

const handleCurrentChange = (page) => {
  currentPage.value = page
  loadUsers()
}

const formatDateTime = (dateString) => {
  if (!dateString) return ''
  const date = new Date(dateString)
  
  // 获取今天日期，用于判断是否为今天
  const today = new Date()
  const isToday = date.toDateString() === today.toDateString()
  
  // 如果是今天，只显示时间
  if (isToday) {
    return `${t('common.today')} ${date.toLocaleTimeString(locale.value, { hour12: false, hour: '2-digit', minute: '2-digit' })}`
  }
  
  // 检查是否为今年
  const isThisYear = date.getFullYear() === today.getFullYear()
  
  if (isThisYear) {
    // 今年：月-日 时:分（走 locale，切换语言时格式随之变化）
    return date.toLocaleString(locale.value, {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    })
  } else {
    // 跨年：年-月-日 时:分
    return date.toLocaleString(locale.value, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    })
  }
}

// 组件挂载时加载数据
onMounted(() => {
  loadUsers()
})
</script>

<style scoped>
.users-management {
  padding: 0;
}

.filter-section {
  margin-bottom: 20px;
}

.search-form {
  margin: 0;
}

.stats-section {
  margin-bottom: 20px;
}

.stats-card {
  position: relative;
  cursor: pointer;
  transition: all 0.3s;
}

.stats-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
}

.stats-content {
  padding: 10px 0;
}

.stats-value {
  font-size: 28px;
  font-weight: 600;
  color: #303133;
  line-height: 1;
}

.stats-label {
  font-size: 14px;
  color: #909399;
  margin-top: 8px;
}

.stats-icon {
  position: absolute;
  right: 20px;
  top: 50%;
  transform: translateY(-50%);
  font-size: 32px;
  color: #409EFF;
  opacity: 0.3;
}

.table-section {
  margin-bottom: 20px;
}

.table-wrapper {
  overflow-x: auto;
}

.table-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-weight: 600;
  color: #303133;
}

.table-info {
  color: #909399;
  font-size: 14px;
}

.user-table {
  font-size: 14px;
}

.user-table .el-table__cell {
  padding: 8px 12px;
}

.user-table .el-table__body td {
  vertical-align: top;
}

.user-info {
  line-height: 1.5;
}

.user-email {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
  margin-bottom: 4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 280px;
}

.user-nickname-cell {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.user-list-avatar {
  flex-shrink: 0;
  border: 2px solid #ebeef5;
}

.user-nickname-text {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
}

.user-nickname-text .nickname-line {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.35;
}

.detail-nickname-row {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
}

.detail-user-avatar {
  flex-shrink: 0;
  border: 2px solid #ebeef5;
}

.detail-nickname-text {
  font-size: 15px;
  font-weight: 600;
  color: #303133;
}

.user-phone {
  font-size: 12px;
  color: #909399;
  margin-bottom: 2px;
  white-space: nowrap;
}

.user-email {
  font-size: 14px;
  color: #303133;
  white-space: nowrap;
}

.referrer-info {
  font-size: 14px;
  color: #303133;
}

.referrer-code {
  font-family: 'Monaco', 'Consolas', monospace;
  font-size: 12px;
  font-weight: 600;
  background: #f0f9ff;
  color: #0369a1;
  padding: 2px 6px;
  border-radius: 4px;
}

.no-referrer {
  color: #909399;
  font-size: 12px;
}

.referral-code {
  font-size: 14px;
}

.code {
  font-family: 'Monaco', 'Consolas', monospace;
  font-size: 12px;
  font-weight: 600;
  background: #f0f9ff;
  color: #0369a1;
  padding: 2px 6px;
  border-radius: 4px;
}

.no-code {
  color: #909399;
  font-size: 12px;
}

.referral-info {
  line-height: 1.4;
}

.referral-code-row {
  margin-bottom: 4px;
  display: flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}

.code {
  font-family: 'Monaco', 'Consolas', monospace;
  font-size: 11px;
  font-weight: 600;
  background: #f5f7fa;
  padding: 2px 4px;
  border-radius: 3px;
  max-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex-shrink: 0;
}

.no-referral {
  font-size: 13px;
  white-space: nowrap;
}

.text-gray {
  color: #909399;
}

.registration-time {
  text-align: center;
  white-space: nowrap;
}

.datetime {
  font-weight: 500;
  color: #303133;
  font-size: 12px;
  line-height: 1.2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 170px;
}

.pagination-wrapper {
  margin-top: 20px;
  text-align: right;
}

.user-detail {
  margin: 20px 0;
}

.action-buttons {
  display: flex;
  gap: 8px;
  justify-content: center;
  align-items: center;
  white-space: nowrap;
}

.action-buttons .el-button {
  margin: 0 !important;
  min-width: 60px;
  flex-shrink: 0;
}

/* 手机号显示样式 */
.phone-display, .phone-detail {
  display: flex;
  align-items: center;
  gap: 4px;
}

.country-code {
  color: #909399;
  font-size: 12px;
  background: #f5f7fa;
  padding: 1px 4px;
  border-radius: 3px;
  font-family: monospace;
}

.phone-number {
  color: #303133;
  font-family: monospace;
}

.no-phone {
  color: #c0c4cc;
  font-style: italic;
}

/* 用户详情页手机号样式 */
.phone-detail {
  gap: 6px;
}

.phone-detail .country-code {
  font-size: 13px;
  padding: 2px 6px;
}

.phone-detail .phone-number {
  font-size: 14px;
  font-weight: 500;
}

/* 用户详情页样式 */
.user-detail {
  max-height: 70vh;
  overflow-y: auto;
}

.detail-section {
  margin-bottom: 24px;
}

.section-title {
  margin: 0 0 16px 0;
  padding-bottom: 8px;
  border-bottom: 2px solid #e4e7ed;
  font-size: 16px;
  font-weight: 600;
  color: #303133;
  display: flex;
  align-items: center;
  gap: 8px;
}

.loading-container {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 40px;
  color: #909399;
}

.no-data {
  padding: 20px;
}

.address-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.address-card {
  border-radius: 8px;
  transition: all 0.3s ease;
}

.address-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
}

.address-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 12px;
}

.contact-info {
  flex: 1;
}

.contact-name {
  font-size: 16px;
  font-weight: 600;
  color: #303133;
  display: block;
  margin-bottom: 4px;
}

.contact-phone {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  color: #606266;
}

.address-tags {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.address-content {
  padding-top: 12px;
  border-top: 1px solid #f0f2f5;
}

.full-address {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 14px;
  color: #303133;
  line-height: 1.5;
}

.full-address .el-icon {
  color: #909399;
  margin-top: 2px;
  flex-shrink: 0;
}

.postal-code {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: #606266;
}

.postal-code .label {
  color: #909399;
}

.postal-code .value {
  font-family: monospace;
  background: #f5f7fa;
  padding: 2px 6px;
  border-radius: 4px;
  color: #303133;
}
</style>