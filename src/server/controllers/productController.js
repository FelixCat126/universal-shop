import Product from '../models/Product.js'
import ProductCategory from '../models/ProductCategory.js'
import Cart from '../models/Cart.js'
import sequelize from '../config/database.js'
import { Op } from 'sequelize'
import { logger } from '../utils/logger.js'
import { resolvePagination } from '../utils/pagination.js'
import { clearResponseCache } from '../utils/responseCache.js'
import { parseId, parseStrictInt } from '../utils/params.js'
import { likeContains } from '../utils/likeSearch.js'
import { respondDbError } from '../utils/dbInputError.js'

/**
 * 单商品积分上限。
 * 积分换购总额会写入 INTEGER 列（points_redeemed / points_line_cost / balance），
 * 单价无上限时「超大积分 × 数量」会溢出 int4 → PG 22003 → 下单 500。
 *
 * 上界推导：单价 × 单次最大数量(5000) 必须 < int4 上限 2147483647
 *           → 单价 ≤ 429496，留余量取 400000（400000 × 5000 = 2e9 < 2.147e9）
 */
/** 商品上架状态的合法取值（与模型 ENUM 一致） */
const PRODUCT_STATUS_VALUES = ['active', 'inactive']

/** 公开商品列表排序白名单：所有分支都以 id 兜底，保证分页顺序确定 */
const PUBLIC_PRODUCT_SORT_ORDERS = {
  newest: [['created_at', 'DESC'], ['id', 'DESC']],
  price_asc: [['price', 'ASC'], ['id', 'DESC']],
  price_desc: [['price', 'DESC'], ['id', 'DESC']]
}

const MAX_PRODUCT_POINTS = 400000

/**
 * 内容完整度条件（第 82 轮：从 if-else 链改成表）。
 *
 * ## 为什么是**工厂函数**而不是现成的对象
 *
 * 这些片段会被拼进**每个请求**的 where 里；复用同一个对象实例有被
 * Sequelize 改写的风险，所以每次调用都返回新对象。
 *
 * ## 口径
 *
 *   · missing_* = 没有值（NULL）**或** 有这一列但值是空串（''）
 *   · blank_*   = 有这一列但值是空串（第 67 轮）
 *   · no_*      = 连这一列都没有（NULL）
 *
 * ## 为什么 description_th / description_en 只做 missing_*
 *
 * 四个写入路径（创建 / 更新 / CSV 导入 / 批量补内容）**都把空串归一成 NULL**：
 *   createProduct  → descriptionTh || null
 *   updateProduct  → descriptionTh !== undefined ? (descriptionTh || null) : …
 *   CSV 导入       → values.description_th || null
 *   批量补内容     → 留空 = 不动它（压根不写空串）
 * 所以这两列的 blank_* 永远是 0 —— 做出来就是**永远不会亮的数字**，
 * 汇总条上摆两个恒为 0 的入口只会让运营以为"还有一种缺法没处理"。
 */
const CONTENT_CLAUSES = {
  missing_name_th: () => ({ [Op.or]: [{ name_th: null }, { name_th: '' }] }),
  missing_description: () => ({ [Op.or]: [{ description: null }, { description: '' }] }),
  missing_description_th: () => ({ [Op.or]: [{ description_th: null }, { description_th: '' }] }),
  missing_description_en: () => ({ [Op.or]: [{ description_en: null }, { description_en: '' }] }),
  blank_name_th: () => ({ name_th: '' }),
  blank_description: () => ({ description: '' }),
  no_name_th: () => ({ name_th: null }),
  no_description: () => ({ description: null })
}

/**
 * 商品列表的**筛选条件**（第 63 轮抽成共用函数）。
 *
 * ## 为什么抽出来
 *
 * 列表接口和 **CSV 导出**必须用**同一套口径**：
 * 运营在列表里筛出「缺泰文名的 17 个」，点导出拿到的也应该是那 17 个 ——
 * 否则"导出待补清单 → 在 Excel 里补 → 导回来"这条闭环根本走不通
 * （导出给的是全部商品，运营得自己删行）。
 *
 * 之前两边各写各的：导出**完全不看筛选**，永远导出全部商品。
 * 这种"两处口径各写各的"必然漂移 —— 抽成一处，漂移就没了。
 *
 * @param {object} query  请求 query（name / category_id / category / stockStatus / listingStatus / content）
 * @param {object} opts   { isAdmin }
 * @returns {object} Sequelize where
 */
