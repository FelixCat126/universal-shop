import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn() })
}))

vi.mock('@portal/api/users.js', () => ({
  userAPI: { register: vi.fn() }
}))

vi.mock('@portal/stores/user.js', () => ({
  useUserStore: () => ({ setAuth: vi.fn() })
}))

vi.mock('@portal/composables/useToast.js', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn() })
}))

const Register = (await import('@portal/views/Register.vue')).default

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  messages: {
    'zh-CN': {
      user: {
        showPassword: '显示密码',
        hidePassword: '隐藏密码'
      }
    }
  },
  missingWarn: false,
  fallbackWarn: false
})

describe('R200 Register 密码可访问显隐', () => {
  it('密码与确认密码保留 new-password，并分别有 44px 动态 label 的眼睛按钮', async () => {
    const wrapper = mount(Register, {
      global: {
        plugins: [i18n],
        stubs: {
          'router-link': { template: '<a><slot /></a>' },
          CountrySelector: { template: '<select />' }
        }
      }
    })

    const password = wrapper.get('#password')
    const confirm = wrapper.get('#confirmPassword')
    const passwordToggle = wrapper.get('button[aria-controls="password"]')
    const confirmToggle = wrapper.get('button[aria-controls="confirmPassword"]')

    expect(password.attributes('autocomplete')).toBe('new-password')
    expect(confirm.attributes('autocomplete')).toBe('new-password')
    expect(password.attributes('type')).toBe('password')
    expect(confirm.attributes('type')).toBe('password')

    for (const toggle of [passwordToggle, confirmToggle]) {
      expect(toggle.attributes('type')).toBe('button')
      expect(toggle.attributes('aria-label')).toBe('显示密码')
      expect(toggle.classes()).toEqual(expect.arrayContaining(['min-h-[44px]', 'w-11', 'min-w-[44px]']))
    }

    await passwordToggle.trigger('click')
    expect(password.attributes('type')).toBe('text')
    expect(passwordToggle.attributes('aria-label')).toBe('隐藏密码')
    expect(confirm.attributes('type')).toBe('password')

    await confirmToggle.trigger('click')
    expect(confirm.attributes('type')).toBe('text')
    expect(confirmToggle.attributes('aria-label')).toBe('隐藏密码')

    await passwordToggle.trigger('click')
    expect(password.attributes('type')).toBe('password')
    expect(passwordToggle.attributes('aria-label')).toBe('显示密码')
    wrapper.unmount()
  })
})
