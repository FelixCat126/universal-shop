/**
 * 025_payment_reconciliation_snapshot_text
 *
 * payment_reconciliation_records 是订单/合作方订单的“快照副本”。
 * 源表 orders.delivery_address / notes 与 partner_orders.delivery_address / notes 都是 TEXT，
 * 而 017 建表时把台账写成了 VARCHAR(500)。
 *
 * 后果（TS-1 / TS-2 实测复现）：合作方 delivery_address 由“收件人电话 / 省市区邮编 / detail”
 * 三行拼接，或历史零售地址 full_address 超过 500 字符时，超时清扫写台账触发 PG 22001，
 * 按同事务设计回滚 → 订单永远清不掉、库存永久不释放、每 60 秒报错一次。
 *
 * 本迁移把快照列放宽为 TEXT，完整保留原始单据内容、不做截断。
 */
export default {
  name: '025_payment_reconciliation_snapshot_text',
  async up (queryInterface, sequelize) {
    await sequelize.query(`
      ALTER TABLE payment_reconciliation_records
        ALTER COLUMN delivery_address TYPE TEXT,
        ALTER COLUMN notes TYPE TEXT
    `)
  },
  async down (queryInterface, sequelize) {
    await sequelize.query(`
      ALTER TABLE payment_reconciliation_records
        ALTER COLUMN delivery_address TYPE VARCHAR(500),
        ALTER COLUMN notes TYPE VARCHAR(500)
    `)
  }
}
