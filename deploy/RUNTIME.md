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
