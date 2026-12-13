import { defineConfig, devices } from '@playwright/test'

const E2E_PORT = Number(process.env.E2E_PORT || 3000)
const E2E_BASE_URL = process.env.E2E_BASE_URL || `http://127.0.0.1:${E2E_PORT}`
const blobOutputDir = process.env.PLAYWRIGHT_BLOB_OUTPUT_DIR

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: process.env.E2E_OUTPUT_DIR || 'test-results',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: blobOutputDir
    ? [['list'], ['blob', { outputDir: blobOutputDir }]]
    : [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: {
    baseURL: E2E_BASE_URL,
    ignoreHTTPSErrors: true,
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    trace: 'retain-on-failure'
  },
  projects: [
    {
      name: 'mobile-chrome',
      use: { ...devices['Pixel 5'] }
    },
    {
      name: 'desktop-chrome',
      use: { viewport: { width: 1280, height: 800 } }
    }
  ],
  webServer: {
    /**
     * 跑 e2e 之前**先确认构建产物是最新的**（第 83 轮）。
     *
     * 为什么：e2e 的服务从 `dist/**` 提供页面（`app.js` 里写得很清楚）。
     * 改了前端源码却忘了 build → e2e 验的是**上一次**的前端，
     * 表现为"新加的元素找不到"这种莫名其妙的红（第 83 轮踩过一次）。
     * `check:build` 源码比产物新就退出码 1 → 这里直接起不来，错误信息也更直白。
     */
    command: 'node scripts/check-build-fresh.mjs && node tests/e2e/start-test-server.mjs',
    url: `${E2E_BASE_URL}/api/health`,
    /**
     * **不复用**已存在的服务。
     *
     * 之前是 `reuseExistingServer: !process.env.CI`（本地复用，省一次启动）。
     * 但 E2E 服务在**启动时**会清库（clearAllData）—— 复用旧服务就等于
     * **不清库**：上一轮跑剩下的数据（多出来的合作方、订单、库存变动）
     * 会留到下一轮，表现为"某个用例偶发失败"（比如列表里多了一行，
     * 定位器命中多个元素）。
     *
     * 而且旧进程一旦残留（跑崩了、被 kill 了），它会一直占着 3000 端口，
     * 新服务起不来 —— 排查起来非常费时间。
     *
     * 现在每轮都起新服务：数据是干净的，端口占用也会**立刻报错**而不是
     * 悄悄用着旧数据。慢几秒，换来确定性。
     */
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      NODE_ENV: 'test',
      PORT: String(E2E_PORT),
      BIND_HOST: '127.0.0.1',
      DATABASE_URL_TEST: process.env.DATABASE_URL_TEST || 'postgres://shop:shop@127.0.0.1:5432/shop_test',
      E2E_SCHEMA: process.env.E2E_SCHEMA || '',
      LOG_FILE: process.env.LOG_FILE || 'logs/e2e-server.log',
      EXPORT_DIR: process.env.EXPORT_DIR || '',
      // E2E 各服务使用自己的进程内共享状态；Redis 契约由 API 的 SR 套件覆盖。
      REDIS_URL: '',
      JWT_SECRET: 'e2e-jwt-secret-key-for-testing-only-32-chars',
      JWT_ADMIN_SECRET: 'e2e-admin-secret-key-for-testing-only',
      JWT_PARTNER_SECRET: 'e2e-partner-secret-key-for-testing-only',
      CAPTCHA_SECRET: 'e2e-captcha-secret-key-for-testing-only',
      RATE_LIMIT_DISABLED: '1'
    }
  }
})
