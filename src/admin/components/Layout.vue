<template>
  <el-container class="layout">
    <!-- 顶部导航栏 -->
    <el-header class="header">
      <div class="header-left">
        <!-- 小屏抽屉开关：侧边栏在小屏上会占掉一半屏幕，必须能收起来 -->
        <button
          type="button"
          class="sidebar-toggle"
          :aria-label="t('menu.toggleSidebar')"
          @click="toggleSidebar"
        >
          <svg class="sidebar-toggle-icon" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>
        <!-- 品牌区（第 95 轮）：品牌标 + 标题，同一行、垂直居中 -->
        <div class="brand">
          <span class="brand-mark" aria-hidden="true">
            <AppIcon name="bag" :size="18" />
          </span>
          <h2 class="brand-title">{{ t('login.title') }}</h2>
        </div>
      </div>
      <div class="header-right">
        <!-- 语言切换 -->
        <div class="language-selector">
          <el-select 
            v-model="currentLanguage"
            @change="changeLanguage"
            size="small"
            style="width: 80px; margin-right: 16px"
          >
            <!-- 第 54 轮放开泰语：th-TH 语言包（1166 个 key）一直完整维护着，
                 却是**完全不可达**的（选项被注释）—— 泰国运营只能看中文或英文。
                 本地存储里已是 th-TH 的用户（早期手动设过）现在也能从界面切回来。 -->
            <el-option value="th-TH" :label="t('language.thai')">
              <span>ไทย</span>
            </el-option>
            <el-option value="zh-CN" :label="t('language.chinese')">
              <span>中文</span>
            </el-option>
            <el-option value="en-US" :label="t('language.english')">
              <span>English</span>
            </el-option>
          </el-select>
        </div>

        <!-- 用户下拉菜单 -->
        <el-dropdown @command="handleCommand">
          <span class="el-dropdown-link">
            <AppIcon name="user" />
            {{ adminStore.adminInfo?.username || t('login.defaultUsername') }}
            <AppIcon name="chevronDown" class="el-icon--right" />
          </span>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item disabled>
                {{ adminStore.adminInfo?.real_name || adminStore.adminInfo?.username }}
                ({{ getRoleText(adminStore.adminInfo?.role) }})
              </el-dropdown-item>
              <el-dropdown-item divided command="logout">{{ t('menu.logout') }}</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
    </el-header>

    <el-container class="layout-inner">
      <!-- 侧边栏 -->
      <el-aside width="216px" class="sidebar" :class="{ 'sidebar-open': sidebarOpen }">
        <el-menu
          :default-active="activeMenuPath"
          :default-openeds="openedGroups"
          class="sidebar-menu"
          background-color="#304156"
          text-color="#bfcbd9"
          active-text-color="#409EFF"
          @select="onMenuSelect"
        >
          <el-menu-item index="/dashboard">
            <AppIcon name="dashboard" />
            <span>{{ t('menu.dashboard') }}</span>
          </el-menu-item>
          <el-sub-menu index="/products-menu">
            <template #title>
              <AppIcon name="products" />
              <span>{{ t('menu.productsMenu') }}</span>
            </template>
            <el-menu-item index="/products">{{ t('menu.productsList') }}</el-menu-item>
            <el-menu-item index="/product-categories">{{ t('menu.categoryManage') }}</el-menu-item>
          </el-sub-menu>
          <el-menu-item index="/orders">
            <AppIcon name="orders" />
            <span>{{ t('menu.orders') }}</span>
          </el-menu-item>
          <el-menu-item index="/after-sales">
            <AppIcon name="afterSales" />
            {{ t('menu.afterSales') }}
          </el-menu-item>
          <!-- 支付对账（第 51 轮）：独立权限 reconciliation，operator 不给 -->
          <el-menu-item index="/payment-reconciliation" v-if="adminStore.hasPermission('reconciliation')">
            <AppIcon name="money" />
            {{ t('menu.reconciliation') }}
          </el-menu-item>
          <el-sub-menu index="/marketing" v-if="adminStore.hasPermission('products')">
            <template #title>
              <AppIcon name="coupons" />
              <span>{{ t('menu.marketing') }}</span>
            </template>
            <el-menu-item index="/promotions">{{ t('menu.promotions') }}</el-menu-item>
            <el-menu-item index="/bundles">{{ t('menu.bundles') }}</el-menu-item>
            <el-menu-item index="/coupon-templates">{{ t('menu.coupons') }}</el-menu-item>
          </el-sub-menu>
          <el-menu-item index="/users">
            <AppIcon name="user" />
            <span>{{ t('menu.users') }}</span>
          </el-menu-item>
          <el-menu-item index="/points">
            <AppIcon name="money" />
            <span>{{ t('menu.points') }}</span>
          </el-menu-item>
          <el-sub-menu index="/partner-wholesale" v-if="adminStore.hasPermission('partners')">
            <template #title>
              <AppIcon name="partners" />
              <span>{{ t('menu.partnerWholesale') }}</span>
            </template>
            <el-menu-item index="/partners">{{ t('menu.partnersAccounts') }}</el-menu-item>
            <el-menu-item index="/partner-orders">{{ t('menu.partnerOrdersMenu') }}</el-menu-item>
          </el-sub-menu>
          <el-sub-menu index="/system">
            <template #title>
              <AppIcon name="userCircle" />
              <span>{{ t('menu.system') }}</span>
            </template>
            <!-- 与路由守卫一致：操作员角色无 administrators 权限，
                 此前菜单不隐藏、点击却被守卫拦下（next(false) + 弹权限不足） -->
            <el-menu-item index="/operators" v-if="adminStore.hasPermission('administrators')">{{ t('menu.operators') }}</el-menu-item>
            <el-menu-item index="/operation-logs" v-if="adminStore.isSuperAdmin">{{ t('menu.operationLogs') }}</el-menu-item>
          <!-- 行为审计（第 46 轮）：用户与合作方的行为日志 -->
          <el-menu-item index="/audit-logs" v-if="adminStore.isSuperAdmin">{{ t('menu.auditLogs') }}</el-menu-item>
            <el-menu-item index="/system-config" v-if="adminStore.isSuperAdmin">{{ t('menu.systemConfig') }}</el-menu-item>
          </el-sub-menu>
        </el-menu>
      </el-aside>

      <!-- 主内容区 -->
      <!-- 小屏抽屉的遮罩 -->
      <div
        v-if="sidebarOpen"
        class="sidebar-overlay"
        @click="sidebarOpen = false"
      />

      <el-main class="main-content">
        <!--
          第 93 轮：页面级切换动画挪到内层 router-view。
          App.vue 那层 Transition 现在包的是常驻的 Layout（key 稳定了），
          页面切换的淡入淡出必须由这里负责，否则会连侧边栏一起重挂载。
        -->
        <router-view v-slot="{ Component, route }">
          <Transition name="admin-page">
            <component :is="Component" :key="route.path" class="page-shell" />
          </Transition>
        </router-view>
      </el-main>
    </el-container>
  </el-container>
