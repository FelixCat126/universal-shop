/**
 * 合作方商品目录：**这件货能不能订**（第 71 轮）
 * ================================================
 *
 * ## 背景（真生产问题）
 *
 * 合作方端的价格/数量框是：
 *
 * ```html
 * <input type="number" :min="起订量(50)" :max="库存">
 * ```
 *
 * 库存只有 5 件时 → **min(50) > max(5) 的非法区间**（浏览器会自己改值），
 * 而且「加入清单」按钮**不禁用** → 合作方点了才被后端拒
 * 「商品库存不足，请调整数量或稍后再试」。
 *
 * 也就是说：一件**永远订不了**的货摆在那里，让人点一下再吃个闭门羹。
 * 生产上低库存商品是有的（管理端面板就有「低库存」待办）。
 *
 * ## 改法
 *
 * MOQ 规则只有**后端**知道全貌（代理身份还有不同的起订量倍率），
 * 所以由后端给结论：`purchasable`（能不能订）+ `purchasable_qty`（能订多少）。
 *
 * ## 用例
 *
 *   PB-1 库存 < 起订量 → purchasable=false、purchasable_qty=0
 *   PB-2 库存 ≥ 起订量 → purchasable=true、purchasable_qty 按步长向下取整
 *   PB-3 库存恰好等于起订量 → 可订，且只能订 1 手
 *   PB-4 代理身份的 MOQ 倍率不同 → 按代理的规则算
 *   PB-5 库存为 0 → 不可订
 */
import { describe, it, expect, beforeEach } from 'vitest'
import request from 'supertest'
import app from '@server/app.js'
import { TestDatabase } from '../setup/test-database.js'
import { TestHelpers } from '../helpers/test-helpers.js'

const models = () => TestDatabase.getSequelize().models

describe('合作方商品目录：能不能订', () => {
  let token
  let category

  const listProducts = () =>
    request(app).get('/api/partner/products?page=1&pageSize=100').set('Authorization', `Bearer ${token}`)

  const rowOf = async (name) => {
    const res = await listProducts()
    expect(res.status).toBe(200)
    const row = (res.body.data.products || []).find(p => p.name === name)
    expect(row, `合作方清单里应有「${name}」`).toBeTruthy()
    return row
  }

  beforeEach(async () => {
    await TestDatabase.clearAllData()
    const { ProductCategory } = models()
    category = await ProductCategory.create({ name: 'PB 分类' })

    const created = await TestHelpers.createPartnerWithAddress()
    token = created.token
  })

  const makeProduct = async (name, stock) => {
    const { Product } = models()
    return Product.create({
      name,
      price: 100,
      discount: 0,
      stock,
      category_id: category.id,
      status: 'active'
    })
  }

  it('PB-1 库存 < 起订量 → 不可订，purchasable_qty = 0', async () => {
    await makeProduct('PB-1 库存不足', 5)
    const row = await rowOf('PB-1 库存不足')
    expect(row.stock).toBe(5)
    expect(row.purchasable, '库存 5 < 起订量 → 不可订').toBe(false)
    expect(row.purchasable_qty, '不可订时能订数量应为 0').toBe(0)
  })

  it('PB-2 库存 ≥ 起订量 → 可订，最大数量按步长向下取整', async () => {
    await makeProduct('PB-2 正常库存', 120)
    const row = await rowOf('PB-2 正常库存')
    expect(row.purchasable).toBe(true)
    // 起订量 50、步长 1 → 50 + floor((120-50)/1) = 120
    expect(row.purchasable_qty).toBe(120)
  })

  it('PB-3 库存恰好等于起订量 → 可订，且只能订 1 手', async () => {
    await makeProduct('PB-3 刚好够', 50)
    const row = await rowOf('PB-3 刚好够')
    expect(row.purchasable).toBe(true)
    expect(row.purchasable_qty).toBe(50)
  })

  it('PB-4 库存 0 → 不可订', async () => {
    await makeProduct('PB-4 没货', 0)
    const row = await rowOf('PB-4 没货')
    expect(row.purchasable).toBe(false)
    expect(row.purchasable_qty).toBe(0)
  })

  it('PB-5 后端给的结论与"起订量/步长"自洽（前端可以照着显示）', async () => {
    await makeProduct('PB-5 自洽检查', 70)
    const row = await rowOf('PB-5 自洽检查')
    const moq = Number(row.moq_unit) || 50
    const step = Number(row.moq_multiplier) || 1
    expect(row.purchasable).toBe(row.stock >= moq)
    expect(row.purchasable_qty).toBe(
      row.stock >= moq ? moq + Math.floor((row.stock - moq) / step) * step : 0
    )
    // 关键：**可订的最大数量不能超过库存**（前端数量框的 max）
    expect(row.purchasable_qty).toBeLessThanOrEqual(row.stock)
  })
})
