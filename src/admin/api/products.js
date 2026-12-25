/**
 * @typedef {import('../../types/api').Product} Product
 * @typedef {import('../../types/api').ProductCreateRequest} ProductCreateRequest
 * @typedef {import('../../types/api').ProductBulkRequest} ProductBulkRequest
 */
import axios from 'axios'
import config from '../../config/index.js'
import { installServerMessageLocale } from '../../utils/serverMessageLocale.js'
import { getAdminLocale } from '../utils/locale.js'
import { isCurrentBearerRequest, isCredentialAuthRequest } from '../../utils/tokenSnapshot.js'

/**
 * API 基址**用共享的那一份**（src/config/index.js）。
 *
 * 原来这里自己抄了一份判断（"localhost 或 127.0.0.1 → localhost:3000"），
 * 与共享配置、admin/config/api.js 三处各说各话 ——
 * 结果就是「同一份构建在不同域名下行为不同」，很难查。
 * 现在只有 src/config/index.js 一个地方说了算。
 */
const api = axios.create({
  baseURL: config.apiBaseUrl,
  timeout: 10000
})

// 服务端消息只有中文：界面不是中文时降级，让调用点用本地化文案（第 81 轮）
// 口径与 `src/admin/api/index.js` / `src/admin/stores/admin.js` 一致（第 86 轮）：
// 都走 `getAdminLocale()`，不直接读 localStorage（那个键启动时并不存在）。
installServerMessageLocale(api, getAdminLocale)

// 请求拦截器
api.interceptors.request.use(
  (config) => {
    // 可以在这里添加认证token
    const token = localStorage.getItem('admin_token')
    if (token) {
      config.headers.Authorization = `Bearer ${token}`
    }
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
    if (error.response?.status === 401 &&
        isCurrentBearerRequest(error, 'admin_token') &&
        !isCredentialAuthRequest(error)) {
      // 处理未授权错误（与 admin store 的 apiRequest 行为对齐）
      localStorage.removeItem('admin_token')
      localStorage.removeItem('admin_info')
      window.location.href = `${import.meta.env.BASE_URL || '/'}login`
    }
    return Promise.reject(error)
  }
)

// 产品API
export const productAPI = {
  // 前台分类列表（下拉用）
  getProductCategories () {
    return api.get('/product-categories')
  },

  // 获取产品列表
  getProducts(params = {}) {
    return api.get('/products', { params })
  },

  /**
   * 内容完整度汇总（第 62 轮）。
   *
   * 全量口径（不受分页/筛选影响）：总数 / 缺泰文名数 / 缺描述数。
   */
  getContentSummary () {
    return api.get('/products/content-summary')
  },

  // 获取单个产品
  getProduct(id) {
    return api.get(`/products/${id}`)
  },

  // 创建产品
  createProduct(data) {
    return api.post('/products', data)
  },

  // 更新产品
  /** 批量操作：{ ids, action: 'activate'|'deactivate'|'delete' } */
  bulkUpdate(ids, action) {
    return api.post('/products/bulk', { ids, action })
  },
  updateProduct(id, data) {
    return api.put(`/products/${id}`, data)
  },

  // 下架产品（逻辑删除）
  deleteProduct(id) {
    return api.delete(`/products/${id}`)
  },

  // 重新上架（取消软删除）
  restoreProduct(id) {
    return api.post(`/products/${id}/restore`)
  },

  // 调整库存
  adjustStock(id, data) {
    return api.post(`/products/${id}/stock`, data)
  },

  /**
   * CSV 批量导入（先预览，确认后再真正导入）。
   * @param {File} file CSV 文件
   * @param {boolean} dryRun true = 只校验不落库
   */
  importCsv(file, dryRun = true) {
    const fd = new FormData()
    fd.append('file', file)
    fd.append('dry_run', dryRun ? '1' : 'false')
    return api.post('/products/import', fd, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
  },

  /**
   * 批量补泰文名（第 69 轮）：只改 name_th 这一个短字段。
   */
  bulkContent(items) {
    return api.patch('/products/bulk-content', { items })
  },

  /**
   * 导出当前商品为 CSV。
   * 用 blob 下载（不是普通 axios 的 json）—— 服务端返回的是文件不是 JSON。
   *
   * @param {object} [params] 当前筛选条件（第 63 轮：导出与列表同一口径）
   */
  exportCsv(params = {}) {
    return api.get('/products/export.csv', { params, responseType: 'blob' })
  }
}

export default api