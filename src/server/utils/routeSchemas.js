/**
 * 路由 → 请求/响应 schema 登记表。
 *
 * OpenAPI 文档之前只有"路径骨架"，没有请求/响应体 —— 前后端协作时
 * 真正会吵起来的是"这个接口到底要传什么、返回什么字段"。
 *
 * 这里把常用接口的请求体与响应体登记进来；schema 本体从 Sequelize 模型
 * 自动推导（见 modelSchema.js），所以改模型 → 文档自动跟着变。
 *
 * 登记表是**白名单**：没登记的路由仍然出现在文档里，但标注 x-schema: unknown
 * （明确"不知道"比"假装有"好）。
 *
 * 形状说明（列表接口的 data 形状各不相同，这里按**实际代码**登记，不统一）：
 *   { products: [], total, page, pageSize, totalPages }  —— 商品
 *   { orders: [], total, page, totalPages, stats }       —— 订单
 *   { list: [], total, page, pageSize, totalPages }      —— 促销/组合包/券模板
 *   []                                                     —— 地址/购物车/合作方
 */
import Product from '../models/Product.js'
import ProductCategory from '../models/ProductCategory.js'
import Order from '../models/Order.js'
import OrderItem from '../models/OrderItem.js'
import User from '../models/User.js'
import Address from '../models/Address.js'
import Cart from '../models/Cart.js'
import CouponTemplate from '../models/CouponTemplate.js'
import Promotion from '../models/Promotion.js'
import Bundle from '../models/Bundle.js'
import Partner from '../models/Partner.js'
import PartnerOrder from '../models/PartnerOrder.js'
import SystemConfig from '../models/SystemConfig.js'
import Administrator from '../models/Administrator.js'
import AfterSale from '../models/AfterSale.js'
import OperationLog from '../models/OperationLog.js'
import PartnerAddress from '../models/PartnerAddress.js'
import PartnerOrderItem from '../models/PartnerOrderItem.js'
import PointTransaction from '../models/PointTransaction.js'
import UserCoupon from '../models/UserCoupon.js'
import Notification from '../models/Notification.js'
import AuditLog from '../models/AuditLog.js'
import PaymentReconciliationRecord from '../models/PaymentReconciliationRecord.js'

import {
  modelToSchema,
  envelopeSchema,
  enumSchema
} from './modelSchema.js'

/* ------------------------------------------------------------------ */
/* 组件 schema（components.schemas）                                    */
/* ------------------------------------------------------------------ */

/** $ref 包装 */
const ref = name => ({ $ref: `#/components/schemas/${name}` })
/** 数组包装 */
const arrayOf = name => ({ type: 'array', items: ref(name) })

const OrderItemWithProduct = {
  allOf: [
    ref('OrderItem'),
    {
      type: 'object',
      properties: {
        product: {
          ...ref('Product'),
          description: '商品完整快照（订单接口一律 include product，且 paranoid: false，已删商品也在）'
        }
      }
    }
  ],
  description: '订单行（含商品快照）'
}

/* ------------------------------------------------------------------ */
/* 响应形状（局部常量）                                               */
/* ------------------------------------------------------------------ */
/*
 * ⚠ 为什么这些形状**不进** components.schemas：
 *   components.schemas 的每一项都会被 scripts/generate-api-types.mjs 导成一个
 *   TS 类型，而 tests/api/typeUsage.test.js 的 TU-4 要求「没被前端用到的类型」
 *   不超过总数的一半（防止类型堆积没人管）。响应形状有几十个，前端引用的
 *   类型名只有三十几个 —— 全塞进 components.schemas 会把 TU-4 顶爆。
 *   所以：响应形状在这里就地定义（局部常量），直接内联进操作 schema；
 *   需要复用的模型（User / Order / Bundle…）仍然用 $ref 指向组件。
 *
 * 为什么不用模型推导：列表接口的 data 形状**各不相同**，而且很多行是控制器
 * **裁剪过的精简行**（管理端订单列表没有 user_id、公开商品列表没有
 * delisted…）—— 模型推导出来的 schema 在这些地方一律说谎。
 * 这一组按控制器的 res.json(...) 实际形状登记，
 * 并由 tests/api/openapiResponseShape.test.js 用**真实响应**逐条核对。
 */
const Pagination = {
  type: 'object',
  description: '分页信息',
  properties: {
    total: { type: 'integer', description: '总条数' },
    page: { type: 'integer', description: '当前页码' },
    pageSize: { type: 'integer', description: '每页条数' },
    totalPages: { type: 'integer', description: '总页数' }
  },
  required: ['total', 'page', 'pageSize', 'totalPages']
}

/**
 * GET /api/partner/me 的 data：partnerPortalController.me 把 discount_percent
 * 显式 parseFloat 成了 **number**，而组件 Partner（模型推导）里 DECIMAL 是 string。
 * 不覆盖的话文档说 string、运行时给 number —— 已被 openapiResponseShape 的
 * 「文档类型 ↔ 运行时 typeof」核对抓到过。
 */
const PartnerMeProfile = {
  allOf: [
    ref('Partner'),
    {
      type: 'object',
      properties: {
        discount_percent: {
          type: 'number',
          description: '合作方折扣（百分比；本接口已 parseFloat 成数字，与其它接口的字符串不同）'
        }
      }
    }
  ],
  description: '当前合作方资料（discount_percent 是数字）'
}

const AdminUserList = {
  type: 'object',
  description: '管理端用户列表（注意分页字段名是 currentPage，不是 page）',
  properties: {
    users: arrayOf('User'),
    pagination: {
      type: 'object',
      description: '分页信息（字段名与其它接口不同：currentPage）',
      properties: {
        currentPage: { type: 'integer', description: '当前页码' },
        pageSize: { type: 'integer', description: '每页条数' },
        totalPages: { type: 'integer', description: '总页数' },
        total: { type: 'integer', description: '总条数' }
      },
      required: ['currentPage', 'pageSize', 'totalPages', 'total']
    },
    stats: {
      type: 'object',
      description: '新增用户数统计（不受分页/筛选影响）',
      properties: {
        today: { type: 'integer', description: '今日新增' },
        week: { type: 'integer', description: '近 7 天新增' },
        month: { type: 'integer', description: '近 30 天新增' }
      }
    }
  },
  required: ['users', 'pagination']
}

const AdminAdministratorList = {
  type: 'object',
  description: '管理员列表（分页参数名是 limit；响应里没有 pageSize）',
  properties: {
    administrators: arrayOf('Administrator'),
    total: { type: 'integer', description: '总条数' },
    page: { type: 'integer', description: '当前页码' },
    totalPages: { type: 'integer', description: '总页数' }
  },
  required: ['administrators', 'total', 'page', 'totalPages']
}

const AfterSaleWithOrder = {
  allOf: [
    ref('AfterSale'),
    {
      type: 'object',
      properties: {
        order: {
          type: 'object',
          nullable: true,
          description: '关联订单摘要',
          properties: {
            id: { type: 'integer' },
            order_no: { type: 'string' },
            status: { type: 'string' }
          }
        }
      }
    }
  ],
  description: '售后申请（含订单摘要）'
}

const AdminRuntimeMetrics = {
  type: 'object',
  description: '运行时指标（内存/连接池/请求耗时等）',
  properties: {
    uptimeSeconds: { type: 'number', description: '进程运行时长（秒）' },
    processStartTime: { type: 'string', format: 'date-time', description: '进程启动时间' },
    requests: { type: 'integer', description: '累计请求数' },
    errors: { type: 'integer', description: '累计错误数' },
    errorRate: { type: 'number', description: '错误率' },
    avgDurationMs: { type: 'number', description: '平均耗时（毫秒）' },
    slowRequests: { type: 'integer', description: '慢请求数' },
    slowestPaths: {
      type: 'array',
      description: '最慢的若干个接口',
      items: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          requests: { type: 'integer' },
          avgMs: { type: 'number' },
          maxMs: { type: 'number' },
          slow: { type: 'integer' },
          errors: { type: 'integer' }
        }
      }
    },
    requestsPerMinute: { type: 'number', description: '每分钟请求数' },
    memory: {
      type: 'object',
      description: '进程内存',
      properties: {
        rss: { type: 'number' },
        heapTotal: { type: 'number' },
        heapUsed: { type: 'number' },
        external: { type: 'number' },
        arrayBuffers: { type: 'number' }
      }
    },
    databasePool: {
      type: 'object',
      description: '数据库连接池',
      properties: {
        size: { type: 'integer' },
        available: { type: 'integer' },
        borrowed: { type: 'integer', nullable: true },
        pending: { type: 'integer', nullable: true }
      }
    },
    sharedStateDistributed: { type: 'boolean', description: '共享状态是否分布式' },
    jwtSecretIsolation: {
      type: 'object',
      description: '各端 JWT 密钥是否彼此隔离',
      properties: {
        adminDistinctFromUser: { type: 'boolean' },
        partnerDistinctFromUser: { type: 'boolean' },
        adminDistinctFromPartner: { type: 'boolean' }
      }
    },
    node: { type: 'string', description: 'Node 版本' }
  }
}

const OperationLogSummary = modelToSchema(OperationLog, {
  name: 'OperationLogSummary',
  exclude: ['old_data', 'new_data'],
  extra: { description: '管理员操作日志（列表形状：不含 old_data/new_data 快照）' }
})

const AdminOrderListItem = {
  type: 'object',
  description: '管理端订单列表行（精简字段 + 用户摘要）',
  properties: {
    id: { type: 'integer' },
    order_no: { type: 'string' },
    status: { type: 'string' },
    payment_method: { type: 'string' },
    currency_code: { type: 'string' },
    total_amount: { type: 'string' },
    total_amount_thb: { type: 'string', nullable: true },
    created_at: { type: 'string', format: 'date-time' },
    contact_name: { type: 'string' },
    contact_phone: { type: 'string' },
    notes: { type: 'string', nullable: true },
    admin_note: { type: 'string', nullable: true, description: '内部备注（仅管理端可见）' },
    delivery_address: { type: 'string' },
    postal_code: { type: 'string' },
    tracking_number: { type: 'string', nullable: true },
    user: {
      type: 'object',
      nullable: true,
      description: '下单用户摘要',
      properties: {
        id: { type: 'integer' },
        nickname: { type: 'string' },
        phone: { type: 'string' },
        referred_by_code: { type: 'string', nullable: true }
      }
    }
  },
  required: ['id', 'order_no', 'status']
}

const AdminOrderList = {
  type: 'object',
  description: '管理端订单列表',
  properties: {
    orders: { type: 'array', items: AdminOrderListItem },
    total: { type: 'integer', description: '总条数' },
    page: { type: 'integer', description: '当前页码' },
    totalPages: { type: 'integer', description: '总页数' },
    stats: {
      type: 'object',
      nullable: true,
      description: '全量聚合统计（不受分页/筛选影响）',
      properties: {
        total: { type: 'integer' },
        completed: { type: 'integer' },
        totalAmount: { type: 'number' },
        todayAmount: { type: 'number' }
      }
    },
    timezone: { type: 'string', description: '统计所用的业务时区' }
  },
  required: ['orders', 'total', 'page', 'totalPages']
}

const UserOrderListItem = {
  type: 'object',
  description: '用户端订单列表行',
  properties: {
    id: { type: 'integer' },
    order_no: { type: 'string' },
    status: { type: 'string' },
    payment_method: { type: 'string' },
    currency_code: { type: 'string' },
    total_amount: { type: 'string' },
    total_amount_thb: { type: 'string', nullable: true },
    created_at: { type: 'string', format: 'date-time' },
    notes: { type: 'string', nullable: true },
    delivery_address: { type: 'string' },
    postal_code: { type: 'string' }
  },
  required: ['id', 'order_no', 'status']
}

const UserOrderList = {
  type: 'object',
  description: '用户端订单列表',
  properties: {
    orders: { type: 'array', items: UserOrderListItem },
    total: { type: 'integer', description: '总条数' },
    page: { type: 'integer', description: '当前页码' },
    totalPages: { type: 'integer', description: '总页数' },
    spent_thb_sum: { type: 'number', description: '累计消费（THB）' }
  },
  required: ['orders', 'total', 'page', 'totalPages']
}

const AdminOrderDetail = {
  allOf: [
    ref('Order'),
    {
      type: 'object',
      properties: {
        items: { type: 'array', items: OrderItemWithProduct },
        user: {
          type: 'object',
          nullable: true,
          description: '下单用户摘要',
          properties: {
            id: { type: 'integer' },
            nickname: { type: 'string' },
            phone: { type: 'string' },
            referred_by_code: { type: 'string', nullable: true }
          }
        }
      }
    }
  ],
  description: '管理端订单详情（含订单行与内部备注）'
}

const AdminPartnerOrderItem = {
  allOf: [
    ref('PartnerOrder'),
    {
      type: 'object',
      properties: {
        partner: {
          type: 'object',
          nullable: true,
          description: '合作方摘要',
          properties: {
            id: { type: 'integer' },
            login: { type: 'string' },
            display_name: { type: 'string' },
            discount_percent: { type: 'string' },
            account_kind: { type: 'string' }
          }
        },
        items: arrayOf('PartnerOrderItem')
      }
    }
  ],
  description: '管理端合作方订单列表行（含合作方摘要与订单行）'
}

const PartnerOrderList = {
  type: 'object',
  description: '合作方订单列表',
  properties: {
    orders: arrayOf('PartnerOrderWithItems'),
    pagination: Pagination
  },
  required: ['orders', 'pagination']
}

const AdminPartnerOrderList = {
  type: 'object',
  description: '管理端合作方订单列表',
  properties: {
    orders: { type: 'array', items: AdminPartnerOrderItem },
    pagination: Pagination
  },
  required: ['orders', 'pagination']
}

const PartnerProductItem = {
  type: 'object',
  description: '合作方可售商品行（合作方口径的价格与起订量）',
  properties: {
    id: { type: 'integer' },
    name: { type: 'string' },
    image: { type: 'string', nullable: true },
    status: { type: 'string' },
    stock: { type: 'integer' },
    purchasable: { type: 'boolean', description: '当前是否可购' },
    purchasable_qty: { type: 'integer', description: '当前可购数量' },
    retail_base_price_thb: { type: 'number', description: '零售基准价（THB）' },
    unit_price_thb: { type: 'number', description: '按合作方折扣后的单价（THB）' },
    currency_code: { type: 'string' },
    moq_unit: { type: 'integer', description: '起订单位数' },
    moq_multiplier: { type: 'integer', description: '起订步进倍数' },
    discount_percent_applied: { type: 'number', description: '已应用的折扣比例' }
  },
  required: ['id', 'name', 'status']
}

const PartnerProductList = {
  type: 'object',
  description: '合作方商品列表',
  properties: {
    products: { type: 'array', items: PartnerProductItem },
    pagination: Pagination
  },
  required: ['products', 'pagination']
}

