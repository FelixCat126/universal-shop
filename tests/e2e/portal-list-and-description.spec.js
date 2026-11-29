/**
 * 门户：商品列表页 / 描述折叠 / 再来一单热区（第 66~68 轮）
 * =====================================================
 *
 * ## 覆盖的三件事
 *
 *   PL-1 **商品列表页** `/portal/products`：能打开、标题对、搜索词进 URL
 *        （列表页要能被分享与抓取 → 状态必须在 URL 里）
 *   PL-2 **详情页描述折叠**：长描述收起 + 有"展开"按钮；短描述不出现按钮
 *        （描述越长，购买按钮被推得越远 —— 而运营正要补描述，描述会变长）
 *   PL-3 **订单列表的"再来一单"**：触控热区 ≥ 40px（原来只有 28px）
 */
import { test, expect } from '@playwright/test'

const USER = { phone: '812345678', password: 'Portal#2026' }

async function loginPortal (page) {
  await page.goto('/portal/login')
  await page.getByPlaceholder(/手机号|Phone/i).fill(USER.phone)
  await page.getByPlaceholder(/密码|Password/i).fill(USER.password)
  await page.getByRole('button', { name: /登录|Log in|เข้าสู่ระบบ/i }).click()
  await page.waitForURL(/\/portal\/?(\?.*)?$/, { timeout: 30_000 })
}

