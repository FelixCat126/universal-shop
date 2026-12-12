/**
 * 日志筛选的真实可选项（第 97 轮）
 * =====================================
 *
 * 为什么要有：操作日志的「操作类型」下拉原来只有 login/create/update/delete 四个假选项，
 * 而库里真实的 action 是 create_partner / update_order_status 这种完整值 —— 选了也筛不到。
 * 行为审计的「事件」原来是自由文本输入，运营不知道有哪些事件名。
 *
 * 这份清单是**从 src/server 扫出来的**（logOperation 的动作/资源、event 字面量），
 * 由 tests/api/adminLogI18n.test.js 对账：代码里新增一个而这里没加 → 门禁红。
 */
export const OPERATION_ACTIONS = [
  'adjust_product_stock',
  'adjust_user_points',
  'bulk_fill_product_content',
  'bulk_update_order_status',
  'bulk_update_product',
  'create_administrator',
  'create_bundle',
  'create_coupon_template',
  'create_partner',
  'create_product',
  'create_product_category',
  'create_promotion',
  'create_user_password_reset_link',
  'delete',
  'delete_administrator',
  'delete_bundle',
  'delete_coupon_template',
  'delete_order',
  'delete_partner',
  'delete_product',
  'delete_product_category',
  'delete_promotion',
  'delete_user_account',
  'export',
  'export_job_cleanup',
  'export_job_create',
  'grant_coupon_instance',
  'import_partners_csv',
  'import_products_csv',
  'import_users_csv',
  'reset_partner_password',
  'reset_password',
  'reset_user_password',
  'restore_product',
  'review_after_sale',
  'review_reconciliation',
  'update',
  'update_administrator',
  'update_bundle',
  'update_bundle_status',
  'update_coupon_template',
  'update_coupon_template_status',
  'update_order_status',
  'update_partner',
  'update_partner_order_status',
  'update_product',
  'update_product_category',
  'update_promotion',
  'update_promotion_status',
  'update_user_status',
  'upload',
  'view',
  'void_coupon_instance'
]

export const OPERATION_RESOURCES = [
  'administrator',
  'after_sale',
  'audit_logs',
  'bundle',
  'coupon_instance',
  'coupon_template',
  'export',
  'home_banner',
  'order',
  'orders',
  'partner',
  'partner_order',
  'partner_orders',
  'payment_qrcode',
  'payment_reconciliation_record',
  'product',
  'product_category',
  'promotion',
  'reconciliation',
  'system_config',
  'user',
  'user_points',
  'users'
]

export const AUDIT_EVENTS = [
  'admin.login.fail',
  'order.create',
  'order.create.deduplicated',
  'order.create.guest',
  'order.payment.confirm',
  'order.payment.confirm.idempotent_hit',
  'order.timeout.swept',
  'partner.login.fail',
  'partner.login.success',
  'partner.password.changed',
  'partner_order.create',
  'partner_order.create.idempotent_hit',
  'partner_order.create.idempotent_conflict',
  'partner_order.payment.confirm',
  'partner_order.payment.confirm.idempotent_hit',
  'partner_order.timeout.swept',
  'reconciliation.reviewed',
  'user.delete_account.admin',
  'user.delete_account.success',
  'user.login.fail',
  'user.login.success',
  'user.password.reset',
  'user.password_reset_link.created',
  'user.register.success'
]

export const AUDIT_ACTOR_TYPES = ['user', 'partner', 'admin', 'system', 'anonymous']

/**
 * 行为审计的「资源」下拉（第 98 轮）
 *
 * 原来这里是自由文本输入 + 后端精确匹配：运营不知道库里有哪些资源名，
 * 只能靠猜（猜错就一条都筛不出来，还以为"没有这类记录"）。
 * 取值从 src/server 里 AuditLog 写入点的 `resource: '...'` 扫出来，
 * 由 tests/api/adminLogI18n.test.js 对账。
 */
export const AUDIT_RESOURCES = [
  'administrator',
  'order',
  'partner_order',
  'payment_reconciliation_record',
  'user'
]
