<template>
  <div class="system-config">
    <div class="admin-module-toolbar">
      <el-button type="primary" @click="loadConfigs" :loading="loading">
        <AppIcon name="refresh" />
        {{ t('systemConfig.refreshConfig') }}
      </el-button>
    </div>

    <div class="config-sections">
      <!-- 多币种汇算（相对门户商品泰铢标价）— 放首屏便于查找 -->
      <el-card class="config-card" shadow="hover">
        <template #header>
          <div class="card-header">
            <h3>{{ t('systemConfig.exchangeRates') }}</h3>
            <span class="card-subtitle">{{ t('systemConfig.exchangeRatesSubtitle') }}</span>
          </div>
        </template>
        
        <div class="config-content">
          <div class="exchange-rate-section">
            <el-alert
              type="info"
              :closable="false"
              show-icon
              class="exchange-rates-intro-alert"
            >
              {{ t('systemConfig.exchangeRatesIntro') }}
            </el-alert>

            <div class="fx-grid">
              <div class="fx-item">
                <div class="fx-item-labels">
                  <span class="fx-item-title">{{ t('systemConfig.fxUSD') }}</span>
                </div>
                <el-input-number
                  v-model="exchangeRatesUsd"
                  :min="0"
                  :precision="2"
                  :step="0.01"
                  class="fx-item-input"
                />
              </div>
              <div class="fx-item">
                <div class="fx-item-labels">
                  <span class="fx-item-title">{{ t('systemConfig.fxCNY') }}</span>
                </div>
                <el-input-number
                  v-model="exchangeRatesCny"
                  :min="0"
                  :precision="2"
                  :step="0.01"
                  class="fx-item-input"
                />
              </div>
              <div class="fx-item">
                <div class="fx-item-labels">
                  <span class="fx-item-title">{{ t('systemConfig.fxMYR') }}</span>
                </div>
                <el-input-number
                  v-model="exchangeRatesMyr"
                  :min="0"
                  :precision="2"
                  :step="0.01"
                  class="fx-item-input"
                />
              </div>
            </div>

            <div class="exchange-rate-input" style="margin-top: 16px">
              <el-button type="primary" @click="saveExchangeRates">{{ t('systemConfig.saveExchangeRates') }}</el-button>
              <el-button @click="resetExchangeRates">{{ t('systemConfig.resetExchangeRates') }}</el-button>
            </div>

            <div class="exchange-rate-tips">
              <p>{{ t('systemConfig.exchangeRatesTips.base') }}</p>
              <p>{{ t('systemConfig.exchangeRatesTips.range') }}</p>
              <p>{{ t('systemConfig.exchangeRatesTips.precision') }}</p>
              <p>{{ t('systemConfig.exchangeRatesTips.usdt') }}</p>
            </div>
          </div>
        </div>
      </el-card>

      <!-- 首页长图配置 -->
      <el-card class="config-card" shadow="hover">
        <template #header>
          <div class="card-header">
            <h3>{{ t('systemConfig.homeBanner') }}</h3>
            <span class="card-subtitle">{{ t('systemConfig.homeBannerSubtitle') }}</span>
          </div>
        </template>
        
        <div class="config-content">
          <div class="current-image" v-if="homeBanner">
            <h4>{{ t('systemConfig.currentImage') }}</h4>
            <div class="image-preview">
              <img :src="getImageUrl(homeBanner)" :alt="t('systemConfig.homeLongImageAlt')" />
              <div class="image-actions">
                <el-button type="danger" size="small" @click="deleteHomeBanner" :loading="deleting.homeBanner">
                  <AppIcon name="delete" />
                  {{ t('systemConfig.deleteImage') }}
                </el-button>
              </div>
            </div>
          </div>
          
          <div class="upload-section">
            <h4>{{ homeBanner ? t('systemConfig.replaceImage') : t('systemConfig.uploadImage') }}</h4>
            <el-upload
              class="upload-demo"
              :action="uploadUrl + '/upload/home-banner'"
              :headers="uploadHeaders"
              :show-file-list="false"
              :before-upload="beforeHomeBannerUpload"
              :on-success="handleHomeBannerSuccess"
              :on-error="handleHomeBannerError"
              name="banner"
            >
              <el-button type="primary" :loading="uploading.homeBanner">
                <AppIcon name="upload" />
                {{ uploading.homeBanner ? t('systemConfig.uploading') : t('systemConfig.selectImage') }}
              </el-button>
            </el-upload>
            <div class="upload-tips">
              <p>{{ t('systemConfig.uploadTips.bannerSize') }}</p>
              <p>{{ t('systemConfig.uploadTips.bannerFormat') }}</p>
              <p>{{ t('systemConfig.uploadTips.bannerFileSize') }}</p>
              <p>{{ t('systemConfig.uploadTips.bannerDisplay') }}</p>
            </div>
          </div>
        </div>
      </el-card>

      <!-- 支付二维码配置 -->
      <el-card class="config-card" shadow="hover">
        <template #header>
          <div class="card-header">
            <h3>{{ t('systemConfig.paymentQR') }}</h3>
            <span class="card-subtitle">{{ t('systemConfig.paymentQRSubtitle') }}</span>
          </div>
        </template>
        
        <div class="config-content">
          <div class="current-image" v-if="paymentQR">
            <h4>{{ t('systemConfig.currentQR') }}</h4>
            <div class="image-preview qr-preview">
              <img :src="getImageUrl(paymentQR)" :alt="t('systemConfig.paymentQrAlt')" />
              <div class="image-actions">
                <el-button type="danger" size="small" @click="deletePaymentQR" :loading="deleting.paymentQR">
                  <AppIcon name="delete" />
                  {{ t('systemConfig.deleteQR') }}
                </el-button>
              </div>
            </div>
          </div>
          
          <div class="upload-section">
            <h4>{{ paymentQR ? t('systemConfig.replaceQR') : t('systemConfig.uploadQR') }}</h4>
            <el-upload
              class="upload-demo"
              :action="uploadUrl + '/upload/payment-qr'"
              :headers="uploadHeaders"
              :show-file-list="false"
              :before-upload="beforePaymentQRUpload"
              :on-success="handlePaymentQRSuccess"
              :on-error="handlePaymentQRError"
              name="qrcode"
            >
              <el-button type="primary" :loading="uploading.paymentQR">
                <AppIcon name="upload" />
                {{ uploading.paymentQR ? t('systemConfig.uploading') : t('systemConfig.selectQR') }}
              </el-button>
            </el-upload>
            <div class="upload-tips">
              <p>{{ t('systemConfig.uploadTips.qrSize') }}</p>
              <p>{{ t('systemConfig.uploadTips.qrFormat') }}</p>
              <p>{{ t('systemConfig.uploadTips.qrFileSize') }}</p>
              <p>{{ t('systemConfig.uploadTips.qrDisplay') }}</p>
            </div>
          </div>
        </div>
      </el-card>

      <!-- 货币单位（全站统一） -->
      <el-card class="config-card" shadow="hover">
        <template #header>
          <div class="card-header">
            <h3>{{ t('systemConfig.currencyUnit') }}</h3>
            <span class="card-subtitle">{{ t('systemConfig.currencyUnitSubtitle') }}</span>
          </div>
        </template>
        <div class="config-content">
          <div class="currency-unit-section">
            <el-select
              v-model="currencyCode"
              style="width: 280px"
            >
              <el-option value="THB" :label="t('systemConfig.currencyOptions.THB')" />
              <el-option value="USD" :label="t('systemConfig.currencyOptions.USD')" />
              <el-option value="CNY" :label="t('systemConfig.currencyOptions.CNY')" />
              <el-option value="MYR" :label="t('systemConfig.currencyOptions.MYR')" />
            </el-select>
            <el-button
              type="primary"
              style="margin-left: 12px"
              @click="saveCurrencyUnit"
            >
              {{ t('systemConfig.saveCurrencyUnit') }}
            </el-button>
            <div class="exchange-rate-tips" style="margin-top: 12px">
              <p>{{ t('systemConfig.currencyUnitTips') }}</p>
            </div>
          </div>
        </div>
      </el-card>

      <!-- 积分获取比率（每 1 泰铢实付获得积分数） -->
      <el-card class="config-card" shadow="hover">
        <template #header>
          <div class="card-header">
            <h3>{{ t('systemConfig.pointsEarnRate') }}</h3>
            <span class="card-subtitle">{{ t('systemConfig.pointsEarnRateSubtitle') }}</span>
          </div>
        </template>
        <div class="config-content">
          <div class="currency-unit-section">
            <el-input-number
              v-model="pointsEarnRate"
              :min="0"
              :precision="4"
              :step="0.01"
              style="width: 280px"
            />
            <el-button
              type="primary"
              style="margin-left: 12px"
              @click="savePointsEarnRate"
            >
              {{ t('systemConfig.savePointsEarnRate') }}
            </el-button>
            <div class="exchange-rate-tips" style="margin-top: 12px">
              <p>{{ t('systemConfig.pointsEarnRateTips') }}</p>
            </div>
          </div>
        </div>
      </el-card>

      <!--
        合作方起订量（MOQ）第 46 轮新增：
        之前这两个键（partner_order_moq_unit / partner_order_moq_multiplier）
        **只能改数据库**（SystemConfig 的通用写接口没有界面入口）
        → 运营要调整合作方的起订量，得找人跑 SQL。
      -->
      <el-card class="config-card" shadow="hover">
        <template #header>
          <div>
            <h3>{{ t('systemConfig.partnerMoq') }}</h3>
            <span class="card-subtitle">{{ t('systemConfig.partnerMoqSubtitle') }}</span>
          </div>
        </template>
        <div class="config-item">
          <label>{{ t('systemConfig.partnerMoqUnit') }}</label>
          <el-input-number
            v-model="partnerMoqUnit"
            :min="1"
            :step="1"
            style="width: 200px"
          />
          <el-button
            type="primary"
            style="margin-left: 12px"
            @click="savePartnerMoq"
          >
            {{ t('systemConfig.savePartnerMoq') }}
          </el-button>
          <div class="exchange-rate-tips" style="margin-top: 12px">
            <p>{{ t('systemConfig.partnerMoqTips') }}</p>
          </div>
        </div>
      </el-card>

      <!--
        短信通知（第 55 轮）

        业务短信（下单后告知货已发出、售后结论等）的开关与事件白名单。
        放在**系统配置**而不是只放 env：运营要能随时开关、
        调整发哪些事件，**不用改配置、不用重启**。

        密码重置的 OTP 不受这里的开关管 —— 那是流程的一部分，
        没有短信就没法重置密码（生产环境会直接 503）。
      -->
      <el-card class="config-card" shadow="hover">
        <template #header>
          <div class="card-header">
            <h3>{{ t('systemConfig.smsNotify') }}</h3>
            <span class="card-subtitle">{{ t('systemConfig.smsNotifySubtitle') }}</span>
          </div>
        </template>
        <div class="config-content">
          <div class="sms-notify-section">
            <el-switch
              v-model="smsBusinessEnabled"
              :disabled="smsEnvOverride"
              :active-text="t('systemConfig.smsNotifyOn')"
              :inactive-text="t('systemConfig.smsNotifyOff')"
            />
            <el-button
              type="primary"
              style="margin-left: 12px"
              @click="saveSmsNotify"
            >
              {{ t('systemConfig.saveSmsNotify') }}
            </el-button>
          </div>

          <div style="margin-top: 16px">
            <span class="config-label">{{ t('systemConfig.smsNotifyEvents') }}</span>
            <el-checkbox-group v-model="smsBusinessEvents" style="margin-top: 8px; display: block;">
              <el-checkbox value="order_shipped">{{ t('systemConfig.smsEventOrderShipped') }}</el-checkbox>
              <el-checkbox value="order_delivered">{{ t('systemConfig.smsEventOrderDelivered') }}</el-checkbox>
              <el-checkbox value="order_cancelled">{{ t('systemConfig.smsEventOrderCancelled') }}</el-checkbox>
              <el-checkbox value="after_sale_reviewed">{{ t('systemConfig.smsEventAfterSale') }}</el-checkbox>
            </el-checkbox-group>
          </div>

          <!--
            实际生效的事件：服务端算好的（含"留空 = 默认集"这条规则）。
            页面显示"真正会发什么"，避免运营按勾选框猜。
          -->
          <p class="exchange-rate-tips" style="margin-top: 12px">
            {{ t('systemConfig.smsEffectiveNow') }}：{{ smsEffectiveText }}
          </p>
          <p class="exchange-rate-tips" style="margin-top: 6px">{{ t('systemConfig.smsNotifyTips') }}</p>
          <p v-if="smsEnvOverride" class="exchange-rate-tips" style="margin-top: 6px; color: #e6a23c">
            {{ t('systemConfig.smsEnvOverride') }}
          </p>
          <p v-if="!smsChannelConfigured" class="exchange-rate-tips" style="margin-top: 6px; color: #e6a23c">
            {{ t('systemConfig.smsChannelMissing') }}
          </p>
        </div>
      </el-card>

      <!-- 业务时区：决定"今天 / 本地日历日"的边界（今日营收、趋势分桶、日期筛选） -->
      <el-card class="config-card" shadow="hover">
        <template #header>
          <div class="card-header">
            <h3>{{ t('systemConfig.businessTimezone') }}</h3>
            <span class="card-subtitle">{{ t('systemConfig.businessTimezoneSubtitle') }}</span>
          </div>
        </template>
        <div class="config-content">
          <div class="currency-unit-section">
            <el-select
              v-model="businessTimezone"
              filterable
              allow-create
              clearable
              default-first-option
              :placeholder="t('systemConfig.businessTimezonePlaceholder')"
              style="width: 320px"
            >
              <el-option
                v-for="tz in commonTimezones"
                :key="tz"
                :label="tz"
                :value="tz"
              />
            </el-select>
            <el-button
              type="primary"
              style="margin-left: 12px"
              @click="saveBusinessTimezone"
            >
              {{ t('systemConfig.saveBusinessTimezone') }}
            </el-button>
            <div class="exchange-rate-tips" style="margin-top: 12px">
              <p>{{ t('systemConfig.businessTimezoneTips') }}</p>
            </div>
          </div>
        </div>
      </el-card>
    </div>
  </div>
