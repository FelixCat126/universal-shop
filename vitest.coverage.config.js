import { defineConfig } from 'vitest/config'
import baseConfig from './vitest.config.js'

/**
 * 后端覆盖率专用配置：只跑需要真实 PG 的 API/集成测试。
 * Vue 组件测试在 vitest.vue.config.js（happy-dom）下单独执行，避免 node 环境下 localStorage 缺失。
 *
 * ⚠️ 这份配置是**真正生效**的那一份（第 73 轮钉死的）：
 *   - `npm run test:coverage` 用它；
 *   - `scripts/ci-run-tests.mjs` 默认用它（VITEST_CONFIG='vitest.coverage.config.js'）；
 *   - `tests/api/coverageGate.test.js` 校验的是**它**（不是 vitest.config.js）。
 *   以前门禁校验的是 vitest.config.js —— 而没人用那份 → 门禁是空的。
 *
 * 📌 覆盖率口径：**只覆盖后端**（src/server 下的 .js），有意为之。
 *   前端（portal / admin / partner）不在这份统计里：
 *   - 组件测试在 vitest.vue.config.js（happy-dom）下跑，
 *     混进 node 环境会因为 localStorage / .vue 解析而整片失败；
 *   - 把前端塞进后端统计会让"后端覆盖率"这个数字失去意义（分母被稀释）。
 *   这条口径由 tests/api/coverageGate.test.js 的 CG-5 钉住（改口径要连测试一起改）。
 */
export default defineConfig({
  ...baseConfig,
  test: {
    ...baseConfig.test,
    include: ['tests/api/**/*.test.js', 'tests/integration/**/*.test.js'],
    exclude: ['node_modules/**', 'dist/**', 'tests/vue/**'],
    coverage: {
      ...baseConfig.test.coverage,
      include: ['src/server/**/*.js']
    }
  }
})
