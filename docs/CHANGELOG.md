# 📋 Universal Shop 更新日志

## 版本号口径（先看这段，别被 package.json 绕晕）

- **发布版本以本文件（CHANGELOG）为准**：最新条目是 **v1.5**。
- `package.json` 里的 `"version": "1.2.0"` 是**历史遗留**（从 v1.3 起就没再跟过），
  **不代表当前发布版本**。它只是 `package.json` 里一个没人维护的字段，
  而 npm 的发布版本号应该由发布流程从 CHANGELOG 取。
  （本轮没有改 `package.json` —— 改它会影响 `package-lock.json` 与已发布的包名，
  属于另一件事，见下方 v1.5 的「已知遗留」。）
- **产物名**已经跟 CHANGELOG 对齐了：打包产物是
  `universal-shop-v<package.json 版本>-<commit sha>.tar.gz`，
  例如 `universal-shop-v1.2.0-b847470.tar.gz`。
  目录里的版本号仍然来自 `package.json`（1.2.0），**sha 才是区分"哪一次部署"的依据**。

## 2026 年更新记录

### v1.5 — 运维安全与文档校准（2026-12）

> 这一版没有业务功能改动，改的是**发布过程本身**：以前"部署成功"和"服务可用"
> 是两回事，现在它们必须同时成立。

#### 安全修复（第 84 轮）

- **操作日志不再落明文凭据**：`operation_logs.new_data` 以前会把请求里的
  密码/令牌原样写进库（生产已确认 2 条，保留期 730 天）。现在
  `src/server/utils/auditData.js` 递归脱敏；4 条"回显凭据"的路由只记摘要；
  写入前按口径截断（含数组字段或 > 8KB），`SNAPSHOT_MODELS` 补上 product。
  回归：`tests/api/auditCredentialLeak.test.js`（AC-1~AC-10）。
- **手机号枚举 oracle 关闭**：找回密码那条路以前会区分"号码存在/不存在"，
  可以拿来枚举注册用户。现在返回**恒定形状**（不查库），用户名一律掩码。
- **合作方地址长度校验**补齐，并加了错误翻译层（不再把内部报错原样抛给前端）；
  fuzz 用例补上合作方令牌。
- **`INIT_SECRET` 改用常量时间比较**（`src/server/utils/secretCompare.js`），
  消除逐字节比较带来的时序差。
- **验证码密钥生产必须显式配置**：`CAPTCHA_SECRET` 没配 / 用了占位值 /
  短于 32 字符时，**生产直接启动失败**，不再拿源码里公开的占位密钥凑合。
- **不再预置明文弱口令**：`npm run seed` 以前会把管理员密码写成 `admin/123456`
  （仓库里长期带着这组默认口令，弱口令扫描每轮都红）。现在改为随机生成
  （或用 `LOCAL_ADMIN_PASSWORD` 指定），回归 `tests/api/noDefaultAdminPassword.test.js`。

#### 部署（行为变更，运维必读）

- **健康检查失败 = 部署失败**：`scripts/deploy-on-server.sh` 第 9 步以前是
  "best-effort"，5 次 curl 失败只打印一个 ⚠️，脚本照样退出 0 ——
  CI 和人工都以为部署成功了，服务其实是 502。现在探不通就**非零退出**，
  并**自动回切到上一个版本**。
- **版本目录 + 自动回滚**：代码不再 `rsync --delete` 覆盖部署目录，
  改为 `releases/<时间戳>-<commit>/` + `current` 软链，保留最近 5 个版本。
  共享数据（`.env` / `database/` / `public/uploads/` / `logs/` / `ssl/`）
  **仍留在部署根目录**并在每个版本里软链过去 —— 老的扁平目录结构可以平滑迁过来。
  回滚步骤见 `deploy/RUNTIME.md`。
- **部署前快照默认开启**（`DEPLOY_PG_BACKUP` 默认 1；以前默认 0，
  生产上"看起来有备份流程"，其实一次快照都没落过）。
