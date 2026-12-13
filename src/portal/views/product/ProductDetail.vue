<template>
  <div class="product-detail-page min-h-screen bg-slate-50">
    <!-- 二级页 slim 页头：全局 sticky 顶栏已含购物车入口，此处仅保留返回与标题 -->
    <div class="border-b border-slate-200/80 bg-white/90">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div class="flex items-center h-11">
          <button
            @click="goBack"
            class="flex items-center text-sm text-gray-600 hover:text-gray-900 py-2.5 -my-2.5 min-h-[44px]"
          >
            <ArrowLeftIcon class="h-4 w-4 mr-1.5" />
            {{ t('product.back') }}
          </button>
          <h1 class="ml-4 text-sm font-medium text-gray-500">{{ t('product.productDetail') }}</h1>
        </div>
      </div>
    </div>

    <!-- 加载状态：骨架屏替代 spinner -->
    <div v-if="isLoading" class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <SkeletonDetail />
    </div>

    <!-- 产品详情内容（spring 入场） -->
    <div
      v-else-if="product"
      v-motion
      :initial="reducedMotion ? undefined : { opacity: 0, y: 12 }"
      :enter="reducedMotion ? undefined : { opacity: 1, y: 0, transition: softSpring }"
      data-testid="product-detail-content"
      class="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-8 pb-40 lg:pb-8"
    >
      <div class="product-detail-grid lg:grid lg:grid-cols-2 lg:gap-8 lg:items-start">
        <!-- 产品图片区域 -->
        <div class="flex flex-col-reverse min-w-0">
          <!-- 主图片（原生按钮支持键盘；点击进 modal + fade-in；hover 弹簧缩放） -->
          <button
            type="button"
            class="product-image-card block aspect-square w-full min-h-[44px] cursor-zoom-in appearance-none overflow-hidden rounded-2xl border border-slate-200 bg-white p-0 shadow-[0_8px_30px_rgba(15,23,42,0.05)] focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
            :aria-label="t('product.imagePreview')"
            v-motion
            :hovered="{ scale: 1.02, transition: subtleSpring }"
            @click="showImageModal = true"
            @keydown.enter.prevent="showImageModal = true"
          >
            <ImageFade
              :src="product.image_url || defaultImage"
              :srcset="imageSrcSet(product.image_url)"
              :alt="getCurrentLanguageValue(product, 'name')"
              custom-class="w-full h-full object-contain rounded-lg"
              sizes="(max-width: 1024px) 100vw, 50vw"
              loading="eager"
              fetchpriority="high"
              @error="handleImageError"
              @load="handleImageLoad"
            />
          </button>
        </div>

        <!-- 产品信息区域 -->
        <div class="product-info-card mt-5 min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_8px_30px_rgba(15,23,42,0.05)] sm:p-7 lg:mt-0">
          <!-- 产品名称 -->
          <h1 class="text-2xl font-bold leading-tight tracking-tight text-slate-950 sm:text-3xl">
            {{ getCurrentLanguageValue(product, 'name') }}
          </h1>

          <!-- 价格 -->
          <div class="product-price-panel mt-5 rounded-xl border border-slate-200/80 bg-slate-50 p-4">
            <h2 class="sr-only">{{ t('product.productPrice') }}</h2>
              <div class="flex flex-col gap-2">
              <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
                <!-- 有折扣时显示折扣价 -->
                <div v-if="product.discount && product.discount > 0" class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <p class="text-3xl font-bold tracking-tight text-red-600 tabular-nums sm:text-4xl">{{ portalCurrency.formatThb(getDiscountPrice(product)) }}</p>
                  <p class="text-base text-slate-500 line-through tabular-nums">{{ portalCurrency.formatThb(product.price) }}</p>
                  <span class="rounded-full bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 ring-1 ring-inset ring-red-200">
                    {{ product.discount }}%
                  </span>
                </div>
                <!-- 无折扣时显示正常价格 -->
                <div v-else>
                  <p class="text-3xl font-bold tracking-tight text-blue-700 tabular-nums sm:text-4xl">{{ portalCurrency.formatThb(product.price) }}</p>
                </div>
              </div>
              <p v-if="product.points > 0" class="text-sm text-amber-800">
                {{ t('product.pointsPurchase') }}：{{ t('product.pointsValue', { points: product.points }) }}
              </p>
            </div>
          </div>

          <!-- 库存数量（徽标底色与原文案档位一致） -->
          <div class="mt-6">
            <div class="flex items-center">
              <span class="text-sm text-gray-600 mr-2">{{ t('product.stockStatus') }}:</span>
              <span 
                :class="getStockStatusClass(product.stock)"
                class="px-2 py-1 text-xs font-medium rounded-full tabular-nums"
              >
                {{ product.stock >= 1 && product.stock <= 10
                  ? t('product.stockRemaining', { stock: product.stock })
                  : t('product.stockCount', { count: product.stock }) }}
              </span>
            </div>
          </div>

          <!--
            产品描述（第 66 轮：**长描述折叠**）。

            为什么折叠：描述越长，「加入购物车」按钮就被推得越远 ——
            而运营接下来正要给这些商品补描述，补完之后描述会**更长**，
            按钮会被推得更远（这是个会自己变糟的方向）。

            所以：描述超过一定高度就折叠，底部给一个"展开"，
            默认收起（先让客户看到价格与购买入口，细节自己点开）。

            空描述仍然**整段不渲染**（生产上 18 个商品有 17 个没描述，
            渲染一个空标题像是页面坏了）。
          -->
          <div v-if="hasDescription" class="mt-6 border-t border-slate-100 pt-5">
            <h3 class="text-sm font-medium text-gray-900">{{ t('product.productDescription') }}</h3>
            <div
              ref="descBox"
              class="mt-4 prose prose-sm text-gray-500 transition-[max-height] duration-200"
              :class="{ 'max-h-24 overflow-hidden': descCollapsible && !descExpanded }"
            >
              <p>{{ productDescription }}</p>
            </div>
            <!-- 折叠时底部渐隐，暗示"下面还有" -->
            <div
              v-if="descCollapsible && !descExpanded"
              class="pointer-events-none -mt-10 h-12 bg-gradient-to-t from-white to-transparent"
              aria-hidden="true"
            />
            <button
              v-if="descCollapsible"
              type="button"
              class="mt-2 inline-flex min-h-[44px] items-center text-sm font-medium text-blue-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
              @click="descExpanded = !descExpanded"
            >
              {{ descExpanded ? t('product.descriptionCollapse') : t('product.descriptionExpand') }}
            </button>
          </div>

          <!-- 数量选择器和操作按钮 -->
          <div v-if="product.stock > 0" class="mt-7 border-t border-slate-100 pt-6">
            <!-- 数量选择 -->
            <div class="mb-5 flex flex-wrap items-center justify-between gap-3">
              <label class="text-sm font-semibold text-slate-800">{{ t('product.quantityLabel') }}</label>
              <div class="product-quantity-stepper flex items-center overflow-hidden rounded-lg border border-slate-300 bg-white shadow-sm">
                <button
                  @click="decreaseQuantity"
                  :aria-label="t('product.decreaseQty')"
                  :disabled="quantity <= 1"
                  type="button"
                  class="flex h-11 min-h-[44px] w-11 min-w-[44px] items-center justify-center text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <MinusIcon class="h-4 w-4" />
                </button>
                <span class="w-12 border-x border-slate-300 py-2 text-center text-sm font-semibold tabular-nums text-slate-900" aria-live="polite">{{ quantity }}</span>
                <button
                  :aria-label="t('product.quantityLabel') + ' +'"
                  @click="increaseQuantity"
                  :disabled="quantity >= product.stock"
                  type="button"
                  class="flex h-11 min-h-[44px] w-11 min-w-[44px] items-center justify-center text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <PlusIcon class="h-4 w-4" />
                </button>
              </div>
            </div>

            <!--
              操作按钮（加 ripple + pop）

              第 64 轮：手机端**保留**这一组按钮，同时新增页面底部的**固定购买栏**
              （见模板末尾）作为快捷入口。

              为什么保留而不是隐藏：
              固定栏在 Cookie 告知横幅显示时是**让位**的（横幅会盖住它）——
              如果页内按钮也跟着隐藏，客户在关掉横幅之前就**一个都点不到**，
              等于"不读告知就不许买"，这对一个只是"告知我们用了本地存储"
              的横幅来说太过了。页内按钮留着，客户往下滑也能买。
            -->
            <div class="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
              <button
                type="button"
                @click="handleAddToCart"
                :disabled="addingToCart"
                data-testid="product-add-to-cart"
                class="product-secondary-action ui-btn-ripple flex min-h-[48px] flex-1 items-center justify-center rounded-xl border border-blue-600 bg-white px-4 py-3 text-base font-semibold text-blue-700 shadow-sm transition-colors hover:bg-blue-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <ShoppingCartIcon v-if="!addingToCart" class="h-5 w-5 mr-2" />
                <div v-else class="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-600 mr-2"></div>
                {{ addingToCart ? t('product.addingToCart') : t('product.addToCart') }}
              </button>

              <button
                type="button"
                @click="handleBuyNow"
                :disabled="buyingNow"
                data-testid="product-buy-now"
                class="product-primary-action ui-btn-ripple flex min-h-[48px] flex-1 items-center justify-center rounded-xl border border-blue-600 bg-blue-600 px-4 py-3 text-base font-semibold text-white shadow-sm transition-colors hover:border-blue-700 hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <div v-if="buyingNow" class="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                {{ buyingNow ? t('product.processing') : t('product.buyNow') }}
              </button>
            </div>
          </div>

          <!-- 缺货提示 -->
          <div v-else class="mt-10">
            <div class="border border-red-200 rounded-md p-4 bg-red-50">
              <p class="text-red-800 text-center">{{ t('product.outOfStockMessage') }}</p>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 产品不存在 -->
    <div v-else-if="!isLoading" class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 text-center">
      <h2 class="text-2xl font-bold text-gray-900 mb-4">{{ t('product.productNotFound') }}</h2>
      <p class="text-gray-600 mb-6">{{ t('product.productNotFoundDesc') }}</p>
      <router-link 
        :to="{ name: 'Home' }" 
        class="inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md text-white bg-blue-600 hover:bg-blue-700"
      >
        {{ t('product.backToHome') }}
      </router-link>
    </div>

    <!-- 相关推荐：同分类的其它在售商品（提升客单价的最直接手段） -->
    <section
      v-if="relatedProducts.length"
      class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-12"
      aria-labelledby="related-heading"
    >
      <h2 id="related-heading" class="text-lg font-semibold text-gray-900 mb-4">
        {{ t('product.relatedProducts') }}
      </h2>
      <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
        <router-link
          v-for="rp in relatedProducts"
          :key="rp.id"
          :to="`/products/${rp.id}`"
          class="group rounded-xl bg-white border border-gray-100 overflow-hidden hover:shadow-md transition-shadow"
        >
          <div class="aspect-square w-full bg-gray-100 overflow-hidden">
            <img
              :src="rp.image_url || defaultImage"
              :alt="getCurrentLanguageValue(rp, 'name')"
              class="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
              loading="lazy"
            />
          </div>
          <div class="p-3">
            <h3 class="text-sm font-medium text-gray-900 line-clamp-2 mb-1">
              {{ getCurrentLanguageValue(rp, 'name') }}
            </h3>
            <p class="text-sm font-semibold text-blue-600">
              {{ portalCurrency.formatThb(rp.price) }}
            </p>
          </div>
        </router-link>
      </div>
    </section>

    <!-- 图片预览模态框（极简高级感：缩放 + 模糊背景） -->
    <Transition name="modal">
      <div
        v-if="showImageModal"
        class="fixed inset-0 z-50 overflow-y-auto"
        @click="showImageModal = false"
      >
        <div class="flex items-center justify-center min-h-screen pt-4 px-4 pb-20 text-center sm:block sm:p-0">
          <div class="fixed inset-0 bg-black/70 backdrop-blur-sm" aria-hidden="true"></div>

          <div
            ref="imagePanelRef"
            role="dialog"
            aria-modal="true"
            aria-labelledby="product-image-preview-title"
            tabindex="-1"
            class="modal-panel inline-block align-bottom bg-white rounded-xl text-left overflow-hidden shadow-2xl sm:my-8 sm:align-middle sm:max-w-3xl sm:w-full"
          >
            <div class="bg-white px-4 pt-5 pb-4 sm:p-6 sm:pb-4">
              <!--
                弹窗标题（给读屏软件用，视觉上不显示）。
                原来这里写的是 aria-label="{{ t('product.imagePreview') }}" ——
                双花括号在**静态属性**里不会被 Vue 求值，
                屏幕阅读器会一个字一个字念「{{ t('product.imagePreview') }}」。
              -->
              <h2 id="product-image-preview-title" class="sr-only">{{ t('product.imagePreview') }}</h2>
              <img
                :src="product.image_url || defaultImage"
                :alt="getCurrentLanguageValue(product, 'name')"
                class="w-full h-auto rounded-lg"
                @error="handleImageError"
              >
            </div>
            <div class="bg-gray-50 px-4 py-3 sm:px-6 sm:flex sm:flex-row-reverse">
              <button
                @click="showImageModal = false"
                class="w-full inline-flex justify-center rounded-lg border border-transparent shadow-sm px-4 py-2 bg-gray-900 text-base font-medium text-white hover:bg-gray-700 transition-colors sm:ml-3 sm:w-auto sm:text-sm"
              >
                {{ t('product.close') }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </Transition>

    <!-- 消息提示 -->
    <Transition name="fade">
      <div 
        v-if="showMessage" 
        :class="messageClass"
        class="fixed top-20 left-1/2 transform -translate-x-1/2 px-6 py-3 rounded-lg shadow-lg z-40"
      >
        {{ message }}
      </div>
    </Transition>
  </div>
    <!--
      手机端**固定购买栏**（第 64 轮）

      ## 为什么
      手机流量占这个商城的大头，而"加入购物车 / 立即购买"在页面里排得很靠后
      （图片 → 名称 → 价格 → 库存 → 描述 → 数量 → 按钮）——
      客户要滚过一整屏才够得着按钮，**转化就在这一屏丢掉了**。

      固定栏保证：无论描述多长、价格区多高，**购买按钮永远在拇指下**。

      ## 细节
      - 只在手机端出现（`lg:hidden`），桌面端仍用页面里的按钮（两栏布局不需要）
      - `env(safe-area-inset-bottom)`：iPhone 底部有条指示条，按钮不能被压住
      - 层级 z-30 < CookieBanner 的 z-40：同意横幅要先被看到（法律要求），关掉后固定栏才"接管"底部
      - 按钮用**同一个 testid**（页内的那组在手机端是 hidden）→ e2e 定位不会撞车
    -->
    <div
      v-if="product && product.stock > 0 && !cookieBannerVisible"
      class="product-sticky-purchase fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 px-4 pt-3 shadow-[0_-8px_24px_rgba(15,23,42,0.08)] backdrop-blur lg:hidden"
      :style="{ paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom, 0px))' }"
    >
      <div class="mx-auto grid max-w-lg grid-cols-2 gap-2.5">
        <div class="col-span-2 flex items-baseline justify-between gap-3 leading-tight">
          <p class="text-xs font-medium text-slate-500">{{ t('product.productPrice') }}</p>
          <p class="min-w-0 truncate text-lg font-bold text-blue-700 tabular-nums">
            {{ portalCurrency.formatThb(getDiscountPrice(product)) }}
            <span v-if="quantity > 1" class="text-sm font-medium text-slate-500">×{{ quantity }}</span>
          </p>
        </div>
        <button
          type="button"
          @click="handleAddToCart"
          :disabled="addingToCart"
          data-testid="product-add-to-cart-bar"
          class="product-secondary-action ui-btn-ripple flex min-h-[44px] min-w-0 items-center justify-center rounded-xl border border-blue-600 bg-white px-2 text-sm font-semibold text-blue-700 transition-colors hover:bg-blue-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <ShoppingCartIcon v-if="!addingToCart" class="mr-1.5 h-4 w-4 shrink-0" />
          <div v-else class="mr-1.5 h-3.5 w-3.5 animate-spin rounded-full border-b-2 border-blue-600"></div>
          <span class="truncate">{{ addingToCart ? t('product.addingToCart') : t('product.addToCart') }}</span>
        </button>
        <button
          type="button"
          @click="handleBuyNow"
          :disabled="buyingNow"
          data-testid="product-buy-now-bar"
          class="product-primary-action ui-btn-ripple flex min-h-[44px] min-w-0 items-center justify-center rounded-xl border border-blue-600 bg-blue-600 px-2 text-sm font-semibold text-white shadow-sm transition-colors hover:border-blue-700 hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <div v-if="buyingNow" class="mr-1.5 h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-b-2 border-white"></div>
          <span class="truncate">{{ buyingNow ? t('product.processing') : t('product.buyNow') }}</span>
        </button>
      </div>
    </div>


</template>

<script setup>
import { ref, onMounted, onUnmounted, computed, watch, nextTick } from 'vue'
import { formatAmount } from '../../../shared/money.js'
/**
 * v-motion 指令**按需引入**（不全局注册 → 动画库只跟着本页的 chunk 走）。
 *
 * 两个坑：
 * 1) 模板里写的是 `v-motion`，Vue 会把 setup 里的 `vMotion` 绑定解析成该指令
 * 2) `MotionDirective` 导出的是**工厂函数**（插件内部是
 *    `app.directive('motion', directive())`）—— 必须**调用一次**拿到指令对象。
 *    直接把它当指令对象用，指令没有任何钩子 → 动画**静默失效**
 *    （页面照常渲染，测试也照样过，只有专门断言动画才抓得到）。
 */
import { MotionDirective } from '@vueuse/motion'
const vMotion = MotionDirective()
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useCartStore } from '../../stores/cart.js'
import { productAPI } from '../../api/products.js'
import {
  ArrowLeftIcon, 
  ShoppingCartIcon, 
  MinusIcon, 
  PlusIcon 
} from '@heroicons/vue/24/outline'
import { usePortalCurrencyStore } from '../../stores/portalCurrency.js'
import SkeletonDetail from '../../components/ui/SkeletonDetail.vue'
import ImageFade from '../../components/ui/ImageFade.vue'
import { imageSrcSet } from '../../../utils/imageVariants.js'
import { setPageSeo, buildProductSeo } from '../../utils/seo.js'
import getCurrentLanguageValue from '../../utils/language.js'
import { hasCookieConsent, onCookieConsentAccepted } from '../../utils/consent.js'
import { useModalDialog } from '../../composables/useModalDialog.js'
import { softSpring, subtleSpring } from '../../composables/useSpring.js'
import { useReducedMotion } from '../../composables/useReducedMotion.js'

