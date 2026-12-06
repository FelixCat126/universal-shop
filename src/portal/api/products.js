/**
 * @typedef {import('../../types/api').Product} Product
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
    // 产品接口为公开接口，无需认证头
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

// 产品API（用户端）
export const productAPI = {
  getProductCategories () {
    return api.get('/product-categories')
  },

  // 获取产品列表（分页）
  /**
   * 拉商品列表。
   * @param {object} params 查询参数
   * @param {AbortSignal} [signal] 取消信号 —— 搜索时新词会中止旧请求，
   *   不只是前端丢弃响应（那样服务端还在白算）。
   */
  getProducts(params = {}, signal) {
    return api.get('/products', { params, signal })
  },

  // 获取单个产品详情
  getProduct(id) {
    return api.get(`/products/${id}`)
  },

  // 搜索产品
  searchProducts(keyword, params = {}) {
    return api.get('/products', { 
      params: { 
        ...params, 
        name: keyword 
      } 
    })
  }
}

export default api