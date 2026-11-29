/**
 * 合作方端：**订不了的货要明说**（第 71 轮）
 * ==============================================
 *
 * ## 之前的问题
 *
 * 库存 5 件、起订量 50 件时，合作方端是：
 *
 * - 数量框 `min=50 / max=5` → **非法区间**（浏览器自己改值）
 * - 「加入清单」按钮**不禁用** → 点了才被后端拒「商品库存不足」
 *
 * 一件永远订不了的货，却摆在那里让人点一下再吃闭门羹。
 *
 * ## 现在
 *
 * 后端给 `purchasable`（能不能订）→ 界面如实说：
 * 「库存不足（最少 50 件起订，当前无货）」+ 按钮禁用 + 数量框禁用。
 *
 * ## 用例
 *
 *   PS-1 库存不足的商品 → 显示「库存不足」、按钮禁用、数量框禁用
 *   PS-2 库存足够的商品 → 正常显示「加入清单」且可点
 */
import { test, expect } from '@playwright/test'
import {
  adminToken,
  uniqueName,
  createPartnerFixtureProduct,
  cleanupPartnerFixtureProduct
} from './helpers/partner-fixture.js'

const PARTNER_LOGIN = 'e2e_partner'
const PARTNER_PASS = 'E2ePartner#2026'

async function loginPartner (page) {
  await page.goto('/partner/login')
  await page.getByPlaceholder('请输入登录名').fill(PARTNER_LOGIN)
  await page.getByPlaceholder('请输入密码').fill(PARTNER_PASS)
  await page.getByRole('button', { name: /登录/ }).click()
  await page.waitForURL(/\/shop/, { timeout: 30_000 })
}

test.describe('合作方端：订不了的货', () => {
  test('PS-1 库存不足 → 显示「库存不足」且不能加购', async ({ page, request }) => {
    const token = await adminToken(request)
    const name = uniqueName('PS-1 库存不足商品')
    let fixtureId = null
    try {
      // 库存 5 < 起订量 50 → 订不了
      const created = await request.post('/api/products', {
        headers: { Authorization: `Bearer ${token}` },
        data: {
          name,
          category_id: ((await (await request.get('/api/product-categories')).json()).data || [])[0].id,
          price: 66,
          stock: 5,
          status: 'active'
        }
      })
      expect(created.status()).toBe(201)
      fixtureId = (await created.json()).data.id

      await loginPartner(page)
      await page.goto('/partner/shop')
      await page.getByPlaceholder(/搜索商品名称|搜索商品|Search/i).first().fill(name)
      await page.waitForTimeout(1200)

      const card = page.locator('li').filter({ hasText: name }).first()
      await expect(card, '清单里应能看到这件商品').toBeVisible({ timeout: 20_000 })

      // 明说订不了（**按 data-testid 定位**：
      // 按钮文案里也有「库存不足」，用 getByText 会同时命中按钮 → 断言失真）
      await expect(
        card.locator('[data-testid="partner-out-of-stock"]'),
        '库存不足的商品应显示「库存不足」说明'
      ).toBeVisible({ timeout: 10_000 })

      // 按钮禁用 + 数量框禁用
      const addBtn = card.getByRole('button', { name: /库存不足|Out of stock|สินค้าไม่พอ/i }).first()
      await expect(addBtn, '加购按钮应禁用').toBeDisabled()
      const qty = card.locator('input[type="number"]').first()
      await expect(qty, '数量框应禁用').toBeDisabled()
    } finally {
      await cleanupPartnerFixtureProduct(request, token, fixtureId)
    }
  })

  test('PS-2 库存足够 → 正常可加购', async ({ page, request }) => {
    const token = await adminToken(request)
    const name = uniqueName('PS-2 正常商品')
    let fixtureId = null
    try {
      const created = await createPartnerFixtureProduct(request, token, name)
      fixtureId = created.id

      await loginPartner(page)
      await page.goto('/partner/shop')
      await page.getByPlaceholder(/搜索商品名称|搜索商品|Search/i).first().fill(name)
      await page.waitForTimeout(1200)

      const card = page.locator('li').filter({ hasText: name }).first()
      await expect(card).toBeVisible({ timeout: 20_000 })
      const addBtn = card.getByRole('button', { name: /加入清单|Add to list/i }).first()
      await expect(addBtn, '正常商品应有可点的「加入清单」').toBeEnabled()
      await expect(
        card.locator('[data-testid="partner-out-of-stock"]'),
        '正常商品不该显示「库存不足」'
      ).toHaveCount(0)
    } finally {
      await cleanupPartnerFixtureProduct(request, token, fixtureId)
    }
  })
})