- **`npm install` → `npm ci`**：打包侧和服务器侧都改成 `npm ci`，
  严格按 `package-lock.json` 装、不改写 lock；lock 与 package.json 不一致时直接失败。
- **打包前检查工作树是否干净**：不干净就**中止打包**并打印改动摘要
  （救急可用 `DEPLOY_ALLOW_DIRTY=1`，产物里会记下这是脏包）。
  产物名带上 commit sha。

#### 巡检（`scripts/production-health-check.mjs`）

- 新增：巡检结果**自身过期**判定（> 36h 报红）、**磁盘使用率**（> 80% 黄灯 / > 90% 红灯）、
  **异地备份标记**（备份脚本上传成功后写标记文件，没有标记即红）、**数据不变量**
  （调 `scripts/check-data-invariants.mjs`）、**遗留临时文件**、**备份目录空壳文件**、
  **部署前快照非空**、**备份定时器是否 active**、**日志目录大小**。
- **脚本自己出错时也要落一份"失败"结果** —— 以前只 `process.exitCode = 2` 不写文件，
  旧的"全绿"结果留在原地，管理端首页一直显示正常。

#### 运维基建

- 补上 `deploy/systemd/universal-shop-backup.{service,timer}`（每日 02:40 备份的入口，
  以前只在服务器上、仓库里没有）；凭据走 `EnvironmentFile=`。
- 新增 `deploy/logrotate/universal-shop`：PM2 的 `out.log` / `err.log`
  以前**从不轮转**，跑几个月能把磁盘吃满。
- 新增 `docker-compose.yml` 的 **test profile Redis**，以及 `scripts/docs/gen-test-counts.mjs`
  （测试用例数自动生成，避免文档数字再次漂移）。

#### 测试

- 共享状态层的 Redis 契约用例**不再静默跳过**：探测不到 Redis 直接判失败
  （守的是"内存版与 Redis 版契约不一致 → 生产 500"这个已发生过的缺陷）。
- 覆盖率门禁改为校验**真正生效**的 `vitest.coverage.config.js`
  （以前校验的是没人用的那份 `vitest.config.js`，等于没校验）。

#### 已知遗留

- `package.json` 的 `version` 仍是 `1.2.0`（见上方「版本号口径」）；
  改名会牵动 `package-lock.json` 与已发布包名，需要单独一次发布流程决策。

### v1.4 — 测试覆盖里程碑（2026-05）

#### 后端业务覆盖（≈ 220 用例）
- P0 测试基建：扩展 `TestDataFactory`/`TestHelpers`，新增 `seedTestBaseline`（SystemConfig / 分类 / 行政区划）。
- P1 用户面 67 用例：注册 / 登录 / 资料 / 商品目录 / 购物车（含匿名 Session-ID）/ 地址 / 下单 / 支付 / 查询 / 积分。
- P2 合作方面 31 用例：登录、Catalog（MOQ + 折扣边界）、下单、支付确认、地址 CRUD、订单查询。
- P3 Admin 面 71 用例：登录 / 商品 / 分类 / 订单 / 用户 / 合作方 / 管理员 / 系统配置 / 统计 / 导出。
- P4 跨端 18 用例：3 角色 × 4 关键端点权限矩阵 + 10 条跨端集成（用户禁用、汇率热更新、AuditLog 落库、OperationLog 危险操作）。
- P5 安全 15 用例：限流真触发（mini-app + `X-Forwarded-For`）、CSP/HSTS/COOP 头巡检、AuditLog（admin/partner/user/订单）。
- P6 接口补遗 17 用例：行政区划 5 GET、用户公开/资料接口、`/system-config/public`、匿名购物车完整流程、库存检查/调整/恢复、合作方订单导出、上传鉴权。

#### 前端 Vue 组件级测试（39 用例）
- 工具：`phoneValidation` / `passwordPolicy` / `exchangeRatesDisplay` / `orderBillingDisplay`。
- Pinia Store：`cart`（计算属性、游客/登录路径、合并、清空）。
- 组件：`NotFound.vue`（多语言切换 + 路由跳转）、`CountrySelector.vue`（emit/disabled/error）。
- 独立 `vitest.vue.config.js`（happy-dom），不连数据库。

