# 生产 Node 运行时拓扑（2026-11-23）

## 当前状态

同一台 ECS 上存在多个 Node 项目，**不是全部共用一个运行时**：

| 项目 | PM2 interpreter | 当前版本 |
|---|---|---|
| **universal-shop** | `/usr/local/bin/node` → `/opt/node22/bin/node` | **v22.23.5** |
| robot-cockpit | `/usr/bin/node` | v18.20.8（保持不变） |
| aether-gateway | `/usr/bin/node` | v18.20.8（保持不变） |

`sharp@0.35.5` 要求 Node ≥20.9，因此 universal-shop 单独升级到 Node 22 LTS；
其它项目没有跟着切，避免扩大影响面。

## 安装方式与回滚

- Node 22 是**旁路安装**：`/opt/node-v22.23.5/`
- 稳定入口：`/opt/node22` → `/opt/node-v22.23.5`
- `/usr/local/bin/{node,npm,npx,corepack}` 指到 `/opt/node22/bin/`
- 系统 Node 18 仍在 `/usr/bin/node`，**未覆盖**

部署脚本通过 `/usr/local/bin` 命中 Node 22。PM2 的 universal-shop 要真正跑在 Node 22，
**只写 `interpreter` 不够**，还必须同时满足 `exec_mode: 'fork'`：

- **第一个坑（没写 interpreter）**：`ecosystem.config.cjs` 里没有 `interpreter` 字段 →
  PM2 用**它自己那个 node** 启动应用。PM2 装在系统 Node 18 下时，应用跑在 Node 18。
- **第二个坑（写了 interpreter，却是 cluster 模式 —— 本轮线上实证）**：
  旧 `ecosystem.config.cjs` 没写 `exec_mode`（`instances: 1` 时 PM2 默认按 `cluster_mode` 启动），
  PM2 列表里 `exec_interpreter` 明明显示 `/usr/local/bin/node`（v22.23.5），
  但 worker 由 PM2 守护进程（Node 18）通过 `cluster.fork()` 派生，**完全忽略 interpreter**，
  `/proc/<pid>/exe` 实际是 `/usr/bin/node`（v18.20.8）—— 线上就这样在已 EOL 的 Node 18 上跑了很久。
  同时 cluster 模式 reload 默认 `listen_timeout` 只有 3 秒（未到 schema 就绪就停旧进程），
  且 `kill_timeout=15000` 不大于应用优雅停机上限 15 秒。
- **现在（写死 fork + Node 22 + 超时护栏）**：`package.sh` 生成的 `ecosystem.config.cjs` 固定
  `exec_mode: 'fork'`、`instances: 1`、`interpreter: process.env.DEPLOY_NODE_BIN || '/usr/local/bin/node'`、
  `kill_timeout: 20000`、`listen_timeout: 20000`，PM2 日志用 `./logs/pm2-out.log` / `./logs/pm2-error.log`
  （不与 Winston 的 `combined.log`/`error.log` 抢同一个文件，也不用 `log_file`）。
- **`pm2 reload` 改不了 `exec_mode` / `interpreter` / `script` / `cwd`**：
  `scripts/deploy-on-server.sh` 会比对这四项，任何一项与目标不符（例如旧实例是 `cluster_mode`）
  就走 `pm2 delete universal-shop` + `pm2 start ecosystem.config.cjs --interpreter "${DEPLOY_NODE_BIN}"`（fork 由配置里的 `exec_mode: 'fork'` 保证）。
  若这一步 `pm2 start`/`pm2 reload` 失败，会**立即调用 `deploy_failed` 自动回滚**（回滚函数已前移到第 8 节之前定义），不会把站点留在已删未启动状态。
- **PM2 6（线上实测 6.0.8）已移除 `--fork` 命令行选项**：传了会直接报 `error: unknown option '--fork'`。
  前向启动靠 `ecosystem.config.cjs` 的 `exec_mode: 'fork'`；**回滚**则不用旧 release 的 `ecosystem.config.cjs`
  （旧配置可能带 `instances: 1` 却没写 `exec_mode`，按 PM2 `determineExecMode` 源码会落回 `cluster_mode`），
  而是 `cd <旧release> && pm2 start src/server/index.js --name universal-shop --interpreter "${DEPLOY_NODE_BIN}"`
  （裸脚本不带 `instances`，PM2 必走 `fork_mode`）。
