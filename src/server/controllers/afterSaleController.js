import { Op } from 'sequelize'
import sequelize from '../config/database.js'
import AfterSale from '../models/AfterSale.js'
import Order from '../models/Order.js'
import OrderItem from '../models/OrderItem.js'
import PointTransaction from '../models/PointTransaction.js'
import UserPointBalance from '../models/UserPointBalance.js'
import { restoreOrderResources } from './orderController.js'
import { logger } from '../utils/logger.js'
import { parseId } from '../utils/params.js'
import { withDeadlockRetry } from '../utils/dbRetry.js'
import { httpError } from '../utils/httpError.js'
import { resolvePagination } from '../utils/pagination.js'
import { notifyUser } from '../services/notificationService.js'
import { sendAfterSaleReviewedSms, getBusinessSmsPolicy, SMS_EVENTS } from '../services/smsService.js'

const REQUESTABLE_STATUSES = ['paid', 'shipping', 'shipped', 'delivered', 'completed']

async function assertNoActiveAfterSale (orderId, transaction) {
  const existing = await AfterSale.findOne({
    where: { order_id: orderId, status: { [Op.in]: ['pending', 'approved'] } },
    transaction,
    lock: transaction.LOCK.UPDATE
  })
  if (existing) {
    const err = new Error('该订单已有进行中的售后申请，请勿重复提交')
    err.status = 400
    throw err
  }
}

async function assertPointsCanBeRevoked (order, transaction) {
  const earnTxs = await PointTransaction.findAll({
    where: { order_id: order.id, type: 'earn_purchase' },
    transaction
  })
  const totalEarned = earnTxs.reduce((sum, tx) => sum + Math.abs(Number(tx.delta) || 0), 0)
  if (totalEarned <= 0) return
  const balanceRow = await UserPointBalance.findOne({
    where: { user_id: order.user_id },
    transaction
    // 不在此提前 FOR UPDATE 锁余额行：下面 restoreOrderResources 会按
    // Product → UserCoupon → UserPointBalance 全局顺序加锁并复核。
  })
  const balance = Number(balanceRow?.balance) || 0
  if (balance < totalEarned) {
    const err = new Error(`该订单获得的 ${totalEarned} 积分已被使用（当前余额 ${balance}），请先归还相关积分兑换订单`)
    err.status = 400
    throw err
  }
}


class AfterSaleController {
  static async create (req, res) {
    const userId = req.user?.userId
    const orderId = parseId(req.params.id)
    const { type, reason } = req.body || {}
    // 参数校验放在事务之前（与 review 一致）：避免事务内提前 return 不 rollback 造成连接泄漏
    if (!orderId) {
      return res.status(400).json({ success: false, message: '无效的订单 ID' })
    }
    if (!userId) {
      return res.status(401).json({ success: false, message: '请先登录' })
    }
    if (!['refund', 'return'].includes(type)) {
      return res.status(400).json({ success: false, message: '售后类型必须为 refund 或 return' })
    }
    if (!reason || String(reason).trim().length < 2 || String(reason).length > 500) {
      return res.status(400).json({ success: false, message: '请填写 2-500 字的售后原因' })
    }

    try {
      /**
       * 套 withDeadlockRetry（第 44 轮）：申请售后会锁**订单行**，
       * 而订单取消/删除/超时清扫也锁同一行 —— 两条路径交叉时可能死锁（40P01）。
       * 原来这里没有重试，死锁直接变成 500「提交售后申请失败」，
       * 用户看到的是"系统错误"，重试一次其实就好了。
       */
      const row = await withDeadlockRetry(async () => {
        const transaction = await sequelize.transaction()
        try {
          const order = await Order.findOne({
            where: { id: orderId, user_id: userId },
            transaction,
            lock: transaction.LOCK.UPDATE
          })
          if (!order) {
            throw httpError(404, '订单不存在')
          }
          if (!REQUESTABLE_STATUSES.includes(order.status)) {
            throw httpError(400, `当前订单状态 ${order.status} 不支持申请售后`)
          }

          await assertNoActiveAfterSale(order.id, transaction)
          const created = await AfterSale.create({
            order_id: order.id,
            user_id: userId,
            type,
            reason: String(reason).trim(),
            status: 'pending'
          }, { transaction })
          await transaction.commit()
          return created
        } catch (e) {
          await transaction.rollback().catch(() => {})
          throw e
        }
      })
      return res.status(201).json({ success: true, message: '售后申请已提交', data: row })
    } catch (error) {
      if (error.status) return res.status(error.status).json({ success: false, message: error.message })
      logger.error('创建售后申请失败', { err: error?.message, stack: error?.stack })
      return res.status(500).json({ success: false, message: '提交售后申请失败', code: 'INTERNAL_SERVER_ERROR' })
    }
  }