const portalCurrency = usePortalCurrencyStore()

/**
 * Cookie 告知横幅是不是正显示着（第 64 轮）。
 *
 * 横幅是 fixed bottom、手机端固定购买栏也是 fixed bottom ——
 * 两个叠在一起时横幅会把购买栏**盖住**，客户点不到「加入购物车」。
 * 所以横幅在的时候购买栏**让位**（不是抢 z-index：
 * 抢了会把横幅上的「我知道了」盖住，法律要求的告知入口就没了）。
 */
const cookieBannerVisible = ref(!hasCookieConsent())
let stopConsentListener = null
onMounted(() => {
  stopConsentListener = onCookieConsentAccepted(() => {
    cookieBannerVisible.value = false
  })
})
onUnmounted(() => {
  if (stopConsentListener) stopConsentListener()
})
const reducedMotion = useReducedMotion()

// 路由和状态
const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const cartStore = useCartStore()

// 响应式数据
const product = ref(null)
const isLoading = ref(true)
const quantity = ref(1)
const addingToCart = ref(false)
const buyingNow = ref(false)
const showImageModal = ref(false)

/** 图片预览弹窗的无障碍行为（第 8 轮）：聚焦首个元素 / Esc 关闭 / 归还焦点 */
const { panelRef: imagePanelRef } = useModalDialog(showImageModal, () => {
  showImageModal.value = false
})
const showMessage = ref(false)
const message = ref('')
const messageType = ref('success')