#### 同步修复的真实 bug
- `Product` 缺 `name_th` 字段 → catalog 关键词搜索 500
- `referral_code` 空字符串触发 Joi `must be a string`
- `/api/admin/orders/export` 被 `/orders/:id` 抢先匹配
- `logOperation` 仅拦截 `res.json`，xlsx 导出（`res.send(buffer)`）漏审计 → 同时拦截 `res.send`
- 合作方默认地址并发死锁 → 单条原子 `UPDATE` + 重试
- 管理员登录失败完全无审计 → 新增 `AuditLog.logAdmin('admin.login.fail')`

### v1.3 — PostgreSQL 切换 + 安全强化（2026-05）

- 数据库：SQLite → PostgreSQL 16（Docker Compose）；删除全部 SQLite 兼容代码与历史补丁脚本。
- 并发：库存超卖 / 默认地址 / 支付幂等 全部走原子 UPDATE + 死锁重试。
- 限流：`globalLimiter` / `loginLimiter` / `writeLimiter` / `enumerationLimiter`（测试环境自动 no-op）。
- 验证码：自包含 token，`loginGuard` 阈值后强制 captcha；登录请求与登录失败均落 `audit_logs`。
- Helmet：production 模式 CSP + HSTS + Permissions-Policy；写权限严守（products 写仅 admin、avatar 仅本人）。
- 上传：MIME + magic byte 双校验（`file-type`）。
- 部署：`scripts/deploy-on-server.sh` 加迁移闸 / `pg_dump` 备份 / `compose.prod.pg.yml`。

## 2024年更新记录

### 🔧 系统全面优化与修复 (v1.2)
**日期**: 2024年12月

#### 🆕 **核心功能完善**
- ✅ **推荐码系统完全修复**
  - 修复游客下单时推荐码无法写入注册信息的问题
  - 统一游客自动注册与正常注册的业务逻辑，消除代码重复
  - 推荐码支持自由填写，无需验证系统中是否存在
  - 修复用户注册时 `normalizedReferralCode` 未定义导致的500错误

- ✅ **订单地址系统全面优化**
  - 为订单表添加 `province`, `city`, `district`, `postal_code` 字段
  - 登录用户下单自动从地址表获取完整地址信息
  - 修复 `delivery_address` 字段缺少邮编的问题（登录用户和游客用户）
  - 优化地址信息组装逻辑，确保数据完整性

- ✅ **购物车多商品支持**
  - 修复购物车表错误的 `UNIQUE` 约束导致无法添加多种商品的问题
  - 重构购物车数据库约束，只保留 `user_id` + `product_id` 的复合唯一索引
  - 支持同一用户添加多种不同商品到购物车

- ✅ **订单状态国际化**
  - 订单导出功能支持三语言格式（泰文（中文、英文））
  - 完善管理后台导出功能的本地化支持

#### 🔧 **系统架构优化**
- ✅ **数据库智能管理**
  - 实现开箱即用的数据库初始化系统
  - 智能检测和修复错误的数据库约束
  - 修改 `sequelize.sync()` 策略，避免 `alter: true` 导致的约束错误
  - 购物车表约束自动检测修复，确保系统稳定性

- ✅ **开发体验提升**
  - 配置 Nodemon 实现服务器代码热重载
  - 创建 `nodemon.json` 配置文件，优化开发环境
  - 修改 `dev:server` 脚本支持自动重启
  - 热重载配置不影响生产环境部署

- ✅ **API路由优化**
  - 修复 `/api/health` 健康检查端点的路由顺序问题
  - 确保健康检查在404处理之前正确响应
  - 优化API错误处理和日志记录

#### 🧹 **代码质量提升**
- ✅ **业务逻辑统一**
  - 重构用户注册相关代码，创建统一的 `_createUserCore` 方法
  - `autoRegister` 和 `register` 复用核心注册逻辑
  - 新增 `createUserForOrder` 专用于订单创建时的用户注册
  - 消除代码重复，提高可维护性

