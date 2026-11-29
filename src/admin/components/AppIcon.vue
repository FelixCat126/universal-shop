<template>
  <component
    :is="iconComponent"
    v-if="iconComponent"
    class="app-icon"
    :class="sizeClass"
    :style="style"
    aria-hidden="true"
  />
</template>

<script>
import AppIcon from './AppIcon.vue'
/**
 * 管理端统一图标（第 74 轮）
 * ========================
 *
 * ## 为什么换
 *
 * 之前管理端用 `@element-plus/icons-vue`，而**门户 / 合作方用 Heroicons** ——
 * 同一个品牌、两套图标语言：
 *
 *   · Element Plus：几何块面、偏"老式后台"，跟门户的细描边线条风不搭
 *   · Heroicons 2：1.5px 描边、24px 网格、Tailwind 官方图标集
 *
 * 用户看到的就是"简陋"。所以统一到 **Heroicons 2 outline**：
 *
 *   · 与门户/合作方**同一套** → 全站一个视觉语言 ✓
 *   · **零新依赖**（`@heroicons/vue` 早就装上了，门户一直在用）✓
 *   · 描边细、比块面图标清爽 ✓
 *
 * ## 为什么不直接在模板里 import 每个图标
 *
 * 那样每个文件都要改 import（20 个文件 × 平均 5 个图标），
 * 而且尺寸/颜色要在模板里到处写 class。
 * 这里用一个**语义名**（`name="refresh"`）→ 集中映射 + 集中尺寸，
 * 模板改动最小、样式统一。
 *
 * ## 尺寸约定（与原来的 `<el-icon>` 对齐，避免布局跳动）
 *
 *   · 不给 size → **1em**（继承 font-size），和 el-icon 一样
 *   · 给 size   → 固定 px
 *   · color     → 直接落到 color（原来的 `<el-icon color="#409EFF">`）
 *
 * ## 图标来源
 *
 * 只 import **实际用到的**那几十个（不是整包 `import * as`）——
 * 整包会把 300+ 个图标全打进管理端 bundle。
 */
import {
  ArrowDownTrayIcon,
  ArrowPathIcon,
  ArrowRightIcon,
  ArrowUpTrayIcon,
  BanknotesIcon,
  BuildingOffice2Icon,
  CalendarIcon,
  ChartBarIcon,
  ChartPieIcon,
  ChatBubbleLeftRightIcon,
  CheckCircleIcon,
  ClipboardDocumentIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CubeIcon,
  DocumentTextIcon,
  ExclamationTriangleIcon,
  LockClosedIcon,
  MagnifyingGlassIcon,
  MapPinIcon,
  MinusIcon,
  PencilIcon,
  PhotoIcon,
  PlusIcon,
  ShoppingBagIcon,
  ShoppingCartIcon,
  TagIcon,
  TicketIcon,
  TrashIcon,
  TruckIcon,
  UserCircleIcon,
  UserIcon,
  WalletIcon,
  XMarkIcon
} from '@heroicons/vue/24/outline'

/**
 * 语义名 → 图标组件。
 *
 * 命名用**语义**（refresh / money / box）而不是图标库原名，
 * 以后换图标库只要改这张表，模板不用动。
 */
const ICONS = {
  // 操作
  refresh: ArrowPathIcon,
  reset: ArrowPathIcon,
  search: MagnifyingGlassIcon,
  plus: PlusIcon,
  minus: MinusIcon,
  delete: TrashIcon,
  download: ArrowDownTrayIcon,
  upload: ArrowUpTrayIcon,
  copy: ClipboardDocumentIcon,
  edit: PencilIcon,
  close: XMarkIcon,
  // 导航/业务
  dashboard: ChartPieIcon,
  analytics: ChartBarIcon,
  products: CubeIcon,
  box: CubeIcon,
  orders: DocumentTextIcon,
  afterSales: TicketIcon,
  coupons: TagIcon,
  partners: BuildingOffice2Icon,
  users: UserIcon,
  user: UserIcon,
  userCircle: UserCircleIcon,
  points: BanknotesIcon,
  money: BanknotesIcon,
  wallet: WalletIcon,
  cart: ShoppingCartIcon,
  bag: ShoppingBagIcon,
  truck: TruckIcon,
  calendar: CalendarIcon,
  location: MapPinIcon,
  chat: ChatBubbleLeftRightIcon,
  image: PhotoIcon,
  lock: LockClosedIcon,
  warning: ExclamationTriangleIcon,
  success: CheckCircleIcon,
  arrowRight: ArrowRightIcon,
  chevronRight: ChevronRightIcon,
  chevronDown: ChevronDownIcon,
}

export default {
  name: 'AppIcon',
  props: {
    /** 语义名（见 ICONS 表） */
    name: { type: String, required: true },
    /** 尺寸（px）；不给则 1em —— 与 el-icon 一致 */
    size: { type: [Number, String], default: null },
    /** 图标颜色 */
    color: { type: String, default: '' }
  },
  computed: {
    iconComponent () {
      return ICONS[this.name] || null
    },
    sizeClass () {
      // 给 px 时用 inline style；不给就用 1em（CSS 里 .app-icon 定义）
      return this.size ? '' : 'app-icon--em'
    },
    style () {
      const s = {}
      if (this.size) {
        s.width = `${this.size}px`
        s.height = `${this.size}px`
      }
      if (this.color) s.color = this.color
      return s
    }
  }
}
</script>

<style scoped>
.app-icon {
  display: inline-block;
  vertical-align: middle;
  flex-shrink: 0;
}

/* 不指定 size 时：1em（继承 font-size），和原来的 <el-icon> 表现一致 */
.app-icon--em {
  width: 1em;
  height: 1em;
}
</style>
