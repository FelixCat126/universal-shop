<template>
  <div class="max-w-3xl mx-auto px-3 sm:px-4 py-4 sm:py-6">
    <header class="mb-5">
      <p class="text-xs font-semibold uppercase tracking-[0.16em] text-primary-600">{{ t('nav.brand') }}</p>
      <h1 class="mt-1 text-xl font-bold tracking-tight text-gray-900 sm:text-2xl">{{ t('addresses.title') }}</h1>
      <p class="mt-1.5 text-sm leading-relaxed text-gray-500">{{ t('addresses.subtitle') }}</p>
    </header>

    <button
      type="button"
      class="mb-5 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 py-3 font-semibold text-white shadow-md shadow-primary-900/10 touch-manipulation hover:bg-primary-700 active:opacity-95"
      @click="openCreate"
    >
      <PlusIcon class="h-5 w-5" aria-hidden="true" />
      {{ t('addresses.add') }}
    </button>

    <ul v-if="!loading && list.length" class="space-y-3.5">
      <li
        v-for="a in list"
        :key="a.id"
        :class="[
          'partner-card partner-address-card rounded-xl border bg-white p-4 shadow-soft sm:p-5',
          a.is_default ? 'border-primary-200 ring-1 ring-primary-100/70' : 'border-gray-200/80'
        ]"
      >
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <span v-if="a.is_default" class="inline-flex items-center gap-1 rounded-full bg-primary-50 px-2.5 py-1 text-xs font-semibold text-primary-700 ring-1 ring-inset ring-primary-200">
            <CheckCircleIcon class="h-3.5 w-3.5" aria-hidden="true" />
            {{ t('addresses.defaultTag') }}
          </span>
          <span v-if="a.label" class="min-w-0 rounded-md bg-gray-100 px-2 py-1 text-xs font-semibold text-gray-600 [overflow-wrap:anywhere]">{{ a.label }}</span>
        </div>
        <div class="mt-3 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
          <p class="min-w-0 text-base font-bold leading-relaxed text-gray-900 [overflow-wrap:anywhere]">{{ a.recipient_name }}</p>
          <p class="min-w-0 text-sm font-medium text-gray-600 tabular-nums [overflow-wrap:anywhere]">{{ displayPhone(a) }}</p>
        </div>
        <p class="mt-2 whitespace-pre-line text-sm leading-relaxed text-gray-600 [overflow-wrap:anywhere]">{{ formatLines(a) }}</p>
        <div class="mt-4 flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3">
          <button
            type="button"
            class="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary-50 px-3.5 text-sm font-semibold text-primary-700 touch-manipulation hover:bg-primary-100"
            @click="openEdit(a)"
          >
            {{ t('addresses.edit') }}
          </button>
          <button
            v-if="!a.is_default"
            type="button"
            class="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-gray-200 bg-white px-3.5 text-sm font-semibold text-gray-600 touch-manipulation hover:bg-gray-50"
            @click="makeDefault(a)"
          >
            {{ t('addresses.setDefault') }}
          </button>
          <button
            type="button"
            class="inline-flex min-h-[44px] items-center justify-center rounded-lg px-3.5 text-sm font-semibold text-red-600 touch-manipulation hover:bg-red-50 sm:ml-auto"
            @click="remove(a)"
          >
            {{ t('addresses.delete') }}
          </button>
        </div>
      </li>
    </ul>

    <p
      v-else-if="!loading"
      class="text-center text-sm text-gray-500 py-12 border border-dashed border-gray-200 rounded-xl"
    >
      {{ t('shop.noAddress') }}
    </p>
    <div v-else class="flex justify-center py-12">
      <span class="h-10 w-10 border-2 border-primary-200 border-t-primary-600 rounded-full animate-spin" />
    </div>

    <Teleport to="body">
      <div
        v-if="dialog"
        class="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/50 backdrop-blur-sm"
        @pointerdown.self="editOverlayPointerDown"
        @pointerup.self="editOverlayPointerUp"
        @pointercancel.self="editOverlayDismissCancel"
      >
        <div
          :ref="editPanelRef"
          role="dialog"
          aria-modal="true"
          aria-labelledby="addr-edit-title"
          tabindex="-1"
          class="partner-dialog partner-addr-sheet flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-[1.35rem] border border-gray-200/80 bg-white shadow-[0_-8px_40px_rgba(0,0,0,0.12)] ring-1 ring-black/5 sm:max-w-md sm:rounded-2xl"
          @pointerdown.stop="clearEditOverlayDismissArm"
        >
          <div class="sm:hidden flex justify-center pt-2 pb-1 shrink-0" aria-hidden="true">
            <span class="h-1 w-9 rounded-full bg-gray-200" />
          </div>

          <header
            class="relative shrink-0 border-b border-gray-100 bg-white px-4 py-3"
          >
            <button
              type="button"
              class="touch-manipulation absolute left-2 top-1/2 -translate-y-1/2 p-2.5 rounded-full text-gray-500 hover:bg-gray-100/90 active:bg-gray-200 min-h-[44px] min-w-[44px] flex items-center justify-center"
              :aria-label="t('addresses.closeModal')"
              @click="closeDialog"
            >
              <XMarkIcon class="w-5 h-5" aria-hidden="true" />
            </button>
            <h2 id="addr-edit-title" class="text-center text-[17px] font-semibold tracking-tight text-gray-900 px-11">
              {{ editId ? t('addresses.edit') : t('addresses.add') }}
            </h2>
          </header>

          <div
            class="overflow-y-auto overscroll-contain flex-1 px-4 py-4"
            :style="{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }"
          >
            <form class="space-y-4 pb-16" @submit.prevent="save">
              <div>
                <label class="block text-xs font-medium text-gray-600 mb-1">{{ t('addresses.recipient') }}</label>
                <input
                  v-model="form.recipient_name"
                  required
                  autocomplete="name"
                  class="w-full rounded-xl border-gray-300 min-h-[44px] py-2.5 px-3 text-base touch-manipulation shadow-sm focus:border-primary-500 focus:ring-primary-500"
                />
              </div>

              <div>
                <label class="block text-xs font-medium text-gray-600 mb-1">{{ t('addresses.phone') }}</label>
                <p class="text-[11px] text-gray-500 mb-2 leading-snug">{{ t('addresses.phoneSuffix') }}</p>
                <div class="flex flex-col gap-2 sm:flex-row sm:items-stretch">
                  <div class="w-full sm:w-[7.75rem] shrink-0">
                    <PhoneCountryCode v-model="form.phone_country_code" />
                  </div>
                  <div class="flex-1 min-w-0">
                    <input
                      v-model="form.phone"
                      required
                      inputmode="tel"
                      autocomplete="tel-national"
                      class="w-full rounded-xl border-gray-300 min-h-[44px] py-2.5 px-3 text-base touch-manipulation shadow-sm focus:border-primary-500 focus:ring-primary-500"
                    />
                  </div>
                </div>
              </div>

              <div class="rounded-xl border border-gray-200/80 bg-gray-50/70 p-3">
                <div
                  v-if="regionResolveError"
                  data-testid="partner-region-resolve-error"
                  role="alert"
                  class="partner-alert mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs leading-relaxed text-red-800"
                >
                  <ExclamationTriangleIcon class="h-5 w-5 shrink-0 text-red-500" aria-hidden="true" />
                  <span class="min-w-0 flex-1 [overflow-wrap:anywhere]">{{ t('addresses.regionLoadFailed') }}</span>
                  <button
                    type="button"
                    data-testid="partner-region-retry"
                    class="min-h-[44px] shrink-0 rounded-lg border border-red-200 bg-white px-3 text-sm font-semibold text-red-700 touch-manipulation hover:bg-red-100"
                    @click="retryRegionResolve"
                  >
                    {{ t('common.retry') }}
                  </button>
                </div>
                <ThailandAddressSelector v-model="regionModel" @change="onRegionChange" />
              </div>

              <div>
                <label class="block text-xs font-medium text-gray-600 mb-1">{{ t('addresses.detail') }}</label>
                <textarea
                  v-model="form.detail"
                  required
                  rows="3"
                  :placeholder="t('addresses.detailPh')"
                  class="w-full rounded-xl border-gray-300 py-2.5 px-3 text-base touch-manipulation shadow-sm focus:border-primary-500 focus:ring-primary-500"
                />
              </div>
              <div>
                <label class="block text-xs font-medium text-gray-600 mb-1">{{ t('addresses.label') }}</label>
                <input
                  v-model="form.label"
                  class="w-full rounded-xl border-gray-300 min-h-[44px] py-2.5 px-3 text-base touch-manipulation shadow-sm focus:border-primary-500 focus:ring-primary-500"
                  :placeholder="t('addresses.labelPh')"
                />
              </div>

              <!-- 第 74 轮：44px 热区只包住勾选框本身，文字不再切换勾选 -->
              <div class="flex items-center text-sm text-gray-700 py-2 min-h-[44px] touch-manipulation">
                <label class="inline-flex items-center justify-center h-11 w-11 cursor-pointer shrink-0">
                  <input v-model="form.is_default" type="checkbox" class="rounded border-gray-300 text-primary-600 size-5" :aria-label="t('addresses.setDefault')" />
                </label>
                <span>{{ t('addresses.setDefault') }}</span>
              </div>
            </form>
          </div>

          <footer
            class="shrink-0 flex gap-2 px-4 pt-2 border-t border-gray-100 bg-white/95 backdrop-blur-sm pb-[max(0.75rem,env(safe-area-inset-bottom))]"
          >
            <button
              type="button"
              class="flex-1 py-3.5 rounded-xl border border-gray-200 font-medium text-gray-800 min-h-[48px] touch-manipulation bg-white hover:bg-gray-50 disabled:opacity-60"
              :disabled="saving"
              @click="closeDialog"
            >
              {{ t('addresses.cancel') }}
            </button>
            <button
              type="button"
              class="flex-1 py-3.5 rounded-xl bg-primary-600 text-white font-semibold min-h-[48px] touch-manipulation shadow-soft hover:bg-primary-700 active:opacity-95 disabled:opacity-60"
              :disabled="saving"
              @click="save"
            >
              {{ t('addresses.save') }}
            </button>
          </footer>
        </div>
      </div>
    </Teleport>

    <!-- 删除地址二次确认（非浏览器原生 confirm） -->
    <Teleport to="body">
      <div
        v-if="deleteConfirmOpen"
        class="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm"
        role="dialog"
        aria-modal="true"
        aria-labelledby="addr-del-title"
        @pointerdown.self="deleteOverlayPointerDown"
        @pointerup.self="deleteOverlayPointerUp"
        @pointercancel.self="deleteOverlayDismissCancel"
      >
        <div
          :ref="deleteConfirmPanelRef"
          tabindex="-1"
          class="partner-dialog partner-addr-del-sheet flex w-full max-w-sm flex-col overflow-hidden rounded-2xl border border-gray-200/80 bg-white shadow-[0_16px_48px_rgba(0,0,0,0.18)] ring-1 ring-black/5 sm:max-w-md"
          @pointerdown.stop="clearDeleteOverlayDismissArm"
        >
          <div class="px-5 pt-5 pb-3">
            <h2 id="addr-del-title" class="text-base font-semibold text-gray-900">{{ t('addresses.deleteConfirmTitle') }}</h2>
            <p class="mt-2 text-sm text-gray-600 leading-relaxed">{{ t('addresses.deleteConfirmBody') }}</p>
            <p class="mt-3 line-clamp-2 break-words text-xs leading-relaxed text-gray-500 [overflow-wrap:anywhere]">{{ pendingDeleteHint }}</p>
          </div>
          <div
            class="flex border-t border-gray-100 bg-gray-50/50"
            :style="{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }"
          >
            <button
              type="button"
              class="flex-1 py-3.5 text-[15px] font-medium text-gray-700 hover:bg-gray-50 min-h-[52px] touch-manipulation disabled:opacity-50"
              :disabled="deleteSubmitting"
              @click="closeDeleteConfirm"
            >
              {{ t('addresses.cancel') }}
            </button>
            <button
              type="button"
              class="flex-1 py-3.5 text-[15px] font-semibold text-red-600 hover:bg-red-50 min-h-[52px] touch-manipulation disabled:opacity-50 border-l border-gray-100"
              :disabled="deleteSubmitting"
              @click="confirmRemove"
            >
              {{ deleteSubmitting ? t('addresses.deleting') : t('addresses.delete') }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue'
import { CheckCircleIcon, ExclamationTriangleIcon, PlusIcon, XMarkIcon } from '@heroicons/vue/24/outline'
import { useI18n } from 'vue-i18n'
import config from '../../config/index.js'
import ThailandAddressSelector from '../components/ThailandAddressSelector.vue'
import PhoneCountryCode from '../components/PhoneCountryCode.vue'
import { validatePhoneI18n, formatPhoneDisplay } from '../../portal/utils/phoneValidation.js'
import { usePartnerStore } from '../stores/partner.js'
import { useToast } from '../composables/useToast.js'
import { useModalDialog } from '../../portal/composables/useModalDialog.js'

const { t, locale } = useI18n()
const store = usePartnerStore()
const toast = useToast()

const loading = ref(true)
const list = ref([])
const dialog = ref(false)
const editId = ref(null)

const deleteConfirmOpen = ref(false)
const pendingDeleteRow = ref(null)
const deleteSubmitting = ref(false)

/**
 * 两个弹窗的无障碍行为（第 86 轮 · M4）
 *
 * 以前这两个弹窗**没接** `useModalDialog` → Esc 关不掉、焦点不管理、
 * 读屏软件也拿不到 dialog 语义。
 *
 * 合作方端直接复用门户端那一份（`src/portal/composables/useModalDialog.js`）——
 * 三端行为一致，改一处就够。
 */
const saving = ref(false)
let addressSaveEpoch = 0

function closeDialog () {
  if (!saving.value) dialog.value = false
}

const { panelRef: editPanelRef } = useModalDialog(dialog, () => {
  closeDialog()
})
const { panelRef: deleteConfirmPanelRef } = useModalDialog(deleteConfirmOpen, () => {
  closeDeleteConfirm()
})

/** 遮罩关闭：仅当 pointer 在遮罩上按下且在同元素上抬起，避免输入框内拖选松手在遮罩上误关窗 */
const editOverlayDismissArmed = ref(false)
const deleteOverlayDismissArmed = ref(false)

function editOverlayPointerDown (e) {
  if (e.pointerType === 'mouse' && e.button !== 0) return
  editOverlayDismissArmed.value = e.target === e.currentTarget
}

function editOverlayPointerUp (e) {
  if (editOverlayDismissArmed.value && e.target === e.currentTarget) closeDialog()
  editOverlayDismissArmed.value = false
}

function editOverlayDismissCancel () {
  editOverlayDismissArmed.value = false
}

function clearEditOverlayDismissArm () {
  editOverlayDismissArmed.value = false
}

function deleteOverlayPointerDown (e) {
  if (e.pointerType === 'mouse' && e.button !== 0) return
  deleteOverlayDismissArmed.value = e.target === e.currentTarget
}

function deleteOverlayPointerUp (e) {
  if (deleteSubmitting.value) {
    deleteOverlayDismissArmed.value = false
    return
  }
  if (deleteOverlayDismissArmed.value && e.target === e.currentTarget) closeDeleteConfirm()
  deleteOverlayDismissArmed.value = false
}

function deleteOverlayDismissCancel () {
  deleteOverlayDismissArmed.value = false
}

function clearDeleteOverlayDismissArm () {
  deleteOverlayDismissArmed.value = false
}

const pendingDeleteHint = computed(() => {
  const a = pendingDeleteRow.value
  if (!a) return ''
  const summary = `${a.recipient_name} · ${displayPhone(a)}`
  const geo = formatLines(a)
  return geo && geo !== summary ? `${summary} · ${geo.replace(/\n+/g, ' · ')}` : summary
})

function closeDeleteConfirm () {
  deleteOverlayDismissArmed.value = false
  if (deleteSubmitting.value) return
  deleteConfirmOpen.value = false
  pendingDeleteRow.value = null
}

const regionModel = ref({
  province: null,
  district: null,
  subDistrict: null,
  postalCode: ''
})
const regionResolveError = ref(false)
let regionResolveSeq = 0
let regionResolveAddress = null

const form = reactive({
  recipient_name: '',
  phone_country_code: '+66',
  phone: '',
  province: '',
  city: '',
  district: '',
  postal_code: '',
  detail: '',
  label: '',
  is_default: false
})

function displayPhone (a) {
  return formatPhoneDisplay(a.phone, normalizeCc(a.phone_country_code))
}

function normalizeCc (cc) {
  const c = cc != null ? String(cc).trim() : ''
  if (c === '+86' || c === '+66' || c === '+60') return c
  return '+66'
}

function resetRegion () {
  regionModel.value = { province: null, district: null, subDistrict: null, postalCode: '' }
}

function onRegionChange (regionData) {
  form.province = regionData.provinceData?.name ? String(regionData.provinceData.name) : ''
  form.city = regionData.districtData?.name ? String(regionData.districtData.name) : ''
  form.district = regionData.subDistrictData?.name ? String(regionData.subDistrictData.name) : ''
  form.postal_code = regionData.postalCode ? String(regionData.postalCode).trim().slice(0, 10) : ''
}

function formatLines (a) {
  const geoParts = [a.province, a.city, a.district].filter(Boolean)
  let top = geoParts.join(' ')
  const pc = a.postal_code != null ? String(a.postal_code).trim() : ''
  if (pc) top = top ? `${top} ${pc}` : pc
  return [top, a.detail].filter(Boolean).join('\n')
}

async function fetchJsonPath (path) {
  const res = await fetch(config.buildApiUrl(path.startsWith('/') ? path : `/${path}`))
  if (!res.ok) throw new Error(`Region request failed: ${res.status}`)
  return res.json()
}


async function resolveSavedToRegionModel (addr) {
  const result = {
    province: null,
    district: null,
    subDistrict: null,
    postalCode: addr.postal_code ? String(addr.postal_code).trim().slice(0, 10) : ''
  }

  const provName = typeof addr?.province === 'string' ? addr.province.trim() : ''
  if (!provName) return result

  const localesTry = [locale.value, 'zh-CN', 'th-TH', 'en-US'].filter((x, i, a) => a.indexOf(x) === i)

  for (const loc of localesTry) {
    const q = encodeURIComponent(loc)
    const pj = await fetchJsonPath(`/administrative-regions/provinces?locale=${q}`)
    if (!pj.success || !Array.isArray(pj.data) || !pj.data.length) continue

    const prov = pj.data.find((x) => x.name === provName)
    if (!prov) continue
    result.province = prov.id

    const dj = await fetchJsonPath(`/administrative-regions/provinces/${prov.id}/districts?locale=${q}`)
    if (!dj.success || !Array.isArray(dj.data) || !dj.data.length) return result

    const cityName = typeof addr.city === 'string' ? addr.city.trim() : ''
    const subName = typeof addr.district === 'string' ? addr.district.trim() : ''

    let amphoeId = null
    if (cityName) amphoeId = dj.data.find((x) => x.name === cityName)?.id ?? null
    else if (subName) amphoeId = dj.data.find((x) => x.name === subName)?.id ?? null

    if (!amphoeId) return result
    result.district = amphoeId

    const sj = await fetchJsonPath(`/administrative-regions/districts/${amphoeId}/sub-districts?locale=${q}`)
    if (!sj.success || !Array.isArray(sj.data) || !sj.data.length) return result

    if (cityName && subName) {
      const tambon = sj.data.find((x) => x.name === subName)
      if (tambon) {
        result.subDistrict = tambon.id
        if (tambon.postal_code) result.postalCode = String(tambon.postal_code).trim().slice(0, 10)
      }
    }
    return result
  }

  return result
}

async function load () {
  loading.value = true
  try {
    const res = await store.api('/addresses')
    const json = await res.json()
    if (json.success) list.value = json.data || []
    else toast.error(json.message || t('addresses.loadFail'))
  } catch {
    toast.error(t('addresses.loadFail'))
  } finally {
    loading.value = false
  }
}

function openCreate () {
  addressSaveEpoch += 1
  regionResolveSeq++
  regionResolveAddress = null
  regionResolveError.value = false
  editOverlayDismissArmed.value = false
  editId.value = null
  dialog.value = true
  Object.assign(form, {
    recipient_name: '',
    phone_country_code: '+66',
    phone: '',
    province: '',
    city: '',
    district: '',
    postal_code: '',
    detail: '',
    label: '',
    is_default: list.value.length === 0
  })
  resetRegion()
}

async function resolveRegionForEdit (a) {
  const seq = ++regionResolveSeq
  regionResolveAddress = a
  regionResolveError.value = false
  try {
    const model = await resolveSavedToRegionModel(a)
    // 连续点两条地址时，旧请求不得覆盖后打开的表单。
    if (seq !== regionResolveSeq || editId.value !== a.id) return
    regionModel.value = model
  } catch {
    if (seq !== regionResolveSeq || editId.value !== a.id) return
    // 辅助下拉失败是局部问题：保留原始表单文本，绝不能冒泡成整站 fatalError。
    regionResolveError.value = true
  }
}

function retryRegionResolve () {
  const a = regionResolveAddress
  if (a && editId.value === a.id) void resolveRegionForEdit(a)
}

function openEdit (a) {
  addressSaveEpoch += 1
  editOverlayDismissArmed.value = false
  editId.value = a.id
  dialog.value = true
  regionResolveError.value = false
  Object.assign(form, {
    recipient_name: a.recipient_name,
    phone_country_code: normalizeCc(a.phone_country_code),
    phone: typeof a.phone === 'string' ? a.phone : '',
    province: typeof a.province === 'string' ? a.province : '',
    city: typeof a.city === 'string' ? a.city : '',
    district: typeof a.district === 'string' ? a.district : '',
    postal_code: typeof a.postal_code === 'string' ? a.postal_code : '',
    detail: a.detail,
    label: a.label || '',
    is_default: !!a.is_default
  })
  resetRegion()
  void resolveRegionForEdit(a)
}

async function save () {
  if (saving.value) return
  if (!form.recipient_name?.trim() || !form.phone?.trim() || !form.detail?.trim()) {
    toast.warning(t('addresses.validation'))
    return
  }
  const pv = validatePhoneI18n(form.phone, form.phone_country_code, t)
  if (!pv.isValid) {
    toast.warning(pv.message)
    return
  }

  if (!form.province?.trim() || !form.city?.trim() || !form.district?.trim() || !String(form.postal_code || '').trim()) {
    toast.warning(t('addresses.regionRequired'))
    return
  }

  const epoch = addressSaveEpoch
  const currentEditId = editId.value
  const payload = {
    recipient_name: form.recipient_name.trim(),
    phone_country_code: normalizeCc(form.phone_country_code),
    phone: form.phone.replace(/[\s-]/g, '').trim(),
    province: form.province.trim(),
    city: form.city.trim(),
    district: form.district.trim(),
    postal_code: String(form.postal_code).trim().slice(0, 10),
    detail: form.detail.trim(),
    label: form.label?.trim() || null,
    is_default: form.is_default
  }
  saving.value = true
  try {
    const url = currentEditId ? `/addresses/${currentEditId}` : '/addresses'
    const method = currentEditId ? 'PUT' : 'POST'
    const res = await store.api(url, { method, body: JSON.stringify(payload) })
    const json = await res.json()
    if (!json.success) {
      toast.error(json.message || t('common.error'))
      return
    }
    toast.success(t('addresses.saveOk'))
    if (epoch === addressSaveEpoch) dialog.value = false
    await load()
  } catch {
    toast.error(t('common.error'))
  } finally {
    saving.value = false
  }
}

function remove (a) {
  deleteOverlayDismissArmed.value = false
  pendingDeleteRow.value = a
  deleteConfirmOpen.value = true
}

async function confirmRemove () {
  const a = pendingDeleteRow.value
  if (!a || deleteSubmitting.value) return
  deleteSubmitting.value = true
  try {
    const res = await store.api(`/addresses/${a.id}`, { method: 'DELETE' })
    const json = await res.json()
    if (!json.success) {
      toast.error(json.message || t('common.error'))
      return
    }
    toast.success(t('addresses.deleteOk'))
    closeDeleteConfirm()
    await load()
  } catch {
    toast.error(t('common.error'))
  } finally {
    deleteSubmitting.value = false
  }
}

async function makeDefault (a) {
  try {
    const res = await store.api(`/addresses/${a.id}/default`, { method: 'PUT' })
    const json = await res.json()
    if (!json.success) {
      toast.error(json.message || t('common.error'))
      return
    }
    toast.success(t('addresses.defaultOk'))
    await load()
  } catch {
    toast.error(t('common.error'))
  }
}

onMounted(load)
</script>