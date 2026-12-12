/**
 * SEO 路由：sitemap.xml / robots.txt（第 54 轮）
 * ==========================================
 *
 * ## 为什么需要
 *
 * 排查发现（第 54 轮）：全仓**没有任何 sitemap / robots** ——
 * 搜索引擎完全不知道这个商城有哪些商品页。
 *
 * 更糟的是**站内链接图是断的**：
 *   - 首页商品卡是 `<div @click>`（不是 `<a>`）→ DOM 里一个商品链接都没有
 *   - 唯一的商品页入链来自其它商品详情页的"相关推荐"
 *   - 没有商品列表页路由
 * → 爬虫**无法发现任何商品**（索引库空 → 没有入口）。
 *
 * sitemap 是把全量商品一次性推给搜索引擎的**最低成本**手段：
 * 即使站内链接图弱，它也能作为"入口清单"起效。
 *
 * ## 覆盖范围
 *
 *   - 商品详情页（在售 + 有货）
 *   - 商品分类页（前端目前没有独立路由，先指向首页锚点；等列表页路由落地再改）
 *   - 静态页（隐私政策 / 服务条款）
 *
 * **不含**：管理后台、合作方门户（本来就是 noindex）、
 * 购物车/结算/订单等用户态页（对 SEO 是负资产）。
 */
import express from 'express'
import { Op } from 'sequelize'
import Product from '../models/Product.js'
import ProductCategory from '../models/ProductCategory.js'
import { logger } from '../utils/logger.js'

const router = express.Router()

/** 生产站点根地址（canonical / sitemap 都要绝对 URL） */
const SITE_URL = process.env.SITE_URL || 'https://eshop.cider-bar.com'

/** sitemap 单次最多列出的 URL 数（规范上限 50000，这里留足余量） */
const SITEMAP_LIMIT = 45000

