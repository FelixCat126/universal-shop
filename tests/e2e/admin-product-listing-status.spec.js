/**
 * 管理端建商品时的「上架状态」（第 70 轮）
 * =============================================
 *
 * ## 为什么加这个功能
 *
 * 运营录一个新商品时，资料（描述、泰文名、图片）经常还没齐，
 * 但商品**已经出现在商城首页了** —— 顾客点进去看到半成品。
 *
 * 之前的接口也**不支持**：传 `status: 'inactive'` 会被**静默丢弃**
 * （OpenAPI 契约声明了这个字段，实现却没往下传）→ 建出来一定是在售。
 *
 * 现在：建商品时就能选「暂不上架（草稿）」，列表里显示「停售」，
 * 门户首页也看不到它 —— 直到运营把资料补齐、切成在售。
 *
 * ## 用例
 *
 *   LS-1 建商品时选「暂不上架」→ 列表显示「停售」→ 门户首页看不到
 *   LS-2 建商品时默认「立即上架」→ 列表显示「销售中」→ 门户首页能看到
 *   LS-3 编辑下架商品 → 状态**预填**为下架，不会被悄悄改成在售
 *
 * ## ⚠️ 这个 spec 踩过的三个坑（共享测试库）
 *
 * 1. **名字必须每轮唯一**：两个 playwright project **共用一个测试服务**，
 *    而且管理端列表**故意包含软删商品**（`paranoid = !isAdmin`，
 *    运营要能看到已删除的）→ 同名查询会把上一轮已删的那条一起查出来。
 *    所以名字带时间戳。
 * 2. **id 必须在断言之前采集**：断言失败时 `finally` 仍要能删掉它。
 *    之前把 `push(id)` 写在断言后面 → 一失败就**泄漏**一个在售商品。
 * 3. **夹具库存要给足**：合作方 MOQ 一次就要 50 件，
 *    泄漏一个库存 5 的在售商品 → 它会排在合作方清单**第一位**
 *    → 合作方那批用例因"库存不足"全崩（别人的用例因为我的数据而红）。
 *    库存给 500，即使泄漏也够别人下单。
 */
import { test, expect } from '@playwright/test'
import { cleanupProductFixtures } from './helpers/product-fixture.js'

const ADMIN_USER = { username: 'e2e_admin', password: 'E2eAdmin#2026' }

/** 每轮唯一的后缀（两个 project 共用一个库，名字重了会互相查到） */
const stamp = () => String(Date.now()).slice(-6)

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

/**
 * 从管理端弹窗建一个商品（可选上架状态）。
 *
 * @returns {Promise<number>} 新建商品的 id（**立刻**返回，调用方马上登记去清理）
 */
async function createViaDialog (page, token, name, statusLabel) {
  const cats = await page.request.get('/api/product-categories')
  const cat = ((await cats.json())?.data || [])[0]

  await page.goto('/admin/products')
  await page.getByRole('button', { name: /添加产品|新增产品|添加商品|Add product/i }).first().click()
  const dialog = page.locator('[role="dialog"]:visible').last()
  await dialog.waitFor({ state: 'visible', timeout: 15_000 })

  await dialog.getByPlaceholder(/请输入产品名称|产品名称/).fill(name)
  await dialog.locator('.el-select').first().click()
  const catOption = page.locator('.el-select-dropdown:visible .el-select-dropdown__item')
    .filter({ hasText: cat.name }).first()
  await catOption.waitFor({ state: 'visible', timeout: 15_000 })
  await catOption.click()

  await dialog.getByPlaceholder(/请输入泰铢价格|请输入价格/).fill('77')
  // 库存给足（见文件头"坑 3"）：MOQ 一次 50 件
  await dialog.getByPlaceholder(/请输入库存数量|请输入库存/).fill('500')

  if (statusLabel) {
    await dialog.getByText(statusLabel, { exact: true }).click()
  }

  await dialog.getByRole('button', { name: /添加产品|保存|确认|Save|Confirm/i }).click()
  const msgBox = page.locator('.el-message-box:visible')
  await msgBox.waitFor({ state: 'visible', timeout: 15_000 })
  await msgBox.locator('.el-button--primary').click()
  await expect(page.locator('[role="dialog"]:visible').filter({ hasText: name }))
    .toHaveCount(0, { timeout: 20_000 })

  await page.reload()
  await expect(page.getByText(name).first()).toBeVisible({ timeout: 20_000 })

  // 取 id（管理端列表含软删商品 → 只认没删的那条；名字每轮唯一，理论上只有一条）
  const list = await page.request.get(
    '/api/products?page=1&pageSize=100&name=' + encodeURIComponent(name),
    { headers: { Authorization: `Bearer ${token}` } }
  )
  const rows = ((await list.json()).data?.products || []).filter(r => !r.deleted_at)
  return rows.length ? rows[0].id : null
}

