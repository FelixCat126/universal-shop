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
import ExportJob from '../models/ExportJob.js'
import SystemConfig from '../models/SystemConfig.js'
import Administrator from '../models/Administrator.js'
import AfterSale from '../models/AfterSale.js'
import OperationLog from '../models/OperationLog.js'
import PartnerAddress from '../models/PartnerAddress.js'
import PartnerOrderItem from '../models/PartnerOrderItem.js'
import PointTransaction from '../models/PointTransaction.js'
import UserCoupon from '../models/UserCoupon.js'
import UserPointBalance from '../models/UserPointBalance.js'
import AdministrativeRegion from '../models/AdministrativeRegion.js'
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
  // 订单详情 = 订单本体 + 订单行 + 关联用户（详情接口实际返回的就是这个形状）
  OrderDetail: {
    allOf: [
      ref('Order'),
      {
        type: 'object',
        properties: {
          items: arrayOf('OrderItem'),
          user: ref('User')
        }
      }
    ],
    description: '订单详情（含订单行与关联用户）'
  },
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
      order: ref('Order'),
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
          items: arrayOf('OrderItem')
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
  ExportJob: modelToSchema(ExportJob, {
    name: 'ExportJob',
    extra: { description: '异步导出任务' }
  }),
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
    extra: { description: '行为审计日志（用户与合作方）' }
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
  UserPointBalance: modelToSchema(UserPointBalance, {
    name: 'UserPointBalance',
    extra: { description: '用户积分余额' }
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
  AdministrativeRegion: modelToSchema(AdministrativeRegion, {
    name: 'AdministrativeRegion',
    extra: { description: '行政区划' }
  }),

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
  ForgotPasswordRequest: {
    type: 'object',
    description: '发起密码重置',
    properties: {
      email: { type: 'string' },
      phone: { type: 'string' },
      country_code: { type: 'string', enum: ['+86', '+66', '+60'] }
    }
  },
  ResetPasswordRequest: {
    type: 'object',
    description: '用重置令牌设置新密码',
    properties: {
      token: { type: 'string', description: '重置令牌' },
      password: { type: 'string', description: '新密码' }
    },
    required: ['token', 'password']
  },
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
      orderCount: { type: 'integer' },
      totalSpent: { type: 'string' },
      couponCount: { type: 'integer' },
      points: { type: 'integer' }
    }
  }, '个人中心指标'),
  ReferralInfoEnvelope: envelopeSchema({
    type: 'object',
    properties: {
      username: { type: 'string' },
      referral_code: { type: 'string' }
    }
  }, '推荐码信息'),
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
      code: { type: 'string', description: '错误码' }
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
  }
}

/* ------------------------------------------------------------------ */
/* 路由登记：'METHOD /path' → { request?, response? }                  */
/* ------------------------------------------------------------------ */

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
 * 自定义 key 的分页信封（products / orders 用的是自己的 key）
 */
