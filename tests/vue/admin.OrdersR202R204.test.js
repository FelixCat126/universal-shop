import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import Orders from '@admin/views/Orders.vue'

const {
  adminApiRequest,
  bulkUpdateOrderStatus,
  confirmBox,
  tableClearSelection,
  routeReplace
} = vi.hoisted(() => ({
  adminApiRequest: vi.fn(),
  bulkUpdateOrderStatus: vi.fn(),
  confirmBox: vi.fn(),
  tableClearSelection: vi.fn(),
  routeReplace: vi.fn()
}))

vi.mock('@admin/stores/admin.js', () => ({
  useAdminStore: () => ({ apiRequest: adminApiRequest, isSuperAdmin: false })
}))
vi.mock('@admin/api/orders.js', () => ({
  updateOrderStatus: vi.fn(),
  bulkUpdateOrderStatus
}))
vi.mock('@admin/composables/useAutoRefresh.js', () => ({ useAutoRefresh: vi.fn() }))
vi.mock('@admin/utils/clipboard.js', () => ({ copyText: vi.fn() }))
vi.mock('@/config/index.js', () => ({
  default: { buildApiUrl: path => path, buildStaticUrl: path => path }
}))
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {} }),
  useRouter: () => ({ replace: routeReplace })
}))
vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
  ElMessageBox: {
    confirm: confirmBox,
    alert: vi.fn(() => Promise.resolve())
  }
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en-US',
  fallbackLocale: 'en-US',
  missingWarn: false,
  fallbackWarn: false,
  messages: {
    'en-US': {
      orders: {
        title: 'Order Management',
        totalOrders: 'Total Orders',
        search: 'Search',
        reset: 'Reset',
        export: 'Export',
        bulkSelected: '{count} selected',
        bulkTargetStatus: 'Target status',
        bulkApply: 'Apply to selected',
        bulkTrackingPlaceholder: 'Tracking numbers',
        bulkTrackingNone: '{count} tracking numbers needed',
        bulkTrackingMatched: '{count} tracking numbers matched',
        bulkTrackingMismatch: '{got}/{need} tracking numbers',
        bulkTrackingEmpty: 'Empty',
        statusOptions: {
          pending: 'Pending',
          paid: 'Paid',
          shipping: 'Shipping',
          shipped: 'Shipped',
          delivered: 'Delivered',
          completed: 'Completed',
          cancelled: 'Cancelled'
        }
      },
      common: { currency: 'THB ', noData: 'No data', refresh: 'Refresh' }
    }
  }
})

const stubs = {
  'el-card': { template: '<div><slot name="header" /><slot /></div>' },
  'el-form': { template: '<form @submit.prevent><slot /></form>' },
  'el-form-item': { template: '<div><slot /></div>' },
  'el-input': {
    props: ['modelValue', 'type'],
    emits: ['update:modelValue', 'input'],
    template: `
      <textarea v-if="type === 'textarea'" :value="modelValue"
        @input="$emit('update:modelValue', $event.target.value); $emit('input', $event.target.value)" />
      <input v-else :value="modelValue"
        @input="$emit('update:modelValue', $event.target.value); $emit('input', $event.target.value)" />
    `
  },
  'el-date-picker': {
    props: ['modelValue'],
    emits: ['update:modelValue', 'change'],
    template: '<input :value="modelValue" @change="$emit(\'update:modelValue\', $event.target.value); $emit(\'change\', $event.target.value)" />'
  },
  'el-select': {
    props: ['modelValue'],
    emits: ['update:modelValue', 'change'],
    template: '<select :value="modelValue" @change="$emit(\'update:modelValue\', $event.target.value); $emit(\'change\', $event.target.value)"><slot /></select>'
  },
  'el-option': {
    props: ['label', 'value'],
    template: '<option :value="value">{{ label }}</option>'
  },
  'el-button': {
    props: ['disabled', 'loading'],
    emits: ['click'],
    template: '<button type="button" :disabled="disabled || loading" @click="$emit(\'click\', $event)"><slot /></button>'
  },
  'el-radio-group': {
    props: ['modelValue'],
    emits: ['update:modelValue', 'change'],
    methods: {
      choose (value) {
        this.$emit('update:modelValue', value)
        this.$emit('change', value)
      }
    },
    template: `
      <div>
        <button type="button" class="test-density-default" @click="choose('default')">Set default</button>
        <button type="button" class="test-density-small" @click="choose('small')">Set compact</button>
        <slot />
      </div>
    `
  },
  'el-radio-button': {
    props: ['value'],
    template: '<span class="density-option" :data-value="value"><slot /></span>'
  },
  'el-table': {
    props: { data: { default: () => [] }, size: { default: 'default' } },
    emits: ['selection-change'],
    methods: {
      clearSelection () {
        tableClearSelection()
        this.$emit('selection-change', [])
      }
    },
    template: `
      <div class="test-order-table" :data-size="size">
        <button type="button" class="test-select-orders" @click="$emit('selection-change', data)">Select all</button>
        <slot />
      </div>
    `
  },
  'el-table-column': true,
  'el-pagination': {
    props: ['currentPage', 'pageSize'],
    emits: ['current-change'],
    template: '<button type="button" class="test-page-3" @click="$emit(\'current-change\', 3)">Page 3</button>'
  },
  'el-dialog': {
    props: ['modelValue'],
    template: '<div v-if="modelValue"><slot /><slot name="footer" /></div>'
  },
  'el-row': { template: '<div><slot /></div>' },
  'el-col': { template: '<div><slot /></div>' },
  'el-tag': true,
  'el-text': true,
  'el-steps': true,
  'el-step': true,
  'el-dropdown': true,
  'el-dropdown-menu': true,
  'el-dropdown-item': true,
  'el-descriptions': true,
  'el-descriptions-item': true,
  'el-alert': true,
  ExportTaskDialog: true,
  AppIcon: true
}

