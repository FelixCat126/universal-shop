<template>
  <div class="country-selector flex flex-col h-full min-w-0">
    <label v-if="label" :class="labelClass">{{ label }}</label>
    <div class="relative flex-1 min-h-[2.5rem] min-w-0 w-full">
      <select 
        :value="modelValue" 
        @change="updateCountry"
        :class="[
          'country-selector-input appearance-none block w-full h-10 min-h-[2.5rem] max-h-[2.5rem] pl-2 pr-7 py-0 text-sm leading-5 border rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent',
          inputClass,
          hasError ? 'border-red-500' : 'border-gray-300'
        ]"
        :disabled="disabled"
        :aria-invalid="hasError"
        :aria-describedby="hasError ? errorId : undefined"
      >
        <option value="" disabled>{{ placeholderText }}</option>
        <option 
          v-for="country in countries" 
          :key="country.code" 
          :value="country.code"
          :title="`${country.name} (${country.code})`"
        >
          {{ country.flag }} {{ country.code }}
        </option>
      </select>
      <!-- 下拉箭头 -->
      <div class="absolute inset-y-0 right-0 flex items-center pr-1.5 pl-0 pointer-events-none">
        <ChevronDownIcon class="w-4 h-4 text-gray-400" aria-hidden="true" />
      </div>
    </div>
    <div v-if="hasError && errorMessage" :id="errorId" role="alert" class="mt-1 text-sm text-red-500">
      {{ errorMessage }}
    </div>
  </div>
</template>

<script setup>
import { computed, useId } from 'vue'
import { ChevronDownIcon } from '@heroicons/vue/24/outline'
import { useI18n } from 'vue-i18n'
import { getPhoneLengthRange } from '../utils/phoneValidation.js'

// 国际化
const { t } = useI18n()

// Props
const props = defineProps({
  modelValue: {
    type: String,
    default: '+66'
  },
  label: {
    type: String,
    default: ''
  },
  placeholder: {
    type: String,
    default: ''
  },
  disabled: {
    type: Boolean,
    default: false
  },
  error: {
    type: String,
    default: ''
  },
  labelClass: {
    type: String,
    default: 'block text-sm font-medium text-gray-700 mb-1'
  },
  inputClass: {
    type: String,
    default: ''
  }
})

// Emits
const emit = defineEmits(['update:modelValue', 'country-change'])

// 国家数据 - 使用国际化（phoneLength 取各国长度范围的最大值，供输入框 maxlength 使用）
const countries = computed(() => [
  {
    code: '+66',
    name: t('country.thailand'),
    flag: '🇹🇭',
    phoneLength: getPhoneLengthRange('+66').max
  },
  {
    code: '+86',
    name: t('country.china'),
    flag: '🇨🇳',
    phoneLength: getPhoneLengthRange('+86').max
  },
  {
    code: '+60',
    name: t('country.malaysia'),
    flag: '🇲🇾',
    phoneLength: getPhoneLengthRange('+60').max
  }
])

// 计算属性
const hasError = computed(() => !!props.error)
const errorMessage = computed(() => props.error)
/** 错误提示节点的 id（第 8 轮：给 select 的 aria-describedby 用） */
const errorId = `country-selector-error-${useId()}`
const placeholderText = computed(() => props.placeholder || t('common.selectCountry'))

// 获取选中国家信息
const selectedCountry = computed(() => {
  return countries.value.find(country => country.code === props.modelValue) || countries.value[0]
})

// 更新国家选择
const updateCountry = (event) => {
  const countryCode = event.target.value
  const country = countries.value.find(c => c.code === countryCode)
  
  emit('update:modelValue', countryCode)
  emit('country-change', {
    code: countryCode,
    name: country.name,
    flag: country.flag,
    phoneLength: country.phoneLength
  })
}

// 导出国家数据和工具函数
defineExpose({
  countries,
  selectedCountry,
  getCountryByCode: (code) => countries.value.find(c => c.code === code),
  validatePhoneLength: (phone, countryCode) => {
    const range = getPhoneLengthRange(countryCode)
    if (!range) return false
    return phone.length >= range.min && phone.length <= range.max
  }
})
</script>

<style scoped>
/* 与表单 input 同高；!important 覆盖 @tailwindcss/forms 对 select 的全局 padding/高度 */
select.country-selector-input {
  box-sizing: border-box !important;
  height: 2.5rem !important;
  min-height: 2.5rem !important;
  max-height: 2.5rem !important;
  padding-top: 0 !important;
  padding-bottom: 0 !important;
  padding-left: 0.5rem !important;
  padding-right: 1.75rem !important;
  font-size: 0.875rem !important;
  line-height: 1.25rem !important;
  -webkit-appearance: none !important;
  -moz-appearance: none !important;
  appearance: none !important;
  background-image: none !important;
}

.country-selector-input:disabled {
  background-color: #f9fafb;
  color: #6b7280;
  cursor: not-allowed;
}

.country-selector-input:focus {
  box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.1);
}
</style>
