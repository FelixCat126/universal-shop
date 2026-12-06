/**
 * 自定义弹窗的无障碍行为（第 8 轮 · 第 86 轮加固）
 * ============================================
 *
 * ## 为什么需要
 *
 * 全仓的自定义弹窗（不是 el-dialog，是自己写的 fixed 遮罩）以前：
 *   · 没有 `role="dialog"` / `aria-modal` → 读屏软件当普通内容念
 *   · 打开后**焦点不动**（还在背景页面上）→ 键盘用户不知道弹窗开了
 *   · **Esc 关不掉** → 只能去点遮罩
 *   · 关闭后**焦点不归还** → 焦点掉回 body，键盘用户要从头 Tab
 *
 * ## 这里做什么（第 86 轮补齐）
 *
 *   · 打开时聚焦弹窗内**第一个可聚焦元素**
 *   · **Tab 焦点循环**（首元素 Shift+Tab → 末元素；末元素 Tab → 首元素）
 *     —— 弹窗声明了 `aria-modal="true"`，焦点就必须关在里面，
 *        否则键盘用户 Tab 一下就跑到背景页面去了（弹窗还在，却"失焦"了）
 *   · 打开时给**背景**加 `inert` + `aria-hidden="true"`
 *     —— 读屏软件与 Tab 顺序都跳过背景（与 aria-modal 的语义一致）
 *   · **Esc 关闭**（捕获阶段 + `stopPropagation()` → 只关最上层那个）
 *   · 关闭后把焦点**还给**打开它的那个元素
 *
 * ## 「只关最上层」（第 86 轮 · L1）
 *
 * Esc 原来监听在**冒泡阶段** → 页面级的 Esc 处理器会**一起**跑：
 *   · 合作方端开着支付弹窗时按 Esc → 移动端菜单也一起关掉
 *   · `OrderDetail.vue` 的两个弹窗 → 一次关两个
 *
 * 现在的做法：
 *   1. 监听改成**捕获阶段**（`document.addEventListener(..., true)`）
 *      → 弹窗的处理器先于页面级处理器跑
 *   2. 处理完 `stopPropagation()` → 页面级的处理器**收不到**这个 Esc
 *   3. 模块级的**弹窗栈** → 只有栈顶（最上层）那个弹窗响应 Esc
 *
 * 弹窗本体还需要加 `role="dialog" aria-modal="true"` 与标题的
 * `aria-labelledby` —— 那是模板的事，这里只管**行为**。
 *
 * @param {import('vue').Ref<boolean>} isOpen 弹窗开关
 * @param {Function} onClose 关闭回调（Esc 时调用）
 * @returns {{ panelRef: import('vue').Ref<HTMLElement|null> }} 绑到弹窗面板上的 ref
 */
import { ref, watch, nextTick, onBeforeUnmount } from 'vue'

/** 弹窗内可聚焦元素 */
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  '[contenteditable]',
  '[tabindex]:not([tabindex="-1"])'
].join(',')

/**
 * 当前打开的弹窗**栈**（最后一个 = 最上层）。
 *
 * Esc 只让栈顶响应 —— 否则同一页面开两个弹窗时按一次 Esc 会把两个都关掉
 * （`src/portal/views/order/OrderDetail.vue` 就是这种页面）。
 */
const modalStack = []

/** 这个弹窗是不是当前最上层（只有最上层响应 Esc / Tab 循环） */
const isTopModal = (entry) =>
  modalStack.length > 0 && modalStack[modalStack.length - 1] === entry

/**
 * 弹窗内**当前可聚焦**的元素（过滤掉隐藏的与禁用的）。
 *
 * @param {HTMLElement|null} panel
 * @returns {HTMLElement[]}
 */
const getFocusable = (panel) => {
  if (!panel || typeof panel.querySelectorAll !== 'function') return []
  const list = Array.from(panel.querySelectorAll(FOCUSABLE_SELECTOR))
  return list.filter((el) => {
    if (el.hasAttribute('disabled')) return false
    if (el.getAttribute('aria-hidden') === 'true') return false
    if (el.hidden) return false
    // 不可见（display:none / visibility:hidden）的元素不参与 Tab 顺序
    try {
      const style = typeof window !== 'undefined' && window.getComputedStyle
        ? window.getComputedStyle(el)
        : null
      if (style && (style.display === 'none' || style.visibility === 'hidden')) return false
    } catch (e) {
      // 取不到样式就当它可见（别因为样式 API 失败就把元素踢出 Tab 顺序）
    }
    return true
  })
}