</template>

<script setup>
import AppIcon from './AppIcon.vue'
import { ref, computed, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { setAppLocale, resolveLocale } from '../i18n/index.js'

import { ElMessage } from 'element-plus'
import 'element-plus/es/components/message/style/css'
import { useAdminStore } from '../stores/admin.js'

// 国际化
const { t, locale } = useI18n()

const router = useRouter()
const route = useRoute()
const adminStore = useAdminStore()

/** 与高亮索引一致（嵌套路由通常为 /dashboard 等无前缀路径） */
const activeMenuPath = computed(() => route.path)

/**
 * 当前路由所属的菜单分组（el-sub-menu 的 index）。
 * 直接进深链（比如刷新在 /products）时，父菜单也必须展开；
 * 有了它就不依赖「先点开父菜单再点子项」这条路径。
 */
const GROUP_BY_PATH = {
  '/products': '/products-menu',
  '/product-categories': '/products-menu',
  '/promotions': '/marketing',
  '/bundles': '/marketing',
  '/coupon-templates': '/marketing',
  '/partners': '/partner-wholesale',
  '/partner-orders': '/partner-wholesale',
  '/operators': '/system',
  '/operation-logs': '/system',
  '/audit-logs': '/system',
  '/system-config': '/system'
}
const openedGroups = computed(() => {
  const g = GROUP_BY_PATH[route.path]
  return g ? [g] : []
})

/** el-sub-menu 仅用于展开的占位 index，不能做 router.push（否则跳转到不存在的路由） */
const submenuGroupIndices = new Set(['/products-menu', '/marketing', '/partner-wholesale', '/system'])

function onMenuSelect (index) {
  const path = typeof index === 'string' ? index.trim() : ''
  if (!path || submenuGroupIndices.has(path)) return
  router.push(path)
}

/**
 * 小屏侧边栏抽屉。
 *
 * 侧边栏固定 200px 且**没有响应式**：手机上 393px 的屏被吃掉一半，
 * 内容区只剩 193px —— 管理端在手机上基本没法用。
 * 现在小屏收进抽屉，点汉堡按钮或遮罩收起，路由切换也自动收起。
 */
const sidebarOpen = ref(false)
const toggleSidebar = () => { sidebarOpen.value = !sidebarOpen.value }
watch(() => route.path, () => { sidebarOpen.value = false })

// 语言切换
const currentLanguage = ref(locale.value)

// 切换语言
const changeLanguage = async (lang) => {
  // 只认白名单里的语言码（第 78 轮：语言码是能被写坏的字段，脏值一律拒收）
  const safe = resolveLocale(lang, '')
  if (!safe) return
  // 语言包按需加载：先拉下来再切，避免那一瞬间显示成 fallback
  const applied = await setAppLocale(safe)
  if (!applied) return
  currentLanguage.value = safe
  localStorage.setItem('admin-language', safe)
  ElMessage.success(t('language.switchSuccess'))
}

// 处理下拉菜单命令
const handleCommand = (command) => {
  if (command === 'logout') {
    // 调用store的logout方法清除登录状态
    adminStore.logout()
    ElMessage.success(t('message.logoutSuccess'))
    // 跳转到登录页
    router.push('/login')
  }
}

// 获取角色文本
const getRoleText = (role) => {
  const roleMap = {
    'super_admin': t('role.superAdmin'),
    'admin': t('role.admin'),
    'operator': t('role.operator')
  }
  return roleMap[role] || t('role.unknown')
}
</script>

<style scoped>
.layout {
  height: 100vh;
  flex-direction: column;
}

.layout-inner {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: row;
  align-items: stretch;
}

.header {
  background-color: #fff;
  border-bottom: 1px solid #e4e7ed;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 20px;
}

/* 第 95 轮：header-left 改成 flex —— 原来 display:block 时汉堡按钮与标题高度不同、
   基线不齐（窄屏下明显错位）。品牌标 + 标题同一行、垂直居中。 */
.header-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.brand-mark {
  width: 32px;
  height: 32px;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  color: #fff;
  background: linear-gradient(135deg, #2563eb 0%, #60a5fa 100%);
  box-shadow: 0 2px 6px rgba(37, 99, 235, 0.28);
}

.brand-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: 0.5px;
  color: #1f2937;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.header-right {
  display: flex;
  align-items: center;
  cursor: pointer;
}

.language-selector {
  display: flex;
  align-items: center;
}

.el-dropdown-link {
  color: #606266;
  font-size: 14px;
  display: flex;
  align-items: center;
  gap: 4px;
}

.sidebar {
  flex-shrink: 0;
  background-color: #304156;
  overflow-x: visible;
  overflow-y: auto;
  position: relative;
  z-index: 101;
}

/**
 * 小屏（<768px）：侧边栏变成抽屉。
 *
 * 之前侧边栏是固定 200px 的常驻栏，手机上直接占掉一半屏幕。
 */
@media (max-width: 767px) {
  .sidebar {
    position: fixed;
    top: 0;
    bottom: 0;
    left: 0;
    width: 216px;
    transform: translateX(-100%);
    transition: transform 0.25s ease;
    z-index: 2001;
  }
  .sidebar-toggle {
    display: inline-flex;
  }
  .sidebar-overlay {
    display: block;
  }
  .sidebar.sidebar-open {
    transform: translateX(0);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
  }
  .sidebar-overlay {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.35);
    z-index: 2000;
  }
}