// 默认图片（修复后的SVG格式）
const defaultImage = 'data:image/svg+xml,%3Csvg width="400" height="400" viewBox="0 0 400 400" fill="none" xmlns="http://www.w3.org/2000/svg"%3E%3Crect width="400" height="400" fill="%23F3F4F6"/%3E%3Cpath d="M120 140c0-8.284 6.716-15 15-15h130c8.284 0 15 6.716 15 15v120c0 8.284-6.716 15-15 15H135c-8.284 0-15-6.716-15-15V140z" fill="%23D1D5DB"/%3E%3Ccircle cx="160" cy="170" r="15" fill="%23909090"/%3E%3Cpath d="M120 230l40-50 40 25 60-70 80 95V140H120v90z" fill="%23909090"/%3E%3Ctext x="200" y="320" text-anchor="middle" font-family="Arial, sans-serif" font-size="18" fill="%23666"%3E%E6%97%A0%E5%9B%BE%E7%89%87%3C/text%3E%3C/svg%3E'

// 计算属性
/**
 * 商品描述（按当前语言取值）与"有没有描述"。
 *
 * 空描述不渲染标题 —— 见模板里的注释。
 */
const productDescription = computed(() =>
  String(getCurrentLanguageValue(product.value, 'description') || '').trim()
)
const hasDescription = computed(() => productDescription.value !== '')

