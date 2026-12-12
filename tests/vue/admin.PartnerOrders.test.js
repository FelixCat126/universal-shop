import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import PartnerOrders from '@admin/views/PartnerOrders.vue'

const { adminApiRequest } = vi.hoisted(() => ({ adminApiRequest: vi.fn() }))

vi.mock('@admin/stores/admin.js', () => ({
  useAdminStore: () => ({ apiRequest: adminApiRequest, token: 'admin-token' })
}))

vi.mock('@/config/index.js', () => ({
  default: {
    buildApiUrl: path => path,
    buildStaticUrl: path => path
  }
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: {
    en: {
      partnerOrdersMgmt: { search: 'Search', export: 'Export', reset: 'Reset' }
    }
  }
})

const stubs = {
  'el-card': { template: '<div><slot name="header" /><slot /></div>' },
  'el-form': { template: '<form><slot /></form>' },
  'el-form-item': { template: '<div><slot /></div>' },
  'el-input': {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template: '<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />'
  },
  'el-date-picker': {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template: '<input class="test-date" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />'
  },
  'el-select': true,
  'el-option': true,
  'el-button': {
    emits: ['click'],
    template: '<button @click="$emit(\'click\', $event)"><slot /></button>'
  },
  'el-table': true,
  'el-table-column': true,
  'el-pagination': true
}

describe('R142 PartnerOrders 单边日期边界', () => {
  let wrapper
  let fetchMock

  beforeEach(() => {
    vi.clearAllMocks()
    adminApiRequest.mockResolvedValue({
      json: async () => ({ success: true, data: { orders: [], pagination: { total: 0 } } })
    })
    fetchMock = vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['ok']) })
    vi.stubGlobal('fetch', fetchMock)
    window.URL.createObjectURL = vi.fn(() => 'blob:partner-orders')
    window.URL.revokeObjectURL = vi.fn()
    wrapper = mount(PartnerOrders, {
      global: { plugins: [i18n], stubs }
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    vi.unstubAllGlobals()
  })

  it.each([
    { from: '2026-01-01', to: '' },
    { from: '', to: '2026-01-31' }
  ])('列表请求独立携带 from=$from / to=$to', async ({ from, to }) => {
    await flushPromises()
    const dates = wrapper.findAll('input.test-date')
    await dates[0].setValue(from)
    await dates[1].setValue(to)
    await wrapper.findAll('button').find(button => button.text() === 'Search').trigger('click')
    await flushPromises()

    const requestUrl = adminApiRequest.mock.calls.at(-1)[0]
    const query = new URL(requestUrl, 'http://test.local').searchParams
    expect(query.get('from')).toBe(from || null)
    expect(query.get('to')).toBe(to || null)
  })

  it.each([
    { from: '2026-02-01', to: '' },
    { from: '', to: '2026-02-28' }
  ])('导出请求独立携带 from=$from / to=$to', async ({ from, to }) => {
    await flushPromises()
    const dates = wrapper.findAll('input.test-date')
    await dates[0].setValue(from)
    await dates[1].setValue(to)
    await wrapper.findAll('button').find(button => button.text() === 'Export').trigger('click')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const query = new URL(fetchMock.mock.calls[0][0], 'http://test.local').searchParams
    expect(query.get('from')).toBe(from || null)
    expect(query.get('to')).toBe(to || null)
  })
})