function pagedAs (name, key, extraProps = {}) {
  return envelopeSchema({
    type: 'object',
    properties: {
      [key]: arrayOf(name),
      total: { type: 'integer', description: '总条数' },
      page: { type: 'integer', description: '当前页码' },
      ...(key === 'products' ? { pageSize: { type: 'integer' } } : {}),
      totalPages: { type: 'integer', description: '总页数' },
      ...extraProps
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
  'GET /api/products': { response: pagedAs('Product', 'products') },
  'GET /api/products/:id': { response: env('Product') },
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
  'POST /api/products': { request: ref('ProductCreateRequest'), response: env('Product') },
  'PUT /api/products/:id': { request: ref('ProductCreateRequest'), response: env('Product') },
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
          items: { type: 'object' }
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
  'POST /api/products/bulk': {
    request: ref('ProductBulkRequest'),
    response: envelopeSchema({
      type: 'object',
      properties: {
        changed: { type: 'array', items: { type: 'integer' } },
        skipped: { type: 'array', items: { type: 'object' } }
      }
    }, '批量操作结果')
  },
  'GET /api/product-categories': { response: envArray('ProductCategory') },
  'GET /api/admin/product-categories': { response: envArray('ProductCategory') },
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
  'POST /api/products/import': {
    requestContentType: 'multipart/form-data',
    request: {
      type: 'object',
      description: 'multipart/form-data：file（CSV 文件）+ dry_run（1 = 只预览不落库）',
      properties: {
        file: { type: 'string', format: 'binary', description: 'CSV 文件（第一行是表头）' },
        dry_run: { type: 'string', enum: ['1', 'false'], description: '1 = 只校验预览，false = 真正导入' },
        mode: {
          type: 'string',
          enum: ['strict', 'skip'],
          description: 'strict = 有问题整批不落库（默认）；skip = 跳过有问题的行并逐条回报'
        }
      },
      required: ['file']
    },
    response: envelopeSchema({
      type: 'object',
      properties: {
        totalRows: { type: 'integer', description: 'CSV 数据行数' },
        validCount: { type: 'integer', description: '可导入的行数' },
        invalidCount: { type: 'integer', description: '有问题的行数' },
        createCount: { type: 'integer', description: '将新建的行数' },
        updateCount: { type: 'integer', description: '将更新的行数' },
        invalid: {
          type: 'array',
          description: '有问题的行（逐行给出原因）',
          items: {
            type: 'object',
            properties: {
              rowNumber: { type: 'integer', description: 'CSV 里的行号（含表头，从 2 开始）' },
              name: { type: 'string' },
              errors: { type: 'array', items: { type: 'string' }, description: '问题原因' }
            }
          }
        },
        valid: {
          type: 'array',
          description: '可导入的行',
          items: {
            type: 'object',
            properties: {
              rowNumber: { type: 'integer' },
              action: { type: 'string', enum: ['create', 'update'] },
              name: { type: 'string' },
              price: { type: 'number' },
              stock: { type: 'integer' }
            }
          }
        }
      }
    }, '导入预览 / 导入结果')
  },

  /* ---------------- 订单 ---------------- */
  'GET /api/orders': {
    response: pagedAs('Order', 'orders', {
      spent_thb_sum: { type: 'number', description: '累计消费（THB）' }
    })
  },
  'GET /api/orders/:id': { response: env('OrderDetail') },
  'POST /api/orders': {
    request: ref('OrderCreateRequest'),
    // data 是 { order, deduplicated?, user?, token?, autoRegistered?, accountReused? }
    response: env('OrderCreateResponse')
  },
  'POST /api/orders/quote': {
    request: ref('OrderQuoteRequest'),
    response: envelopeSchema({ type: 'object' }, '下单试算结果')
  },
  'GET /api/admin/orders': {
    response: pagedAs('Order', 'orders', {
      stats: { type: 'object', description: '全量聚合统计' }
    })
  },
  'GET /api/admin/orders/:id': { response: env('OrderDetail') },
  'PUT /api/admin/orders/:id/status': {
    request: ref('OrderStatusRequest'),
    response: env('Order')
  },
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
  'GET /api/admin/partner-orders': { response: pagedList('PartnerOrder') },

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
  'GET /api/admin/users': { response: pagedList('User') },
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
  'POST /api/addresses': { request: ref('AddressUpsertRequest'), response: env('Address') },
  'PUT /api/addresses/:id': { request: ref('AddressUpsertRequest'), response: env('Address') },
  'DELETE /api/addresses/:id': { response: ref('SuccessEnvelope') },

  /* ---------------- 购物车 ---------------- */
  'GET /api/cart': { response: envArray('Cart') },
  'POST /api/cart': { request: ref('CartAddRequest'), response: env('Cart') },
  'PUT /api/cart/:id': { request: ref('CartAddRequest'), response: env('Cart') },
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
  'GET /api/admin/coupon-templates': { response: pagedList('CouponTemplate') },
  'GET /api/admin/promotions': { response: pagedList('Promotion') },
  'GET /api/admin/bundles': { response: pagedList('Bundle') },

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
    response: pagedList('PartnerOrderWithItems')
  },
  'GET /api/partner/orders/:id': { response: env('PartnerOrderWithItems') },
  'GET /api/admin/partners': { response: envArray('Partner') },

  /* ---------------- 管理员账号 ---------------- */
  'GET /api/admin/administrators': { response: pagedList('Administrator') },
  'POST /api/admin/administrators': {
    request: {
      type: 'object',
      properties: {
        username: { type: 'string', description: '登录名' },
        password: { type: 'string', description: '初始密码' },
        email: { type: 'string' },
        role: { type: 'string', enum: ['super_admin', 'admin', 'operator'] },
        real_name: { type: 'string' },
        phone: { type: 'string' }
      },
      required: ['username', 'password']
    },
    response: env('Administrator')
  },
  'PUT /api/admin/administrators/:id': {
    request: {
      type: 'object',
      properties: {
        email: { type: 'string' },
        role: { type: 'string', enum: ['super_admin', 'admin', 'operator'] },
        real_name: { type: 'string' },
        phone: { type: 'string' },
        is_active: { type: 'boolean' }
      }
    },
    response: env('Administrator')
  },
  'DELETE /api/admin/administrators/:id': { response: ref('SuccessEnvelope') },
  'PUT /api/admin/administrators/:id/reset-password': {
    request: {
      type: 'object',
      properties: { newPassword: { type: 'string', description: '新密码' } },
      required: ['newPassword']
    },
    response: ref('SuccessEnvelope')
  },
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
        admin: ref('Administrator')
      }
    }, '登录成功')
  },
  'GET /api/admin/validate-token': {
    response: envelopeSchema({
      type: 'object',
      properties: { admin: ref('Administrator') }
    }, '当前管理员')
  },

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
  'GET /api/admin/after-sales': { response: pagedList('AfterSale') },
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
  'POST /api/admin/coupon-templates': {
    request: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        amount: { type: 'number', description: '抵扣金额' },
        min_spend: { type: 'number', description: '最低消费' },
        total: { type: 'integer', description: '发放总量（null = 不限）' },
        per_user: { type: 'integer', description: '每人限领' },
        scope: { type: 'string', description: '适用范围' },
        valid_from: { type: 'string', format: 'date-time' },
        valid_to: { type: 'string', format: 'date-time' },
        status: { type: 'string', enum: ['active', 'inactive'] }
      },
      required: ['name', 'amount']
    },
    response: env('CouponTemplate')
  },
  'PUT /api/admin/coupon-templates/:id': {
    request: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        amount: { type: 'number' },
        min_spend: { type: 'number' },
        total: { type: 'integer' },
        per_user: { type: 'integer' },
        scope: { type: 'string' },
        status: { type: 'string', enum: ['active', 'inactive'] }
      }
    },
    response: env('CouponTemplate')
  },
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
    response: pagedList('UserCoupon')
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
  'POST /api/admin/promotions': {
    request: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        type: { type: 'string', description: '促销类型（threshold = 满减）' },
        threshold_amount: { type: 'number', description: '满减门槛' },
        discount_amount: { type: 'number', description: '减免金额' },
        start_date: { type: 'string', format: 'date-time' },
        end_date: { type: 'string', format: 'date-time' },
        status: { type: 'string' }
      },
      required: ['name']
    },
    response: env('Promotion')
  },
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
  'POST /api/admin/bundles': {
    request: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
        image: { type: 'string' },
        items: {
          type: 'array',
          description: '组件商品及配比数量',
          items: {
            type: 'object',
            properties: {
              product_id: { type: 'integer' },
              quantity: { type: 'integer', minimum: 1 }
            },
            required: ['product_id', 'quantity']
          }
        },
        status: { type: 'string', enum: ['active', 'inactive'] }
      },
      required: ['name', 'items']
    },
    response: env('Bundle')
  },
  'PUT /api/admin/bundles/:id': {
    request: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
        image: { type: 'string' },
        items: { type: 'array', items: { type: 'object' } },
        status: { type: 'string', enum: ['active', 'inactive'] }
      }
    },
    response: env('Bundle')
  },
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
  'POST /api/admin/product-categories': {
    request: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        sort_order: { type: 'integer' }
      },
      required: ['name']
    },
    response: env('ProductCategory')
  },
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
  'POST /api/admin/partners/import': {
    requestContentType: 'multipart/form-data',
    request: {
      type: 'object',
      description: 'multipart/form-data：file（CSV 文件）+ dry_run（1 = 只预览不落库）',
      properties: {
        file: { type: 'string', format: 'binary', description: 'CSV 文件（第一行是表头）' },
        dry_run: { type: 'string', enum: ['1', 'false'], description: '1 = 只校验预览，false = 真正导入' },
        mode: {
          type: 'string',
          enum: ['strict', 'skip'],
          description: 'strict = 有问题整批不落库（默认）；skip = 跳过有问题的行并逐条回报'
        }
      },
      required: ['file']
    },
    response: envelopeSchema({
      type: 'object',
      properties: {
        totalRows: { type: 'integer', description: 'CSV 数据行数' },
        validCount: { type: 'integer', description: '可导入的行数' },
        invalidCount: { type: 'integer', description: '有问题的行数' },
        createCount: { type: 'integer', description: '将新建的行数' },
        updateCount: { type: 'integer', description: '将更新的行数' },
        invalid: {
          type: 'array',
          description: '有问题的行（逐行给出原因）',
          items: {
            type: 'object',
            properties: {
              rowNumber: { type: 'integer', description: 'CSV 里的行号（含表头，从 2 开始）' },
              login: { type: 'string' },
              errors: { type: 'array', items: { type: 'string' }, description: '问题原因' }
            }
          }
        },
        valid: {
          type: 'array',
          description: '可导入的行',
          items: {
            type: 'object',
            properties: {
              rowNumber: { type: 'integer' },
              action: { type: 'string', enum: ['create', 'update'] },
              login: { type: 'string' },
              display_name: { type: 'string' },
              account_kind: { type: 'string', enum: ['dealer', 'agent'] },
              discount_percent: { type: 'number' }
            }
          }
        }
      }
    }, '导入预览 / 导入结果')
  },

  /* ---------------- 合作方管理 ---------------- */
  'POST /api/admin/partners': {
    request: {
      type: 'object',
      properties: {
        login: { type: 'string', description: '登录名' },
        password: { type: 'string' },
        display_name: { type: 'string' },
        discount_percent: { type: 'number', description: '合作方折扣（百分比）' },
        account_kind: { type: 'string', description: '账号类型' },
        is_active: { type: 'boolean' }
      },
      required: ['login', 'password']
    },
    response: env('Partner')
  },
  'PUT /api/admin/partners/:id': {
    request: {
      type: 'object',
      properties: {
        display_name: { type: 'string' },
        discount_percent: { type: 'number' },
        account_kind: { type: 'string' },
        is_active: { type: 'boolean' }
      }
    },
    response: env('Partner')
  },
  'DELETE /api/admin/partners/:id': { response: ref('SuccessEnvelope') },
  'PUT /api/admin/partners/:id/password': {
    request: {
      type: 'object',
      properties: { newPassword: { type: 'string' } },
      required: ['newPassword']
    },
    response: ref('SuccessEnvelope')
  },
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
  'POST /api/admin/users/import': {
    requestContentType: 'multipart/form-data',
    request: {
      type: 'object',
      description: 'multipart/form-data：file（CSV 文件）+ dry_run（1 = 只预览不落库）',
      properties: {
        file: { type: 'string', format: 'binary', description: 'CSV 文件（第一行是表头；**不要写密码**）' },
        dry_run: { type: 'string', enum: ['1', 'false'], description: '1 = 只校验预览，false = 真正导入' },
        mode: {
          type: 'string',
          enum: ['strict', 'skip'],
          description: 'strict = 有问题整批不落库（默认）；skip = 跳过有问题的行并逐条回报'
        }
      },
      required: ['file']
    },
    response: envelopeSchema({
      type: 'object',
      properties: {
        totalRows: { type: 'integer' },
        validCount: { type: 'integer' },
        invalidCount: { type: 'integer' },
        createCount: { type: 'integer' },
        updateCount: { type: 'integer' },
        invalid: {
          type: 'array',
          description: '有问题的行（逐行给出原因）',
          items: {
            type: 'object',
            properties: {
              rowNumber: { type: 'integer' },
              nickname: { type: 'string' },
              errors: { type: 'array', items: { type: 'string' } }
            }
          }
        },
        valid: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              rowNumber: { type: 'integer' },
              action: { type: 'string', enum: ['create', 'update'] },
              nickname: { type: 'string' },
              phone: { type: 'string' },
              email: { type: 'string' }
            }
          }
        }
      }
    }, '导入预览 / 导入结果')
  },

  /* ---------------- 用户管理 ---------------- */
  'PUT /api/admin/users/:id/status': {
    request: {
      type: 'object',
      properties: { status: { type: 'string', description: 'active / inactive' } },
      required: ['status']
    },
    response: env('User')
  },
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
    response: env('ExportJob')
  },
  'DELETE /api/admin/export/jobs/:id': { response: ref('SuccessEnvelope') },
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
    response: { type: 'string', description: '订单导出文件' }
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
  'GET /api/admin/operation-logs': { response: pagedList('OperationLog') },
  // 单条详情：列表不带 old_data/new_data 快照，详情才带
  'GET /api/admin/operation-logs/:id': { response: env('OperationLog') },
  'GET /api/admin/operation-logs/export.csv': {
    produces: 'text/csv',
    responseDescription: '操作日志 CSV（含 BOM）',
    response: { type: 'string', description: '操作日志 CSV 文件内容' }
  },
  // 行为审计日志（用户与合作方的行为；与管理员操作日志是两张表）
  'GET /api/admin/audit-logs': {
    query: [
      { name: 'actor_type', schema: { type: 'string' }, description: '主体类型：user/partner/system/anonymous' },
      { name: 'event', schema: { type: 'string' }, description: '事件名（模糊匹配）' },
      { name: 'resource', schema: { type: 'string' }, description: '关联资源类型' },
      { name: 'start_date', schema: { type: 'string' }, description: '开始日期' },
      { name: 'end_date', schema: { type: 'string' }, description: '结束日期' }
    ],
    response: envelopeSchema({
      type: 'object',
      properties: {
        logs: arrayOf('AuditLog'),
        total: { type: 'integer', description: '总条数' },
        page: { type: 'integer', description: '当前页码' },
        pageSize: { type: 'integer', description: '每页条数' },
        totalPages: { type: 'integer', description: '总页数' }
      }
    }, '行为审计日志')
  },
  'GET /api/admin/metrics': {
    response: envelopeSchema({
      type: 'object',
      description: '运行时指标（内存/耗时/请求数等）',
      properties: {
        uptime: { type: 'number' },
        memory: { type: 'object' },
        requests: { type: 'object' }
      }
    }, '运行时指标')
  },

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
    response: env('PaymentReconciliationRecord')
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
        checkedAt: { type: 'string', format: 'date-time', nullable: true, description: '巡检完成时间' }
      }
    }, '巡检状态')
  },

  /* ---------------- 统计 ---------------- */
  'GET /api/admin/statistics/overview': {
    response: envelopeSchema({
      type: 'object',
      properties: {
        totalOrders: { type: 'integer', description: '总订单数' },
        totalAmount: { type: 'string', description: '总营收（THB）' },
        totalUsers: { type: 'integer', description: '总用户数' },
        activeUsers: { type: 'integer', description: '近七天活跃用户数' }
      }
    }, '统计总览')
  },
  'GET /api/admin/statistics/order-trend': {
    response: envelopeSchema({
      type: 'array',
      items: {
        type: 'object',
        properties: {
          date: { type: 'string' },
          dateLabel: { type: 'string' },
          count: { type: 'integer' },
          amount: { type: 'string' }
        }
      }
    }, '近七天订单趋势')
  },
  'GET /api/admin/statistics/user-trend': {
    response: envelopeSchema({
      type: 'array',
      items: {
        type: 'object',
        properties: {
          date: { type: 'string' },
          dateLabel: { type: 'string' },
          count: { type: 'integer' }
        }
      }
    }, '近七天用户注册趋势')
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
    response: envelopeSchema(arrayOf('AdministrativeRegion'), '省份列表')
  },
  'GET /api/administrative-regions/all': {
    response: envelopeSchema(arrayOf('AdministrativeRegion'), '全部行政区划')
  },
  'GET /api/administrative-regions/provinces/:id/districts': {
    response: envelopeSchema(arrayOf('AdministrativeRegion'), '区县列表')
  },
  'GET /api/administrative-regions/districts/:id/sub-districts': {
    response: envelopeSchema(arrayOf('AdministrativeRegion'), '子区县列表')
  },
  'GET /api/administrative-regions/postal-code/:code': {
    response: envelopeSchema(ref('AdministrativeRegion'), '按邮编查行政区划')
  },

  /* ---------------- 用户认证 ---------------- */
  'POST /api/users/register': { request: ref('UserRegisterRequest'), response: env('User') },
  'POST /api/users/login': { request: ref('UserLoginRequest'), response: ref('AuthTokenEnvelope') },
  'POST /api/users/logout': { response: ref('SuccessEnvelope') },
  'GET /api/users/profile': { response: env('User') },
  'PUT /api/users/profile': { request: ref('UserProfileRequest'), response: env('User') },
  'GET /api/users/profile/metrics': { response: ref('ProfileMetricsEnvelope') },
  'PUT /api/users/profile/password': { request: ref('ChangePasswordRequest'), response: ref('SuccessEnvelope') },
  'POST /api/users/me/delete': { request: ref('DeleteAccountRequest'), response: ref('SuccessEnvelope') },
  'GET /api/users/verify': {
    response: envelopeSchema({ type: 'object' }, '令牌校验结果')
  },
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
  'POST /api/users/forgot-password': { request: ref('ForgotPasswordRequest'), response: ref('SuccessEnvelope') },
  'POST /api/users/reset-password': { request: ref('ResetPasswordRequest'), response: ref('SuccessEnvelope') },
  'GET /api/users/points/balance': {
    response: envelopeSchema(ref('UserPointBalance'), '积分余额')
  },
  'GET /api/users/points/transactions': {
    response: pagedList('PointTransaction')
  },

  /* ---------------- 地址 ---------------- */
  'GET /api/addresses/:id': { response: env('Address') },
  'PUT /api/addresses/:id/default': { response: env('Address') },

  /* ---------------- 组合包（前台） ---------------- */
  'GET /api/bundles': { response: envArray('Bundle') },
  'GET /api/bundles/:id': { response: env('Bundle') },

  /* ---------------- 购物车 ---------------- */
  'DELETE /api/cart': { response: ref('SuccessEnvelope') },

  /* ---------------- 抵扣券（前台） ---------------- */
  'GET /api/coupons/available': { response: envArray('CouponTemplate') },
  'GET /api/coupons/mine': { response: envArray('UserCoupon') },
  'POST /api/coupons/claim': {
    request: {
      type: 'object',
      properties: { template_id: { type: 'integer', description: '券模板 id' } },
      required: ['template_id']
    },
    response: env('UserCoupon')
  },

  /* ---------------- 售后（前台） ---------------- */
  'GET /api/orders/after-sales/mine': { response: pagedList('AfterSale') },
  'POST /api/orders/:id/after-sales': {
    request: {
      type: 'object',
      properties: {
        type: { type: 'string', description: '售后类型' },
        reason: { type: 'string', description: '申请理由' }
      },
      required: ['type', 'reason']
    },
    response: env('AfterSale')
  },
  'POST /api/orders/:id/confirm-online-payment': {
    request: {
      type: 'object',
      properties: {
        client_order_key: { type: 'string', description: '幂等键' }
      }
    },
    response: env('Order')
  },

  /* ---------------- 合作方门户 ---------------- */
  'GET /api/partner/addresses': { response: envArray('PartnerAddress') },
  'POST /api/partner/addresses': {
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
      },
      required: ['recipient_name', 'phone', 'detail']
    },
    response: env('PartnerAddress')
  },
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
  'POST /api/auth/register': { request: ref('UserRegisterRequest'), response: env('User') },
  'POST /api/auth/login': { request: ref('UserLoginRequest'), response: ref('AuthTokenEnvelope') },
  'POST /api/auth/logout': { response: ref('SuccessEnvelope') },
  'GET /api/auth/profile': { response: env('User') },
  'PUT /api/auth/profile': { request: ref('UserProfileRequest'), response: env('User') },
  'GET /api/auth/profile/metrics': { response: ref('ProfileMetricsEnvelope') },
  'PUT /api/auth/profile/password': { request: ref('ChangePasswordRequest'), response: ref('SuccessEnvelope') },
  'POST /api/auth/me/delete': { request: ref('DeleteAccountRequest'), response: ref('SuccessEnvelope') },
  'GET /api/auth/verify': { response: ref('SuccessEnvelope') },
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
  'POST /api/auth/forgot-password': { request: ref('ForgotPasswordRequest'), response: ref('SuccessEnvelope') },
  'POST /api/auth/reset-password': { request: ref('ResetPasswordRequest'), response: ref('SuccessEnvelope') },
  'GET /api/auth/points/balance': { response: env('UserPointBalance') },
  'GET /api/auth/points/transactions': { response: pagedList('PointTransaction') },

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
  'GET /api/partner/me': { response: env('Partner') },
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
  'GET /api/partner/products': {
    response: envelopeSchema({
      type: 'object',
      properties: {
        products: arrayOf('Product'),
        total: { type: 'integer' },
        page: { type: 'integer' },
        pageSize: { type: 'integer' },
        totalPages: { type: 'integer' }
      }
    }, '合作方可订商品列表')
  },
  'POST /api/partner/orders': {
    request: {
      type: 'object',
      properties: {
        partner_address_id: { type: 'integer', description: '收货地址 id' },
        client_order_key: { type: 'string', description: '幂等键（同一 key 只成一单）' },
        items: {
          type: 'array',
          description: '订货明细',
          items: {
            type: 'object',
            properties: {
              product_id: { type: 'integer' },
              quantity: { type: 'integer', minimum: 1, description: '数量（受 MOQ 约束）' }
            },
            required: ['product_id', 'quantity']
          }
        }
      },
      required: ['partner_address_id', 'items']
    },
    response: env('PartnerOrderWithItems')
  },
  'POST /api/partner/orders/:id/confirm-payment': {
    request: { type: 'object' },
    response: env('PartnerOrderWithItems')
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
  'POST /api/products/:id/stock': {
    request: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['set', 'add', 'subtract'], description: '调整方式' },
        quantity: { type: 'integer', minimum: 0, maximum: 1000000 }
      },
      required: ['type', 'quantity']
    },
    response: env('Product')
  },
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
  'GET /api/system-config/:key': { response: env('SystemConfig') },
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
  'POST /api/upload/avatar': {
    requestContentType: 'multipart/form-data',
    request: {
      type: 'object',
      description: 'multipart/form-data：avatar（图片文件）',
      properties: { avatar: { type: 'string', format: 'binary' } },
      required: ['avatar']
    },
    response: envelopeSchema({
      type: 'object',
      properties: { url: { type: 'string', description: '头像地址' } }
    }, '上传成功')
  },
  'POST /api/upload/product-image': {
    requestContentType: 'multipart/form-data',
    request: {
      type: 'object',
      description: 'multipart/form-data：image（图片文件）',
      properties: { image: { type: 'string', format: 'binary' } },
      required: ['image']
    },
    response: envelopeSchema({
      type: 'object',
      properties: {
        url: { type: 'string', description: '图片地址' },
        variants: { type: 'object', description: '派生尺寸（thumb / mid）' }
      }
    }, '上传成功')
  },
  'DELETE /api/upload/product-image/:filename': { response: ref('SuccessEnvelope') },

  /* ---------------- 杂项 ---------------- */
  'GET /api/health': {
    response: {
      type: 'object',
      properties: {
        success: { type: 'boolean' },
        ready: { type: 'boolean', description: '数据库是否就绪' },
        message: { type: 'string' },
        timestamp: { type: 'string', format: 'date-time' },
        port: { type: 'string' }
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
    response: envelopeSchema({
      type: 'object',
      properties: {
        captcha_id: { type: 'string' },
        image: { type: 'string', description: 'base64 图片' }
      }
    }, '验证码')
  },
  'POST /api/admin/init': {
    request: {
      type: 'object',
      description: '初始化超级管理员（需 INIT_SECRET）',
      properties: {
        username: { type: 'string' },
        password: { type: 'string' },
        initSecret: { type: 'string' }
      },
      required: ['username', 'password']
    },
    response: env('Administrator')
  },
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
  'GET /api/admin/export/jobs': { response: envArray('ExportJob') },
  'GET /api/system-config/public': { response: envelopeSchema({ type: 'object' }, '公开配置') },
  'GET /api/system-config': { response: envArray('SystemConfig') }
}

export default { COMPONENT_SCHEMAS, ROUTE_SCHEMAS }
