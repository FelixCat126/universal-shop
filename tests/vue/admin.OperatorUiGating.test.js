/**
 * 管理端按钮显隐与后端 RBAC 收口保持一致：
 * 后端已把积分调整、券模板写操作/发券/作废、客户禁启、订单取消与标记已支付收口到 admin/super_admin，
 * 重置管理员密码收口到 super_admin。界面同步按同一把尺子隐藏，避免 operator 看到按钮点了只得到 403。
 *
 * 每个用例都带正对照（operator 仍能看到的按钮/选项），防止“全都不渲染”造成的假通过。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import Points from '@admin/views/Points.vue'
import CouponTemplates from '@admin/views/CouponTemplates.vue'
import Operators from '@admin/views/Operators.vue'
import Users from '@admin/views/Users.vue'
import Orders from '@admin/views/Orders.vue'

const {
  adminState,
  adminApiRequest,
  pointsApi,
  couponApi,
  productApi,
  userApi
} = vi.hoisted(() => ({
  adminState: { role: 'operator', isAdminOrAbove: false, isSuperAdmin: false },
  adminApiRequest: vi.fn(),
  pointsApi: {
    getOverview: vi.fn(),
    getUserBalances: vi.fn(),
    getUserTransactions: vi.fn(),
    adjustUserPoints: vi.fn()
  },
  couponApi: {
    list: vi.fn(),
    instances: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateStatus: vi.fn(),
    remove: vi.fn(),
    grant: vi.fn(),
    voidInstance: vi.fn()
  },
  productApi: {
    getProducts: vi.fn(),
    getProductCategories: vi.fn()
  },
  userApi: {
    getAllUsers: vi.fn(),
    resetPassword: vi.fn(),
    createPasswordResetLink: vi.fn(),
    getUserAddresses: vi.fn()
  }
}))

vi.mock('@admin/stores/admin.js', () => ({
  useAdminStore: () => ({
    get isAdminOrAbove () { return adminState.isAdminOrAbove },
    get isSuperAdmin () { return adminState.isSuperAdmin },
    get adminInfo () { return { id: 99, username: 'tester', role: adminState.role } },
    apiRequest: adminApiRequest
  })
}))
vi.mock('@admin/api/points.js', () => ({ pointsAPI: pointsApi }))
vi.mock('@admin/api/coupons.js', () => ({ couponAPI: couponApi }))
vi.mock('@admin/api/products.js', () => ({ productAPI: productApi }))
vi.mock('@admin/api/users.js', () => ({ userAPI: userApi }))
vi.mock('@admin/api/index.js', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }))
vi.mock('@admin/api/orders.js', () => ({ updateOrderStatus: vi.fn(), bulkUpdateOrderStatus: vi.fn() }))
vi.mock('@admin/composables/useAutoRefresh.js', () => ({ useAutoRefresh: vi.fn() }))
vi.mock('@admin/utils/clipboard.js', () => ({ copyText: vi.fn() }))
vi.mock('@/config/index.js', () => ({
  default: { buildApiUrl: p => p, buildStaticUrl: p => p }
}))
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {} }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() })
}))
vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
  ElMessageBox: { confirm: vi.fn(() => Promise.resolve()), alert: vi.fn(() => Promise.resolve()) }
}))

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  fallbackLocale: 'zh-CN',
  missingWarn: false,
  fallbackWarn: false,
  messages: {
    'zh-CN': {
      orders: { statusOptions: { pending: '待付款', paid: '已付款', shipping: '备货中', shipped: '已发货', delivered: '已送达', completed: '已完成', cancelled: '已取消' } }
    }
  }
})

const baseStubs = {
  'el-table': {
    props: { data: { type: Array, default: () => [] } },
    emits: ['selection-change'],
    provide () {
      return { __getTableRows: () => this.data }
    },
    methods: {
      clearSelection () { this.$emit('selection-change', []) }
    },
    template: `
      <div class="test-table">
        <button type="button" class="test-select-orders" @click="$emit('selection-change', data)">sel</button>
        <slot />
      </div>
    `
  },
  'el-table-column': {
    props: ['prop'],
    inject: { getTableRows: { from: '__getTableRows', default: () => () => [] } },
    computed: {
      rows () { return this.getTableRows() }
    },
    template: '<div><template v-for="r in rows" :key="r.id ?? r.user_id">{{ prop ? r[prop] : \'\' }}<slot :row="r" /></template></div>'
  },
  'el-button': {
    props: ['disabled', 'loading'],
    emits: ['click'],
    template: '<button type="button" :disabled="disabled || loading" @click="$emit(\'click\', $event)"><slot /></button>'
  },
  'el-switch': {
    template: '<button type="button" role="switch" class="el-switch-stub" />'
  },
  'el-select': {
    props: ['modelValue'],
    template: '<select class="el-select-stub" :value="modelValue"><slot /></select>'
  },
  'el-option': {
    props: ['label', 'value'],
    template: '<option :value="value">{{ label }}</option>'
  },
  'el-dropdown': { template: '<div class="el-dropdown-stub"><slot /><slot name="dropdown" /></div>' },
  'el-dropdown-menu': { template: '<div><slot /></div>' },
  'el-dropdown-item': {
    props: ['command', 'disabled'],
    template: '<div class="dd-item" :data-command="command"><slot /></div>'
  },
  'el-dialog': {
    props: ['modelValue'],
    template: '<div v-if="modelValue" class="test-dialog"><slot /><slot name="footer" /></div>'
  },
  'el-drawer': {
    props: ['modelValue'],
    template: '<div v-if="modelValue" class="test-drawer"><slot /><slot name="footer" /></div>'
  },
  AppIcon: true,
  CountryFlag: true,
  CsvImportDialog: true,
  ExportTaskDialog: true
}

function mountAs (view, role) {
  adminState.role = role
  adminState.isAdminOrAbove = role === 'admin' || role === 'super_admin'
  adminState.isSuperAdmin = role === 'super_admin'
  return mount(view, {
    global: {
      plugins: [i18n],
      stubs: baseStubs,
      directives: { loading: () => {} }
    }
  })
}

const okList = (data) => Promise.resolve({ data: { success: true, data } })

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  adminApiRequest.mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({
      success: true,
      data: {
        orders: [{ id: 1, order_no: 'O-1', status: 'pending' }, { id: 2, order_no: 'O-2', status: 'shipping' }],
        administrators: [{ id: 2, username: 'op2', role: 'operator', is_active: true }],
        pagination: { total: 2, totalPages: 1 }
      }
    })
  })
  pointsApi.getOverview.mockImplementation(() => okList({}))
  pointsApi.getUserBalances.mockImplementation(() => okList({ items: [{ user_id: 9, balance: 100, user: { phone: '0812345678' } }], total: 1 }))
  couponApi.list.mockImplementation(() => okList({ list: [{ id: 1, name: '新人券', status: 'active' }], pagination: { total: 1, totalPages: 1 } }))
  couponApi.instances.mockImplementation(() => okList({ list: [{ id: 11, code: 'C-VOID-1', status: 'unused' }], pagination: { total: 1, totalPages: 1 } }))
  productApi.getProducts.mockImplementation(() => okList({ products: [] }))
  productApi.getProductCategories.mockImplementation(() => okList({ categories: [] }))
  userApi.getAllUsers.mockImplementation(() => okList({ users: [{ id: 5, nickname: 'U5', is_active: true }], pagination: { total: 1 } }))
})

describe('管理端按钮显隐与后端权限收口一致', () => {
  it('UI-1 积分调整按钮：operator 不可见但可看流水，admin 可见', async () => {
    const op = mountAs(Points, 'operator')
    await flushPromises()
    expect(op.find('[data-testid="points-adjust-btn"]').exists()).toBe(false)
    expect(op.findAll('button').some(b => b.text().includes('流水') || b.text().includes('points.viewTransactions'))).toBe(true)
    op.unmount()

    const adm = mountAs(Points, 'admin')
    await flushPromises()
    expect(adm.find('[data-testid="points-adjust-btn"]').exists()).toBe(true)
    adm.unmount()
  })

  it('UI-2 券模板工具栏、行内写按钮与启停开关：operator 只读，admin 全部可用', async () => {
    const op = mountAs(CouponTemplates, 'operator')
    await flushPromises()
    for (const id of ['coupon-add-btn', 'coupon-grant-btn', 'coupon-row-grant-btn', 'coupon-edit-btn', 'coupon-delete-btn']) {
      expect(op.find(`[data-testid="${id}"]`).exists(), id).toBe(false)
    }
    expect(op.find('[data-testid="coupon-status-switch"]').exists()).toBe(false)
    // 正对照：查看实例按钮保留，模板行确实渲染出来了
    expect(op.find('[data-testid="coupon-instances-btn"]').exists()).toBe(true)
    op.unmount()

    const adm = mountAs(CouponTemplates, 'admin')
    await flushPromises()
    for (const id of ['coupon-add-btn', 'coupon-grant-btn', 'coupon-row-grant-btn', 'coupon-edit-btn', 'coupon-delete-btn', 'coupon-status-switch', 'coupon-instances-btn']) {
      expect(adm.find(`[data-testid="${id}"]`).exists(), id).toBe(true)
    }
    adm.unmount()
  })

  it('UI-3 券实例作废按钮：operator 查看实例时不能作废，admin 可作废', async () => {
    const op = mountAs(CouponTemplates, 'operator')
    await flushPromises()
    await op.get('[data-testid="coupon-instances-btn"]').trigger('click')
    await flushPromises()
    expect(op.text()).toContain('C-VOID-1')
    expect(op.find('[data-testid="coupon-void-btn"]').exists()).toBe(false)
    op.unmount()

    const adm = mountAs(CouponTemplates, 'admin')
    await flushPromises()
    await adm.get('[data-testid="coupon-instances-btn"]').trigger('click')
    await flushPromises()
    expect(adm.find('[data-testid="coupon-void-btn"]').exists()).toBe(true)
    adm.unmount()
  })

  it('UI-4 重置管理员密码按钮：admin 不可见，super_admin 可见', async () => {
    userApi.getAllUsers.mockClear()
    const adm = mountAs(Operators, 'admin')
    await flushPromises()
    expect(adm.find('[data-testid="operator-reset-password-btn"]').exists()).toBe(false)
    adm.unmount()

    const sa = mountAs(Operators, 'super_admin')
    await flushPromises()
    expect(sa.find('[data-testid="operator-reset-password-btn"]').exists()).toBe(true)
    sa.unmount()
  })

  it('UI-5 客户禁/启与账号级操作：operator 只保留查看详情/订单', async () => {
    const op = mountAs(Users, 'operator')
    await flushPromises()
    expect(op.find('.dd-item[data-command="detail"]').exists()).toBe(true)
    expect(op.find('.dd-item[data-command="orders"]').exists()).toBe(true)
    expect(op.find('.dd-item[data-command="toggle"]').exists()).toBe(false)
    expect(op.find('.dd-item[data-command="resetPassword"]').exists()).toBe(false)
    op.unmount()

    const adm = mountAs(Users, 'admin')
    await flushPromises()
    expect(adm.find('.dd-item[data-command="toggle"]').exists()).toBe(true)
    adm.unmount()
  })

  it('UI-6 订单批量/单改目标状态：operator 看不到标记已支付与取消，admin 可见', async () => {
    const op = mountAs(Orders, 'operator')
    await flushPromises()
    await op.get('.test-select-orders').trigger('click')
    await flushPromises()
    const opValues = op.get('.bulk-bar').findAll('option').map(o => o.attributes('value'))
    expect(opValues).toContain('shipping')
    expect(opValues).toContain('delivered')
    expect(opValues).not.toContain('paid')
    expect(opValues).not.toContain('cancelled')
    expect(op.vm.allowedNextStatuses).toBeDefined()
    op.vm.selectedOrder = { id: 1, status: 'pending' }
    await flushPromises()
    expect(op.vm.allowedNextStatuses).toEqual(['shipping'])
    op.unmount()

    const adm = mountAs(Orders, 'admin')
    await flushPromises()
    await adm.get('.test-select-orders').trigger('click')
    await flushPromises()
    const admValues = adm.get('.bulk-bar').findAll('option').map(o => o.attributes('value'))
    expect(admValues).toContain('paid')
    expect(admValues).toContain('cancelled')
    adm.vm.selectedOrder = { id: 1, status: 'pending' }
    await flushPromises()
    expect(adm.vm.allowedNextStatuses).toEqual(['paid', 'shipping', 'cancelled'])
    adm.unmount()
  })
})
