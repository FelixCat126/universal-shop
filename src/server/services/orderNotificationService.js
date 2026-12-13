import { Op } from 'sequelize'
import Order from '../models/Order.js'
import Notification from '../models/Notification.js'
import { notifyUser } from './notificationService.js'
import { isSmsChannelConfigured, sendSms, SMS_EVENTS, getBusinessSmsPolicy } from './smsService.js'
import { logger } from '../utils/logger.js'

const ORDER_SMS_EVENT_BY_STATUS = {
  shipped: SMS_EVENTS.ORDER_SHIPPED,
  delivered: SMS_EVENTS.ORDER_DELIVERED,
  completed: SMS_EVENTS.ORDER_DELIVERED,
  cancelled: SMS_EVENTS.ORDER_CANCELLED
}

/**
 * 订单状态变更 → 短信（只发收件人关心的几档：发货/送达/取消）。
 * 失败不影响业务：sendSms 内部吞异常并留痕。
 */
export async function sendOrderStatusSms (orderId, status) {
  try {
    const event = ORDER_SMS_EVENT_BY_STATUS[status]
    if (!event) return

    if (!isSmsChannelConfigured()) return

    const { enabled, events } = await getBusinessSmsPolicy()
    if (!enabled || !events.includes(event)) return

    const order = await Order.findByPk(orderId, {
      attributes: ['id', 'order_no', 'contact_name', 'contact_phone', 'tracking_number'],
      paranoid: false
    })
    if (!order || !order.contact_phone) return

    await sendSms({
      phone: order.contact_phone,
      template: event,
      dedupeKey: order.order_no,
      vars: {
        order_no: order.order_no,
        contact_name: order.contact_name || '',
        tracking_number: order.tracking_number || ''
      }
    })
  } catch (error) {
    logger.error('发订单状态短信失败（不影响业务）', { orderId, status, err: error?.message })
  }
}

/**
 * 批量订单状态变更 → 短信（复用批量通知查出的订单，避免重复查询）
 */
export async function sendOrderStatusSmsBatch (orderIds, status, orders = null) {
  try {
    const event = ORDER_SMS_EVENT_BY_STATUS[status]
    if (!event) return

    const ids = (orderIds || []).map(Number).filter(Number.isInteger)
    if (!ids.length) return

    if (!isSmsChannelConfigured()) return

    const { enabled, events } = await getBusinessSmsPolicy()
    if (!enabled || !events.includes(event)) return

    const list = Array.isArray(orders) && orders.length
      ? orders
      : await Order.findAll({
        where: { id: { [Op.in]: ids } },
        attributes: ['id', 'order_no', 'contact_name', 'contact_phone', 'tracking_number'],
        paranoid: false
      })

    for (const order of list) {
      if (!order.contact_phone) continue
      await sendSms({
        phone: order.contact_phone,
        template: event,
        dedupeKey: order.order_no,
        vars: {
          order_no: order.order_no,
          contact_name: order.contact_name || '',
          tracking_number: order.tracking_number || ''
        }
      })
    }
  } catch (error) {
    logger.error('批量发订单状态短信失败（不影响业务）', { count: orderIds?.length, status, err: error?.message })
  }
}

/**
 * 批量订单状态变更 → 站内通知
 */
export async function notifyOrderStatusChangedBatch (orderIds, status) {
  try {
    const ids = (orderIds || []).map(Number).filter(Number.isInteger)
    if (!ids.length) return null

    const NOTIFIABLE = new Set(['shipping', 'shipped', 'delivered', 'completed', 'cancelled'])
    if (!NOTIFIABLE.has(status)) return null

    const orders = await Order.findAll({
      where: { id: { [Op.in]: ids } },
      attributes: ['id', 'order_no', 'user_id', 'total_amount_thb', 'tracking_number', 'contact_name', 'contact_phone'],
      paranoid: false
    })

    await Notification.bulkCreate(orders.filter((order) => order.user_id).map((order) => ({
      user_id: order.user_id,
      type: 'order_status',
      data: {
        order_no: order.order_no,
        status,
        tracking_number: order.tracking_number || null,
        amount: Number(order.total_amount_thb) || 0,
        currency: 'THB'
      },
      link: `/orders/${order.id}`,
      is_read: false
    })))

    return { orders }
  } catch (error) {
    logger.error('批量发订单状态通知失败（不影响业务）', { count: orderIds?.length, status, err: error?.message })
    return null
  }
}

/**
 * 单笔订单状态变更 → 站内通知
 */
export async function notifyOrderStatusChanged (orderId, status) {
  try {
    const NOTIFIABLE = new Set(['shipping', 'shipped', 'delivered', 'completed', 'cancelled'])
    if (!NOTIFIABLE.has(status)) return

    const order = await Order.findByPk(orderId, {
      attributes: ['id', 'order_no', 'user_id', 'status', 'total_amount_thb', 'tracking_number'],
      paranoid: false
    })
    if (!order || !order.user_id) return

    await notifyUser({
      userId: order.user_id,
      type: 'order_status',
      data: {
        order_no: order.order_no,
        status,
        tracking_number: order.tracking_number || null,
        amount: Number(order.total_amount_thb) || 0,
        currency: 'THB'
      },
      link: `/orders/${order.id}`
    })
  } catch (error) {
    logger.error('发订单状态通知失败（不影响业务）', { orderId, status, err: error?.message })
  }
}
