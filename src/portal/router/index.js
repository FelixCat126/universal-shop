import { createRouter, createWebHistory } from 'vue-router'
import { rememberScroll, restoreScroll, markRestored } from '../../shared/scrollMemory.js'
import i18n from '../i18n'

const router = createRouter({
  history: createWebHistory('/portal/'),  // 修复：添加base路径
  /* 路由切换时回到顶部；从二级页返回时保持滚动位置 */
  scrollBehavior (to, from, savedPosition) {
    if (savedPosition) return savedPosition
    return { top: 0, behavior: 'smooth' }
  },
  routes: [
    {
      path: '/',
      name: 'Home',
      component: () => import('../views/Home.vue'),
      meta: { titleKey: 'route.home', keepScroll: true }
    },
    {
      /**
       * 商品列表页（第 68 轮）。
       *
       * 为什么首页之外还要一个"全部商品"页：
       *   · 首页的分类/搜索只存在于**组件内部 state**（分类虽然会同步到 URL，
       *     但搜索词不会），搜索引擎能发现的只有首页那一个 URL；
       *   · 列表页是**可分享、可收藏、可被抓取**的入口 ——
       *     配合 sitemap 里的 /portal/products，爬虫能顺着它找到所有商品。
       *
       * 复用首页组件（同一套卡片/搜索/分类），差别只有标题与 URL 同步。
       */
      path: '/products',
      name: 'Products',
      component: () => import('../views/Home.vue'),
      meta: { titleKey: 'route.products', keepScroll: true, listMode: true }
    },
    {
      path: '/products/:id',
      name: 'ProductDetail',
      component: () => import('../views/product/ProductDetail.vue'),
      meta: { titleKey: 'route.productDetail' }
    },
    {
      path: '/cart',
      name: 'Cart',
      component: () => import('../views/cart/Cart.vue'),
      meta: { titleKey: 'route.cart', keepScroll: true }
    },
    {
      path: '/checkout',
      name: 'Checkout',
      component: () => import('../views/cart/Checkout.vue'),
      meta: { titleKey: 'route.checkout' }
    },
    {
      path: '/orders/:id',
      name: 'OrderDetail',
      component: () => import('../views/order/OrderDetail.vue'),
      meta: { titleKey: 'route.orderDetail', requiresAuth: true }
    },
    {
      path: '/register',
      name: 'Register',
      component: () => import('../views/Register.vue'),
      meta: { titleKey: 'route.register' }
    },
    {
      path: '/login',
      name: 'Login',
      component: () => import('../views/Login.vue'),
      meta: { titleKey: 'route.login' }
    },
    {
      // 一次性改密链接落地页（第 77 轮）
      path: '/reset-password',
      name: 'ResetPassword',
      component: () => import('../views/ResetPassword.vue'),
      meta: { titleKey: 'route.resetPassword' }
    },
    {
      path: '/forgot-password',
      name: 'ForgotPassword',
      component: () => import('../views/ForgotPassword.vue'),
      meta: { titleKey: 'route.forgotPassword' }
    },
    {
      path: '/profile',
      name: 'Profile',
      component: () => import('../views/Profile.vue'),
      meta: { titleKey: 'route.profile', requiresAuth: true }
    },
    {
      // 站内通知（第 54 轮）：独立页面（Profile 的 tab 已有 6 个，再加会更挤）
      path: '/notifications',
      name: 'Notifications',
      component: () => import('../views/Notifications.vue'),
      meta: { titleKey: 'route.notifications', requiresAuth: true }
    },
    {
      path: '/privacy',
      name: 'Privacy',
      component: () => import('../views/LegalPage.vue'),
      props: { kind: 'privacy' },
      meta: { titleKey: 'route.privacy' }
    },
    {
      path: '/terms',
      name: 'Terms',
      component: () => import('../views/LegalPage.vue'),
      props: { kind: 'terms' },
      meta: { titleKey: 'route.terms' }
    },
    {
      // 退换货政策（第 54 轮）：可商用商城的必备页面 ——
      // 原来只有「用户协议」里一句"退款退货以订单记录为准"，没有可执行的政策。
      path: '/returns',
      name: 'Returns',
      component: () => import('../views/LegalPage.vue'),
      props: { kind: 'returns' },
      meta: { titleKey: 'route.returns' }
    },
    {
      path: '/:pathMatch(.*)*',
      name: 'NotFound',
      component: () => import('../views/NotFound.vue'),
      meta: { titleKey: 'error.notFound' }
    }
  ]
})

// 路由守卫
router.beforeEach((to, from, next) => {
  // 设置页面标题：走 i18n key（第 8 轮：meta.title 原来写死中文，已改成 meta.titleKey）
  if (to.meta.titleKey) {
    document.title = i18n.global.t(to.meta.titleKey) + ' - Universal Shop'
  }

  // 检查是否需要认证
  if (to.meta.requiresAuth) {
    const token = localStorage.getItem('token')
    if (!token) {
      next('/login')
      return
    }
    /**
     * token 明显不是 JWT（不是三段 base64url）→ 直接判为无效并清理。
     * 真实有效性由 userStore.checkAuth() 调 /auth/verify 确认（App 挂载时执行），
     * 守卫里不再发请求，避免每次导航都等网络。
     */
    if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) {
      localStorage.removeItem('token')
      localStorage.removeItem('user')
      next('/login')
      return
    }
  }

  next()
})

/**
 * 滚动位置记忆（第 42 轮）：列表页 → 详情页 → 返回时，位置回到离开前的地方。
 * 只对 meta.keepScroll 的路由生效（详情/结算页不恢复，用户要看到顶部）。
 */
router.beforeEach((to, from) => {
  if (from.meta && from.meta.keepScroll) {
    rememberScroll(from.fullPath, window.scrollY)
  }
  return true
})

router.afterEach((to) => {
  if (to.meta && to.meta.keepScroll) {
    // 先标记"刚恢复"，让列表页的无限滚动在恢复窗口内不要自动加载下一页
    markRestored()
    restoreScroll(to.fullPath)
  }
})

export default router