</template>

<script setup>
import AppIcon from '../components/AppIcon.vue'
import { ref, reactive, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage, ElMessageBox } from 'element-plus'
import 'element-plus/es/components/message/style/css'
import 'element-plus/es/components/message-box/style/css'

import { useAdminStore } from '../stores/admin.js'
import config from '../../config/index.js'
import { normalizeCurrencyCode, mergeCurrencyCodeIntoLocales } from '../../utils/currencyI18n.js'

// 国际化
const { t, mergeLocaleMessage } = useI18n()

// 使用store
const adminStore = useAdminStore()

// 响应式数据
const loading = ref(false)
const homeBanner = ref(null)
const paymentQR = ref(null)
const exchangeRatesUsd = ref(0)
const exchangeRatesCny = ref(0)
const exchangeRatesMyr = ref(0)
const currencyCode = ref('THB')
const pointsEarnRate = ref(0.01)

// 短信通知（第 55 轮）
const smsBusinessEnabled = ref(false)
const smsBusinessEvents = ref([])
const smsChannelConfigured = ref(false)
/** 总开关是否被服务器环境变量接管（接管时页面上的开关不生效） */
const smsEnvOverride = ref(false)
/** 服务端算出来的"实际生效"事件集 */
const smsEffectiveEvents = ref([])
/** 合作方起订量（第 46 轮）：这两个键之前没有界面入口，只能改库 */
const partnerMoqUnit = ref(50)