export function buildProductListWhere (query = {}, { isAdmin = false } = {}) {
  const {
    name = '',
    category_id: categoryIdParam = '',
    category: categoryLegacy = '',
    stockStatus = '',
    listingStatus = '',
    content = ''
  } = query || {}

  const where = {}

  const categoryKey = categoryIdParam !== '' && categoryIdParam != null
    ? categoryIdParam
    : categoryLegacy
  if (categoryKey !== '' && categoryKey != null) {
    const cid = parseInt(String(categoryKey), 10)
    if (!Number.isNaN(cid)) {
      where.category_id = cid
    }
  }

  /**
   * 多组"或"条件（关键词搜索 / 内容完整度）先收集起来，最后统一合并 ——
   * 见函数末尾"为什么不能各写各的"。
   */
  const orGroups = []

  /**
   * 名称搜索：中文名 / 泰文名 / **别名**。
   *
   * 别名之前不参与搜索 —— 但运营是可以给商品填别名的（管理端有"产品别名"字段），
   * 填了别名客户却搜不到，等于白填（别名最常见的用途就是记客户口头叫法、
   * 拼音、其它语言的叫法）。
   */
  if (name) {
    const like = { [Op.iLike]: likeContains(name) }
    orGroups.push([
      { name: like },
      { name_th: like },
      { alias: like }
    ])
  }

  // 库存状态筛选
  if (stockStatus) {
    switch (stockStatus) {
    case 'normal':
      where.stock = { [Op.gt]: 10 }
      break
    case 'low':
      where.stock = { [Op.and]: [{ [Op.gt]: 0 }, { [Op.lte]: 10 }] }
      break
    case 'out':
      where.stock = 0
      break
    }
  }

  /**
   * 第 43 轮：**公开接口只给可售商品**（status = 'active'）。
   *
   * 之前公开列表/搜索完全不看 status → 运营下架（inactive）的商品
   * 照样出现在商城首页和搜索结果里，用户点进去能看到、能加购，
   * 到下单才被拦（400「商品已下架」）——
   * 三个接口对"什么算可售"口径不一致，于是出现"能看见却买不了"。
   *
   * 管理端**不受影响**：运营必须看得到下架商品才能检查/恢复它。
   */
  if (!isAdmin) {
    where.status = 'active'
  }

  /**
   * 内容完整度筛选（第 60 轮，**仅管理端**）：
   * missing_name_th / missing_description / missing_description_th /
   * missing_description_en（逗号分隔 → 命中任一即算）。
   *
   * 为什么放在**服务端**而不是前端过滤：
   * 前端过滤只能筛**当前这一页**（20 条）——
   * 运营要补的是全部那些缺内容的商品，一页一页看是补不完的。
   *
   * 条件本身在 CONTENT_CLAUSES 里（**汇总接口复用同一张表**，
   * 所以"点数字筛出来的"和"汇总条上的数字"不可能漂移）。
   * 不认识的取值直接忽略 —— 免得手敲的乱码拼出一个查不到东西的条件。
   */
  if (isAdmin && content) {
    const contentClauses = []
    String(content).split(',').map(c => c.trim()).filter(Boolean).forEach(c => {
      const build = CONTENT_CLAUSES[c]
      if (build) contentClauses.push(build())
    })
    if (contentClauses.length) {
      orGroups.push(contentClauses)
    }
  }

  // 管理端的"上架中 / 已下架"筛选
  if (isAdmin && listingStatus === 'on_shelf') {
    where.deleted_at = { [Op.is]: null }
  } else if (isAdmin && listingStatus === 'delisted') {
    where.deleted_at = { [Op.ne]: null }
  }

  /**
   * 合并多组"或"条件。
   *
   * ## 为什么不能各写各的（第 82 轮修的 bug）
   *
   * 关键词搜索和内容完整度筛选**都**直接写 `where[Op.or] = …`，
   * 后写的把先写的**整个替换掉** —— 运营搜了关键词再点「缺泰文名」，
   * 关键词被**静默吞掉**：列表变成"所有缺泰文名的商品"，不报错、也不提示。
   * CSV 导出共用这个函数，所以**导出也一起错**（导出的待补清单里混进了别的关键词）。
   *
   * 两组条件语义上是"且"（搜这个词 **且** 缺这项内容），所以用 Op.and 包起来。
   * 只有一组时保持原来的 `where[Op.or]` 形状，不改变任何已有行为。
   */
  if (orGroups.length === 1) {
    where[Op.or] = orGroups[0]
  } else if (orGroups.length > 1) {
    where[Op.and] = orGroups.map(group => ({ [Op.or]: group }))
  }

  return where
}

