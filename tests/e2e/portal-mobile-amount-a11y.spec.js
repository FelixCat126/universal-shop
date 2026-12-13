/**
 * 移动端金额与键盘可达性（R191）
 *
 *   MA-1 大金额总计在 320px 不被裁切/溢出
 *   MA-2 地址 radio group 支持方向键与 roving tabindex
 *   MA-3 合作方订单卡焦点轮廓在 overflow-hidden 内仍可见
 */
import { test, expect } from '@playwright/test'
import { adminToken, uniqueName } from './helpers/partner-fixture.js'
import { createProductFixture, cleanupProductFixtures } from './helpers/product-fixture.js'

const USER_PHONE = '812345678'
const USER_PASS = 'Portal#2026'
const PARTNER_LOGIN = 'e2e_partner'
const PARTNER_PASS = 'E2ePartner#2026'

async function loginPortal (page) {
  await page.goto('/portal/login')
  await page.getByPlaceholder(/手机号/).fill(USER_PHONE)
  await page.getByPlaceholder(/密码/).fill(USER_PASS)
  await page.getByRole('button', { name: '登录' }).click()
  await page.waitForURL(/\/portal\/?(\?.*)?$/, { timeout: 30_000 })
}

async function loginPartner (page) {
  await page.goto('/partner/login')
  await page.getByPlaceholder('请输入登录名').fill(PARTNER_LOGIN)
  await page.getByPlaceholder('请输入密码').fill(PARTNER_PASS)
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await page.waitForURL(/\/shop/, { timeout: 30_000 })
}

async function expectInsideViewport (page, locator, width, label) {
  const rect = await locator.boundingBox()
  expect(rect.x, `${label} 左边界越界`).toBeGreaterThanOrEqual(0)
  expect(rect.x + rect.width, `${label} 右边界越界`).toBeLessThanOrEqual(width + 1)
}

test.describe('移动端金额与键盘可达性', () => {
  test('MA-1 大金额在 320px 购物车与结算页完整且不溢出', async ({ page, request }) => {
    await page.setViewportSize({ width: 320, height: 780 })
    const token = await adminToken(request)
    const categories = await request.get('/api/product-categories')
    const category = (await categories.json()).data[0]
    const name = uniqueName('MA-1 大金额商品')
    let fixtureId = null
    try {
      const product = await createProductFixture(request, token, {
        name,
        category_id: category.id,
        price: 99999999,
        stock: 100,
        description: '窄屏大金额布局夹具'
      }, { status: 'active' })
      fixtureId = product.id

      await page.goto(`/portal/products/${fixtureId}`)
      await page.getByTestId('product-add-to-cart').filter({ visible: true }).click()
      await page.goto('/portal/cart')
      const cartTotal = page.locator('.cart-summary-card dd').last()
      await expect(cartTotal).toContainText('99999999')
      await expectInsideViewport(page, cartTotal, 320, '购物车大金额')

      await page.getByRole('button', { name: '去结算', exact: true }).click()
      const checkoutTotal = page.locator('.checkout-total span').last()
      await expect(checkoutTotal).toContainText('99999999')
      await expectInsideViewport(page, checkoutTotal, 320, '结算大金额')
      const overflow = await checkoutTotal.evaluate(el => el.scrollWidth - el.clientWidth)
      expect(overflow, '金额被自身容器裁切').toBeLessThanOrEqual(1)
    } finally {
      await cleanupProductFixtures(request, token, [fixtureId])
    }
  }, 120_000)

  test('MA-2 地址 radio group 方向键改变选中与焦点', async ({ page, request }) => {
    await loginPortal(page)
    const token = await page.evaluate(() => localStorage.getItem('token'))
    const address = await page.request.post('/api/addresses', {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        contact_name: 'MA-2 第二地址',
        contact_country_code: '+66',
        contact_phone: '812345678',
        province: 'Bangkok',
        city: 'Bangkok',
        district: 'Pathum Wan',
        detail_address: 'MA-2 Road 2',
        postal_code: '10400'
      }
    })
    expect(address.status()).toBe(201)
    const addressId = (await address.json()).data.id
    try {
      const seeded = await request.get('/api/products?name=E2E%20测试商品&pageSize=100')
      const seededId = (await seeded.json()).data.products[0].id
      await page.goto(`/portal/products/${seededId}`)
      await page.getByTestId('product-detail-content').getByTestId('product-buy-now').click()
      const first = page.locator('[role="radio"]').filter({ hasText: 'E2E 登录用户' })
      const second = page.locator('[role="radio"]').filter({ hasText: 'MA-2 第二地址' })
      await expect(first).toHaveAttribute('tabindex', '0')
      await expect(second).toHaveAttribute('tabindex', '-1')

      await first.focus()
      await page.keyboard.press('ArrowDown')
      await expect(second).toHaveAttribute('aria-checked', 'true')
      expect(await second.evaluate(el => document.activeElement === el)).toBe(true)
      await expect(first).toHaveAttribute('tabindex', '-1')
      await expect(second).toHaveAttribute('tabindex', '0')

      await page.keyboard.press('ArrowUp')
      await expect(first).toHaveAttribute('aria-checked', 'true')
      expect(await first.evaluate(el => document.activeElement === el)).toBe(true)
      await page.keyboard.press('End')
      await expect(second).toHaveAttribute('aria-checked', 'true')
      await page.keyboard.press('Home')
      await expect(first).toHaveAttribute('aria-checked', 'true')
    } finally {
      await page.request.delete(`/api/addresses/${addressId}`, {
        headers: { Authorization: `Bearer ${token}` }
      })
    }
  }, 120_000)

  test('MA-3 合作方订单卡焦点轮廓内嵌可见', async ({ page, request }) => {
    await loginPartner(page)
    const token = await page.evaluate(() => localStorage.getItem('partner_token'))
    const addrRes = await request.get('/api/partner/addresses', { headers: { Authorization: `Bearer ${token}` } })
    const addressId = (await addrRes.json()).data[0].id
    const prodRes = await request.get('/api/partner/products?pageSize=100', { headers: { Authorization: `Bearer ${token}` } })
    const product = (await prodRes.json()).data.products.find(row => row.name === 'E2E 测试商品')
    const created = await request.post('/api/partner/orders', {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        partner_address_id: addressId,
        items: [{ product_id: product.id, quantity: 50 }],
        client_order_key: `MA-3-${Date.now()}`
      }
    })
    expect(created.status()).toBe(201)

    await page.goto('/partner/orders')
    const summary = page.locator('summary').first()
    await summary.focus()
    const style = await summary.evaluate(el => {
      const s = getComputedStyle(el)
      return { style: s.outlineStyle, width: s.outlineWidth, offset: s.outlineOffset }
    })
    expect(style.style).not.toBe('none')
    expect(style.width).toBe('3px')
    expect(style.offset, '焦点环必须内嵌，不能被 overflow-hidden 裁掉').toBe('-3px')
  }, 120_000)
})
