/**
 * Safari / WebKit 兼容性回归配置（第 107 轮）
 * ============================================
 *
 * ## 为什么要有
 *
 * 泰国市场 **iOS 占比很高**（iPhone + LINE 内置浏览器是 WebKit 系），
 * 而主配置（playwright.config.js）只定义了 mobile-chrome / desktop-chrome
 * 两个项目 —— 也就是说**所有 e2e 从来只在 Chromium 系上跑过**。
 *
 * Safari 独有的坑（既有的真实案例类别）：
 *   · 日期解析（`new Date('YYYY-MM-DD HH:mm')` 在旧 Safari 返回 Invalid Date）
 *   · CSS `gap` / `aspect-ratio` / `-webkit-` 前缀
 *   · `localStorage` 私密模式抛错
 *   · flex 布局 min-height 差异
 *
 * ## 用法（只跑钱路相关 spec，不跑全量）
 *
 *   npx playwright test --config=playwright.webkit.config.js \
 *     tests/e2e/guest-order.spec.js tests/e2e/portal-checkout.spec.js \
 *     tests/e2e/portal-cart.spec.js tests/e2e/portal-login.spec.js \
 *     tests/e2e/portal-language-switch.spec.js tests/e2e/portal-reset-link.spec.js
 *
 * 不放进主配置的默认矩阵：WebKit 全量会让门禁时间翻倍；
 * 先作为**定期 / 发版前**的专项检查。
 */
import { defineConfig, devices } from '@playwright/test'

const base = (await import('./playwright.config.js')).default

export default defineConfig({
  ...base,
  // 输出目录分开，避免和 chromium 轮的结果互相覆盖
  outputDir: './test-results-webkit',
  reporter: [['list'], ['html', { outputFolder: 'playwright-report-webkit', open: 'never' }]],
  projects: [
    {
      name: 'mobile-safari',
      use: { ...devices['iPhone 13'] }
    },
    {
      name: 'desktop-safari',
      use: {
        browserName: 'webkit',
        viewport: { width: 1280, height: 800 }
      }
    }
  ]
})