/** 业务时区（IANA 名）：决定"今天 / 本地日历日"的边界 */
const businessTimezone = ref('Asia/Bangkok')
/** 常用时区（下拉里给运营选；允许手动输入其它 IANA 名，后端会校验） */
const commonTimezones = [
  'Asia/Bangkok',
  'Asia/Shanghai',
  'Asia/Bangkok',
  'Asia/Singapore',
  'Asia/Jakarta',
  'Asia/Tokyo',
  'Asia/Seoul',
  'Asia/Kuala_Lumpur',
  'Asia/Dubai',
  'Europe/London',
  'Europe/Paris',
  'America/New_York',
  'UTC'
]

const uploading = reactive({
  homeBanner: false,
  paymentQR: false
})

const deleting = reactive({
  homeBanner: false,
  paymentQR: false
})

// 上传配置（经 config 构建，生产环境走 nginx 同源代理，不硬编码端口）
const uploadUrl = config.buildApiUrl('/api/system-config')
const uploadHeaders = {
  'Authorization': `Bearer ${adminStore.token}`
}

// 获取完整的图片URL
const getImageUrl = (imagePath) => {
  return config.buildStaticUrl(imagePath)
}

// 加载配置
/** 请求序号守卫（第 8 轮）：丢弃过期响应，而不是丢弃新请求 */
let systemConfigLoadSeq = 0

