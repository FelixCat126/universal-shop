/**
 * 仪表盘查询条数护栏 —— 防止"每个数字一条 count"的写法回潮
 *
 * ## 背景
 *
 * 优化前，总览数据方法发 **10 条查询**：总数、营收、总用户、活跃用户、今日统计、
 * 待办四个数各一条 —— 其中 orders 表被**全表扫了 5 遍**。
 *
 * 这些数字可以用一条查询里的多个 FILTER 聚合一次算出来（口径完全不变），
 * 优化后是 **6 条查询**（含一次读时区配置），orders 表只扫 3 遍。
 *
 * ## 为什么用查询条数当护栏
 *
 * 数字对不对有别的用例断言；这里守的是**形状**：
 * "又多写了一条 count" 是最容易犯、也最容易被忽略的性能退化。
 * 阈值留了余量（≤8），但不允许悄悄回到"每个数字一条"。
 *
 *   DQ-1 总览数据方法的查询条数不超过 8
 *   DQ-2 待发货/待支付使用带 WHERE 的索引 count，数值口径不变
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { TestDatabase } from '../setup/test-database.js'
import { sequelize } from '@server/models/index.js'
import StatisticsController from '@server/controllers/statisticsController.js'
import { TestDataFactory } from '../factories/index.js'

beforeEach(async () => {
  await TestDatabase.clearAllData()
})

describe('仪表盘查询条数', () => {
  it('DQ-1 总览数据方法的查询条数不超过 8', async () => {
    const orig = sequelize.query.bind(sequelize)
    let count = 0
    sequelize.query = (...args) => { count++; return orig(...args) }
    try {
      await StatisticsController.getOverviewStatsData()
    } finally {
      sequelize.query = orig
    }
    expect(
      count,
      `总览数据方法发了 ${count} 条查询（上限 8）—— 查询预算被突破`
    ).toBeLessThanOrEqual(8)
  })

  it('DQ-2 待办订单使用 WHERE count，paid+shipping 与 pending 数值保持原口径', async () => {
    const { Order, User } = TestDatabase.getSequelize().models
    const user = await User.create(await TestDataFactory.createUser())
    for (const status of ['paid', 'shipping', 'pending', 'pending', 'completed', 'cancelled']) {
      await Order.create(await TestDataFactory.createOrder(user.id, { status }))
    }

    const queries = []
    const orig = sequelize.query.bind(sequelize)
    sequelize.query = (sql, ...args) => {
      queries.push(String(sql))
      return orig(sql, ...args)
    }

    let data
    try {
      data = await StatisticsController.getOverviewStatsData()
    } finally {
      sequelize.query = orig
    }

    const orderCounts = queries.filter(sql =>
      /^SELECT count\(\*\)/i.test(sql) && /FROM .*"orders"/i.test(sql)
    )
    expect(orderCounts, '待发货与待支付应各发一条 count').toHaveLength(2)
    expect(orderCounts.some(sql =>
      /WHERE/i.test(sql) && /\bstatus"?\s+IN\s*\('paid', 'shipping'\)/i.test(sql)
    ), '待发货必须带 status IN (paid, shipping) WHERE 条件').toBe(true)
    expect(orderCounts.some(sql =>
      /WHERE/i.test(sql) && /\bstatus"?\s*=\s*'pending'/i.test(sql)
    ), '待支付必须带 status = pending WHERE 条件').toBe(true)
    expect(orderCounts.some(sql => /COUNT\(\*\)\s+FILTER/i.test(sql)),
      '待办订单不能再回退成全表 FILTER 聚合').toBe(false)

    expect(data.pendingShipment).toBe(2)
    expect(data.pendingPayment).toBe(2)
  })
})