- **验收运行时不能只看 `pm2 describe` 的 `exec_interpreter`**（cluster 模式下它是假象），要看三样：
  1. `pm2 jlist` 里 `exec_mode === 'fork_mode'`；
  2. `readlink -f /proc/$(pm2 pid universal-shop)/exe`（真实进程二进制，应指向 `/opt/node-v22.23.5/...`）；
  3. `/api/health` 响应里的 `node` 字段（部署脚本前向健康门禁会严格比对这个值等于 `DEPLOY_NODE_BIN -p 'process.version'`，不一致判部署失败并自动回滚）。
- `scripts/check-runtime-compat.mjs` 现在硬拦 `ecosystem.config.cjs` 非 `fork`、`interpreter` 缺失/低于要求、
  `kill_timeout` ≤ 15000；对线上旧 PM2 实例则读取 `exec_mode` 与真实进程二进制版本**如实告警但不阻断**
  （不能把唯一修得好线上 cluster/Node18 的这次部署在部署前拦死）。

回滚只需（同样必须 delete + start，`pm2 restart --interpreter` 改不了已存在实例的解释器）：

```bash
pm2 delete universal-shop
cd <部署根>/current && pm2 start src/server/index.js --name universal-shop --interpreter /usr/local/bin/node
pm2 save
# 上面保持 Node 22（裸脚本不带 instances → PM2 必为 fork_mode，且不依赖旧 ecosystem 内容）。
# 若确实要把运行时退回 Node 18：同样把上面的解释器换成 /usr/bin/node，
# 但**前提是 sharp 已回滚到 0.33.x**（sharp 0.35.x 在 Node 18 下加载即失败），通常不建议这么做。
```

## 切换前已做的验证

Node 22 旁路安装、SHA256 校验后，先在不切换服务的情况下实测：

- universal-shop 的全部生产依赖可加载（`scripts/check-runtime-compat.mjs`）
- `bcrypt` 原生哈希与校验通过
- `sharp` 实际生成 WebP 通过
- robot-cockpit 的 puppeteer 与配置可加载
- aether-gateway 的实际入口 `app/index.mjs` 通过 Node 22 语法检查

切换后通过 `/proc/<pid>/exe` 核实：只有 universal-shop 使用 Node 22，
另外两个项目仍是 `/usr/bin/node`。

---

## 备份与巡检（第 72 轮补齐）

### 三个定时器（服务器上已启用）

| 单元 | 频率 | 做什么 | 产物 |
|---|---|---|---|
| `universal-shop-backup.timer` | 每日 02:40 | 备份 PG + `public/uploads` | `database/backups/<时间戳>/`（保留 14 天） |
| `universal-shop-restore-drill.timer` | **每周日 03:30** | 在**临时库**里真恢复一次并逐表比对 | `logs/restore-drill.log` |
| `universal-shop-health-check.timer` | **每日 04:10** | 巡检：服务存活 / 备份新鲜度 / 演练结果 / 5xx / 崩溃重启 | `logs/health-check.json` + journal |

**为什么要有后两个**：有备份 ≠ 备份能恢复；巡检红了要有人知道。
`restore-drill` 只碰临时库（`restore_drill_<时间戳>`），比完自动删，生产库全程只读。

**三个定时器为什么这样错开（第 85 轮把巡检从 09:10 挪到 04:10）**

| 时间 | 单元 | 窗口 | 为什么在这个点 |
|---|---|---|---|
| 02:40 | backup | 02:40~02:50 | 避开整点与其它项目的备份窗口 |
| 03:30（周日） | restore-drill | 03:30~03:40 | 避开 02:40 的备份（别抢 IO） |
| 04:10 | health-check | 04:10~04:15 | **排在最后**，且不在营业时段 |

- 巡检要检查"备份够不够新"、要读"最近一次恢复演练的结果" → 必须排在两者**之后**。
- 巡检里的数据不变量检查有 **8 处无过滤反连接**，开销随订单量线性增长；
  09:10 是营业高峰，压生产库，而且 180 秒超时会变成"校验脚本跑不起来"的**假红**。
  挪到 04:10 就跑在业务低峰。
