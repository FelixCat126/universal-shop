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

部署脚本通过 `/usr/local/bin` 命中 Node 22；PM2 的 universal-shop
也显式绑定 `/usr/local/bin/node`，所以 `scripts/check-runtime-compat.mjs`
检查的运行时与实际服务进程一致。

回滚只需：

```bash
pm2 restart universal-shop --interpreter /usr/bin/node --update-env
pm2 save
# 如依赖已装 sharp 0.35，还必须先把 package.json / package-lock.json
# 回滚到 sharp 0.33.5 并重新安装，否则 Node 18 不支持 sharp 0.35。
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
| `universal-shop-health-check.timer` | **每日 09:10** | 巡检：服务存活 / 备份新鲜度 / 演练结果 / 5xx / 崩溃重启 | `logs/health-check.json` + journal |

**为什么要有后两个**：有备份 ≠ 备份能恢复；巡检红了要有人知道。
`restore-drill` 只碰临时库（`restore_drill_<时间戳>`），比完自动删，生产库全程只读。

### 手动跑

```bash
cd /home/app/universal-shop-v1.2.0

# 巡检（服务器上直接跑，会自动读 .env）
node scripts/production-health-check.mjs

# 恢复演练
bash scripts/db/restore-drill.sh

# 数据不变量（只读）
node scripts/check-data-invariants.mjs --allow-production
# 退出码：0=全过  1=有数据违规  2=环境不对  3=查询失败（查不了，不是数据坏）
```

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

### 部署时发生了什么

1. 部署前 PG 快照（**默认开启**，`DEPLOY_PG_BACKUP=0` 才关）
2. 代码铺进 `releases/<时间戳>-<commit>/`（**不再覆盖**部署根目录）
3. `npm ci --omit=dev` 严格按 lock 装依赖；依赖没变就从上一版硬链接复用（不重装）
4. 业务表 sync + 补丁
5. `current` 软链切到新版本 → PM2 reload（零停机）
6. **健康检查**：`/api/health` 探不通 → **判部署失败** → 自动切回上一版 → 非零退出

### 自动回滚

健康检查失败或数据库准备失败时，脚本会自己：

1. 把 `current` 切回上一个版本
2. 用上一版的 `ecosystem.config.cjs` 重载 PM2
3. 以**非零退出码**结束（CI/人工都能看到失败）

所以"部署失败"现在的含义是明确的：**服务仍在跑上一个可用版本**。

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