const loadConfigs = async () => {
  // seq 必须在 try 外声明：finally 块会访问它
  const seq = ++systemConfigLoadSeq
  try {
    loading.value = true
    
    const response = await adminStore.apiRequest('/api/system-config/', {
      method: 'GET'
    })
    
    if (response.ok) {
      const data = await response.json()
      if (seq !== systemConfigLoadSeq) return   // 已有更新的请求在途，丢弃过期响应
      if (data.success) {
        const configs = data.data
        homeBanner.value = configs.home_banner?.value || null
        paymentQR.value = configs.payment_qrcode?.value || null
        const xr = configs.exchange_rates?.value
        if (xr && typeof xr === 'object') {
          exchangeRatesUsd.value = parseFloat(xr.USD ?? '0')
          exchangeRatesCny.value = parseFloat(xr.CNY ?? '0')
          exchangeRatesMyr.value = parseFloat(xr.MYR ?? '0')
        } else {
          const legacy = parseFloat(configs.exchange_rate?.value || '0')
          const v = Number.isFinite(legacy) ? legacy : 0
          exchangeRatesUsd.value = v
          exchangeRatesCny.value = 0
          exchangeRatesMyr.value = 0
        }
        currencyCode.value = normalizeCurrencyCode(configs.currency_unit?.value)
        mergeCurrencyCodeIntoLocales(mergeLocaleMessage, currencyCode.value)
        const per = parseFloat(configs.points_earn_rate?.value || '0.01')
        pointsEarnRate.value = Number.isFinite(per) && per >= 0 ? per : 0.01
        // 合作方起订量（缺省 50 / 步长 1，与服务端 partnerMoq.js 的回退一致）
        const moqUnit = parseInt(configs.partner_order_moq_unit?.value || '50', 10)
        partnerMoqUnit.value = Number.isFinite(moqUnit) && moqUnit >= 1 ? moqUnit : 50
        businessTimezone.value = configs.business_timezone?.value || 'Asia/Shanghai'
        // 短信通知（第 55 轮）：开关 + 事件白名单
        smsBusinessEnabled.value = String(configs.sms_business_enabled?.value ?? 'false') === 'true'
        const evtRaw = String(configs.sms_business_events?.value || '')
        smsBusinessEvents.value = evtRaw.split(',').map((e) => e.trim()).filter(Boolean)
        // 通道是否已配（服务端从环境变量算的）
        smsChannelConfigured.value = Boolean(configs.sms_configured)
        // 实际生效的策略（服务端算，含"留空 = 默认集"规则）
        smsEnvOverride.value = Boolean(configs.sms_policy?.env_override)
        smsEffectiveEvents.value = Array.isArray(configs.sms_policy?.events)
          ? configs.sms_policy.events
          : []
      } else {
        ElMessage.error(data.message || t('systemConfig.messages.loadConfigFailed'))
      }
    } else {
      ElMessage.error(t('systemConfig.messages.loadConfigFailed'))
    }
  } catch (error) {
    console.error('加载配置失败:', error)
    ElMessage.error(t('systemConfig.messages.loadConfigFailed'))
  } finally {
    if (seq === systemConfigLoadSeq) loading.value = false
  }
}

