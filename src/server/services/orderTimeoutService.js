/**
 * pending 在线支付订单超时清扫：
 * 在线支付单创建即为 pending 且下单时已扣库存；用户超时未完成支付确认时，
 * 由本服务删除订单并回补库存（复用 orderController 取消/删除的同一套 restoreOrderResources）。
 *
 * 合作方单（partner_orders）同样纳入清扫：agent 合作方下单即 pending_payment 且已扣库存，
 * 超时未支付确认时删单回补（合作方单不涉及积分流水，处理比零售简单）。
 * 竞态设计与零售一致：与 confirmPartnerOrderPayment 的条件 UPDATE 互斥 ——
 * 事务内对订单行加 FOR UPDATE 锁并复查仍为 pending_payment 才删除；
 * 确认方 UPDATE 影响 0 行后重读，订单已被清扫删除则 404，不会误报"支付已确认"。
 *
 * 竞态设计（零售）：与 confirmOnlinePayment 的条件 UPDATE 互斥 ——
 * 本服务在事务内对订单行加 FOR UPDATE 锁并复查仍为 pending 才删除；
 * 支付确认若先提交，复查会看到 status 已变，直接跳过；
 * 若清扫先删行，确认的条件 UPDATE 影响 0 行，走幂等分支，不会错发积分。
 *
 * 积分流水：point_transactions.order_id 的 FK 是 ON DELETE SET NULL，
 * 直接删订单会把流水的 order_id 静默置 NULL、审计链断掉；
 * 因此删单前先显式 PointTransaction.destroy 清理该单流水。
 *
 * 支付对账台账（第 51 轮）：删单**之前**在**同一事务**里写一份完整快照到
 * `payment_reconciliation_records`（单号/金额/明细/地址/备注/下单人/时间），
 * 运营据此去银行或收款码流水里逐单核对"这笔钱到底收没收到"。
 *
 * 为什么必须同事务：这里写失败 → 事务回滚 → 订单**不被删**。
 * 宁可订单留着（运营看到"有单没清掉"）也不能出现"钱收了、系统里没这单" ——
 * 那是本服务最坏的一种失败模式。
 *
 * 为什么需要它：本系统**没有支付网关**（静态收款二维码 + 人工点「完成付款」），
 * "钱到账"系统无从知晓，所以"自动对账"做不到自动；
 * 能做的是把单据完整留存下来，交给人工核对。
 */

import { Op } from 'sequelize'
import Order from '../models/Order.js'
import OrderItem from '../models/OrderItem.js'
import OrderPromotion from '../models/OrderPromotion.js'
import PointTransaction from '../models/PointTransaction.js'
import PartnerOrder from '../models/PartnerOrder.js'
import PartnerOrderItem from '../models/PartnerOrderItem.js'
import Product from '../models/Product.js'
import AuditLog from '../models/AuditLog.js'
import PaymentReconciliationRecord from '../models/PaymentReconciliationRecord.js'
import sequelize from '../config/database.js'
import { restoreOrderResources } from '../controllers/orderController.js'
import { withDeadlockRetry } from '../utils/dbRetry.js'
import { logger } from '../utils/logger.js'
import {
  buildRetailItemsSnapshot,
  buildPartnerItemsSnapshot,
  resolveRetailUserLabel,
  resolvePartnerLabel
} from '../utils/reconciliationSnapshot.js'

/** 单次清扫最多处理的订单数，防止积压时一轮扫太久 */
const SWEEP_BATCH_LIMIT = 200

/** 超时时长（分钟）：env ORDER_PENDING_TIMEOUT_MINUTES 可配，默认 10 */
export function getPendingTimeoutMinutes () {
  const n = Number(process.env.ORDER_PENDING_TIMEOUT_MINUTES)
  return Number.isFinite(n) && n > 0 ? n : 10
}

/** 清扫间隔（毫秒）：env ORDER_SWEEP_INTERVAL_MS 可配，默认 60s */
export function getSweepIntervalMs () {
  const n = Number(process.env.ORDER_SWEEP_INTERVAL_MS)
  return Number.isFinite(n) && n > 0 ? n : 60000
}

