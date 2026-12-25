<template>
  <div class="thailand-address-selector space-y-4">
    <!-- 省份选择 -->
    <div>
      <label class="block text-sm font-medium text-gray-700 mb-1">
        {{ t('address.province') }}
      </label>
      <select 
        v-model="selectedProvince" 
        @change="handleProvinceChange"
        class="block w-full h-10 px-3 border border-gray-300 rounded-md text-sm leading-5 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
        :disabled="loading"
      >
        <option value="">{{ t('address.selectProvince') }}</option>
        <option 
          v-for="province in provinces" 
          :key="province.id" 
          :value="province.id"
        >
          {{ province.name }}
        </option>
      </select>
    </div>

    <!-- 市区选择 -->
    <div>
      <label class="block text-sm font-medium text-gray-700 mb-1">
        {{ t('address.district') }}
      </label>
      <select 
        v-model="selectedDistrict" 
        @change="handleDistrictChange"
        class="block w-full h-10 px-3 border border-gray-300 rounded-md text-sm leading-5 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
        :disabled="!selectedProvince || loading"
      >
        <option value="">
          {{ selectedProvince ? t('address.selectDistrict') : t('address.selectProvinceFirst') }}
        </option>
        <option 
          v-for="district in districts" 
          :key="district.id" 
          :value="district.id"
        >
          {{ district.name }}
        </option>
      </select>
    </div>

    <!-- 子区选择 -->
    <div>
      <label class="block text-sm font-medium text-gray-700 mb-1">
        {{ t('address.subDistrict') }}
      </label>
      <select 
        v-model="selectedSubDistrict" 
        @change="handleSubDistrictChange"
        class="block w-full h-10 px-3 border border-gray-300 rounded-md text-sm leading-5 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
        :disabled="!selectedDistrict || loading"
      >
        <option value="">
          {{ selectedDistrict ? t('address.selectSubDistrict') : t('address.selectDistrictFirst') }}
        </option>
        <option 
          v-for="subDistrict in subDistricts" 
          :key="subDistrict.id" 
          :value="subDistrict.id"
        >
          {{ subDistrict.name }}
        </option>
      </select>
    </div>

    <!-- 邮编显示 -->
    <div>
      <label class="block text-sm font-medium text-gray-700 mb-1">
        {{ t('address.postalCode') }}
      </label>
      <input
        v-model="postalCode"
        type="text"
        readonly
        class="block w-full h-10 px-3 border border-gray-300 rounded-md text-sm leading-5 bg-gray-50 text-gray-600"
        :placeholder="t('address.postalCodeAuto')"
      />
    </div>

    <!-- 加载状态 -->
    <div v-if="loading" class="text-center text-gray-500 text-sm" aria-busy="true">
      {{ t('common.loading') }}...
    </div>

    <!--
      加载失败（第 8 轮）

      以前失败只 console.error + 清空数组 → 用户看到的是一个**空下拉**，
      没有任何提示，也不知道该重试 —— 而地址是结算必填项，等于**卡死**。
    -->
    <div v-if="loadError" class="text-sm text-red-600 flex items-center gap-2" role="alert">
      <span>{{ loadError }}</span>
      <button
        type="button"
        class="underline underline-offset-2 hover:opacity-80 font-medium"
        @click="retryLoad"
      >
        {{ t('address.retry') }}
      </button>
    </div>
  </div>
</template>

