import { Op } from 'sequelize'
import sequelize from '../config/database.js'
import User from '../models/User.js'
import Order from '../models/Order.js'
import Cart from '../models/Cart.js'
import Address from '../models/Address.js'
import UserCoupon from '../models/UserCoupon.js'
import Notification from '../models/Notification.js'
import UserPointBalance from '../models/UserPointBalance.js'
import PointTransaction from '../models/PointTransaction.js'
import { logger } from '../utils/logger.js'
import { withDeadlockRetry } from '../utils/dbRetry.js'

/**
 * 清理长期未下单的游客空账号（must_reset_password=true 且从未下单）。
 * 默认只清理 7 天前的账号，每批最多 500 个，避免误删近期真实用户。
 *
 * 同事务边界（TS-6 实测复现过的坑）：
 * 游客下单会自动建 Address，注册礼/领取也会产生 UserCoupon。一旦这些账号唯一订单
 * 被超时清扫物理删掉，就出现“0 订单但有地址/券”。生产库 addresses / user_coupons
 * 外键是 NO ACTION，原实现只删 Cart 就删 User → 必报 FK 23503 → 回滚跳过，
 * 这种账号永远堆在候选集前面，攒满 500 个后堵住全部后续清理。
 *
 * 现在：锁用户行 → 复查订单为 0 且无已使用券 → 同事务清子表（含无外键的 notifications）
 * 再删用户；任何失败只回滚本行并记录日志，下一行继续。
 */
export async function cleanupAbandonedGuestAccounts ({ olderThanDays = 7, batchSize = 500 } = {}) {
  const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000)
  const candidates = await User.findAll({
    where: {
      must_reset_password: true,
      created_at: { [Op.lt]: cutoff }
    },
    attributes: ['id'],
    order: [['created_at', 'ASC'], ['id', 'ASC']],
    limit: batchSize
  })

  let deleted = 0
  for (const candidate of candidates) {
    try {
      const didDelete = await withDeadlockRetry(async () => {
        const transaction = await sequelize.transaction()
        try {
          // 锁用户行防止清理期间状态变化，再复核最新状态
          const user = await User.findByPk(candidate.id, {
            transaction,
            lock: transaction.LOCK.UPDATE
          })
          if (!user || !user.must_reset_password) {
            await transaction.rollback()
            return false
          }
          const orderCount = await Order.count({
            where: { user_id: user.id },
            paranoid: false,
            transaction
          })
          if (orderCount > 0) {
            await transaction.rollback()
            return false
          }
          // 有“已使用”券说明存在过消费事实（可能是线下/已清订单），不把它当纯空壳删掉
          const usedCouponCount = await UserCoupon.count({
            where: { user_id: user.id, status: 'used' },
            transaction
          })
          if (usedCouponCount > 0) {
            await transaction.rollback()
            return false
          }
          // 仍有正积分资产（如管理员补偿的积分）绝不能当空壳删掉
          const balanceRow = await UserPointBalance.findOne({ where: { user_id: user.id }, transaction })
          if (balanceRow && Number(balanceRow.balance) > 0) {
            await transaction.rollback()
            return false
          }

          await Cart.destroy({ where: { user_id: user.id }, transaction })
          await Address.destroy({ where: { user_id: user.id }, transaction })
          await UserCoupon.destroy({ where: { user_id: user.id }, transaction })
          await Notification.destroy({ where: { user_id: user.id }, transaction })
          // 0 余额行在 sequelize.sync 库（外键 NO ACTION）会拦住删用户；显式同事务清掉
          await PointTransaction.destroy({ where: { user_id: user.id }, transaction })
          await UserPointBalance.destroy({ where: { user_id: user.id }, transaction })
          await User.destroy({ where: { id: user.id }, transaction })
          await transaction.commit()
          return true
        } catch (err) {
          await transaction.rollback().catch(() => {})
          throw err
        }
      })
      if (didDelete) deleted++
    } catch (err) {
      // 单条失败不影响本批其它账号
      logger.warn('清理游客空账号失败（已跳过）', { userId: candidate.id, err: err?.message })
    }
  }
  return deleted
}

export function startGuestAccountCleanup () {
  if (process.env.NODE_ENV === 'test') return null
  const intervalMs = Number(process.env.GUEST_ACCOUNT_CLEANUP_INTERVAL_MS || 24 * 60 * 60 * 1000)
  let running = false
  const timer = setInterval(() => {
    if (running) return
    running = true
    cleanupAbandonedGuestAccounts()
      .catch((err) => {
        logger.error('游客空账号清理任务失败', { err: err?.message, stack: err?.stack })
      })
      .finally(() => {
        running = false
      })
  }, intervalMs)
  if (typeof timer.unref === 'function') timer.unref()
  return timer
}