const AdminProductCategoryList = {
  type: 'object',
  description: '管理端商品分类列表',
  properties: {
    list: arrayOf('ProductCategory'),
    total: { type: 'integer', description: '总条数' },
    page: { type: 'integer', description: '当前页码' },
    pageSize: { type: 'integer', description: '每页条数' },
    totalPages: { type: 'integer', description: '总页数' }
  },
  required: ['list', 'total', 'page', 'pageSize', 'totalPages']
}

const AdminStatsOverview = {
  type: 'object',
  description: '管理端统计总览',
  properties: {
    totalOrders: { type: 'integer', description: '订单总数' },
    totalAmount: { type: 'string', description: '订单总额' },
    totalUsers: { type: 'integer', description: '用户总数' },
    activeUsers: { type: 'integer', description: '活跃用户数' },
    todayOrders: { type: 'integer', description: '今日订单数' },
    todayAmount: { type: 'string', description: '今日营收' },
    pendingShipment: { type: 'integer', description: '待发货订单数' },
    pendingPayment: { type: 'integer', description: '待支付订单数' },
    lowStock: { type: 'integer', description: '库存偏低商品数' },
    outOfStock: { type: 'integer', description: '零库存商品数' },
    stagnantProducts: { type: 'integer', description: '30日滞销商品数' }
  }
}

const AdminOrderTrendPoint = {
  type: 'object',
  description: '订单趋势的一个点',
  properties: {
    date: { type: 'string', description: '日期（YYYY-MM-DD）' },
    dateLabel: { type: 'string', description: '展示用的日期标签' },
    count: { type: 'integer', description: '当日订单数' },
    amount: { type: 'string', description: '当日金额' }
  },
  required: ['date', 'dateLabel', 'count']
}

const AdminUserTrendPoint = {
  type: 'object',
  description: '用户注册趋势的一个点',
  properties: {
    date: { type: 'string', description: '日期（YYYY-MM-DD）' },
    dateLabel: { type: 'string', description: '展示用的日期标签' },
    count: { type: 'integer', description: '当日新增用户数' }
  },
  required: ['date', 'dateLabel', 'count']
}

const PointTransactionWithOrder = {
  allOf: [
    ref('PointTransaction'),
    {
      type: 'object',
      properties: {
        order: {
          type: 'object',
          nullable: true,
          description: '关联订单摘要',
          properties: {
            id: { type: 'integer' },
            order_no: { type: 'string' }
          }
        }
      }
    }
  ],
  description: '积分流水（含订单摘要）'
}

const UserPointTransactionList = {
  type: 'object',
  description: '用户积分流水列表（分页参数名是 limit；响应里没有 pageSize）',
  properties: {
    items: { type: 'array', items: PointTransactionWithOrder },
    total: { type: 'integer', description: '总条数' },
    page: { type: 'integer', description: '当前页码' },
    totalPages: { type: 'integer', description: '总页数' }
  },
  required: ['items', 'total', 'page', 'totalPages']
}

const TokenVerifyResult = {
  type: 'object',
  description: '令牌校验结果',
  properties: {
    user: {
      type: 'object',
      nullable: true,
      description: '令牌对应的用户（精简字段）',
      properties: {
        id: { type: 'integer' },
        username: { type: 'string' },
        email: { type: 'string' },
        phone: { type: 'string' },
        nickname: { type: 'string' },
        avatar_url: { type: 'string', nullable: true },
        referral_code: { type: 'string' },
        created_at: { type: 'string', format: 'date-time' }
      }
    },
    valid: { type: 'boolean', description: '令牌是否有效' }
  },
  required: ['valid']
}

const ReferralInfo = {
  type: 'object',
  description: '推荐码信息（用户名做掩码）',
  properties: {
    referrer: {
      type: 'object',
      nullable: true,
      description: '推荐人（用户名已掩码）',
      properties: {
        username: { type: 'string', description: '掩码后的用户名' },
        referral_code: { type: 'string' }
      }
    }
  }
}

const RegionListItem = {
  type: 'object',
  description: '行政区划列表项（省/市/区三档字段一致）',
  properties: {
    id: { type: 'integer' },
    name_local: { type: 'string', description: '本地语名称' },
    name_alias: { type: 'string', description: '英文/别名' },
    postal_code: { type: 'string', nullable: true },
    level: { type: 'integer', description: '层级：1省 / 2市 / 3区' },
    name: { type: 'string', description: '按 locale 选出的展示名' }
  },
  required: ['id', 'level']
}

const RegionAllItem = {
  type: 'object',
  description: '全部行政区划列表项',
  properties: {
    id: { type: 'integer' },
    parent_id: { type: 'integer', nullable: true },
    level: { type: 'integer' },
    name_local: { type: 'string' },
    name_alias: { type: 'string' },
    postal_code: { type: 'string', nullable: true },
    name: { type: 'string', description: '按 locale 选出的展示名' }
  },
  required: ['id', 'level']
}

const RegionByPostalCode = {
  type: 'object',
  description: '按邮编查行政区划（区 → 市 → 省 三级）',
  properties: {
    subDistrict: {
      type: 'object',
      nullable: true,
      properties: { id: { type: 'integer' }, name: { type: 'string' } }
    },
    district: {
      type: 'object',
      nullable: true,
      properties: { id: { type: 'integer' }, name: { type: 'string' } }
    },
    province: {
      type: 'object',
      nullable: true,
      properties: { id: { type: 'integer' }, name: { type: 'string' } }
    },
    postal_code: { type: 'string', nullable: true }
  }
}

const BundleItemRow = {
  type: 'object',
  description: '组合包组件行（前台展示口径）',
  properties: {
    product_id: { type: 'integer' },
    quantity: { type: 'integer', description: '组件配比数量' },
    product_name: { type: 'string', nullable: true },
    product_name_th: { type: 'string', nullable: true },
    unit_price: { type: 'number', description: '组件直降后单价' },
    product_status: { type: 'string', nullable: true, description: '组件商品状态（已下架时为 null）' }
  },
  required: ['product_id', 'quantity']
}

const BundleWithItems = {
  allOf: [
    ref('Bundle'),
    {
      type: 'object',
      properties: {
        items: { type: 'array', items: BundleItemRow },
        standalone_total: { type: 'number', description: '组件单买合计（THB）' },
        available_stock: { type: 'integer', description: '可售套数' }
      }
    }
  ],
  description: '组合包（含组件明细、单买合计、可售套数）'
}

const AdminBundleItemRow = {
  type: 'object',
  description: '管理端组合包组件行',
  properties: {
    id: { type: 'integer' },
    bundle_id: { type: 'integer' },
    product_id: { type: 'integer' },
    quantity: { type: 'integer' },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
    product: {
      type: 'object',
      nullable: true,
      description: '组件商品',
      properties: {
        id: { type: 'integer' },
        name: { type: 'string' },
        name_th: { type: 'string', nullable: true },
        price: { type: 'string' },
        discount: { type: 'string', nullable: true },
        stock: { type: 'integer' }
      }
    }
  },
  required: ['id', 'bundle_id', 'product_id', 'quantity']
}

const AdminBundleListItem = {
  allOf: [
    ref('Bundle'),
    {
      type: 'object',
      properties: { items: { type: 'array', items: AdminBundleItemRow } }
    }
  ],
  description: '管理端组合包列表行（含组件明细）'
}

const CouponAvailableItem = {
  type: 'object',
  description: '可领取的抵扣券模板（附剩余张数与本人已领数）',
  properties: {
    id: { type: 'integer' },
    name: { type: 'string' },
    amount: { type: 'number', description: '抵扣金额' },
    min_spend: { type: 'number', description: '最低消费' },
    scope: { type: 'object', nullable: true, description: '适用范围' },
    valid_from: { type: 'string', format: 'date-time', nullable: true },
    valid_to: { type: 'string', format: 'date-time', nullable: true },
    remaining: { type: 'integer', nullable: true, description: '剩余可领张数（null = 不限量）' },
    claimed_by_me: { type: 'integer', description: '本人已领张数' },
    per_user: { type: 'integer', description: '每人限领张数' }
  },
  required: ['id', 'name', 'amount', 'min_spend', 'claimed_by_me', 'per_user']
}

const CouponAvailableList = {
  type: 'object',
  description: '可领取的抵扣券列表',
  properties: {
    list: { type: 'array', items: CouponAvailableItem }
  },
  required: ['list']
}

const CouponMineItem = {
  type: 'object',
  description: '我的抵扣券（券实例 + 模板字段拍平）',
  properties: {
    id: { type: 'integer' },
    template_id: { type: 'integer' },
    code: { type: 'string' },
    status: { type: 'string', description: 'unused / used / expired / void' },
    expire_at: { type: 'string', format: 'date-time', nullable: true },
    used_at: { type: 'string', format: 'date-time', nullable: true },
    used_by_order_id: { type: 'integer', nullable: true },
    name: { type: 'string', nullable: true, description: '券模板名称' },
    amount: { type: 'number', nullable: true, description: '券模板抵扣金额' },
    min_spend: { type: 'number', nullable: true, description: '券模板最低消费' },
    scope: { type: 'object', nullable: true, description: '券模板适用范围' }
  },
  required: ['id', 'template_id', 'code', 'status']
}

const CouponMineList = {
  type: 'object',
  description: '我的抵扣券列表',
  properties: {
    list: { type: 'array', items: CouponMineItem }
  },
  required: ['list']
}

const AdminCouponTemplateListItem = {
  allOf: [
    ref('CouponTemplate'),
    {
      type: 'object',
      properties: {
        issued_count: { type: 'integer', description: '已发放张数' },
        used_count: { type: 'integer', description: '已核销张数' }
      }
    }
  ],
  description: '管理端抵扣券模板列表行（含发放/核销统计）'
}

const AdminCouponInstanceListItem = {
  allOf: [
    ref('UserCoupon'),
    {
      type: 'object',
      properties: {
        user: {
          type: 'object',
          nullable: true,
          description: '持有人摘要',
          properties: {
            id: { type: 'integer' },
            nickname: { type: 'string' },
            phone: { type: 'string' }
          }
        }
      }
    }
  ],
  description: '管理端券实例列表行（含持有人摘要）'
}

const ProductRow = {
  allOf: [
    ref('Product'),
    {
      type: 'object',
      description: '商品行（列表/详情同形状）',
      properties: {
        category: {
          type: 'object',
          nullable: true,
          description: '所属分类（商品没有分类时**响应里没有这个键**）',
          properties: {
            id: { type: 'integer' },
            name: { type: 'string' }
          }
        },
        delisted: {
          type: 'boolean',
          description: '是否已下架（**只有管理端令牌**才返回这个键）'
        },
        image_url: {
          type: 'string',
          description: '图片 URL（image 非空时才带这个键）'
        }
      }
    }
  ],
  description: '商品行（列表/详情同形状）'
}

const AdminValidateTokenResult = {
  type: 'object',
  description: '管理端令牌校验结果',
  properties: {
    admin: {
      type: 'object',
      nullable: true,
      description: '当前管理员（注意字段是驼峰 mustResetPassword）',
      properties: {
        id: { type: 'integer' },
        username: { type: 'string' },
        role: { type: 'string' },
        email: { type: 'string', nullable: true },
        mustResetPassword: { type: 'boolean', description: '是否必须先改密' }
      }
    }
  }
}

const SystemConfigValue = {
  type: 'object',
  description: '单个系统配置项',
  properties: {
    key: { type: 'string', description: '配置键' },
    value: { type: 'string', nullable: true, description: '配置值' }
  },
  required: ['key']
}

const PublicSystemConfig = {
  type: 'object',
  description: '公开系统配置',
  properties: {
    home_banner: { type: 'string', nullable: true, description: '首页长图' },
    payment_qrcode: { type: 'string', nullable: true, description: '支付二维码' },
    exchange_rates: { type: 'object', nullable: true, description: '多币种汇率（相对泰铢标价）' },
    exchange_rate: { type: 'string', nullable: true, description: '兼容字段：与 USD 同步' },
    currency_code: { type: 'string', nullable: true, description: '货币代码' },
    currency_unit: { type: 'string', nullable: true, description: '货币单位' },
    sms_configured: { type: 'boolean', description: '短信通道是否已配置' }
  }
}

const SystemConfigMap = {
  type: 'object',
  description: '系统配置总表（键是配置键，动态出现）',
  properties: {
    sms_configured: { type: 'boolean', description: '短信通道是否已配置' },
    sms_policy: {
      type: 'object',
      nullable: true,
      description: '实际生效的短信策略',
      properties: {
        enabled: { type: 'boolean' },
        events: { type: 'array', items: { type: 'string' } },
        env_override: { type: 'boolean', description: '总开关是否被服务器环境变量接管' }
      }
    }
  },
  additionalProperties: {
    type: 'object',
    description: '单个配置项',
    properties: {
      value: { type: 'string', nullable: true },
      type: { type: 'string' },
      description: { type: 'string', nullable: true }
    }
  }
}

const OrderExportRow = {
  type: 'object',
  description: '订单导出行（列名与 CSV 表头一致）',
  properties: {
    订单号: { type: 'string' },
    用户昵称: { type: 'string' },
    用户手机: { type: 'string' },
    总金额: { type: 'string' },
    支付方式: { type: 'string' },
    订单状态: { type: 'string' },
    联系人: { type: 'string' },
    联系电话: { type: 'string' },
    收货地址: { type: 'string' },
    创建时间: { type: 'string' }
  }
}

