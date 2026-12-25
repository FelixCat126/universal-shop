/**
 * 跨标签页登录态同步（storage 事件处理器工厂）。
 *
 * 场景：同一浏览器开两个标签页，A 标签登出（或换成另一个账号登录），
 * B 标签不能还挂着旧会话继续操作（点接口才 401、甚至拿旧身份下单）。
 *
 * 安全原则：
 * - 只调用 `store.syncFromStorage()` 同步**内存 ref**，绝不回写 localStorage，
 *   否则两个标签会互相触发 storage 事件造成死循环；
 * - 只有“本标签原本有 token、同步后 token 没了”（被其它标签登出/清除）才跳登录页，
 *   且已经在登录页时不重复跳；换 token（切账号）由 store 同步新身份即可。
 */
export function createAuthStorageSync ({ store, keys, loginPath, navigate }) {
  return (e) => {
    if (!e || (e.key !== null && !keys.includes(e.key))) return
    const target = typeof store === 'function' ? store() : store
    if (!target) return
    const hadToken = Boolean(target.token)
    target.syncFromStorage()
    if (hadToken && !target.token) {
      const go = navigate || ((url) => window.location.assign(url))
      const path = typeof window !== 'undefined' ? (window.location.pathname || '') : ''
      if (!path.endsWith('/login') && path !== loginPath) {
        go(loginPath)
      }
    }
  }
}
