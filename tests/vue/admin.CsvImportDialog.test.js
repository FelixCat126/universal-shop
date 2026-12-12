import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import CsvImportDialog from '@admin/components/CsvImportDialog.vue'
import api from '@admin/api/index.js'

vi.mock('@admin/api/index.js', () => ({
  default: { post: vi.fn() }
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: {
    en: {
      csv: {
        preview: 'Preview',
        noFile: 'No file',
        replaceFile: 'Replace file',
        chooseFile: 'Choose file'
      }
    }
  }
})

const previewResult = {
  data: {
    success: true,
    message: 'ok',
    data: {
      totalRows: 1,
      validCount: 1,
      createCount: 1,
      updateCount: 0,
      invalidCount: 0,
      valid: [{ rowNumber: 2, action: 'create', name: 'old preview' }],
      invalid: []
    }
  }
}

describe('R141 CsvImportDialog 文件状态清理', () => {
  let wrapper
  let uploadClearFiles
  let uploadHandleStart
  let firstFile
  let latestFile

  const uploadStub = {
    props: ['onChange', 'onExceed', 'limit'],
    setup (props, { expose }) {
      uploadClearFiles = vi.fn()
      uploadHandleStart = vi.fn(raw => props.onChange({ raw }))
      expose({ clearFiles: uploadClearFiles, handleStart: uploadHandleStart })
      return { firstFile, latestFile }
    },
    template: `
      <div>
        <button class="test-choose" @click="onChange({ raw: firstFile })">Choose</button>
        <button class="test-exceed" @click="onExceed([latestFile])">Exceed</button>
        <slot />
      </div>
    `
  }

  const stubs = {
    'el-dialog': {
      props: ['modelValue'],
      template: '<div v-if="modelValue"><slot /><slot name="footer" /></div>'
    },
    'el-upload': uploadStub,
    'el-button': {
      props: ['disabled'],
      emits: ['click'],
      template: '<button :disabled="disabled" @click="$emit(\'click\', $event)"><slot /></button>'
    },
    'el-alert': { props: ['title'], template: '<div>{{ title }}</div>' },
    'el-radio-group': { template: '<div><slot /></div>' },
    'el-radio-button': true,
    'el-table': true,
    'el-table-column': true,
    'el-tag': true
  }

  beforeEach(() => {
    vi.clearAllMocks()
    api.post.mockResolvedValue(previewResult)
    firstFile = new File(['old'], 'old.csv', { type: 'text/csv' })
    latestFile = new File(['new'], 'latest.csv', { type: 'text/csv' })
    wrapper = mount(CsvImportDialog, {
      props: { validColumns: [{ key: 'name', label: 'Name' }] },
      global: { plugins: [i18n], stubs }
    })
  })

  afterEach(() => {
    wrapper?.unmount()
  })

  it('重新 open 时清空 el-upload 内部文件、当前文件与旧预览，limit 保持为 1', async () => {
    await wrapper.vm.open()
    expect(wrapper.findComponent(uploadStub).props('limit')).toBe(1)
    await wrapper.get('.test-choose').trigger('click')
    await wrapper.findAll('button').find(button => button.text() === 'Preview').trigger('click')
    await flushPromises()
    expect(wrapper.find('.csv-preview').exists()).toBe(true)
    expect(wrapper.text()).toContain('old.csv')

    await wrapper.vm.open()
    expect(uploadClearFiles).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.csv-preview').exists()).toBe(false)
    expect(wrapper.find('.csv-filename--empty').exists()).toBe(true)
    expect(wrapper.findComponent(uploadStub).props('limit')).toBe(1)
  })

  it('onExceed 先 clearFiles，再 handleStart 最新 files[0]，同时作废旧预览', async () => {
    await wrapper.vm.open()
    await wrapper.get('.test-choose').trigger('click')
    await wrapper.findAll('button').find(button => button.text() === 'Preview').trigger('click')
    await flushPromises()
    expect(wrapper.find('.csv-preview').exists()).toBe(true)

    await wrapper.get('.test-exceed').trigger('click')
    expect(uploadClearFiles).toHaveBeenCalledTimes(1)
    expect(uploadHandleStart).toHaveBeenCalledTimes(1)
    expect(uploadHandleStart).toHaveBeenCalledWith(latestFile)
    expect(uploadClearFiles.mock.invocationCallOrder[0]).toBeLessThan(uploadHandleStart.mock.invocationCallOrder[0])
    expect(wrapper.find('.csv-preview').exists()).toBe(false)
    expect(wrapper.text()).toContain('latest.csv')
    expect(wrapper.text()).not.toContain('old.csv')
    expect(wrapper.findComponent(uploadStub).props('limit')).toBe(1)
  })

  it('A 预览在途时换 B：A 的迟到结果不得绑定到 B，B 可重新预览', async () => {
    let releaseA
    const pendingA = new Promise((resolve) => { releaseA = resolve })
    api.post.mockReturnValueOnce(pendingA)
    await wrapper.vm.open()
    await wrapper.get('.test-choose').trigger('click')
    const previewButton = () => wrapper.findAll('button').find(button => button.text() === 'Preview')
    await previewButton().trigger('click')
    expect(api.post).toHaveBeenCalledTimes(1)

    await wrapper.get('.test-exceed').trigger('click')
    releaseA(previewResult)
    await flushPromises()
    expect(wrapper.find('.csv-preview').exists()).toBe(false)
    expect(wrapper.text()).toContain('latest.csv')

    api.post.mockResolvedValueOnce(previewResult)
    await previewButton().trigger('click')
    await flushPromises()
    expect(api.post).toHaveBeenCalledTimes(2)
    expect(api.post.mock.calls[1][1].get('file').name).toBe('latest.csv')
    expect(wrapper.find('.csv-preview').exists()).toBe(true)
  })
})