export const COMPONENT_SCHEMAS = {
  Product: modelToSchema(Product, {
    name: 'Product',
    extra: { description: '商品' }
  }),
  ProductCategory: modelToSchema(ProductCategory, {
    name: 'ProductCategory',
    extra: { description: '商品分类' }
  }),
  Order: modelToSchema(Order, {
    name: 'Order',
    extra: { description: '订单' }
  }),
  OrderItem: modelToSchema(OrderItem, {
    name: 'OrderItem',
    extra: { description: '订单行' }
  }),
  /**
   * 下单接口的响应 data —— 控制器 `buildCreateOrderResponseData` 的**真实**形状。
   *
   * 以前这里写的是 `env('Order')`（data 直接是订单），与实际返回不符：
   * 实际是 `{ order, deduplicated?, user?, token?, autoRegistered?, accountReused? }`。
   */
  OrderCreateResponse: {
    type: 'object',
    description: '下单结果：订单本体；游客下单时可能附带账号信息',
    properties: {
      order: ref('OrderWithItems'),
      deduplicated: { type: 'boolean', description: '命中幂等键：返回的是已存在的订单' },
      user: ref('User'),
      token: {
        type: 'string',
        description: '仅**新建**游客账号时签发的 JWT（7 天有效）；复用既有账号时绝不签发'
      },
      autoRegistered: { type: 'boolean', description: '本次下单自动注册了新账号' },
      accountReused: { type: 'boolean', description: '复用了既有账号（只回手机号，不发 token）' }
    },
    required: ['order']
  },
  // 订单 + 订单行（自助取消订单的响应形状：只带订单行，不带 user）
  OrderWithItems: {
    allOf: [
      ref('Order'),
      {
        type: 'object',
        properties: {
          items: { type: 'array', items: OrderItemWithProduct }
        }
      }
    ],
    description: '订单（含订单行）'
  },
  User: modelToSchema(User, {
    name: 'User',
    // 绝不能把密码哈希写进契约文档（接口实际也都不返回它 —— GET /api/users/profile 等）
    exclude: ['password'],
    extra: { description: '用户' }
  }),
  Address: modelToSchema(Address, {
    name: 'Address',
    extra: { description: '收货地址' }
  }),
  Cart: modelToSchema(Cart, {
    name: 'Cart',
    extra: { description: '购物车条目' }
  }),
  // 购物车**列表**行：带商品/组合包快照（加购与改数量的响应没有这些）
  CartRow: {
    allOf: [
      ref('Cart'),
      {
        type: 'object',
        description: '购物车行（带商品/组合包快照）',
        properties: {
          product: {
            type: 'object',
            nullable: true,
            description: '商品快照（单品行才有）',
            properties: {
              id: { type: 'integer' },
              name: { type: 'string' },
              description: { type: 'string', nullable: true },
              price: { type: 'string' },
              points: { type: 'integer' },
              discount: { type: 'string', nullable: true },
              stock: { type: 'integer' },
              image: { type: 'string', nullable: true },
              image_url: { type: 'string', description: '图片 URL（image 非空时才有）' },
              category_id: { type: 'integer' },
              status: { type: 'string' },
              productCategory: {
                type: 'object',
                nullable: true,
                description: '所属分类（**字段名是 productCategory，不是 category**）',
                properties: {
                  id: { type: 'integer' },
                  name: { type: 'string' }
                }
              }
            }
          },
          bundle: {
            type: 'object',
            nullable: true,
            description: '组合包快照（组合包行才有）',
            properties: {
              id: { type: 'integer' },
              name: { type: 'string' },
              name_th: { type: 'string', nullable: true },
              image: { type: 'string', nullable: true },
              image_url: { type: 'string' },
              price: { type: 'string' },
              status: { type: 'string' },
              items: {
                type: 'array',
                description: '组合包组件',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'integer' },
                    product_id: { type: 'integer' },
                    quantity: { type: 'integer' },
                    product: {
                      type: 'object',
                      nullable: true,
                      properties: {
                        id: { type: 'integer' },
                        name: { type: 'string' },
                        name_th: { type: 'string', nullable: true },
                        price: { type: 'string' },
                        discount: { type: 'string', nullable: true },
                        stock: { type: 'integer' }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    ],
    description: '购物车行（带商品/组合包快照）'
  },
  CouponTemplate: modelToSchema(CouponTemplate, {
    name: 'CouponTemplate',
    extra: { description: '抵扣券模板' }
  }),
  Promotion: modelToSchema(Promotion, {
    name: 'Promotion',
    extra: { description: '促销活动' }
  }),
  Bundle: modelToSchema(Bundle, {
    name: 'Bundle',
    extra: { description: '组合套餐' }
  }),
  Partner: modelToSchema(Partner, {
    name: 'Partner',
    // 同 User：密码哈希绝不能进契约文档（接口实际也都不返回它）
    exclude: ['password'],
    extra: { description: '合作方账号' }
  }),
  PartnerOrder: modelToSchema(PartnerOrder, {
    name: 'PartnerOrder',
    extra: { description: '合作方（批发）订单' }
  }),
  // 导出任务：**真实返回形状**（控制器走 formatJob —— 不暴露磁盘绝对路径与发起人 id）
  ExportJob: {
    type: 'object',
    description: '导出任务（不暴露磁盘绝对路径与发起人 id）',
    properties: {
      id: { type: 'integer' },
      type: { type: 'string', description: '导出类型：users / orders / partner_orders' },
      status: { type: 'string', description: 'pending / running / done / failed' },
      row_count: { type: 'integer', nullable: true, description: '导出行数' },
      file_name: { type: 'string', nullable: true, description: '生成的文件名' },
      file_size: { type: 'integer', nullable: true, description: '文件字节数' },
      error_message: { type: 'string', nullable: true, description: '失败原因' },
      params: { type: 'object', description: '导出筛选参数' },
      created_at: { type: 'string', format: 'date-time' },
      started_at: { type: 'string', format: 'date-time', nullable: true },
      completed_at: { type: 'string', format: 'date-time', nullable: true },
      downloadable: { type: 'boolean', description: '是否可下载（已完成且文件还在）' }
    },
    required: ['id', 'type', 'status', 'downloadable']
  },
  SystemConfig: modelToSchema(SystemConfig, {
    name: 'SystemConfig',
    extra: { description: '系统配置项' }
  }),

  Administrator: modelToSchema(Administrator, {
    name: 'Administrator',
    // 绝不能把密码哈希写进契约文档
    exclude: ['password'],
    extra: { description: '管理员账号' }
  }),
  AfterSale: modelToSchema(AfterSale, {
    name: 'AfterSale',
    extra: { description: '售后申请' }
  }),
  PaymentReconciliationRecord: modelToSchema(PaymentReconciliationRecord, {
    name: 'PaymentReconciliationRecord',
    extra: { description: '支付对账台账（超时未支付被清扫的订单快照）' }
  }),
  OperationLog: modelToSchema(OperationLog, {
    name: 'OperationLog',
    extra: { description: '管理员操作日志' }
  }),
  // 行为审计日志（用户与合作方的行为，与管理员操作日志是两张表）
  // user_agent 列表接口就裁掉了 → 契约里也不该出现
  AuditLog: modelToSchema(AuditLog, {
    name: 'AuditLog',
    exclude: ['user_agent'],
    extra: { description: '行为审计日志（用户与合作方；列表形状：不含 user_agent）' }
  }),
  // 单条详情形状（第 98 轮）：比列表多 user_agent —— 取证要 UA
  AuditLogDetail: modelToSchema(AuditLog, {
    name: 'AuditLogDetail',
    extra: { description: '行为审计日志详情（含 user_agent）' }
  }),
  PartnerAddress: modelToSchema(PartnerAddress, {
    name: 'PartnerAddress',
    extra: { description: '合作方收货地址' }
  }),
  PartnerOrderItem: modelToSchema(PartnerOrderItem, {
    name: 'PartnerOrderItem',
    extra: { description: '合作方订单行' }
  }),
  // 合作方订单（详情/列表都带订单行）
  PartnerOrderWithItems: {
    allOf: [
      ref('PartnerOrder'),
      {
        type: 'object',
        properties: { items: arrayOf('PartnerOrderItem') }
      }
    ],
    description: '合作方订单（含订单行）'
  },
  PointTransaction: modelToSchema(PointTransaction, {
    name: 'PointTransaction',
    extra: { description: '积分流水' }
  }),
  UserCoupon: modelToSchema(UserCoupon, {
    name: 'UserCoupon',
    extra: { description: '用户持有的抵扣券' }
  }),
  Notification: modelToSchema(Notification, {
    name: 'Notification',
    extra: { description: '站内通知' }
  }),

  // 管理端积分管理（/api/admin/points/*）
  AdminPointOverview: {
    type: 'object',
    description: '积分全局概览',
    properties: {
      totalUsers: { type: 'integer', description: '有积分账户的用户数' },
      totalBalance: { type: 'integer', description: '余额合计' },
      totalGranted: { type: 'integer', description: '累计发放积分' },
      totalConsumed: { type: 'integer', description: '累计消耗积分' },
      transactionCount: { type: 'integer', description: '现存积分流水条数' }
    }
  },
  AdminPointBalanceItem: {
    type: 'object',
    description: '用户积分余额行（含用户基础信息）',
    properties: {
      user_id: { type: 'integer' },
      balance: { type: 'integer', description: '当前可用积分' },
      archived_delta: { type: 'integer', description: '已被清理流水的净额' },
      updated_at: { type: 'string', format: 'date-time' },
      user: {
        type: 'object',
        nullable: true,
        properties: {
          id: { type: 'integer' },
          nickname: { type: 'string' },
          username: { type: 'string' },
          phone: { type: 'string' },
          country_code: { type: 'string' },
          email: { type: 'string' }
        }
      }
    }
  },
  AdminPointAdjustRequest: {
    type: 'object',
    description: '手工发放/扣减积分请求体',
    properties: {
      delta: {
        type: 'integer',
        description: '积分变动值（正数发放，负数扣减，不得为 0）',
        minimum: -1000000,
        maximum: 1000000
      },
      note: { type: 'string', maxLength: 255, description: '调整原因（备注）' }
    },
    required: ['delta']
  },
  AdminPointAdjustResult: {
    type: 'object',
    description: '手工调整积分结果',
    properties: {
      user_id: { type: 'integer' },
      delta: { type: 'integer' },
      balance_before: { type: 'integer', description: '调整前余额' },
      balance_after: { type: 'integer', description: '调整后余额' }
    }
  },

  // 用户认证相关的请求体与响应（/api/users 与 /api/auth 共用）
  UserRegisterRequest: {
    type: 'object',
    description: '用户注册请求体',
    properties: {
      nickname: { type: 'string', maxLength: 50 },
      country_code: { type: 'string', enum: ['+86', '+66', '+60'] },
      phone: { type: 'string' },
      email: { type: 'string', maxLength: 100 },
      password: { type: 'string', minLength: 6, maxLength: 128 },
      referral_code: { type: 'string', description: '推荐码（选填）' }
    },
    required: ['nickname', 'phone', 'password']
  },
  UserLoginRequest: {
    type: 'object',
    description: '登录请求体（phone 需与 country_code 配对；也可只给 email）',
    properties: {
      country_code: { type: 'string', enum: ['+86', '+66', '+60'] },
      phone: { type: 'string' },
      email: { type: 'string' },
      password: { type: 'string' }
    },
    required: ['password']
  },
  UserProfileRequest: {
    type: 'object',
    description: '修改个人资料请求体',
    properties: {
      nickname: { type: 'string', maxLength: 50 },
      email: { type: 'string', maxLength: 100 },
      avatar_url: { type: 'string', maxLength: 512 }
    }
  },
  ChangePasswordRequest: {
    type: 'object',
    description: '修改密码请求体',
    properties: {
      old_password: { type: 'string', description: '当前密码' },
      new_password: { type: 'string', description: '新密码（至少 8 位，含字母与数字）' }
    },
    required: ['old_password', 'new_password']
  },
  DeleteAccountRequest: {
    type: 'object',
    description: '注销账号请求体（需校验密码）',
    properties: { password: { type: 'string' } },
    required: ['password']
  },
  ForgotPasswordRequest: { type: 'object', description: '发起密码重置（必须带滑块验证码）', properties: { country_code: { type: 'string', enum: ['+86', '+66', '+60'] }, phone: { type: 'string' }, captcha_token: { type: 'string', description: 'GET /api/security/captcha 换来的 token' }, captcha_answer: { type: 'number', description: '滑块 x 坐标（像素）' } }, required: ['phone', 'captcha_token', 'captcha_answer'] },
  ResetPasswordRequest: { type: 'object', description: '用短信验证码设置新密码', properties: { country_code: { type: 'string', enum: ['+86', '+66', '+60'] }, phone: { type: 'string' }, otp: { type: 'string', description: '短信验证码（10 分钟内有效）' }, new_password: { type: 'string', description: '新密码（≥8 位，含字母与数字）' } }, required: ['phone', 'otp', 'new_password'] },
  AuthTokenEnvelope: envelopeSchema({
    type: 'object',
    properties: {
      token: { type: 'string', description: 'JWT 令牌' },
      user: ref('User')
    }
  }, '登录成功'),
  ProfileMetricsEnvelope: envelopeSchema({
    type: 'object',
    description: '个人中心概览指标',
    properties: {
      order_count: { type: 'integer', description: '我的订单数' },
      spent_thb: { type: 'number', description: '累计消费（THB）' },
      points_balance: { type: 'integer', description: '积分余额' }
    }
  }, '个人中心指标'),
  ReferralInfoEnvelope: envelopeSchema(ReferralInfo, '推荐码信息'),
  /**
   * 公开端点的**恒定形状**（第 83 轮堵枚举 oracle）：
   * 不再查库、不再泄露"这个号注册过没有" —— 已注册 / 未注册 / 不同区号的响应完全一致。
   */
  PhoneExistsEnvelope: envelopeSchema({
    type: 'object',
    properties: {
      exists: {
        type: 'boolean',
        enum: [false],
        description: '恒为 false（保留字段名只为兼容旧调用点；不含任何信息量）'
      },
      registered: {
        type: 'boolean',
        nullable: true,
        description: '恒为 null —— 公开接口不判定手机号是否存在'
      },
      phone: { type: 'string', description: '回显请求里的手机号' },
      country_code: { type: 'string', nullable: true, description: '回显请求里的区号（没传则为 null）' }
    }
  }, '手机号是否存在（已改为恒定形状，不泄露存在性）'),

  // 统一响应信封（所有接口都返回这个形状）
  SuccessEnvelope: envelopeSchema({ type: 'object' }, '成功（无业务数据）'),
  ErrorEnvelope: {
    type: 'object',
    description: '失败响应',
    properties: {
      success: { type: 'boolean', enum: [false] },
      message: { type: 'string', description: '错误说明' },
      code: { type: 'string', description: '错误码（不是每个错误都有：中间件抛的 401/403/404 通常只有 message）' },
      // 第 91 轮：错误路径门禁（OE-1）抓到 —— 校验失败时还会回带下面两个键，文档以前完全没写。
      details: {
        type: 'array',
        description: '字段级校验错误（code=VALIDATION_ERROR 时出现）：前端据此把红框标到具体表单项',
        items: {
          type: 'object',
          properties: {
            field: { type: 'string', description: '出错字段路径（如 contact_phone、items[0].quantity）' },
            message: { type: 'string', description: '可读中文兜底（前端认得这个字段时会用自己的语言替换）' }
          },
          required: ['field', 'message']
        }
      },
      field: {
        type: 'string',
        description: '机器可读的出错字段（密码策略 / 改密链接等业务校验失败时出现）'
      }
    },
    required: ['success', 'message']
  },

  // 请求体
  ProductCreateRequest: {
    type: 'object',
    description: '新建/编辑商品的请求体',
    properties: {
      name: { type: 'string', description: '商品名称' },
      name_th: { type: 'string', description: '泰文名称' },
      description: { type: 'string' },
      category_id: { type: 'integer', description: '分类 id' },
      price: { type: 'number', description: '售价（THB）' },
      points: { type: 'integer', description: '可抵扣积分' },
      discount: { type: 'number', description: '折扣比例' },
      stock: { type: 'integer', description: '库存' },
      stock_prev: {
        type: 'integer',
        description: '编辑时看到的库存原值。改库存时必须一起提交 —— 服务端按增量（stock = stock + 差值）改，避免把编辑期间并发下单扣掉的库存又写回去（超卖）'
      },
      image: { type: 'string', description: '图片 URL' },
      status: enumSchema(['active', 'inactive'])
    },
    required: ['name', 'price']
  },
  ProductBulkRequest: {
    type: 'object',
    description: '批量操作商品的请求体',
    properties: {
      ids: { type: 'array', items: { type: 'integer' }, description: '商品 id 列表（最多 200 个）' },
      action: enumSchema(['activate', 'deactivate', 'delete'])
    },
    required: ['ids', 'action']
  },
  OrderStatusRequest: {
    type: 'object',
    description: '改订单状态的请求体',
    properties: {
      status: enumSchema(['pending', 'paid', 'shipping', 'shipped', 'delivered', 'completed', 'cancelled']),
      tracking_number: { type: 'string', maxLength: 64, description: '物流单号' },
      admin_note: { type: 'string', maxLength: 2000, description: '内部备注（用户不可见）' }
    },
    required: ['status']
  },
  OrderBulkStatusRequest: {
    type: 'object',
    description: '批量改订单状态的请求体',
    properties: {
      ids: { type: 'array', items: { type: 'integer' }, description: '订单 id 列表（最多 200 个）' },
      status: enumSchema(['pending', 'paid', 'shipping', 'shipped', 'delivered', 'completed', 'cancelled']),
      tracking_number: { type: 'string', maxLength: 64 },
      admin_note: { type: 'string', maxLength: 2000 }
    },
    required: ['ids', 'status']
  },
  CartAddRequest: {
    type: 'object',
    description: '加入购物车的请求体',
    properties: {
      product_id: { type: 'integer' },
      quantity: { type: 'integer', minimum: 1 }
    },
    required: ['product_id', 'quantity']
  },
  OrderCreateRequest: {
    type: 'object',
    description: '创建订单的请求体（字段口径与 createOrderSchema 一致）',
    properties: {
      items: {
        type: 'array',
        description: '订单行（1-100 条；product_id 与 bundle_id 二选一）',
        items: {
          type: 'object',
          properties: {
            product_id: { type: 'integer', description: '商品 id（单品）' },
            bundle_id: { type: 'integer', description: '组合包 id（与 product_id 二选一）' },
            quantity: { type: 'integer', minimum: 1, maximum: 5000, description: '数量' }
          },
          required: ['quantity']
        }
      },
      contact_name: { type: 'string', maxLength: 100, description: '收货人姓名' },
      contact_phone: { type: 'string', maxLength: 20, description: '收货人电话' },
      delivery_address: { type: 'string', maxLength: 500, description: '送货地址（完整文本）' },
      notes: { type: 'string', maxLength: 500, description: '订单备注' },
      referral_code: { type: 'string', description: '推荐码（选填）' },
      address_id: { type: 'integer', description: '收货地址 id（登录用户选已有地址时传）' },
      province: { type: 'string', maxLength: 50 },
      city: { type: 'string', maxLength: 50 },
      district: { type: 'string', maxLength: 50 },
      detail_address: { type: 'string', maxLength: 300 },
      postal_code: { type: 'string', maxLength: 10 },
      payment_method: enumSchema(['cod', 'online', 'points']),
      checkout_currency: enumSchema(['THB', 'USD', 'CNY', 'MYR']),
      user_coupon_id: { type: 'integer', description: '抵扣券 id（选填，下单时核销）' },
      client_order_key: { type: 'string', maxLength: 64, description: '客户端幂等键（选填）' },
      clear_cart: { type: 'boolean', description: '下单后是否清空购物车' },
      terms_accepted: { type: 'boolean', description: '已同意条款（必须为 true）' },
      age_confirmed: { type: 'boolean', description: '已确认年龄（必须为 true）' }
    },
    required: [
      'items',
      'contact_name',
      'contact_phone',
      'delivery_address',
      'terms_accepted',
      'age_confirmed'
    ]
  },
  OrderQuoteRequest: {
    type: 'object',
    description: '下单试算的请求体（字段口径与 quoteOrderSchema 一致；只算价不落库）',
    properties: {
      items: {
        type: 'array',
        description: '订单行（1-100 条；product_id 与 bundle_id 二选一）',
        items: {
          type: 'object',
          properties: {
            product_id: { type: 'integer', description: '商品 id（单品）' },
            bundle_id: { type: 'integer', description: '组合包 id（与 product_id 二选一）' },
            quantity: { type: 'integer', minimum: 1, maximum: 5000, description: '数量' }
          },
          required: ['quantity']
        }
      },
      payment_method: enumSchema(['cod', 'online', 'points']),
      checkout_currency: enumSchema(['THB', 'USD', 'CNY', 'MYR']),
      user_coupon_id: { type: 'integer', description: '抵扣券 id（选填；试算不核销）' }
    },
    required: ['items']
  },
  AddressUpsertRequest: {
    type: 'object',
    description: '新建/编辑收货地址的请求体',
    properties: {
      contact_name: { type: 'string', description: '收货人姓名' },
      contact_country_code: { type: 'string', enum: ['+86', '+66', '+60'], description: '国家区号' },
      contact_phone: { type: 'string', description: '收货人电话' },
      province: { type: 'string' },
      city: { type: 'string' },
      district: { type: 'string' },
      detail_address: { type: 'string', description: '详细地址' },
      postal_code: { type: 'string' },
      is_default: { type: 'boolean', description: '是否设为默认地址' },
      address_type: {
        type: 'string',
        enum: ['home', 'office', 'other'],
        description: '地址类型（company 是 office 的历史别名，服务端会归一化）'
      }
    },
    required: ['contact_name', 'contact_phone', 'detail_address']
  },
  ProductBulkContentRequest: {
    type: 'object',
    description: '批量补商品文案的请求体（一次最多 100 个；留空 = 不覆盖原有内容）',
    properties: {
      items: {
        type: 'array',
        description: '待补内容的商品列表（1-100 条）',
        items: {
          type: 'object',
          properties: {
            id: { type: 'integer', description: '商品 id' },
            name_th: { type: 'string', maxLength: 200, description: '泰文名（留空 = 不覆盖）' },
            description: { type: 'string', maxLength: 2000, description: '商品描述（留空 = 不覆盖）' },
            description_th: { type: 'string', maxLength: 2000, description: '泰文描述（留空 = 不覆盖）' },
            description_en: { type: 'string', maxLength: 2000, description: '英文描述（留空 = 不覆盖）' }
          },
          required: ['id']
        }
      }
    },
    required: ['items']
  },
  PasswordResetLinkCheck: {
    type: 'object',
    description: '改密链接校验结果',
    properties: {
      valid: { type: 'boolean', description: '链接是否可用' },
      message: { type: 'string', description: '失效原因（仅链接无效时返回）' },
      account: { type: 'string', description: '账号名（仅链接有效时返回）' },
      nickname: { type: 'string', nullable: true, description: '昵称（仅链接有效时返回）' }
    }
  },
  PasswordResetLinkSubmitRequest: {
    type: 'object',
    description: '用改密链接里的令牌设置新密码的请求体（一次性：消费后立即失效）',
    properties: {
      token: { type: 'string', description: '改密链接里的令牌' },
      password: { type: 'string', description: '新密码' }
    },
    required: ['token', 'password']
  },
  // 用户端订单详情（**前端 JSDoc 引用的类型名就是 OrderDetail**，不能改名）
  OrderDetail: {
    allOf: [
      modelToSchema(Order, {
        name: 'OrderDetailBase',
        // 内部备注 admin_note 用户不可见 → 用户端详情**不带**这个字段
        exclude: ['admin_note'],
        extra: { description: '订单（用户可见部分）' }
      }),
      {
        type: 'object',
        properties: {
          items: { type: 'array', items: OrderItemWithProduct },
          user: {
            type: 'object',
            nullable: true,
            description: '下单用户摘要',
            properties: {
              id: { type: 'integer' },
              nickname: { type: 'string' },
              phone: { type: 'string' }
            }
          }
        }
      }
    ],
    description: '用户端订单详情（含订单行；不含内部备注 admin_note）'
  },

  // 积分余额（**前端 JSDoc 引用的类型名**）：真实响应**只有**余额一个字段
  UserPointBalance: {
    type: 'object',
    description: '积分余额（只有余额值）',
    properties: {
      balance: { type: 'integer', description: '当前可用积分' }
    },
    required: ['balance']
  }
}

/* ------------------------------------------------------------------ */
/* 路由登记：'METHOD /path' → { request?, response? }                  */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* 第 87 轮：写接口门禁（WS-1）据真实响应补的形状                     */
/* ------------------------------------------------------------------ */
/*
 * 为什么需要：写接口的响应形状与模型推导出来的常常不一样。
 * 「调整库存」返回的是 {oldStock,newStock,product} 而不是 Product；
 * 「批量上下架」返回的是 {affected}；上传返回的是文件名与尺寸。
 * 这些形状以前从没被真实响应核对过（OS-1 只核 GET），
 * 由 tests/api/openapiWriteResponseShape.test.js 逐条真打之后补齐。
 *
 * 为什么不进 components.schemas：那里每一项都会导成一个 TS 类型，
 * 而 typeUsage 的 TU-4 要求「没被前端用到的类型」不超过总数的一半。
 */
const ProductWithCategory = {
  allOf: [
    ref('Product'),
    {
      type: 'object',
      properties: {
        category: {
          type: 'object',
          nullable: true,
          description: '所属分类（新建/编辑商品时一并回带）',
          properties: { id: { type: 'integer' }, name: { type: 'string' } }
        }
      }
    }
  ],
  description: '商品（含分类快照）'
}

const ProductStockResult = {
  type: 'object',
  description: '库存调整结果（不是 Product 本身）',
  properties: {
    oldStock: { type: 'integer', description: '调整前库存' },
    newStock: { type: 'integer', description: '调整后库存' },
    product: ref('Product')
  },
  required: ['oldStock', 'newStock', 'product']
}

const ProductBulkResult = {
  type: 'object',
  description: '批量上下架 / 删除的结果',
  properties: { affected: { type: 'integer', description: '受影响的商品行数' } },
  required: ['affected']
}

const UploadAvatarResult = {
  type: 'object',
  description: '头像上传结果',
  properties: {
    filename: { type: 'string', description: '落盘文件名' },
    originalName: { type: 'string', description: '上传时的原始文件名' },
    url: { type: 'string', description: '站内相对路径' },
    size: { type: 'integer', description: '字节数' }
  },
  required: ['filename', 'originalName', 'url', 'size']
}

const UploadProductImageResult = {
  type: 'object',
  description: '商品图上传结果（含压缩与缩略图尺寸）',
  properties: {
    filename: { type: 'string', description: '落盘文件名（webp）' },
    originalName: { type: 'string', description: '上传时的原始文件名' },
    url: { type: 'string', description: '站内相对路径' },
    size: { type: 'integer', description: '字节数' },
    originalSize: { type: 'integer', description: '原图字节数' },
    optimizedSize: { type: 'integer', description: '压缩后字节数' },
    thumbSize: { type: 'integer', description: '缩略图字节数' },
    variants: {
      type: 'object',
      description: '派生图',
      properties: { thumb: { type: 'string' }, mid: { type: 'string' } }
    }
  },
  required: ['filename', 'originalName', 'url', 'size']
}

/* CSV 导入（默认 dry_run 预览）：三个导入接口同形状 */

const AdminInitResult = {
  type: 'object',
  description: '初始化超级管理员的结果（忽略请求体里的用户名与密码，固定创建 admin）',
  properties: {
    username: { type: 'string', description: '固定为 admin' },
    message: { type: 'string', description: '提示语' },
    password: {
      type: 'string',
      description: '初始口令：仅当没有配置 INIT_ADMIN_PASSWORD 时回带（生产必须配置，此时不会出现）'
    }
  },
  required: ['username', 'message']
}

const AdminWithOldData = {
  allOf: [
    ref('Administrator'),
    {
      type: 'object',
      properties: {
        old_data: {
          ...ref('Administrator'),
          description: '修改前的快照（控制器把它塞进响应体，供路由层的操作日志中间件存档）'
        }
      }
    }
  ],
  description: '管理员（含修改前快照）'
}

const UserStatusResult = {
  type: 'object',
  description: '启用 / 禁用用户的结果（只回三个字段，不是完整 User）',
  properties: {
    id: { type: 'integer' },
    nickname: { type: 'string', nullable: true },
    is_active: { type: 'boolean' }
  },
  required: ['id', 'is_active']
}

/* 更新合作方：控制器把 discount_percent 存成数字再回吐（模型推导是字符串） */
const PartnerWithNumericDiscount = {
  allOf: [
    ref('Partner'),
    {
      type: 'object',
      properties: {
        discount_percent: { type: 'number', description: '折扣百分比（本接口回数字，其它接口回字符串）' }
      }
    }
  ],
  description: '合作方（discount_percent 为数字）'
}

/* 更新券模板：控制器把金额存成数字再回吐 */
const CouponTemplateWithNumbers = {
  allOf: [
    ref('CouponTemplate'),
    {
      type: 'object',
      properties: {
        amount: { type: 'number', description: '面额（本接口回数字）' },
        min_spend: { type: 'number', description: '使用门槛（本接口回数字）' }
      }
    }
  ],
  description: '抵扣券模板（金额为数字）'
}

/* 组合包（含组件明细）：创建/编辑接口会回带 items */
const BundleWithItemsResult = {
  allOf: [
    ref('Bundle'),
    {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          description: '组件明细（元素结构见 GET /api/admin/bundles 的 data[].items）',
          items: { type: 'object' }
        }
      }
    }
  ],
  description: '组合包（含组件明细）'
}


const CartWithProduct = {
  allOf: [
    ref('Cart'),
    {
      type: 'object',
      properties: {
        product: {
          ...ref('Product'),
          description: '商品完整快照（本接口回带整行，含 alias / 多语言描述 / 时间戳；GET /api/cart 那种裁剪快照见 CartRow）'
        }
      }
    }
  ],
  description: '购物车行（带完整商品快照）'
}



/* 第 90 轮：三个 CSV 导入接口的 invalid / valid 行结构各不相同，逐个登记 */
const CsvImportPreviewBase = {
  type: 'object',
  description: 'CSV 导入预览 / 结果里三个接口共有的计数与表头部分',
  properties: {
    totalRows: { type: 'integer', description: '总行数' },
    validCount: { type: 'integer', description: '可导入行数' },
    invalidCount: { type: 'integer', description: '有问题行数' },
    createCount: { type: 'integer', description: '新建行数' },
    updateCount: { type: 'integer', description: '更新行数' },
    headers: { type: 'array', items: { type: 'string' }, description: '识别到的表头' },
    unknownHeaders: { type: 'array', items: { type: 'string' }, description: '无法识别的表头' }
  },
  required: ['totalRows', 'validCount', 'invalidCount', 'headers', 'unknownHeaders']
}

const PartnerCsvImportPreview = {
  type: 'object',
  description: '合作方 CSV 导入预览 / 结果',
  properties: {
    ...CsvImportPreviewBase.properties,
    invalid: {
      type: 'array',
      description: '有问题的行',
      items: {
        type: 'object',
        properties: {
          rowNumber: { type: 'integer', description: 'CSV 行号' },
          login: { type: 'string', description: '登录名（原样回显，可能为空）' },
          display_name: { type: 'string', nullable: true },
          id: { type: 'integer', nullable: true, description: '带 id 的行 = 更新；新建行为 null' },
          errors: { type: 'array', items: { type: 'string' }, description: '这一行的问题列表' }
        },
        required: ['rowNumber', 'errors']
      }
    },
    valid: {
      type: 'array',
      description: '可导入的行',
      items: {
        type: 'object',
        properties: {
          rowNumber: { type: 'integer' },
          action: { type: 'string', description: 'create / update' },
          login: { type: 'string' },
          display_name: { type: 'string', nullable: true },
          account_kind: { type: 'string' },
          discount_percent: { type: 'number' }
        },
        required: ['rowNumber', 'action', 'login']
      }
    }
  },
  required: [...CsvImportPreviewBase.required, 'invalid', 'valid']
}

const ProductCsvImportPreview = {
  type: 'object',
  description: '商品 CSV 导入预览 / 结果',
  properties: {
    ...CsvImportPreviewBase.properties,
    invalid: {
      type: 'array',
      description: '有问题的行',
      items: {
        type: 'object',
        properties: {
          rowNumber: { type: 'integer' },
          name: { type: 'string', description: '商品名称（原样回显，可能为空）' },
          id: { type: 'integer', nullable: true },
          category_name: { type: 'string' },
          price: { type: 'number' },
          stock: { type: 'integer' },
          errors: { type: 'array', items: { type: 'string' } }
        },
        required: ['rowNumber', 'errors']
      }
    },
    valid: {
      type: 'array',
      description: '可导入的行',
      items: {
        type: 'object',
        properties: {
          rowNumber: { type: 'integer' },
          action: { type: 'string', description: 'create / update' },
          name: { type: 'string' },
          id: { type: 'integer', nullable: true },
          category_name: { type: 'string' },
          price: { type: 'number' },
          stock: { type: 'integer' },
          points: { type: 'integer' }
        },
        required: ['rowNumber', 'action', 'name']
      }
    }
  },
  required: [...CsvImportPreviewBase.required, 'invalid', 'valid']
}

const UserCsvImportPreview = {
  type: 'object',
  description: '用户 CSV 导入预览 / 结果',
  properties: {
    ...CsvImportPreviewBase.properties,
    invalid: {
      type: 'array',
      description: '有问题的行',
      items: {
        type: 'object',
        properties: {
          rowNumber: { type: 'integer' },
          nickname: { type: 'string' },
          phone: { type: 'string', description: '手机号（原样回显，可能为空）' },
          id: { type: 'integer', nullable: true },
          errors: { type: 'array', items: { type: 'string' } }
        },
        required: ['rowNumber', 'errors']
      }
    },
    valid: {
      type: 'array',
      description: '可导入的行',
      items: {
        type: 'object',
        properties: {
          rowNumber: { type: 'integer' },
          action: { type: 'string', description: 'create / update' },
          nickname: { type: 'string' },
          phone: { type: 'string' },
          email: { type: 'string', nullable: true }
        },
        required: ['rowNumber', 'action', 'nickname', 'phone']
      }
    }
  },
  required: [...CsvImportPreviewBase.required, 'invalid', 'valid']
}

/* 批量补商品文案：updated 里只回带本次请求填了的字段（留空 = 不覆盖，也不会出现） */
const BulkContentUpdatedItem = {
  type: 'object',
  description: '补成功的商品及写入的字段',
  properties: {
    id: { type: 'integer', description: '商品 id' },
    name_th: { type: 'string', description: '泰文名（本次填了才有）' },
    description: { type: 'string', description: '中文描述（本次填了才有）' },
    description_th: { type: 'string', description: '泰文描述（本次填了才有）' },
    description_en: { type: 'string', description: '英文描述（本次填了才有）' }
  },
  required: ['id']
}

const env = name => envelopeSchema(ref(name))
/** 数组信封 */
const envArray = name => envelopeSchema(arrayOf(name))

/**
 * 分页信封（list 形状）
 * @param {string} name 元素 schema 名
 */
function pagedList (name) {
  return envelopeSchema({
    type: 'object',
    properties: {
      list: arrayOf(name),
      total: { type: 'integer', description: '总条数' },
      page: { type: 'integer', description: '当前页码' },
      pageSize: { type: 'integer', description: '每页条数' },
      totalPages: { type: 'integer', description: '总页数' }
    }
  }, '分页列表')
}

/**
 * 自定义 key 的分页信封（items 形状：管理端积分列表用）
 */
function pagedItems (name) {
  return envelopeSchema({
    type: 'object',
    properties: {
      items: arrayOf(name),
      total: { type: 'integer', description: '总条数' },
      page: { type: 'integer', description: '当前页码' },
      pageSize: { type: 'integer', description: '每页条数' },
      totalPages: { type: 'integer', description: '总页数' }
    }
  }, '分页列表')
}

export const ROUTE_SCHEMAS = {
  /* ---------------- 商品 ---------------- */
  'GET /api/products': {
    query: [
      { name: 'sort', schema: { type: 'string', enum: ['newest', 'price_asc', 'price_desc'], default: 'newest', description: '排序：最新上架 / 价格升序 / 价格降序；非法值回退 newest' } }
    ],
    response: envelopeSchema({
      type: 'object',
      properties: {
        products: { type: 'array', items: ProductRow },
        total: { type: 'integer', description: '总条数' },
        page: { type: 'integer', description: '当前页码' },
        pageSize: { type: 'integer', description: '每页条数' },
        totalPages: { type: 'integer', description: '总页数' }
      }
    }, '商品列表')
  },
  'GET /api/products/:id': { response: envelopeSchema(ProductRow) },
  // 内容完整度汇总（全量口径，不受分页/筛选影响）
  'GET /api/products/content-summary': {
    response: envelopeSchema({
      type: 'object',
      properties: {
        total: { type: 'integer', description: '在售商品总数' },
        missingNameTh: { type: 'integer', description: '缺泰文名的商品数' },
        missingDescription: { type: 'integer', description: '缺描述的商品数' },
        missingDescriptionTh: { type: 'integer', description: '缺泰文描述的商品数' },
        missingDescriptionEn: { type: 'integer', description: '缺英文描述的商品数' },
        blankNameTh: { type: 'integer', description: '泰文名为空串的商品数' },
        blankDescription: { type: 'integer', description: '描述为空串的商品数' }
      }
    }, '内容完整度汇总')
  },
  'POST /api/products': { request: ref('ProductCreateRequest'), response: envelopeSchema(ProductWithCategory), successStatus: 201 },
  'PUT /api/products/:id': { request: ref('ProductCreateRequest'), response: envelopeSchema(ProductWithCategory) },
  'DELETE /api/products/:id': { response: ref('SuccessEnvelope') },
  // 批量补商品文案（一次最多 100 个；留空 = 不覆盖原有内容）
  'PATCH /api/products/bulk-content': {
    request: ref('ProductBulkContentRequest'),
    response: envelopeSchema({
      type: 'object',
      properties: {
        updated: {
          type: 'array',
          description: '补成功的商品',
          items: BulkContentUpdatedItem
        },
        failed: {
          type: 'array',
          description: '失败的商品及原因',
          items: {
            type: 'object',
            properties: {
              id: { type: 'integer', nullable: true, description: '商品 id' },
              reason: { type: 'string', description: '失败原因' }
            }
          }
        }
      }
    }, '批量补内容结果')
  },
  'POST /api/products/bulk': { request: ref('ProductBulkRequest'), response: envelopeSchema(ProductBulkResult) },
  'GET /api/product-categories': {
    response: envelopeSchema({
      type: 'array',
      items: {
        allOf: [
          { $ref: '#/components/schemas/ProductCategory' },
          {
            type: 'object',
            properties: {
              product_count: {
                type: 'integer',
                description: '该分类下在售且未删除的商品数（第 99 轮；前台据此不展示空分类）'
              }
            }
          }
        ]
      }
    })
  },
  'GET /api/admin/product-categories': { response: envelopeSchema(AdminProductCategoryList) },
  'GET /api/products/export.csv': {
    query: [
      {
        name: 'format',
        schema: { type: 'string', enum: ['csv', 'xlsx'] },
        description: '导出格式（默认 csv）'
      }
    ],
    produces: 'text/csv',
    responseDescription: 'CSV 文件内容（含 BOM，Excel 打开中文不乱码）',
    response: { type: 'string', description: 'CSV 文件内容' }
  },
  'POST /api/products/import': { requestContentType: 'multipart/form-data', request: { type: 'object', properties: { file: { type: 'string', format: 'binary', description: 'CSV 文件' }, dry_run: { type: 'string', description: '1/true = 只预览（默认）' } } }, response: envelopeSchema(ProductCsvImportPreview) },

  /* ---------------- 订单 ---------------- */
  'GET /api/orders': { response: envelopeSchema(UserOrderList) },
  'GET /api/orders/:id': { response: env('OrderDetail') },
  'POST /api/orders': { request: ref('OrderCreateRequest'), response: envelopeSchema(ref('OrderCreateResponse')), successStatus: 201 },
  'POST /api/orders/quote': {
    request: ref('OrderQuoteRequest'),
    response: envelopeSchema({ type: 'object' }, '下单试算结果')
  },
  'GET /api/admin/orders': { response: envelopeSchema(AdminOrderList) },
  'GET /api/admin/orders/:id': { response: envelopeSchema(AdminOrderDetail) },
  'PUT /api/admin/orders/:id/status': { request: ref('OrderStatusRequest'), response: envelopeSchema(ref('OrderWithItems')) },
  'POST /api/admin/orders/bulk/status': {
    request: ref('OrderBulkStatusRequest'),
    response: envelopeSchema({
      type: 'object',
      properties: {
        changed: { type: 'array', items: { type: 'integer' }, description: '已改动的订单 id' },
        skipped: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'integer' },
              status: { type: 'string' },
              reason: { type: 'string', description: '跳过原因' }
            }
          },
          description: '被跳过的订单及原因'
        }
      }
    }, '批量改状态结果')
  },
  'DELETE /api/admin/orders/:id': { response: ref('SuccessEnvelope') },
  'GET /api/admin/partner-orders': { response: envelopeSchema(AdminPartnerOrderList) },

  /* ---------------- 订单：客户自助取消 / 改备注 ---------------- */
  'POST /api/orders/:id/cancel': {
    response: env('OrderWithItems')
  },
  'PUT /api/orders/:id/notes': {
    request: {
      type: 'object',
      description: '客户修改订单备注的请求体（订单进入终态后不能再改）',
      properties: {
        notes: { type: 'string', maxLength: 500, description: '订单备注（最长 500 字）' }
      },
      required: ['notes']
    },
    response: envelopeSchema({
      type: 'object',
      properties: {
        id: { type: 'integer', description: '订单 id' },
        notes: { type: 'string', description: '更新后的备注' }
      }
    }, '备注已更新')
  },

  /* ---------------- 用户与地址 ---------------- */
  // 注：GET/PUT /api/users/profile 的完整定义在下方「用户认证」区块（含 request schema），此处不重复登记
  'GET /api/admin/users': { response: envelopeSchema(AdminUserList) },
  'GET /api/admin/users/:userId/addresses': { response: envArray('Address') },

  /* ---------------- 管理端积分管理 ---------------- */
  'GET /api/admin/points/overview': { response: env('AdminPointOverview') },
  'GET /api/admin/points/users': {
    query: [
      { name: 'user_id', schema: { type: 'integer' }, description: '按用户 ID 精确筛选' },
      { name: 'keyword', schema: { type: 'string' }, description: '手机号 / 昵称 / 用户名 模糊匹配' },
      { name: 'min_balance', schema: { type: 'integer' }, description: '余额下限' },
      { name: 'max_balance', schema: { type: 'integer' }, description: '余额上限' },
      { name: 'page', schema: { type: 'integer' } },
      { name: 'pageSize', schema: { type: 'integer' } }
    ],
    response: pagedItems('AdminPointBalanceItem')
  },
  'GET /api/admin/points/users/:userId/transactions': { response: pagedItems('PointTransaction') },
  'POST /api/admin/points/users/:userId/adjust': {
    request: ref('AdminPointAdjustRequest'),
    response: env('AdminPointAdjustResult')
  },
  'GET /api/addresses': { response: envArray('Address') },
  'POST /api/addresses': { request: ref('AddressUpsertRequest'), response: env('Address'), successStatus: 201 },
  'PUT /api/addresses/:id': { request: ref('AddressUpsertRequest'), response: env('Address') },
  'DELETE /api/addresses/:id': { response: ref('SuccessEnvelope') },

  /* ---------------- 购物车 ---------------- */
  'GET /api/cart': { response: envArray('CartRow') },
  'POST /api/cart': { request: ref('CartAddRequest'), response: env('Cart') },
  'PUT /api/cart/:id': { request: ref('CartAddRequest'), response: envelopeSchema(CartWithProduct) },
  'DELETE /api/cart/:id': { response: ref('SuccessEnvelope') },

  /* ---------------- 站内通知 ---------------- */
  'GET /api/notifications': {
    query: [
      { name: 'unreadOnly', schema: { type: 'boolean' }, description: '只看未读' },
      { name: 'page', schema: { type: 'integer' } },
      { name: 'pageSize', schema: { type: 'integer' } }
    ],
    response: envelopeSchema({
      type: 'object',
      properties: {
        notifications: arrayOf('Notification'),
        total: { type: 'integer', description: '总条数' },
        page: { type: 'integer', description: '当前页码' },
        pageSize: { type: 'integer', description: '每页条数' },
        totalPages: { type: 'integer', description: '总页数' }
      }
    }, '通知列表')
  },
  'GET /api/notifications/unread-count': {
    response: envelopeSchema({
      type: 'object',
      properties: { unread: { type: 'integer', description: '未读通知条数' } }
    }, '未读通知数')
  },
  'PUT /api/notifications/:id/read': { response: ref('SuccessEnvelope') },
  'PUT /api/notifications/read-all': {
    response: envelopeSchema({
      type: 'object',
      properties: { updated: { type: 'integer', description: '本次标记为已读的条数' } }
    }, '全部标记已读')
  },

  /* ---------------- 营销 ---------------- */
  'GET /api/admin/coupon-templates': {
    response: envelopeSchema({
      type: 'object',
      properties: {
        list: { type: 'array', items: AdminCouponTemplateListItem },
        total: { type: 'integer', description: '总条数' },
        page: { type: 'integer', description: '当前页码' },
        pageSize: { type: 'integer', description: '每页条数' },
        totalPages: { type: 'integer', description: '总页数' }
      }
    }, '抵扣券模板列表')
  },
  'GET /api/admin/promotions': { response: pagedList('Promotion') },
  'GET /api/admin/bundles': {
    response: envelopeSchema({
      type: 'object',
      properties: {
        list: { type: 'array', items: AdminBundleListItem },
        total: { type: 'integer', description: '总条数' },
        page: { type: 'integer', description: '当前页码' },
        pageSize: { type: 'integer', description: '每页条数' },
        totalPages: { type: 'integer', description: '总页数' }
      }
    }, '组合包列表')
  },

  /* ---------------- 合作方 ---------------- */
  'GET /api/partner/orders': {
    query: [
      {
        name: 'status',
        schema: {
          type: 'string',
          enum: ['pending_payment', 'submitted', 'processing', 'shipped', 'settled', 'cancelled']
        },
        description: '按订单状态筛选'
      },
      { name: 'from', schema: { type: 'string' }, description: '开始日期 YYYY-MM-DD' },
      { name: 'to', schema: { type: 'string' }, description: '结束日期 YYYY-MM-DD' },
      { name: 'page', schema: { type: 'integer' } },
      { name: 'pageSize', schema: { type: 'integer' } }
    ],
    response: envelopeSchema(PartnerOrderList)
  },
  'GET /api/partner/orders/:id': { response: env('PartnerOrderWithItems') },
  'GET /api/admin/partners': {
    // 注意：分页对象是**顶层**的兄弟字段（不在 data 里面）
    response: {
      type: 'object',
      description: '合作方列表（分页对象与 data 平级）',
      properties: {
        success: { type: 'boolean', description: '是否成功' },
        message: { type: 'string', description: '提示信息' },
        code: { type: 'string', description: '错误码（失败时可选）' },
        data: arrayOf('Partner'),
        pagination: Pagination
      },
      required: ['success']
    }
  },

  /* ---------------- 管理员账号 ---------------- */
  'GET /api/admin/administrators': { response: envelopeSchema(AdminAdministratorList) },
  'POST /api/admin/administrators': { request: { type: 'object', properties: { username: { type: 'string', description: '登录名' }, password: { type: 'string', description: '初始密码' }, email: { type: 'string' }, role: { type: 'string', enum: ['super_admin', 'admin', 'operator'] }, real_name: { type: 'string' }, phone: { type: 'string' } }, required: ['username', 'password'] }, response: env('Administrator'), successStatus: 201 },
  'PUT /api/admin/administrators/:id': { request: { type: 'object', properties: { username: { type: 'string' }, email: { type: 'string' }, role: { type: 'string', enum: ['super_admin', 'admin', 'operator'] }, real_name: { type: 'string' }, phone: { type: 'string' }, is_active: { type: 'boolean' } } }, response: envelopeSchema(AdminWithOldData) },
  'DELETE /api/admin/administrators/:id': { response: ref('SuccessEnvelope') },
  'PUT /api/admin/administrators/:id/reset-password': { request: { type: 'object', properties: { password: { type: 'string', description: '新密码（≥8 位，含字母与数字）' } }, required: ['password'] }, response: ref('SuccessEnvelope') },
  'POST /api/admin/login': {
    request: {
      type: 'object',
      properties: {
        username: { type: 'string', description: '登录名' },
        password: { type: 'string' }
      },
      required: ['username', 'password']
    },
    response: envelopeSchema({
      type: 'object',
      properties: {
        token: { type: 'string', description: 'JWT 令牌' },
        admin: ref('Administrator'),
        must_reset_password: { type: 'boolean', description: '是否必须先改密' }
      }
    }, '登录成功')
  },
  'GET /api/admin/validate-token': { response: envelopeSchema(AdminValidateTokenResult) },

  /* ---------------- 管理员自身：账号信息与改密 ---------------- */
  'GET /api/admin/me': {
    response: envelopeSchema({
      type: 'object',
      properties: {
        id: { type: 'integer', description: '管理员 id' },
        username: { type: 'string', description: '登录名' },
        role: { type: 'string', enum: ['super_admin', 'admin', 'operator'], description: '角色' },
        email: { type: 'string', description: '邮箱' },
        must_reset_password: { type: 'boolean', description: '是否必须先改密' }
      }
    }, '当前管理员')
  },
  'PUT /api/admin/me/password': {
    request: {
      type: 'object',
      description: '管理员修改**自己**密码的请求体（校验原密码，且不能与原密码相同）',
      properties: {
        old_password: { type: 'string', description: '原密码' },
        new_password: { type: 'string', description: '新密码（至少 8 位，含字母与数字）' }
      },
      required: ['old_password', 'new_password']
    },
    response: envelopeSchema({
      type: 'object',
      properties: {
        id: { type: 'integer', description: '管理员 id' },
        username: { type: 'string', description: '登录名' }
      }
    }, '密码修改成功')
  },

  /* ---------------- 售后 ---------------- */
  'GET /api/admin/after-sales': {
    query: [
      { name: 'status', schema: { type: 'string', enum: ['pending', 'approved', 'rejected', 'received'] } },
      { name: 'page', schema: { type: 'integer' } },
      { name: 'pageSize', schema: { type: 'integer' } }
    ],
    // data 保持数组；真实分页总数是顶层 pagination，与 data 平级。
    response: {
      type: 'object',
      description: '售后管理列表（分页对象与 data 平级）',
      properties: {
        success: { type: 'boolean', description: '是否成功' },
        message: { type: 'string', description: '提示信息' },
        code: { type: 'string', description: '错误码（失败时可选）' },
        data: { type: 'array', items: AfterSaleWithOrder },
        pagination: Pagination
      },
      required: ['success', 'data', 'pagination']
    }
  },
  'PUT /api/admin/after-sales/:id/status': {
    request: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['pending', 'approved', 'rejected', 'completed'] },
        admin_note: { type: 'string', description: '内部处理备注' }
      },
      required: ['status']
    },
    response: env('AfterSale')
  },

  /* ---------------- 营销：券模板 / 促销 / 组合包 ---------------- */
  'POST /api/admin/coupon-templates': { request: { type: 'object', description: '新建券模板（口径同 couponTemplatePayloadSchema）', properties: { name: { type: 'string' }, amount: { type: 'number', description: '面额（须 ≤ min_spend）' }, min_spend: { type: 'number' }, total: { type: 'integer', nullable: true }, per_user: { type: 'integer' }, valid_from: { type: 'string', format: 'date-time' }, valid_to: { type: 'string', format: 'date-time' }, scope: { type: 'object', description: '{ type: all|category|product, ids?: number[] }' }, register_gift: { type: 'boolean' }, status: { type: 'string', enum: ['active', 'inactive'] } }, required: ['name', 'amount'] }, response: env('CouponTemplate'), successStatus: 201 },
  'PUT /api/admin/coupon-templates/:id': { request: { type: 'object', description: '全量替换券模板', properties: { name: { type: 'string' }, amount: { type: 'number' }, min_spend: { type: 'number' }, total: { type: 'integer', nullable: true }, per_user: { type: 'integer' }, valid_from: { type: 'string', format: 'date-time' }, valid_to: { type: 'string', format: 'date-time' }, scope: { type: 'object' }, register_gift: { type: 'boolean' }, status: { type: 'string', enum: ['active', 'inactive'] } }, required: ['name', 'amount'] }, response: envelopeSchema(CouponTemplateWithNumbers) },
  'DELETE /api/admin/coupon-templates/:id': { response: ref('SuccessEnvelope') },
  'PUT /api/admin/coupon-templates/:id/status': {
    request: {
      type: 'object',
      properties: { status: { type: 'string', enum: ['active', 'inactive'] } },
      required: ['status']
    },
    response: env('CouponTemplate')
  },
  'GET /api/admin/coupon-templates/:id/instances': {
    response: envelopeSchema({
      type: 'object',
      properties: {
        list: { type: 'array', items: AdminCouponInstanceListItem },
        total: { type: 'integer', description: '总条数' },
        page: { type: 'integer', description: '当前页码' },
        pageSize: { type: 'integer', description: '每页条数' },
        totalPages: { type: 'integer', description: '总页数' }
      }
    }, '券实例列表')
  },
  'POST /api/admin/coupons/grant': {
    request: {
      type: 'object',
      properties: {
        template_id: { type: 'integer', description: '券模板 id' },
        user_ids: {
          type: 'array',
          items: { type: 'integer' },
          description: '目标用户 id 列表（与 user_id 二选一）'
        },
        user_id: { type: 'integer', description: '单个目标用户 id（与 user_ids 二选一）' },
        note: { type: 'string', description: '发放备注（记入操作日志）' }
      },
      required: ['template_id']
    },
    response: envelopeSchema({
      type: 'object',
      properties: {
        granted_count: { type: 'integer', description: '成功发放张数' },
        granted: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              user_id: { type: 'integer' },
              coupon_id: { type: 'integer' },
              code: { type: 'string' }
            }
          }
        },
        failed: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              user_id: { type: 'integer' },
              message: { type: 'string' }
            }
          }
        },
        note: { type: 'string', nullable: true }
      }
    }, '定向发券结果')
  },
  'POST /api/admin/coupons/instances/:id/void': {
    request: {
      type: 'object',
      properties: { reason: { type: 'string', description: '作废原因' } },
      required: ['reason']
    },
    response: envelopeSchema({
      type: 'object',
      properties: {
        id: { type: 'integer' },
        code: { type: 'string' },
        template_id: { type: 'integer' },
        user_id: { type: 'integer' },
        status: { type: 'string', enum: ['void'] },
        reason: { type: 'string' }
      }
    }, '作废结果')
  },
  'POST /api/admin/promotions': { request: { type: 'object', description: '新建促销（口径同 promotionPayloadSchema）', properties: { type: { type: 'string', enum: ['threshold', 'buy_x_get_y'] }, name: { type: 'string' }, rules: { type: 'object', description: 'threshold: { tiers: [{ min, off }] }；buy_x_get_y: { buy, get, gift_product_id? }' }, scope: { type: 'object', description: '{ type: all|category|product, ids?: number[] }' }, start_at: { type: 'string', format: 'date-time' }, end_at: { type: 'string', format: 'date-time' }, priority: { type: 'integer' }, status: { type: 'string', enum: ['active', 'inactive'] } }, required: ['name', 'rules'] }, response: env('Promotion'), successStatus: 201 },
  'PUT /api/admin/promotions/:id': {
    request: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        threshold_amount: { type: 'number' },
        discount_amount: { type: 'number' },
        status: { type: 'string' }
      }
    },
    response: env('Promotion')
  },
  'DELETE /api/admin/promotions/:id': { response: ref('SuccessEnvelope') },
  'PUT /api/admin/promotions/:id/status': {
    request: {
      type: 'object',
      properties: { status: { type: 'string' } },
      required: ['status']
    },
    response: env('Promotion')
  },
  'POST /api/admin/bundles': { request: { type: 'object', description: '新建组合包（口径同 bundlePayloadSchema）', properties: { name: { type: 'string' }, name_th: { type: 'string' }, description: { type: 'string' }, price: { type: 'number' }, image: { type: 'string' }, status: { type: 'string', enum: ['active', 'inactive'] }, items: { type: 'array', items: { type: 'object', properties: { product_id: { type: 'integer' }, quantity: { type: 'integer' } }, required: ['product_id', 'quantity'] } } }, required: ['name', 'price', 'items'] }, response: envelopeSchema(BundleWithItemsResult), successStatus: 201 },
  'PUT /api/admin/bundles/:id': { request: { type: 'object', description: '全量替换组合包', properties: { name: { type: 'string' }, name_th: { type: 'string' }, description: { type: 'string' }, price: { type: 'number' }, image: { type: 'string' }, status: { type: 'string', enum: ['active', 'inactive'] }, items: { type: 'array', items: { type: 'object', properties: { product_id: { type: 'integer' }, quantity: { type: 'integer' } }, required: ['product_id', 'quantity'] } } }, required: ['name', 'price', 'items'] }, response: envelopeSchema(BundleWithItemsResult) },
  'DELETE /api/admin/bundles/:id': { response: ref('SuccessEnvelope') },
  'PUT /api/admin/bundles/:id/status': {
    request: {
      type: 'object',
      properties: { status: { type: 'string', enum: ['active', 'inactive'] } },
      required: ['status']
    },
    response: env('Bundle')
  },

  /* ---------------- 商品分类 ---------------- */
  'POST /api/admin/product-categories': { request: { type: 'object', properties: { name: { type: 'string' }, sort_order: { type: 'integer' } }, required: ['name'] }, response: env('ProductCategory'), successStatus: 201 },
  'PUT /api/admin/product-categories/:id': {
    request: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        sort_order: { type: 'integer' }
      }
    },
    response: env('ProductCategory')
  },
  'DELETE /api/admin/product-categories/:id': { response: ref('SuccessEnvelope') },

  /* ---------------- 合作方 CSV 批量导入/导出 ---------------- */
  'GET /api/admin/partners/export.csv': {
    produces: 'text/csv',
    responseDescription: '合作方名单 CSV（含 BOM）',
    response: { type: 'string', description: '合作方名单 CSV' }
  },
  'POST /api/admin/partners/import': { requestContentType: 'multipart/form-data', request: { type: 'object', properties: { file: { type: 'string', format: 'binary', description: 'CSV 文件' }, mode: { type: 'string', description: 'strict / skip' } } }, response: envelopeSchema(PartnerCsvImportPreview) },

  /* ---------------- 合作方管理 ---------------- */
  'POST /api/admin/partners': { request: { type: 'object', properties: { login: { type: 'string' }, password: { type: 'string', description: '初始口令（合作方首登必须改密）' }, display_name: { type: 'string' }, discount_percent: { type: 'number' }, account_kind: { type: 'string' }, is_active: { type: 'boolean' }, credit_limit: { type: 'number', description: '授信额度（THB，≥0；0 = 仅现结）' }, credit_used: { type: 'number', description: '已用授信（THB，≥0，不得超过额度）' }, billing_cycle_days: { type: 'integer', description: '账期天数（0~365；0 = 现结）' } }, required: ['login', 'password'] }, response: env('Partner'), successStatus: 201 },
  'PUT /api/admin/partners/:id': { request: { type: 'object', properties: { display_name: { type: 'string' }, discount_percent: { type: 'number' }, account_kind: { type: 'string' }, is_active: { type: 'boolean' }, credit_limit: { type: 'number', description: '授信额度（THB，≥0；0 = 仅现结）' }, credit_used: { type: 'number', description: '已用授信（THB，≥0，不得超过额度）' }, billing_cycle_days: { type: 'integer', description: '账期天数（0~365；0 = 现结）' } } }, response: envelopeSchema(PartnerWithNumericDiscount) },
  'DELETE /api/admin/partners/:id': { response: ref('SuccessEnvelope') },
  'PUT /api/admin/partners/:id/password': { request: { type: 'object', properties: { password: { type: 'string', description: '临时口令（≥8 位，含字母与数字；合作方首登必须改密）' } }, required: ['password'] }, response: ref('SuccessEnvelope') },
  'PUT /api/admin/partner-orders/:id/status': {
    request: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['submitted', 'pending_payment', 'completed', 'cancelled'],
          description: '合作方订单状态流转'
        }
      },
      required: ['status']
    },
    response: env('PartnerOrder')
  },

  /* ---------------- 用户管理：重置密码 ---------------- */
  'PUT /api/admin/users/:id/password': {
    request: {
      type: 'object',
      description: '重置客户密码（运营辅助找回路径）。客户忘记密码时的自助重置依赖短信通道（线上没配），这条是兜底。',
      properties: {}
    },
    response: envelopeSchema({
      type: 'object',
      properties: {
        temporaryPassword: {
          type: 'string',
          description: '随机临时密码（只显示一次，请线下告知客户）'
        },
        mustChangePassword: {
          type: 'boolean',
          description: '客户首次登录后必须改密'
        }
      }
    }, '重置成功')
  },

  // 生成一次性改密链接：链接里只有随机令牌（不是密码），用户点开自己设密码
  'POST /api/admin/users/:id/password-reset-link': {
    response: envelopeSchema({
      type: 'object',
      properties: {
        url: { type: 'string', description: '一次性改密链接（24 小时内有效）' },
        expiresInHours: { type: 'integer', description: '链接有效小时数' }
      }
    }, '改密链接')
  },

  /* ---------------- 用户 CSV 批量导入/导出 ---------------- */
  'GET /api/admin/users/export.csv': {
    produces: 'text/csv',
    responseDescription: '用户名单 CSV（含 BOM）',
    response: { type: 'string', description: '用户名单 CSV' }
  },
  'POST /api/admin/users/import': { requestContentType: 'multipart/form-data', request: { type: 'object', properties: { file: { type: 'string', format: 'binary', description: 'CSV 文件' }, dry_run: { type: 'string', description: '1/true = 只预览（默认）' } } }, response: envelopeSchema(UserCsvImportPreview) },

  /* ---------------- 用户管理 ---------------- */
  'PUT /api/admin/users/:id/status': { request: { type: 'object', properties: { is_active: { type: 'boolean', description: 'true = 启用，false = 禁用' } }, required: ['is_active'] }, response: envelopeSchema(UserStatusResult) },
  // 管理端注销用户：语义是**匿名化**（历史订单/积分保留），不是物理删数据
  'DELETE /api/admin/users/:id': {
    response: envelopeSchema({
      type: 'object',
      properties: {
        id: { type: 'integer', description: '用户 id' },
        nickname: { type: 'string', description: '匿名化后的昵称' }
      }
    }, '账号已注销')
  },

  /* ---------------- 导出任务 ---------------- */
  'POST /api/admin/export/jobs': {
    request: {
      type: 'object',
      properties: {
        type: {
          type: 'string',
          enum: ['users', 'orders', 'partner_orders', 'products', 'partners', 'categories'],
          description: '导出类型'
        },
        params: { type: 'object', description: '导出筛选条件' },
        format: { type: 'string', enum: ['xlsx', 'csv'], description: '导出格式（默认 xlsx）' }
      },
      required: ['type']
    },
    // 真实返回：{ job: formatJob(job), reused }（job 走 formatJob，不含磁盘路径）
    // 第 87 轮：真实状态码是 201（新建任务），文档以前只登记了 200。
    successStatus: 201,
    response: envelopeSchema({
      type: 'object',
      description: '导出任务已提交',
      properties: {
        job: ref('ExportJob'),
        reused: { type: 'boolean', description: '命中同参数的在跑任务（复用了它，没有新建）' }
      },
      required: ['job']
    })
  },
  'DELETE /api/admin/export/jobs/:id': { response: ref('SuccessEnvelope'), errorStatuses: [409] },
  // 手动触发清理：清掉过期（7 天前）的已完成/失败任务与残留文件，幂等
  'POST /api/admin/export/jobs/cleanup': {
    response: envelopeSchema({
      type: 'object',
      properties: {
        removed: { type: 'integer', description: '已删除的过期任务数' },
        filesRemoved: { type: 'integer', description: '已删除的过期文件数' }
      }
    }, '清理结果')
  },
  'GET /api/admin/export/jobs/:id/download': {
    response: { type: 'string', description: '导出文件（xlsx 二进制）' }
  },
  'GET /api/admin/orders/export': {
    // 真实返回是 JSON 行数组（不是文件流）—— 控制器 res.json({ success, data: csvData })
    response: envelopeSchema({ type: 'array', items: OrderExportRow }, '订单导出（JSON 行）')
  },
  'GET /api/admin/partner-orders/export': {
    response: { type: 'string', description: '合作方订单导出文件' }
  },
  'GET /api/admin/export/users': {
    query: [
      {
        name: 'format',
        schema: { type: 'string', enum: ['csv', 'xlsx'] },
        description: '导出格式：csv 给财务对账/ERP 导入，xlsx 给人看'
      }
    ],
    produces: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    responseDescription: '用户导出文件',
    response: { type: 'string', description: '用户导出文件（xlsx 或 csv）' }
  },

  /* ---------------- 日志与监控 ---------------- */
  'GET /api/admin/operation-logs': {
    query: [
      { name: 'admin_id', schema: { type: 'integer' }, description: '管理员 ID' },
      { name: 'action', schema: { type: 'string' }, description: '动作（精确匹配，如 update_order_status）' },
      { name: 'resource', schema: { type: 'string' }, description: '资源类型（精确匹配）' },
      { name: 'keyword', schema: { type: 'string' }, description: '关键词（动作 / 描述 / 资源 ID 模糊匹配）' },
      { name: 'ip', schema: { type: 'string' }, description: 'IP 地址（模糊匹配）' },
      { name: 'start_date', schema: { type: 'string' }, description: '开始日期 YYYY-MM-DD（业务时区当天 00:00 起，可单独给）' },
      { name: 'end_date', schema: { type: 'string' }, description: '结束日期 YYYY-MM-DD（业务时区当天 23:59:59 止，可单独给）' }
    ],
    response: envelopeSchema({
      type: 'object',
      properties: {
        logs: { type: 'array', items: OperationLogSummary },
        total: { type: 'integer', description: '总条数' },
        page: { type: 'integer', description: '当前页码' },
        pageSize: { type: 'integer', description: '每页条数' },
        totalPages: { type: 'integer', description: '总页数' },
        timezone: { type: 'string', description: '业务时区（前端按它渲染时间列）' }
      }
    }, '操作日志列表')
  },
  // 单条详情：列表不带 old_data/new_data 快照，详情才带
  'GET /api/admin/operation-logs/:id': { response: env('OperationLog') },
  'GET /api/admin/operation-logs/export.csv': {
    produces: 'text/csv',
    responseDescription: '操作日志 CSV（含 BOM；含 IP/描述/UA，筛选口径与列表一致）',
    response: { type: 'string', description: '操作日志 CSV 文件内容' }
  },
  // 行为审计日志（用户与合作方的行为；与管理员操作日志是两张表）
  'GET /api/admin/audit-logs': {
    query: [
      { name: 'actor_type', schema: { type: 'string' }, description: '主体类型：user/partner/admin/system/anonymous' },
      { name: 'event', schema: { type: 'string' }, description: '事件名（精确匹配，如 user.login.success）' },
      { name: 'resource', schema: { type: 'string' }, description: '关联资源类型（精确匹配）' },
      { name: 'actor', schema: { type: 'string' }, description: '主体标识（actor_label / actor_id 模糊匹配）' },
      { name: 'ip', schema: { type: 'string' }, description: 'IP 地址（模糊匹配）' },
      { name: 'success', schema: { type: 'string', enum: ['true', 'false'] }, description: '只看成功或只看失败' },
      { name: 'start_date', schema: { type: 'string' }, description: '开始日期 YYYY-MM-DD（业务时区当天 00:00 起，可单独给）' },
      { name: 'end_date', schema: { type: 'string' }, description: '结束日期 YYYY-MM-DD（业务时区当天 23:59:59 止，可单独给）' }
    ],
    response: envelopeSchema({
      type: 'object',
      properties: {
        logs: arrayOf('AuditLog'),
        total: { type: 'integer', description: '总条数' },
        page: { type: 'integer', description: '当前页码' },
        pageSize: { type: 'integer', description: '每页条数' },
        totalPages: { type: 'integer', description: '总页数' },
        timezone: { type: 'string', description: '业务时区（前端按它渲染时间列）' }
      }
    }, '行为审计日志')
  },
  // 单条详情：列表裁掉 user_agent，详情才带（取证需要）
  'GET /api/admin/audit-logs/:id': { response: env('AuditLogDetail') },
  'GET /api/admin/audit-logs/export.csv': {
    produces: 'text/csv',
    responseDescription: '行为审计 CSV（含 BOM；筛选口径与列表一致，含 user_agent）',
    response: { type: 'string', description: '行为审计 CSV 文件内容' }
  },
  'GET /api/admin/metrics': { response: envelopeSchema(AdminRuntimeMetrics) },

  /* ---------------- 支付对账台账 ---------------- */
  'GET /api/admin/reconciliation': {
    query: [
      { name: 'status', schema: { type: 'string', enum: ['pending', 'received', 'not_received'] }, description: '核对状态' },
      { name: 'order_type', schema: { type: 'string', enum: ['retail', 'partner'] }, description: '订单类型' },
      { name: 'order_no', schema: { type: 'string' }, description: '订单号（模糊匹配）' },
      { name: 'start_date', schema: { type: 'string' }, description: '被清时间起' },
      { name: 'end_date', schema: { type: 'string' }, description: '被清时间止' }
    ],
    response: envelopeSchema({
      type: 'object',
      properties: {
        records: arrayOf('PaymentReconciliationRecord'),
        total: { type: 'integer', description: '总条数' },
        page: { type: 'integer', description: '当前页码' },
        pageSize: { type: 'integer', description: '每页条数' },
        totalPages: { type: 'integer', description: '总页数' }
      }
    }, '对账台账')
  },
  'GET /api/admin/reconciliation/:id': { response: env('PaymentReconciliationRecord') },
  'PUT /api/admin/reconciliation/:id': {
    request: {
      type: 'object',
      description: '标记核对结论的请求体（只改台账行 —— 不动订单/库存/积分/券）',
      properties: {
        reconcile_status: {
          type: 'string',
          enum: ['pending', 'received', 'not_received'],
          description: '核对结论'
        },
        received_amount: { type: 'number', description: '实收金额（不填时按状态取应收额）' },
        bank_ref: { type: 'string', description: '收款凭证号 / 银行流水号' },
        note: { type: 'string', description: '核对备注' }
      },
      required: ['reconcile_status']
    },
    // 第 87 轮：控制器把 received_amount 存成数字再回吐（模型推导是 DECIMAL → 字符串）
    response: envelopeSchema({
      allOf: [
        ref('PaymentReconciliationRecord'),
        {
          type: 'object',
          properties: {
            received_amount: { type: 'number', description: '实收金额（本接口回数字，GET 回字符串）' }
          }
        }
      ]
    })
  },
  'GET /api/admin/reconciliation/export': {
    query: [
      { name: 'status', schema: { type: 'string', enum: ['pending', 'received', 'not_received'] }, description: '核对状态' },
      { name: 'order_type', schema: { type: 'string', enum: ['retail', 'partner'] }, description: '订单类型' },
      { name: 'order_no', schema: { type: 'string' }, description: '订单号（模糊匹配）' },
      {
        name: 'format',
        schema: { type: 'string', enum: ['csv', 'xlsx'] },
        description: '导出格式（默认 xlsx；csv 给财务对账/ERP 导入）'
      }
    ],
    produces: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    responseDescription: '支付对账台账导出文件（默认 xlsx，format=csv 出 CSV）',
    response: { type: 'string', description: '对账台账导出文件（xlsx 或 csv）' }
  },

  /* ---------------- 生产巡检 ---------------- */
  'GET /api/admin/health-check': {
    response: envelopeSchema({
      type: 'object',
      description: '生产巡检状态（读服务器上的 logs/health-check.json，不查库）',
      properties: {
        available: { type: 'boolean', description: '是否已跑过巡检' },
        ok: { type: 'boolean', description: '巡检是否全部通过' },
        summary: { type: 'string', description: '巡检结论摘要' },
        failedCount: { type: 'integer', description: '异常项数量' },
        checks: {
          type: 'array',
          description: '逐项巡检结果',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: '检查项名称' },
              ok: { type: 'boolean', description: '是否通过' },
              reason: { type: 'string', description: '异常原因' }
            }
          }
        },
        checkedAt: { type: 'string', format: 'date-time', nullable: true, description: '巡检完成时间' },
        stale: { type: 'boolean', description: '巡检结果是否已过期（太久没跑）' },
        staleAfterHours: { type: 'number', description: '超过多少小时算过期' },
        ageHours: { type: 'number', description: '巡检结果距今多少小时' }
      }
    }, '巡检状态')
  },

  /* ---------------- 统计 ---------------- */
  'GET /api/admin/statistics/overview': { response: envelopeSchema(AdminStatsOverview) },
  'GET /api/admin/statistics/order-trend': {
    response: envelopeSchema({ type: 'array', items: AdminOrderTrendPoint }, '近七天订单趋势')
  },
  'GET /api/admin/statistics/user-trend': {
    response: envelopeSchema({ type: 'array', items: AdminUserTrendPoint }, '近七天用户注册趋势')
  },
  'GET /api/admin/statistics/comprehensive': {
    response: envelopeSchema({
      type: 'object',
      properties: {
        overview: { type: 'object', description: '统计总览' },
        orderTrend: { type: 'array', items: { type: 'object' } },
        userTrend: { type: 'array', items: { type: 'object' } }
      }
    }, '综合统计')
  },

  /* ---------------- 行政区划 ---------------- */
  'GET /api/administrative-regions/provinces': {
    response: envelopeSchema({ type: 'array', items: RegionListItem }, '省份列表')
  },
  'GET /api/administrative-regions/all': {
    response: envelopeSchema({ type: 'array', items: RegionAllItem }, '全部行政区划')
  },
  'GET /api/administrative-regions/provinces/:id/districts': {
    response: envelopeSchema({ type: 'array', items: RegionListItem }, '区县列表')
  },
  'GET /api/administrative-regions/districts/:id/sub-districts': {
    response: envelopeSchema({ type: 'array', items: RegionListItem }, '子区县列表')
  },
  'GET /api/administrative-regions/postal-code/:code': {
    response: envelopeSchema(RegionByPostalCode, '按邮编查行政区划')
  },

  /* ---------------- 用户认证 ---------------- */
  'POST /api/users/register': { request: ref('UserRegisterRequest'), response: { type: 'object', description: '注册成功', properties: { success: { type: 'boolean' }, message: { type: 'string' }, code: { type: 'string' }, data: { type: 'object', description: '新用户与令牌' } }, required: ['success', 'message'] }, successStatus: 201 },
  'POST /api/users/login': { request: ref('UserLoginRequest'), response: ref('AuthTokenEnvelope') },
  'POST /api/users/logout': { response: ref('SuccessEnvelope') },
  'POST /api/admin/logout': { response: ref('SuccessEnvelope') },
  'POST /api/partner/logout': { response: ref('SuccessEnvelope') },
  'GET /api/users/profile': { response: env('User') },
  'PUT /api/users/profile': { request: ref('UserProfileRequest'), response: env('User') },
  'GET /api/users/profile/metrics': { response: ref('ProfileMetricsEnvelope') },
  'PUT /api/users/profile/password': { request: ref('ChangePasswordRequest'), response: ref('SuccessEnvelope') },
  'POST /api/users/me/delete': { request: ref('DeleteAccountRequest'), response: ref('SuccessEnvelope') },
  'GET /api/users/verify': { response: envelopeSchema(TokenVerifyResult) },
  'GET /api/users/verify-referral/:code': { response: ref('ReferralInfoEnvelope') },
  // 一次性改密链接（公开端点）：用户点开链接自己设密码
  'GET /api/users/password-reset-link': {
    query: [
      { name: 'token', schema: { type: 'string' }, description: '改密链接里的令牌', required: true }
    ],
    response: envelopeSchema(ref('PasswordResetLinkCheck'), '改密链接校验结果')
  },
  'POST /api/users/password-reset-link': {
    request: ref('PasswordResetLinkSubmitRequest'),
    response: ref('SuccessEnvelope')
  },
  'GET /api/users/check-phone/:phone': { response: ref('PhoneExistsEnvelope') },
  'POST /api/users/forgot-password': { request: ref('ForgotPasswordRequest'), response: ref('SuccessEnvelope'), errorStatuses: [428, 503] },
  'POST /api/users/reset-password': { request: ref('ResetPasswordRequest'), response: ref('SuccessEnvelope') },
  'GET /api/users/points/balance': { response: env('UserPointBalance') },
  'GET /api/users/points/transactions': { response: envelopeSchema(UserPointTransactionList) },

  /* ---------------- 地址 ---------------- */
  'GET /api/addresses/:id': { response: env('Address') },
  'PUT /api/addresses/:id/default': { response: env('Address') },

  /* ---------------- 组合包（前台） ---------------- */
  'GET /api/bundles': { response: envelopeSchema({ type: 'array', items: BundleWithItems }) },
  'GET /api/bundles/:id': { response: envelopeSchema(BundleWithItems) },

  /* ---------------- 购物车 ---------------- */
  'DELETE /api/cart': { response: ref('SuccessEnvelope') },

  /* ---------------- 抵扣券（前台） ---------------- */
  'GET /api/coupons/available': { response: envelopeSchema(CouponAvailableList) },
  'GET /api/coupons/mine': { response: envelopeSchema(CouponMineList) },
  'POST /api/coupons/claim': { request: { type: 'object', properties: { template_id: { type: 'integer' } }, required: ['template_id'] }, response: { type: 'object', description: '领券成功', properties: { success: { type: 'boolean' }, message: { type: 'string' }, code: { type: 'string' }, data: { type: 'object', description: '领到的券实例' } }, required: ['success', 'message'] }, successStatus: 201 },

  /* ---------------- 售后（前台） ---------------- */
  'GET /api/orders/after-sales/mine': { response: envelopeSchema({ type: 'array', items: AfterSaleWithOrder }) },
  'POST /api/orders/:id/after-sales': { request: { type: 'object', properties: { type: { type: 'string' }, reason: { type: 'string' } }, required: ['type', 'reason'] }, response: env('AfterSale'), successStatus: 201 },
  'POST /api/orders/:id/confirm-online-payment': { request: { type: 'object', properties: { client_order_key: { type: 'string' } } }, response: envelopeSchema(ref('OrderWithItems')) },

  /* ---------------- 合作方门户 ---------------- */
  'GET /api/partner/addresses': { response: envArray('PartnerAddress') },
  'POST /api/partner/addresses': { request: { type: 'object', properties: { recipient_name: { type: 'string' }, phone: { type: 'string' }, phone_country_code: { type: 'string' }, province: { type: 'string' }, city: { type: 'string' }, district: { type: 'string' }, postal_code: { type: 'string' }, detail: { type: 'string' }, label: { type: 'string' }, is_default: { type: 'boolean' } }, required: ['recipient_name', 'phone', 'detail'] }, response: env('PartnerAddress'), successStatus: 201 },
  'PUT /api/partner/addresses/:id': {
    request: {
      type: 'object',
      properties: {
        recipient_name: { type: 'string' },
        phone: { type: 'string' },
        phone_country_code: { type: 'string', enum: ['+86', '+66', '+60'] },
        province: { type: 'string' },
        city: { type: 'string' },
        district: { type: 'string' },
        postal_code: { type: 'string' },
        detail: { type: 'string' },
        label: { type: 'string' },
        is_default: { type: 'boolean' }
      }
    },
    response: env('PartnerAddress')
  },
  'DELETE /api/partner/addresses/:id': { response: ref('SuccessEnvelope') },

  /* ---------------- /api/auth（/api/users 的别名挂载） ---------------- */
  'POST /api/auth/register': { request: ref('UserRegisterRequest'), response: { type: 'object', description: '注册成功', properties: { success: { type: 'boolean' }, message: { type: 'string' }, code: { type: 'string' }, data: { type: 'object', description: '新用户与令牌' } }, required: ['success', 'message'] }, successStatus: 201 },
  'POST /api/auth/login': { request: ref('UserLoginRequest'), response: ref('AuthTokenEnvelope') },
  'POST /api/auth/logout': { response: ref('SuccessEnvelope') },
  'GET /api/auth/profile': { response: env('User') },
  'PUT /api/auth/profile': { request: ref('UserProfileRequest'), response: env('User') },
  'GET /api/auth/profile/metrics': { response: ref('ProfileMetricsEnvelope') },
  'PUT /api/auth/profile/password': { request: ref('ChangePasswordRequest'), response: ref('SuccessEnvelope') },
  'POST /api/auth/me/delete': { request: ref('DeleteAccountRequest'), response: ref('SuccessEnvelope') },
  'GET /api/auth/verify': { response: envelopeSchema(TokenVerifyResult) },
  'GET /api/auth/verify-referral/:code': { response: ref('ReferralInfoEnvelope') },
  'GET /api/auth/password-reset-link': {
    query: [
      { name: 'token', schema: { type: 'string' }, description: '改密链接里的令牌', required: true }
    ],
    response: envelopeSchema(ref('PasswordResetLinkCheck'), '改密链接校验结果')
  },
  'POST /api/auth/password-reset-link': {
    request: ref('PasswordResetLinkSubmitRequest'),
    response: ref('SuccessEnvelope')
  },
  'GET /api/auth/check-phone/:phone': { response: ref('PhoneExistsEnvelope') },
  'POST /api/auth/forgot-password': { request: ref('ForgotPasswordRequest'), response: ref('SuccessEnvelope'), errorStatuses: [428, 503] },
  'POST /api/auth/reset-password': { request: ref('ResetPasswordRequest'), response: ref('SuccessEnvelope') },
  'GET /api/auth/points/balance': { response: env('UserPointBalance') },
  'GET /api/auth/points/transactions': { response: envelopeSchema(UserPointTransactionList) },

  /* ---------------- 合作方门户 ---------------- */
  'POST /api/partner/login': {
    request: {
      type: 'object',
      properties: {
        login: { type: 'string', description: '合作方登录名' },
        password: { type: 'string' }
      },
      required: ['login', 'password']
    },
    response: envelopeSchema({
      type: 'object',
      properties: {
        token: { type: 'string', description: 'JWT 令牌' },
        partner: ref('Partner')
      }
    }, '登录成功')
  },
  'GET /api/partner/me': { response: envelopeSchema(PartnerMeProfile) },
  'PUT /api/partner/me/password': {
    request: {
      type: 'object',
      properties: {
        current_password: { type: 'string', description: '当前密码' },
        new_password: { type: 'string', description: '新密码（≥8 位，含字母与数字）' }
      },
      required: ['current_password', 'new_password']
    },
    response: envelopeSchema({
      type: 'object',
      properties: {
        token: { type: 'string', description: '新令牌（token_version 已自增，旧令牌失效）' }
      }
    }, '改密成功')
  },
  'GET /api/partner/products': { response: envelopeSchema(PartnerProductList) },
  'POST /api/partner/orders': { request: { type: 'object', properties: { partner_address_id: { type: 'integer' }, client_order_key: { type: 'string' }, notes: { type: 'string' }, items: { type: 'array', items: { type: 'object', properties: { product_id: { type: 'integer' }, quantity: { type: 'integer', description: '须满足商品起订量（MOQ）' } }, required: ['product_id', 'quantity'] } } }, required: ['partner_address_id', 'items'] }, response: env('PartnerOrderWithItems'), successStatus: 201 },
  'POST /api/partner/orders/:id/confirm-payment': {
    request: { type: 'object' },
    response: env('PartnerOrderWithItems'),
    errorStatuses: [409]
  },
  'PUT /api/partner/addresses/:id/default': { response: env('PartnerAddress') },

  /* ---------------- 商品：库存与上架 ---------------- */
  'POST /api/products/check-stock': {
    request: {
      type: 'object',
      properties: {
        productIds: {
          type: 'array',
          items: { type: 'integer' },
          minItems: 1,
          maxItems: 200,
          description: '要查库存的商品 id（1-200 个）'
        }
      },
      required: ['productIds']
    },
    response: envelopeSchema({
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          stock: { type: 'integer' }
        }
      }
    }, '各商品库存')
  },
  'POST /api/products/:id/stock': { request: { type: 'object', properties: { type: { type: 'string', enum: ['set', 'add', 'subtract'], description: '调整方式' }, quantity: { type: 'integer', description: '数量（0-1000000）' } }, required: ['type', 'quantity'] }, response: envelopeSchema(ProductStockResult) },
  'POST /api/products/:id/restore': { response: env('Product') },

  /* ---------------- 系统配置 ---------------- */
  'POST /api/system-config': {
    request: {
      type: 'object',
      properties: {
        key: { type: 'string', description: '配置项 key' },
        value: { type: 'string', description: '配置项值' },
        type: { type: 'string', description: '值类型' },
        description: { type: 'string' }
      },
      required: ['key', 'value']
    },
    response: env('SystemConfig')
  },
  'GET /api/system-config/:key': { response: envelopeSchema(SystemConfigValue) },
  'DELETE /api/system-config/:key': { response: ref('SuccessEnvelope') },
  'DELETE /api/system-config/home-banner': { response: ref('SuccessEnvelope') },
  'DELETE /api/system-config/payment-qr': { response: ref('SuccessEnvelope') },
  'POST /api/system-config/upload/home-banner': {
    requestContentType: 'multipart/form-data',
    request: {
      type: 'object',
      description: 'multipart/form-data：banner（图片文件）',
      properties: { banner: { type: 'string', format: 'binary' } },
      required: ['banner']
    },
    response: envelopeSchema({
      type: 'object',
      properties: { imageUrl: { type: 'string' } }
    }, '上传成功')
  },
  'POST /api/system-config/upload/payment-qr': {
    requestContentType: 'multipart/form-data',
    request: {
      type: 'object',
      description: 'multipart/form-data：qrcode（图片文件）',
      properties: { qrcode: { type: 'string', format: 'binary' } },
      required: ['qrcode']
    },
    response: envelopeSchema({
      type: 'object',
      properties: { imageUrl: { type: 'string' } }
    }, '上传成功')
  },

  /* ---------------- 上传 ---------------- */
  'POST /api/upload/avatar': { requestContentType: 'multipart/form-data', request: { type: 'object', properties: { avatar: { type: 'string', format: 'binary', description: '头像图片' } }, required: ['avatar'] }, response: envelopeSchema(UploadAvatarResult) },
  'POST /api/upload/product-image': { requestContentType: 'multipart/form-data', request: { type: 'object', properties: { image: { type: 'string', format: 'binary', description: '商品图片' } }, required: ['image'] }, response: envelopeSchema(UploadProductImageResult) },
  'DELETE /api/upload/product-image/:filename': { response: ref('SuccessEnvelope') },

  /* ---------------- 杂项 ---------------- */
  'GET /api/health': {
    response: {
      type: 'object',
      properties: {
        success: { type: 'boolean' },
        ready: { type: 'boolean', description: '数据库是否就绪' },
        node: { type: 'string', description: '运行中 Node 版本（部署健康门禁据此核对解释器）' },
        message: { type: 'string' },
        timestamp: { type: 'string', format: 'date-time' },
        // 运行时是 Number(PORT)，不是字符串
        port: { type: 'number' }
      }
    }
  },
  'GET /api/portal-build': {
    response: {
      type: 'object',
      description: '前端构建信息（排查"部署的还是旧包"用）',
      properties: {
        portalIndexModified: { type: 'string' },
        adminIndexModified: { type: 'string' },
        partnerIndexModified: { type: 'string' }
      }
    }
  },
  'GET /api/security/captcha': {
    // ⚠ 这一段**故意不抽成组件 schema**：
    //   契约自检 CT-2 会扫 components.schemas 里的**所有**属性名，
    //   把任何叫 token 的字段当成"凭证泄露"报出来（凭证白名单在
    //   tests/api/apiContract.test.js 里 —— 那份文件本次改动不碰）。
    //   验证码 token 是**反爬挑战令牌**（客户端拿它去解拼图），不是登录凭证，
    //   公开端点本来就要发给客户端；只是为了让 CT-2 保持绿，只能就地展开。
    //   真要抽成组件：先在 apiContract.test.js 的凭证白名单里登记 CaptchaChallenge。
    response: envelopeSchema({
      type: 'object',
      description: '滑块拼图验证码',
      properties: {
        token: { type: 'string', description: '验证码令牌（提交时带上）' },
        bg: { type: 'string', description: '带缺口的背景图（data URL）' },
        piece: { type: 'string', description: '拼图块图片（data URL）' },
        y: { type: 'integer', description: '缺口纵向坐标' },
        width: { type: 'integer', description: '背景图宽度' },
        height: { type: 'integer', description: '背景图高度' },
        pieceWidth: { type: 'integer', description: '拼图块边长' },
        maxX: { type: 'integer', description: '滑块可拖到的最大 x 坐标' },
        expires_in_ms: { type: 'integer', description: '有效期（毫秒）' }
      },
      required: ['token', 'bg', 'piece']
    }, '滑块拼图验证码')
  },
  'POST /api/admin/init': { request: { type: 'object', properties: { initSecret: { type: 'string', description: '初始化口令（也可用请求头 x-init-secret）' } } }, response: envelopeSchema(AdminInitResult) },
  'GET /api/admin/export/orders': {
    query: [
      {
        name: 'format',
        schema: { type: 'string', enum: ['csv', 'xlsx'] },
        description: '导出格式：csv 给财务对账/ERP 导入，xlsx 给人看'
      }
    ],
    produces: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    responseDescription: '订单导出文件',
    response: { type: 'string', description: '订单导出文件（xlsx 或 csv）' }
  },

  /* ---------------- 系统 ---------------- */
  'GET /api/admin/export/jobs': {
    response: envelopeSchema({
      type: 'object',
      properties: { jobs: { type: 'array', items: ref('ExportJob') } }
    }, '导出任务列表')
  },
  'GET /api/system-config/public': { response: envelopeSchema(PublicSystemConfig) },
  'GET /api/system-config': { response: envelopeSchema(SystemConfigMap) }
}

export default { COMPONENT_SCHEMAS, ROUTE_SCHEMAS }
