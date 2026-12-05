# 测试用例数（自动生成，勿手改）

> 由 scripts/docs/gen-test-counts.mjs 生成于 2026-12-04T04:47:41.294Z。
> 数字来自 vitest / playwright 的 JSON 报告；没给报告的分组沿用上次实测值。

| 类别 | 路径 | 用例数 | 文件数 | 备注 |
|---|---|---|---|---|
| 接口 / 单元 | `tests/api/**` | 1446（上次实测） | 208 | Vitest + 真实 PG（vitest.config.js / vitest.coverage.config.js） |
| 集成（并发 / 跨端） | `tests/integration/**` | 105（上次实测） | 13 | Vitest + 真实 PG |
| 前端单元 | `tests/vue/**` | 273（上次实测） | 45 | Vitest + happy-dom（vitest.vue.config.js） |
| E2E | `tests/e2e/**` | 129（上次实测） | 48 | Playwright（playwright.config.js） |
| **合计** | | **1953** | **314** | |

## 用例数怎么刷新

```bash
npx vitest run --config vitest.coverage.config.js --reporter=json --outputFile=/tmp/api.json
npx vitest run --config vitest.vue.config.js --reporter=json --outputFile=/tmp/vue.json
npx playwright test --reporter=json > /tmp/e2e.json
node scripts/docs/gen-test-counts.mjs --report=api=/tmp/api.json --report=integration=/tmp/api.json \
  --report=vue=/tmp/vue.json --report=e2e=/tmp/e2e.json --write
```