/**
 * 扫描并清理超时的零售 pending 在线支付订单（删除订单 + 回补库存/积分）。
 * 单条失败仅记日志、不影响其他订单。
 * @returns {Promise<number>} 本次实际清理（删除）的零售订单数
 */
async function sweepRetailPendingOrders (cutoff) {
  const candidates = await Order.findAll({
    where: {
      status: 'pending',
      payment_method: 'online',
      created_at: { [Op.lt]: cutoff }
    },
    attributes: ['id'],
    order: [['created_at', 'ASC'], ['id', 'ASC']],
    limit: SWEEP_BATCH_LIMIT
  })

  let processed = 0
  for (const candidate of candidates) {
    const orderId = candidate.id
    try {
      const done = await withDeadlockRetry(async () => {
        const transaction = await sequelize.transaction()
        try {
          // 行锁读单并复查状态：与支付确认的条件 UPDATE 互斥，防并发竞态
          const order = await Order.findByPk(orderId, {
            transaction,
            lock: transaction.LOCK.UPDATE
          })
          if (!order || order.status !== 'pending' || order.payment_method !== 'online') {
            await transaction.rollback()
            return false
          }

          order.items = await OrderItem.findAll({ where: { order_id: orderId }, transaction })

          /**
           * 写对账台账（第 51 轮）：删单**之前**把完整快照留下来。
           *
           * 为什么必须在删单之前：订单是**物理删除**（未开 paranoid），
           * 删掉之后商品名/单价/地址这些只有订单上才有的快照值**再也回捞不到**。
           *
           * 为什么必须**同事务**：这里写失败 → 事务回滚 → 订单**不被删**。
           * 这样"快照写不进去"永远不会退化成"单子消失、无处回捞" ——
           * 宁可订单留着让运营看到"有单没清掉"，也不能出现"钱收了系统里没这单"。
           *
           * 快照内容：单号/金额/币种/明细（含组合包分摊后的权威行小计）/
           * 地址/备注/下单人脱敏标识/下单时间。
           */
          const userLabel = await resolveRetailUserLabel(order.user_id, transaction)
          const reconciliation = await PaymentReconciliationRecord.create({
            order_type: 'retail',
            order_id: order.id,
            order_no: order.order_no,
            amount: Number(order.total_amount) || 0,
            currency_code: order.currency_code || 'THB',
            total_amount_thb: Number(order.total_amount_thb) || 0,
            items_snapshot: buildRetailItemsSnapshot(order.items),
            contact_name: order.contact_name || null,
            contact_phone: order.contact_phone || null,
            delivery_address: order.delivery_address || null,
            notes: order.notes || null,
            user_id: order.user_id || null,
            user_label: userLabel,
            order_created_at: order.created_at || null,
            swept_at: new Date(),
            reconcile_status: 'pending'
          }, { transaction })

          // 回补库存（pending 在线单未支付：不涉及积分退/收，restore 内部按字段自行跳过）
          await restoreOrderResources(order, transaction)

          /**
           * 删单**之前**先留一条审计（第 47 轮）。
           *
           * 为什么要留：客户扫码付款后如果没点「完成支付」，这单 10 分钟后会被清扫掉
           * —— **钱可能已经到了商户账上，系统里却没有这单**。
           * 之前删得干干净净，运营事后连"有没有过这单"都查不到，
           * 只能去翻银行流水对金额（连订单号都没有）。
           *
           * 现在留一条系统审计（订单号 + 金额 + 下单时间 + 被清时间），
           * 运营在「行为审计」页按事件就能筛出来，与银行流水对得上 ✓
           * （根治还要支付回调/对账，那超出本项目范围）。
           */
          // ⚠️ 直接 create 而不是 AuditLog.record()：record() 另起连接写（不参与本事务），
          // 事务回滚时审计行会残留 → 与实际是否删单对不上。
          await AuditLog.create({
            actor_type: 'system',
            actor_id: null,
            actor_label: 'order-timeout-sweep',
            event: 'order.timeout.swept',
            resource: 'order',
            resource_id: orderId,
            success: true,
            detail: {
              order_no: order.order_no,
              total_amount: Number(order.total_amount) || 0,
              total_amount_thb: Number(order.total_amount_thb) || 0,
              currency_code: order.currency_code || 'THB',
              user_id: order.user_id,
              created_at: order.created_at,
              swept_at: new Date().toISOString(),
              reason: '超时未支付，订单被自动清理',
              // 第 51 轮：串起对账台账那一行（审计 ↔ 台账互相可追）
              reconciliation_id: reconciliation.id
            }
          }, { transaction })

          // 先清积分流水：order_id FK 为 ON DELETE SET NULL，直接删单会断审计链
          await PointTransaction.destroy({ where: { order_id: orderId }, transaction })

          // 清理订单促销快照：order_promotions 无 DB 级联，随单硬删在此显式处理
          await OrderPromotion.destroy({ where: { order_id: orderId }, transaction })

          await OrderItem.destroy({ where: { order_id: orderId }, transaction })
          await order.destroy({ transaction })

          await transaction.commit()
          return true
        } catch (err) {
          await transaction.rollback().catch(() => {})
          throw err
        }
      })
      if (done) processed++
    } catch (err) {
      // 单条失败不影响其他订单
      logger.error('超时订单清扫失败（已跳过该单）', { orderId, err: err?.message, stack: err?.stack })
    }
  }

  if (processed > 0) {
    logger.info('超时 pending 在线支付订单清扫完成', { processed, candidates: candidates.length })
  }
  return processed
}

