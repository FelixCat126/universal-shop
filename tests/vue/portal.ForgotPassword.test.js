/**
 * VC-ForgotPassword — 找回密码（短信验证码）
 *   覆盖：
 *     FP-1 手机号格式不对 → 错误落到 phone 字段（带 aria-invalid）
 *     FP-2 滑块通过 → 发出 OTP 请求 → 展开验证码/新密码表单
 *     FP-3 服务端给了 code=OTP_INVALID → 错误落到 **otp** 字段（不靠中文文案分流）
 *     FP-4 服务端没给 code → 兜底也落到 otp 字段（本地密码策略再判一次）
 *     FP-5 服务端给了 code=PASSWORD_POLICY_FAILED → 错误落到 newPassword 字段
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {} }),
  useRouter: () => ({ push })
}));

vi.mock('@portal/api/index.js', () => ({
  default: { get: vi.fn(), post: vi.fn() }
}));

// 公开配置走真实实现，但把 fetch 拦下来（模块级缓存 + 30s TTL，测试里直接喂数据）
vi.stubGlobal('fetch', vi.fn(async () => ({
  ok: true,
  json: async () => ({ success: true, data: { sms_configured: true } })
})));

const apiModule = await import('@portal/api/index.js');
const api = apiModule.default;
const ForgotPassword = (await import('@portal/views/ForgotPassword.vue')).default;

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  messages: {
    'zh-CN': {
      user: {
        forgotPassword: '找回密码',
        forgotPasswordHint: '输入手机号',
        phone: '手机号',
        phoneInputPlaceholder: '请输入手机号',
        otpCode: '短信验证码',
        otpPlaceholder: '请输入短信验证码',
        otpRequired: '请输入验证码',
        otpSent: '验证码已发送',
        otpInvalid: '验证码错误或已过期',
        otpResendHint: '请重新获取',
        resendOtp: '重新获取',
        newPassword: '新密码',
        newPasswordPlaceholder: '请输入新密码',
        togglePassword: '切换密码可见',
        sendOtp: '发送验证码',
        resetPassword: '重置密码',
        captchaInvalid: '验证码错误',
        passwordResetOk: '密码已重置',
        smsNotConfigured: '短信通道未配置',
        phoneRequirement: '手机号 {country} {length} 位'
      },
      common: { selectCountry: '选择国家', loading: '加载中...', submitting: '提交中...', error: '出错了', back: '返回' },
      country: { thailand: '泰国', china: '中国', malaysia: '马来西亚' },
      validation: {
        phoneRequired: '请输入手机号码',
        phoneDigitsOnly: '手机号只能包含数字',
        phoneEmptyFields: '手机号和国家区号不能为空',
        unsupportedCountryCode: '不支持的国家区号',
        phoneInvalidFormat: '手机号格式不正确',
        phonePatternThailand: '泰国手机号必须为9-10位数字',
        phonePatternChina: '中国手机号必须以1开头',
        phonePatternMalaysia: '马来西亚手机号必须为9-10位数字',
        passwordMinLength: '密码至少8个字符',
        passwordNeedsDigit: '密码须包含至少一个数字',
        passwordNeedsLetter: '密码须包含至少一个英文字母',
        password: '请符合下方密码复杂度要求',
        passwordPolicyHint: '至少8位；须同时含英文字母与数字'
      }
    }
  }
});

/** 滑块验证码替身：点一下就发 verify 事件，并暴露 token */
const SliderCaptchaStub = {
  name: 'SliderCaptcha',
  emits: ['verify'],
  setup (props, { emit }) {
    return {
      token: 'stub-captcha-token',
      showSuccess: () => {},
      showFailed: () => {},
      refresh: () => {},
      onTap: () => emit('verify', 1)
    };
  },
  template: '<button class="captcha-stub" @click="onTap">captcha</button>'
};

function mountFP () {
  return mount(ForgotPassword, {
    global: {
      plugins: [i18n],
      stubs: {
        'router-link': { template: '<a><slot /></a>' },
        SliderCaptcha: SliderCaptchaStub
      }
    }
  });
}

