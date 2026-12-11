/**
 * sitemap.xml / robots.txt（第 101 轮补的门禁）
 * =============================================
 *
 * ## 为什么要有
 *
 * 生产实测（2026-12-11）：sitemap 向搜索引擎广告了
 * `/portal/products?category=2/3/4` —— 三个**空分类**（运营为将来上新品预留）。
 *
 * 第 99 轮起前台已不展示空分类，且 `/portal/?category=X` 对空分类会回落到
 * 「全部」（NE-2）—— 也就是说这些 URL：
 *   · 在站内**已无入口**（孤儿 URL）
 *   · 内容与 `/portal/products` **完全相同**（重复内容）
 * 留在 sitemap 里 = 主动稀释整站的抓取配额与质量分。
 *
 * 而 sitemap / robots **此前完全没有测试覆盖**（一个断言都没有）。
 *
 * ## 用例
 *
 *   SM-1 sitemap 包含首页、列表页与全部在售商品
 *   SM-2 空分类**不在** sitemap 里
 *   SM-3 有商品的分类**在** sitemap 里
 *   SM-4 已下架商品不在 sitemap 里
 *   SM-5 robots.txt 禁爬 admin/partner/api 并声明 sitemap
 */
import { describe, it, expect, beforeEach } from 'vitest'
import request from 'supertest'
import app from '@server/app.js'
import { resetSitemapCacheForTests } from '@server/routes/seoRoutes.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestDataFactory } from '../factories/index.js'

const models = () => TestDatabase.getSequelize().models

const get = (path) => request(app).get(path)

describe('sitemap.xml / robots.txt', () => {
  let catFull
  let catEmpty

  beforeEach(async () => {
    resetSitemapCacheForTests() // sitemap 有 1h 进程内缓存，不重置会读到上一个用例的数据
    await TestDatabase.clearAllData()
    const { ProductCategory } = models()
    catFull = await ProductCategory.create({ name: 'SM 有货分类', sort_order: 1 })
    catEmpty = await ProductCategory.create({ name: 'SM 空分类', sort_order: 2 })
  })

  it('SM-1/SM-3 sitemap 含首页、列表页与有商品的分类', async () => {
    const { Product } = models()
    await Product.create(TestDataFactory.createProduct({
      name: 'SM 在售商品', category_id: catFull.id, status: 'active', stock: 10
    }))

    const res = await get('/sitemap.xml')
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toContain('xml')

    const urls = [...res.text.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1])
    expect(urls.some((u) => u.endsWith('/portal/')), '应含首页').toBe(true)
    expect(urls.some((u) => u.endsWith('/portal/products')), '应含列表页').toBe(true)
    expect(
      urls.some((u) => u.includes(`category=${catFull.id}`)),
      '有商品的分类应在 sitemap 里'
    ).toBe(true)
  })

  it('SM-2 空分类不在 sitemap 里', async () => {
    const { Product } = models()
    await Product.create(TestDataFactory.createProduct({
      name: 'SM 商品（挂在有货分类）', category_id: catFull.id, status: 'active', stock: 10
    }))

    const res = await get('/sitemap.xml')
    const urls = [...res.text.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1])
    expect(
      urls.some((u) => u.includes(`category=${catEmpty.id}`)),
      '空分类不应被广告给搜索引擎（站内已无入口、内容与列表页重复）'
    ).toBe(false)
  })

  it('SM-4 已下架 / 零库存商品不在 sitemap 里', async () => {
    const { Product } = models()
    await Product.create(TestDataFactory.createProduct({
      name: 'SM 已下架', category_id: catFull.id, status: 'inactive', stock: 10
    }))
    await Product.create(TestDataFactory.createProduct({
      name: 'SM 零库存', category_id: catFull.id, status: 'active', stock: 0
    }))

    const res = await get('/sitemap.xml')
    const urls = [...res.text.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1])
    const productUrls = urls.filter((u) => /\/portal\/products\/\d+$/.test(u))

    // 夹具里只有这个分类的两个商品，都被排除 → 不应出现商品详情 URL
    expect(
      productUrls.filter((u) => /products\/\d+$/.test(u) && !/products$/.test(u)).length,
      '下架与零库存的商品不该被广告'
    ).toBe(0)
  })

  it('SM-5 robots.txt 禁爬 admin/partner/api 并声明 sitemap', async () => {
    const res = await get('/robots.txt')
    expect(res.status).toBe(200)
    expect(res.text).toMatch(/Disallow: \/admin\//)
    expect(res.text).toMatch(/Disallow: \/partner\//)
    expect(res.text).toMatch(/Disallow: \/api\//)
    expect(res.text).toMatch(/Sitemap: /i)
  })
})
