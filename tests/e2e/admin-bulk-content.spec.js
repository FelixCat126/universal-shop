/**
 * 管理端批量补内容（第 69 轮做泰文名；第 83 轮扩到四个字段）
 * ============================================================
 *
 * 运营的真实活：把缺内容的商品补齐 —— 之前是一单单开弹窗填。
 *
 * 第 83 轮之前这个弹窗**只填泰文名**，接口却早就支持四个字段
 * （name_th / description / description_th / description_en）
 * → 补描述只能走 CSV 往返。现在四个字段都在弹窗里。
 *
 * 用例：
 *   BF-1 选中多个商品 → 打开对话框 → 逐行填 → 保存 → 列表里出现泰文名
 *   BF-2 留空的行**不覆盖**原有泰文名（对话框里预填原值）
 *   BF-3 三个描述（中文 / 泰文 / 英文）也能在弹窗里补，一次提交全部生效
 */
import { test, expect } from '@playwright/test'
import { createProductFixture, cleanupProductFixtures } from './helpers/product-fixture.js'

const ADMIN_USER = { username: 'e2e_admin', password: 'E2eAdmin#2026' }

/** 三个语言下的按钮 / 弹窗 / 保存文案（第 83 轮起是"批量补内容"） */
const OPEN_BTN = /批量补内容|Fill content in bulk|กรอกเนื้อหาเป็นชุด/i
const SAVE_BTN = /保存内容|Save content|บันทึกเนื้อหา/i

/**
 * 夹具商品一律建成**下架**（inactive），而且**用完必须删**。
 *
 * 为什么：首页只展示**在售**商品（公开接口按 status='active' 过滤），每页 8 条。
 * 夹具要是"在售"，就会把基线商品挤出首页第一屏 →
 * guest-order / storefrontFirstPaint 那些"在首页找基线商品"的用例会随机飘红。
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

/** 造一个缺内容的商品（下架 + 记进待清理列表） */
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

/** 按商品 id 定位弹窗里的那一行（data-testid 沿用第 69 轮的旧名） */
const rowLocator = (dialog, id) =>
  dialog.locator('[data-testid="bulk-name-th-row"][data-id="' + id + '"]')

test.describe('管理端批量补内容', () => {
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

      // 打开批量补内容
      await page.getByRole('button', { name: OPEN_BTN }).click()
      const dialog = page.locator('.el-dialog').filter({ hasText: OPEN_BTN })
      await expect(dialog).toBeVisible({ timeout: 10_000 })

      // 逐行填 —— **按行定位**（不按下标）：
      // 对话框里的行序跟随表格（最新的在前），按下标填会把名字填到**别的商品**上。
      await expect(dialog.locator('[data-testid="bulk-name-th-row"]')).toHaveCount(2, { timeout: 5_000 })
      // 泰文名是 <input>；三个描述是 <textarea>（el-input type=textarea）
      await rowLocator(dialog, p1.id).locator('input').fill('ชื่อ ไทย ก')
      await rowLocator(dialog, p2.id).locator('input').fill('ชื่อ ไทย ข')

      await dialog.getByRole('button', { name: SAVE_BTN }).click()

      // 提示
      await expect(page.locator('.el-message--success').or(page.locator('.el-message--warning')).first())
        .toBeVisible({ timeout: 15_000 })

      // 列表里应能看到泰文名
      await page.reload()
      await expect(page.getByText('ชื่อ ไทย ก').first(), '列表应显示刚补的泰文名').toBeVisible({ timeout: 20_000 })

      // 接口层面也确认一下
      const one = await request.get('/api/products/' + p1.id, { headers: { Authorization: 'Bearer ' + token } })
      expect((await one.json()).data.name_th).toBe('ชื่อ ไทย ก')
      const two = await request.get('/api/products/' + p2.id, { headers: { Authorization: 'Bearer ' + token } })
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

      await page.getByRole('button', { name: OPEN_BTN }).click()
      const dialog = page.locator('.el-dialog').filter({ hasText: OPEN_BTN })
      await expect(dialog).toBeVisible({ timeout: 10_000 })
      await expect(dialog.locator('input').first(), '原有泰文名应预填').toHaveValue('เดิมเดิม')
    } finally {
      await cleanupProductFixtures(request, token, createdIds)
    }
  })

  test('BF-3 三个描述也能在弹窗里补，一次提交全部生效', async ({ page, request }) => {
    const token = await loginAdmin(page)
    const createdIds = []
    try {
      const p = await createProduct(request, token, 'BF-3 补描述', createdIds)

      await page.goto('/admin/products')
      const row = page.locator('.el-table__row').filter({ hasText: 'BF-3 补描述' }).first()
      await expect(row).toBeVisible({ timeout: 20_000 })
      await row.locator('.el-checkbox').first().click()

      await page.getByRole('button', { name: OPEN_BTN }).click()
      const dialog = page.locator('.el-dialog').filter({ hasText: OPEN_BTN })
      await expect(dialog).toBeVisible({ timeout: 10_000 })

      const areas = rowLocator(dialog, p.id).locator('textarea')
      await expect(areas, '每行应有三个描述框（中文 / 泰文 / 英文）').toHaveCount(3)
      await areas.nth(0).fill('中文描述')
      await areas.nth(1).fill('คำอธิบายไทย')
      await areas.nth(2).fill('English description')

      await dialog.getByRole('button', { name: SAVE_BTN }).click()
      await expect(page.locator('.el-message--success').or(page.locator('.el-message--warning')).first())
        .toBeVisible({ timeout: 15_000 })

      const one = await request.get('/api/products/' + p.id, { headers: { Authorization: 'Bearer ' + token } })
      const data = (await one.json()).data
      expect(data.description, '中文描述应写入').toBe('中文描述')
      expect(data.description_th, '泰文描述应写入').toBe('คำอธิบายไทย')
      expect(data.description_en, '英文描述应写入').toBe('English description')
    } finally {
      await cleanupProductFixtures(request, token, createdIds)
    }
  })
})
