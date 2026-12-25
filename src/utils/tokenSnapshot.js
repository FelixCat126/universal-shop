/**
 * 401 响应是否属于“当前会话凭证”：
 * 旧 token A 的慢请求在途时，另一标签页/新登录写入 token B，
 * 此时 A 迟到的 401 绝不能清掉 localStorage 里的 B。
 */
export function isCurrentBearerRequest (error, storageKey) {
  try {
    const current = typeof localStorage !== 'undefined' ? localStorage.getItem(storageKey) : null
    // 本地已没有 token（用户已登出）：无需再清一次或强行跳登录页打断操作
    if (!current) return false
    const headers = error?.config?.headers || {}
    const reqAuth = headers.Authorization || headers.authorization
    if (!reqAuth) return true
    return reqAuth === `Bearer ${current}`
  } catch {
    return true
  }
}

/** 登录/注册/找回密码接口自身的 401 是业务失败（密码错误），不是会话过期 */
export function isCredentialAuthRequest (error) {
  const url = String(error?.config?.url || '')
  return /\/(login|register|forgot-password|reset-password)(?:\?|$)/i.test(url)
}
