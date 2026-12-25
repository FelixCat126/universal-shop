import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import config from '../../config/index.js'
import { demoteServerMessage } from '../../utils/serverMessageLocale.js'
import i18n from '../i18n/index.js'
import { getAdminLocale } from '../utils/locale.js'

/**
 * 当前界面语言（服务端消息降级的判据）
 *
 * 口径与 `src/admin/api/index.js` / `src/admin/api/products.js` 里
 * `installServerMessageLocale` **完全一致**（第 86 轮）：
 * 三处都调 `getAdminLocale()`（`src/admin/utils/locale.js`）。
 *
 * 之前这条 fetch 路径回落 `i18n.global.locale.value`，而 axios 那条路
 * 直接读 `localStorage.getItem('admin-language')` —— 那个键**启动时并不存在**
 * （只有手动切语言才写）→ 新浏览器里 axios 那条路读到 null →
 * **中文界面**下服务端的中文报错被静默丢掉，fetch 这条路却留着原文。
 * 现在只有一个口径。
 */
const currentLocale = () => getAdminLocale()

/**
 * 给 fetch 的 Response 打补丁：json() 解析后按当前界面语言**降级服务端中文消息**。
 *
 * ## 为什么需要
 *
 * 管理端大部分请求走 `adminStore.apiRequest()`（原生 fetch），
 * **不经过**装了 `installServerMessageLocale` 的 axios 实例 →
 * 界面切到泰文/英文时，服务端那句**中文** message 会原样上屏。
 *
 * 调用点仍然拿到 `{ ok, status, json() }`，**不用改任何调用点**。
 */
const patchServerMessageLocale = (response) => {
  if (!response || typeof response.json !== 'function') return response
  const locale = currentLocale()
  const originalJson = response.json.bind(response)
  let cached = null
  let parsed = false
  response.json = async () => {
    if (!parsed) {
      cached = await originalJson()
      parsed = true
      // 与 axios 拦截器同一口径：错误响应**和**纯文案型成功响应都降级
      // （带 data 载荷的成功响应由 demoteServerMessage 自己放行，见文件头说明）
      demoteServerMessage(cached, locale)
    }
    return cached
  }
  return response
}

