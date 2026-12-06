/**
 * useModalDialog 的无障碍行为（第 86 轮 · M3 + L1 + M4）
 * ===================================================
 *
 * ## 守什么
 *
 *   · **MD-1** 打开时聚焦弹窗内第一个可聚焦元素
 *   · **MD-2** **Tab 焦点循环**：末元素 Tab → 首元素；首元素 Shift+Tab → 末元素
 *     （弹窗声明了 `aria-modal="true"`，焦点就必须关在里面）
 *   · **MD-3** 打开时给**背景**加 `inert` + `aria-hidden="true"`；关闭时还原
 *   · **MD-4** **Esc 关闭**，且**不**触发页面级的 Esc 处理器
 *     （合作方端开支付弹窗时按 Esc，不应该把移动端菜单也关掉）
 *   · **MD-5** 两个弹窗同时开着 → 只关**最上层**那个
 *   · **MD-6** 关闭后把焦点**还给**打开它的那个元素
 *   · **MD-7** 接线检查：合作方端地址弹窗 / 门户改密弹窗都接了 useModalDialog
 */
import { describe, it, expect, vi } from 'vitest'
import { defineComponent, h, ref, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import fs from 'fs'
import path from 'path'
import { useModalDialog } from '../../src/portal/composables/useModalDialog.js'

const ROOT = path.resolve(__dirname, '../..')

/** 造一个用 useModalDialog 的测试组件 */
function makeHarness (onClose) {
  const state = { isOpen: ref(false), panelRef: null }
  const Comp = defineComponent({
    setup () {
      const { panelRef } = useModalDialog(state.isOpen, onClose)
      state.panelRef = panelRef
      return () => h('div', [
        h('button', { id: 'opener', onClick: () => { state.isOpen.value = true } }, 'open'),
        state.isOpen.value
          ? h('div', { id: 'panel', ref: panelRef, tabindex: '-1' }, [
              h('button', { id: 'first' }, 'first'),
              h('button', { id: 'last' }, 'last')
            ])
          : null
      ])
    }
  })
  return { Comp, state }
}

/** 造一个挂到 body 上的容器（旁边放一个"背景"元素用来验证 inert） */
function mountHarness (onClose) {
  const host = document.createElement('div')
  const sibling = document.createElement('div')
  sibling.id = 'background'
  document.body.appendChild(host)
  document.body.appendChild(sibling)
  const { Comp, state } = makeHarness(onClose)
  const wrapper = mount(Comp, { attachTo: host })
  return { wrapper, state, host, sibling }
}

/** 等 composable 的 watcher（内部还有一次 await nextTick）跑完 */
async function flush () {
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
}

describe('useModalDialog', () => {
  it('MD-1 打开时聚焦弹窗内第一个可聚焦元素', async () => {
    const { wrapper, state } = mountHarness(() => {})
    state.isOpen.value = true
    await flush()
    expect(document.activeElement?.id).toBe('first')
    wrapper.unmount()
  })

  it('MD-2 Tab 焦点循环（末元素 → 首元素；首元素 Shift+Tab → 末元素）', async () => {
    const { wrapper, state } = mountHarness(() => {})
    state.isOpen.value = true
    await flush()

    const last = document.getElementById('last')
    const first = document.getElementById('first')
    expect(last).toBeTruthy()
    expect(first).toBeTruthy()

    // 末元素上按 Tab → 回到首元素
    last.focus()
    last.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    await flush()
    expect(document.activeElement?.id, '末元素 Tab 必须回到首元素').toBe('first')

    // 首元素上按 Shift+Tab → 跳到末元素
    first.focus()
    first.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }))
    await flush()
    expect(document.activeElement?.id, '首元素 Shift+Tab 必须跳到末元素').toBe('last')

    wrapper.unmount()
  })

  it('MD-3 打开时背景被 aria-hidden；有可聚焦内容的背景还会被 inert，关闭后还原', async () => {
    const { wrapper, state, sibling } = mountHarness(() => {})
    // 再造两个背景：一个有可聚焦内容，一个像遮罩（空 / 带 backdrop 类名）
    const richBg = document.createElement('div')
    richBg.id = 'rich-background'
    richBg.innerHTML = '<button id="bg-btn">bg</button>'
    document.body.appendChild(richBg)
    const backdropBg = document.createElement('div')
    backdropBg.id = 'backdrop-background'
    backdropBg.className = 'fixed inset-0 bg-black/50 backdrop'
    backdropBg.textContent = '点击任意处关闭'
    document.body.appendChild(backdropBg)

    expect(sibling.hasAttribute('aria-hidden')).toBe(false)

    state.isOpen.value = true
    await flush()
    // 读屏层面：所有背景都要被藏起来
    expect(sibling.getAttribute('aria-hidden'), '空背景也要被藏起来').toBe('true')
    expect(richBg.getAttribute('aria-hidden')).toBe('true')
    expect(backdropBg.getAttribute('aria-hidden')).toBe('true')
    // 交互层面（第 86 轮修）：只有**有可聚焦内容**的背景才 inert；
    // 空的 / 遮罩样的兄弟加了 inert 会把它的 click 一起禁掉 → 「点遮罩关闭」失效。
    expect(richBg.hasAttribute('inert'), '有可聚焦内容的背景必须 inert').toBe(true)
    expect(sibling.hasAttribute('inert'), '空遮罩不能 inert（否则点遮罩关闭失效）').toBe(false)
    expect(backdropBg.hasAttribute('inert'), '遮罩样的兄弟不能 inert（否则点遮罩关闭失效）').toBe(false)

    state.isOpen.value = false
    await flush()
    expect(sibling.hasAttribute('aria-hidden'), '关闭后要还原').toBe(false)
    expect(richBg.hasAttribute('inert')).toBe(false)
    expect(backdropBg.hasAttribute('aria-hidden')).toBe(false)

    richBg.remove()
    backdropBg.remove()
    wrapper.unmount()
  })

  it('MD-4 Esc 关闭，且**不**冒泡给页面级的 Esc 处理器', async () => {
    const onClose = vi.fn()
    const pageHandler = vi.fn()
    window.addEventListener('keydown', pageHandler)
    const { wrapper, state } = mountHarness(onClose)
    state.isOpen.value = true
    await flush()

    document.activeElement.dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    )
    expect(onClose, 'Esc 必须关弹窗').toHaveBeenCalledTimes(1)
    expect(pageHandler, '页面级的 Esc 处理器不该同时被触发').toHaveBeenCalledTimes(0)

    window.removeEventListener('keydown', pageHandler)
    wrapper.unmount()
  })

  it('MD-5 两个弹窗 → 只关最上层那个', async () => {
    const closeA = vi.fn()
    const closeB = vi.fn()
    const a = mountHarness(closeA)
    const b = mountHarness(closeB)
    a.state.isOpen.value = true
    await flush()
    b.state.isOpen.value = true
    await flush()

    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(closeB, '最上层的弹窗要响应 Esc').toHaveBeenCalledTimes(1)
    expect(closeA, '下层的弹窗不该被关掉').toHaveBeenCalledTimes(0)

    a.wrapper.unmount()
    b.wrapper.unmount()
  })

  it('MD-6 关闭后把焦点还给打开它的元素', async () => {
    const { wrapper, state } = mountHarness(() => {})
    const opener = document.getElementById('opener')
    opener.focus()
    state.isOpen.value = true
    await flush()
    expect(document.activeElement?.id).not.toBe('opener')

    state.isOpen.value = false
    await flush()
    expect(document.activeElement?.id, '关闭后焦点要归还').toBe('opener')
    wrapper.unmount()
  })

  it('MD-7 合作方端地址弹窗 / 门户改密弹窗都接了 useModalDialog', () => {
    const partner = fs.readFileSync(path.join(ROOT, 'src/partner/views/Addresses.vue'), 'utf8')
    expect(partner, '合作方端地址弹窗要接 useModalDialog').toMatch(/useModalDialog/)
    expect(partner, 'panelRef 要绑到面板元素上').toMatch(/:ref="\w*[Pp]anelRef"/)

    const profile = fs.readFileSync(path.join(ROOT, 'src/portal/views/Profile.vue'), 'utf8')
    expect(profile, '门户改密弹窗要接 useModalDialog').toMatch(/useModalDialog/)
    expect(profile, '改密弹窗要有 aria-labelledby').toMatch(/aria-labelledby="profile-password-title"/)
  })
});