/**
 * 描述折叠（第 66 轮）。
 *
 * 用**实测高度**判断要不要折叠（而不是按字数猜）：
 * 不同语言、标点、换行下"多少字算长"差很多，按像素才准。
 */
const descBox = ref(null)
const descExpanded = ref(false)
const descCollapsible = ref(false)

const measureDescription = () => {
  const el = descBox.value
  if (!el) {
    descCollapsible.value = false
    return
  }
  // 折叠态下 scrollHeight 才是完整高度
  const full = el.scrollHeight
  const limit = 96 // max-h-24（6rem）
  descCollapsible.value = full > limit + 8
  if (!descCollapsible.value) descExpanded.value = false
}

const messageClass = computed(() => {
  switch (messageType.value) {
  case 'success':
    return 'bg-green-500 text-white'
  case 'error':
    return 'bg-red-500 text-white'
  case 'info':
    return 'bg-blue-500 text-white'
  default:
    return 'bg-gray-500 text-white'
  }
})

// 加载产品详情
const loadProduct = async () => {
  try {
    isLoading.value = true
    const response = await productAPI.getProduct(route.params.id)
    
    if (response.data.success) {
      product.value = response.data.data
      /**
       * 第 43 轮：相关推荐**已经随详情一起返回**了（服务端 related 字段）。
       * 之前是"拿到详情 → 再发一次列表请求"，而列表请求要用的 category_id
       * 只能从详情响应里拿 → 两个请求天然串行，详情页白等一个来回。
       *
       * 老格式（没有 related 字段）仍然兜底走单独请求，保证向前兼容。
       */
      const related = response.data.data?.related
      if (Array.isArray(related)) {
        relatedProducts.value = related.slice(0, 4)
      } else {
        loadRelatedProducts(response.data.data)
      }

      /**
       * 商品页 SEO（第 54 轮）：**数据到位后**才写 title/description/canonical。
       *
       * 为什么必须放在这里而不是路由变化时：
       *   - 商品名与价格只有拿到数据才有；
       *   - 路由级 title 只能给出"商品详情"这种通用词，
       *     丢掉了「商品名 + 价格」这批电商长尾词流量。
       *
       * App.vue 的 updatePageTitle 在路由变化时会再写一次默认 title ——
       * 那个 switch 缺 ProductDetail 分支，会把这里的商品名覆盖掉，
       * 所以那边也补了分支（见 App.vue）。
       */
      applyProductSeo(response.data.data)
    } else {
      product.value = null
    }
  } catch (error) {
    console.error('Load product error:', error)
    product.value = null
  } finally {
    isLoading.value = false
  }
}