// 首页长图上传前验证
const beforeHomeBannerUpload = (file) => {
  const isImage = file.type.startsWith('image/')
  const isLt5M = file.size / 1024 / 1024 < 5

  if (!isImage) {
    ElMessage.error(t('systemConfig.messages.invalidFileFormat'))
    return false
  }
  if (!isLt5M) {
    ElMessage.error(t('systemConfig.messages.fileTooLarge'))
    return false
  }
  
  uploading.homeBanner = true
  return true
}

// 支付二维码上传前验证
const beforePaymentQRUpload = (file) => {
  const isImage = file.type.startsWith('image/')
  const isLt5M = file.size / 1024 / 1024 < 5

  if (!isImage) {
    ElMessage.error(t('systemConfig.messages.invalidFileFormat'))
    return false
  }
  if (!isLt5M) {
    ElMessage.error(t('systemConfig.messages.fileTooLarge'))
    return false
  }
  
  uploading.paymentQR = true
  return true
}

// 首页长图上传成功
const handleHomeBannerSuccess = (response) => {
  uploading.homeBanner = false
  if (response.success) {
    homeBanner.value = response.data.imageUrl
    ElMessage.success(t('systemConfig.messages.uploadSuccess'))
  } else {
    ElMessage.error(response.message || t('systemConfig.messages.uploadFailed'))
  }
}

// 支付二维码上传成功
const handlePaymentQRSuccess = (response) => {
  uploading.paymentQR = false
  if (response.success) {
    paymentQR.value = response.data.imageUrl
    ElMessage.success(t('systemConfig.messages.uploadSuccess'))
  } else {
    ElMessage.error(response.message || t('systemConfig.messages.uploadFailed'))
  }
}

// 首页长图上传失败
const handleHomeBannerError = (error) => {
  uploading.homeBanner = false
  console.error('首页长图上传失败:', error)
  ElMessage.error(t('systemConfig.messages.uploadFailed'))
}

// 支付二维码上传失败
const handlePaymentQRError = (error) => {
  uploading.paymentQR = false
  console.error('支付二维码上传失败:', error)
  ElMessage.error(t('systemConfig.messages.uploadFailed'))
}

// 删除首页长图
const deleteHomeBanner = async () => {
  try {
    await ElMessageBox.confirm(
      t('systemConfig.messages.confirmDelete'),
      t('common.confirm'),
      {
        confirmButtonText: t('common.confirm'),
        cancelButtonText: t('common.cancel'),
        type: 'warning'
      }
    )
    
    deleting.homeBanner = true
    
    const response = await adminStore.apiRequest('/api/system-config/home-banner', {
      method: 'DELETE'
    })
    
    if (response.ok) {
      const data = await response.json()
      if (data.success) {
        homeBanner.value = null
        ElMessage.success(t('systemConfig.messages.deleteSuccess'))
        if (data.warning) {
          console.warn('删除警告:', data.warning)
        }
      } else {
        console.error('删除首页长图失败 - 服务器响应:', data)
        ElMessage.error(data.message || t('systemConfig.messages.deleteFailed'))
      }
    } else {
      console.error('删除首页长图失败 - HTTP状态:', response.status, response.statusText)
      try {
        const errorData = await response.json()
        console.error('错误详情:', errorData)
        ElMessage.error(errorData.message || t('systemConfig.messages.deleteFailed'))
      } catch (e) {
        ElMessage.error(`${t('systemConfig.messages.deleteFailed')} (HTTP ${response.status})`)
      }
    }
  } catch (error) {
    if (error !== 'cancel') {
      console.error('删除首页长图失败:', error)
      ElMessage.error(t('systemConfig.messages.deleteFailed'))
    }
  } finally {
    deleting.homeBanner = false
  }
}