/** 按名字查"未删除"的商品行 */
async function findLiveRows (request, token, name) {
  const list = await request.get(
    '/api/products?page=1&pageSize=100&name=' + encodeURIComponent(name),
    { headers: { Authorization: `Bearer ${token}` } }
  )
  return ((await list.json()).data?.products || []).filter(r => !r.deleted_at)
}

test.describe('管理端建商品时的上架状态', () => {
  test('LS-1 选「暂不上架」→ 列表显示停售，门户首页看不到', async ({ page, request }) => {
    const token = await loginAdmin(page)
    const name = `LS-1 草稿商品 ${stamp()}`
    const createdIds = []
    try {
      const id = await createViaDialog(page, token, name, /暂不上架|Draft|ร่าง/i)
      createdIds.push(id) // 断言前登记 → 失败也能清

      // 管理端列表显示「停售」
      // （列表有两个维度：「在售/已下架」= 是否被软删；「销售中/停售」= status。
      //   这里建的是**未软删但停售**的商品 → 两个标签分别是「在售」和「停售」。）
      const row = page.locator('.el-table__row:visible').filter({ hasText: name }).first()
      await expect(row, '管理端应能看到刚建的商品').toBeVisible({ timeout: 20_000 })
      await expect(
        row.getByText(/停售|Inactive|หยุดขาย/i).first(),
        '列表应显示「停售」'
      ).toBeVisible({ timeout: 10_000 })

      // 接口层复核
      const rows = await findLiveRows(request, token, name)
      expect(rows.length).toBe(1)
      expect(rows[0].status, '落库状态应是 inactive').toBe('inactive')

      // 门户首页看不到（公开接口只给在售商品）
      const portal = await request.get('/api/products?page=1&pageSize=100')
      const pubNames = ((await portal.json()).data.products || []).map(p => p.name)
      expect(pubNames, '草稿不该出现在公开列表').not.toContain(name)
    } finally {
      await cleanupProductFixtures(request, token, createdIds)
    }
  })

  test('LS-2 默认「立即上架」→ 在售，门户首页能看到', async ({ page, request }) => {
    const token = await loginAdmin(page)
    const name = `LS-2 在售商品 ${stamp()}`
    const createdIds = []
    try {
      const id = await createViaDialog(page, token, name, null)
      createdIds.push(id)

      const rows = await findLiveRows(request, token, name)
      expect(rows.length).toBe(1)
      expect(rows[0].status, '默认应是在售').toBe('active')

      const portal = await request.get('/api/products?page=1&pageSize=100')
      const pubNames = ((await portal.json()).data.products || []).map(p => p.name)
      expect(pubNames, '在售商品应出现在公开列表').toContain(name)
    } finally {
      await cleanupProductFixtures(request, token, createdIds)
    }
  })

  test('LS-3 编辑下架商品 → 状态预填为下架，不会被悄悄改成在售', async ({ page, request }) => {
    const token = await loginAdmin(page)
    const name = `LS-3 待编辑草稿 ${stamp()}`
    const createdIds = []
    try {
      // 先造一个下架商品
      const cats = await request.get('/api/product-categories')
      const cat = ((await cats.json())?.data || [])[0]
      const created = await request.post('/api/products', {
        headers: { Authorization: `Bearer ${token}` },
        data: {
          name,
          category_id: cat.id,
          price: 88,
          stock: 500,
          status: 'inactive'
        }
      })
      expect(created.status()).toBe(201)
      createdIds.push((await created.json()).data.id)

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

      // 上架状态应**预填**为下架（草稿）
      // 判据用原生 radio 的 checked（不用样式类名 —— Element Plus 的类名随版本变）
      const inactiveRadio = dialog.locator('input[type="radio"][value="inactive"]')
      await expect(inactiveRadio, '编辑弹窗应有「暂不上架」选项').toHaveCount(1, { timeout: 10_000 })
      await expect(inactiveRadio, '「暂不上架」应被预填为选中态').toBeChecked()

      // 改个名字保存，状态不该变
      const newName = `${name} 改名`
      await dialog.getByPlaceholder(/请输入产品名称|产品名称/).fill(newName)
      await dialog.getByRole('button', { name: /更新产品|保存|确认|Update|Save|Confirm/i }).click()
      const msgBox = page.locator('.el-message-box:visible')
      if (await msgBox.count()) {
        await msgBox.locator('.el-button--primary').click()
      }
      await page.waitForTimeout(2000)

      const rows = await findLiveRows(request, token, newName)
      expect(rows.length).toBe(1)
      expect(rows[0].status, '编辑一次不该把草稿变成在售').toBe('inactive')
    } finally {
      await cleanupProductFixtures(request, token, createdIds)
    }
  })
})