/**
 * 用商品数据设置本页的 SEO 元信息（第 54 轮）。
 *
 * 标题 = `商品名 · 价格฿`（+ 站点名后缀）——
 * 「商品名 + 价格」是电商长尾搜索的主要形态，不写等于放弃这批流量。
 */
const applyProductSeo = (p) => {
  if (!p) return
  const categoryName = p.category?.name || ''
  const seo = buildProductSeo(p, categoryName)
  if (!seo.title) return
  setPageSeo({
    title: seo.title,
    description: seo.description,
    image: seo.image,
    path: seo.path,
    type: 'product'
  })
}

/**
 * 相关推荐：同分类的其它在售商品。
 *
 * 复购型商场的客单价主要靠"顺手再买一件" ——
 * 详情页给不出别的选择，用户就只买他本来想买的那一样。
 */
const relatedProducts = ref([])

async function loadRelatedProducts (current) {
  relatedProducts.value = []
  const categoryId = current?.category_id
  if (!categoryId) return
  try {
    const res = await productAPI.getProducts({ category_id: categoryId, page: 1, pageSize: 5 })
    const list = res?.data?.data?.products || []
    relatedProducts.value = list.filter(p => p.id !== current.id).slice(0, 4)
  } catch (e) {
    // 推荐失败不影响详情页本身
    console.warn('加载相关推荐失败', e)
  }
}