const successfulListResponse = () => ({
  ok: true,
  json: async () => ({
    success: true,
    data: {
      orders: [{ id: 1, order_no: 'ORDER-1', status: 'shipping' }],
      pagination: { total: 80, totalPages: 8 },
      stats: { total: 80, completed: 4, totalAmount: 100, todayAmount: 20 },
      timezone: 'UTC'
    }
  })
})

let wrapper

function mountOrders () {
  return mount(Orders, {
    global: {
      plugins: [i18n],
      stubs,
      directives: { loading: () => {} }
    }
  })
}

function lastQuery () {
  const url = adminApiRequest.mock.calls.at(-1)[0]
  return new URL(url, 'http://test.local').searchParams
}

async function selectOrders () {
  await wrapper.get('.test-select-orders').trigger('click')
  await flushPromises()
}

beforeEach(() => {
  vi.clearAllMocks()
  adminApiRequest.mockReset().mockImplementation(async () => successfulListResponse())
  bulkUpdateOrderStatus.mockReset()
  confirmBox.mockReset().mockResolvedValue()
  localStorage.removeItem('admin_orders_table_density')
  i18n.global.locale.value = 'en-US'
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  localStorage.removeItem('admin_orders_table_density')
  i18n.global.locale.value = 'en-US'
})

describe('R202 Orders 快捷筛选与当前页刷新', () => {
  it('待发货写入 paid+shipping，待支付写入 pending，并复用筛选入口回到第一页', async () => {
    wrapper = mountOrders()
    await flushPromises()
    await wrapper.get('.test-page-3').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="orders-quick-shipping"]').trigger('click')
    await flushPromises()
    expect(lastQuery().get('status')).toBe('paid,shipping')
    expect(lastQuery().get('page')).toBe('1')

    await wrapper.get('.test-page-3').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="orders-quick-pending"]').trigger('click')
    await flushPromises()
    expect(lastQuery().get('status')).toBe('pending')
    expect(lastQuery().get('page')).toBe('1')
  })

  it('刷新保留当前筛选和页码，请求期间按钮禁用', async () => {
    wrapper = mountOrders()
    await flushPromises()
    await wrapper.get('[data-testid="orders-quick-pending"]').trigger('click')
    await flushPromises()
    await wrapper.get('.test-page-3').trigger('click')
    await flushPromises()

    let resolveRequest
    adminApiRequest.mockImplementationOnce(() => new Promise(resolve => { resolveRequest = resolve }))
    await wrapper.get('[data-testid="orders-refresh-current"]').trigger('click')

    expect(lastQuery().get('status')).toBe('pending')
    expect(lastQuery().get('page')).toBe('3')
    expect(wrapper.get('[data-testid="orders-refresh-current"]').attributes('disabled')).toBeDefined()

    resolveRequest(successfulListResponse())
    await flushPromises()
    expect(wrapper.get('[data-testid="orders-refresh-current"]').attributes('disabled')).toBeUndefined()
  })
})