- 三个窗口**互不重叠**（见 `deploy/systemd/*.timer`）。

> **弱口令扫描默认关着**（`HEALTHCHECK_WEAK_PASSWORD_SCAN=0`，第 85 轮改）：
> 它对**每个账号 × 12 个候选**各做一次 bcrypt.compare（cost 10，约 60~100ms 一次）
> → **约 1 秒/账号**，而巡检超时只有 180 秒 → 账号超过约 180 个就必然超时变红。
> 需要时**按需**手工跑：`/usr/local/bin/node scripts/security/weak-password-scan.mjs`。

### 手动跑

```bash
cd /home/app/universal-shop-v1.2.0

# 巡检（服务器上直接跑，会自动读 .env）
# ⚠️ 用**绝对路径**的 node：/usr/bin/node 是系统 Node 18，/usr/local/bin/node 才是 Node 22。
#    systemd 单元第 85 轮起已改成 /usr/local/bin/node；手工跑也要用同一个，
#    否则巡检跑在另一个 runtime 上（脚本内部 spawn 子进程用的是 process.execPath）。
/usr/local/bin/node scripts/production-health-check.mjs

# 恢复演练
bash scripts/db/restore-drill.sh

# 数据不变量（只读）
/usr/local/bin/node scripts/check-data-invariants.mjs --allow-production
# 退出码：0=全过  1=有数据违规  2=环境不对  3=查询失败（查不了，不是数据坏）
#         4=只有单条检查超时（没查完，同样不是数据坏 —— 第 86 轮新增）
```

> **`/readyz` 的响应形状（第 85 轮变更，外部探针要同步）**
>
> `/readyz` 现在返回：`success` / `status` / `ready` / `message` / `timestamp` / `port`。
> 早期形状只有 `status` / `ready` —— 两个探针要写两套判断逻辑，
> 于是"换个探针"就悄悄失配（巡检脚本已改成探 `/readyz`，`/api/health` 保留兼容）。
>
> - `status` **保留**了（老脚本可能还在读它），但取值域以现网为准
>   （现在是 `ok` / `not_ready`）。
> - 如果你有**外部探针**（负载均衡 / 监控 / 第三方 uptime 脚本）**硬编码只认 `status`**，
>   请同步确认它解析的字段与取值域 —— 否则探针会"看起来在跑、其实没在看"。
> - 不确定就直接看现网返回：
>   `curl -s http://127.0.0.1:3000/readyz`

### 异地备份（阿里云 OSS）

当前备份与生产**同一台机器、同一块盘** —— 机器坏/盘坏，备份一起没。
真异地要 OSS；上传器已经写好（`scripts/db/backup-offsite-upload.mjs`，纯 Node，不装 SDK），
**只差凭据**：

```bash
# 加进备份服务的环境（/etc/systemd/system/universal-shop-backup.service 的 [Service] 段）
Environment=OSS_ACCESS_KEY_ID=xxx
Environment=OSS_ACCESS_KEY_SECRET=yyy
Environment=OSS_BUCKET=my-bucket
Environment=OSS_ENDPOINT=oss-cn-hangzhou.aliyuncs.com
Environment=OSS_PREFIX=universal-shop

systemctl daemon-reload
systemctl restart universal-shop-backup.service
```

没配凭据 → 每日备份照常成功，只是跳过上传。

### 告警通道

巡检发现异常时，如果设了 `HEALTHCHECK_WEBHOOK_URL` 就 POST 出去
（钉钉/企微/飞书/Slack 的 webhook 都能收这个 JSON）。
没设就只落日志 —— **服务器上目前没有任何通知通道**。

### 巡检与校验的环境变量（第 86 轮补）

这些变量**不在 `deploy.env` 里**（那是本机部署脚本用的），而在服务器上由
`/etc/systemd/system/universal-shop-health-check.service` 的 `Environment=` 提供
（改完要 `systemctl daemon-reload && systemctl restart universal-shop-health-check.service`）。