export function useModalDialog (isOpen, onClose) {
  /** 绑到弹窗面板（role="dialog" 的那个元素）上 */
  const panelRef = ref(null)

  /** 打开弹窗前，焦点在哪（关闭后要还回去） */
  let lastFocused = null

  /** 这次打开期间被隐藏的背景元素（关闭时原样还原） */
  let hiddenBackground = []

  /** 本弹窗在栈里的身份（用来判断自己是不是最上层） */
  const entry = { close: null }

  /** 聚焦弹窗内第一个可聚焦元素；一个都没有就聚焦面板本身 */
  const focusFirst = () => {
    const panel = panelRef.value
    if (!panel) return
    const focusable = getFocusable(panel)
    const first = focusable[0]
    if (first && typeof first.focus === 'function') {
      first.focus()
    } else if (typeof panel.focus === 'function') {
      panel.focus()
    }
  }

  /**
   * 给**背景**加 `inert` + `aria-hidden="true"`。
   *
   * 从面板往上逐层，把每一层的**兄弟节点**都藏起来 —— 一直到 body。
   * 面板自己的祖先不动（否则会把面板自己也藏掉）。
   *
   * @param {HTMLElement|null} panel
   * @returns {HTMLElement[]} 被隐藏的元素（关闭时还原）
   */
  const hideBackground = (panel) => {
    const hidden = []
    if (!panel || typeof document === 'undefined') return hidden
    let node = panel
    while (node && node.parentElement) {
      const parent = node.parentElement
      const children = Array.from(parent.children || [])
      for (const sib of children) {
        if (sib === node) continue
        // 已经被别的弹窗藏起来了 → 不重复处理（还原时也别把它提前放出来）
        if (sib.hasAttribute('aria-hidden') || sib.hasAttribute('inert')) continue
        sib.setAttribute('aria-hidden', 'true')
        // ⚠️ 只对「可能有可聚焦内容 / 有文字」的兄弟加 inert（第 86 轮修）：
        //   弹窗的**遮罩**通常就是 panel 的兄弟节点，而且是空 div —— 给它加 inert
        //   会把它的 click 事件一起禁掉 → 「点遮罩关闭」直接失效（回归）。
        //   空遮罩既没有可聚焦元素也没有文字，inert 对它本来就没有意义。
        const looksLikeBackdrop =
          sib.hasAttribute('data-modal-backdrop') ||
          /backdrop|overlay|mask|遮罩/i.test(String(sib.className || ''))
        const hasFocusable = sib.matches(FOCUSABLE_SELECTOR) || !!sib.querySelector(FOCUSABLE_SELECTOR)
        const hasText = (sib.textContent || '').trim().length > 0
        if (hasFocusable || (hasText && !looksLikeBackdrop)) {
          try {
            sib.setAttribute('inert', '')
            sib.inert = true
          } catch (e) {
            // 老浏览器不认 inert 属性 → aria-hidden 仍然起作用
          }
        }
        hidden.push(sib)
      }
      node = parent
      if (parent === document.body) break
    }
    return hidden
  }

  /** 还原背景 */
  const restoreBackground = () => {
    for (const el of hiddenBackground) {
      try {
        el.removeAttribute('aria-hidden')
        el.removeAttribute('inert')
        el.inert = false
      } catch (e) {
        // 忽略
      }
    }
    hiddenBackground = []
  }

  /**
   * Tab 焦点循环：焦点**不许**跑出弹窗。
   *
   *   · 末元素上按 Tab → 回到首元素
   *   · 首元素上按 Shift+Tab → 跳到末元素
   *   · 焦点根本不在弹窗里（在 body / 背景上）→ 直接拉回首元素
   */
  const trapFocus = (event) => {
    const panel = panelRef.value
    if (!panel) return
    const focusable = getFocusable(panel)
    if (!focusable.length) {
      // 一个可聚焦元素都没有 → 把焦点锁在面板上
      event.preventDefault()
      if (typeof panel.focus === 'function' && document.activeElement !== panel) {
        panel.focus()
      }
      return
    }
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    const active = document.activeElement
    const inside = active === panel || (active && panel.contains(active))

    if (event.shiftKey) {
      if (!inside || active === first) {
        event.preventDefault()
        last.focus()
      }
    } else if (!inside || active === last) {
      event.preventDefault()
      first.focus()
    }
  }

  /** Esc 关闭 / Tab 焦点循环 */
  const onKeydown = (event) => {
    // 只有**最上层**的弹窗响应（否则一次按 Esc 关掉两个）
    if (!isTopModal(entry)) return

    if (event.key === 'Escape' || event.key === 'Esc') {
      // 捕获阶段 + stopPropagation → 页面级的 Esc 处理器收不到这个事件
      // （合作方端开支付弹窗时按 Esc，不应该把移动端菜单也关掉）
      event.preventDefault()
      event.stopPropagation()
      if (typeof onClose === 'function') onClose(event)
      return
    }

    if (event.key === 'Tab') {
      trapFocus(event)
    }
  }

  watch(isOpen, async (open) => {
    if (open) {
      // 记住打开前的焦点（关闭后归还）
      lastFocused = typeof document !== 'undefined' ? document.activeElement : null
      modalStack.push(entry)
      await nextTick()
      // 先把焦点挪进弹窗，再藏背景 —— 否则浏览器会警告
      // 「aria-hidden 的后代还持有焦点」
      focusFirst()
      hiddenBackground = hideBackground(panelRef.value)
      if (typeof document !== 'undefined') {
        document.addEventListener('keydown', onKeydown, true)
      }
    } else {
      if (typeof document !== 'undefined') {
        document.removeEventListener('keydown', onKeydown, true)
      }
      const idx = modalStack.lastIndexOf(entry)
      if (idx >= 0) modalStack.splice(idx, 1)
      restoreBackground()
      // 焦点归还：键盘用户不用从头 Tab 一遍
      if (lastFocused && typeof lastFocused.focus === 'function') {
        lastFocused.focus()
      }
      lastFocused = null
    }
  })

  onBeforeUnmount(() => {
    if (typeof document !== 'undefined') {
      document.removeEventListener('keydown', onKeydown, true)
    }
    const idx = modalStack.lastIndexOf(entry)
    if (idx >= 0) modalStack.splice(idx, 1)
    restoreBackground()
  })

  return { panelRef }
}
