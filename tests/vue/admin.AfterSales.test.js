import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import AfterSales from '@admin/views/AfterSales.vue'

const { afterSaleList } = vi.hoisted(() => ({ afterSaleList: vi.fn() }))

vi.mock('@admin/api/afterSales.js', () => ({
  afterSaleAPI: { list: afterSaleList, review: vi.fn() }
}))

vi.mock('@admin/stores/admin.js', () => ({
  useAdminStore: () => ({ isAdminOrAbove: true })
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: {
    en: {
      afterSales: { title: 'After sales', listTotal: 'Total', filterStatus: 'Status' },
      common: { search: 'Search', reset: 'Reset' }
    }
  }
})

const stubs = {
  'el-card': { template: '<div><slot name="header" /><slot /></div>' },
  'el-form': { template: '<form><slot /></form>' },
  'el-form-item': { template: '<div><slot /></div>' },
  'el-select': {
    props: ['modelValue', 'onChange'],
    emits: ['update:modelValue'],
    methods: {
      handleChange (event) {
        this.$emit('update:modelValue', event.target.value)
        this.onChange?.(event.target.value)
      }
    },
    template: '<select :value="modelValue" @change="handleChange"><slot /></select>'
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
  'el-table': true,
  'el-table-column': true,
  'el-pagination': {
    props: ['total', 'currentPage', 'pageSize'],
    emits: ['current-change', 'size-change'],
    template: `
      <div class="test-pagination">
        <span class="test-pagination-total">{{ total }}</span>
        <span class="test-current-page">{{ currentPage }}</span>
        <button class="test-page-2" @click="$emit('current-change', 2)">Page 2</button>
        <button class="test-size-10" @click="$emit('size-change', 10)">Size 10</button>
      </div>
    `
  },
  'el-dialog': true,
  'el-input': true,
  'el-tag': true,
  AppIcon: true
}

describe('R143 AfterSales 真实分页', () => {
  let wrapper

  beforeEach(() => {
    vi.clearAllMocks()
    afterSaleList.mockResolvedValue({
      data: {
        success: true,
        data: [{ id: 1, order_id: 1, status: 'pending', type: 'refund' }],
        pagination: { total: 37, page: 1, pageSize: 20, totalPages: 2 }
      }
    })
    wrapper = mount(AfterSales, {
      global: { plugins: [i18n], stubs }
    })
  })

  afterEach(() => {
    wrapper?.unmount()
  })

  it('请求携带 page/pageSize，表头与分页器使用顶层真实 total，翻页请求目标页', async () => {
    await flushPromises()
    expect(afterSaleList).toHaveBeenLastCalledWith({ page: 1, pageSize: 20 })
    expect(wrapper.get('.table-info').text()).toBe('Total 37')
    expect(wrapper.get('.test-pagination-total').text()).toBe('37')

    await wrapper.get('.test-page-2').trigger('click')
    await flushPromises()
    expect(afterSaleList).toHaveBeenLastCalledWith({ page: 2, pageSize: 20 })
    expect(wrapper.get('.test-current-page').text()).toBe('2')
    expect(wrapper.get('.table-info').text()).toBe('Total 37')
  })

  it('状态筛选、修改每页条数与重置都会先回到第 1 页', async () => {
    await flushPromises()

    await wrapper.get('.test-page-2').trigger('click')
    await flushPromises()
    await wrapper.get('select').setValue('pending')
    await flushPromises()
    expect(afterSaleList).toHaveBeenLastCalledWith({ page: 1, pageSize: 20, status: 'pending' })

    await wrapper.get('.test-page-2').trigger('click')
    await flushPromises()
    await wrapper.get('.test-size-10').trigger('click')
    await flushPromises()
    expect(afterSaleList).toHaveBeenLastCalledWith({ page: 1, pageSize: 10, status: 'pending' })

    await wrapper.get('.test-page-2').trigger('click')
    await flushPromises()
    await wrapper.findAll('button').find(button => button.text() === 'Reset').trigger('click')
    await flushPromises()
    expect(afterSaleList).toHaveBeenLastCalledWith({ page: 1, pageSize: 10 })
    expect(wrapper.get('.test-current-page').text()).toBe('1')
  })
})