/* 桌面端不显示汉堡按钮：后台没引 Tailwind，md:hidden 不生效 → 原来桌面也显示 */
.sidebar-toggle {
  display: none;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  margin-right: 8px;
  border-radius: 6px;
  color: #606266;
  touch-action: manipulation;
}
.sidebar-toggle-icon {
  width: 20px;
  height: 20px;
}

/* 遮罩同理：桌面端不显示（md:hidden 不生效） */
.sidebar-overlay {
  display: none;
}

.sidebar-toggle:hover {
  background: #f2f4f7;
}

/* 第 95 轮：小屏才显示汉堡按钮与遮罩。
   必须放在上面的基础规则**之后**且选择器更具体 —— 否则同特异性的
   `display: none`（在文件更靠后）会把这里的 display 盖掉。 */
@media (max-width: 767px) {
  .header-left .sidebar-toggle {
    display: inline-flex;
  }
  .layout .sidebar-overlay {
    display: block;
  }
}

/* 窄屏（<480px）：标题文字放不下（完整要 111px，右边语言与账号占掉一半）——
   宁可只留品牌标，也不要「商…」这种半截省略。 */
@media (max-width: 479px) {
  .brand-title {
    display: none;
  }
}

.sidebar-menu {
  border-right: none;
  height: 100%;
}

.main-content {
  background-color: var(--admin-page-bg, #f5f7fa);
  padding: 20px;
  flex: 1;
  min-width: 0;
  overflow: auto;
  position: relative;
  z-index: 0;
}

/* R179/R182：小屏把空间留给筛选控件、表格与弹窗，而不是页面留白。 */
@media (max-width: 767px) {
  .main-content {
    padding: 12px;
  }
}
</style>
