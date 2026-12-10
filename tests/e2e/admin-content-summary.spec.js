/**
 * 内容完整度汇总条（第 62 轮）
 * =============================
 *
 * ## 从"每行两个标签"到"顶部一行汇总 + 点数字直接筛"
 *
 * 生产上 18 个商品**全部**缺泰文名、16 个缺描述 → 每行都挂标签，
 * 标签就成了噪音。改成：
 *
 *   - 表格上方一条汇总：共 N 个商品 · 缺泰文名 X · 缺描述 Y
 *   - 点那个数字 → 列表只剩要补的
 *   - 每行不再挂标签
 *
 * ## 用例
 *
 *   CS-A 汇总条显示真实数量
 *   CS-B 点汇总条上的数字 → 列表只剩缺内容的那些
 *   CS-C 每行**不再**有「缺泰文名/缺描述」灰标签（噪音没了）
 */
import { test, expect } from '@playwright/test'

const ADMIN_USER = { username: 'e2e_admin', password: 'E2eAdmin#2026' }

async function loginAdmin (page) {
  const res = await page.request.post('/api/admin/login', { data: ADMIN_USER })
  expect(res.status(), '管理员登录失败').toBe(200)
  const token = (await res.json()).data.token
  await page.addInitScript((t) => {
    localStorage.setItem('admin_token', t)
    localStorage.setItem('admin_info', JSON.stringify({ id: 1, username: 'admin', role: 'super_admin' }))
  }, token)
  // 第 99 轮：CS-E 要用 token 造夹具/清理（原来没 return，用例里拿不到）
  return token
}


/**
 * 清理自己造的数据。
 *
 * 为什么必须清理：这些用例**造了商品**，而所有 e2e 用例共用同一个库与同一个首页。
 * 首页按 created_at 倒序、每页 8 条 —— 多造几个商品就会把基线商品**挤出第一屏**，
 * `storefrontFirstPaint` 的 SF-1（"首页应保留第一个分类的商品"）就会挂。
 *
 * 所以：造完必须删（软删即可 —— 软删的商品不在公开列表里，首页第一屏就复原了）。
 */
async function cleanupProducts (request, ids, token) {
  for (const id of ids) {
    // 必须带管理员 token —— 匿名删商品是 401，删不掉就等于没清理
    await request.delete(`/api/products/${id}`, {
      headers: { Authorization: `Bearer ${token}` }
    }).catch(() => {})
  }
}