| 变量 | 默认 | 作用 |
|---|---|---|
| `INVARIANTS_STATEMENT_TIMEOUT_MS` | `30000` | 数据不变量**每条检查**的 `statement_timeout`。单元里设 `5000`：25×5s=125s < 巡检 180s，单条卡住不会拖死整次巡检 |
| `INVARIANTS_SKIP_HEAVY` | 不设 | `1` = 跳过 8 条无过滤反连接（开销随订单量线性增长）。**默认不跳** |
| `INVARIANTS_SKIP_DEFENSIVE` | 不设 | `1` = 跳过 8 条「外键已保证」的防御性检查。**默认不跳** |
| `HEALTHCHECK_INVARIANTS_TIMEOUT_S` | `180` | 数据不变量整体超时（超时 → 黄灯，不是「数据坏了」） |
| `HEALTHCHECK_INVARIANTS_RECENT_DAYS` | 不设 | 缩小「近期严格」类检查的窗口天数 |
| `HEALTHCHECK_INVARIANTS_RUN` | 不设 | 只跑指定检查（逗号分隔），真的降开销 |
| `HEALTHCHECK_WEAK_PASSWORD_SCAN` | `0` | `1` 才跑弱口令扫描（单元默认关；账号多了必然超时变假红） |
| `HEALTHCHECK_WEAK_SCAN_TIMEOUT_S` | `180` | 弱口令扫描基础超时 |
| `HEALTHCHECK_WEAK_SCAN_PER_ACCOUNT_S` | `2` | 每账号额外预算（bcrypt ≈1s/账号；并发后单元里设 `1`） |
| `WEAK_SCAN_CONCURRENCY` | `8` | 弱口令扫描的账号并发数 |
| `UV_THREADPOOL_SIZE` | `4`（libuv 默认） | **必须在进程启动前设置**，进程内改无效 —— 不设就只有 4 路并行 |
| `HEALTHCHECK_BACKUP_TIMER` / `HEALTHCHECK_DRILL_TIMER` | `universal-shop-backup.timer` / `universal-shop-restore-drill.timer` | 巡检查哪个 systemd 单元；**未安装 → 黄灯（未配置）**，不再是红灯 |
| `HEALTHCHECK_URL` | `http://127.0.0.1:3000/readyz` | 巡检探的地址 |
| `HEALTHCHECK_MAX_STALE_H` | `36` | 巡检结果超过多少小时算过期 |

> 被跳过的检查**仍会出现在结果里**（`status: 'skipped'` + 原因），不会静默消失 ——
> 否则读报告的人会以为「全都查过了」。

---

## 版本目录结构与回滚（第 73 轮）

### 为什么改成这样

以前 `scripts/deploy-on-server.sh` 是 `rsync -a --delete` **直接覆盖** `DEPLOY_PATH`：
旧版本的代码被**物理删掉**，回不去。出新问题时唯一的办法是人工改代码 ——
而"人工改回去"和"重新部署一个旧版本"完全是两回事。

现在的结构：

```
/home/app/universal-shop-v1.2.0/        ← 部署根目录（共享数据还在这里）
├── .env                                 共享
├── database/                            共享（备份、迁移）
├── public/uploads/                      共享（用户上传的图片）
├── logs/                                共享（巡检、PM2、winston 日志）
├── ssl/                                 共享
├── .deploy_initialized                  标记（首次部署）
├── .pg_migration_done                   标记（PG 迁移完成）
├── .deps-hash                           依赖指纹（判断依赖有没有变）
├── releases/                            ← 代码在这里，一版一个目录
│   ├── 20261204-153000-b847470/         当前版本（代码 + 自己的 node_modules）
│   │   ├── src/ dist/ scripts/ ...
│   │   ├── .env        -> ../../.env          ← 共享数据软链
│   │   ├── database    -> ../../database
│   │   ├── logs        -> ../../logs
│   │   ├── ssl         -> ../../ssl
│   │   └── public/uploads -> ../../public/uploads
│   ├── 20261203-101500-3ab19ef/         上一个版本（回滚目标）
│   └── legacy-20261204-153000/          （仅首次迁移时存在）旧扁平目录的软链视图
└── current -> releases/20261204-153000-b847470   ← 当前版本指针
```

**关键点：共享数据没有搬过。** `.env` / `database/` / `public/uploads/` / `logs/`
原地不动，只是在每个版本目录里软链过去 —— 所以 Nginx、systemd、备份脚本、
巡检的路径**全都不用改**，老结构可以平滑迁过来。

