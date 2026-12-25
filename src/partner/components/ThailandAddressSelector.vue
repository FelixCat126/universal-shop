<template>
  <div class="partner-region space-y-3">
    <div>
      <label class="block text-sm font-medium text-gray-700 mb-1">{{ t('address.province') }}</label>
      <select
        v-model.number="selectedProvince"
        class="partner-region-select touch-manipulation"
        :disabled="loading"
        @change="handleProvinceChange"
      >
        <option :value="0">{{ t('address.selectProvince') }}</option>
        <option v-for="p in provinces" :key="p.id" :value="p.id">{{ p.name }}</option>
      </select>
    </div>

    <div>
      <label class="block text-sm font-medium text-gray-700 mb-1">{{ t('address.district') }}</label>
      <select
        v-model.number="selectedDistrict"
        class="partner-region-select touch-manipulation"
        :disabled="!selectedProvince || loading"
        @change="handleDistrictChange"
      >
        <option :value="0">{{ selectedProvince ? t('address.selectDistrict') : t('address.selectProvinceFirst') }}</option>
        <option v-for="d in districts" :key="d.id" :value="d.id">{{ d.name }}</option>
      </select>
    </div>

    <div>
      <label class="block text-sm font-medium text-gray-700 mb-1">{{ t('address.subDistrict') }}</label>
      <select
        v-model.number="selectedSubDistrict"
        class="partner-region-select touch-manipulation"
        :disabled="!selectedDistrict || loading"
        @change="handleSubDistrictChange"
      >
        <option :value="0">{{ selectedDistrict ? t('address.selectSubDistrict') : t('address.selectDistrictFirst') }}</option>
        <option v-for="s in subDistricts" :key="s.id" :value="s.id">{{ s.name }}</option>
      </select>
    </div>

    <div>
      <label class="block text-sm font-medium text-gray-700 mb-1">{{ t('address.postalCode') }}</label>
      <input
        v-model="postalCode"
        type="text"
        readonly
        inputmode="numeric"
        maxlength="10"
        class="partner-region-postal touch-manipulation"
        :placeholder="t('address.postalCodeAuto')"
      />
    </div>

    <div v-if="loading" class="text-center text-gray-500 text-sm py-1" aria-busy="true">{{ t('common.loading') }}…</div>

    <!--
      加载失败（第 8 轮）

      以前失败**只把数组清空**，没有任何提示 → 用户看到一个**空下拉**，
      也不知道能不能重试（地址是下单必填项）。
    -->
    <div v-if="loadError" class="text-sm text-red-600 flex items-center gap-2" role="alert">
      <span>{{ loadError }}</span>
      <button
        type="button"
        class="underline underline-offset-2 hover:opacity-80 font-medium"
        @click="retryLoad"
      >
        {{ t('common.retry') }}
      </button>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import config from '../../config/index.js'

const props = defineProps({
  modelValue: {
    type: Object,
    default: () => ({})
  }
})

const emit = defineEmits(['update:modelValue', 'change'])

const { t, locale } = useI18n()

const provinces = ref([])
const districts = ref([])
const subDistricts = ref([])

const selectedProvince = ref(0)
const selectedDistrict = ref(0)
const selectedSubDistrict = ref(0)
const postalCode = ref('')

/**
 * 三层各自控制 loading（第 8 轮）
 *
 * 以前三层共用一个 `loading` ref → 先返回的请求把 loading 置 false，
 * 后到的请求还在飞，界面却显示"加载完成"（下拉是空的）。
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

async function fetchJsonPath (path) {
  const url = config.buildApiUrl(path.startsWith('/') ? path : `/${path}`)
  const res = await fetch(url)
  return res.json()
}

async function fetchProvinces () {
  provincesLoading.value = true
  loadError.value = ''
  failedLevel.value = ''
  try {
    const q = encodeURIComponent(locale.value || 'zh-CN')
    const json = await fetchJsonPath(`/administrative-regions/provinces?locale=${q}`)
    if (json?.success) {
      provinces.value = json.data || []
    } else {
      provinces.value = []
      loadError.value = t('common.loadFailed')
      failedLevel.value = 'provinces'
    }
  } catch (err) {
    console.error('[partner-address] 加载省份失败:', err)
    provinces.value = []
    loadError.value = t('common.loadFailed')
    failedLevel.value = 'provinces'
  } finally {
    provincesLoading.value = false
  }
}

let districtsSeq = 0
let subDistrictsSeq = 0

async function fetchDistricts (provinceId) {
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
    const q = encodeURIComponent(locale.value || 'zh-CN')
    const json = await fetchJsonPath(`/administrative-regions/provinces/${provinceId}/districts?locale=${q}`)
    if (seq !== districtsSeq || Number(provinceId) !== Number(selectedProvince.value || 0)) return
    if (json?.success) {
      districts.value = json.data || []
    } else {
      districts.value = []
      loadError.value = t('common.loadFailed')
      failedLevel.value = 'districts'
    }
  } catch (err) {
    if (seq !== districtsSeq) return
    console.error('[partner-address] 加载市区失败:', err)
    districts.value = []
    loadError.value = t('common.loadFailed')
    failedLevel.value = 'districts'
  } finally {
    if (seq === districtsSeq) districtsLoading.value = false
  }
}

async function fetchSubDistricts (districtId) {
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
    const q = encodeURIComponent(locale.value || 'zh-CN')
    const json = await fetchJsonPath(`/administrative-regions/districts/${districtId}/sub-districts?locale=${q}`)
    if (seq !== subDistrictsSeq || Number(districtId) !== Number(selectedDistrict.value || 0)) return
    if (json?.success) {
      subDistricts.value = json.data || []
    } else {
      subDistricts.value = []
      loadError.value = t('common.loadFailed')
      failedLevel.value = 'subDistricts'
    }
  } catch (err) {
    if (seq !== subDistrictsSeq) return
    console.error('[partner-address] 加载子区失败:', err)
    subDistricts.value = []
    loadError.value = t('common.loadFailed')
    failedLevel.value = 'subDistricts'
  } finally {
    if (seq === subDistrictsSeq) subDistrictsLoading.value = false
  }
}

/** 失败后重试：只重试失败的那一层（第 8 轮） */
function retryLoad () {
  if (failedLevel.value === 'districts') return fetchDistricts(selectedProvince.value)
  if (failedLevel.value === 'subDistricts') return fetchSubDistricts(selectedDistrict.value)
  return fetchProvinces()
}

