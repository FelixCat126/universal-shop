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
        colKeyword: 'Keyword'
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
  'el-table': { template: '<div><slot /></div>' },
  'el-table-column': true,
  'el-tag': true,
  'el-text': true,
  AppIcon: true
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
      global: { plugins: [i18n], stubs }
    })

    const filterHint = wrapper.find('[data-testid="export-current-filters"]')
    expect(filterHint.exists()).toBe(true)
    expect(filterHint.text()).toContain('Status=shipped')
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