- ✅ **调试信息清理**
  - 移除所有临时调试 `console.log` 语句
  - 清理地址表单重置和区域变更的调试输出
  - 保留必要的系统日志（数据库连接、服务启动等）
  - 代码整洁性大幅提升

#### 📋 **技术实现细节**
- **前端文件变更**:
  - `src/portal/views/cart/Checkout.vue`: 优化订单提交逻辑和地址组装
  - `src/portal/views/Profile.vue`: 清理地址管理调试信息

- **后端文件变更**:
  - `src/server/controllers/orderController.js`: 完善订单创建和地址处理逻辑
  - `src/server/controllers/userController.js`: 统一用户注册业务逻辑
  - `src/server/controllers/exportController.js`: 添加三语言订单状态支持
  - `src/server/models/Order.js`: 添加地址相关字段
  - `src/server/app.js`: 优化数据库同步策略和API路由
  - `src/server/seeds/index.js`: 实现智能数据库同步和约束修复

- **配置文件变更**:
  - `package.json`: 修改开发脚本支持热重载
  - `nodemon.json`: 新增热重载配置文件

#### 🎯 **修复问题列表**
1. ❌ ➜ ✅ 游客下单推荐码无法写入用户信息
2. ❌ ➜ ✅ 用户注册时 `normalizedReferralCode is not defined` 错误
3. ❌ ➜ ✅ 管理端订单加载失败
4. ❌ ➜ ✅ 数据库同步验证错误导致启动失败
5. ❌ ➜ ✅ 登录用户下单省市区邮编字段未填充
6. ❌ ➜ ✅ 购物车添加第二种商品时约束错误
7. ❌ ➜ ✅ 订单 `delivery_address` 缺少邮编信息
8. ❌ ➜ ✅ 开发环境不支持热重载

#### 🚀 **性能与稳定性**
- 系统启动更加稳定，数据库初始化完全自动化
- 开发效率显著提升，支持代码热重载
- 购物车功能完全正常，支持多商品操作
- 订单系统健壮性大幅提升，地址信息完整准确
- 推荐码系统功能完善，支持业务推广需求

### 🎁 推荐码结算功能
**日期**: 2024-01-XX

#### 🆕 **新功能实现**
- ✅ **结算页面推荐码输入**
  - 在非登录用户结算页面添加推荐码填写字段（可选）
  - 支持多语言界面显示和提示文本
  - 用户友好的UI设计，明确标注可选性质

- ✅ **自动注册推荐码支持**
  - 更新订单控制器接收推荐码参数
  - 修改自动注册逻辑，支持推荐码传递和保存
  - 确保推荐码正确关联到新创建的用户账户

- ✅ **国际化支持**
  - 添加推荐码相关的中文、英文、泰文翻译
  - 包括字段标签、占位符、提示信息等完整翻译

#### 📋 **技术实现**
- 前端：`src/portal/views/cart/Checkout.vue` 添加推荐码输入字段
- 后端：`src/server/controllers/orderController.js` 支持推荐码传递
- 后端：`src/server/controllers/userController.js` 自动注册支持推荐码
- 国际化：更新 `zh-CN.js`、`en-US.js`、`th-TH.js` 翻译文件

#### 🐛 **问题修复**
- ✅ **手机号显示优化**
  - 修复登录用户地址选择页面手机号缺少国家区号的显示问题
  - 确保订单创建时正确存储完整手机号（含区号）
  - 优化游客用户自动注册时地址创建的国家区号解析

- ✅ **手机号验证逻辑修复**
  - 修复非登录用户订单提交时手机号长度验证错误
  - 更新验证规则：中国/泰国不少于11位，马来西亚不少于9位
  - 统一所有相关模块的手机号验证逻辑（订单、用户、地址）
  - 正确解析和验证包含国家区号的完整手机号

- ✅ **管理员登录修复**
  - 修复管理员登录问题，确保超级管理员密码始终为123456
  - 更新种子系统，每次运行时强制重置admin密码为123456
  - 保证系统初始化后管理员账户始终可用

