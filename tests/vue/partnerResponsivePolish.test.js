/**
 * R183–187 合作方展示层聚焦护栏。
 *
 * 这里只检查展示契约，不挂载页面、不请求 API，也不覆盖下单/支付逻辑：
 *   - 白色卡片、移动端信息分区与长金额折行
 *   - 清单/订单/地址的 44px 操作热区
 *   - 弹窗、Toast、导航的 safe-area 与键盘焦点
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { parse } from '@vue/compiler-sfc'

const ROOT = path.resolve(__dirname, '../..')
const FILES = {
  app: 'src/partner/App.vue',
  shop: 'src/partner/views/Shop.vue',
  orders: 'src/partner/views/Orders.vue',
  addresses: 'src/partner/views/Addresses.vue',
  toast: 'src/partner/components/ToastItem.vue',
  toastContainer: 'src/partner/components/ToastContainer.vue'
}

function source (rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8')
}

function template (rel) {
  const { descriptor, errors } = parse(source(rel), { filename: rel })
  expect(errors, `${rel} 模板应能解析`).toEqual([])
  expect(descriptor.template, `${rel} 缺少模板`).toBeTruthy()
  return descriptor.template.ast
}

function elements (root) {
  const out = []
  const walk = (node) => {
    if (!node) return
    if (node.type === 1) out.push(node)
    for (const child of node.children || []) walk(child)
  }
  walk(root)
  return out
}

function attr (node, name) {
  const prop = (node.props || []).find(p => p.type === 6 && p.name === name)
  return prop?.value?.content ?? null
}

function classes (node) {
  const tokens = new Set()
  const staticClass = attr(node, 'class')
  if (staticClass) staticClass.split(/\s+/).filter(Boolean).forEach(t => tokens.add(t))
  for (const prop of node.props || []) {
    if (prop.type !== 7 || prop.name !== 'bind' || prop.arg?.content !== 'class') continue
    const expression = prop.exp?.content || ''
    const re = /'([^']*)'|"([^"]*)"|`([^`]*)`/g
    let match
    while ((match = re.exec(expression))) {
      const value = match[1] || match[2] || match[3] || ''
      value.split(/\s+/).filter(Boolean).forEach(t => tokens.add(t))
    }
  }
  return tokens
}

function hasClass (node, token) {
  return classes(node).has(token)
}

function find (root, predicate, message) {
  const node = elements(root).find(predicate)
  expect(node, message).toBeTruthy()
  return node
}

function byTestId (root, testid) {
  return find(root, node => attr(node, 'data-testid') === testid, `应保留 testid=${testid}`)
}

function byClass (root, token) {
  return find(root, node => hasClass(node, token), `应存在 .${token}`)
}

function expectTouchTarget (node, label) {
  const accepted = ['min-h-[44px]', 'min-h-[48px]', 'min-h-[52px]', 'h-11', 'h-12']
  expect(
    accepted.some(token => hasClass(node, token)),
    `${label} 应显式提供至少 44px 高的热区`
  ).toBe(true)
}

describe('R183 订货页授信摘要与商品卡', () => {
  it('授信金额在 390px 使用两列，账期整行且长金额可折行', () => {
    const ast = template(FILES.shop)
    const summary = byTestId(ast, 'partner-credit-summary')
    expect(hasClass(summary, 'partner-card')).toBe(true)
    expect(hasClass(summary, 'bg-white')).toBe(true)

    const dl = find(ast, node => node.tag === 'dl', '授信摘要应保留语义化 dl')
    expect(hasClass(dl, 'grid-cols-2')).toBe(true)
    expect(hasClass(dl, 'sm:grid-cols-3')).toBe(true)
    const billingRow = find(ast, node => hasClass(node, 'col-span-2') && hasClass(node, 'sm:col-span-1'), '账期在手机端应独占一行')
    expect(billingRow).toBeTruthy()

    for (const id of ['partner-credit-limit', 'partner-credit-used', 'partner-billing-cycle']) {
      expect(hasClass(byTestId(ast, id), '[overflow-wrap:anywhere]'), `${id} 不应挤压或撑破卡片`).toBe(true)
    }
  })

  it('商品卡统一白卡结构，数量与加入清单均有 44px 热区', () => {
    const ast = template(FILES.shop)
    const card = byClass(ast, 'partner-product-card')
    expect(hasClass(card, 'partner-card')).toBe(true)
    expect(hasClass(card, 'bg-white')).toBe(true)
    const controls = elements(card).filter(node => node.tag === 'input' || node.tag === 'button')
    expect(controls.length).toBeGreaterThanOrEqual(2)
    controls.forEach((node, index) => expectTouchTarget(node, `商品卡控件 ${index + 1}`))
    expect(source(FILES.shop)).toContain('data-testid="partner-out-of-stock"')
  })
})

describe('R184 订货清单侧栏', () => {
  it('sticky 间距、数量/移除、合计与提交层级都有展示护栏', () => {
    const src = source(FILES.shop)
    const ast = template(FILES.shop)
    const sticky = find(ast, node => hasClass(node, 'lg:sticky'), '桌面清单应保持 sticky')
    expect(hasClass(sticky, 'lg:top-24')).toBe(true)

    const cart = byClass(ast, 'partner-cart-panel')
    const quantity = find(cart, node => node.tag === 'input' && attr(node, 'inputmode') === 'numeric', '清单应保留数量输入')
    expectTouchTarget(quantity, '清单数量')
    const remove = find(cart, node => node.tag === 'button' && hasClass(node, 'text-red-600'), '清单应保留移除按钮')
    expectTouchTarget(remove, '移除商品')

    const total = find(cart, node => node.tag === 'strong' && hasClass(node, 'tabular-nums'), '清单应保留合计')
    expect(hasClass(total, '[overflow-wrap:anywhere]')).toBe(true)
    const submit = find(ast, node => node.tag === 'button' && hasClass(node, 'min-h-[48px]') && hasClass(node, 'bg-primary-600'), '提交应使用绿色主操作')
    expectTouchTarget(submit, '提交订单')
    expect(src).toContain('env(safe-area-inset-bottom')
  })
})

describe('R185 订单卡片', () => {
  it('单号/状态/金额/时间/操作分区，展开与加载更多样式统一', () => {
    const src = source(FILES.orders)
    const ast = template(FILES.orders)
    const card = byClass(ast, 'partner-order-card')
    expect(hasClass(card, 'partner-card')).toBe(true)
    find(card, node => node.tag === 'summary', '订单卡应保留原生 details/summary')
    find(card, node => node.tag === 'p' && hasClass(node, 'font-mono'), '订单号应保留等宽字体层级')
    expect(src).toContain('t(\'orders.viewDetails\')')
    expect(src).toContain('t(\'orders.hideDetails\')')

    for (const button of elements(card).filter(node => node.tag === 'button')) {
      expectTouchTarget(button, '订单卡操作')
    }
    const more = byTestId(ast, 'partner-load-more')
    expectTouchTarget(more, '加载更多')
    for (const token of ['rounded-xl', 'border-primary-200', 'bg-white', 'text-primary-700']) {
      expect(hasClass(more, token), `加载更多应与详情次级按钮统一：${token}`).toBe(true)
    }
    expect(byTestId(ast, 'partner-order-sentinel')).toBeTruthy()
  })
})

describe('R186 地址卡片与弹窗', () => {
  it('默认标识、长地址与操作按钮层级明确', () => {
    const ast = template(FILES.addresses)
    const card = byClass(ast, 'partner-address-card')
    expect(hasClass(card, 'partner-card')).toBe(true)
    const longText = elements(card).filter(node => hasClass(node, '[overflow-wrap:anywhere]'))
    expect(longText.length).toBeGreaterThanOrEqual(3)
    for (const button of elements(card).filter(node => node.tag === 'button')) {
      expectTouchTarget(button, '地址卡操作')
    }
  })

  it('编辑弹窗保留局部失败提示、重试热区及删除弹窗 safe-area', () => {
    const src = source(FILES.addresses)
    const ast = template(FILES.addresses)
    byClass(ast, 'partner-addr-sheet')
    byClass(ast, 'partner-addr-del-sheet')
    const error = byTestId(ast, 'partner-region-resolve-error')
    expect(attr(error, 'role')).toBe('alert')
    expectTouchTarget(byTestId(ast, 'partner-region-retry'), '行政区重试')
    expect(src).toContain('env(safe-area-inset-bottom')
    expect(src).toContain('aria-labelledby="addr-edit-title"')
    expect(src).toContain('aria-labelledby="addr-del-title"')
  })
})

describe('R207/R208/R210/R211 新增订货控件', () => {
  it('商品数量组在窄屏可收缩，减/增/Max 均有 44px 热区与键盘焦点', () => {
    const ast = template(FILES.shop)
    const group = byTestId(ast, 'partner-product-quantity-controls')
    for (const token of ['min-w-0', 'max-w-full', 'grid-cols-[44px_minmax(0,1fr)_44px_minmax(44px,auto)]']) {
      expect(hasClass(group, token), `数量组缺少移动端约束 ${token}`).toBe(true)
    }
    expectTouchTarget(byTestId(ast, 'partner-qty-input'), '商品数量输入')
    for (const id of ['partner-qty-decrease', 'partner-qty-increase', 'partner-qty-max']) {
      const button = byTestId(ast, id)
      expectTouchTarget(button, id)
      expect(hasClass(button, 'min-w-0') || hasClass(button, 'shrink-0'), `${id} 不应撑破数量组`).toBe(true)
      expect(hasClass(button, 'focus-visible:outline-primary-500'), `${id} 应保留 focus-visible 样式`).toBe(true)
    }
  })

  it('Orders Reset 与筛选按钮在手机端两列排列，不溢出且有 44px/focus-visible', () => {
    const ast = template(FILES.orders)
    const reset = byTestId(ast, 'partner-orders-reset')
    expectTouchTarget(reset, 'Orders Reset')
    expect(hasClass(reset, 'min-w-0')).toBe(true)
    expect(hasClass(reset, 'focus-visible:outline-primary-500')).toBe(true)
    const actions = find(
      ast,
      node => hasClass(node, 'grid-cols-2') && hasClass(node, 'sm:flex') && hasClass(node, 'col-span-2') && elements(node).includes(reset),
      'Reset 应与筛选按钮处于同一响应式操作组'
    )
    expect(hasClass(actions, 'col-span-2')).toBe(true)
    expect(hasClass(actions, 'min-w-0')).toBe(true)
    expect(hasClass(actions, 'sm:col-span-1')).toBe(true)
  })
})

describe('R187 移动端与共享可访问性收尾', () => {
  it('导航在宽屏才展开，保留 44px 合集按钮及四向 safe-area', () => {
    const src = source(FILES.app)
    const ast = template(FILES.app)
    const nav = find(ast, node => node.tag === 'nav', '应保留主导航')
    expect(hasClass(nav, 'hidden')).toBe(true)
    expect(hasClass(nav, 'lg:flex')).toBe(true)
    expect(hasClass(nav, 'min-w-0')).toBe(true)
    for (const inset of ['top', 'right', 'bottom', 'left']) {
      expect(src).toContain(`env(safe-area-inset-${inset}`)
    }
    expect(byTestId(ast, 'partner-language-select')).toBeTruthy()
    const menu = find(ast, node => node.tag === 'button' && hasClass(node, 'lg:hidden'), '移动端应有导航合集按钮')
    expectTouchTarget(menu, '导航合集')
  })

  it('共享 CSS 提供白卡圆角、键盘焦点及移动端 44px 下限', () => {
    const css = source('src/partner/style.css')
    expect(css).toContain('.partner-card')
    expect(css).toContain('border-radius: 14px')
    expect(css).toContain(':focus-visible')
    expect(css).toContain('@media (max-width: 1023px)')
    expect(css).toContain('min-height: 44px')
  })

  it('Toast 使用安全区、可播报错误及 44px 关闭/操作热区', () => {
    const container = source(FILES.toastContainer)
    const src = source(FILES.toast)
    const ast = template(FILES.toast)
    expect(container).toContain('env(safe-area-inset-top')
    expect(container).toContain('env(safe-area-inset-left')
    expect(src).toContain('aria-atomic="true"')
    for (const button of elements(ast).filter(node => node.tag === 'button')) {
      expectTouchTarget(button, 'Toast 操作')
    }
  })

  it('本轮页面不引入 Element Plus', () => {
    for (const rel of Object.values(FILES)) {
      expect(source(rel), `${rel} 不应引入 Element Plus`).not.toMatch(/element-plus|<el-/)
    }
  })
})