test.describe('内容完整度汇总条', () => {
  test('CS-A/CS-B/CS-C 汇总条显示数量、点数字直接筛、每行不再挂标签', async ({ page, request }) => {
    await loginAdmin(page)
    const createdIds = []

    // 先造一个**缺泰文名**的商品（name_th 不给 → null）
    const cats = await page.request.get('/api/product-categories')
    const cat = ((await cats.json())?.data || [])[0]
    expect(cat, '基线里应有分类').toBeTruthy()

    const adminLogin = await page.request.post('/api/admin/login', { data: ADMIN_USER })
    const adminToken = (await adminLogin.json()).data.token
    const created = await page.request.post('/api/products', {
      headers: { Authorization: `Bearer ${adminToken}` },
      data: {
        name: 'CS-缺泰文名的商品',
        category_id: cat.id,
        price: 88,
        stock: 5,
        // 下架：这样它**不会**进首页第一屏（首页只展示在售商品），
        // 不会把基线商品挤出去 → storefrontFirstPaint 的 SF-1 不受影响
        status: 'inactive'
      }
    })
    expect(created.status(), `造商品失败：${created.status()}`).toBe(201)
    const createdBody = await created.json()
    createdIds.push(createdBody.data.id)
    const productName = createdBody.data.name

    try {
    await page.goto('/admin/products')
    const bar = page.locator('.content-summary-bar')
    await expect(bar, '表格上方应有内容完整度汇总条').toBeVisible({ timeout: 20_000 })

    // 汇总条上要有"缺泰文名"这个可点的数字
    const chip = bar.locator('.content-chip').filter({ hasText: '缺泰文名' })
    await expect(chip, '汇总条上应有「缺泰文名」的可点项').toBeVisible({ timeout: 10_000 })
    const countText = (await chip.locator('.content-chip__count').innerText()).trim()
    expect(Number(countText), '汇总数字应是数字').toBeGreaterThanOrEqual(1)

    // CS-C：每行**不再**挂「缺泰文名/缺描述」灰标签
    const rowTags = page.locator('.el-table__body-wrapper .el-table__row .el-tag')
      .filter({ hasText: /缺泰文名|缺描述|Missing Thai|Missing description/i })
    await expect(rowTags, '每行不该再挂内容完整度标签（生产上每行都缺 → 变成噪音）').toHaveCount(0)

    // CS-B：点一下 → 列表只剩缺泰文名的商品
    await chip.click()
    await page.waitForTimeout(1500)
    const rows = page.locator('.el-table__body-wrapper .el-table__row')
    await expect(rows.first(), '筛选后应至少有一行').toBeVisible({ timeout: 15_000 })
    const rowTexts = await rows.allInnerTexts()
    expect(rowTexts.length, '筛选后应只剩缺泰文名的那些').toBeGreaterThan(0)
    expect(rowTexts.join(' ')).toContain(productName)
    await expect(chip, '被选中的筛选项要有选中态').toHaveClass(/is-active/)

    // 再点一次 → 取消筛选
    await chip.click()
    await page.waitForTimeout(1500)
    await expect(chip).not.toHaveClass(/is-active/)
    } finally {
      await cleanupProducts(request, createdIds, adminToken)
    }
  })

  /**
   * CS-E（第 82 轮）：**可见的**明细链接必须带数字。
   *
   * 第 67 轮加的四个 computed（无值 / 空串）从来没从 setup() 返回，
   * 模板里 t('products.contentDetail.*', { count }) 拿到 undefined
   * → 链接只渲染出「无泰文名」这类文字、没有数字，页面不报错。
   * 静态门禁 tests/vue/setupReturnCoverage.test.js 守成因，这条守结果。
   *
   * 第 99 轮起**计数为 0 的入口不再显示**（全齐时只给一个「内容完整」），
   * 所以这条要先造一条缺内容的商品，保证**有链接可查**；
   * 断言本身没放松 —— 仍然要求每个可见链接都带数字。
   */
  test('CS-E 可见的明细链接必须带数字', async ({ page, request }) => {
    const token = await loginAdmin(page)
    const createdIds = []
    try {
      const cats = await request.get('/api/product-categories')
      const cat = ((await cats.json())?.data || [])[0]
      const created = await request.post('/api/products', {
        headers: { Authorization: `Bearer ${token}` },
        // 泰文名给**空串**、描述不给 → 两种"缺"都各有一条可查
        data: { name: `CS-E 缺内容 ${Date.now()}`, name_th: '', category_id: cat.id, price: 88, stock: 500, status: 'inactive' }
      })
      expect(created.status()).toBe(201)
      createdIds.push((await created.json()).data.id)

      await page.goto('/admin/products')

      const bar = page.locator('.content-summary-bar')
      await expect(bar, '表格上方应有内容完整度汇总条').toBeVisible({ timeout: 20_000 })

      const links = bar.locator('.content-detail-link')
      await expect
        .poll(async () => links.count(), { timeout: 15_000 })
        .toBeGreaterThan(0)

      const texts = await links.allInnerTexts()
      for (const text of texts) {
        expect(text, `明细链接必须带数字（只有文字 = setup() 没 return 计数）："${text}"`).toMatch(/\d/)
      }
    } finally {
      await cleanupProducts(request, createdIds, token)
    }
  })

  /**
   * CS-D（第 82 轮）：汇总条上新增「缺泰文描述 / 缺英文描述」两个可点数字。
   *
   * 第 79 轮加了 description_th / description_en 两列，但汇总口径没跟着扩 →
   * 运营在后台看不到"还差泰文描述的商品"，补内容没有入口。
   */
  test('CS-D 多语言描述汇总：两个新数字可点，能筛出待补商品', async ({ page, request }) => {
    await loginAdmin(page)
    const createdIds = []

    const cats = await page.request.get('/api/product-categories')
    const cat = ((await cats.json())?.data || [])[0]
    expect(cat, '基线里应有分类').toBeTruthy()

    const adminLogin = await page.request.post('/api/admin/login', { data: ADMIN_USER })
    const adminToken = (await adminLogin.json()).data.token

    const created = await page.request.post('/api/products', {
      headers: { Authorization: `Bearer ${adminToken}` },
      data: {
        name: 'CS-缺泰文描述的商品',
        category_id: cat.id,
        price: 88,
        stock: 5,
        // 下架：不进首页第一屏，不会把基线商品挤出去
        status: 'inactive'
      }
    })
    expect(created.status(), `造商品失败：${created.status()}`).toBe(201)
    const createdBody = await created.json()
    createdIds.push(createdBody.data.id)
    const productName = createdBody.data.name

    try {
      await page.goto('/admin/products')
      const bar = page.locator('.content-summary-bar')
      await expect(bar, '表格上方应有内容完整度汇总条').toBeVisible({ timeout: 20_000 })

      const chipTh = bar.locator('.content-chip').filter({ hasText: '缺泰文描述' })
      const chipEn = bar.locator('.content-chip').filter({ hasText: '缺英文描述' })
      await expect(chipTh, '汇总条上应有「缺泰文描述」').toBeVisible({ timeout: 10_000 })
      await expect(chipEn, '汇总条上应有「缺英文描述」').toBeVisible({ timeout: 10_000 })

      const countText = (await chipTh.locator('.content-chip__count').innerText()).trim()
      expect(Number(countText), '汇总数字应是数字').toBeGreaterThanOrEqual(1)

      // 点一下 → 列表只剩缺泰文描述的（含我们刚造的那条）
      await chipTh.click()
      await page.waitForTimeout(1500)
      const rows = page.locator('.el-table__body-wrapper .el-table__row')
      await expect(rows.first(), '筛选后应至少有一行').toBeVisible({ timeout: 15_000 })
      expect((await rows.allInnerTexts()).join(' ')).toContain(productName)
      await expect(chipTh, '被选中的筛选项要有选中态').toHaveClass(/is-active/)

      await chipTh.click()
      await page.waitForTimeout(1500)
      await expect(chipTh).not.toHaveClass(/is-active/)
    } finally {
      await cleanupProducts(request, createdIds, adminToken)
    }
  })
})
