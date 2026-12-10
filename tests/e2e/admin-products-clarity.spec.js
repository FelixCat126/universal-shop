/**
 * 管理端商品列表「看得清」（第 99 轮）
 * ======================================
 *
 * ## 为什么需要
 *
 * 生产实测（2026-12-10）看到三处会让人困惑的地方：
 *
 *   1. **汇总条上一排 0**：内容补齐之后，条上摆着 8 个"0"
 *      （缺泰文名 0 / 缺描述 0 / 无泰文名 0 / 泰文名为空串 0 …），
 *      运营真正要看的是"还差什么"，一排 0 只会让人以为哪里坏了。
 *   2. **创建时间被截断**：列宽 96px、显示到分钟 → 实际渲染成 `2026/04/…`，
 *      运营看到的日期是**残缺的**。
 *   3. **两个"总数"对不上**：汇总条写「共 17 个商品」，表格头写「商品总数 18」
 *      （后者含已删除）—— 同一个页面上两个数，没写清口径。
 *
 * ## 用例
 *
 *   AP-1 内容全齐 → 汇总条只显示「内容完整」，**不显示**任何计数为 0 的入口
 *   AP-2 有缺内容 → 对应入口出现（缺泰文名），且点它能筛出那一批
 *   AP-3 创建时间格子是**完整日期**（不截断），完整时间挂在 title 上
 *
 * ## 夹具卫生
 *
 *   · 夹具商品建成 **inactive**（不进门户首页，不挤别人的基线商品）
 *   · 名字带时间戳；用完即删；id 先登记
 */
import { test, expect } from '@playwright/test'
import { cleanupProductFixtures } from './helpers/product-fixture.js'

const ADMIN_USER = { username: 'e2e_admin', password: 'E2eAdmin#2026' }
const stamp = () => String(Date.now()).slice(-6)

async function loginAdmin (page) {
  const res = await page.request.post('/api/admin/login', { data: ADMIN_USER })
  expect(res.status(), '管理员登录失败').toBe(200)
  const token = (await res.json()).data.token
  await page.addInitScript((t) => {
    localStorage.setItem('admin_token', t)
    localStorage.setItem('admin_info', JSON.stringify({ id: 1, username: 'admin', role: 'super_admin' }))
    localStorage.setItem('admin-language', 'zh-CN')
  }, token)
  return token
}

/** 把所有未删除商品的四项内容补齐（让汇总条全 0） */
async function fillAllContent (request, token) {
  // 列表接口是 /api/products（带管理员令牌时返回含已删除的全量）
  const res = await request.get('/api/products?page=1&pageSize=100', {
    headers: { Authorization: `Bearer ${token}` }
  })
  const body = await res.json()
  const list = body.data?.list || body.data?.products || []
  const items = list
    .filter((p) => !p.deleted_at)
    .map((p) => ({
      id: p.id,
      name_th: p.name_th || `ชื่อไทย ${p.id}`,
      description: p.description || `描述 ${p.id}`,
      description_th: p.description_th || `คำอธิบาย ${p.id}`,
      description_en: p.description_en || `Description ${p.id}`
    }))
  if (!items.length) return
  const patch = await request.patch('/api/products/bulk-content', {
    headers: { Authorization: `Bearer ${token}` },
    data: { items }
  })
  expect(patch.status(), '批量补内容失败').toBe(200)
}

test.describe('管理端商品列表看得清', () => {
  test.setTimeout(180_000)

  test('AP-1/AP-3 内容全齐 → 只显示「内容完整」；创建时间是完整日期', async ({ page, request }) => {
    const token = await loginAdmin(page)
    const sfx = stamp()
    const createdIds = []
    try {
      const cats = await request.get('/api/product-categories')
      const cat = ((await cats.json())?.data || [])[0]
      const created = await request.post('/api/products', {
        headers: { Authorization: `Bearer ${token}` },
        data: { name: `AP 全齐商品 ${sfx}`, category_id: cat.id, price: 88, stock: 500, status: 'inactive' }
      })
      expect(created.status()).toBe(201)
      createdIds.push((await created.json()).data.id)

      await fillAllContent(request, token)

      await page.goto('/admin/products')
      await page.waitForTimeout(2500)

      // AP-1：给出正向结论，且没有任何"计数为 0"的入口
      await expect(page.getByTestId('content-all-complete')).toBeVisible({ timeout: 20_000 })
      const zeroChips = page.locator('.content-chip').filter({ hasText: /\s0$/ })
      await expect(zeroChips, '计数为 0 的入口不该显示').toHaveCount(0)
      const zeroLinks = page.locator('.content-detail-link').filter({ hasText: /\s0$/ })
      await expect(zeroLinks, '计数为 0 的明细入口不该显示').toHaveCount(0)

      // AP-3：创建时间格子是完整日期（不是 "2026/04/…"），完整时间挂 title
      const cell = page.locator('.create-time').first()
      await expect(cell).toBeVisible({ timeout: 15_000 })
      const text = (await cell.innerText()).trim()
      expect(text, `创建时间被截断了：${text}`).toMatch(/^\d{4}\/\d{2}\/\d{2}$/)
      const title = await cell.getAttribute('title')
      expect(title, '完整时间应挂在 title 上').toMatch(/\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}/)
    } finally {
      await cleanupProductFixtures(request, token, createdIds)
    }
  })

  test('AP-2 有缺内容 → 对应入口出现', async ({ page, request }) => {
    const token = await loginAdmin(page)
    const sfx = stamp()
    const createdIds = []
    try {
      const cats = await request.get('/api/product-categories')
      const cat = ((await cats.json())?.data || [])[0]
      // 造一个**什么都缺**的商品
      const created = await request.post('/api/products', {
        headers: { Authorization: `Bearer ${token}` },
        data: { name: `AP 缺内容 ${sfx}`, category_id: cat.id, price: 88, stock: 500, status: 'inactive' }
      })
      expect(created.status()).toBe(201)
      createdIds.push((await created.json()).data.id)

      await page.goto('/admin/products')
      await page.waitForTimeout(2500)

      // 「缺泰文名」入口必须出现（计数 > 0）
      const chip = page.locator('.content-chip').filter({ hasText: /缺泰文名/ }).first()
      await expect(chip, '有缺内容时入口必须出现').toBeVisible({ timeout: 20_000 })
      await expect(page.getByTestId('content-all-complete')).toHaveCount(0)
    } finally {
      await cleanupProductFixtures(request, token, createdIds)
    }
  })
})
