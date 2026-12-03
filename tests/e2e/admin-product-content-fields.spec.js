/**
 * 管理端：商品的多语言描述字段（第 79 轮）
 * =============================================
 *
 * ## 为什么要有
 *
 * 门户早就按语言取描述了（`description_th` / `description_en`），
 * 可这两列是这轮才建的 —— 后台也**得有个地方能填**，
 * 否则运营只能去改库。
 *
 * ## 用例
 *
 *   AF-1 编辑弹窗里有「泰文描述」「英文描述」两个输入框，且**预填**已有内容
 *   AF-2 填进去保存 → 再打开，值还在（真的存进库了，不是只画在界面上）
 *
 * ## 夹具卫生
 *
 *   · 名字带时间戳（两个 project 共用一个库，同名会互相查到）
 *   · id 在断言之前就登记，失败也能删（否则会泄漏一个商品）
 *   · 建成 **inactive** —— 不进首页列表，不会挤掉别人的基线商品
 */
import { test, expect } from '@playwright/test'
import { cleanupProductFixtures } from './helpers/product-fixture.js'

const ADMIN_USER = { username: 'e2e_admin', password: 'E2eAdmin#2026' }
const stamp = () => String(Date.now()).slice(-6)

const LABEL_TH = /泰文描述|Thai description|คำอธิบายภาษาไทย/
const LABEL_EN = /英文描述|English description|คำอธิบายภาษาอังกฤษ/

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

test.describe('管理端商品多语言描述字段', () => {
  test.setTimeout(120_000)

  test('AF-1/AF-2 编辑弹窗能填泰文/英文描述并存进库', async ({ page, request }) => {
    const token = await loginAdmin(page)
    const name = `AF 多语言描述 ${stamp()}`
    const createdIds = []
    const TH = 'คำอธิบายภาษาไทยของสินค้า'
    const EN = 'English description of the product'

    try {
      const cats = await request.get('/api/product-categories')
      const cat = ((await cats.json())?.data || [])[0]
      const created = await request.post('/api/products', {
        headers: { Authorization: `Bearer ${token}` },
        data: {
          name,
          category_id: cat.id,
          price: 88,
          stock: 500,
          status: 'inactive',
          description: '中文基础描述',
          description_th: TH,
          description_en: EN
        }
      })
      expect(created.status()).toBe(201)
      const id = (await created.json()).data.id
      createdIds.push(id)

      await page.goto('/admin/products')
      await page.getByPlaceholder(/搜索产品名称|搜索商品|Search/i).first().fill(name)
      await page.keyboard.press('Enter')
      await page.waitForTimeout(1500)

      const row = page.locator('.el-table__row:visible').filter({ hasText: name }).first()
      await expect(row).toBeVisible({ timeout: 20_000 })
      await row.getByRole('button', { name: /^操作$|^Actions$/ }).first().click()
      const editItem = page.locator('.el-dropdown-menu:visible .el-dropdown-menu__item')
        .filter({ hasText: /编辑|Edit/i }).first()
      await editItem.waitFor({ state: 'visible', timeout: 15_000 })
      await editItem.click()

      const dialog = page.locator('[role="dialog"]:visible').last()
      await dialog.waitFor({ state: 'visible', timeout: 15_000 })

      // AF-1：两个输入框都在，且**预填**已有内容
      const thBox = dialog.getByLabel(LABEL_TH)
      const enBox = dialog.getByLabel(LABEL_EN)
      await expect(thBox, '编辑弹窗应有「泰文描述」输入框').toHaveCount(1, { timeout: 10_000 })
      await expect(enBox, '编辑弹窗应有「英文描述」输入框').toHaveCount(1, { timeout: 10_000 })
      await expect(thBox, '泰文描述应预填已有内容').toHaveValue(TH)
      await expect(enBox, '英文描述应预填已有内容').toHaveValue(EN)

      // AF-2：改一下 → 保存 → 真的存进库了
      const NEW_TH = 'คำอธิบายภาษาไทยฉบับแก้ไข'
      await thBox.fill(NEW_TH)
      // 弹窗底部：取消 + 「更新产品」（不是「保存」）
      await dialog.locator('.dialog-footer .el-button--primary').first().click()

      // 保存前有二次确认框（ElMessageBox）—— 必须点「确定」才会真的发请求
      const confirmBox = page.locator('.el-message-box')
      await confirmBox.waitFor({ state: 'visible', timeout: 15_000 })
      await confirmBox.getByRole('button', { name: /确定|确认|Confirm|OK/i }).first().click()
      await page.waitForTimeout(2000)

      const after = await request.get(`/api/products/${id}`, {
        headers: { Authorization: `Bearer ${token}` }
      })
      const body = await after.json()
      expect(body?.data?.description_th, '新值应已存进库').toBe(NEW_TH)
      expect(body?.data?.description_en, '英文描述不应被动').toBe(EN)
    } finally {
      await cleanupProductFixtures(request, token, createdIds)
    }
  })
})