describe('R203 Orders 表格密度', () => {
  it.each([
    { stored: null, expected: 'default' },
    { stored: 'small', expected: 'small' },
    { stored: 'large', expected: 'default' },
    { stored: 'DEFAULT', expected: 'default' }
  ])('存储值 $stored 只按白名单恢复为 $expected', async ({ stored, expected }) => {
    if (stored !== null) localStorage.setItem('admin_orders_table_density', stored)
    wrapper = mountOrders()
    await flushPromises()
    expect(wrapper.get('.test-order-table').attributes('data-size')).toBe(expected)
  })

  it('表头切换 default/small 并持久化，表格立即使用同一密度', async () => {
    wrapper = mountOrders()
    await flushPromises()
    expect(wrapper.get('[data-testid="orders-table-density"]').exists()).toBe(true)

    await wrapper.get('.test-density-small').trigger('click')
    expect(wrapper.get('.test-order-table').attributes('data-size')).toBe('small')
    expect(localStorage.getItem('admin_orders_table_density')).toBe('small')

    await wrapper.get('.test-density-default').trigger('click')
    expect(wrapper.get('.test-order-table').attributes('data-size')).toBe('default')
    expect(localStorage.getItem('admin_orders_table_density')).toBe('default')
  })
})

describe('R204 Orders 清空批量选择', () => {
  it('手动清空统一清除表格勾选、id、目标状态和物流文本', async () => {
    wrapper = mountOrders()
    await flushPromises()
    await selectOrders()
    await wrapper.get('.bulk-bar select').setValue('shipped')
    await wrapper.get('.bulk-tracking__input').setValue('TN-MANUAL')

    await wrapper.get('[data-testid="orders-clear-selection"]').trigger('click')
    expect(tableClearSelection).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.bulk-bar').exists()).toBe(false)
    expect(wrapper.vm.selectedOrderIds).toEqual([])
    expect(wrapper.vm.bulkStatus).toBe('')
    expect(wrapper.vm.bulkTrackingText).toBe('')

    await selectOrders()
    expect(wrapper.vm.bulkStatus).toBe('')
    await wrapper.get('.bulk-bar select').setValue('shipped')
    expect(wrapper.get('.bulk-tracking__input').element.value).toBe('')
  })

  it('提交中禁用清空，成功后复用同一清理路径', async () => {
    let resolveBulk
    bulkUpdateOrderStatus.mockImplementationOnce(() => new Promise(resolve => { resolveBulk = resolve }))
    wrapper = mountOrders()
    await flushPromises()
    await selectOrders()
    await wrapper.get('.bulk-bar select').setValue('shipped')
    await wrapper.get('.bulk-tracking__input').setValue('TN-SUCCESS')

    const apply = wrapper.findAll('.bulk-bar button').find(button => button.text() === 'Apply to selected')
    await apply.trigger('click')
    await flushPromises()
    expect(bulkUpdateOrderStatus).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="orders-clear-selection"]').attributes('disabled')).toBeDefined()

    resolveBulk({ data: { success: true, data: { changed: [1], skipped: [] } } })
    await flushPromises()
    expect(tableClearSelection).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.bulk-bar').exists()).toBe(false)

    await selectOrders()
    await wrapper.get('.bulk-bar select').setValue('shipped')
    expect(wrapper.get('.bulk-tracking__input').element.value).toBe('')
  })
})

describe('R202-R204 Orders 新增操作三语', () => {
  it.each([
    { locale: 'zh-CN', labels: ['待发货', '待支付', '刷新当前筛选页', '默认', '紧凑', '清空已选'] },
    { locale: 'en-US', labels: ['Awaiting shipment', 'Awaiting payment', 'Refresh current filtered page', 'Default', 'Compact', 'Clear selected'] },
    { locale: 'th-TH', labels: ['รอจัดส่ง', 'รอชำระเงิน', 'รีเฟรชผลการกรองหน้าปัจจุบัน', 'ปกติ', 'กะทัดรัด', 'ล้างรายการที่เลือก'] }
  ])('$locale 的快捷筛选、密度和清空文案完整', async ({ locale, labels }) => {
    i18n.global.locale.value = locale
    wrapper = mountOrders()
    await flushPromises()
    await selectOrders()
    for (const label of labels) expect(wrapper.text()).toContain(label)
  })
})
