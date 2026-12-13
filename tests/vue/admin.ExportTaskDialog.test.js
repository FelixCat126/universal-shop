import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import ExportTaskDialog from '@admin/components/ExportTaskDialog.vue'
import { createExportJob, listExportJobs } from '@admin/api/exportJobs.js'

vi.mock('@admin/api/exportJobs.js', () => ({
  createExportJob: vi.fn(),
  listExportJobs: vi.fn(),
  deleteExportJob: vi.fn(),
  downloadExportJob: vi.fn(),
  parseDownloadFilename: vi.fn()
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: {
    en: {
      exportTasks: {
        submit: 'Create export',
        colStatus: 'Status',
        colKeyword: 'Keyword',
        noFilters: 'No filters'
      },
      orders: {
        statusOptions: {
          paid: 'Paid',
          shipping: 'In Transit',
          shipped: 'Shipped'
        }
      }
    }
  }
})

const stubs = {
  'el-dialog': {
    props: ['modelValue'],
    template: '<div v-if="modelValue"><slot /><slot name="footer" /></div>'
  },
  'el-select': {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template: '<select :value="modelValue" @change="$emit(\'update:modelValue\', $event.target.value)"><slot /></select>'
  },
  'el-option': {
    props: ['label', 'value'],
    template: '<option :value="value">{{ label }}</option>'
  },
  'el-button': {
    props: ['disabled'],
    emits: ['click'],
    template: '<button :disabled="disabled" @click="$emit(\'click\', $event)"><slot /></button>'
  },
  'el-alert': {
    props: ['title'],
    template: '<div>{{ title }}</div>'
  },
  'el-table': {
    props: { data: { default: () => [] } },
    provide () {
      return { testTableRows: () => this.data || [] }
    },
    template: '<div><slot /></div>'
  },
  'el-table-column': {
    inheritAttrs: false,
    inject: { testTableRows: { default: () => () => [] } },
    template: '<div v-for="(row, index) in testTableRows()" :key="index"><slot :row="row" /></div>'
  },
  'el-tag': true,
  'el-text': true,
  AppIcon: true
}

const mountGlobal = {
  plugins: [i18n],
  stubs,
  directives: { loading: () => {} }
}

describe('R140 ExportTaskDialog 参数隔离', () => {
  let wrapper

  beforeEach(() => {
    vi.clearAllMocks()
    createExportJob.mockResolvedValue({ data: { data: { job: { id: 1 }, reused: false } } })
    listExportJobs.mockResolvedValue({ data: { data: { jobs: [] } } })
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  it('仅默认导出类型继承父页面 params，切换后提交参数与筛选提示都不再带旧条件', async () => {
    wrapper = mount(ExportTaskDialog, {
      props: {
        modelValue: true,
        defaultType: 'orders',
        params: { status: 'shipped', keyword: 'old-order' }
      },
      global: mountGlobal
    })

    const filterHint = wrapper.find('[data-testid="export-current-filters"]')
    expect(filterHint.exists()).toBe(true)
    expect(filterHint.text()).toContain('Status=Shipped')
    expect(filterHint.text()).toContain('Keyword=old-order')

    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(createExportJob).toHaveBeenNthCalledWith(1, 'orders', {
      status: 'shipped',
      keyword: 'old-order',
      format: 'xlsx'
    })

    await wrapper.findAll('select')[0].setValue('products')
    expect(wrapper.find('[data-testid="export-current-filters"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('old-order')

    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(createExportJob).toHaveBeenNthCalledWith(2, 'products', { format: 'xlsx' })
  })
})

describe('R205 ExportTaskDialog 当前提示与历史摘要共用格式化', () => {
  let wrapper

  beforeEach(() => {
    vi.clearAllMocks()
    createExportJob.mockResolvedValue({ data: { data: { job: { id: 1 }, reused: false } } })
    listExportJobs.mockResolvedValue({ data: { data: { jobs: [] } } })
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  it('format 不是筛选：只有格式时当前提示隐藏，历史仍显示无筛选', async () => {
    listExportJobs.mockResolvedValue({
      data: { data: { jobs: [{ id: 1, params: { format: 'xlsx' } }] } }
    })
    wrapper = mount(ExportTaskDialog, {
      props: { modelValue: true, defaultType: 'orders', params: { format: 'csv' } },
      global: mountGlobal
    })

    expect(wrapper.find('[data-testid="export-current-filters"]').exists()).toBe(false)
    await wrapper.findAll('button')[1].trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('No filters')
    expect(wrapper.find('.export-task-filters').exists()).toBe(false)
  })

  it.each([
    { status: 'paid, future_status', expected: 'Status=Paid, future_status' },
    { status: ['paid', 'future_status'], expected: 'Status=Paid, future_status' }
  ])('当前与历史一致本地化 $status，未知状态保留原码且排除 format', async ({ status, expected }) => {
    listExportJobs.mockResolvedValue({
      data: { data: { jobs: [{ id: 1, params: { status, format: 'xlsx' } }] } }
    })
    wrapper = mount(ExportTaskDialog, {
      props: { modelValue: true, defaultType: 'orders', params: { status, format: 'csv' } },
      global: mountGlobal
    })

    const current = wrapper.get('[data-testid="export-current-filters"]').text()
    expect(current).toBe(expected)
    expect(current).not.toContain('format')
    expect(current).not.toContain('csv')

    await wrapper.findAll('button')[1].trigger('click')
    await flushPromises()
    const historical = wrapper.get('.export-task-filters').text()
    expect(historical).toBe(current)
    expect(historical).not.toContain('format')
    expect(historical).not.toContain('xlsx')
  })
})
