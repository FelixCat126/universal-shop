/**
 * 门户不再有「死路」（第 99 轮）
 * ==============================
 *
 * ## 为什么需要
 *
 * 生产实测（2026-12-10）：首页 5 个分类 tab 里有 **3 个是空的**
 * （运营为将来上新品预留的分类）。点进去只有一个购物袋图标和一句
 * 「ไม่มีสินค้า」，**没有任何出口** —— 顾客只能自己猜要去点别的 tab。
 *
 * 另外登录页在短信通道未配置时把「忘记密码」整个藏掉，
 * 顾客盯着登录框、不知道还有没有救（而找回密码页其实会告诉他联系客服）。
 *
 * ## 用例
 *
 *   NE-1 空分类**不出现在**首页 tab 上
 *   NE-2 用 URL 直接打开空分类 → 回落到「全部」，不卡在空页
 *   NE-3 tab 是旧的、分类里的货被删光了 → 空状态**必须给出口**，点了能回到全部
 *   NE-4 登录页始终有「忘记密码」入口（短信未配时也在）
 *
 * ## 夹具卫生
 *
 *   · 商品必须是 **active**（门户只列在售）→ 所以**用完立刻删**，
 *     不留给后面跑的用例（它们有的要数首页商品/找基线商品）
 *   · 名字带时间戳（两个 project 共用一个库）
 *   · 分类也用完即删
 */
import { test, expect } from '@playwright/test'
import { adminToken } from './helpers/partner-fixture.js'

const stamp = () => String(Date.now()).slice(-6)

/** 造一个分类（用完即删） */
async function createCategory (request, token, name) {
  const res = await request.post('/api/admin/product-categories', {
    headers: { Authorization: `Bearer ${token}` },
    data: { name, sort_order: 90 }
  })
  expect(res.status(), `造分类失败：${res.status()} ${await res.text()}`).toBe(201)
  return (await res.json()).data
}

async function deleteCategory (request, token, id) {
  await request.delete(`/api/admin/product-categories/${id}`, {
    headers: { Authorization: `Bearer ${token}` }
  }).catch(() => {})
}

async function createActiveProduct (request, token, { name, categoryId }) {
  const res = await request.post('/api/products', {
    headers: { Authorization: `Bearer ${token}` },
    data: { name, category_id: categoryId, price: 99, stock: 500, status: 'active' }
  })
  expect(res.status(), `造商品失败：${res.status()} ${await res.text()}`).toBe(201)
  return (await res.json()).data
}

async function deleteProduct (request, token, id) {
  await request.delete(`/api/products/${id}`, {
    headers: { Authorization: `Bearer ${token}` }
  }).catch(() => {})
}

test.describe('门户不再有死路', () => {
  test.setTimeout(120_000)

  test('NE-1/NE-2 空分类不出现在 tab 上；用 URL 打开也回落到全部', async ({ page, request }) => {
    const token = await adminToken(request)
    const sfx = stamp()
    const fullCat = await createCategory(request, token, `NE 有货分类 ${sfx}`)
    const emptyCat = await createCategory(request, token, `NE 空分类 ${sfx}`)
    const product = await createActiveProduct(request, token, {
      name: `NE 有货商品 ${sfx}`, categoryId: fullCat.id
    })

    try {
      await page.goto('/portal/')
      await page.waitForLoadState('domcontentloaded')
      await page.waitForTimeout(1500)

      // NE-1：有货分类在、空分类不在
      await expect(page.getByRole('button', { name: `NE 有货分类 ${sfx}`, exact: true }))
        .toBeVisible({ timeout: 20_000 })
      await expect(page.getByRole('button', { name: `NE 空分类 ${sfx}`, exact: true }))
        .toHaveCount(0)

      // NE-2：用 URL 直接打开空分类 → 回落到「全部」且有商品（不卡在空页）
      await page.goto(`/portal/?category=${emptyCat.id}`)
      await page.waitForLoadState('domcontentloaded')
      await page.waitForTimeout(2000)
      await expect(page.getByText(`NE 有货商品 ${sfx}`).first()).toBeVisible({ timeout: 20_000 })
    } finally {
      await deleteProduct(request, token, product.id)
      await deleteCategory(request, token, fullCat.id)
      await deleteCategory(request, token, emptyCat.id)
    }
  })

  test('NE-3 分类里的货被删光 → 空状态必须给出口，点了回到全部', async ({ page, request }) => {
    const token = await adminToken(request)
    const sfx = stamp()
    const cat = await createCategory(request, token, `NE 会变空 ${sfx}`)
    const product = await createActiveProduct(request, token, {
      name: `NE 临时商品 ${sfx}`, categoryId: cat.id
    })

    try {
      await page.goto('/portal/')
      await page.waitForLoadState('domcontentloaded')
      await page.waitForTimeout(1500)

      const tab = page.getByRole('button', { name: `NE 会变空 ${sfx}`, exact: true })
      await expect(tab).toBeVisible({ timeout: 20_000 })
      await tab.click()
      await page.waitForTimeout(800)
      await expect(page.getByText(`NE 临时商品 ${sfx}`).first()).toBeVisible({ timeout: 15_000 })

      // 把这个分类的货删光（模拟"运营把货下架/删了，顾客页面还开着"）
      await deleteProduct(request, token, product.id)

      // 页面上的 tab 是**旧的**（分类列表不会自动刷新），切回「全部」再点它
      await page.getByRole('button', { name: /ทั้งหมด|全部|All/i }).first().click()
      await page.waitForTimeout(600)
      await tab.click()
      await page.waitForTimeout(1000)

      // 空状态 + 出口按钮
      const exit = page.getByTestId('empty-show-all')
      await expect(exit, '空状态必须给出口（否则顾客被困住）').toBeVisible({ timeout: 15_000 })
      await exit.click()
      await page.waitForTimeout(1000)

      // 点了之后回到「全部」：空状态消失
      await expect(exit).toHaveCount(0)
    } finally {
      await deleteProduct(request, token, product.id)
      await deleteCategory(request, token, cat.id)
    }
  })

  test('NE-4 登录页始终有「忘记密码」入口', async ({ page }) => {
    await page.goto('/portal/login')
    await page.waitForLoadState('domcontentloaded')
    await page.waitForTimeout(1200)
    // 短信通道在测试环境没配 → 入口以前会被藏掉，现在必须常显
    await expect(page.getByTestId('forgot-password-link')).toBeVisible({ timeout: 15_000 })
  })
})