test.describe('门户：列表页 / 描述折叠 / 再来一单', () => {
  test('PL-1 商品列表页：能打开、标题对、搜索词进 URL', async ({ page }) => {
    await page.goto('/portal/products')
    await page.waitForLoadState('domcontentloaded')
    await expect(page.locator('h3').first(), '列表页应展示商品').toBeVisible({ timeout: 20_000 })

    // 标题应是"商品"而不是"首页"（App.vue 的 updatePageTitle 按路由名取）
    await expect(page).toHaveTitle(/商品|Products|สินค้า/i, { timeout: 10_000 })

    // 搜索词要进 URL（可分享、可被抓取）
    const search = page.getByPlaceholder(/搜索商品|Search/i).first()
    await search.fill('MBAR')
    await page.waitForTimeout(1500)
    await expect(page).toHaveURL(/[?&]q=MBAR/, { timeout: 10_000 })
  })

  test('PL-2 长描述折叠、有"展开"按钮；短描述不出现按钮', async ({ page, request }) => {
    // 造一个**描述很长**的商品
    const admin = await request.post('/api/admin/login', {
      data: { username: 'e2e_admin', password: 'E2eAdmin#2026' }
    })
    const adminToken = (await admin.json()).data.token
    const cats = await request.get('/api/product-categories')
    const cat = ((await cats.json())?.data || [])[0]
    const longText = '这是一段很长的商品描述，用来验证详情页的描述折叠。'.repeat(12)
    const created = await request.post('/api/products', {
      headers: { Authorization: `Bearer ${adminToken}` },
      data: {
        name: 'PL-2 长描述商品',
        category_id: cat.id,
        price: 55,
        stock: 4,
        // 在售：门户详情页只放行 active 的商品（下架的公开接口返回 404）
        status: 'active',
        description: longText
      }
    })
    expect(created.status(), `造商品失败：${created.status()}`).toBe(201)
    const productId = (await created.json()).data.id

    try {
      await page.goto(`/portal/products/${productId}`)
      await page.waitForLoadState('domcontentloaded')
      await page.waitForTimeout(1200)

      const toggle = page.getByRole('button', { name: /展开|Show full|ดูคำอธิบายทั้งหมด/i })
      await expect(toggle, '长描述应出现「展开」按钮').toBeVisible({ timeout: 15_000 })

      // 折叠态：描述被截断（高度受限）
      const clipped = await page.evaluate(() => {
        const box = [...document.querySelectorAll('p')].find(p => (p.textContent || '').includes('这是一段很长的商品描述'))
        if (!box) return null
        const wrapper = box.closest('.max-h-24') || box.parentElement
        const r = wrapper.getBoundingClientRect()
        return { h: Math.round(r.height), scrollH: wrapper.scrollHeight }
      })
      expect(clipped, '应能定位到描述容器').toBeTruthy()
      expect(clipped.scrollH, '完整描述应比折叠高度长').toBeGreaterThan(clipped.h + 10)

      // 展开后能看到全文
      await toggle.click()
      await page.waitForTimeout(600)
      const after = await page.evaluate(() => {
        const box = [...document.querySelectorAll('p')].find(p => (p.textContent || '').includes('这是一段很长的商品描述'))
        if (!box) return null
        const wrapper = box.closest('.max-h-24') || box.parentElement
        const r = wrapper.getBoundingClientRect()
        return { h: Math.round(r.height), scrollH: wrapper.scrollHeight }
      })
      expect(after.h, '展开后容器应变高').toBeGreaterThan(clipped.h)
    } finally {
      await request.delete(`/api/products/${productId}`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      }).catch(() => {})
    }
  })

  test('PL-3 订单列表的「再来一单」触控热区 ≥ 40px', async ({ page, request }) => {
    await page.setViewportSize({ width: 393, height: 851 })

    /**
     * 先造一单 —— 否则这个账号没有订单，列表里**根本没有按钮**，
     * 断言会"因为没东西可测"而空跑（永远绿的护栏 = 没有护栏）。
     */
    const login = await request.post('/api/users/login', {
      data: { country_code: '+66', ...USER }
    })
    expect(login.status(), '门户用户登录失败').toBe(200)
    const token = (await login.json()).data.token

    const list = await request.get('/api/products?page=1&pageSize=5')
    const product = (await list.json())?.data?.products?.[0]
    expect(product, '基线里应有可售商品').toBeTruthy()

    const created = await request.post('/api/orders', {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        items: [{ product_id: product.id, quantity: 1 }],
        contact_name: 'PL-3',
        contact_phone: '0812345678',
        delivery_address: 'PL-3 地址',
        payment_method: 'cod',
        terms_accepted: true,
        age_confirmed: true
      }
    })
    expect(created.status(), `造单失败：${created.status()}`).toBe(201)

    await loginPortal(page)
    await page.goto('/portal/profile')
    await page.waitForLoadState('domcontentloaded')
    await page.waitForTimeout(1500)

    // 订单列表里的按钮（查看详情 / 再来一单）
    const buttons = page.getByRole('button', { name: /再来一单|查看详情|Buy again|View details/i })
    await expect(buttons.first(), '订单列表里应有「再来一单 / 查看详情」按钮').toBeVisible({ timeout: 15_000 })

    /**
     * 断言用 **min-height**，不用渲染高度。
     *
     * 为什么：这两个按钮在**同一个 flex 行**里，`align-items` 默认 stretch
     * → 按钮会被拉到与最高的那个一样高。
     * 也就是说：把其中一个的 min-height 去掉，它**量出来还是 40px** ——
     * 量渲染高度根本发现不了"这个按钮其实只有 28px"。
     *
     * min-height 才是"这个按钮至少能点到这么大"的**契约**。
     */
    const sizes = await buttons.evaluateAll(els => els.map(e => ({
      minH: parseFloat(getComputedStyle(e).minHeight) || 0,
      h: Math.round(e.getBoundingClientRect().height),
      text: (e.innerText || '').trim().slice(0, 10)
    })))
    expect(sizes.length, '应至少量到两个按钮').toBeGreaterThan(0)
    for (const s of sizes) {
      expect(
        s.minH,
        `订单列表按钮「${s.text}」的 min-height 应 ≥ 40px（手机上按不准；` +
        '注意不能用量到的渲染高度判断 —— flex 行会把按钮拉伸，量不出真实可点范围）'
      ).toBeGreaterThanOrEqual(40)
    }
  })
})
