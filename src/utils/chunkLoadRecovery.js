/**
 * chunk 加载失败恢复工具（区分「后台预取失败」与「用户真实导航失败」）。
 *
 * 背景（原问题 #3）：
 * 旧实现把 `window.addEventListener('vite:preloadError')` 一律 `preventDefault()` 并整页刷新：
 *   - 鼠标只是**悬停**在一个链接上触发预取 chunk 失败 → 用户页面被无故整页刷新；
 *   - 节流到 60s 内不再刷新时直接 return，路由视图空着 → **白屏且没有任何错误提示**；
 *   - 预取器把失败的路由永久标成已预取，之后不再重试。
 *
 * 本模块提供：
 *   1. 后台预取计数标记（routePrefetch 在预取 Promise settle 前保持计数）：
 *      `vite:preloadError` 触发于 `__vitePreload` reject 之前，因此此时计数 > 0 即可识别为后台预取。
 *   2. 真实导航失败的「节流刷新 + 可见可重试兜底页」：窗口内刷过一次后仍失败，
 *      绝不静默白屏，而是渲染带重试按钮的提示页。
 */

let activePrefetchCount = 0

export function enterBackgroundPrefetch () {
  activePrefetchCount += 1
}

export function exitBackgroundPrefetch () {
  activePrefetchCount = Math.max(0, activePrefetchCount - 1)
}

export function isBackgroundPrefetch () {
  return activePrefetchCount > 0
}

/**
 * 创建带节流的 chunk 刷新恢复器（依赖可注入，方便单测精确断言而不碰真实 location）。
 */
export function createChunkRecovery ({
  storageKey,
  intervalMs = 60_000,
  reload = () => window.location.reload(),
  getStorage = () => {
    try { return window.sessionStorage } catch { return null }
  }
}) {
  let memoryReloadedAt = 0

  const readLast = () => {
    let stored = 0
    try { stored = Number(getStorage()?.getItem(storageKey) || 0) || 0 } catch { /* 忽略 */ }
    return Math.max(stored, memoryReloadedAt)
  }

  /** 尝试节流刷新：触发了刷新返回 true；处于节流窗口内返回 false（调用方必须给可见提示） */
  const tryReload = () => {
    const now = Date.now()
    const last = readLast()
    if (last && now - last < intervalMs) return false
    memoryReloadedAt = now
    try { getStorage()?.setItem(storageKey, String(now)) } catch { /* 隐私模式忽略 */ }
    reload()
    return true
  }

  return { tryReload }
}

/**
 * 渲染可见的加载失败兜底页（绝不白屏），重试按钮由用户手动触发刷新（不受自动节流限制）。
 * 文案由调用方用 i18n t() 传入，本文件不含任何硬编码中文。
 */
export function renderChunkFallback ({ message, buttonText, onRetry, doc }) {
  const d = doc || (typeof document !== 'undefined' ? document : null)
  if (!d) return null
  const existing = d.getElementById('chunk-recovery-fallback')
  if (existing) return existing

  const overlay = d.createElement('div')
  overlay.id = 'chunk-recovery-fallback'
  overlay.setAttribute('role', 'alert')
  overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:#f8fafc;padding:24px;'

  const card = d.createElement('div')
  card.style.cssText = 'max-width:420px;text-align:center;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:28px 24px;box-shadow:0 8px 24px rgba(15,23,42,0.08);'

  const text = d.createElement('p')
  text.style.cssText = 'margin:0 0 18px;color:#334155;font-size:15px;line-height:1.6;'
  text.textContent = message || ''
  card.appendChild(text)

  const btn = d.createElement('button')
  btn.type = 'button'
  btn.style.cssText = 'min-height:44px;padding:0 24px;border:0;border-radius:8px;background:#2563eb;color:#fff;font-size:15px;cursor:pointer;'
  btn.textContent = buttonText || ''
  btn.addEventListener('click', () => {
    const go = onRetry || (() => window.location.reload())
    go()
  })
  card.appendChild(btn)

  overlay.appendChild(card)
  ;(d.body || d.documentElement).appendChild(overlay)
  return overlay
}