// 删除支付二维码
const deletePaymentQR = async () => {
  try {
    await ElMessageBox.confirm(
      t('systemConfig.messages.confirmDelete'),
      t('common.confirm'),
      {
        confirmButtonText: t('common.confirm'),
        cancelButtonText: t('common.cancel'),
        type: 'warning'
      }
    )
    
    deleting.paymentQR = true
    
    const response = await adminStore.apiRequest('/api/system-config/payment-qr', {
      method: 'DELETE'
    })
    
    if (response.ok) {
      const data = await response.json()
      if (data.success) {
        paymentQR.value = null
        ElMessage.success(t('systemConfig.messages.deleteSuccess'))
        if (data.warning) {
          console.warn('删除警告:', data.warning)
        }
      } else {
        console.error('删除支付二维码失败 - 服务器响应:', data)
        ElMessage.error(data.message || t('systemConfig.messages.deleteFailed'))
      }
    } else {
      console.error('删除支付二维码失败 - HTTP状态:', response.status, response.statusText)
      try {
        const errorData = await response.json()
        console.error('错误详情:', errorData)
        ElMessage.error(errorData.message || t('systemConfig.messages.deleteFailed'))
      } catch (e) {
        ElMessage.error(`${t('systemConfig.messages.deleteFailed')} (HTTP ${response.status})`)
      }
    }
  } catch (error) {
    if (error !== 'cancel') {
      console.error('删除支付二维码失败:', error)
      ElMessage.error(t('systemConfig.messages.deleteFailed'))
    }
  } finally {
    deleting.paymentQR = false
  }
}

const saveExchangeRates = async () => {
  try {
    const usd = Number(exchangeRatesUsd.value)
    const cny = Number(exchangeRatesCny.value)
    const myr = Number(exchangeRatesMyr.value)
    if ([usd, cny, myr].some((n) => !Number.isFinite(n) || n < 0)) {
      ElMessage.error(t('systemConfig.messages.invalidExchangeRate'))
      return
    }

    const value = {
      USD: usd.toFixed(2),
      CNY: cny.toFixed(2),
      MYR: myr.toFixed(2)
    }

    const response = await adminStore.apiRequest('/api/system-config/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        key: 'exchange_rates',
        value,
        type: 'json',
        description: t('systemConfig.configDescriptions.exchangeRates')
      })
    })

    if (response.ok) {
      const data = await response.json()
      if (data.success) {
        exchangeRatesUsd.value = parseFloat(value.USD)
        exchangeRatesCny.value = parseFloat(value.CNY)
        exchangeRatesMyr.value = parseFloat(value.MYR)
        ElMessage.success(t('systemConfig.messages.exchangeRateSaveSuccess'))
      } else {
        ElMessage.error(data.message || t('systemConfig.messages.exchangeRateSaveFailed'))
      }
    } else {
      ElMessage.error(t('systemConfig.messages.exchangeRateSaveFailed'))
    }
  } catch (error) {
    console.error('保存汇率失败:', error)
    ElMessage.error(t('systemConfig.messages.exchangeRateSaveFailed'))
  }
}

const resetExchangeRates = async () => {
  exchangeRatesUsd.value = 0
  exchangeRatesCny.value = 0
  exchangeRatesMyr.value = 0
  await saveExchangeRates()
}

const saveCurrencyUnit = async () => {
  try {
    const valueToSave = normalizeCurrencyCode(currencyCode.value)
    const response = await adminStore.apiRequest('/api/system-config/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        key: 'currency_unit',
        value: valueToSave,
        type: 'text',
        description: t('systemConfig.configDescriptions.currencyUnit')
      })
    })
    if (response.ok) {
      const data = await response.json()
      if (data.success) {
        currencyCode.value = valueToSave
        mergeCurrencyCodeIntoLocales(mergeLocaleMessage, valueToSave)
        ElMessage.success(t('systemConfig.messages.currencyUnitSaveSuccess'))
      } else {
        ElMessage.error(data.message || t('systemConfig.messages.currencyUnitSaveFailed'))
      }
    } else {
      ElMessage.error(t('systemConfig.messages.currencyUnitSaveFailed'))
    }
  } catch (error) {
    console.error('保存货币单位失败:', error)
    ElMessage.error(t('systemConfig.messages.currencyUnitSaveFailed'))
  }
}