// 计算折扣价格
const getDiscountPrice = (prod) => {
  if (!prod.discount || prod.discount <= 0) {
    return prod.price
  }
  const discountPrice = prod.price * (1 - prod.discount / 100)
  return formatAmount(discountPrice)
}

// 获取库存状态样式
const getStockStatusClass = (stock) => {
  if (stock === 0) return 'bg-red-100 text-red-800'
  if (stock <= 10) return 'bg-orange-100 text-orange-800'
  return 'bg-green-100 text-green-800'
}

// 数量操作
const increaseQuantity = () => {
  if (quantity.value < product.value.stock) {
    quantity.value++
  }
}

const decreaseQuantity = () => {
  if (quantity.value > 1) {
    quantity.value--
  }
}

// 加入购物车 - 游客可用
const handleAddToCart = async () => {
  if (!product.value || addingToCart.value) return
  
  try {
    addingToCart.value = true
    const result = await cartStore.addToCart(product.value, quantity.value)
    
    if (result.success) {
      showMessageToast(result.message, 'success', result.messageParams || {})
    } else {
      showMessageToast(result.message || 'addFailed', 'error', result.messageParams || {})
    }
  } catch (error) {
    showMessageToast(t('cart.addFailed'), 'error')
  } finally {
    addingToCart.value = false
  }
}

