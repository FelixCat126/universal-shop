/**
 * 内容完整度汇总的精度（第 67 轮）
 * ================================
 *
 * ## 为什么要把"缺"拆细
 *
 * 之前汇总只有一个数：「缺泰文名 17」。但"缺"其实是两种：
 *
 * | 情况 | 数据 | 运营该怎么改 |
 * |---|---|---|
 * | **连这一列都没有**（NULL） | CSV 导入时根本没这一列 | 补写 |
 * | **有这一列但是空的**（''） | 列在、值是空 | 补写，**或者清掉**（免得看着像填过） |
 *
 * 两者的修法不一样，合成一个数就分不清了。
 *
 * ## 用例
 *
 *   CP-1 汇总分别给出"缺（两者之和）"与"空串"
 *   CP-2 精确筛选：无值 / 空串 分得开
 */
import { describe, it, expect, beforeEach } from 'vitest'
import request from 'supertest'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestDataFactory } from '../factories/index.js'
import { TestHelpers } from '../helpers/test-helpers.js'

const models = () => TestDatabase.getSequelize().models

describe('内容完整度汇总的精度', () => {
  let token

  beforeEach(async () => {
    await TestDatabase.clearAllData()
    const admin = await TestHelpers.createAdminUser({ role: 'admin' })
    token = TestHelpers.generateAdminToken(admin)
  })

  it('CP-1 汇总分别给出"缺"与"空串"', async () => {
    const { Product } = models()
    // 数量**故意不对称**（2 个没有值 / 3 个空串）——
    // 对称的话（1:1）两种口径算出来的数一样，断言就分不出是哪一种了。
    await Product.create(TestDataFactory.createProduct({ name: 'CP-1 无泰文名1', name_th: null, description: '有描述' }))
    await Product.create(TestDataFactory.createProduct({ name: 'CP-1 无泰文名2', name_th: null, description: '有描述' }))
    await Product.create(TestDataFactory.createProduct({ name: 'CP-1 空串泰文名1', name_th: '', description: '有描述' }))
    await Product.create(TestDataFactory.createProduct({ name: 'CP-1 空串泰文名2', name_th: '', description: '有描述' }))
    await Product.create(TestDataFactory.createProduct({ name: 'CP-1 空串泰文名3', name_th: '', description: '有描述' }))
    await Product.create(TestDataFactory.createProduct({ name: 'CP-1 都齐了', name_th: 'มีชื่อ', description: '有描述' }))

    const res = await request(app)
      .get('/api/products/content-summary')
      .set('Authorization', `Bearer ${token}`)
    expect(res.status).toBe(200)
    const d = res.body.data

    expect(d.total).toBe(6)
    expect(d.missingNameTh, '缺泰文名 = 没有值 2 + 空串 3 = 5').toBe(5)
    expect(d.blankNameTh, '其中空串 = 3（不能把"没有值"算进来）').toBe(3)
    expect(d.missingDescription).toBe(0)
    expect(d.blankDescription).toBe(0)
  })

  it('CP-2 精确筛选：无值 / 空串分得开', async () => {
    const { Product } = models()
    const noValue = await Product.create(TestDataFactory.createProduct({ name: 'CP-2 无值', name_th: null, description: '有描述' }))
    const blank = await Product.create(TestDataFactory.createProduct({ name: 'CP-2 空串', name_th: '', description: '有描述' }))
    await Product.create(TestDataFactory.createProduct({ name: 'CP-2 完整', name_th: 'มีชื่อ', description: '有描述' }))

    const list = async (content) => {
      const res = await request(app)
        .get(`/api/products?content=${content}&page=1&pageSize=50`)
        .set('Authorization', `Bearer ${token}`)
      expect(res.status).toBe(200)
      return res.body.data.products.map(p => p.id).sort((a, b) => a - b)
    }

    expect(await list('no_name_th'), 'no_name_th 只应命中 NULL 的那条').toEqual([noValue.id])
    expect(await list('blank_name_th'), 'blank_name_th 只应命中空串那条').toEqual([blank.id])
    expect(await list('missing_name_th'), 'missing_name_th 命中两者').toEqual([noValue.id, blank.id].sort((a, b) => a - b))
  })
})
