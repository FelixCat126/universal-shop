/**
 * @typedef {import('../../types/api').Bundle} Bundle
 */
import axios from 'axios'
import config from '../../config/index.js'
import { resolveLocale } from '../i18n/index.js'
import { installServerMessageLocale } from '../../utils/serverMessageLocale.js'
import { getPortalServerLocale } from '../utils/serverLocale.js'

// 创建axios实例
const api = axios.create({
  baseURL: config.apiBaseUrl,
  timeout: 10000
})

// 服务端消息只有中文：界面不是中文时降级，让调用点用本地化文案（第 81 轮）
installServerMessageLocale(api, () => getPortalServerLocale())

// 请求拦截器
api.interceptors.request.use(
  (config) => {
    // 套餐接口为公开接口，无需认证头
    // 添加语言标识
    // 语言码只认白名单（第 78 轮：脏值会让整站语言失效）
    const language = resolveLocale(localStorage.getItem('language'))
    config.headers['Accept-Language'] = language

    return config
  },
  (error) => {
    return Promise.reject(error)
  }
)

// 响应拦截器
api.interceptors.response.use(
  (response) => {
    return response
  },
  (error) => {
    console.error('API请求失败:', error)
    return Promise.reject(error)
  }
)

// 组合套餐API（用户端，公开）
export const bundleAPI = {
  // 获取套餐列表（含组件摘要、单独购买总价、可售套数）
  getBundles (params = {}) {
    return api.get('/bundles', { params })
  },

  // 第 46 轮：删掉无人调用的 getBundle（门户只用列表）
}

export default api