const savePointsEarnRate = async () => {
  try {
    const n = Number(pointsEarnRate.value)
    if (!Number.isFinite(n) || n < 0) {
      ElMessage.error(t('systemConfig.messages.invalidPointsEarnRate'))
      return
    }
    const response = await adminStore.apiRequest('/api/system-config/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        key: 'points_earn_rate',
        value: String(n),
        type: 'text',
        description: t('systemConfig.configDescriptions.pointsEarnRate')
      })
    })
    if (response.ok) {
      const data = await response.json()
      if (data.success) {
        pointsEarnRate.value = n
        ElMessage.success(t('systemConfig.messages.pointsEarnRateSaveSuccess'))
      } else {
        ElMessage.error(data.message || t('systemConfig.messages.pointsEarnRateSaveFailed'))
      }
    } else {
      ElMessage.error(t('systemConfig.messages.pointsEarnRateSaveFailed'))
    }
  } catch (error) {
    console.error('保存积分获取比率失败:', error)
    ElMessage.error(t('systemConfig.messages.pointsEarnRateSaveFailed'))
  }
}

/**
 * 保存合作方起订量（第 46 轮）。
 * 一次写两个键（单位 + 步长），避免"只改了一半"导致上下单校验口径不一致。
 */
const savePartnerMoq = async () => {
  const unit = Math.max(1, Math.floor(Number(partnerMoqUnit.value) || 0))
  try {
    for (const [key, value, description] of [
      ['partner_order_moq_unit', String(unit), t('systemConfig.configDescriptions.partnerMoqUnit')],
      ['partner_order_moq_multiplier', '1', t('systemConfig.configDescriptions.partnerMoqMultiplier')]
    ]) {
      const response = await adminStore.apiRequest('/api/system-config/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, value, type: 'text', description })
      })
      const data = await response.json()
      if (!data.success) {
        ElMessage.error(data.message || t('systemConfig.messages.partnerMoqSaveFailed'))
        return
      }
    }
    partnerMoqUnit.value = unit
    ElMessage.success(t('systemConfig.messages.partnerMoqSaveSuccess'))
  } catch (error) {
    console.error('保存合作方起订量失败:', error)
    ElMessage.error(t('systemConfig.messages.partnerMoqSaveFailed'))
  }
}

/**
 * 保存短信通知开关与事件白名单（第 55 轮）。
 *
 * 存成两条系统配置：
 *   sms_business_enabled  'true' / 'false'
 *   sms_business_events  'order_shipped,after_sale_reviewed'
 *
 * 服务端 `getBusinessSmsPolicy()` 读这两条（环境变量优先级更低），
 * 所以运营在这里改完**立即生效**，不用重启服务。
 */
const saveSmsNotify = async () => {
  try {
    const post = (key, value, type, description) => adminStore.apiRequest('/api/system-config/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, value, type, description })
    })

    const enabledRes = await post(
      'sms_business_enabled',
      smsBusinessEnabled.value ? 'true' : 'false',
      'boolean',
      t('systemConfig.configDescriptions.smsBusinessEnabled')
    )
    // 错误文案走 i18n（第 86 轮）：原来这里写死中文 → 泰文/英文界面也甩中文
    if (!enabledRes.ok) throw new Error(t('systemConfig.messages.smsNotifySaveFailed'))

    const eventsRes = await post(
      'sms_business_events',
      (smsBusinessEvents.value || []).join(','),
      'text',
      t('systemConfig.configDescriptions.smsBusinessEvents')
    )
    if (!eventsRes.ok) throw new Error(t('systemConfig.messages.smsNotifySaveFailed'))

    ElMessage.success(t('systemConfig.messages.smsNotifySaved'))
  } catch (error) {
    console.error('保存短信通知配置失败:', error)
    ElMessage.error(t('systemConfig.messages.smsNotifySaveFailed'))
  }
}

/**
 * "实际会发哪些事件"的可读文案。
 *
 * 直接显示服务端算好的结果，而不是按勾选框自己拼 ——
 * 因为"全部不勾"并不等于"不发"（留空 = 默认集），
 * 按勾选框拼出来的文案会跟真实行为对不上。
 */
const SMS_EVENT_LABEL_KEYS = {
  order_shipped: 'systemConfig.smsEventOrderShipped',
  order_delivered: 'systemConfig.smsEventOrderDelivered',
  order_cancelled: 'systemConfig.smsEventOrderCancelled',
  after_sale_reviewed: 'systemConfig.smsEventAfterSale'
}

const smsEffectiveText = computed(() => {
  if (!smsBusinessEnabled.value) return t('systemConfig.smsEffectiveNone')
  const labels = smsEffectiveEvents.value
    .map((e) => SMS_EVENT_LABEL_KEYS[e])
    .filter(Boolean)
    .map((k) => t(k))
  return labels.length ? labels.join('、') : t('systemConfig.smsEffectiveNone')
})