- ✅ **管理端国际化修复**
  - 修复英文环境下登录错误提示仍显示中文的问题
  - 统一使用前端国际化文本，不依赖后端返回的中文消息
  - 确保所有错误提示和表单验证消息正确国际化

### 🚀 开箱即用部署优化
**日期**: 2024-01-XX

#### 主要改进
- ✅ **数据库自动初始化**
  - 修改 `sequelize.sync({ alter: true })` 确保表结构自动创建和更新
  - 新安装时自动创建所有必要的数据库表

- ✅ **数据种子系统**
  - 创建 `src/server/seeds/` 目录和完整的种子系统
  - 自动创建默认管理员账户 (admin/123456)
  - 导出并固化完整泰国行政区数据 (8437条记录：77省份+920市区+7440子区)
  - 分批导入机制，避免内存问题
  - 支持 `npm run setup` 和 `npm run seed` 命令

- ✅ **项目文件清理**
  - 移除不必要的临时脚本和迁移文件
  - 清理 migrations 目录
  - 统一使用数据种子系统

#### 技术实现
- 🔧 **DataSeeder 类**：统一管理所有初始化数据
- 📁 **种子文件结构**：`seeds/index.js` + `seeds/thailandRegions.js`
- 🎯 **开箱即用**：`npm install` → `npm run setup` → `npm run dev`

### 🌍 国际化功能优化
**日期**: 2024-01-XX

#### 主要功能
- ✅ **泰国地址三级联动选择器**
  - 新增省市区三级联动地址选择功能
  - 支持泰语/英语双语显示
  - 自动填入邮编功能
  - 数据库存储77个省份、920个市区、7440个子区

- ✅ **管理端用户地址查看**
  - 管理端用户详情页新增地址信息显示
  - 支持查看用户所有收货地址
  - 显示地址类型、默认地址标识
  - 完整的国际化支持（中英泰三语）

- ✅ **用户管理界面优化**
  - 用户列表页显示推荐人信息
  - 用户详情页显示推荐人（不显示用户自己的推荐码）
  - 统一下拉菜单高度
  - 移除重复的邮编输入字段

#### 技术改进
- 🔧 **后端API增强**
  - 新增 `/api/administrative-regions/*` 行政区域API
  - 新增 `/api/admin/users/:userId/addresses` 管理员查看用户地址API
  - 优化用户注册时推荐码处理逻辑

- 🎨 **前端组件**
  - 新增 `ThailandAddressSelector` 三级联动组件
  - 新增 `CountryFlag` 国旗显示组件
  - 优化 `CountrySelector` 组件样式

- 🗄️ **数据库结构**
  - 新增 `administrative_regions` 表
  - 完善地址表 `addresses` 的邮编字段

#### 国际化完善
- 🇨🇳 中文：完整支持
- 🇺🇸 英文：完整支持  
- 🇹🇭 泰语：新增地址相关翻译，修复管理端国际化问题

#### 文件清理
- 🧹 清理临时文档和脚本文件
- 📁 统一更新日志到 `docs/CHANGELOG.md`

---

## 📝 更新说明

### 如何记录新的更新

当进行新的功能开发或修复时，请在此文件中添加相应的记录：

```markdown
### 🚀 [功能名称]
**日期**: YYYY-MM-DD

#### 主要变更
- ✅ 功能A：描述
- 🔧 修复B：描述
- 🎨 优化C：描述

#### 技术细节
- 修改的文件列表
- 新增的API接口
- 数据库变更

#### 影响范围
- 前端页面影响
- 后端API影响
- 数据库影响
```

### 更新类型图标说明

- ✅ 新功能
- 🔧 修复/改进
- 🎨 UI/样式优化
- 🗄️ 数据库变更
- 🌍 国际化
- 🧹 清理/重构
- 📝 文档更新
- 🚀 性能优化
- 🔒 安全更新

---

**📌 注意**: 此文件应持续更新，记录所有重要的功能变更和修复。
