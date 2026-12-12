import { Op } from 'sequelize'
import ProductCategory from '../models/ProductCategory.js'
import Product from '../models/Product.js'
import { logger } from '../utils/logger.js'
import { clearResponseCache } from '../utils/responseCache.js'
import { parseId } from '../utils/params.js'
import { likeContains } from '../utils/likeSearch.js'
import { resolvePagination } from '../utils/pagination.js'
import { respondDbError } from '../utils/dbInputError.js'

class ProductCategoryController {
  /**
   * 前台 / 公共：全部类别，按排序。
   *
   * 每条附带 `product_count` = 该分类下**在售且未删除**的商品数（第 99 轮）。
   *
   * 为什么需要：顾客在首页看到 5 个分类 tab，其中 3 个点进去是**空的**
   * （运营为将来上新品预留的分类）—— 点进去只有一个图标和一句"没有商品"，
   * 还没有任何出口，等于死路。
   * 有了计数，前台可以**不显示空分类**（后台仍然全列，运营要能看到才能往里加商品）。
   */
  static async listPublic (req, res) {
    try {
      const rows = await ProductCategory.findAll({
        order: [['sort_order', 'ASC'], ['id', 'ASC']]
      })

      // 一次分组查询拿到各分类的在售商品数（默认 paranoid=true → 已软删的不算）
      const counts = await Product.findAll({
        attributes: [
          'category_id',
          [Product.sequelize.fn('COUNT', Product.sequelize.col('id')), 'n']
        ],
        where: { status: 'active' },
        group: ['category_id'],
        raw: true
      })
      const countByCategory = new Map(
        counts.map((c) => [Number(c.category_id), Number(c.n) || 0])
      )

      const data = rows.map((r) => ({
        ...r.toJSON(),
        product_count: countByCategory.get(Number(r.id)) || 0
      }))

      return res.json({ success: true, data })
    } catch (e) {
      logger.error('listPublic categories', { err: e?.message, stack: e?.stack })
      return res.status(500).json({ success: false, message: '获取类别列表失败' })
    }
  }

  /** 后台：分页 + 名称模糊筛选 */
  static async listAdmin (req, res) {
    try {
      if (req.query.keyword != null && typeof req.query.keyword !== 'string') {
        return res.status(400).json({ success: false, message: 'keyword 必须是单个字符串' })
      }
      const keyword = (req.query.keyword || '').trim()
      // 统一走 resolvePagination：page 也必须有上限，否则深翻页把 OFFSET 打到近亿
      const { page, pageSize, limit, offset } = resolvePagination(req.query, { maxPageSize: 100 })

      const where = {}
      if (keyword) {
        where.name = { [Op.like]: likeContains(keyword) }
      }

      const { count, rows } = await ProductCategory.findAndCountAll({
        where,
        offset,
        limit,
        order: [['sort_order', 'ASC'], ['id', 'ASC']]
      })

      return res.json({
        success: true,
        data: {
          list: rows,
          total: count,
          page,
          pageSize,
          totalPages: Math.ceil(count / pageSize) || 0
        }
      })
    } catch (e) {
      logger.error('listAdmin categories', { err: e?.message, stack: e?.stack })
      return res.status(500).json({ success: false, message: '获取类别列表失败' })
    }
  }

  static async create (req, res) {
    try {
      const rawName = req.body.name
      const name = rawName != null ? String(rawName).trim() : ''
      if (!name) {
        return res.status(400).json({ success: false, message: '类别名称不能为空' })
      }
      const sort_order = Number(req.body.sort_order)
      const row = await ProductCategory.create({
        name,
        sort_order: Number.isFinite(sort_order) ? sort_order : 0
      })
      // 分类变更后清 GET 响应缓存，避免前台读到旧分类列表
      await clearResponseCache()
      return res.status(201).json({ success: true, data: row })
    } catch (e) {
      return respondDbError(res, e, {
        logLabel: 'create category',
        fallbackMessage: '创建类别失败',
        logger
      })
    }
  }

  static async update (req, res) {
    try {
      const id = parseId(req.params.id)
      if (!id) {
        return res.status(400).json({ success: false, message: '无效的 ID' })
      }
      const row = await ProductCategory.findByPk(id)
      if (!row) {
        return res.status(404).json({ success: false, message: '类别不存在' })
      }
      const patch = {}
      if (req.body.name !== undefined) {
        const n = String(req.body.name).trim()
        if (!n) {
          return res.status(400).json({ success: false, message: '类别名称不能为空' })
        }
        patch.name = n
      }
      if (req.body.sort_order !== undefined) {
        const s = Number(req.body.sort_order)
        patch.sort_order = Number.isFinite(s) ? s : row.sort_order
      }
      await row.update(patch)
      // 分类变更后清 GET 响应缓存，避免前台读到旧分类列表
      await clearResponseCache()
      return res.json({ success: true, data: row })
    } catch (e) {
      return respondDbError(res, e, {
        logLabel: 'update category',
        fallbackMessage: '更新类别失败',
        logger
      })
    }
  }

  static async remove (req, res) {
    try {
      const id = parseId(req.params.id)
      if (!id) {
        return res.status(400).json({ success: false, message: '无效的 ID' })
      }
      const row = await ProductCategory.findByPk(id)
      if (!row) {
        return res.status(404).json({ success: false, message: '类别不存在' })
      }
      const n = await Product.count({ where: { category_id: id } })
      if (n > 0) {
        return res.status(400).json({
          success: false,
          message: `该类别下还有 ${n} 个商品，无法删除`
        })
      }
      await row.destroy()
      // 分类变更后清 GET 响应缓存，避免前台读到旧分类列表
      await clearResponseCache()
      return res.json({ success: true, message: '已删除' })
    } catch (e) {
      logger.error('remove category', { err: e?.message, stack: e?.stack })
      return res.status(500).json({ success: false, message: '删除类别失败' })
    }
  }
}

export default ProductCategoryController