<script setup>
import { ref, watch, onMounted, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import api from '../api/index.js'

const props = defineProps({
  modelValue: {
    type: Object,
    default: () => ({})
  }
})

const emit = defineEmits(['update:modelValue', 'change'])

const { t, locale } = useI18n()

// 响应式数据
const provinces = ref([])
const districts = ref([])
const subDistricts = ref([])

const selectedProvince = ref(null)
const selectedDistrict = ref(null)
const selectedSubDistrict = ref(null)
const postalCode = ref('')

/**
 * 三层各自控制 loading（第 8 轮）
 *
 * 以前三层共用一个 `loading` ref → **先返回的请求会把 loading 置 false**，
 * 后到的请求还在飞，界面却已经显示"加载完成"（下拉里是空的）。
 * 现在每层一个 flag，任一层在途就整体禁用（避免半截数据）。
 */
const provincesLoading = ref(false)
const districtsLoading = ref(false)
const subDistrictsLoading = ref(false)

/** 任一层在途 → 整个选择器禁用 */
const loading = computed(() =>
  provincesLoading.value || districtsLoading.value || subDistrictsLoading.value
)

/** 加载失败提示（空 = 没失败） */
const loadError = ref('')
/** 失败的是哪一层（重试时只重试那一层） */
const failedLevel = ref('')

// 获取省份列表
const fetchProvinces = async () => {
  provincesLoading.value = true
  loadError.value = ''
  failedLevel.value = ''
  try {
    const response = await api.get('/administrative-regions/provinces', {
      params: { locale: locale.value }
    })
    if (response.data?.success) {
      provinces.value = response.data.data || []
    } else {
      provinces.value = []
      loadError.value = t('address.loadFailed')
      failedLevel.value = 'provinces'
    }
  } catch (error) {
    console.error('获取省份失败:', error)
    provinces.value = []
    loadError.value = t('address.loadFailed')
    failedLevel.value = 'provinces'
  } finally {
    provincesLoading.value = false
  }
}

let districtsSeq = 0
let subDistrictsSeq = 0

// 获取市区列表（带请求序号与省 id 校验：旧省响应绝不覆盖新省）
const fetchDistricts = async (provinceId) => {
  const seq = ++districtsSeq
  if (!provinceId) {
    districts.value = []
    districtsLoading.value = false
    return
  }
  districtsLoading.value = true
  loadError.value = ''
  failedLevel.value = ''
  try {
    const response = await api.get(`/administrative-regions/provinces/${provinceId}/districts`, {
      params: { locale: locale.value }
    })
    if (seq !== districtsSeq || Number(provinceId) !== Number(selectedProvince.value || 0)) return
    if (response.data?.success) {
      districts.value = response.data.data || []
    } else {
      districts.value = []
      loadError.value = t('address.loadFailed')
      failedLevel.value = 'districts'
    }
  } catch (error) {
    if (seq !== districtsSeq) return
    console.error('获取市区失败:', error)
    districts.value = []
    loadError.value = t('address.loadFailed')
    failedLevel.value = 'districts'
  } finally {
    if (seq === districtsSeq) districtsLoading.value = false
  }
}

// 获取子区列表（带请求序号与区 id 校验）
const fetchSubDistricts = async (districtId) => {
  const seq = ++subDistrictsSeq
  if (!districtId) {
    subDistricts.value = []
    subDistrictsLoading.value = false
    return
  }
  subDistrictsLoading.value = true
  loadError.value = ''
  failedLevel.value = ''
  try {
    const response = await api.get(`/administrative-regions/districts/${districtId}/sub-districts`, {
      params: { locale: locale.value }
    })
    if (seq !== subDistrictsSeq || Number(districtId) !== Number(selectedDistrict.value || 0)) return
    if (response.data?.success) {
      subDistricts.value = response.data.data || []
    } else {
      subDistricts.value = []
      loadError.value = t('address.loadFailed')
      failedLevel.value = 'subDistricts'
    }
  } catch (error) {
    if (seq !== subDistrictsSeq) return
    console.error('获取子区失败:', error)
    subDistricts.value = []
    loadError.value = t('address.loadFailed')
    failedLevel.value = 'subDistricts'
  } finally {
    if (seq === subDistrictsSeq) subDistrictsLoading.value = false
  }
}

/** 失败后重试：只重试失败的那一层（第 8 轮） */
const retryLoad = async () => {
  if (failedLevel.value === 'districts') return fetchDistricts(selectedProvince.value)
  if (failedLevel.value === 'subDistricts') return fetchSubDistricts(selectedDistrict.value)
  return fetchProvinces()
}

// 处理省份选择
const handleProvinceChange = () => {
  selectedDistrict.value = null
  selectedSubDistrict.value = null
  postalCode.value = ''
  districts.value = []
  subDistricts.value = []
  fetchDistricts(selectedProvince.value)
  subDistrictsSeq += 1
  subDistrictsLoading.value = false
  emitChange()
}

// 处理市区选择
const handleDistrictChange = () => {
  selectedSubDistrict.value = null
  postalCode.value = ''
  subDistricts.value = []
  fetchSubDistricts(selectedDistrict.value)
  emitChange()
}

// 处理子区选择
const handleSubDistrictChange = () => {
  if (selectedSubDistrict.value) {
    const subDistrict = subDistricts.value.find(s => s.id === selectedSubDistrict.value)
    if (subDistrict && subDistrict.postal_code) {
      postalCode.value = subDistrict.postal_code
    }
  } else {
    postalCode.value = ''
  }
  emitChange()
}

// 发射变更事件
const emitChange = () => {
  const value = {
    province: selectedProvince.value,
    district: selectedDistrict.value,
    subDistrict: selectedSubDistrict.value,
    postalCode: postalCode.value,
    provinceData: provinces.value.find(p => p.id === selectedProvince.value),
    districtData: districts.value.find(d => d.id === selectedDistrict.value),
    subDistrictData: subDistricts.value.find(s => s.id === selectedSubDistrict.value)
  }
  emit('update:modelValue', value)
  emit('change', value)
}

// 监听语言变化，重新获取数据
watch(locale, () => {
  fetchProvinces()
  if (selectedProvince.value) {
    fetchDistricts(selectedProvince.value)
  }
  if (selectedDistrict.value) {
    fetchSubDistricts(selectedDistrict.value)
  }
})

// 监听 modelValue：只响应外部回填/重置（自身 emit 回传值与内部一致时跳过，消除 @change + watcher 双请求）
watch(
  () => [
    props.modelValue?.province ?? null,
    props.modelValue?.district ?? null,
    props.modelValue?.subDistrict ?? null,
    props.modelValue?.postalCode || ''
  ],
  ([p, d, s, zip]) => {
    if (!props.modelValue || typeof props.modelValue !== 'object') return
    const sameProvince = Number(p || 0) === Number(selectedProvince.value || 0)
    const sameDistrict = Number(d || 0) === Number(selectedDistrict.value || 0)
    const sameSub = Number(s || 0) === Number(selectedSubDistrict.value || 0)
    const sameZip = String(zip || '') === String(postalCode.value || '')
    if (sameProvince && sameDistrict && sameSub && sameZip) return

    selectedProvince.value = p || null
    postalCode.value = zip || ''
    if (!sameProvince) {
      selectedDistrict.value = d || null
      selectedSubDistrict.value = s || null
      fetchDistricts(selectedProvince.value)
      fetchSubDistricts(selectedDistrict.value)
    } else if (!sameDistrict) {
      selectedDistrict.value = d || null
      selectedSubDistrict.value = s || null
      fetchSubDistricts(selectedDistrict.value)
    } else if (!sameSub) {
      selectedSubDistrict.value = s || null
    }
  },
  { immediate: true }
)

// 组件挂载时获取省份数据
onMounted(fetchProvinces)
</script>

<style scoped>
.thailand-address-selector select:disabled {
  background-color: #f9fafb;
  color: #6b7280;
  cursor: not-allowed;
}

.thailand-address-selector select:focus {
  box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.1);
}
</style>