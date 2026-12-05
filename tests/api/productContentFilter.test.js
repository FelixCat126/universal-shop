/**
 * 商品"内容完整度"筛选（第 60 轮 · 操作便利性）
 * ================================================
 *
 * ## 为什么要有这个筛选
 *
 * 第 54 轮给每行加了「缺泰文名 / 缺描述」标记，运营一眼能看出商品缺什么。
 * 但**标记只是提示** —— 运营真正要干的是"把缺内容的商品补齐"，
 * 而生产上 18 个商品**全部**缺泰文名、17 个缺描述。
 *
 * 没有筛选时，运营只能一页一页（20 条）翻着看，
 * 而且"哪些还缺"要靠眼睛一行行扫 —— 补到一半就不知道还剩几个。
 *
 * 所以筛选必须放在**服务端**：前端过滤只能筛当前这一页。
 *
 * ## 用例
 *
 *   CF-1 缺泰文名的商品能被筛出来（且不包含完整的商品）
 *   CF-2 缺描述的商品能被筛出来
 *   CF-3 公开接口**不接受**这个参数（普通用户不能用来翻数据）
 */
import { describe, it, expect, beforeEach } from 'vitest'
import request from 'supertest'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestDataFactory } from '../factories/index.js'
import { TestHelpers } from '../helpers/test-helpers.js'

const models = () => TestDatabase.getSequelize().models