/**
 * 扫描并清理超时的合作方 pending_payment 订单（删单 + 回补库存）。
 * agent 合作方下单即 pending_payment 且已扣库存；无积分流水，无需 PointTransaction 清理。
 * 单条失败仅记日志、不影响其他订单。
 * @returns {Promise<number>} 本次实际清理（删除）的合作方订单数
 */
async function sweepPartnerPendingPaymentOrders (cutoff) {
  const candidates = await PartnerOrder.findAll({
    where: {
      status: 'pending_payment',
      created_at: { [Op.lt]: cutoff }
    },
    attributes: ['id'],
    order: [['created_at', 'ASC'], ['id', 'ASC']],
    limit: SWEEP_BATCH_LIMIT
  })

  let processed = 0
  for (const candidate of candidates) {
    const orderId = candidate.id
    try {
      const done = await withDeadlockRetry(async () => {
        const transaction = await sequelize.transaction()
        try {
          // 行锁读单并复查状态：与 confirmPartnerOrderPayment 的条件 UPDATE 互斥，防并发竞态
          const order = await PartnerOrder.findByPk(orderId, {
            transaction,
            lock: transaction.LOCK.UPDATE
          })
          if (!order || order.status !== 'pending_payment') {
            await transaction.rollback()
            return false
          }

          const items = await PartnerOrderItem.findAll({
            where: { partner_order_id: orderId },
            transaction
          })

          /**
           * 写对账台账（第 51 轮）：与零售同款理由 ——
           * 删单**之前**留完整快照，**同事务**（写失败 → 回滚 → 单不被删）。
           *
           * 合作方单金额比零售大（批发），"钱收了系统里没这单"的后果更重，
           * 所以合作方路径同样要能对账。
           */
          const partnerLabel = await resolvePartnerLabel(order.partner_id, transaction)
          const reconciliation = await PaymentReconciliationRecord.create({
            order_type: 'partner',
            order_id: order.id,
            order_no: order.order_no,
            amount: null, // 合作方单只有 THB 总额，没有原币金额
            currency_code: order.currency_code || 'THB',
            total_amount_thb: Number(order.total_amount_thb) || 0,
            items_snapshot: buildPartnerItemsSnapshot(items),
            contact_name: order.contact_name || null,
            contact_phone: order.contact_phone || null,
            delivery_address: order.delivery_address || null,
            notes: order.notes || null,
            partner_id: order.partner_id || null,
            user_label: partnerLabel,
            order_created_at: order.created_at || null,
            swept_at: new Date(),
            reconcile_status: 'pending'
          }, { transaction })

          // 回补库存：按 product_id 升序逐行回补，与下单扣减/admin 取消回补的
          // 加锁顺序一致，消除 AB-BA 死锁
          const itemsByProductId = [...items].sort((a, b) => a.product_id - b.product_id)
          for (const item of itemsByProductId) {
            const qty = parseInt(item.quantity, 10)
            if (!Number.isInteger(qty) || qty <= 0 || !item.product_id) continue
            await Product.update(
              { stock: sequelize.literal(`stock + ${qty}`) },
              // paranoid:false —— Product 是软删模型，默认过滤会让已软删商品的库存静默丢失
              // （UPDATE 影响 0 行且**不报错**，库存就永久少扣了）
              { where: { id: item.product_id }, transaction, paranoid: false }
            )
          }

          /**
           * 删单**之前**先留一条审计（第 47 轮）：与零售同款理由 ——
           * 合作方可能已付款但没点「完成付款」，这单被清掉后
           * 运营就没有任何凭据去对账了。
           */
          await AuditLog.create({
            actor_type: 'system',
            actor_id: null,
            actor_label: 'order-timeout-sweep',
            event: 'partner_order.timeout.swept',
            resource: 'partner_order',
            resource_id: orderId,
            success: true,
            detail: {
              order_no: order.order_no,
              total_amount_thb: Number(order.total_amount_thb) || 0,
              currency_code: order.currency_code || 'THB',
              partner_id: order.partner_id,
              created_at: order.created_at,
              swept_at: new Date().toISOString(),
              reason: '超时未支付，订单被自动清理',
              // 第 51 轮：串起对账台账那一行（审计 ↔ 台账互相可追）
              reconciliation_id: reconciliation.id
            }
          }, { transaction })

          // 删行项目再删单（PartnerOrder/PartnerOrderItem 均未开 paranoid，物理删除）
          await PartnerOrderItem.destroy({ where: { partner_order_id: orderId }, transaction })
          await order.destroy({ transaction })

          await transaction.commit()
          return true
        } catch (err) {
          await transaction.rollback().catch(() => {})
          throw err
        }
      })
      if (done) processed++
    } catch (err) {
      // 单条失败不影响其他订单
      logger.error('超时合作方订单清扫失败（已跳过该单）', { orderId, err: err?.message, stack: err?.stack })
    }
  }

  if (processed > 0) {
    logger.info('超时 pending_payment 合作方订单清扫完成', { processed, candidates: candidates.length })
  }
  return processed
}

