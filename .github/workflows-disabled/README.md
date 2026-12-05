# 持续集成（已于第 83 轮恢复）

本目录是**历史存档**：2026-11-23 CI 被停用（把 \`ci.yml\` 从 \`.github/workflows/\` 移到这里），
2026-12-04（第 83 轮）已恢复 —— 现行 workflow 在 \`.github/workflows/ci.yml\`。

## 当初为什么停用

停用前 CI 每次 push 都失败，两个原因**都不是本项目代码的问题**：

| # | 原因 | 现在的处理 |
|---|---|---|
| 1 | CI 的 PostgreSQL 镜像不含 \`pg_trgm\` → \`tests/api/orderUserSearchIndex.test.js\` 的 SI-2~SI-4 失败（迁移检测到扩展不可用就主动跳过建索引，而用例断言"索引存在"） | workflow 里在服务起来后**显式** \`CREATE EXTENSION IF NOT EXISTS pg_trgm\`，不再赌镜像自带 |
| 2 | \`npm audit\` 报 \`sharp <=0.35.5-rc.1\` 有 high | 用官方源实测**已不再报 sharp**；审计改走 \`.github/scripts/audit-gate.mjs\`：固定官方源（国内镜像不实现 audit 接口）、high/critical 必须登记在 \`audit-allowlist.json\` 且带复查期限 |

## 教训

"CI 一直红"当时被当成"CI 是噪声"而停用，代价是**此后所有门禁都只靠人记得手动跑**
（覆盖门禁、OpenAPI 契约、漏洞扫描、E2E 全部如此）。
正确做法是修 CI 的环境，而不是把 CI 关掉。
