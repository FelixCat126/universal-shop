/**
 * 门户首页商品卡：**卡片上的按钮不能劫持跳转**（第 74 轮）
 * ==========================================================
 *
 * ## 真实 bug
 *
 * 商品卡是
 *
 * ```html
 * <a href="/portal/products/N" @click.prevent="goToProductDetail">…整张卡…</a>
 * ```
 *
 * 卡内的「加入购物车 / 立即购买」按钮原来只写了 `@click.stop`：
 *
 * - `.stop` 让事件**不再冒泡到 `<a>`** →
 *   `<a>` 上那句 `@click.prevent` **根本没执行** →
 * - 浏览器按 `href` 的**默认行为**整页跳去详情页。
 *
 * 实测现象：点「加入购物车」**没加购**，反而跳到了商品详情页。
 *
 * 修法：按钮 `@click.stop.prevent` —— stop 管"别冒泡"，prevent 管"别默认跳转"。
 *
 * ## 用例
 *
 *   CA-1 首页点「加入购物车」→ **URL 不变**（不跳详情页）+ 购物车数 +1
 *   CA-2 首页点「立即购买」→ 进**结算页**（不是详情页）
 *   CA-3 点卡片其它区域 → 正常进详情页（卡片的点击语义没被修坏）
 */
import { test, expect } from '@playwright/test'

test.describe('门户首页卡片按钮', () => {
  test('CA-1 点「加入购物车」不跳页、购物车 +1', async ({ page }) => {
    await page.goto('/portal/')
    await page.waitForLoadState('domcontentloaded')
    const urlBefore = page.url()

    // 等第一张商品卡出现
    const card = page.locator('a[href*="/portal/products/"]').first()
    await expect(card).toBeVisible({ timeout: 20_000 })

    // 卡内第一个按钮是「加入购物车」（第二个是「立即购买」）
    const addBtn = card.getByRole('button', { name: /加入购物车|Add to Cart|เพิ่ม/i }).first()
    await expect(addBtn).toBeEnabled({ timeout: 10_000 })

    await addBtn.click()

    // 关键断言：**没有发生导航**
    await page.waitForTimeout(1500)
    expect(page.url(), '点「加入购物车」不该跳到详情页').toBe(urlBefore)

    // 而且确实加购了：首页的**内联提示条**（不是全局 Toast 组件）
    await expect(
      page.locator('div.fixed.top-20'),
      '加购后应有「已加入购物车」提示'
    ).toBeVisible({ timeout: 10_000 })
  })

  test('CA-2 点「立即购买」→ 进结算页（不是详情页）', async ({ page }) => {
    await page.goto('/portal/')
    await page.waitForLoadState('domcontentloaded')

    const card = page.locator('a[href*="/portal/products/"]').first()
    await expect(card).toBeVisible({ timeout: 20_000 })
    const buyBtn = card.getByRole('button', { name: /立即购买|Buy Now|ซื้อ/i }).first()
    await expect(buyBtn).toBeEnabled({ timeout: 10_000 })

    await buyBtn.click()
    await page.waitForTimeout(1500)
    expect(page.url(), '点「立即购买」应进结算页，不是详情页').toMatch(/\/checkout/)
    expect(page.url(), '不该停在详情页').not.toMatch(/\/products\/\d+/)
  })

  test('CA-3 点卡片其它区域 → 正常进详情页', async ({ page }) => {
    await page.goto('/portal/')
    await page.waitForLoadState('domcontentloaded')

    const card = page.locator('a[href*="/portal/products/"]').first()
    await expect(card).toBeVisible({ timeout: 20_000 })

    // 点卡片标题（非按钮区域）
    await card.locator('h3, .line-clamp-2, span').filter({ hasNot: page.locator('button') }).first().click()
    await page.waitForTimeout(1500)
    expect(page.url(), '点卡片应进详情页').toMatch(/\/products\/\d+/)
  })
})