function emitChange () {
  const pid = selectedProvince.value
  const did = selectedDistrict.value
  const sid = selectedSubDistrict.value
  const value = {
    province: pid || null,
    district: did || null,
    subDistrict: sid || null,
    postalCode: postalCode.value || '',
    provinceData: provinces.value.find((p) => p.id === pid),
    districtData: districts.value.find((d) => d.id === did),
    subDistrictData: subDistricts.value.find((s) => s.id === sid)
  }
  emit('update:modelValue', value)
  emit('change', value)
}

function handleProvinceChange () {
  selectedDistrict.value = 0
  selectedSubDistrict.value = 0
  postalCode.value = ''
  districts.value = []
  subDistricts.value = []
  fetchDistricts(selectedProvince.value)
  subDistrictsSeq += 1
  subDistrictsLoading.value = false
  emitChange()
}

function handleDistrictChange () {
  selectedSubDistrict.value = 0
  postalCode.value = ''
  subDistricts.value = []
  fetchSubDistricts(selectedDistrict.value)
  emitChange()
}

function handleSubDistrictChange () {
  if (selectedSubDistrict.value) {
    const sub = subDistricts.value.find((s) => s.id === selectedSubDistrict.value)
    if (sub?.postal_code) postalCode.value = String(sub.postal_code).trim().slice(0, 10)
    else postalCode.value = ''
  } else {
    postalCode.value = ''
  }
  emitChange()
}

watch(locale, () => {
  fetchProvinces()
  if (selectedProvince.value) fetchDistricts(selectedProvince.value)
  if (selectedDistrict.value) fetchSubDistricts(selectedDistrict.value)
})

// 只监听原始值元组（不用 deep），且自身 emit 回传相同值时直接跳过 —— 消除双请求/邮编触发重拉
watch(
  () => [
    props.modelValue?.province ?? null,
    props.modelValue?.district ?? null,
    props.modelValue?.subDistrict ?? null,
    props.modelValue?.postalCode || ''
  ],
  ([p, d, s, zip]) => {
    if (!props.modelValue || typeof props.modelValue !== 'object') return
    const np = p ? Number(p) : 0
    const nd = d ? Number(d) : 0
    const ns = s ? Number(s) : 0
    const sameProvince = np === Number(selectedProvince.value || 0)
    const sameDistrict = nd === Number(selectedDistrict.value || 0)
    const sameSub = ns === Number(selectedSubDistrict.value || 0)
    const sameZip = String(zip || '') === String(postalCode.value || '')
    if (sameProvince && sameDistrict && sameSub && sameZip) return

    postalCode.value = zip || ''
    if (!sameProvince) {
      selectedProvince.value = np
      selectedDistrict.value = nd
      selectedSubDistrict.value = ns
      fetchDistricts(selectedProvince.value)
      fetchSubDistricts(selectedDistrict.value)
    } else if (!sameDistrict) {
      selectedDistrict.value = nd
      selectedSubDistrict.value = ns
      fetchSubDistricts(selectedDistrict.value)
    } else if (!sameSub) {
      selectedSubDistrict.value = ns
    }
  },
  { immediate: true }
)

onMounted(fetchProvinces)
</script>

<style scoped>
.partner-region-select {
  display: block;
  width: 100%;
  min-height: 44px;
  border-radius: 0.75rem;
  border: 1px solid rgb(209 213 219);
  padding: 0.5rem 0.75rem;
  font-size: 1rem;
  line-height: 1.35;
  background: #fff;
  color: rgb(17 24 39);
}

.partner-region-select:focus {
  outline: none;
  border-color: rgb(13 148 136);
  box-shadow: 0 0 0 3px rgb(204 251 241);
}

.partner-region-select:disabled {
  background: rgb(249 250 251);
  color: rgb(107 114 128);
}

.partner-region-postal {
  display: block;
  width: 100%;
  min-height: 44px;
  border-radius: 0.75rem;
  border: 1px solid rgb(209 213 219);
  padding: 0.5rem 0.75rem;
  font-size: 1rem;
  background: rgb(249 250 251);
  color: rgb(75 85 99);
}

.partner-region-postal:focus {
  outline: none;
}
</style>