  static async listMine (req, res) {
    try {
      const userId = req.user?.userId
      if (!userId) return res.status(401).json({ success: false, message: '请先登录' })
      const rows = await AfterSale.findAll({
        where: { user_id: userId },
        include: [{ model: Order, as: 'order', attributes: ['id', 'order_no', 'status'] }],
        order: [['created_at', 'DESC']],
        // 第 49 轮：原来**没有 limit** —— 售后记录会随时间无限增长，
        // 一个老客户的列表把所有记录都查出来。留最近 200 条足够（更早的可找客服）。
        limit: 200
      })
      return res.json({ success: true, data: rows })
    } catch (error) {
      logger.error('读取售后列表失败', { err: error?.message, stack: error?.stack })
      return res.status(500).json({ success: false, message: '读取售后列表失败', code: 'INTERNAL_SERVER_ERROR' })
    }
  }

  static async listAdmin (req, res) {
    try {
      const status = req.query.status
      const where = status ? { status } : {}
      const { page, pageSize, limit, offset } = resolvePagination(req.query)
      const { count, rows } = await AfterSale.findAndCountAll({
        where,
        include: [{ model: Order, as: 'order', attributes: ['id', 'order_no', 'status'] }],
        order: [['created_at', 'DESC'], ['id', 'DESC']],
        limit,
        offset,
        distinct: true
      })
      return res.json({
        success: true,
        data: rows,
        pagination: {
          total: count,
          page,
          pageSize,
          totalPages: Math.ceil(count / pageSize) || 0
        }
      })
    } catch (error) {
      logger.error('读取售后管理列表失败', { err: error?.message, stack: error?.stack })
      return res.status(500).json({ success: false, message: '读取售后列表失败', code: 'INTERNAL_SERVER_ERROR' })
    }
  }

  static async review (req, res) {
    const id = parseId(req.params.id)
    const { status, admin_note: adminNote = null } = req.body || {}
    // 参数校验放在事务之前：避免事务内提前 return 不 rollback 造成连接泄漏
    if (!id) {
      return res.status(400).json({ success: false, message: '无效的售后单 ID' })
    }
    if (!['approved', 'rejected', 'received'].includes(status)) {
      return res.status(400).json({ success: false, message: '无效的审核状态' })
    }

    try {
      /**
       * 套 withDeadlockRetry：售后审批会同时锁售后单、订单、库存与积分余额，
       * 与订单取消/删除路径存在交叉加锁，死锁（40P01/40001）时重试而不是直接 500。
       */
      const result = await withDeadlockRetry(async () => {
        const transaction = await sequelize.transaction()
        try {
          // 锁序必须与售后申请/删单一致：先 Order 后 AfterSale（不能先锁 AfterSale 再等 Order）
          const preview = await AfterSale.findByPk(id, { transaction, attributes: ['id', 'order_id'] })
          if (!preview) {
            throw httpError(404, '售后申请不存在')
          }
          const order = await Order.findByPk(preview.order_id, { transaction, lock: transaction.LOCK.UPDATE })
          if (!order) {
            throw httpError(404, '关联订单不存在')
          }
          const row = await AfterSale.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE })
          if (!row) {
            throw httpError(404, '售后申请不存在')
          }

          if (status === 'approved') {
            if (row.status !== 'pending') {
              throw httpError(400, '当前售后申请不允许再次审核')
            }
            /**
         * 订单已被取消过（此前已回补过库存/积分）→ 拒绝再次回补，
         * 否则「取消 + 售后审批」叠加会造成库存虚增、积分被扣两次。
         * restoreOrderResources 内部还有 cancelled 幂等护栏，这里是更早的显式拦截。
         */
            if (order.status === 'cancelled') {
              throw httpError(400, '该订单已取消，无法再通过售后审批回补资源')
            }
            if (row.type === 'refund') {
              await assertPointsCanBeRevoked(order, transaction)
              order.items = await OrderItem.findAll({ where: { order_id: order.id }, transaction })
              /**
           * ⚠️ 「仅退款」**不回补库存**。
           *
           * refund 的语义是"客户不退货、只退钱"（退货是 return，走确认收货那条路）。
           * 之前这里调的是完整的 restoreOrderResources → **库存也加回去了** →
           * 客户手里还拿着那件货，库存却凭空多出一件 → **同一件实物能被再卖一次**。
           *
           * 积分与抵扣券照常收回（订单确实没成交，钱要退、券要还），
           * 只有库存不动。
           */
              await restoreOrderResources(order, transaction, { restoreStock: false })
              order.status = 'cancelled'
              await order.save({ transaction })
            }
          } else if (status === 'received') {
            if (row.status !== 'approved' || row.type !== 'return') {
              throw httpError(400, '只有已同意的退货申请才能确认收货')
            }
            if (order.status === 'cancelled') {
              throw httpError(400, '该订单已取消，无法再确认收货回补资源')
            }
            await assertPointsCanBeRevoked(order, transaction)
            order.items = await OrderItem.findAll({ where: { order_id: order.id }, transaction })
            await restoreOrderResources(order, transaction)
            order.status = 'cancelled'
            await order.save({ transaction })
          } else if (status === 'rejected' && row.status !== 'pending') {
            throw httpError(400, '当前售后申请不允许拒绝')
          }

          row.status = status
          row.admin_note = adminNote != null ? String(adminNote).slice(0, 500) : null
          await row.save({ transaction })
          await transaction.commit()
          return row
        } catch (e) {
          await transaction.rollback().catch(() => {})
          throw e
        }
      })
      /**
       * 站内通知（第 54 轮）：售后结论用户**必须知道**。
       *
       * 原来只有运营看得到"已通过/已驳回"，用户只能反复刷"我的售后" ——
       * 被驳回了还在等，以为系统没处理。
       */
      await notifyAfterSaleReviewed(result, status)

