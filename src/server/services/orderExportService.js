import { Op } from 'sequelize'
import Order from '../models/Order.js'
import User from '../models/User.js'
import { applyCreatedBetween } from '../utils/dateFilters.js'
import { getBusinessTimezone } from '../utils/businessTimezone.js'
import { sanitizeCell } from '../utils/sanitizeCell.js'

/**
 * 管理员导出订单数据（与列表同一日期与状态口径，含 CSV 公式注入防护）
 */
export async function exportAdminOrders ({ status, startDate, endDate } = {}) {
  let where = {}
  if (status) {
    const statusList = String(status)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    if (statusList.length > 0) {
      where.status = { [Op.in]: statusList }
    }
  }
  where = applyCreatedBetween(
    where,
    { start_date: startDate, end_date: endDate },
    { timezone: await getBusinessTimezone() }
  )

  const orders = await Order.findAll({
    where,
    include: [
      {
        model: User,
        as: 'user',
        attributes: ['nickname', 'phone']
      }
    ],
    order: [['created_at', 'DESC']],
    limit: 50000
  })

  return orders.map((order) => ({
    订单号: order.order_no,
    用户昵称: sanitizeCell(order.user?.nickname) || '未知',
    用户手机: sanitizeCell(order.user?.phone) || '未知',
    总金额: order.total_amount,
    支付方式: order.payment_method === 'cod' ? '货到付款' : '在线付款',
    订单状态: order.status === 'completed' ? '已完成' : order.status,
    联系人: sanitizeCell(order.contact_name),
    联系电话: sanitizeCell(order.contact_phone),
    收货地址: sanitizeCell(order.delivery_address),
    创建时间: order.created_at
  }))
}