class ProductController {
  // 获取所有产品（分页和搜索）
  static async getProducts(req, res) {
    try {
      // 公开接口：分页参数统一 clamp，防止负 offset / 超大 limit 打到数据库
      const { page, pageSize, limit, offset } = resolvePagination(req.query, { maxPageSize: 100 })

      const isAdmin = !!req.admin
      const paranoid = !isAdmin

      /**
       * 筛选条件走**共用函数**（第 63 轮）：
       * 列表与 CSV 导出必须是同一套口径，否则"筛出待补清单 → 导出 → 补完导回"
       * 这条闭环走不通（导出给的是全部商品，运营得自己删行）。
       */
      const where = buildProductListWhere(req.query, { isAdmin })
      const sortKey = typeof req.query.sort === 'string' ? req.query.sort : 'newest'
      const publicOrder = Object.prototype.hasOwnProperty.call(PUBLIC_PRODUCT_SORT_ORDERS, sortKey)
        ? PUBLIC_PRODUCT_SORT_ORDERS[sortKey]
        : PUBLIC_PRODUCT_SORT_ORDERS.newest

      /**
       * 排序（第 56 轮）：**必须带 id 兜底**。
       *
       * 为什么：`created_at` 是 timestamptz，而 PG 的 NOW() 取的是**事务开始时间**
       * —— 同一批导入/同一事务里创建的多行商品，created_at 完全相同。
       * 只按 created_at 排序时，这些行之间的先后是**不确定**的：
       * 前台无限滚动翻页就会"同一件商品出现两次"或"某一件被跳过"。
       *
       * 加 id 作为最后一级排序键 → 顺序**全序且确定**，翻页不重不漏。
       */
      const order = isAdmin
        ? [
          [sequelize.literal('(CASE WHEN deleted_at IS NULL THEN 0 ELSE 1 END)'), 'ASC'],
          [sequelize.literal('(CASE WHEN status = \'active\' THEN 0 ELSE 1 END)'), 'ASC'],
          ['created_at', 'DESC'],
          ['id', 'DESC']
        ]
        : publicOrder

      /**
       * 列表字段（第 56 轮）：公开列表**只取要用的列**。
       *
       * `description` 是无长度上限的 TEXT —— 之前列表接口整列带出去，
       * 一条几 KB 的描述会在**每一个**列表响应里重复出现
       * （首页 8 条、搜索每页 8 条，越翻越多）。
       * 卡���上只显示两行（line-clamp-2），200 字足够 → 列表给摘要即可，
       * 详情接口仍然是完整描述。
       *
       * 管理端列表**不动**：管理端的编辑弹窗直接用列表行回填表单
       * （editProduct → Object.assign(productForm, {...product})），
       * 少了 description 运营一打开编辑框就看到空的描述。
       */
      const listAttributes = isAdmin
        ? undefined
        : [
          'id',
          'name',
          'name_th',
          'alias',
          'category_id',
          'price',
          'points',
          'discount',
          'stock',
          'image',
          'status',
          'created_at',
          // 摘要：LEFT 按**字符**截断（不是字节），中文不会被切坏
          [sequelize.literal('LEFT("Product"."description", 200)'), 'description'],
          // 多语言描述（第 79 轮）：门户按语言取 description_th / description_en，
          // 列表接口不返回的话，卡片上就会退回基础字段（泰语顾客看到中文文案）。
          [sequelize.literal('LEFT("Product"."description_th", 200)'), 'description_th'],
          [sequelize.literal('LEFT("Product"."description_en", 200)'), 'description_en']
        ]

      /**
       * 计数**不带 JOIN**（第 56 轮）。
       *
       * 之前用 findAndCountAll：count 那条 SQL 也 JOIN 了 product_categories
       * —— 计数根本不需要分类名（多对一 LEFT JOIN 也不会增行），
       * 那次 JOIN 是纯开销。拆成两次查询后，count 走 products 单表。
       */
      const count = await Product.count({ where, paranoid })
      const rows = await Product.findAll({
        where,
        include: [
          {
            model: ProductCategory,
            as: 'productCategory',
            attributes: ['id', 'name'],
            required: false
          }
        ],
        attributes: listAttributes,
        offset,
        limit,
        order,
        paranoid,
        subQuery: false
        /**
         * 刻意**不加** distinct：
         * include 的是 ProductCategory，而 Product.belongsTo(ProductCategory) 是
         * 多对一 —— 一行商品最多匹配一行分类，JOIN **不会**放大行数，
         * 所以 DISTINCT 是纯开销：它逼着 PG 对「商品全部列 + 分类名」做一次
         * 去重排序/hash 聚合，而且 findAndCountAll 的 count 查询也要跟着做一遍。
         *
         * 实测（300 商品、分页 20）：1.6ms → 1.0ms（-38%）。
         *
         * ⚠️ 对比：Bundle/PartnerOrder 那边 include 的是 hasMany（items），
         * JOIN 确实会放大行数，那里**必须**保留 distinct —— 别照抄。
         */
      })

      // 转换数据格式，将 image 字段映射为 image_url
      // （与详情接口的 related 复用同一处映射，见 toPublicProductRow）
      const products = rows.map(product => {
        const productData = ProductController.toPublicProductRow(product)
        if (isAdmin) {
          const del = productData.deleted_at ?? productData.deletedAt
          productData.delisted = !!del
        }
        return productData
      })

      res.json({
        success: true,
        data: {
          products: products,
          total: count,
          page,
          pageSize,
          totalPages: Math.ceil(count / pageSize)
        }
      })
    } catch (error) {
      logger.error('获取产品列表失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({
        success: false,
        message: '获取产品列表失败',
        code: 'INTERNAL_SERVER_ERROR'
      })
    }
  }

  /**
   * 商品行 → 公开响应形状。
   *
   * 列表接口与详情接口（含相关推荐）必须给出**完全一样**的商品形状，
   * 否则前端详情页渲染出来的推荐卡片会和列表页长得不一样
   * （"category 是对象还是 id"、"有没有 image_url" 这类差异最难查）。
   * 所以抽成一处，两边共用。
   */
  static toPublicProductRow (row) {
    const data = row.toJSON()
    if (data.productCategory) {
      data.category = {
        id: data.productCategory.id,
        name: data.productCategory.name
      }
    }
    delete data.productCategory
    if (data.image) {
      data.image_url = data.image
    }
    return data
  }

  /**
   * 内容完整度汇总（第 62 轮，**仅管理端**）。
   *
   * ## 为什么要有它
   *
   * 第 54 轮给每行加了「缺泰文名 / 缺描述」两个灰标签。生产上
   * **18 个商品全部缺泰文名、16 个缺描述** → 每一行都挂着标签，
   * 标签从"提示"变成了**噪音**，真正想找的那一行反而看不见了。
   *
   * 改成"**顶部一行汇总 + 点标签直接筛**"：
   *   - 运营第一眼看到的是"还差多少"（而不是每行重复的标签）
   *   - 想补就直接点那个数字 → 列表只剩要补的
   *
   * ## 为什么单独一个接口
   *
   * 汇总是**全量**口径（不受当前分页/筛选影响），列表接口只给当前页。
   * 放进列表响应会让**每次翻页都多两次 COUNT**；
   * 单独一个接口可以自己缓存（商品写操作会 clearResponseCache）。
   */
  static async getContentSummary (req, res) {
    try {
      // paranoid 默认 true → 软删商品本来就��计入 ✓（不用再手写 deleted_at 条件）
      /**
       * 第 67 轮：把"**没有这一项**"与"**有这一项但是空的**"分开数。
       *
       * 为什么值得分开：两者的**修法不一样** ——
       *   · 没有值（NULL）：CSV 导入时**根本没这一列** → 补写
       *   · 空串（''）：列在、值是空 → 要么补写、要么**清掉**（免得看着像填过）
       * 之前合成一个"缺泰文名 17"，运营不知道该改哪一种。
       */
      /**
       * 第 82 轮：补上多语言描述（description_th / description_en）。
       *
       * 第 79 轮加了这两列，但汇总口径**没跟着扩** → 运营在汇总条上看不到
       * "还差泰文描述 / 英文描述的商品"，补内容这件事在后台**没有入口**。
       *
       * 条件全部取自 CONTENT_CLAUSES —— 与列表筛选**同一张表**，
       * 所以"汇总条上的数字"和"点数字筛出来的条数"永远一致。
       *
       * 只**新增**字段，不改已有字段的口径：运营正在用的那几个数字不变。
       */
      const [
        total,
        missingNameTh,
        missingDescription,
        missingDescriptionTh,
        missingDescriptionEn,
        blankNameTh,
        blankDescription
      ] = await Promise.all([
        Product.count(),
        Product.count({ where: CONTENT_CLAUSES.missing_name_th() }),
        Product.count({ where: CONTENT_CLAUSES.missing_description() }),
        Product.count({ where: CONTENT_CLAUSES.missing_description_th() }),
        Product.count({ where: CONTENT_CLAUSES.missing_description_en() }),
        Product.count({ where: CONTENT_CLAUSES.blank_name_th() }),
        Product.count({ where: CONTENT_CLAUSES.blank_description() })
      ])

      res.json({
        success: true,
        data: {
          total,
          missingNameTh,
          missingDescription,
          missingDescriptionTh,
          missingDescriptionEn,
          blankNameTh,
          blankDescription
        }
      })
    } catch (error) {
      logger.error('获取内容完整度汇总失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({
        success: false,
        message: '获取内容完整度汇总失败',
        code: 'INTERNAL_ERROR'
      })
    }
  }

  // 获取单个产品
  static async getProduct(req, res) {
    try {
      const id = parseId(req.params.id)
      if (!id) {
        return res.status(400).json({ success: false, message: '无效的产品 ID' })
      }
      const product = await Product.findByPk(id, {
        paranoid: !req.admin,
        include: [
          {
            model: ProductCategory,
            as: 'productCategory',
            attributes: ['id', 'name'],
            required: false
          }
        ]
      })

      if (!product) {
        return res.status(404).json({
          success: false,
          message: '产品不存在'
        })
      }

      /**
       * 第 43 轮：公开详情对**下架商品**返回 404（与公开列表口径一致）。
       *
       * 之前下架商品的详情页照样打得开 → 顾客看到"已下架"的商品页，
       * 加购时才被下单接口拦下。管理端仍然可以打开（要检查/恢复下架商品）。
       */
      if (!req.admin && product.status !== 'active') {
        return res.status(404).json({
          success: false,
          message: '产品不存在或已下架'
        })
      }

      // 转换数据格式，将 image 字段映射为 image_url
      const productData = product.toJSON()
      if (productData.productCategory) {
        productData.category = {
          id: productData.productCategory.id,
          name: productData.productCategory.name
        }
      }
      delete productData.productCategory
      if (productData.image) {
        productData.image_url = productData.image
      }
      if (req.admin) {
        const del = productData.deleted_at ?? productData.deletedAt
        productData.delisted = !!del
      }

      /**
       * 第 43 轮：相关推荐**随详情一起返回**（公开访问）。
       *
       * 之前前端是"拿到详情 → 再发一次列表请求"：
       *   GET /products/:id  →  GET /products?category_id=X
       * 而第二个请求的 category_id **只能从第一个响应里拿到**
       * → 两个请求天然串行，详情页要多等一个来回。
       *
       * 实测（生产）：详情页首屏 API 阶段 737ms，其中 595ms 是那第二个串行请求。
       * 现在一次往返就够了。
       */
      if (!req.admin && productData.category_id) {
        /**
         * 相关推荐（第 56 轮优化）：
         *   - **去掉 JOIN**：推荐的 4 行与主商品**同分类**，分类名主查询已经拿到了
         *     → 这次 product_categories JOIN 100% 冗余。
         *   - **字段白名单**：推荐卡不显示描述，别把 TEXT 整列带出来。
         *   - 排序加 id 兜底（同上：翻页/推荐顺序必须确定）。
         */
        const relatedRows = await Product.findAll({
          where: {
            category_id: productData.category_id,
            status: 'active',
            id: { [Op.ne]: product.id }
          },
          attributes: [
            'id',
            'name',
            'name_th',
            'alias',
            'category_id',
            'price',
            'points',
            'discount',
            'stock',
            'image',
            'status',
            'created_at'
          ],
          order: [['created_at', 'DESC'], ['id', 'DESC']],
          limit: 4,
          paranoid: true
        })
        productData.related = relatedRows.map((row) => {
          const j = row.toJSON()
          // 分类直接复用主商品的（同一分类，不必再查）
          j.category = productData.category
          if (j.image) j.image_url = j.image
          return j
        })
      }

      res.json({
        success: true,
        data: productData
      })
    } catch (error) {
      logger.error('获取产品详情失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({
        success: false,
        message: '获取产品详情失败',
        code: 'INTERNAL_SERVER_ERROR'
      })
    }
  }

  // 创建产品
  static async createProduct(req, res) {
    try {
      const {
        name,
        name_th: nameTh,        // 泰文名（第 54 轮）：泰国顾客看到的名字
        alias,
        description,
        description_th: descriptionTh,   // 泰文描述（第 79 轮）
        description_en: descriptionEn,   // 英文描述（第 79 轮）
        category_id: category_id_raw,
        price,
        stock,
        discount,
        image,
        points,
        status
      } = req.body

      // 兼容旧字段 category（数字字符串仅作兼容）
      const category_id = category_id_raw !== undefined ? category_id_raw : req.body.category

      // 验证必填字段
      if (!name || category_id === undefined || category_id === null || category_id === '' || price === undefined || stock === undefined) {
        return res.status(400).json({
          success: false,
          message: '请填写所有必填字段'
        })
      }

      const cid = parseInt(String(category_id), 10)
      if (!Number.isInteger(cid) || cid < 1) {
        return res.status(400).json({
          success: false,
          message: '请选择有效的产品分类'
        })
      }
      const cat = await ProductCategory.findByPk(cid)
      if (!cat) {
        return res.status(400).json({
          success: false,
          message: '产品分类不存在'
        })
      }

      const pts = points === undefined || points === null || points === ''
        ? 0
        : Number(points)
      // 上界：积分换购总额会写入 INTEGER 列（points_redeemed / points_line_cost），
      // 无上限时超大积分 × 数量会溢出 int4 → PG 22003 → 下单 500
      if (!Number.isInteger(pts) || pts < 0 || pts > MAX_PRODUCT_POINTS) {
        return res.status(400).json({
          success: false,
          message: `积分必须为 0-${MAX_PRODUCT_POINTS} 的整数`
        })
      }

      // 价格：0-99999999 的有限数值，拒绝 NaN/Infinity/null/空串（Number(null|Number('') 为 0，需显式拦截）
      const priceNum = (price === null || price === '') ? NaN : Number(price)
      if (!Number.isFinite(priceNum) || priceNum < 0 || priceNum > 99999999) {
        return res.status(400).json({
          success: false,
          message: '价格必须为 0-99999999 之间的有效数字'
        })
      }

      // 库存：0-100000000 的非负整数，拒绝小数与字符串拼接（如 "10abc"）
      const stockNum = (stock === null || stock === '') ? NaN : Number(stock)
      if (!Number.isInteger(stockNum) || stockNum < 0 || stockNum > 100000000) {
        return res.status(400).json({
          success: false,
          message: '库存必须为 0-100000000 之间的整数'
        })
      }

      // 折扣：null/'' 视为无折扣；否则必须是 0-100 的整数（在控制器层拦截，避免落到模型校验变 500）
      let discountNum = null
      if (discount !== undefined && discount !== null && discount !== '') {
        const d = Number(discount)
        if (!Number.isInteger(d) || d < 0 || d > 100) {
          return res.status(400).json({
            success: false,
            message: '折扣必须为 0-100 之间的整数'
          })
        }
        discountNum = d
      }

      /**
       * 上架状态（第 70 轮）。
       *
       * **之前这个字段被静默丢弃** —— OpenAPI 契约（ProductCreateRequest）
       * 声明了 `status`，`PUT /api/products/:id` 也实现了它，
       * 唯独 `createProduct` 没往下传 → 落库走模型默认 'active'。
       *
       * 后果不只是"多写了个字段"：
       *   1. 客户端以为建好了"下架"商品，实际**已经在售**（公开列表能搜到、能下单）；
       *   2. 契约与实现不一致 → 靠契约写的调用方（脚本、导入工具）全部踩坑。
       *
       * 现在与 update 走**同一套校验口径**（PRODUCT_STATUS_VALUES），
       * 缺省仍是 'active'（老调用方行为不变）。
       */
      let statusNum = 'active'
      if (status !== undefined && status !== null && status !== '') {
        const st = String(status).trim().toLowerCase()
        if (!PRODUCT_STATUS_VALUES.includes(st)) {
          return res.status(400).json({
            success: false,
            message: `上架状态必须是 ${PRODUCT_STATUS_VALUES.join(' / ')} 之一`
          })
        }
        statusNum = st
      }

      const product = await Product.create({
        name,
        name_th: nameTh || null,   // 泰文名（第 54 轮）
        alias: alias || null,
        description,
        // 多语言描述（第 79 轮）：空串视为"清空"
        description_th: descriptionTh || null,
        description_en: descriptionEn || null,
        category_id: cid,
        price: priceNum,
        stock: stockNum,
        discount: discountNum,
        image: image || null,
        points: pts,
        status: statusNum
      })

      await product.reload({
        include: [
          {
            model: ProductCategory,
            as: 'productCategory',
            attributes: ['id', 'name'],
            required: false
          }
        ]
      })
      const created = product.toJSON()
      if (created.productCategory) {
        created.category = {
          id: created.productCategory.id,
          name: created.productCategory.name
        }
      }
      delete created.productCategory

      // 商品写后清 GET 响应缓存（公开列表/详情/组合包 available_stock 立即失效）
      await clearResponseCache()

      res.status(201).json({
        success: true,
        message: '产品创建成功',
        data: created
      })
    } catch (error) {
      return respondDbError(res, error, {
        logLabel: '创建产品失败',
        fallbackMessage: '创建产品失败',
        logger
      })
    }
  }

  // 更新产品
  static async updateProduct (req, res) {
    try {
      const { id } = req.params
      const {
        name,
        name_th: nameTh,        // 泰文名（第 54 轮）
        alias,
        description,
        description_th: descriptionTh,   // 泰文描述（第 79 轮）
        description_en: descriptionEn,   // 英文描述（第 79 轮）
        category_id: patchCidRaw,
        price,
        stock,
        discount,
        image,
        points,
        status
      } = req.body

      const legacyCat = req.body.category

      const product = await Product.findByPk(id, { paranoid: !req.admin })
      if (!product) {
        return res.status(404).json({
          success: false,
          message: '产品不存在'
        })
      }

      let nextPoints = product.points
      if (points !== undefined) {
        const pts = points === null || points === '' ? 0 : Number(points)
        if (!Number.isInteger(pts) || pts < 0 || pts > MAX_PRODUCT_POINTS) {
          return res.status(400).json({
            success: false,
            message: `积分必须为 0-${MAX_PRODUCT_POINTS} 的整数`
          })
        }
        nextPoints = pts
      }

      const cidInput = patchCidRaw !== undefined && patchCidRaw !== null && patchCidRaw !== ''
        ? patchCidRaw
        : legacyCat

      let nextCategoryId = product.category_id
      if (cidInput !== undefined && cidInput !== null && cidInput !== '') {
        const u = parseInt(String(cidInput), 10)
        if (!Number.isInteger(u) || u < 1) {
          return res.status(400).json({
            success: false,
            message: '请选择有效的产品分类'
          })
        }
        const exists = await ProductCategory.findByPk(u)
        if (!exists) {
          return res.status(400).json({
            success: false,
            message: '产品分类不存在'
          })
        }
        nextCategoryId = u
      }

      // 价格：仅在传入时校验，0-99999999 的有限数值
      let nextPrice = product.price
      if (price !== undefined) {
        const p = (price === null || price === '') ? NaN : Number(price)
        if (!Number.isFinite(p) || p < 0 || p > 99999999) {
          return res.status(400).json({
            success: false,
            message: '价格必须为 0-99999999 之间的有效数字'
          })
        }
        nextPrice = p
      }

      /**
       * 库存：按**增量**改，不按绝对值写回。
       *
       * 之前是 `stock: nextStock`（绝对值）→ 运营打开编辑弹窗时 stock=10，
       * 期间 3 笔订单各扣 1 件（DB 里已经是 7），运营只改了价格后保存
       * （表单还带着陈旧的 10）→ **库存被写回 10，凭空多出 3 件可卖 → 直接超卖**。
       *
       * 现在：客户端同时提交 `stock_prev`（它看到的原值），
       * 后端算 delta 并用 `stock = stock + delta` 原子自增 ——
       * 语义是"在**当前**库存上加 N"，既符合运营意图，又不会吞掉并发扣减。
       *
       * 没带 stock_prev（老客户端 / 直接调接口）→ 拒绝改库存，
       * 提示走「调整库存」接口（那个接口本来就是原子的）。
       */
      let stockDelta = 0
      let touchStock = false
      if (stock !== undefined) {
        const s = (stock === null || stock === '') ? NaN : Number(stock)
        if (!Number.isInteger(s) || s < 0 || s > 100000000) {
          return res.status(400).json({
            success: false,
            message: '库存必须为 0-100000000 之间的整数'
          })
        }
        const prev = Number(req.body.stock_prev)
        if (!Number.isInteger(prev) || prev < 0 || prev > 100000000) {
          return res.status(400).json({
            success: false,
            message: '修改库存需要同时提交 stock_prev（编辑时看到的库存原值）；只想调库存请使用「调整库存」接口'
          })
        }
        stockDelta = s - prev
        touchStock = true
      }

      // 折扣：null/'' 表示清除折扣；否则必须是 0-100 的整数（在控制器层拦截，避免落到模型校验变 500）
      let nextDiscount = product.discount
      if (discount !== undefined) {
        if (discount === null || discount === '') {
          nextDiscount = null
        } else {
          const d = Number(discount)
          if (!Number.isInteger(d) || d < 0 || d > 100) {
            return res.status(400).json({
              success: false,
              message: '折扣必须为 0-100 之间的整数'
            })
          }
          nextDiscount = d
        }
      }

      /**
       * 上架状态：之前 updateProduct **完全不处理 status** ——
       * 管理端能看到上架/下架状态，却没有任何接口能改它
       * （既没有单独的 status 接口，update 也不认这个字段）。
       * 结果：运营想临时下架一个商品，只能删库或直接改数据库。
       */
      let nextStatus = product.status
      if (status !== undefined && status !== null && status !== '') {
        const st = String(status).trim().toLowerCase()
        if (!PRODUCT_STATUS_VALUES.includes(st)) {
          return res.status(400).json({
            success: false,
            message: `上架状态必须是 ${PRODUCT_STATUS_VALUES.join(' / ')} 之一`
          })
        }
        nextStatus = st
      }

      await product.update({
        name: name || product.name,
        // 泰文名（第 54 轮）：运营录入；传空串视为"清空泰文名"
        name_th: nameTh !== undefined ? (nameTh || null) : product.name_th,
        alias: alias !== undefined ? (alias || null) : product.alias,
        description: description !== undefined ? description : product.description,
        // 多语言描述（第 79 轮）：传空串视为"清空"（与 name_th 同款口径）
        description_th: descriptionTh !== undefined ? (descriptionTh || null) : product.description_th,
        description_en: descriptionEn !== undefined ? (descriptionEn || null) : product.description_en,
        category_id: nextCategoryId,
        price: nextPrice,
        // 库存走**原子增量**（delta 为 0 时不写，省一次无谓的写）
        ...(touchStock && stockDelta !== 0
          ? { stock: sequelize.literal(`stock + ${stockDelta}`) }
          : {}),
        discount: nextDiscount,
        image: image !== undefined ? image : product.image,
        points: nextPoints,
        status: nextStatus
      })

      await product.reload({
        paranoid: !req.admin,
        include: [
          {
            model: ProductCategory,
            as: 'productCategory',
            attributes: ['id', 'name'],
            required: false
          }
        ]
      })

      const out = product.toJSON()
      if (out.productCategory) {
        out.category = {
          id: out.productCategory.id,
          name: out.productCategory.name
        }
      }
      delete out.productCategory

      // 商品写后清 GET 响应缓存（价格/库存/折扣变更影响公开读与组合包 available_stock）
      await clearResponseCache()

      res.json({
        success: true,
        message: '产品更新成功',
        data: out
      })
    } catch (error) {
      return respondDbError(res, error, {
        logLabel: '更新产品失败',
        fallbackMessage: '更新产品失败',
        logger
      })
    }
  }

  // 下架产品：逻辑删除（保留行与订单外键），并清理购物车中该商品
  /**
   * 批量操作商品（上下架 / 删除）。
   *
   * 运营的日常动作是成批的（换季一次性下架几十个、补货后批量上架），
   * 一个一个点既慢又容易漏。
   *
   * 限制：一次最多 200 个 id（防止误传全表 id 把库刷一遍）。
   */
  /**
   * 批量补泰文名（第 69 轮）。
   *
   * ## 为什么单独做这一个字段
   *
   * 生产上 17 个商品缺泰文名 —— 运营要一个个开弹窗填，17 次进出。
   * 而**长文本**（描述）不适合在表格里填，那个走 CSV 往返（第 63 轮已打通）。
   *
   * 所以这里只做**短字段**（商品名）：在一个对话框里把选中的商品逐行列出来，
   * 运营对着填，一次提交。
   *
   * ## 为什么"逐条"而不是"一条 SQL"
   *
   * - 有的商品可能已经被别人改过（不该被这次批量覆盖）；
   * - 有的泰文名可能不合规（太长 / 只有空白）；
   * → 逐条校验、逐条回报，**哪一条没成功要看得见**。
   */
  static async bulkContent (req, res) {
    try {
      const { items } = req.body || {}
      const BULK_MAX = 100

      if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ success: false, message: '请选择要补内容的商品' })
      }
      if (items.length > BULK_MAX) {
        return res.status(400).json({ success: false, message: `一次最多补 ${BULK_MAX} 个商品` })
      }

      const updated = []
      const failed = []

      for (const item of items) {
        const id = parseInt(item?.id, 10)
        if (!Number.isInteger(id) || id <= 0) {
          failed.push({ id: item?.id ?? null, reason: '无效的商品 ID' })
          continue
        }
        /**
         * 四个内容字段（第 79 轮扩展：原来只有 name_th）。
         *
         * 口径统一：**留空 = 不动它**；给了值 = 写入（覆盖）。
         * 要"只填空位"是**调用方**的责任（脚本会先查库再决定发什么）。
         */
        const asText = (v) => (typeof v === 'string' ? v.trim() : '')
        const fields = {
          name_th: asText(item?.name_th),
          description: asText(item?.description),
          description_th: asText(item?.description_th),
          description_en: asText(item?.description_en)
        }
        const present = Object.entries(fields).filter(([, v]) => v)
        if (!present.length) {
          failed.push({ id, reason: '没有要补的内容字段（留空表示不覆盖原有内容）' })
          continue
        }
        if (fields.name_th.length > 200) {
          failed.push({ id, reason: '泰文名超过 200 字' })
          continue
        }
        if (
          fields.description.length > 2000 ||
          fields.description_th.length > 2000 ||
          fields.description_en.length > 2000
        ) {
          failed.push({ id, reason: '描述超过 2000 字' })
          continue
        }

        // 软删商品不改（要恢复请走 restore）
        const product = await Product.findByPk(id)
        if (!product) {
          failed.push({ id, reason: '商品不存在或已删除' })
          continue
        }

        for (const [field, value] of present) product[field] = value
        await product.save()
        updated.push({ id, ...Object.fromEntries(present) })
      }

      if (updated.length) await clearResponseCache()

      res.json({
        success: true,
        message: `已补 ${updated.length} 个商品的文案`,
        data: { updated, failed }
      })
    } catch (error) {
      logger.error('批量补商品内容失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({ success: false, message: '批量补内容失败', code: 'INTERNAL_ERROR' })
    }
  }

  static async bulkUpdate (req, res) {
    try {
      const { ids, action } = req.body || {}
      const BULK_MAX = 200

      if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ success: false, message: '请选择要操作的产品' })
      }
      if (ids.length > BULK_MAX) {
        return res.status(400).json({ success: false, message: `一次最多操作 ${BULK_MAX} 个产品` })
      }
      const idList = ids.map(v => parseInt(v, 10)).filter(v => Number.isInteger(v) && v > 0)
      if (idList.length === 0) {
        return res.status(400).json({ success: false, message: '无效的产品ID' })
      }

      if (action === 'activate' || action === 'deactivate') {
        const status = action === 'activate' ? 'active' : 'inactive'
        /**
         * ⚠️ 这里**故意不加 `paranoid: false`** ——
         *
         * Product 是软删模型。已删除（已下架）的商品**不参与**上下架：
         * 对它"上架"既不会让它回来（deleted_at 不会被清），也只会让这次操作
         * 少命中一行（affected 偏小）。
         *
         * 「让已删商品重新上架」只有一条路：`POST /api/admin/products/:id/restore`
         * （restoreProduct，显式 paranoid:false + 清理 deleted_at）。
         * 这条边界不能被"顺手加个 paranoid:false"抹掉 ——
         * 那会让"删除"这个动作形同虚设（删了还能批量上架回来）。
         */
        const [affected] = await Product.update(
          { status },
          { where: { id: { [Op.in]: idList } } }
        )
        await clearResponseCache()
        return res.json({
          success: true,
          message: action === 'activate' ? '已上架' : '已下架',
          data: { affected: affected || 0 }
        })
      }

      if (action === 'delete') {
        // 同一事务 + Product → Cart 顺序（与单条下架/下单加购锁序一致），失败整体回滚不残留半删状态
        const { withDeadlockRetry } = await import('../utils/dbRetry.js')
        const affected = await withDeadlockRetry(() => sequelize.transaction(async (t) => {
          const n = await Product.destroy({ where: { id: { [Op.in]: idList } }, transaction: t })
          await Cart.destroy({ where: { product_id: { [Op.in]: idList } }, transaction: t })
          return n
        }))
        await clearResponseCache()
        return res.json({
          success: true,
          message: '已删除',
          data: { affected: affected || 0 }
        })
      }

      return res.status(400).json({ success: false, message: '不支持的批量操作' })
    } catch (error) {
      return respondDbError(res, error, {
        logLabel: '批量操作商品失败',
        fallbackMessage: '批量操作失败',
        logger
      })
    }
  }

  static async deleteProduct(req, res) {
    try {
      const { id } = req.params
      const productId = parseInt(id, 10)
      if (!productId) {
        return res.status(400).json({
          success: false,
          message: '无效的产品ID'
        })
      }

      const product = await Product.findByPk(productId, { paranoid: false })

      if (!product) {
        return res.status(404).json({
          success: false,
          message: '产品不存在'
        })
      }

      if (product.deleted_at || product.deletedAt) {
        return res.status(400).json({
          success: false,
          message: '该商品已下架'
        })
      }

      const { withDeadlockRetry } = await import('../utils/dbRetry.js')
      await withDeadlockRetry(() => sequelize.transaction(async (t) => {
        // 先锁/删 Product 再清 Cart，与下单扣库存 → 清购物车顺序一致，消除 Cart ↔ Product AB-BA
        await product.destroy({ transaction: t })
        await Cart.destroy({ where: { product_id: productId }, transaction: t })
      }))

      // 下架后清 GET 响应缓存（公开列表/详情/组合包 available_stock 立即失效）
      await clearResponseCache()

      res.json({
        success: true,
        message: '产品已下架'
      })
    } catch (error) {
      logger.error('下架产品失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({
        success: false,
        message: '下架产品失败',
        code: 'INTERNAL_SERVER_ERROR'
      })
    }
  }

  // 重新上架（清除软删除）
  static async restoreProduct(req, res) {
    try {
      if (!req.admin) {
        return res.status(403).json({
          success: false,
          message: '需要管理员登录后才能重新上架'
        })
      }

      const productId = parseId(req.params.id)
      if (!productId) {
        return res.status(400).json({
          success: false,
          message: '无效的产品ID'
        })
      }

      const product = await Product.findByPk(productId, { paranoid: false })
      if (!product) {
        return res.status(404).json({
          success: false,
          message: '产品不存在'
        })
      }

      if (!product.deleted_at && !product.deletedAt) {
        return res.status(400).json({
          success: false,
          message: '商品未下架，无需重新上架'
        })
      }

      await product.restore()
      /**
       * 「重新上架」必须**真的上架**（第 43 轮修）。
       *
       * 之前只 `restore()`（撤销软删），**没有把 status 改回 active**：
       * 对一个"下架后又被删"的商品点「重新上架」，它回到库里却仍是 inactive
       * → 前台看不到它 → 运营以为自己重新上架了，其实没有。
       *
       * 管理端确认框写的是「确定重新上架该商品吗？**前台将恢复展示**」，
       * 端点文案也是「商品已重新上架」—— 语义就是"让它重新在售"，
       * 所以这里一并把 status 置回 active。
       */
      if (product.status !== 'active') {
        await product.update({ status: 'active' })
      }
      // 重新上架后清 GET 响应缓存
      await clearResponseCache()

      res.json({
        success: true,
        message: '商品已重新上架',
        data: product
      })
    } catch (error) {
      logger.error('重新上架失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({
        success: false,
        message: '重新上架失败',
        code: 'INTERNAL_SERVER_ERROR'
      })
    }
  }

  /**
   * 调整库存：原子化（不再 read-then-write 丢更新）
   * - set:      UPDATE stock = q
   * - add:      UPDATE stock = stock + q
   * - subtract: UPDATE stock = stock - q WHERE stock >= q（不足直接拒绝）
   */
  static async adjustStock (req, res) {
    try {
      const id = parseId(req.params.id)
      /**
       * 严格解析数量：parseInt('1.5') → 1、parseInt('10abc') → 10，
       * 那两个坑会让「小数/脏输入」被悄悄当成合法值 —— 库存改错还查不出来。
       */
      const q = parseStrictInt(req.body.quantity)
      const { type } = req.body
      if (!Number.isInteger(id) || id < 1) {
        return res.status(400).json({ success: false, message: '无效的产品 ID' })
      }
      if (!['set', 'add', 'subtract'].includes(type)) {
        return res.status(400).json({ success: false, message: '无效的调整类型' })
      }
      if (q === null || q < 0 || q > 1000000) {
        return res.status(400).json({ success: false, message: '调整数量无效（0-1000000 的整数）' })
      }

      const product = await Product.findByPk(id, { paranoid: !req.admin })
      if (!product) {
        return res.status(404).json({ success: false, message: '产品不存在' })
      }
      const oldStock = product.stock

      /**
       * ⚠️ 必须带 `paranoid: false`。
       *
       * Product 是软删模型，Sequelize 的**静态** `Model.update()` 会自动追加
       * `deleted_at IS NULL` → 对**已下架（软删）**的商品影响 0 行，
       * 而接口照样返回 `success: true` + 旧库存值 —— 管理员以为改好了，
       * 其实库存一个字没动（管理端 UI 对已下架行也显示「调整库存」菜单）。
       *
       * 实例级 `product.update()` 不过滤，所以同一个商品「编辑价格」生效、
       * 「调整库存」不生效 —— 同一个页面两种行为，最难排查的那种不一致。
       */
      let affected = 0
      if (type === 'set') {
        [affected] = await Product.update({ stock: q }, { where: { id }, paranoid: false })
      } else if (type === 'add') {
        [affected] = await Product.update(
          { stock: sequelize.literal(`stock + ${q}`) },
          { where: { id }, paranoid: false }
        )
      } else {
        [affected] = await Product.update(
          { stock: sequelize.literal(`stock - ${q}`) },
          { where: { id, stock: { [Op.gte]: q } }, paranoid: false }
        )
        if (!affected) {
          return res.status(400).json({ success: false, message: '库存不足，无法扣减' })
        }
      }
      if (!affected) {
        // 兜底：影响 0 行一定是没改到（商品被并发删了之类），不能报成功
        return res.status(404).json({ success: false, message: '产品不存在或已下架，库存未修改' })
      }

      const fresh = await Product.findByPk(id, { paranoid: !req.admin })
      // 库存变更影响公开读与组合包 available_stock：清 GET 响应缓存
      // （注：前台下单扣库存不经过此方法，公开读库存最多滞后到缓存 TTL 结束——已确认的取舍）
      await clearResponseCache()
      res.json({
        success: true,
        message: '库存调整成功',
        data: {
          oldStock,
          newStock: fresh ? fresh.stock : null,
          product: fresh
        }
      })
    } catch (error) {
      logger.error('调整库存失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({ success: false, message: '调整库存失败' })
    }
  }

  // 批量检查商品库存
  static async checkStock(req, res) {
    try {
      const { productIds } = req.body

      if (!productIds || !Array.isArray(productIds)) {
        return res.status(400).json({
          success: false,
          message: '产品ID列表不能为空'
        })
      }

      const products = await Product.findAll({
        where: {
          id: productIds
        },
        attributes: ['id', 'stock']
      })

      res.json({
        success: true,
        data: products
      })
    } catch (error) {
      logger.error('检查库存失败', { err: error?.message, stack: error?.stack })
      res.status(500).json({
        success: false,
        message: '检查库存失败',
        code: 'INTERNAL_SERVER_ERROR'
      })
    }
  }
}

export default ProductController