import { Op } from 'sequelize'
import sequelize from '../config/database.js'
import Partner from '../models/Partner.js'
import PartnerOrder from '../models/PartnerOrder.js'
import PartnerOrderItem from '../models/PartnerOrderItem.js'
import Product from '../models/Product.js'
import { parsePartnerAccountKind } from '../constants/partnerAccountKind.js'
import XLSX from '../utils/excelWorkbook.js'
import { logger } from '../utils/logger.js'
import { sanitizeCell } from '../utils/sanitizeCell.js'
import { csvCell } from '../utils/csvExporter.js'
import { parseId } from '../utils/params.js'
import { assertPasswordPolicy } from '../utils/passwordPolicy.js'
import { likeContains } from '../utils/likeSearch.js'
import { resolvePagination } from '../utils/pagination.js'
import { respondDbError } from '../utils/dbInputError.js'
import { getBusinessTimezone } from '../utils/businessTimezone.js'
import { applyCreatedBetween } from '../utils/dateFilters.js'
import { withDeadlockRetry } from '../utils/dbRetry.js'
import { httpError } from '../utils/httpError.js'

// 单次导出行数安全上限（与 exportController 口径一致）；超出截断并在文件末尾追加说明行
const EXPORT_ROW_LIMIT = 50000

// 截断时在表格末尾追加一行说明（origin:-1 追加到最后一行之后）
const appendTruncationNote = (worksheet) => {
  XLSX.utils.sheet_add_aoa(
    worksheet,
    [[`数据量超过上限，仅导出前 ${EXPORT_ROW_LIMIT} 行（按创建时间倒序）`]],
    { origin: -1 }
  )
}

const PARTNER_ORDER_STATUS_ZH = {
  pending_payment: '待支付',
  submitted: '已提交',
  processing: '处理中',
  shipped: '已发货',
  settled: '已结算',
  cancelled: '已取消'
}

// 合作方订单状态机：settled / cancelled 为终态，不允许任何变更
const PARTNER_ORDER_STATUS_TRANSITIONS = {
  pending_payment: ['submitted', 'cancelled'],
  submitted: ['processing', 'cancelled'],
  processing: ['shipped', 'cancelled'],
  shipped: ['settled'],
  settled: [],
  cancelled: []
}