describe('商品内容完整度筛选', () => {
  let adminToken

  beforeEach(async () => {
    await TestDatabase.clearAllData()
    const admin = await TestHelpers.createAdminUser({ role: 'admin' })
    adminToken = TestHelpers.generateAdminToken(admin)
  })

  it('CF-1 缺泰文名的商品能被筛出来（且不含完整商品）', async () => {
    const { Product } = models()
    await Product.create(TestDataFactory.createProduct({
      name: 'CF-1 缺泰文名', name_th: null, description: '有描述', status: 'active'
    }))
    await Product.create(TestDataFactory.createProduct({
      name: 'CF-1 有泰文名', name_th: 'มีชื่อไทย', description: '有描述', status: 'active'
    }))
    await Product.create(TestDataFactory.createProduct({
      name: 'CF-1 泰文名是空串', name_th: '', description: '有描述', status: 'active'
    }))

    const res = await request(app)
      .get('/api/products?content=missing_name_th&page=1&pageSize=20')
      .set('Authorization', `Bearer ${adminToken}`)
    expect(res.status).toBe(200)

    const names = res.body.data.products.map(p => p.name).sort()
    expect(names, '缺泰文名的（含空串）应被筛出来，完整的不能出现').toEqual([
      'CF-1 泰文名是空串',
      'CF-1 缺泰文名'
    ])
  })

  it('CF-2 缺描述的商品能被筛出来', async () => {
    const { Product } = models()
    await Product.create(TestDataFactory.createProduct({
      name: 'CF-2 缺描述', description: null, status: 'active'
    }))
    await Product.create(TestDataFactory.createProduct({
      name: 'CF-2 有描述', description: '写好了', status: 'active'
    }))

    const res = await request(app)
      .get('/api/products?content=missing_description&page=1&pageSize=20')
      .set('Authorization', `Bearer ${adminToken}`)
    expect(res.status).toBe(200)

    const names = res.body.data.products.map(p => p.name)
    expect(names).toContain('CF-2 缺描述')
    expect(names).not.toContain('CF-2 有描述')
  })

  it('CF-3 公开接口不接受这个筛选参数', async () => {
    const { Product } = models()
    await Product.create(TestDataFactory.createProduct({
      name: 'CF-3 有泰文名', name_th: 'มีชื่อไทย', description: '有描述', status: 'active'
    }))
    await Product.create(TestDataFactory.createProduct({
      name: 'CF-3 缺泰文名', name_th: null, description: '有描述', status: 'active'
    }))

    const res = await request(app).get('/api/products?content=missing_name_th&page=1&pageSize=20')
    expect(res.status).toBe(200)
    const names = res.body.data.products.map(p => p.name)
    expect(names.length, '公开接口不该按内容完整度筛选（那是运营视角）').toBe(2)
  })

  /**
   * 第 82 轮：多语言描述也能筛（与汇总条上新增的两个数字配套）。
   */
  it('CF-4 多语言描述筛选（missing_description_th / missing_description_en）', async () => {
    const { Product } = models()
    await Product.create(TestDataFactory.createProduct({
      name: 'CF-4 缺泰文描述', description_th: null, description_en: 'EN', status: 'active'
    }))
    await Product.create(TestDataFactory.createProduct({
      name: 'CF-4 泰文描述空串', description_th: '', description_en: 'EN', status: 'active'
    }))
    await Product.create(TestDataFactory.createProduct({
      name: 'CF-4 齐全', description_th: 'คำอธิบาย', description_en: 'EN', status: 'active'
    }))
    await Product.create(TestDataFactory.createProduct({
      name: 'CF-4 缺英文描述', description_th: 'คำอธิบาย', description_en: null, status: 'active'
    }))

    const names = async (content) => {
      const res = await request(app)
        .get(`/api/products?content=${content}&page=1&pageSize=50`)
        .set('Authorization', `Bearer ${adminToken}`)
      expect(res.status).toBe(200)
      return res.body.data.products.map(p => p.name).sort()
    }

    expect(await names('missing_description_th'), '缺泰文描述 = 没有值 + 空串').toEqual([
      'CF-4 泰文描述空串',
      'CF-4 缺泰文描述'
    ])
    expect(await names('missing_description_en')).toEqual(['CF-4 缺英文描述'])
  })

  /**
   * 第 82 轮修的 bug：关键词搜索与内容完整度筛选**都**往 `where[Op.or]` 赋值，
   * 后写的把先写的整个替换掉 → 运营搜了关键词再点「缺泰文名」，
   * 关键词被**静默吞掉**（不报错、不提示，列表变成"所有缺泰文名的商品"）。
   *
   * 两个条件语义上是"且"：搜这个词 **且** 缺这项内容。
   */
  it('CF-5 关键词 + 内容筛选同时生效（两者是"且"）', async () => {
    const { Product } = models()
    await Product.create(TestDataFactory.createProduct({
      name: 'CF-5 MBAR 缺泰文名', name_th: null, alias: 'cf5-a', status: 'active'
    }))
    await Product.create(TestDataFactory.createProduct({
      name: 'CF-5 MBAR 有泰文名', name_th: 'มีชื่อ', alias: 'cf5-b', status: 'active'
    }))
    await Product.create(TestDataFactory.createProduct({
      name: 'CF-5 别的词 缺泰文名', name_th: null, alias: 'cf5-c', status: 'active'
    }))

    const res = await request(app)
      .get('/api/products?content=missing_name_th&name=MBAR&page=1&pageSize=50')
      .set('Authorization', `Bearer ${adminToken}`)
    expect(res.status).toBe(200)

    const names = res.body.data.products.map(p => p.name)
    expect(names, '只应留下「MBAR 且缺泰文名」的那一条').toEqual(['CF-5 MBAR 缺泰文名'])
  })

  it('CF-6 不认识的内容筛选取值被忽略（不拼出查不到东西的条件）', async () => {
    const { Product } = models()
    await Product.create(TestDataFactory.createProduct({ name: 'CF-6 甲', status: 'active' }))
    await Product.create(TestDataFactory.createProduct({ name: 'CF-6 乙', status: 'active' }))

    const res = await request(app)
      .get('/api/products?content=not_a_real_filter&page=1&pageSize=50')
      .set('Authorization', `Bearer ${adminToken}`)
    expect(res.status).toBe(200)
    expect(res.body.data.products.length, '乱敲的值不该把结果筛成空').toBe(2)
  })
})
