/**
 * 自定义弹窗的无障碍行为（第 8 轮）
 * ================================
 *
 * ## 为什么需要
 *
 * 全仓 7 个**自定义**弹窗（不是 el-dialog，是自己写的 fixed 遮罩）
 * 以前：
 *   · 没有 `role="dialog"` / `aria-modal` → 读屏软件当普通内容念
 *   · 打开后**焦点不动**（还在背景页面上）→ 键盘用户不知道弹窗开了
 *   · **Esc 关不掉** → 只能去点遮罩
 *   · 关闭后**焦点不归还** → 焦点掉回 body，键盘用户要从头 Tab
 *
 * ## 这里做什么
 *
 *   · 打开时聚焦弹窗内**第一个可聚焦元素**
 *   · **Esc 关闭**
 *   · 关闭后把焦点**还给**打开它的那个元素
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

export function useModalDialog (isOpen, onClose) {
  /** 绑到弹窗面板（role="dialog" 的那个元素）上 */
  const panelRef = ref(null)

  /** 打开弹窗前，焦点在哪（关闭后要还回去） */
  let lastFocused = null

  /** 聚焦弹窗内第一个可聚焦元素；一个都没有就聚焦面板本身 */
  const focusFirst = () => {
    const panel = panelRef.value
    if (!panel) return
    const first = panel.querySelector(FOCUSABLE_SELECTOR)
    if (first && typeof first.focus === 'function') {
      first.focus()
    } else if (typeof panel.focus === 'function') {
      panel.focus()
    }
  }

  /** Esc 关闭 */
  const onKeydown = (event) => {
    if (event.key !== 'Escape' && event.key !== 'Esc') return
    if (typeof onClose === 'function') onClose(event)
  }

  watch(isOpen, async (open) => {
    if (open) {
      // 记住打开前的焦点（关闭后归还）
      lastFocused = typeof document !== 'undefined' ? document.activeElement : null
      await nextTick()
      focusFirst()
      if (typeof document !== 'undefined') {
        document.addEventListener('keydown', onKeydown)
      }
    } else {
      if (typeof document !== 'undefined') {
        document.removeEventListener('keydown', onKeydown)
      }
      // 焦点归还：键盘用户不用从头 Tab 一遍
      if (lastFocused && typeof lastFocused.focus === 'function') {
        lastFocused.focus()
      }
      lastFocused = null
    }
  })

  onBeforeUnmount(() => {
    if (typeof document !== 'undefined') {
      document.removeEventListener('keydown', onKeydown)
    }
  })

  return { panelRef }
}
