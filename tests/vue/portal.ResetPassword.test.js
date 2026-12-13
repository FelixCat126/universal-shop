/**
 * VC-ResetPassword — 一次性链接设置新密码
 *   覆盖：
 *     RP-1 链接有效 → 显示改密表单
 *     RP-2 链接无效/过期 → 显示失效提示（不给用户一个用不了的表单）
 *     RP-3 两次密码不一致 → 错误落到 confirm 字段 + aria-invalid
 *     RP-4 提交成功 → 跳回登录页
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: { token: 'tok-123' } }),
  useRouter: () => ({ push })
}));

vi.mock('@portal/api/index.js', () => ({
  default: { get: vi.fn(), post: vi.fn() }
}));

const apiModule = await import('@portal/api/index.js');
const api = apiModule.default;
const ResetPassword = (await import('@portal/views/ResetPassword.vue')).default;

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  messages: {
    'zh-CN': {
      user: {
        resetPasswordTitle: '设置新密码',
        resetPasswordHint: '通过链接设置新密码',
        resetPasswordFor: '账号：{account}',
        resetLinkInvalid: '改密链接无效、已过期或已使用过',
        newPassword: '新密码',
        confirmPassword: '确认密码',
        newPasswordPlaceholder: '请输入新密码',
        confirmPasswordPlaceholder: '请再次输入新密码',
        passwordMismatch: '两次输入的密码不一致',
        passwordPolicyHint: '至少 8 位，含字母与数字',
        saveNewPassword: '保存新密码',
        backToLogin: '返回登录',
        resetPasswordFailed: '重置密码失败，请稍后再试',
        showPassword: '显示密码',
        hidePassword: '隐藏密码'
      },
      common: { loading: '加载中...', submitting: '提交中...' },
      validation: { passwordPolicyHint: '至少 8 位，含字母与数字', confirmPasswordRequired: '请确认密码' }
    }
  }
});

function mountRP () {
  return mount(ResetPassword, {
    global: {
      plugins: [i18n],
      stubs: { 'router-link': { template: '<a><slot /></a>' } }
    }
  });
}

beforeEach(() => {
  push.mockReset();
  api.get.mockReset();
  api.post.mockReset();
});

describe('VC.views.ResetPassword', () => {
  it('RP-1 链接有效 → 显示改密表单', async () => {
    api.get.mockResolvedValue({ data: { success: true, data: { valid: true, account: '0812345678' } } });
    const w = mountRP();
    await flushPromises();
    expect(w.find('#new-password').exists()).toBe(true);
    expect(w.find('#confirm-password').exists()).toBe(true);
  });

  it('RP-2 链接无效 → 显示失效提示', async () => {
    api.get.mockResolvedValue({ data: { success: true, data: { valid: false } } });
    const w = mountRP();
    await flushPromises();
    expect(w.text()).toContain('改密链接无效');
    expect(w.find('#new-password').exists()).toBe(false);
  });

  it('RP-3 两次密码不一致 → 错误落到 confirm 字段 + aria-invalid', async () => {
    api.get.mockResolvedValue({ data: { success: true, data: { valid: true, account: '0812345678' } } });
    const w = mountRP();
    await flushPromises();
    await w.find('#new-password').setValue('Passw0rd123');
    await w.find('#confirm-password').setValue('Different123');
    await w.find('form').trigger('submit');
    await flushPromises();
    const err = w.find('#reset-confirm-error');
    expect(err.exists()).toBe(true);
    expect(err.attributes('role')).toBe('alert');
    expect(w.find('#confirm-password').attributes('aria-invalid')).toBe('true');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('RP-4 提交成功 → 跳回登录页', async () => {
    api.get.mockResolvedValue({ data: { success: true, data: { valid: true, account: '0812345678' } } });
    api.post.mockResolvedValue({ data: { success: true } });
    const w = mountRP();
    await flushPromises();
    await w.find('#new-password').setValue('Passw0rd123');
    await w.find('#confirm-password').setValue('Passw0rd123');
    await w.find('form').trigger('submit');
    await flushPromises();
    expect(push).toHaveBeenCalledWith('/portal/login?reset=1');
  });

  it('R201 两个新密码框保留 autocomplete，并有独立 44px 动态 label 显隐按钮', async () => {
    api.get.mockResolvedValue({ data: { success: true, data: { valid: true } } })
    const w = mountRP()
    await flushPromises()
    const password = w.get('#new-password')
    const confirm = w.get('#confirm-password')
    const passwordToggle = w.get('button[aria-controls="new-password"]')
    const confirmToggle = w.get('button[aria-controls="confirm-password"]')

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
    w.unmount()
  })
});