/**
 * 清扫零售 + 合作方两类超时未支付订单（同一超时时长 ORDER_PENDING_TIMEOUT_MINUTES）。
 * @returns {Promise<{ orders: number, partnerOrders: number }>}
 *   orders 为零售单清理数（沿用原返回值的语义），partnerOrders 为合作方单清理数
 */
let sweepInProgress = false

export async function sweepExpiredPendingOrders () {
  // 重叠保护：上一轮未结束时本轮直接跳过。否则两轮读取同一批候选，
  // 在订单行 FOR UPDATE 锁上互相排队，积单较多时会把连接池拖慢。
  if (sweepInProgress) return { orders: 0, partnerOrders: 0, skipped: true }
  sweepInProgress = true
  try {
    const cutoff = new Date(Date.now() - getPendingTimeoutMinutes() * 60 * 1000)
    const orders = await sweepRetailPendingOrders(cutoff)
    const partnerOrders = await sweepPartnerPendingPaymentOrders(cutoff)
    return { orders, partnerOrders }
  } finally {
    sweepInProgress = false
  }
}

/**
 * 启动定时清扫，返回 interval 句柄便于停止。
 * NODE_ENV==='test' 时不启动（防御双保险；app.js 启动链在测试环境同样跳过）。
 */
export function startOrderTimeoutSweeper () {
  if (process.env.NODE_ENV === 'test') return null

  const intervalMs = getSweepIntervalMs()
  const timer = setInterval(() => {
    sweepExpiredPendingOrders().catch(err => {
      logger.error('超时订单清扫任务执行失败', { err: err?.message, stack: err?.stack })
    })
  }, intervalMs)
  // 不阻止进程退出（脚本/一次性进程场景）
  if (typeof timer.unref === 'function') timer.unref()
  logger.info('已启动 pending 在线支付订单超时清扫', {
    intervalMs,
    timeoutMinutes: getPendingTimeoutMinutes()
  })
  return timer
}