### `releases/legacy-<时间戳>` 也会被"保留 5 个版本"计数（第 85 轮补）

`releases/legacy-<时间戳>/`（首次迁移时登记的、旧扁平目录的软链视图）
在 `releases/` 下**就是一个普通目录** ——
"保留最近 K 个版本"的清理逻辑数的是 `releases/*/` 的数量，
所以它**占掉一个保留名额**。

- 目前它**能被保住**：清理逻辑对软链一律不删
  （`legacy-*` 是迁移期的回滚目标），所以只要它还是软链视图就一直在。
- 但一旦它变成**实体目录**（比如有人手工 `cp -r` 过），
  它就会像普通版本目录一样被计数、被清理 ——
  **迁移前的旧代码视图最终会消失**，而且消失得很安静。

**想保留迁移前的视图就要手工处理**（部署脚本不会替你保住它）：

```bash
cd /home/app/universal-shop-v1.2.0

# 看它现在是什么（软链视图还是实体目录）
ls -ld releases/legacy-*

# 想留：挪出 releases/（清理逻辑只数 releases/*/ 里的）
mv releases/legacy-<时间戳> ../legacy-<时间戳>

# 不想留：确认新版本稳定运行几天之后直接删
# rm -rf releases/legacy-<时间戳>
```

### 部署时发生了什么

1. 部署前 PG 快照（**默认开启**，`DEPLOY_PG_BACKUP=0` 才关）
2. 代码铺进 `releases/<时间戳>-<commit>/`（**不再覆盖**部署根目录）
3. `npm ci --omit=dev` 严格按 lock 装依赖；依赖没变就从上一版硬链接复用（不重装）
4. 业务表 sync + 补丁
5. `current` 软链切到新版本 → PM2 reload（**不是零停机**，见下）
6. **健康检查**：`/api/health` 探不通 → **判部署失败** → 自动切回上一版 → 非零退出

> **第 5 步的 reload 不是"零停机"（第 85 轮更正）**
>
> 本项目是 **fork 模式、`instances: 1`** —— 只有一个进程。
> 这种配置下 `pm2 reload` 的实际行为是"停掉再拉起"，
> **中间有秒级 502 窗口**（Nginx 反代会看到）。
>
> 真正的零停机需要 cluster 模式 + `instances >= 2`（靠 readiness 再切流），
> 本项目没有这么做。所以：
> - **别把 reload 当成"用户完全无感"** —— 部署窗口内会短暂 502；
> - **自动回滚同样是一次 reload**，同样有 502 窗口
>   （回滚期间用户看到的是"503/502"，而不是"完全没影响"）。

### 自动回滚

健康检查失败或数据库准备失败时，脚本会自己：

1. 把 `current` 切回上一个版本
2. 用上一版的 `ecosystem.config.cjs` 重载 PM2
3. 以**非零退出码**结束（CI/人工都能看到失败）

所以"部署失败"现在的含义是明确的：**服务仍在跑上一个可用版本**。

### ⚠️ 自动回滚**不回滚数据库结构**（第 85 轮补，最容易误解的一点）

`scripts/deploy-on-server.sh` 的 `rollback_to_previous()` 只做两件事：
**切 `current` 软链 + `pm2 reload`**。
它**不会**把数据库结构退回去 —— 部署脚本只跑 `runMigrations()`（只进不退）。

虽然 `src/server/migrations/*.js` 里每条都实现了 `down()`、
`npm run migrate:rollback` 也能用，**但那条路没有被自动回滚接上**。

所以健康检查失败后的自动回滚，留下的是这样一个状态：

| 层面 | 回滚之后 |
|---|---|
| 代码 | 回到上一个版本 ✅ |
| 数据库结构 | **停在新版本** ❌（新列/新表/新索引留在库上） |
| 数据 | 新版本写入的数据也留着（不会倒退） |

新代码加的列留着通常无害（旧代码不读它）；
但如果新版本改了列的类型/语义，或者新代码依赖新表而旧代码不认，
就会出现"代码和结构对不上"的怪状态。

#### 什么时候会自动回滚，什么时候不会

