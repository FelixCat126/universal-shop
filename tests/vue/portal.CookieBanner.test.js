/**
 * VC-CookieBanner — Cookie / 本地存储告知横幅
 *   覆盖：
 *     CB-1 未同意 → 横幅出现
 *     CB-2 已同意 → 横幅不出现
 *     CB-3 点「我知道了」→ 横幅消失 + 落盘同意时间
 *     CB-4 横幅有 region 语义与 aria-label（读屏能定位）
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import CookieBanner from '@portal/components/CookieBanner.vue'
import { CONSENT_KEY } from '@portal/utils/consent.js'

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  messages: {
    'zh-CN': {
      cookie: { title: '我们使用本地存储', body: '用于登录态与偏好设置。', accept: '我知道了' },
      legal: { privacyLink: '隐私政策' }
    }
  }
});

function mountCB () {
  return mount(CookieBanner, {
    global: {
      plugins: [i18n],
      stubs: { 'router-link': { template: '<a><slot /></a>' } }
    }
  });
}

beforeEach(() => {
  localStorage.clear();
});

describe('VC.components.CookieBanner', () => {
  it('CB-1 未同意 → 横幅出现', async () => {
    const w = mountCB();
    await nextTick();
    expect(w.text()).toContain('我们使用本地存储');
    expect(w.text()).toContain('我知道了');
  });

  it('CB-2 已同意 → 横幅不出现', () => {
  localStorage.setItem(CONSENT_KEY, new Date().toISOString());
    const w = mountCB();
    expect(w.text()).not.toContain('我知道了');
  });

  it('CB-3 点「我知道了」→ 横幅消失 + 落盘同意时间', async () => {
    const w = mountCB();
    await nextTick();
    const btn = w.findAll('button').find((b) => b.text().includes('我知道了'));
    expect(btn).toBeTruthy();
    await btn.trigger('click');
    expect(w.text()).not.toContain('我知道了');
    expect(localStorage.getItem(CONSENT_KEY)).toBeTruthy();
  });

  it('CB-4 横幅有 region 语义与 aria-label', async () => {
    const w = mountCB();
    await nextTick();
    const region = w.find('[role="region"]');
    expect(region.exists()).toBe(true);
    expect(region.attributes('aria-label')).toBeTruthy();
  });
});
