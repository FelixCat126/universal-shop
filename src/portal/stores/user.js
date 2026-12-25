import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import api from '../api/index.js'
import i18n from '../i18n/index.js'

export const useUserStore = defineStore('user', () => {
  // 状态
  const user = ref(null)
  const token = ref(localStorage.getItem('token') || null)
  const isLoading = ref(false)

  // 计算属性
  const isAuthenticated = computed(() => !!token.value && !!user.value)
  // 与 isAuthenticated 同义；结账页、购物车、App 等处使用 isLoggedIn，须同时导出
  const isLoggedIn = isAuthenticated
  const userInfo = computed(() => user.value)
  const isAdmin = computed(() => user.value?.role === 'admin')

  // 设置认证信息
  const setAuth = (userData, authToken) => {
    localStorage.removeItem('partner_token')
    localStorage.removeItem('partner_profile')
    user.value = userData
    token.value = authToken
    localStorage.setItem('token', authToken)
    localStorage.setItem('user', JSON.stringify(userData))
  }

  /**
   * 这个账号是否"必须先改密码"。
   *
   * 两种来源：
   *   - 游客自动注册（系统生成的随机密码，用户自己都不知道）
   *   - 运营批量导入客户（初始密码由系统生成，运营也不该经手）
   *
   * 之前标志位一直存在（must_reset_password），但前端**从来没用过** ——
   * 用户就一直用着一个自己都不知道的密码。
   */
  const mustResetPassword = computed(() => user.value?.must_reset_password === true)

  // 清除认证信息
  const clearAuth = () => {
    user.value = null
    token.value = null
    localStorage.removeItem('partner_token')
    localStorage.removeItem('partner_profile')
    localStorage.removeItem('token')
    localStorage.removeItem('user')
  }

  // 检查认证状态（并发调用共享同一进行中的 Promise，避免直开页面时与 App.vue 初始化重复验证）
  let checkAuthPromise = null
  const checkAuth = () => {
    if (checkAuthPromise) return checkAuthPromise
    checkAuthPromise = (async () => {
      const savedToken = localStorage.getItem('token')
      const savedUser = localStorage.getItem('user')
      // 验证在途时可能已登录另一个账号；旧响应不得覆盖或清除新会话
      const isCurrentAuth = () => token.value === savedToken && localStorage.getItem('token') === savedToken

      if (savedToken && savedUser) {
        try {
          token.value = savedToken
          const parsedUser = JSON.parse(savedUser)
          user.value = parsedUser

          // 验证token是否仍然有效
          const response = await api.get('/auth/verify')

          // 如果验证成功，更新用户信息（确保数据一致性）
          if (isCurrentAuth() && response.data.success && response.data.data.user) {
            const verifiedUser = response.data.data.user
            user.value = verifiedUser
            localStorage.setItem('user', JSON.stringify(verifiedUser))
          }
        } catch (error) {
          console.error('Token verification failed:', error)
          if (isCurrentAuth()) clearAuth()
        }
      }
    })().finally(() => {
      checkAuthPromise = null
    })
    return checkAuthPromise
  }

  // 用户登录
  const login = async (credentials) => {
    try {
      isLoading.value = true
      const response = await api.post('/auth/login', credentials)
      
      if (response.data.success) {
        setAuth(response.data.data.user, response.data.data.token)
        return { success: true, message: i18n.global.t('user.loginSuccess') }
      } else {
        return { success: false, message: response.data.message || i18n.global.t('user.loginFailed') }
      }
    } catch (error) {
      console.error('Login error:', error)
      return {
        success: false,
        // 透传 HTTP 状态与业务码（如 428 CAPTCHA_REQUIRED / CAPTCHA_INVALID），供登录页触发滑块验证码
        status: error.response?.status,
        code: error.response?.data?.code,
        message: error.response?.data?.message || i18n.global.t('error.network')
      }
    } finally {
      isLoading.value = false
    }
  }

  // 用户注册
  const register = async (userData) => {
    try {
      isLoading.value = true
      const response = await api.post('/auth/register', userData)
      
      if (response.data.success) {
        setAuth(response.data.data.user, response.data.data.token)
        return { success: true, message: i18n.global.t('user.registerSuccess') }
      } else {
        return { success: false, message: response.data.message || i18n.global.t('user.registerFailed') }
      }
    } catch (error) {
      console.error('Register error:', error)
      return { 
        success: false, 
        message: error.response?.data?.message || i18n.global.t('error.network') 
      }
    } finally {
      isLoading.value = false
    }
  }

  // 用户登出
  const logout = async () => {
    try {
      if (token.value) {
        await api.post('/auth/logout')
      }
    } catch (error) {
      console.error('Logout error:', error)
    } finally {
      clearAuth()
    }
  }

  // 更新用户信息
  const updateProfile = async (profileData) => {
    try {
      isLoading.value = true
      const response = await api.put('/users/profile', profileData)
      
      if (response.data.success) {
        user.value = { ...user.value, ...response.data.data }
        localStorage.setItem('user', JSON.stringify(user.value))
        return { success: true, message: i18n.global.t('user.profileUpdated') }
      } else {
        return { success: false, message: response.data.message || i18n.global.t('user.updateFailed') }
      }
    } catch (error) {
      console.error('Update profile error:', error)
      return { 
        success: false, 
        message: error.response?.data?.message || i18n.global.t('error.network') 
      }
    } finally {
      isLoading.value = false
    }
  }

  // 验证推荐码
  const verifyReferralCode = async (code) => {
    try {
      const response = await api.get(`/auth/verify-referral/${code}`)
      return response.data
    } catch (error) {
      console.error('Verify referral code error:', error)
      return { success: false, message: i18n.global.t('referral.invalidCode') }
    }
  }

  /**
   * 「推荐统计」的后端接口**从未实现**（后端没有 /api/user/referral-stats，
   * 实际挂载的是 /api/users 与 /api/auth），而且这个函数**没有任何视图调用**。
   *
   * 留着会让人以为"推荐统计"是通的（真调了只会 404）→ 已删除。
   * 等真有明确口径（推荐人数？佣金？返利？）再连同后端一起加。
   */

  /** 跨标签 storage 事件同步：只读 localStorage 更新内存，绝不回写 storage（防乒乓） */
  const syncFromStorage = () => {
    const savedToken = localStorage.getItem('token')
    token.value = savedToken || null
    if (!savedToken) {
      user.value = null
      return
    }
    try {
      user.value = JSON.parse(localStorage.getItem('user') || 'null')
    } catch {
      user.value = null
    }
  }

  return {
    // 状态
    syncFromStorage,
    user,
    token,
    isLoading,
    
    // 计算属性
    isAuthenticated,
    isLoggedIn,
    mustResetPassword,
    userInfo,
    isAdmin,
    
    // 方法
    setAuth,
    clearAuth,
    checkAuth,
    login,
    register,
    logout,
    updateProfile,
    verifyReferralCode
  }
})