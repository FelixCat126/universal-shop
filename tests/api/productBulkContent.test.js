/**
 * 批量补泰文名（第 69 轮）
 * =========================
 *
 * ## 为什么需要
 *
 * 生产上 17 个商品缺泰文名 —— 运营要一个个开弹窗填，17 次进出。
 * 批量补泰文名的对话框把它们摆在一起，一次提交。
 *
 * ## 关键边界
 *
 *   - **只改 name_th**（短字段）。描述那种长文本走 CSV 往返。
 *   - **留空不覆盖**：空值不写（免得把已经填好的名字抹掉）。
 *   - **逐条回报**：哪一条没成功要看得见（不静默吞掉）。
 *
 * ## 用例
 *
 *   BC-1 批量补上泰文名 → 每个商品都拿到自己的名字
 *   BC-2 只改 name_th，别的字段（描述/状态/价格）**不动**
 *   BC-3 留空 / 超长 / 不存在的 id → 逐条报错，且**不覆盖**原值
 */
import { describe, it, expect, beforeEach } from 'vitest'
import request from 'supertest'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestDataFactory } from '../factories/index.js'
import { TestHelpers } from '../helpers/test-helpers.js'

const models = () => TestDatabase.getSequelize().models

const bulkContent = (token, items) =>
  request(app)
    .patch('/api/products/bulk-content')
    .set('Authorization', `Bearer ${token}`)
    .send({ items })

describe('批量补泰文名', () => {
  let token

  beforeEach(async () => {
    await TestDatabase.clearAllData()
    const admin = await TestHelpers.createAdminUser({ role: 'admin' })
    token = TestHelpers.generateAdminToken(admin)
  })

  it('BC-1 每个商品拿到自己的泰文名', async () => {
    const { Product } = models()
    const a = await Product.create(TestDataFactory.createProduct({ name: 'BC-1 甲', name_th: null, description: '描述甲' }))
    const b = await Product.create(TestDataFactory.createProduct({ name: 'BC-1 乙', name_th: '', description: '描述乙' }))

    const res = await bulkContent(token, [
      { id: a.id, name_th: 'ชื่อ ก' },
      { id: b.id, name_th: 'ชื่อ ข' }
    ])
    expect(res.status).toBe(200)
    expect(res.body.data.updated.length).toBe(2)
    expect(res.body.data.failed.length).toBe(0)

    const after = await Product.findByPk(a.id)
    const afterB = await Product.findByPk(b.id)
    expect(after.name_th).toBe('ชื่อ ก')
    expect(afterB.name_th).toBe('ชื่อ ข')
  })

  it('BC-2 只改 name_th，别的字段不动', async () => {
    const { Product } = models()
    const p = await Product.create(TestDataFactory.createProduct({
      name: 'BC-2 商品', name_th: null, description: '原描述', price: 88, status: 'active', stock: 7
    }))

    await bulkContent(token, [{ id: p.id, name_th: 'ชื่อใหม่' }])

    const after = await Product.findByPk(p.id)
    expect(after.name_th).toBe('ชื่อใหม่')
    expect(after.description, '描述不能被动').toBe('原描述')
    expect(Number(after.price)).toBe(88)
    expect(after.status).toBe('active')
    expect(after.stock).toBe(7)
  })

  it('BC-3 留空 / 超长 / 不存在的 id → 逐条报错且不覆盖', async () => {
    const { Product } = models()
    const keep = await Product.create(TestDataFactory.createProduct({ name: 'BC-3 保留', name_th: 'เดิม' }))

    const res = await bulkContent(token, [
      { id: keep.id, name_th: '   ' }, // 只有空白 → 不覆盖
      { id: 999999, name_th: 'ไม่มีสินค้า' }, // 不存在
      { id: keep.id, name_th: 'x'.repeat(300) } // 超长
    ])
    expect(res.status).toBe(200)
    expect(res.body.data.updated.length, '三条都不该成功').toBe(0)
    expect(res.body.data.failed.length).toBe(3)

    const after = await Product.findByPk(keep.id)
    expect(after.name_th, '原泰文名不能被空值/超长值覆盖').toBe('เดิม')
  })
})
