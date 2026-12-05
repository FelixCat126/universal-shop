/**
 * VP-PartnerOnlinePayModal — 合作方在线支付确认弹窗（高风险）
 *   覆盖：
 *     VP-1 modelValue=false → 不渲染
 *     VP-2 金额与 USDT 换算显示正确
 *     VP-3 「确认支付」emit confirm；「取消」emit cancel
 *     VP-4 点遮罩 → emit cancel；确认中（confirming）时不 emit
 *     VP-5 弹窗有 dialog 语义（role/aria-modal）+ 标题关联
 */
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import PartnerOnlinePayModal from '@partner/components/PartnerOnlinePayModal.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  messages: {
    'zh-CN': {
      payment: {
        scanToPay: '扫码支付',
        orderAmount: '订单金额',
        usdtAmount: 'USDT 金额',
        qrCode: '支付二维码',
        supportedMethods: '支持扫码支付',
        qrCodeSaveTip: '保存二维码',
        scanInstruction: '请使用钱包扫码',
        rightClickToSave: '右键保存图片',
        confirmAfterPayment: '支付完成后请点确认',
        cancel: '取消',
        complete: '确认支付'
      },
      shop: { submitting: '提交中...' }
    }
  }
});

function mountModal (props = {}) {
  return mount(PartnerOnlinePayModal, {
    props: { modelValue: true, totalThb: 1000, exchangeRateUsd: 0.03, ...props },
    global: { plugins: [i18n] }
  });
}

describe('VP.components.PartnerOnlinePayModal', () => {
  it('VP-1 modelValue=false → 不渲染', () => {
    const w = mountModal({ modelValue: false });
    expect(w.find('[role="dialog"]').exists()).toBe(false);
  });

  it('VP-2 金额与 USDT 换算显示正确', () => {
    const w = mountModal({ totalThb: 1000, exchangeRateUsd: 0.03 });
    const text = w.text();
    expect(text).toContain('1000.00');
    expect(text).toContain('30.00');
  });

  it('VP-3 确认 emit confirm，取消 emit cancel', async () => {
    const w = mountModal();
    const buttons = w.findAll('button');
    const cancelBtn = buttons.find((b) => b.text().includes('取消'));
    const confirmBtn = buttons.find((b) => b.text().includes('确认支付'));
    expect(cancelBtn).toBeTruthy();
    expect(confirmBtn).toBeTruthy();
    await cancelBtn.trigger('click');
    expect(w.emitted('cancel')).toBeTruthy();
    await confirmBtn.trigger('click');
    expect(w.emitted('confirm')).toBeTruthy();
  });

  it('VP-4 点遮罩 → emit cancel；confirming 时不 emit', async () => {
    const w = mountModal();
    const backdrop = w.find('.bg-black');
    expect(backdrop.exists()).toBe(true);
    await backdrop.trigger('click');
    expect(w.emitted('cancel')).toBeTruthy();

    const w2 = mountModal({ confirming: true });
    await w2.find('.bg-black').trigger('click');
    expect(w2.emitted('cancel')).toBeFalsy();
  });

  it('VP-5 弹窗有 dialog 语义 + 标题关联', () => {
    const w = mountModal();
    const dialog = w.find('[role="dialog"]');
    expect(dialog.exists()).toBe(true);
    expect(dialog.attributes('aria-modal')).toBe('true');
    const labelledBy = dialog.attributes('aria-labelledby');
    expect(labelledBy).toBeTruthy();
    expect(w.find('#' + labelledBy).exists()).toBe(true);
  });
});