const saveBusinessTimezone = async () => {
  try {
    const tz = String(businessTimezone.value || '').trim()
    if (!tz) {
      ElMessage.error(t('systemConfig.messages.invalidBusinessTimezone'))
      return
    }
    const response = await adminStore.apiRequest('/api/system-config/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        key: 'business_timezone',
        value: tz,
        type: 'text',
        description: t('systemConfig.configDescriptions.businessTimezone')
      })
    })
    if (response.ok) {
      const data = await response.json()
      if (data.success) {
        businessTimezone.value = data.data?.business_timezone || tz
        ElMessage.success(t('systemConfig.messages.businessTimezoneSaveSuccess'))
      } else {
        ElMessage.error(data.message || t('systemConfig.messages.businessTimezoneSaveFailed'))
      }
    } else {
      ElMessage.error(t('systemConfig.messages.businessTimezoneSaveFailed'))
    }
  } catch (error) {
    console.error('保存业务时区失败:', error)
    ElMessage.error(t('systemConfig.messages.businessTimezoneSaveFailed'))
  }
}

// 组件挂载时加载配置
onMounted(() => {
  loadConfigs()
})
</script>

<style scoped>
.system-config {
  padding: 0;
}

.config-sections {
  display: grid;
  gap: 20px;
  margin-bottom: 20px;
}

.config-card {
  transition: all 0.3s;
}

.config-card:hover {
  transform: translateY(-2px);
}

.card-header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px 20px;
}

.card-header h3 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: #303133;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
}

.card-subtitle {
  flex: 1 1 280px;
  min-width: min(100%, 220px);
  max-width: 100%;
  font-size: 14px;
  color: #909399;
  line-height: 1.5;
  text-align: right;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.config-content {
  padding: 20px 0;
}

.config-content h4 {
  margin: 0 0 15px 0;
  font-size: 16px;
  font-weight: 500;
  color: #606266;
}

/* 图片预览 */
.current-image {
  margin-bottom: 30px;
}

.image-preview {
  position: relative;
  display: inline-block;
  border: 2px dashed #dcdfe6;
  border-radius: 8px;
  padding: 10px;
  background: #fafafa;
}

.image-preview img {
  max-width: 100%;
  max-height: 200px;
  border-radius: 4px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
}

.qr-preview img {
  max-width: 200px;
  max-height: 200px;
}

.image-actions {
  margin-top: 10px;
  text-align: center;
}

/* 上传区域 */
.upload-section {
  border-top: 1px solid #ebeef5;
  padding-top: 20px;
}

.upload-demo {
  margin-bottom: 15px;
}

.upload-tips {
  background: #f8f9fa;
  border: 1px solid #e9ecef;
  border-radius: 6px;
  padding: 15px;
  margin-top: 15px;
}

.upload-tips p {
  margin: 5px 0;
  font-size: 13px;
  color: #6c757d;
}

.upload-tips p:first-child {
  margin-top: 0;
}

.upload-tips p:last-child {
  margin-bottom: 0;
}

/* 汇算比例配置 */
.exchange-rate-section {
  padding: 20px 0;
}

.input-section {
  border-top: 1px solid #ebeef5;
  padding-top: 20px;
  margin-top: 20px;
}

.fx-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 22px 28px;
  align-items: stretch;
}

.fx-item {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.exchange-rates-intro-alert {
  margin-bottom: 20px;
}

.fx-item-labels {
  display: flex;
  flex-direction: column;
  gap: 4px;
  /* 英文等长句换行时仍与同行其它列输入框顶对齐 */
  flex: 0 0 auto;
  min-height: 3.1em;
}

.fx-item-title {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
  line-height: 1.45;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.fx-item-input {
  width: 200px;
  max-width: 100%;
  align-self: flex-start;
}

.exchange-rate-input {
  display: flex;
  align-items: center;
  margin: 15px 0;
}

.exchange-rate-tips {
  background: #f8f9fa;
  border: 1px solid #e9ecef;
  border-radius: 6px;
  padding: 15px;
  margin-top: 15px;
}

.exchange-rate-tips p {
  margin: 5px 0;
  font-size: 13px;
  color: #6c757d;
}

.exchange-rate-tips p:first-child {
  margin-top: 0;
}

.exchange-rate-tips p:last-child {
  margin-bottom: 0;
}

/* 响应式设计 */
@media (max-width: 900px) {
  .card-subtitle {
    flex-basis: 100%;
    text-align: left;
  }
}

@media (max-width: 768px) {
  .card-header {
    flex-direction: column;
    align-items: flex-start;
    gap: 5px;
  }

  .card-subtitle {
    flex-basis: auto;
  }
  
  .image-preview img {
    max-height: 150px;
  }
  
  .exchange-rate-input {
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
  }
  
  .exchange-rate-input .el-input-number {
    width: 100% !important;
  }

  .exchange-rate-section .fx-item-input {
    width: 100% !important;
  }
}
</style>
