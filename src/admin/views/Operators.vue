<template>
  <div class="operators-management">
    <div class="admin-module-toolbar">
      <el-button @click="loadAdmins" :loading="loading">
        <AppIcon name="refresh" />
        {{ t('operators.refresh') }}
      </el-button>
      <el-button type="primary" @click="showCreateDialog">
        <AppIcon name="plus" />
        {{ t('operators.addOperator') }}
      </el-button>
    </div>

    <el-card shadow="never" class="table-card">
      <template #header>
        <div class="table-header">
          <span>{{ t('operators.title') }}</span>
          <span class="table-info">{{ administrators.length }}</span>
        </div>
      </template>
      <el-table 
        :data="administrators" 
        v-loading="loading"
        :aria-busy="loading"
        stripe
        border
        table-layout="fixed"
        style="width: 100%"
        class="operators-table"
      
            :empty-text="t('common.noData')">
        <el-table-column prop="id" label="ID" width="80" />
        <el-table-column prop="username" :label="t('operators.username')" min-width="120" />
        <el-table-column :label="t('operators.role')" width="120">
          <template #default="{ row }">
            <el-tag :type="getRoleTagType(row.role)">
              {{ roleText(row.role) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="real_name" :label="t('operators.realName')" min-width="100">
          <template #default="{ row }">
            {{ row.real_name || '-' }}
          </template>
        </el-table-column>
        <el-table-column prop="email" :label="t('operators.email')" min-width="140">
          <template #default="{ row }">
            {{ row.email || '-' }}
          </template>
        </el-table-column>
        <el-table-column :label="t('operators.status')" width="100">
          <template #default="{ row }">
            <el-tag :type="row.is_active ? 'success' : 'danger'">
              {{ row.is_active ? t('operators.enabled') : t('operators.disabled') }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column :label="t('operators.lastLogin')" width="160" min-width="190" class-name="operators-col-last-login">
          <template #default="{ row }">
            <span class="operators-last-login-text">{{ formatLastLogin(row.last_login_at) }}</span>
          </template>
        </el-table-column>
        <el-table-column :label="t('operators.actions')" width="240" fixed="right" class-name="col-actions">
          <template #default="{ row }">
            <el-button 
              size="small" 
              :type="row.is_active ? 'warning' : 'success'"
              :disabled="isProtectedAdmin(row) || loading"
              @click="toggleActive(row)"
            >
              {{ row.is_active ? t('operators.disabled') : t('operators.enabled') }}
            </el-button>
            <!--
              编辑（第 45 轮补上）：后端一直支持改 role / email / real_name / phone，
              但前端只能发 is_active（启停）→ **角色改不了 = 权限分配不了**：
              一个 operator 想升成 admin，只能删掉重建（连用户名都换）。
            -->
            <el-button size="small" type="warning" :disabled="loading" @click="openEdit(row)">
              {{ t('operators.edit') }}
            </el-button>
            <el-button
              v-if="adminStore.isSuperAdmin"
              size="small"
              type="primary"
              :disabled="loading"
              data-testid="operator-reset-password-btn"
              @click="showResetPassword(row)"
            >
              {{ t('operators.resetPassword') }}
            </el-button>
            <el-button 
              size="small" 
              type="danger" 
              :disabled="isProtectedAdmin(row) || loading"
              @click="confirmDelete(row)"
            >
              {{ t('operators.delete') }}
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <!-- 新增操作员对话框 -->
    <el-dialog
      v-model="dialogVisible"
      :title="dialogTitle"
      width="500px"
      @close="resetForm"
    >
      <el-form :model="form" :rules="rules" ref="formRef" label-width="80px">
        <el-form-item :label="t('operators.username')" prop="username">
          <el-input v-model="form.username" :placeholder="t('operators.enterUsername')" />
        </el-form-item>
        <el-form-item :label="t('operators.password')" prop="password">
          <el-input v-model="form.password" type="password" :placeholder="t('operators.passwordLength')" show-password />
        </el-form-item>
        <el-form-item :label="t('operators.realName')" prop="real_name">
          <el-input v-model="form.real_name" :placeholder="t('operators.enterRealName')" />
        </el-form-item>
        <el-form-item :label="t('operators.email')" prop="email">
          <el-input v-model="form.email" :placeholder="t('operators.enterEmail')" />
        </el-form-item>
        <el-form-item :label="t('operators.role')" prop="role">
          <el-select v-model="form.role" :placeholder="t('operators.selectRole')" style="width: 100%">
            <el-option :label="t('role.operator')" value="operator" />
            <el-option :label="t('role.admin')" value="admin" />
          </el-select>
        </el-form-item>
      </el-form>
      
      <template #footer>
        <div class="dialog-footer">
          <el-button @click="dialogVisible = false">{{ t('common.cancel') }}</el-button>
          <el-button type="primary" @click="handleSubmit" :loading="submitting">
            {{ t('common.save') }}
          </el-button>
        </div>
      </template>
    </el-dialog>

    <!-- 编辑操作员对话框（第 45 轮）：角色 / 邮箱 / 姓名 / 手机 -->
    <el-dialog
      v-model="editDialogVisible"
      :title="t('operators.editTitle')"
      width="500px"
    >
      <el-form :model="editForm" label-width="80px">
        <el-form-item :label="t('operators.username')">
          <el-input :model-value="editForm.username" disabled />
        </el-form-item>
        <el-form-item :label="t('operators.realName')">
          <el-input v-model="editForm.real_name" :placeholder="t('operators.enterRealName')" />
        </el-form-item>
        <el-form-item :label="t('operators.email')">
          <el-input v-model="editForm.email" :placeholder="t('operators.enterEmail')" />
        </el-form-item>
        <el-form-item :label="t('operators.phone')">
          <el-input v-model="editForm.phone" :placeholder="t('operators.enterPhone')" />
        </el-form-item>
        <el-form-item :label="t('operators.role')">
          <el-select v-model="editForm.role" :placeholder="t('operators.selectRole')" style="width: 100%">
            <el-option :label="t('role.operator')" value="operator" />
            <el-option :label="t('role.admin')" value="admin" />
            <!-- 只有超管能授予超管（后端也会再挡一次） -->
            <el-option v-if="adminStore.isSuperAdmin" :label="t('role.superAdmin')" value="super_admin" />
          </el-select>
        </el-form-item>
      </el-form>

      <template #footer>
        <div class="dialog-footer">
          <el-button @click="editDialogVisible = false">{{ t('common.cancel') }}</el-button>
          <el-button type="primary" @click="submitEdit" :loading="editing">
            {{ t('common.save') }}
          </el-button>
        </div>
      </template>
    </el-dialog>

    <!-- 重置密码对话框 -->
    <el-dialog
      v-model="passwordDialogVisible"
      :title="t('operators.resetPassword')"
      width="400px"
    >
      <el-form :model="passwordForm" :rules="passwordRules" ref="passwordFormRef" label-width="80px">
        <el-form-item :label="t('operators.password')" prop="password">
          <el-input v-model="passwordForm.password" type="password" :placeholder="t('operators.passwordLength')" show-password />
        </el-form-item>
        <el-form-item :label="t('operators.confirmPassword')" prop="confirmPassword">
          <el-input v-model="passwordForm.confirmPassword" type="password" :placeholder="t('operators.enterConfirmPassword')" show-password />
        </el-form-item>
      </el-form>
      
      <template #footer>
        <div class="dialog-footer">
          <el-button @click="passwordDialogVisible = false">{{ t('common.cancel') }}</el-button>
          <el-button type="primary" @click="handleResetPassword" :loading="submitting">
            {{ t('common.confirm') }}
          </el-button>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import AppIcon from '../components/AppIcon.vue'
import { ref, onMounted, reactive } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import 'element-plus/es/components/message/style/css'
import 'element-plus/es/components/message-box/style/css'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

import { useAdminStore } from '../stores/admin.js'
import { describePasswordPolicyFailure } from '../../utils/passwordPolicy.js'

const adminStore = useAdminStore()

// 数据
const administrators = ref([])
const loading = ref(false)
const submitting = ref(false)

/**
 * 编辑操作员（第 45 轮）
 *
 * 后端 updateAdministrator 一直支持 role / email / real_name / phone，
 * 前端却只能发 is_active → **角色改不了**，
 * 于是"给某个同事加权限"只能删号重建（连用户名都换）。
 */
const editDialogVisible = ref(false)
const editing = ref(false)
const editForm = reactive({
  id: null,
  username: '',
  role: 'operator',
  email: '',
  real_name: '',
  phone: ''
})

function openEdit (row) {
  editForm.id = row.id
  editForm.username = row.username
  editForm.role = row.role
  editForm.email = row.email || ''
  editForm.real_name = row.real_name || ''
  editForm.phone = row.phone || ''
  editDialogVisible.value = true
}

async function submitEdit () {
  if (!editForm.id || editing.value) return
  editing.value = true
  try {
    const res = await adminStore.apiRequest(`/api/admin/administrators/${editForm.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        role: editForm.role,
        email: editForm.email,
        real_name: editForm.real_name,
        phone: editForm.phone
      })
    })
    const data = await res.json()
    if (data.success) {
      ElMessage.success(t('operators.messages.updateSuccess'))
      editDialogVisible.value = false
      await loadAdmins()
    } else {
      ElMessage.error(data.message || t('operators.messages.updateFailed'))
    }
  } catch (error) {
    ElMessage.error(error?.message || t('operators.messages.operationFailed'))
  } finally {
    editing.value = false
  }
}

// 对话框状态
const dialogVisible = ref(false)
const passwordDialogVisible = ref(false)
const dialogTitle = ref(t('operators.createOperator'))

// 表单数据
const form = ref({
  username: '',
  password: '',
  real_name: '',
  email: '',
  role: 'operator'
})

const passwordForm = ref({
  password: '',
  confirmPassword: ''
})

const currentEditAdmin = ref(null)

// 表单引用
const formRef = ref()
const passwordFormRef = ref()

// 表单验证规则
/**
 * 密码校验用**共享层**的策略（src/utils/passwordPolicy.js），
 * 与后端 assertPasswordPolicy 逐条对齐。
 *
 * 原来这里写死 `{ min: 6 }`，比后端松 —— 后端收紧后就会出现
 * "前端校验过了、后端返回 400"的错位，用户完全不知道错在哪。
 * 现在前后端同一把尺子、同一套提示文案。
 */
function passwordPolicyValidator (_rule, value, callback) {
  const fail = describePasswordPolicyFailure(value)
  if (fail === 'short') return callback(new Error(t('operators.passwordMinLength')))
  if (fail === 'digit') return callback(new Error(t('operators.passwordNeedsDigit')))
  if (fail === 'letter') return callback(new Error(t('operators.passwordNeedsLetter')))
  return callback()
}

const rules = {
  username: [
    { required: true, message: () => t('operators.enterUsername'), trigger: 'blur' },
    { min: 3, max: 20, message: () => t('operators.usernameLength'), trigger: 'blur' }
  ],
  password: [
    { required: true, message: () => t('operators.enterPassword'), trigger: 'blur' },
    { validator: passwordPolicyValidator, trigger: 'blur' }
  ],
  role: [
    { required: true, message: () => t('operators.selectRole'), trigger: 'change' }
  ]
}

const passwordRules = {
  password: [
    { required: true, message: () => t('operators.enterPassword'), trigger: 'blur' },
    { validator: passwordPolicyValidator, trigger: 'blur' }
  ],
  confirmPassword: [
    { required: true, message: () => t('operators.enterConfirmPassword'), trigger: 'blur' },
    {
      validator: (rule, value, callback) => {
        if (value !== passwordForm.value.password) {
          callback(new Error(t('operators.passwordMismatch')))
        } else {
          callback()
        }
      },
      trigger: 'blur'
    }
  ]
}

// 方法
const roleText = (role) => {
  const roleMap = {
    super_admin: t('role.superAdmin'),
    admin: t('role.admin'),
    operator: t('role.operator')
  }
  return roleMap[role] || role
}

const getRoleTagType = (role) => {
  const typeMap = {
    super_admin: 'danger',
    admin: 'warning',
    operator: 'info'
  }
  return typeMap[role] || 'info'
}

/** 本地时间 yyyy-MM-dd HH:mm:ss */
const formatLastLogin = (dateString) => {
  if (!dateString) return t('operators.never')
  const d = new Date(dateString)
  if (Number.isNaN(d.getTime())) return t('operators.never')
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

const isProtectedAdmin = (admin) => {
  // 超级管理员不能被禁用或删除
  if (admin.role === 'super_admin') return true
  // 不能操作自己
  if (admin.id === adminStore.adminInfo?.id) return true
  return false
}

/** 请求序号守卫（第 8 轮）：丢弃过期响应，而不是丢弃新请求 */
let operatorLoadSeq = 0

const loadAdmins = async () => {
  // seq 必须在 try 外声明：finally 块会访问它
  const seq = ++operatorLoadSeq
  try {
    loading.value = true
    // 筛选/翻页时先清空旧行（第 86 轮 · M6）：
    // 旧行留着 → 运营以为那是新筛选的结果，据此改状态/删除 → **改错行**
    administrators.value = []
    const res = await adminStore.apiRequest('/api/admin/administrators?limit=200')
    const data = await res.json()
    if (seq !== operatorLoadSeq) return   // 已有更新的请求在途，丢弃过期响应
    if (data.success) {
      administrators.value = data.data.administrators
    } else {
      if (seq !== operatorLoadSeq) return
      ElMessage.error(data.message || t('operators.messages.loadFailed'))
    }
  } catch (error) {
    if (seq !== operatorLoadSeq) return
    console.error('加载管理员列表失败:', error)
    ElMessage.error(t('operators.messages.loadFailed'))
  } finally {
    if (seq === operatorLoadSeq) loading.value = false
  }
}

const showCreateDialog = () => {
  dialogTitle.value = t('operators.createOperator')
  dialogVisible.value = true
}

const resetForm = () => {
  form.value = {
    username: '',
    password: '',
    real_name: '',
    email: '',
    role: 'operator'
  }
  formRef.value?.resetFields()
}

const handleSubmit = async () => {
  // 校验失败：Element 已在表单项标红，静默返回，不误报操作失败
  const valid = await formRef.value.validate().catch(() => false)
  if (!valid) return

  try {
    submitting.value = true
    
    const res = await adminStore.apiRequest('/api/admin/administrators', {
      method: 'POST',
      body: JSON.stringify(form.value)
    })
    const data = await res.json()
    
    if (data.success) {
      ElMessage.success(t('operators.messages.createSuccess'))
      dialogVisible.value = false
      resetForm()
      await loadAdmins()
    } else {
      ElMessage.error(data.message || t('operators.messages.createFailed'))
    }
  } catch (error) {
    console.error('创建管理员失败:', error)
    ElMessage.error(t('operators.messages.createFailed'))
  } finally {
    submitting.value = false
  }
}

const toggleActive = async (admin) => {
  try {
    await ElMessageBox.confirm(
      t('operators.messages.confirmToggleStatus'),
      t('common.confirm'),
      {
        confirmButtonText: t('common.confirm'),
        cancelButtonText: t('common.cancel'),
        type: 'warning'
      }
    )
    
    const res = await adminStore.apiRequest(`/api/admin/administrators/${admin.id}`, {
      method: 'PUT',
      body: JSON.stringify({ is_active: !admin.is_active })
    })
    const data = await res.json()
    
    if (data.success) {
      ElMessage.success(t('operators.messages.toggleSuccess'))
      await loadAdmins()
    } else {
      ElMessage.error(data.message || t('operators.messages.toggleFailed'))
    }
  } catch (error) {
    if (error !== 'cancel') {
      console.error('切换状态失败:', error)
      ElMessage.error(t('operators.messages.operationFailed'))
    }
  }
}

const showResetPassword = (admin) => {
  currentEditAdmin.value = admin
  passwordForm.value = {
    password: '',
    confirmPassword: ''
  }
  passwordDialogVisible.value = true
}

const handleResetPassword = async () => {
  // 校验失败：Element 已在表单项标红，静默返回，不误报操作失败
  const valid = await passwordFormRef.value.validate().catch(() => false)
  if (!valid) return

  try {
    submitting.value = true
    
    const res = await adminStore.apiRequest(`/api/admin/administrators/${currentEditAdmin.value.id}/reset-password`, {
      method: 'PUT',
      body: JSON.stringify({ password: passwordForm.value.password })
    })
    const data = await res.json()
    
    if (data.success) {
      ElMessage.success(t('operators.messages.resetPasswordSuccess'))
      passwordDialogVisible.value = false
    } else {
      ElMessage.error(data.message || t('operators.messages.resetPasswordFailed'))
    }
  } catch (error) {
    console.error('重置密码失败:', error)
    ElMessage.error(t('operators.messages.resetPasswordFailed'))
  } finally {
    submitting.value = false
  }
}

const confirmDelete = async (admin) => {
  try {
    await ElMessageBox.confirm(
      t('operators.messages.confirmDelete'),
      t('common.confirm'),
      {
        confirmButtonText: t('common.confirm'),
        cancelButtonText: t('common.cancel'),
        type: 'error'
      }
    )
    
    const res = await adminStore.apiRequest(`/api/admin/administrators/${admin.id}`, {
      method: 'DELETE'
    })
    const data = await res.json()
    
    if (data.success) {
      ElMessage.success(t('operators.messages.deleteSuccess'))
      await loadAdmins()
    } else {
      ElMessage.error(data.message || t('operators.messages.deleteFailed'))
    }
  } catch (error) {
    if (error !== 'cancel') {
      console.error('删除管理员失败:', error)
      ElMessage.error(t('operators.messages.deleteFailed'))
    }
  }
}

onMounted(() => {
  loadAdmins()
})
</script>

<style scoped>
.operators-management {
  padding: 0;
}

.table-card {
  margin-bottom: 20px;
}

.table-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-weight: 600;
  color: #303133;
}

.table-info {
  font-size: 14px;
  color: #909399;
  font-weight: normal;
}

.dialog-footer {
  text-align: right;
}

.operators-last-login-text {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

:deep(.operators-col-last-login .cell) {
  white-space: nowrap;
}

@media (max-width: 768px) {
  .admin-module-toolbar {
    justify-content: flex-start;
  }
}
</style>