// 立即购买 - 游客可用
const handleBuyNow = async () => {
  if (!product.value || buyingNow.value) return
  
  try {
    buyingNow.value = true
    const result = await cartStore.addToCart(product.value, quantity.value)
    
    if (result.success) {
      // 直接跳转到结算页面
      router.push('/checkout')
    } else {
      showMessageToast(result.message || 'addFailed', 'error', result.messageParams || {})
    }
  } catch (error) {
    showMessageToast(t('cart.addFailed'), 'error')
  } finally {
    buyingNow.value = false
  }
}

// 获取国际化消息
/**
 * 获取国际化消息
 *
 * params 是**插值参数**（store 返回的 messageParams）。
 * 以前签名里有 params 但函数体没用它 → 插值参数被静默丢掉（第 8 轮修）。
 */
const getTranslatedMessage = (key, params = {}) => {
  const messageMap = {
    'addSuccess': (p) => t('cart.addSuccess', p),
    'addFailed': (p) => t('cart.addFailed', p),
    'updateSuccess': (p) => t('cart.updateSuccess', p),
    'updateFailed': (p) => t('cart.updateFailed', p),
    'removeSuccess': (p) => t('cart.removeSuccess', p),
    'removeFailed': (p) => t('cart.removeFailed', p),
    'clearSuccess': (p) => t('cart.clearSuccess', p),
    'clearFailed': (p) => t('cart.clearFailed', p),
    'itemNotFound': (p) => t('cart.itemNotFound', p),
    // 简化库存不足提示
    'stockInsufficientSimple': (p) => t('cart.stockInsufficientSimple', p),
    // 库存检查 / 游客购物车合并（第 8 轮）
    'stockCheckFailed': (p) => t('cart.stockCheckFailed', p),
    'guestCartInvalid': (p) => t('cart.guestCartInvalid', p),
    'mergeFailed': (p) => t('cart.mergeFailed', p),
    'mergeSuccess': (p) => t('cart.mergeSuccess', p),
    'mergePartial': (p) => t('cart.mergePartial', p)
  }
  
  if (messageMap[key]) {
    return messageMap[key](params)
  }
  
  return key
}

