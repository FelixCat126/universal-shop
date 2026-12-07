# 测试用例数（自动生成，勿手改）

> 由 scripts/docs/gen-test-counts.mjs 生成于 2026-12-07T04:49:46.236Z。
> 数字是**静态口径**（源码里的用例定义），任何机器上跑都一样。

| 类别 | 路径 | 定义数 | 执行数 | 文件数 | 备注 |
|---|---|---|---|---|---|
| 接口 / 单元 | `tests/api/**` | 1616 | 1616 | 224 | Vitest + 真实 PG（vitest.config.js / vitest.coverage.config.js） |
| 集成（并发 / 跨端） | `tests/integration/**` | 105 | 105 | 13 | Vitest + 真实 PG |
| 前端单元 | `tests/vue/**` | 307 | 307 | 57 | Vitest + happy-dom（vitest.vue.config.js） |
| E2E | `tests/e2e/**` | 131 | 262 | 48 | Playwright（playwright.config.js）（**2 个 project**，执行数 = 定义数 × 2） |
| **合计** | | **2159** | **2290** | **342** | |

## 两个口径（别再混着引用）

| 口径 | 含义 | 怎么来的 |
|---|---|---|
| **定义数** | 源码里写了几条用例 | 静态数 `it(` / `test(`（参数化 `it.each` 未展开） |
| **执行数** | 这些用例实际会跑几次 | vitest = 定义数（1:1）；Playwright = 定义数 × 项目数 |

本仓库的 Playwright 有 **2 个 project**（mobile-chrome / desktop-chrome），
所以 E2E 的执行数是定义数的 2 倍 —— 以前把这两个数都叫"用例数"，
于是同一件事出现了 129 / 261 两种说法。

## 怎么刷新 / 怎么校验

```bash
node scripts/docs/gen-test-counts.mjs --write   # 写进 README.md / docs/architecture.md / 本文件
node scripts/docs/gen-test-counts.mjs --check   # CI 用：对不上就退出非 0
```

想拿实测值交叉核对（不写进表）：

```bash
npx vitest run --config vitest.coverage.config.js --reporter=json --outputFile=/tmp/api.json
npx playwright test --reporter=json > /tmp/e2e.json
node scripts/docs/gen-test-counts.mjs --report=api=/tmp/api.json --report=e2e=/tmp/e2e.json
```

实测数与静态口径不一致时脚本会打印提示（常见原因：`it.each` 参数化展开、
被 `it.skip` 掉的用例、环境变量导致整段跳过）。