function formatDatetimeLocalDigits (input) {
  const d = input ? new Date(input) : null
  if (!d || Number.isNaN(d.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function partnerOrderPhoneWithoutDuplicateName (contactName, contactPhone) {
  let p = contactPhone != null ? String(contactPhone).trim() : ''
  const n = contactName != null ? String(contactName).trim() : ''
  if (!p || !n) return p
  try {
    p = p.replace(new RegExp(`^${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+`), '').trim()
  } catch {
    /* ignore invalid pattern */
  }
  return p
}

// 授信额度字段上限：DECIMAL(12,2) 能存的最大值（整数部分 10 位）
const CREDIT_MAX = 9999999999.99

/**
 * 授信字段解析（第 128 轮 —— 字段自迁移起一直是惰性的，业务规则定为
 * 「只有管理员后台手工修改」：不自动占用/释放，无超限拒单，
 * credit_used 是运营的记账数字）。
 *
 * 返回 { value?, error? }：字段未提供时返回 {}（不触碰原值）。
 *   · credit_limit / credit_used：≥0 且 ≤ CREDIT_MAX 的数字
 *   · billing_cycle_days：0~365 整数
 *   · used > limit 视为录入错误直接 400（以"合并后"的行状态判断，
 *     只改 used 不改 limit 时用行上的现值兜底）
 */
function resolveCreditFields (body, existing = null) {
  const out = {}
  const rawLimit = body.credit_limit
  const rawUsed = body.credit_used
  const rawCycle = body.billing_cycle_days

  if (rawLimit !== undefined) {
    const v = Number(rawLimit)
    if (!Number.isFinite(v) || v < 0 || v > CREDIT_MAX) {
      return { error: '授信额度必须是 0 ~ 9,999,999,999.99 的数字' }
    }
    out.credit_limit = v
  }
  if (rawUsed !== undefined) {
    const v = Number(rawUsed)
    if (!Number.isFinite(v) || v < 0 || v > CREDIT_MAX) {
      return { error: '已用授信必须是 0 ~ 9,999,999,999.99 的数字' }
    }
    out.credit_used = v
  }
  if (rawCycle !== undefined) {
    const v = Number(rawCycle)
    if (!Number.isInteger(v) || v < 0 || v > 365) {
      return { error: '账期天数必须是 0 ~ 365 的整数' }
    }
    out.billing_cycle_days = v
  }

  if (existing) {
    const limit = out.credit_limit ?? Number(existing.credit_limit)
    const used = out.credit_used ?? Number(existing.credit_used)
    if (used > limit) {
      return { error: '已用授信不能超过授信额度' }
    }
  }
  return { value: out }
}

class PartnerAdminController {
  static async listPartners (req, res) {
    try {
      /**
       * 分页 + 关键词筛选。
       *
       * 原来这里是 `Partner.findAll()` —— **一次性把全部合作方拉出来**，
       * 后台列表页不分页。合作方账号数量上来后，这个页面会越来越慢，
       * 而且与其它后台页面（都有翻页区）**形态不一致**（第 36 轮"焕新"要求
       * 按钮/表格/翻页区/检索区整齐划一）。
       */
      const { page, pageSize, limit, offset } = resolvePagination(req.query, { maxPageSize: 100 })
      const keyword = req.query.keyword != null ? String(req.query.keyword).trim() : ''
      const where = {}
      if (keyword) {
        where[Op.or] = [
          { login: { [Op.like]: likeContains(keyword) } },
          { display_name: { [Op.like]: likeContains(keyword) } }
        ]
      }

      const { count, rows } = await Partner.findAndCountAll({
        where,
        order: [['created_at', 'DESC']],
        limit,
        offset,
        attributes: { exclude: ['password'] }
      })
      return res.json({
        success: true,
        data: rows,
        pagination: { total: count, page, pageSize, totalPages: Math.ceil(count / pageSize) || 1 }
      })
    } catch (e) {
      logger.error('PartnerAdminController.listPartners', { err: e?.message, stack: e?.stack })
      return res.status(500).json({ success: false, message: '读取合作方列表失败' })
    }
  }

  static async createPartner (req, res) {
    try {
      const login = req.body.login != null ? String(req.body.login).trim() : ''
      const password = req.body.password != null ? String(req.body.password) : ''
      const display_name = req.body.display_name != null ? String(req.body.display_name).trim() : ''
      const discount_percent = Number(req.body.discount_percent ?? 0)
      const is_active = req.body.is_active !== false
      const account_kind = parsePartnerAccountKind(req.body.account_kind)

      if (login.length < 2 || !password) {
        return res.status(400).json({ success: false, message: '登录名不少于2字符，且必须设置密码' })
      }

      /**
       * 密码强度与用户侧同一把尺子（≥8 位 + 字母 + 数字）。
       * 批发账号往往多人共用，弱密码的代价更大。
       */
      const policy = assertPasswordPolicy(password)
      if (!policy.ok) {
        return res.status(400).json({ success: false, message: policy.message })
      }

      if (!Number.isFinite(discount_percent)) {
        return res.status(400).json({ success: false, message: '折扣必须是有效数字（0-100）' })
      }

      const exists = await Partner.findOne({ where: { login } })
      if (exists) return res.status(400).json({ success: false, message: '登录名已存在' })

      // 创建时也可以一并设授信（used 默认 0，无需传）—— used ≤ limit 在这里同步校验
      const credit = resolveCreditFields({
        credit_limit: req.body.credit_limit,
        billing_cycle_days: req.body.billing_cycle_days
      })
      if (credit.error) {
        return res.status(400).json({ success: false, message: credit.error })
      }
      const creditUsedRaw = req.body.credit_used
      if (creditUsedRaw !== undefined) {
        const checked = resolveCreditFields(
          { credit_used: creditUsedRaw },
          { credit_limit: credit.value.credit_limit ?? 0 }
        )
        if (checked.error) {
          return res.status(400).json({ success: false, message: checked.error })
        }
        credit.value.credit_used = checked.value.credit_used
      }

      const row = await Partner.create({
        login,
        password,
        display_name: display_name || null,
        account_kind,
        discount_percent: Math.min(100, Math.max(0, discount_percent)),
        is_active,
        ...credit.value,
        // 管理员设的是"初始口令"，合作方首次登录必须改成自己的
        must_reset_password: true
      })

      return res.status(201).json({ success: true, data: row.toSafeJSON() })
    } catch (e) {
      return respondDbError(res, e, {
        logLabel: 'PartnerAdminController.createPartner',
        fallbackMessage: '创建失败',
        logger
      })
    }
  }

  static async updatePartner (req, res) {
    try {
      const id = parseId(req.params.id)
      if (!id) return res.status(400).json({ success: false, message: '无效的 ID' })
      const row = await Partner.findByPk(id)
      if (!row) return res.status(404).json({ success: false, message: '不存在' })

      if (req.body.display_name !== undefined) {
        row.display_name = String(req.body.display_name).trim() || null
      }
      if (req.body.discount_percent !== undefined) {
        const dp = Number(req.body.discount_percent)
        if (!Number.isFinite(dp)) {
          return res.status(400).json({ success: false, message: '折扣必须是有效数字（0-100）' })
        }
        row.discount_percent = Math.min(100, Math.max(0, dp))
      }
      if (req.body.account_kind !== undefined) {
        row.account_kind = parsePartnerAccountKind(req.body.account_kind)
      }
      if (req.body.is_active !== undefined) {
        row.is_active = Boolean(req.body.is_active)
      }

      // 授信字段：管理员手工记账口径（第 128 轮）。
      // used ≤ limit 的校验以**合并后的行状态**为准（resolveCreditFields 传 existing）。
      const credit = resolveCreditFields(req.body, row)
      if (credit.error) {
        return res.status(400).json({ success: false, message: credit.error })
      }
      Object.assign(row, credit.value)

      await row.save()
      return res.json({ success: true, data: row.toSafeJSON() })
    } catch (e) {
      return respondDbError(res, e, {
        logLabel: 'PartnerAdminController.updatePartner',
        fallbackMessage: '更新失败',
        logger
      })
    }
  }

  static async resetPartnerPassword (req, res) {
    try {
      const id = parseId(req.params.id)
      if (!id) return res.status(400).json({ success: false, message: '无效的 ID' })
      const pwd = req.body.password != null ? String(req.body.password) : ''
      /**
       * 密码强度与用户侧**同一把尺子**（assertPasswordPolicy）：
       * 至少 8 位 + 含字母 + 含数字。
       * 之前这里只要求 6 个字符，"123456" 就能当批发账号的密码 —— 太松了。
       */
      const policy = assertPasswordPolicy(pwd)
      if (!policy.ok) {
        return res.status(400).json({ success: false, message: policy.message })
      }

      const row = await Partner.findByPk(id)
      if (!row) return res.status(404).json({ success: false, message: '不存在' })

      row.password = pwd
      // 重置出来的密码是"临时口令"，合作方首次登录必须自己改
      row.must_reset_password = true
      await row.save()

      /**
       * token_version **原子**自增：读-改-写在并发下会丢更新
       * （两个运营同时重置同一个账号 → 都读到 tv=0 → 都写 tv=1 → 旧 token 没被作废）。
       */
      await Partner.update(
        { token_version: sequelize.literal('token_version + 1') },
        { where: { id } }
      )

      return res.json({ success: true, message: '密码已重置' })
    } catch (e) {
      logger.error('PartnerAdminController.resetPartnerPassword', { err: e?.message, stack: e?.stack })
      return res.status(500).json({ success: false, message: '重置失败' })
    }
  }

  static async deletePartner (req, res) {
    try {
      const id = parseId(req.params.id)
      if (!id) return res.status(400).json({ success: false, message: '无效的 ID' })
      const row = await Partner.findByPk(id)
      if (!row) return res.status(404).json({ success: false, message: '不存在' })

      await row.destroy()
      return res.json({ success: true, message: '已删除' })
    } catch (e) {
      logger.error('PartnerAdminController.deletePartner', { err: e?.message, stack: e?.stack })
      return res.status(500).json({ success: false, message: '删除失败；若有关联订单可先禁用账号' })
    }
  }

  static async listPartnerOrders (req, res) {
    try {
      // 统一走 resolvePagination：page 也必须有上限，否则深翻页把 OFFSET 打到近亿
      const { page, pageSize, limit, offset } = resolvePagination(req.query, { maxPageSize: 100 })
      const partner_keyword = req.query.partner_keyword != null ? String(req.query.partner_keyword).trim() : ''
      const status = req.query.status != null ? String(req.query.status).trim() : ''
      const from = req.query.from != null ? String(req.query.from).trim() : ''
      const to = req.query.to != null ? String(req.query.to).trim() : ''

      let where = {}
      if (status) where.status = status

      /**
       * 日期筛选统一走 applyCreatedBetween（与零售订单列表**同一口径**）。
       *
       * 之前这里写死 `new Date(`${from}T00:00:00.000Z`)` —— 按 **UTC** 切日，
       * 而零售订单列表按本地（现按业务时区）切日，两者差 8 小时：
       * 运营拿"3 月 10 日"同时筛零售单与合作方单，会看到**不同的单子**。
       *
       * 顺带修掉"必须同时给 from 和 to 才生效"：只给一个时被整段忽略，
       * 看起来像筛选器坏了。
       */
      where = applyCreatedBetween(
        where,
        { start_date: from, end_date: to },
        { timezone: await getBusinessTimezone() }
      )

      const partnerIncludeWhere =
        partner_keyword.length > 0
          ? {
            [Op.or]: [
              { login: { [Op.like]: likeContains(partner_keyword) } },
              { display_name: { [Op.like]: likeContains(partner_keyword) } }
            ]
          }
          : undefined

      const { count, rows } = await PartnerOrder.findAndCountAll({
        where,
        order: [['created_at', 'DESC']],
        limit,
        offset,
        // 默认子查询模式：hasMany items 会让 JOIN 行膨胀，subQuery:false 时 LIMIT 作用在
        // 膨胀后的行上导致一页订单数少于 pageSize（分页错位）；子查询模式先对订单主表分页再回填关联
        distinct: true,
        include: [
          {
            model: Partner,
            as: 'partner',
            attributes: ['id', 'login', 'display_name', 'discount_percent', 'account_kind'],
            required: Boolean(partnerIncludeWhere),
            ...(partnerIncludeWhere ? { where: partnerIncludeWhere } : {})
          },
          { model: PartnerOrderItem, as: 'items' }
        ]
      })

      return res.json({
        success: true,
        data: {
          orders: rows,
          pagination: {
            total: count,
            page,
            pageSize,
            totalPages: Math.ceil(count / pageSize) || 1
          }
        }
      })
    } catch (e) {
      logger.error('PartnerAdminController.listPartnerOrders', { err: e?.message, stack: e?.stack })
      return res.status(500).json({ success: false, message: '读取合作方订单失败' })
    }
  }

  static async updatePartnerOrderStatus (req, res) {
    // 路径参数与状态校验放在事务之前：避免"提前 return 不 rollback"导致连接挂在
    // idle in transaction，10 个并发即可占满连接池（PG_POOL_MAX 默认 10）
    const id = parseId(req.params.id)
    if (!id) return res.status(400).json({ success: false, message: '无效的 ID' })
    const status = req.body.status != null ? String(req.body.status).trim() : ''
    const allowed = Object.keys(PARTNER_ORDER_STATUS_TRANSITIONS)
    if (!allowed.includes(status)) {
      return res.status(400).json({ success: false, message: '无效状态' })
    }

    try {
      /**
       * 套 withDeadlockRetry（第 44 轮）：这里会锁**合作方订单行**与**商品行**，
       * 而合作方下单、支付确认、超时清扫也锁这两类行 —— 交叉时可能死锁（40P01）。
       * 原来没有重试，死锁直接变成 500「更新失败」。
       */
      const updated = await withDeadlockRetry(async () => {
        const transaction = await sequelize.transaction()
        try {
          // 行锁防并发双转移
          const order = await PartnerOrder.findByPk(id, {
            transaction,
            lock: transaction.LOCK.UPDATE
          })
          if (!order) {
            throw httpError(404, '订单不存在')
          }

          const fromStatus = order.status
          const allowedTargets = PARTNER_ORDER_STATUS_TRANSITIONS[fromStatus] || []
          if (!allowedTargets.includes(status)) {
            throw httpError(400,
              `订单状态不允许从「${PARTNER_ORDER_STATUS_ZH[fromStatus] || fromStatus}」变更为「${PARTNER_ORDER_STATUS_ZH[status] || status}」`)
          }

          // 进入 cancelled（原状态在此不可能是 cancelled，状态机已拦截）：同事务回补库存
          if (status === 'cancelled') {
            const items = await PartnerOrderItem.findAll({
              where: { partner_order_id: order.id },
              transaction
            })
            // 按 product_id 升序回补：与下单扣减/超时清扫的加锁顺序一致，消除 AB-BA 死锁
            items.sort((a, b) => a.product_id - b.product_id)
            for (const item of items) {
              const qty = parseInt(item.quantity, 10)
              if (!Number.isInteger(qty) || qty <= 0 || !item.product_id) continue
              await Product.update(
                { stock: sequelize.literal(`stock + ${qty}`) },
                // paranoid:false —— Product 是软删模型，默认过滤会让已软删商品的库存静默丢失
                // （零售路径 orderController 的同一动作早就加了，这里与超时清扫一起补上）
                { where: { id: item.product_id }, transaction, paranoid: false }
              )
            }
          }

          order.status = status
          await order.save({ transaction })
          await transaction.commit()
          return order
        } catch (e) {
          await transaction.rollback().catch(() => {})
          throw e
        }
      })
      return res.json({ success: true, data: updated })
    } catch (e) {
      if (e?.status) return res.status(e.status).json({ success: false, message: e.message })
      logger.error('PartnerAdminController.updatePartnerOrderStatus', { err: e?.message, stack: e?.stack })
      return res.status(500).json({ success: false, message: '更新失败' })
    }
  }

  static async exportPartnerOrders (req, res) {
    try {
      const partner_keyword = req.query.partner_keyword != null ? String(req.query.partner_keyword).trim() : ''
      const status = req.query.status != null ? String(req.query.status).trim() : ''
      const from = req.query.from != null ? String(req.query.from).trim() : ''
      const to = req.query.to != null ? String(req.query.to).trim() : ''

      let where = {}
      if (status) where.status = status
      /**
       * 日期筛选统一走 applyCreatedBetween（与零售订单列表**同一口径**）。
       *
       * 之前这里写死 `new Date(`${from}T00:00:00.000Z`)` —— 按 **UTC** 切日，
       * 而零售订单列表按本地（现按业务时区）切日，两者差 8 小时：
       * 运营拿"3 月 10 日"同时筛零售单与合作方单，会看到**不同的单子**。
       *
       * 顺带修掉"必须同时给 from 和 to 才生效"：只给一个时被整段忽略，
       * 看起来像筛选器坏了。
       */
      where = applyCreatedBetween(
        where,
        { start_date: from, end_date: to },
        { timezone: await getBusinessTimezone() }
      )

      const partnerIncludeWhere =
        partner_keyword.length > 0
          ? {
            [Op.or]: [
              { login: { [Op.like]: likeContains(partner_keyword) } },
              { display_name: { [Op.like]: likeContains(partner_keyword) } }
            ]
          }
          : undefined

      // 多取 1 行用于判断是否截断（limit + hasMany items 默认走子查询，LIMIT 作用于订单主表）
      let orders = await PartnerOrder.findAll({
        where,
        order: [['created_at', 'DESC']],
        limit: EXPORT_ROW_LIMIT + 1,
        include: [
          {
            model: Partner,
            as: 'partner',
            attributes: ['login', 'display_name'],
            required: Boolean(partnerIncludeWhere),
            ...(partnerIncludeWhere ? { where: partnerIncludeWhere } : {})
          },
          { model: PartnerOrderItem, as: 'items' }
        ]
      })
      const ordersTruncated = orders.length > EXPORT_ROW_LIMIT
      if (ordersTruncated) orders = orders.slice(0, EXPORT_ROW_LIMIT)

      // 用户可控字符串字段统一过 sanitizeCell，防 Excel 公式注入
      const flat = []
      for (const o of orders) {
        const oj = o.toJSON()
        const partnerLogin = sanitizeCell(oj.partner?.login ?? '')
        const partnerName = sanitizeCell(oj.partner?.display_name ?? '')
        for (const it of oj.items || []) {
          flat.push({
            订单号: oj.order_no,
            合作方登录名: partnerLogin,
            合作方名称: partnerName,
            状态: PARTNER_ORDER_STATUS_ZH[oj.status] || oj.status,
            收货人: sanitizeCell(oj.contact_name ?? ''),
            收货电话: sanitizeCell(partnerOrderPhoneWithoutDuplicateName(oj.contact_name, oj.contact_phone)),
            送货地址: sanitizeCell((oj.delivery_address ?? '').replace(/\n/g, ' ')),
            订单总额THB: parseFloat(oj.total_amount_thb),
            商品ID: it.product_id,
            商品快照名: sanitizeCell(it.product_name_snapshot ?? ''),
            商品图片: sanitizeCell(it.product_image_snapshot ?? ''),
            数量: it.quantity,
            合作方折扣快照: parseFloat(it.partner_discount_percent_snapshot),
            零售价等价THB: parseFloat(it.base_unit_thb),
            单价THB: parseFloat(it.unit_price_thb),
            行小计THB: parseFloat(it.line_total_thb),
            备注: sanitizeCell(oj.notes ?? ''),
            下单时间: formatDatetimeLocalDigits(oj.created_at)
          })
        }
      }

      /**
       * 格式：xlsx（默认，给人看）/ csv（财务对账、ERP 导入，体积小得多）。
       *
       * 批发对账是**成批**的（一次几百单、上万行），xlsx 在这个量级又慢又大，
       * 而财务的工具链要的是 CSV —— 所以两种都得给。
       */
      const wantCsv = String(req.query.format || '').toLowerCase() === 'csv'
      const day = new Date().toISOString().split('T')[0]

      if (wantCsv) {
        const headers = flat.length ? Object.keys(flat[0]) : []
        const lines = [headers.map(csvCell).join(',')]
        for (const row of flat) {
          lines.push(headers.map(h => csvCell(row[h])).join(','))
        }
        if (ordersTruncated) {
          lines.push(csvCell(`数据量超过上限，仅导出前 ${EXPORT_ROW_LIMIT} 行`))
        }
        // BOM：Excel 打开中文不乱码
        const csv = '﻿' + lines.join('\r\n')
        const fn = `合作方订货_${day}.csv`
        res.setHeader('Content-Type', 'text/csv; charset=utf-8')
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fn)}`)
        return res.send(csv)
      }

      const workbook = XLSX.utils.book_new()
      const sheet = XLSX.utils.json_to_sheet(flat.length ? flat : [{}])
      if (ordersTruncated) appendTruncationNote(sheet)
      XLSX.utils.book_append_sheet(workbook, sheet, 'partner_orders')

      const buffer = await XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' })
      const fn = `合作方订货_${day}.xlsx`

      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fn)}`)
      res.send(buffer)
    } catch (e) {
      logger.error('PartnerAdminController.exportPartnerOrders', { err: e?.message, stack: e?.stack })
      res.status(500).json({ success: false, message: '导出失败', code: 'INTERNAL_SERVER_ERROR' })
    }
  }
}

export default PartnerAdminController