// 显示消息提示
const showMessageToast = (msg, type = 'success', params = {}) => {
  // 如果消息是键名，则进行国际化转换
  const translatedMsg = getTranslatedMessage(msg, params)
  message.value = translatedMsg
  messageType.value = type
  showMessage.value = true
  
  setTimeout(() => {
    showMessage.value = false
  }, 3000)
}

// 返回上一页
const goBack = () => {
  router.go(-1)
}

// 图片处理函数
const handleImageError = (event) => {
  // 避免循环错误，只在不是默认图片时才替换
  if (event.target.src !== defaultImage) {
    event.target.src = defaultImage
  }
}

const handleImageLoad = () => {
  // 图片加载成功，静默处理
}

// 组件挂载时加载数据
onMounted(() => {
  loadProduct()
})

/**
 * 路由参数变了要重新加载。
 *
 * ⚠️ 说清楚：**当前真正让页面换内容的是 App.vue 上的
 * `<component :is="Component" :key="route.path" />`** ——
 * 路径一变组件就销毁重建，onMounted 照样触发。
 *
 * 那为什么还要这个 watch？Vue Router 4 在同一条路由记录、只是 param 不同
 * 时**默认是复用组件实例**（不重建）；这里能重建完全依赖那个 key。
 * 万一将来有人为了保留滚动位置去掉 key，这里就是最后一道防线：
 * 否则会出现「地址栏变成 /products/2、页面还显示商品 1（旧的图/价/库存）」
 * → 用户点「加入购物车」加进去的是**错的商品**。
 *
 * 行为层面的回归由 tests/e2e/portal-product-detail-switch.spec.js 守着。
 */
/**
 * 描述折叠的测量时机（第 66 轮）。
 *
 * 为什么用 watcher 而不是"拿到数据就量"：
 * 详情分支是 `v-if="isLoading" / v-else-if="product"` ——
 * 数据到位的那一刻 `isLoading` 还是 true，**详情分支根本没渲染**，
 * 这时候去量 ref 拿到的是 null。
 * 所以要等"加载结束 + 商品已在"之后，下一个 tick 再量。
 */
watch(
  [product, isLoading],
  async ([prod, loading]) => {
    if (loading || !prod) return
    await nextTick()
    measureDescription()
  },
  { flush: 'post' }
)

watch(
  () => route.params.id,
  (newId, oldId) => {
    if (newId && newId !== oldId) loadProduct()
  }
)
</script>

<style scoped>
.fade-enter-active, .fade-leave-active {
  transition: opacity 0.3s ease;
}

.fade-enter-from, .fade-leave-to {
  opacity: 0;
}

.line-clamp-2 {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>