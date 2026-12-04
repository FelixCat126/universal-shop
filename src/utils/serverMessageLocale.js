/**
 * 服务端消息的语言降级（第 81 轮）
 * ==================================
 *
 * ## 背景
 *
 * **后端的消息只有中文** —— `src/server/utils/validationMessages.js` 写得很清楚：
 * 「用**自己的语言**说这句话（前端有 i18n，后端没有 Accept-Language 处理）」。
 *
 * 而前端有 **140 多处**是 `data.message || t('...')` ——
 * **服务端的优先**，本地化文案只是兜底。
 *
 * 结果：界面切到泰文/英文时，任何一条后端错误提示都会把**一整句中文**甩给用户
 * （"库存不足"、"起订量错误"、"合作方账号不可用"…）。
 *
 * ## 这里的口径
 *
 *   · 界面是**中文** → 照旧用服务端那句（它更具体：库存不足 / 起订量错误…）
 *   · 界面**不是中文** → 把那句中文**降级**到 `messageRaw`，
 *     调用点的 `data.message || t('...')` 于是走本地化分支
 *
 * 原文**不丢**（挪到 `messageRaw`），要查具体原因时还能拿到。
 *
 * ## 只降级「错误」响应，成功响应不动
 *
 * 成功的提示里常常**带数据**（"导入成功：更新 5 个，新增 2 个"），
 * 降级就等于把有用信息丢了 —— 而错误提示才是"用户看不懂、以为坏了"的那一类。
 *
 * 所以口径是：
 *   · `success === false` 或 HTTP >= 400 → 降级
 *   · 成功响应 → 原样保留
 *
 * ## 为什么不做成"逐个调用点把优先级反过来"
 *
 * 逐个改有 140 多处，而且会**两头都变差**：
 * 中文界面上，服务端那句"库存不足"比通用的"操作失败"有用得多 ——
 * 无条件翻转优先级等于把中文用户的信息也弄丢了。
 *
 * 按界面语言分流的判断放在**一个地方**（拦截器），改动面小、语义也清楚。
 */

/** 含汉字 */
const CJK = /[㐀-鿿]/

/**
 * 这段文字是不是"服务端那种中文提示"。
 *
 * 只认**纯中文**：混着拉丁字母的（商品名、订单号、错误码、"SKU 库存不足"）
 * 不是本地化文案能替代的 —— 那种要原样留着。
 */
export function looksChinese (text) {
  if (typeof text !== 'string') return false
  const t = text.trim()
  if (!t || !CJK.test(t)) return false
  // 有拉丁字母 → 可能是专有名词/编码，保留原文
  return !/[A-Za-z]/.test(t)
}

/**
 * 把服务端的中文消息降级（就地修改 payload）。
 *
 * @param {object} payload 响应体
 * @param {string} locale 当前界面语言
 * @returns {object} 同一个 payload
 */
export function demoteServerMessage (payload, locale) {
  if (!payload || typeof payload !== 'object') return payload
  if (locale === 'zh-CN') return payload
  // 成功响应里的消息常带数据（"更新 5 个，新增 2 个"）→ 不降级
  if (payload.success === true) return payload
  const msg = payload.message
  if (!looksChinese(msg)) return payload
  if (payload.messageRaw === undefined) payload.messageRaw = msg
  delete payload.message
  return payload
}

/**
 * 给一个 axios 实例装上"服务端消息降级"。
 *
 * @param {object} axiosInstance
 * @param {Function} getLocale 返回当前界面语言码
 */
export function installServerMessageLocale (axiosInstance, getLocale) {
  if (!axiosInstance?.interceptors?.response) return axiosInstance
  axiosInstance.interceptors.response.use(
    (response) => {
      try {
        // 只降级**错误**响应（成功响应里的消息常带数据，见文件头说明）
        const status = Number(response?.status || 0)
        if (status >= 400 || response?.data?.success === false) {
          demoteServerMessage(response?.data, getLocale())
        }
      } catch (e) {
        // 降级失败不能影响正常响应
      }
      return response
    },
    (error) => {
      try {
        demoteServerMessage(error?.response?.data, getLocale())
      } catch (e) {
        // 同上
      }
      return Promise.reject(error)
    }
  )
  return axiosInstance
}
