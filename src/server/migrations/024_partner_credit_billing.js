/**
 * 024_partner_credit_billing —— 合作方授信额度与账期字段
 *
 * 为 B2B 合作方（partners）增加：
 *   - credit_limit: 授信额度（THB），默认 0（仅现结）
 *   - credit_used: 已用授信额度（THB），默认 0
 *   - billing_cycle_days: 账期天数，默认 0（现结）
 *
 * 幂等可回滚。
 */
export default {
  name: '024_partner_credit_billing',
  async up (queryInterface, sequelize) {
    await sequelize.query(`
      ALTER TABLE partners
        ADD COLUMN IF NOT EXISTS credit_limit DECIMAL(12, 2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS credit_used DECIMAL(12, 2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS billing_cycle_days INTEGER NOT NULL DEFAULT 0
    `)
    console.log('✅ partners 已补齐 credit_limit / credit_used / billing_cycle_days 字段')
  },
  async down (queryInterface, sequelize) {
    await sequelize.query(`
      ALTER TABLE partners
        DROP COLUMN IF EXISTS billing_cycle_days,
        DROP COLUMN IF EXISTS credit_used,
        DROP COLUMN IF EXISTS credit_limit
    `)
  }
}
