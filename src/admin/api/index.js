import axios from 'axios'
import { installServerMessageLocale } from '../../utils/serverMessageLocale.js'
import { getAdminLocale } from '../utils/locale.js'
import { isCurrentBearerRequest, isCredentialAuthRequest } from '../../utils/tokenSnapshot.js'

const api = axios.create({
  baseURL: '/api',
  timeout: 15000
})

// 服务端消息只有中文：界面不是中文时降级，让调用点用本地化文案（第 81 轮）
//
// ⚠️ 口径必须与 `src/admin/stores/admin.js` 的 fetch 补丁**完全一致**（第 86 轮）：
// 两条路都问 `getAdminLocale()`。
// 直接读 `localStorage.getItem('admin-language')` 在**新浏览器**里读到 null
// → 中文界面下服务端的中文报错被静默丢掉（只剩英文兜底）。
installServerMessageLocale(api, getAdminLocale)

// 请求拦截：自动附带管理员令牌
api.interceptors.request.use((config) => {
  const token = typeof window !== 'undefined' ? localStorage.getItem('admin_token') : ''
  if (token) {
    config.headers = config.headers || {}
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

// 响应拦截：统一错误提示（保留原响应给调用方处理）
api.interceptors.response.use(
  (response) => response,
  (error) => {
    // token 过期/无效：只清理“仍属于当前 token”的会话，旧 token 迟到的 401 不得踢掉新账号
    if (error.response?.status === 401 &&
        isCurrentBearerRequest(error, 'admin_token') &&
        !isCredentialAuthRequest(error)) {
      localStorage.removeItem('admin_token')
      localStorage.removeItem('admin_info')
      if (typeof window !== 'undefined') {
        window.location.href = `${import.meta.env.BASE_URL || '/'}login`
      }
    }
    return Promise.reject(error)
  }
)

export default api


