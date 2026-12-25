/**
 * 三端 SliderCaptcha 组件适配全宽画布拼图测试：
 * 服务端返回的 piece 是 300×150 全宽透明画布（不返回 y），组件必须只按滑动距离水平平移，
 * 且不能再用 `y` 或 `pieceWidth` 去偏移拼图块位置（否则拼图会错位到顶部或缩成小块）。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import PortalSliderCaptcha from '@portal/components/SliderCaptcha.vue'
import AdminSliderCaptcha from '@admin/components/SliderCaptcha.vue'
import PartnerSliderCaptcha from '@partner/components/SliderCaptcha.vue'

const portalApiGet = vi.hoisted(() => vi.fn())
vi.mock('@portal/api/index.js', () => ({ default: { get: portalApiGet } }))

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  missingWarn: false,
  fallbackWarn: false,
  messages: {
    'zh-CN': {
      captcha: { title: '安全验证', loading: '加载中', slideTip: '向右滑动', failed: '失败', success: '成功', loadFailed: '加载失败' },
      common: { retry: '重试' },
      error: { loadFailed: '加载失败' }
    }
  }
})

const challenge = {
  token: 'tok-1',
  bg: 'data:image/png;base64,bg',
  piece: 'data:image/png;base64,piece',
  width: 300,
  height: 150,
  pieceWidth: 48,
  maxX: 252,
  expires_in_ms: 300000
}

describe('三端滑块组件使用全宽画布拼图（不依赖 y）', () => {
  beforeEach(() => {
    portalApiGet.mockReset().mockResolvedValue({ data: { success: true, data: challenge } })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, data: challenge })
    }))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('CAP-UI-1 门户组件：拼图画布铺满高度并随滑块水平移动', async () => {
    const wrapper = mount(PortalSliderCaptcha, { global: { plugins: [i18n] } })
    await flushPromises()
    const imgs = wrapper.findAll('img')
    expect(imgs.length).toBe(2)
    const piece = imgs[1]
    expect(piece.element.style.top).toBe('0px')
    expect(piece.element.style.width).toBe('300px')
    expect(piece.element.style.height).toBe('150px')
    expect(piece.element.style.left).toBe('0px')
    wrapper.unmount()
  })

  it('CAP-UI-2 管理端组件：pieceStyle 使用全画布尺寸且 top 为 0', async () => {
    const wrapper = mount(AdminSliderCaptcha, {
      global: {
        plugins: [i18n],
        stubs: { AppIcon: true }
      }
    })
    await flushPromises()
    const piece = wrapper.get('.captcha-piece')
    expect(piece.element.style.top).toBe('0px')
    expect(piece.element.style.width).toBe('300px')
    expect(piece.element.style.height).toBe('150px')
    wrapper.unmount()
  })

  it('CAP-UI-3 合作方组件：pieceStyle 宽 100% 且 top 为 0%', async () => {
    const wrapper = mount(PartnerSliderCaptcha, { global: { plugins: [i18n] } })
    await flushPromises()
    const imgs = wrapper.findAll('img')
    expect(imgs.length).toBe(2)
    const piece = imgs[1]
    expect(piece.element.style.top).toBe('0%')
    expect(piece.element.style.width).toBe('100%')
    expect(piece.element.style.left).toBe('0%')
    wrapper.unmount()
  })
})