/** 填手机号 → 过滑块 → 进入「已发验证码」状态 */
async function sendOtp (w, phone) {
  await w.find('#reset-phone').setValue(phone || '0812345678');
  await w.find('.captcha-stub').trigger('click');
  await flushPromises();
}

beforeEach(() => {
  push.mockReset();
  api.get.mockReset();
  api.post.mockReset();
  api.post.mockResolvedValue({ data: { success: true } });
});

describe('VC.views.ForgotPassword', () => {
  it('FP-1 手机号格式不对 → 错误落到 phone 字段', async () => {
    const w = mountFP();
    await w.find('#reset-phone').setValue('123');
    await w.find('form').trigger('submit');
    await flushPromises();
    const err = w.find('#forgot-phone-error');
    expect(err.exists()).toBe(true);
    expect(err.attributes('role')).toBe('alert');
    expect(w.find('#reset-phone').attributes('aria-invalid')).toBe('true');
  });

  it('FP-2 滑块通过 → 发出 OTP 请求 → 展开验证码表单', async () => {
    const w = mountFP();
    await sendOtp(w);
    expect(api.post).toHaveBeenCalled();
    expect(api.post.mock.calls[0][0]).toBe('/users/forgot-password');
    expect(w.find('#reset-otp').exists()).toBe(true);
    expect(w.find('#reset-password').exists()).toBe(true);
  });

  it('FP-3 服务端给了 code=OTP_INVALID → 错误落到 otp 字段（不靠文案分流）', async () => {
    const w = mountFP();
    await sendOtp(w);
    api.post.mockRejectedValueOnce({ response: { data: { code: 'OTP_INVALID', message: 'otp invalid' } } });
    await w.find('#reset-otp').setValue('000000');
    await w.find('#reset-password').setValue('Passw0rd123');
    await w.find('form').trigger('submit');
    await flushPromises();
    expect(w.find('#forgot-otp-error').exists()).toBe(true);
    expect(w.find('#forgot-password-error').exists()).toBe(false);
  });

  it('FP-4 服务端没给 code → 兜底也落到 otp 字段', async () => {
    const w = mountFP();
    await sendOtp(w);
    api.post.mockRejectedValueOnce({ response: { data: { message: 'boom' } } });
    await w.find('#reset-otp').setValue('000000');
    await w.find('#reset-password').setValue('Passw0rd123');
    await w.find('form').trigger('submit');
    await flushPromises();
    expect(w.find('#forgot-otp-error').exists()).toBe(true);
    expect(w.find('#forgot-password-error').exists()).toBe(false);
  });

  it('FP-5 服务端给了 code=PASSWORD_POLICY_FAILED → 错误落到 newPassword 字段', async () => {
    const w = mountFP();
    await sendOtp(w);
    api.post.mockRejectedValueOnce({ response: { data: { code: 'PASSWORD_POLICY_FAILED', message: 'weak' } } });
    await w.find('#reset-otp').setValue('000000');
    await w.find('#reset-password').setValue('Passw0rd123');
    await w.find('form').trigger('submit');
    await flushPromises();
    expect(w.find('#forgot-password-error').exists()).toBe(true);
    expect(w.find('#forgot-otp-error').exists()).toBe(false);
  });

  it('FP-6 OTP 与重置请求提交规范化手机号，输入框保留原始展示', async () => {
    const w = mountFP();
    await sendOtp(w, '912-345 678');

    expect(w.find('#reset-phone').element.value).toBe('912-345 678');
    expect(api.post.mock.calls[0][0]).toBe('/users/forgot-password');
    expect(api.post.mock.calls[0][1]).toEqual(expect.objectContaining({ phone: '912345678' }));

    await w.find('#reset-otp').setValue('000000');
    await w.find('#reset-password').setValue('Passw0rd123');
    await w.find('form').trigger('submit');
    await flushPromises();

    expect(api.post.mock.calls[1][0]).toBe('/users/reset-password');
    expect(api.post.mock.calls[1][1]).toEqual(expect.objectContaining({ phone: '912345678' }));
    expect(w.find('#reset-phone').element.value).toBe('912-345 678');
    w.unmount();
  });
});