      /**
       * 短信通知（第 55 轮）：售后结论**必须**通知用户 ——
       * 用户提了申请，除了站内信，更需要一条即时短信
       * （"被驳回了"这种结论，站内信要刷新才看到）。
       */
      await notifyAfterSaleReviewedSms(result, status)

      return res.json({ success: true, message: '售后状态已更新', data: result })
    } catch (error) {
      // 事务在 withDeadlockRetry 内层已 rollback，这里不能再引用
      if (error.status) return res.status(error.status).json({ success: false, message: error.message })
      logger.error('审核售后申请失败', { err: error?.message, stack: error?.stack })
      return res.status(500).json({ success: false, message: '审核售后申请失败', code: 'INTERNAL_SERVER_ERROR' })
    }
  }
}

AfterSale.belongsTo(Order, { foreignKey: 'order_id', as: 'order' })
Order.hasMany(AfterSale, { foreignKey: 'order_id', as: 'afterSales' })

/**
 * 售后审核结论 → 短信（第 55 轮）
 *
 * 失败不影响业务（sendSms 内部吞异常并留痕）。
 */
async function notifyAfterSaleReviewedSms (afterSale, status) {
  try {
    const { enabled, events } = await getBusinessSmsPolicy()
    if (!enabled || !events.includes(SMS_EVENTS.AFTER_SALE_REVIEWED)) return

    const order = afterSale?.order_id
      ? await Order.findByPk(afterSale.order_id, {
        attributes: ['id', 'order_no', 'contact_phone'],
        paranoid: false
      })
      : null
    if (!order || !order.contact_phone) return

    await sendAfterSaleReviewedSms({
      phone: order.contact_phone,
      orderNo: order.order_no,
      status,
      // dedupeKey = 售后单 id：同一订单的两条售后申请是**两件事**，
      // 冷却不该把第二条挡掉。
      dedupeKey: String(afterSale?.id || '')
    })
  } catch (error) {
    logger.error('发售后结论短信失败（不影响业务）', { afterSaleId: afterSale?.id, err: error?.message })
  }
}

/**
 * 售后审核结论 → 站内通知（第 54 轮）
 *
 * best-effort：失败不影响审核结果（审核已经提交了）。
 */
async function notifyAfterSaleReviewed (afterSale, status) {
  try {
    if (!afterSale?.user_id) return
    await notifyUser({
      userId: afterSale.user_id,
      type: 'after_sale',
      data: {
        after_sale_id: afterSale.id,
        order_id: afterSale.order_id,
        status,
        type: afterSale.type || null
      },
      link: afterSale.order_id ? `/orders/${afterSale.order_id}` : null
    })
  } catch (error) {
    logger.error('发售后审核通知失败（不影响业务）', { afterSaleId: afterSale?.id, err: error?.message })
  }
}

export default AfterSaleController
