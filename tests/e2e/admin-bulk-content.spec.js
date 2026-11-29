/**
 * 管理端批量补泰文名（第 69 轮）
 * =================================
 *
 * 运营的真实活：把缺泰文名的商品补齐 —— 之前是一单单开弹窗填。
 *
 * 用例：
 *   BF-1 选中多个商品 → 打开对话框 → 逐行填 → 保存 → 列表里出现泰文名
 *   BF-2 留空的行**不覆盖**原有泰文名（对话框里预填原值）
 */
import { test, expect } from '@playwright/test'
import { createProductFixture, cleanupProductFixtures } from './helpers/product-fixture.js'

const ADMIN_USER = { username: 'e2e_admin', password: 'E2eAdmin#2026' }

/**
 * 夹具商品一律建成**下架**（inactive），而且**用完必须删**。
 *
 * 为什么：首页只展示**在售**商品（公开接口按 status='active' 过滤），每页 8 条。
 * 夹具要是"在售"，就会把基线商品挤出首页第一屏 →
 * `guest-order` / `storefrontFirstPaint` 那些"在首页找基线商品"的用例会随机飘红。
 *
 * 不删的话，管理端列表和内容汇总的数字也会飘 → 别的用例的统计断言跟着飘。
 */
async function loginAdmin (page) {
  const res = await page.request.post('/api/admin/login', { data: ADMIN_USER })
  expect(res.status(), '管理员登录失败').toBe(200)
  const token = (await res.json()).data.token
  await page.addInitScript((t) => {
    localStorage.setItem('admin_token', t)
    localStorage.setItem('admin_info', JSON.stringify({ id: 1, username: 'admin', role: 'super_admin' }))
  }, token)
  return token
}

/** 造一个缺泰文名的商品（下架 + 记进待清理列表） */
async function createProduct (request, token, name, ids) {
  const cats = await request.get('/api/product-categories')
  const cat = ((await cats.json())?.data || [])[0]
  const product = await createProductFixture(request, token, {
    name,
    category_id: cat.id,
    price: 66,
    stock: 3
  })
  ids.push(product.id)
  return product
}

test.describe('管理端批量补泰文名', () => {
  test('BF-1 选中多个 → 对话框逐行填 → 一次保存生效', async ({ page, request }) => {
    const token = await loginAdmin(page)
    const createdIds = []
    try {
      const p1 = await createProduct(request, token, 'BF-1 甲商品', createdIds)
      const p2 = await createProduct(request, token, 'BF-1 乙商品', createdIds)

      await page.goto('/admin/products')
      await expect(page.getByText('BF-1 甲商品').first()).toBeVisible({ timeout: 20_000 })

      // 勾选这两行
      const row1 = page.locator('.el-table__row').filter({ hasText: 'BF-1 甲商品' }).first()
      const row2 = page.locator('.el-table__row').filter({ hasText: 'BF-1 乙商品' }).first()
      await row1.locator('.el-checkbox').first().click()
      await row2.locator('.el-checkbox').first().click()

      // 打开批量补泰文名
      await page.getByRole('button', { name: /批量补泰文名|Fill Thai names|กรอกชื่อภาษาไทย/i }).click()
      const dialog = page.locator('.el-dialog').filter({ hasText: /泰文名|Thai name|ชื่อภาษาไทย/i })
      await expect(dialog).toBeVisible({ timeout: 10_000 })

      // 逐行填 —— **按行定位**（不按下标）：
      // 对话框里的行序跟随表格（最新的在前），按下标填会把名字填到**别的商品**上。
      const rowOf = (id) => dialog.locator(`[data-testid="bulk-name-th-row"][data-id="${id}"]`)
      await expect(dialog.locator('[data-testid="bulk-name-th-row"]')).toHaveCount(2, { timeout: 5_000 })
      await rowOf(p1.id).locator('input').fill('ชื่อ ไทย ก')
      await rowOf(p2.id).locator('input').fill('ชื่อ ไทย ข')

      await dialog.getByRole('button', { name: /保存泰文名|Save Thai names|บันทึกชื่อภาษาไทย/i }).click()

      // 提示
      await expect(page.locator('.el-message--success').or(page.locator('.el-message--warning')).first())
        .toBeVisible({ timeout: 15_000 })

      // 列表里应能看到泰文名
      await page.reload()
      await expect(page.getByText('ชื่อ ไทย ก').first(), '列表应显示刚补的泰文名').toBeVisible({ timeout: 20_000 })

      // 接口层面也确认一下
      const one = await request.get(`/api/products/${p1.id}`, { headers: { Authorization: `Bearer ${token}` } })
      expect((await one.json()).data.name_th).toBe('ชื่อ ไทย ก')
      const two = await request.get(`/api/products/${p2.id}`, { headers: { Authorization: `Bearer ${token}` } })
      expect((await two.json()).data.name_th).toBe('ชื่อ ไทย ข')
    } finally {
      await cleanupProductFixtures(request, token, createdIds)
    }
  })

  test('BF-2 对话框里预填原有泰文名（留空不覆盖）', async ({ page, request }) => {
    const token = await loginAdmin(page)
    const createdIds = []
    try {
      // 造一个**已经有**泰文名的商品
      const cats = await request.get('/api/product-categories')
      const cat = ((await cats.json())?.data || [])[0]
      const created = await createProductFixture(request, token, {
        name: 'BF-2 已有泰文名',
        name_th: 'เดิมเดิม',
        category_id: cat.id,
        price: 55,
        stock: 2
      })
      createdIds.push(created.id)

      await page.goto('/admin/products')
      const row = page.locator('.el-table__row').filter({ hasText: 'BF-2 已有泰文名' }).first()
      await expect(row).toBeVisible({ timeout: 20_000 })
      await row.locator('.el-checkbox').first().click()

      await page.getByRole('button', { name: /批量补泰文名|Fill Thai names|กรอกชื่อภาษาไทย/i }).click()
      const dialog = page.locator('.el-dialog').filter({ hasText: /泰文名|Thai name|ชื่อภาษาไทย/i })
      await expect(dialog).toBeVisible({ timeout: 10_000 })
      await expect(dialog.locator('input').first(), '原有泰文名应预填').toHaveValue('เดิมเดิม')
    } finally {
      await cleanupProductFixtures(request, token, createdIds)
    }
  })
})