- 只有**代码层**的问题（服务起不来、探不通健康）才会自动回滚。
- **含不可逆迁移**的发布，`scripts/deploy-aliyun.sh` 会**禁止自动回滚**、要求人工确认。
  "不可逆迁移" = `down()` 是空壳 / 没有 `down()` / `down()` 里明确写了"不回退"。
  探测方法：`bash package.sh --print-irreversible-migrations`。
  确认继续时用 `DEPLOY_ALLOW_IRREVERSIBLE=1 npm run deploy:aliyun`，
  这次部署会**禁用自动回滚**（失败后不自动切版本，由人决定"退结构"还是"向前修"）。

#### 人工恢复步骤（自动回滚后仍需要人处理结构时）

```bash
cd /home/app/universal-shop-v1.2.0/current

# 1. 先看这次到底跑了哪些迁移、最后一条是什么
npm run migrate:status

# 2. 回退**一条**（最后执行的那条迁移）：
#    该迁移必须实现 down()，否则这一步会直接报错拒绝回退
npm run migrate:rollback

# 3. 需要退更多就反复执行（同一条命令，一次退一条）
npm run migrate:rollback

# 4. 确认结构
npm run migrate:status
```

> `migrate:rollback` 一次只退**一条**，且要求该迁移实现了 `down()`。
> `down()` 不可逆的迁移退不掉 —— 这正是"不可逆迁移要人工确认"的原因。

#### 实在退不回去时：用部署前的 pg_dump 快照

每次部署前（`DEPLOY_PG_BACKUP=1`，默认开）会打一份快照：

```
${DEPLOY_PATH}/database/backups/pg-dump.predeploy.<时间戳>.sql.gz
```

用它整体恢复（**会覆盖当前数据**，先想清楚）：

```bash
cd /home/app/universal-shop-v1.2.0

# 1. 看有哪些快照（新的在前）
ls -1t database/backups/pg-dump.predeploy.*.sql.gz

# 2. 停服务（恢复期间不能有写入）
pm2 stop universal-shop

# 3. 恢复到目标库（连接串从 .env 里的 DATABASE_URL 取）
gunzip -c database/backups/pg-dump.predeploy.<时间戳>.sql.gz \
  | psql "<DATABASE_URL>"

# 4. 起服务并验健康
pm2 start ecosystem.config.cjs --update-env
pm2 save
curl -s http://127.0.0.1:3000/api/health
```

> 快照只包含**数据库**：不含 `public/uploads/` 里的图片，也不含 `.env`。
> 完整恢复演练走 `scripts/db/restore-drill.sh`（每周日 03:30 的定时器），
> 它在**临时库**里真恢复一次并逐表比对，不碰生产库。

### 手动回滚

```bash
cd /home/app/universal-shop-v1.2.0

# 1. 看有哪些版本（新的在前）
ls -1dt releases/*/

# 2. 把 current 指回上一个版本
ln -sfn releases/<目标版本目录名> current

# 3. 用那个版本的配置重载 PM2
cd "$(readlink -f current)"
pm2 reload ecosystem.config.cjs --update-env
pm2 save

# 4. 确认服务真的起来了
curl -s http://127.0.0.1:3000/api/health
```

> 如果目标版本的依赖和当前不同（依赖变更过），回滚代码后还要把依赖退回去：
> `cd current && npm ci --omit=dev`（lock 文件在版本目录里，用的是那个版本的）。

### 首次用新结构需要人工做什么

第一次跑新版部署脚本时，它会自动把老的扁平目录登记成
`releases/legacy-<时间戳>/`（软链视图，**不搬文件、不删东西**），
然后铺新版本、把 `current` 指过去。**这一步不需要人工干预**，
但下面几件事要人工做一次：

| # | 要做什么 | 为什么 | 怎么改 |
|---|---|---|---|
| 1 | 把三个 systemd 单元的 `WorkingDirectory` 改成 `.../current` | 单元里写死的是旧的扁平目录；迁移后代码在 releases 里，单元会找不到脚本 | 见下面「systemd 单元安装」 |
| 2 | 装上备份单元（仓库里现在有了） | 每日 02:40 的备份入口以前只在服务器上，仓库里没有 | 见下面「systemd 单元安装」 |
| 3 | 装上 logrotate 规则 | PM2 的 out/err 原来从不轮转 | 见下面「logrotate 安装」 |
| 4 | 确认旧的扁平目录还要不要留 | 迁移后 `DEPLOY_PATH/src` 等旧文件是**历史遗留**，不再被使用 | 确认新版本稳定运行几天后：`rm -rf src dist scripts docs package.json ecosystem.config.cjs`（**先备份**） |