/** XML 转义：商品名/分类名里的 & < > " ' 会破坏 XML 结构 */
function xmlEscape (value) {
  if (value == null) return ''
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** 拼一条 <url> */
function urlEntry ({ loc, lastmod, changefreq, priority }) {
  const parts = [`    <loc>${xmlEscape(loc)}</loc>`]
  if (lastmod) parts.push(`    <lastmod>${lastmod}</lastmod>`)
  if (changefreq) parts.push(`    <changefreq>${changefreq}</changefreq>`)
  if (priority) parts.push(`    <priority>${priority}</priority>`)
  return `  <url>\n${parts.join('\n')}\n  </url>`
}

/**
 * sitemap.xml
 *
 * 只列**在售且有货**的商品：已下架/无货的商品页对搜索没有价值，
 * 列进去反而是"低质量页面"，会拉低整站评分。
 */
/**
 * sitemap 的进程内缓存（第 56 轮）。
 *
 * 之前每次请求都重跑一遍商品查询 + 重新序列化最多 4.5 万条 URL ——
 * 爬虫是**高频**抓 sitemap 的，等于每个爬虫请求都打一次库。
 *
 * 用一个 { value, expiresAt } 就够：sitemap 只有一份，不按参数分。
 * 1 小时的 TTL 与响应头里的 `Cache-Control: public, max-age=3600` 一致。
 */
let sitemapCache = null
const SITEMAP_CACHE_MS = 60 * 60 * 1000

/**
 * 测试用：清掉进程内的 sitemap 缓存。
 *
 * sitemap 有 1 小时的进程内缓存 —— 测试里同一条请求第二次会拿到
 * **上一个用例的数据**（表现为"刚删的商品还在 sitemap 里"，其实是缓存）。
 * 测试的 beforeEach 调这个即可（生产路径不受影响）。
 */
export function resetSitemapCacheForTests () {
  sitemapCache = null
}

router.get('/sitemap.xml', async (req, res) => {
  try {
    if (sitemapCache && sitemapCache.expiresAt > Date.now()) {
      res.setHeader('Content-Type', 'application/xml; charset=utf-8')
      res.setHeader('Cache-Control', 'public, max-age=3600')
      res.setHeader('X-Sitemap-Cache', 'HIT')
      return res.send(sitemapCache.value)
    }

    const entries = []

    // 1) 首页
    entries.push(urlEntry({
      loc: `${SITE_URL}/portal/`,
      changefreq: 'daily',
      priority: '1.0'
    }))

    // 2) 静态页
    entries.push(urlEntry({
      loc: `${SITE_URL}/portal/privacy`,
      changefreq: 'yearly',
      priority: '0.3'
    }))
    entries.push(urlEntry({
      loc: `${SITE_URL}/portal/terms`,
      changefreq: 'yearly',
      priority: '0.3'
    }))
    entries.push(urlEntry({
      loc: `${SITE_URL}/portal/returns`,
      changefreq: 'yearly',
      priority: '0.3'
    }))

    // 3) 全部商品列表页（第 68 轮）
    //
    // 之前门户只有一个"首页"URL 可被抓取（分类只是首页里的一个筛选状态），
    // 爬虫能发现的入口太窄。现在有独立的列表页 → 搜索/分类状态都能进 URL。
    entries.push(urlEntry({
      loc: `${SITE_URL}/portal/products`,
      changefreq: 'daily',
      priority: '0.9'
    }))

    // 4) 分类（第 68 轮：改指到列表页的 category 参数）
    //
    // 第 101 轮：**只输出有在售商品的分类**。
    //
    // 为什么：第 99 轮起前台已不展示空分类（点进去只有一句"没有商品"），
    // 且 /portal/?category=X 对不存在的分类会**回落到「全部」**（NE-2）——
    // 也就是说空分类的 URL 在站内已无入口、内容又与 /portal/products 完全相同。
    // 把它们留在 sitemap 里 = 主动向搜索引擎广告一批
    // 「孤儿 + 重复内容」URL，稀释整站的抓取配额与质量分。
    //
    // 后台仍列全部分类（运营要能看到才能往里加商品），这里只影响 sitemap。
    const categories = await ProductCategory.findAll({
      attributes: [
        'id',
        'name',
        'updated_at',
        [Product.sequelize.literal(
          '(SELECT COUNT(*) FROM products p WHERE p.category_id = "ProductCategory"."id" AND p.status = \'active\' AND p.deleted_at IS NULL)'
        ), 'product_count']
      ],
      order: [['sort_order', 'ASC'], ['id', 'ASC']],
      limit: 1000,
      raw: true
    })
    for (const c of categories) {
      if (Number(c.product_count) === 0) continue
      entries.push(urlEntry({
        loc: `${SITE_URL}/portal/products?category=${c.id}`,
        changefreq: 'weekly',
        priority: '0.6'
      }))
    }

    // 5) 商品详情
    const products = await Product.findAll({
      where: {
        status: 'active',
        stock: { [Op.gt]: 0 }
      },
      attributes: ['id', 'updated_at'],
      order: [['updated_at', 'DESC']],
      limit: SITEMAP_LIMIT,
      raw: true
    })
    for (const p of products) {
      entries.push(urlEntry({
        loc: `${SITE_URL}/portal/products/${p.id}`,
        lastmod: p.updated_at ? new Date(p.updated_at).toISOString() : null,
        changefreq: 'weekly',
        priority: '0.8'
      }))
    }

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.join('\n')}
</urlset>
`
    sitemapCache = { value: xml, expiresAt: Date.now() + SITEMAP_CACHE_MS }
    res.setHeader('Content-Type', 'application/xml; charset=utf-8')
    res.setHeader('Cache-Control', 'public, max-age=3600')
    res.setHeader('X-Sitemap-Cache', 'MISS')
    return res.send(xml)
  } catch (error) {
    logger.error('生成 sitemap 失败', { err: error?.message })
    return res.status(500).send('sitemap generation failed')
  }
})

/**
 * robots.txt
 *
 * 明确声明：门户可抓取，后台与合作方门户禁止抓取。
 * （它们虽然已经有 noindex meta，但 robots 里再声明一次是双保险。）
 */
router.get('/robots.txt', (req, res) => {
  const body = [
    'User-agent: *',
    'Allow: /portal/',
    'Disallow: /admin/',
    'Disallow: /partner/',
    'Disallow: /api/',
    '',
    `Sitemap: ${SITE_URL}/sitemap.xml`,
    ''
  ].join('\n')
  res.setHeader('Content-Type', 'text/plain; charset=utf-8')
  res.setHeader('Cache-Control', 'public, max-age=86400')
  return res.send(body)
})

export default router
