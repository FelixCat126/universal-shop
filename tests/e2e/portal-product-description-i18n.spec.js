/**
 * 商品详情页的**多语言描述**（第 79 轮）
 * ==========================================
 *
 * ## 为什么需要
 *
 * 门户**早就**按语言取描述了：
 *
 *   getCurrentLanguageValue(product, 'description')
 *     th-TH → description_th
 *     en-US → description_en
 *     zh-CN → description_zh || description
 *
 * 可库里**只有基础字段 description** —— 泰语/英语顾客点进详情页，
 * 看到的还是同一段中文文案。
 *
 * 生产实测（2026-12-03）：17 个上架商品**全部没有泰文名、16 个没有描述**
 * → 详情页**全是空白的**（空描述整段不渲染，连标题都没有）。
 *
 * ## 用例
 *
 *   PD-1 泰语界面 → 详情页显示**泰文**描述（不是中文）
 *   PD-2 英语界面 → 详情页显示**英文**描述
 *   PD-3 中文界面 → 详情页显示中文描述
 *   PD-4 三种描述都为空 → **整段不渲染**（不显示一个空标题）
 *
 * ## 夹具卫生（这里与常规夹具**故意不同**）
 *
 * 常规夹具默认建成 **inactive**，免得挤掉首页的基线商品。
 * 但公开详情页对**下架商品直接 404**（"产品不存在或已下架"）——
 * 要看详情就必须是在售状态。
 *
 * 所以这里的折中：
 *   · 建成 **active**（否则详情页打不开）
 *   · **用完即删**（afterEach 里删）
 *   · 测试是**串行**跑的（fullyParallel: false, workers: 1）
 *     → 夹具存在期间不会有别的用例同时跑 → 不会影响别人的统计断言
 */
import { test, expect } from '@playwright/test'
import { createProductFixture, cleanupProductFixtures } from './helpers/product-fixture.js'
import { adminToken } from './helpers/partner-fixture.js'

const CJK = /[㐀-鿿]/

const DESC_ZH = '中文描述：这是给中文界面看的商品说明。'
const DESC_TH = 'คำอธิบายภาษาไทย: นี่คือคำอธิบายสินค้าสำหรับหน้าจอภาษาไทย'
const DESC_EN = 'English description: this is the copy shown on the English interface.'

test.describe('商品详情页的多语言描述', () => {
  test.setTimeout(120_000)

  let productId = null

  /** 取一个真实存在的分类 id（**不能写死 1** —— e2e 库的分类 id 不固定） */
  async function anyCategoryId (request, token) {
    const res = await request.get('/api/product-categories', {
      headers: { Authorization: `Bearer ${token}` }
    })
    const json = await res.json().catch(() => ({}))
    const list = json.data?.categories || json.data || []
    const first = Array.isArray(list) ? list[0] : null
    if (!first?.id) throw new Error('e2e 库里没有商品分类，先造一个')
    return first.id
  }

  test.beforeEach(async ({ request }) => {
    const token = await adminToken(request)
    const categoryId = await anyCategoryId(request, token)
    const created = await createProductFixture(request, token, {
      name: 'PD 多语言描述测试商品',
      description: DESC_ZH,
      description_th: DESC_TH,
      description_en: DESC_EN,
      category_id: categoryId,
      price: 100,
      stock: 10
    }, { status: 'active' })
    productId = created.id
  })

  test.afterEach(async ({ request }) => {
    if (!productId) return
    const token = await adminToken(request)
    await cleanupProductFixtures(request, token, [productId])
    productId = null
  })

  /** 打开详情页并取描述文本（描述区块没有 testid，用标题下的那段 p） */
  async function descriptionOf (page, id) {
    await page.goto(`/portal/products/${id}`)
    await page.waitForLoadState('domcontentloaded')
    await page.waitForTimeout(1200)
    const desc = page.locator('.prose p').first()
    if (await desc.count() === 0) return ''
    return (await desc.innerText()).trim()
  }

  test('PD-1 泰语界面 → 显示泰文描述', async ({ page }) => {
    await page.addInitScript(() => {
      try { localStorage.setItem('language', 'th-TH') } catch (e) { /* ignore */ }
    })
    const text = await descriptionOf(page, productId)
    expect(text, '泰语界面应显示泰文描述').toBe(DESC_TH)
    expect(text, '泰语界面不该显示中文描述').not.toMatch(CJK)
  })

  test('PD-2 英语界面 → 显示英文描述', async ({ page }) => {
    await page.addInitScript(() => {
      try { localStorage.setItem('language', 'en-US') } catch (e) { /* ignore */ }
    })
    const text = await descriptionOf(page, productId)
    expect(text, '英语界面应显示英文描述').toBe(DESC_EN)
  })

  test('PD-3 中文界面 → 显示中文描述', async ({ page }) => {
    await page.addInitScript(() => {
      try { localStorage.setItem('language', 'zh-CN') } catch (e) { /* ignore */ }
    })
    const text = await descriptionOf(page, productId)
    expect(text, '中文界面应显示中文描述').toBe(DESC_ZH)
  })

  test('PD-4 描述为空 → 整段不渲染', async ({ page, request }) => {
    // 造一个**什么描述都没有**的商品
    const token = await adminToken(request)
    const empty = await createProductFixture(request, token, {
      name: 'PD 无描述测试商品',
      category_id: await anyCategoryId(request, token),
      price: 100,
      stock: 10
    }, { status: 'active' })

    try {
      await page.goto(`/portal/products/${empty.id}`)
      await page.waitForLoadState('domcontentloaded')
      await page.waitForTimeout(1200)
      // 「商品描述」标题不该出现（渲染一个空标题像是页面坏了）
      await expect(page.locator('.prose p')).toHaveCount(0)
    } finally {
      await cleanupProductFixtures(request, token, [empty.id])
    }
  })
})