> ⚠️ 第 4 步是**唯一有风险**的一步：`DEPLOY_PATH/node_modules` 也要一起清，
> 因为新结构里每个版本有**自己的** node_modules（回滚时依赖也跟着回滚，
> 不会出现"代码回滚了、依赖还是新的"这种最难查的组合）。

### systemd 单元安装

> ⚠️ **装之前必须核对 `DEPLOY_PATH` 与单元里的 `WorkingDirectory`**（第 85 轮补）
>
> 单元文件里的 `WorkingDirectory=/home/app/universal-shop-v1.2.0/current` 是**写死**的，
> 和 `deploy.env` 里的 `DEPLOY_PATH` **没有任何自动关联** ——
> 换部署路径时单元会静默指向一个不存在的目录：
> 备份"成功"了其实什么也没备，巡检"跑过了"其实根本没跑。
>
> 三个单元第 85 轮起都加了 `ExecStartPre` 显式校验目录存在，缺失时**明确失败并说明原因**
> （没用 `ConditionPathExists` —— 它的语义是"静默跳过"，
> 运维会以为单元还在正常跑，这比报错更糟）。
>
> 核对方法：
>
> ```bash
> # deploy.env 里的部署路径
> grep '^DEPLOY_PATH=' deploy.env
>
> # 单元里写死的路径（应等于 DEPLOY_PATH/current）
> grep -H '^WorkingDirectory=' deploy/systemd/*.service
> ```
>
> 不一致时改单元文件里的 `WorkingDirectory=` 与 `ExecStartPre=` 两处路径，
> 或者用下面第 2 步的 sed 批量替换。

```bash
cd /home/app/universal-shop-v1.2.0/current

# 1. 备份单元 + 凭据文件
cp deploy/systemd/universal-shop-backup.{service,timer} /etc/systemd/system/
mkdir -p /etc/universal-shop
# 凭据（可选；没有就跳过 OSS 上传，备份仍然成功）
printf 'OSS_ACCESS_KEY_ID=xxx\nOSS_ACCESS_KEY_SECRET=yyy\nOSS_BUCKET=my-bucket\nOSS_ENDPOINT=oss-cn-hangzhou.aliyuncs.com\nOSS_PREFIX=universal-shop\n' \
  > /etc/universal-shop/backup.env
chmod 600 /etc/universal-shop/backup.env

# 2. 另外两个单元的 WorkingDirectory 改成 .../current
#    （仓库里的单元第 85 轮起已经是 .../current 了；这条 sed 是给
#     **已经装过旧版单元**的服务器用的 —— 装之前先 grep 看一眼现状）
sed -i 's#WorkingDirectory=/home/app/universal-shop-v1.2.0$#WorkingDirectory=/home/app/universal-shop-v1.2.0/current#' \
  /etc/systemd/system/universal-shop-health-check.service \
  /etc/systemd/system/universal-shop-restore-drill.service

# 3. 生效
systemctl daemon-reload
systemctl enable --now universal-shop-backup.timer
systemctl enable --now universal-shop-health-check.timer
systemctl enable --now universal-shop-restore-drill.timer
systemctl list-timers | grep universal-shop
```

> 巡检现在会检查 `universal-shop-backup.timer` 是否 active ——
> 备份入口本身挂了，巡检会报红。

### logrotate 安装

```bash
cp deploy/logrotate/universal-shop /etc/logrotate.d/universal-shop
logrotate -d /etc/logrotate.d/universal-shop   # 干跑，检查配置
logrotate -f /etc/logrotate.d/universal-shop   # 立刻轮转一次验证
```

> 用 `copytruncate`：应用一直持有日志文件的 fd，
> 单纯 rename 的话新日志会继续写进被改名的老文件（看着轮转了其实没轮转）。
