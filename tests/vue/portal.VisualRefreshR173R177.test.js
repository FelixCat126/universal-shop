/**
 * R173-R177：门户交易与账户页的纯展示/可访问性视觉契约。
 * 只检查模板与 scoped CSS，不调用下单、支付、登录或注册接口。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '../..')
const readPortal = (file) => fs.readFileSync(path.join(ROOT, 'src/portal', file), 'utf8')

const product = readPortal('views/product/ProductDetail.vue')
const cart = readPortal('views/cart/Cart.vue')
const checkout = readPortal('views/cart/Checkout.vue')
const login = readPortal('views/Login.vue')
const register = readPortal('views/Register.vue')
const profile = readPortal('views/Profile.vue')
const notifications = readPortal('views/Notifications.vue')

describe('R173 ProductDetail 卡片、主次购买操作与移动安全区', () => {
  it('图片、信息和价格有独立视觉层级', () => {
    expect(product).toContain('product-image-card')
    expect(product).toContain('product-info-card')
    expect(product).toContain('product-price-panel')
    expect(product).toContain('rounded-2xl border border-slate-200 bg-white')
  })

  it('立即购买是蓝色主操作，加购是描边次操作，原 testid 不变', () => {
    const buyNow = product.match(/data-testid="product-buy-now"[\s\S]*?class="([^"]+)"/)
    const addToCart = product.match(/data-testid="product-add-to-cart"[\s\S]*?class="([^"]+)"/)
    expect(buyNow?.[1]).toContain('product-primary-action')
    expect(buyNow?.[1]).toContain('bg-blue-600')
    expect(buyNow?.[1]).not.toContain('bg-orange-600')
    expect(addToCart?.[1]).toContain('product-secondary-action')
    expect(addToCart?.[1]).toContain('border-blue-600')
    expect(addToCart?.[1]).toContain('bg-white')
  })

  it('底部栏价格独立占行，按钮保留 44px 热区并适配 safe-area', () => {
    expect(product).toContain('product-sticky-purchase')
    expect(product).toContain('col-span-2 flex items-baseline justify-between')
    expect(product).toContain('grid-cols-2 gap-2.5')
    expect(product).toContain('env(safe-area-inset-bottom, 0px)')
    expect(product).toContain('data-testid="product-buy-now-bar"')
    expect(product).toContain('data-testid="product-add-to-cart-bar"')
  })
})

describe('R174 Cart 商品网格、数量控件与合计层级', () => {
  it('普通商品和套餐使用可收缩的 grid 商品行，库存可横向换行', () => {
    expect(cart).toContain('cart-item-grid')
    expect(cart).toContain('grid-cols-[4rem_minmax(0,1fr)_2.75rem]')
    expect(cart).toContain('sm:grid-cols-[5rem_minmax(0,1fr)_auto_auto]')
    expect(cart).toContain('cart-stock-line')
    expect(cart).toContain('flex-wrap items-center')
  })

  it('数量按钮保留 44px 热区，删除操作默认使用中性色', () => {
    expect(cart).toContain('cart-quantity-group')
    expect(cart).toContain('cart-remove-button')
    expect(cart).toMatch(/cart-remove-button[^"]*text-slate-400/)
    expect(cart).toMatch(/cart-quantity-group[\s\S]*?min-h-\[44px\]/)
  })

  it('合计卡有独立层级和蓝色结算主按钮', () => {
    expect(cart).toContain('cart-summary-card')
    expect(cart).toContain('rounded-xl bg-blue-50/70')
    expect(cart).toMatch(/@click="goToCheckout"[\s\S]*?bg-blue-600/)
  })
})

describe('R175 Checkout 统一区块、表单关联与 390px 防溢出', () => {
  it('区块、商品摘要和合计卡使用统一卡片与网格', () => {
    expect(checkout).toContain('checkout-card')
    expect(checkout).toContain('checkout-item-summary')
    expect(checkout).toContain('grid-cols-[4rem_minmax(0,1fr)]')
    expect(checkout).toContain('checkout-summary-card')
    expect(checkout).toContain('checkout-total')
    expect(checkout).toContain('overflow-x-clip')
  })

  it.each([
    ['checkout-contact-name', 'orderForm.contact_name'],
    ['checkout-contact-phone', 'orderForm.contact_phone'],
    ['checkout-detail-address', 'orderForm.detail_address'],
    ['checkout-address-type', 'orderForm.address_type'],
    ['checkout-referral-code', 'orderForm.referral_code'],
    ['checkout-order-notes', 'orderForm.notes']
  ])('%s 标签与输入原生关联', (id, model) => {
    expect(checkout).toContain(`for="${id}"`)
    expect(checkout).toMatch(new RegExp(`id="${id}"[\\s\\S]*?v-model="${model.replace('.', '\\.')}"`))
  })

  it('输入与主按钮具备移动热区，地址卡支持键盘选择', () => {
    expect(checkout).toContain('checkout-input')
    expect(checkout).toContain('min-h-[44px]')
    expect(checkout).toContain('role="radiogroup"')
    expect(checkout).toContain('@keydown="onAddressKeydown($event, address)"')
    expect(checkout).toContain('addressTabIndex(address)')
    expect(checkout).toMatch(/@click="handleSubmitOrder"[\s\S]*?min-h-\[48px\]/)
  })
})

describe('R176 Login/Register 品牌卡与统一表单层级', () => {
  it.each([
    ['登录', login],
    ['注册', register]
  ])('%s页具备品牌卡、输入 focus 和蓝色主按钮', (_name, source) => {
    expect(source).toContain('auth-brand')
    expect(source).toContain('auth-card')
    expect(source).toContain('auth-input')
    expect(source).toContain('.auth-input:focus')
    expect(source).toContain('auth-primary-button')
    expect(source).toContain('min-h-[48px]')
    expect(source).toContain('box-shadow: 0 0 0 3px')
  })

  it('登录保留忘记密码 testid、44px 链接与可用验证码容器', () => {
    expect(login).toContain('data-testid="forgot-password-link"')
    expect(login).toContain('auth-secondary-link')
    expect(login).toContain('auth-captcha')
    expect(login).toContain('overflow-x-auto')
    expect(login).toMatch(/showPassword = !showPassword[\s\S]*?w-11 min-w-\[44px\]/)
  })

  it('注册条款链接保持 44px 热区', () => {
    expect(register).toContain('auth-consent')
    expect(register).toMatch(/to="\/terms" class="[^"]*min-h-\[44px\]/)
    expect(register).toMatch(/to="\/privacy" class="[^"]*min-h-\[44px\]/)
  })
})

describe('R177 Profile/Notifications 导航和通知层次', () => {
  it('Profile 标签可横向滚动、具备当前页语义和 44px 热区', () => {
    expect(profile).toContain('profile-tabs')
    expect(profile).toContain('overflow-x-auto rounded-xl')
    expect(profile).toContain('profile-tab')
    expect(profile).toContain(':aria-current="activeTab === \'orders\' ? \'page\' : undefined"')
    expect(profile).toMatch(/profile-tab[^']*min-h-\[44px\]/)
  })

  it('Notifications 保留 read/unread 契约、语义化时间和可点击详情链接', () => {
    expect(notifications).toContain('notification-card--read')
    expect(notifications).toContain('notification-card--unread')
    expect(notifications).toContain('notification-card--unread::before')
    expect(notifications).toContain('notifications-empty')
    expect(notifications).toContain('<time')
    expect(notifications).toContain(':datetime="n.created_at"')
    expect(notifications).toMatch(/notification-detail-link[^"]*min-h-\[44px\]/)
  })
})