export const useAdminStore = defineStore('admin', () => {
  // 状态
  const token = ref(localStorage.getItem('admin_token') || '')
  const adminInfo = ref(null)
  /** 是否必须先改密（后台账号仍在用默认口令时为 true） */
  const mustResetPassword = ref(false)

  // 初始化管理员信息
  const initAdminInfo = () => {
    const storedInfo = localStorage.getItem('admin_info')
    if (storedInfo) {
      try {
        adminInfo.value = JSON.parse(storedInfo)
      } catch (error) {
        console.error('解析管理员信息失败:', error)
        localStorage.removeItem('admin_info')
      }
    }
  }

  // 初始化
  initAdminInfo()

  // 计算属性
  const isLoggedIn = computed(() => !!token.value && !!adminInfo.value)
  const isSuperAdmin = computed(() => adminInfo.value?.role === 'super_admin')
  const isAdmin = computed(() => adminInfo.value?.role === 'admin')
  /**
   * 管理员级（admin **或** super_admin）—— 第 47 轮新增。
   *
   * 对应后端的两个守卫（adminRoutes.js）：
   *   requireAdminOnly  —— 资损级写操作（售后审核）
   *   requireUserAdmin  —— 账号级高危操作（重置客户密码、注销用户）
   * 两者都是 `role === 'super_admin' || role === 'admin'`。
   *
   * 为什么需要它：界面原来**不拦**这些操作 → 操作员点了只得到一句
   * "权限不足"，看起来像系统坏了。界面的门槛必须和后端一致。
   */
  const isAdminOrAbove = computed(() =>
    ['admin', 'super_admin'].includes(adminInfo.value?.role))
  const isOperator = computed(() => adminInfo.value?.role === 'operator')

  // 权限检查
  const hasPermission = (resource) => {
    if (!adminInfo.value) return false
    const rolePermissions = {
      super_admin: ['*'],
      admin: ['orders', 'users', 'products', 'administrators', 'partners', 'reconciliation'],
      operator: ['orders', 'users', 'products']
    }
    const permissions = rolePermissions[adminInfo.value.role] || []
    return permissions.includes('*') || permissions.includes(resource)
  }

  // 登录
  const login = async (credentials) => {
    try {
      const response = await fetch(config.buildApiUrl('/api/admin/login'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(credentials)
      })

      const data = await response.json()
      // 服务端消息降级：界面不是中文时，把中文 message 挪到 messageRaw（第 8 轮）
      demoteServerMessage(data, currentLocale())

      if (data.success) {
        token.value = data.data.token
        adminInfo.value = data.data.admin

        // 强制改密标志（后台账号默认口令下线时置位）
        mustResetPassword.value = data.data.must_reset_password === true

        // 保存到localStorage
        localStorage.setItem('admin_token', data.data.token)
        localStorage.setItem('admin_info', JSON.stringify(data.data.admin))

        return { success: true, message: data.message, mustResetPassword: mustResetPassword.value }
      } else {
        // 透传 HTTP 状态码与业务 code（如 428 CAPTCHA_REQUIRED / CAPTCHA_INVALID），供登录页做验证码分流
        return {
          success: false,
          message: data.message || i18n.global.t('common.networkError'),
          status: response.status,
          code: data.code
        }
      }
    } catch (error) {
      console.error('登录失败:', error)
      // 兜底文案走 i18n（原来写死中文 → 泰文/英文界面下会甩一句中文）
      return { success: false, message: i18n.global.t('common.networkError') }
    }
  }

  // 登出：同步吊销服务端 JWT（best-effort），并清理本地凭据。
  // expectedToken 用于 401 自动登出：只允许仍等于该凭证的会话被登出。
  const logout = (expectedToken = null) => {
    if (expectedToken !== null && token.value !== expectedToken) return
    const activeToken = token.value || localStorage.getItem('admin_token')
    if (activeToken && typeof window !== 'undefined') {
      try {
        fetch(config.buildApiUrl('/api/admin/logout'), {
          method: 'POST',
          headers: { Authorization: `Bearer ${activeToken}` },
          keepalive: true
        }).catch(() => {})
      } catch { /* 网络异常不影响本地登出 */ }
    }
    token.value = ''
    adminInfo.value = null
    mustResetPassword.value = false

    // 清除localStorage
    localStorage.removeItem('admin_token')
    localStorage.removeItem('admin_info')
  }

  // 更新管理员信息
  const updateAdminInfo = (newInfo) => {
    adminInfo.value = { ...adminInfo.value, ...newInfo }
    localStorage.setItem('admin_info', JSON.stringify(adminInfo.value))
  }

  // API请求封装（自动添加认证头）
  const apiRequest = async (url, options = {}) => {
    // 构建完整的API URL - 使用配置管理器，保持向后兼容
    const fullUrl = config.buildApiUrl(url)
    const tokenAtRequest = token.value

    const headers = {
      'Content-Type': 'application/json',
      ...options.headers
    }

    if (token.value) {
      headers['Authorization'] = `Bearer ${token.value}`
    }

    const response = await fetch(fullUrl, {
      ...options,
      headers
    })

    // 服务端消息降级（第 8 轮）：fetch 这条路原来绕过了 axios 拦截器
    patchServerMessageLocale(response)

    // 如果token过期，自动登出并跳转到登录页（仅限发起该请求时用的仍是当前 token）
    if (response.status === 401 && tokenAtRequest && token.value === tokenAtRequest) {
      logout(tokenAtRequest)
      // 在store中不能使用useRouter()，直接使用window.location跳转
      if (typeof window !== 'undefined' && !window.location.pathname.includes('/login')) {
        window.location.href = `${import.meta.env.BASE_URL || '/'}login`
      }
      // 错误文案走 i18n（第 86 轮）：原来写死中文 → 泰文/英文界面也甩中文
      throw new Error(i18n.global.t('login.sessionExpired'))
    }

    return response
  }

  // 验证token有效性
  const validateToken = async () => {
    if (!token.value || !adminInfo.value) {
      return false
    }

    try {
      const response = await fetch(config.buildApiUrl('/api/admin/validate-token'), {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token.value}`,
          'Content-Type': 'application/json'
        }
      })

      if (response.status === 401) {
        logout(token.value)
        return false
      }

      const data = await response.json()
      demoteServerMessage(data, currentLocale())
      return data.success
    } catch (error) {
      // 断网/离线刷新不是 token 无效：保留本地凭据，不把已登录管理员主动登出。
      console.warn('Token 在线校验未完成（网络异常，保留会话）:', error?.message || error)
      return Boolean(token.value)
    }
  }

  /** 跨标签 storage 事件同步：只更新内存 ref，不写 localStorage */
  const syncFromStorage = () => {
    token.value = localStorage.getItem('admin_token') || ''
    mustResetPassword.value = false
    if (!token.value) {
      adminInfo.value = null
      return
    }
    try {
      adminInfo.value = JSON.parse(localStorage.getItem('admin_info') || 'null')
    } catch {
      adminInfo.value = null
    }
  }

  return {
    // 状态
    syncFromStorage,
    token,
    adminInfo,
    mustResetPassword,
    
    // 计算属性
    isLoggedIn,
    isSuperAdmin,
    isAdmin,
    isAdminOrAbove,
    isOperator,
    hasPermission,
    
    // 方法
    login,
    logout,
    updateAdminInfo,
    apiRequest,
    validateToken
  }
})
