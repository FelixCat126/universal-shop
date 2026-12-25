# Universal Shop 系统架构文档

## 1. 项目概述

Universal Shop 是一个轻量化的全栈电商系统，采用现代化的前后端分离架构，支持多语言（中文/英语/泰语），专为快速部署和易于维护而设计。

### 1.1 核心特性
- 🚀 **快速部署**: 支持一键安装和部署
- 🌐 **多语言支持**: 内置中文/英语/泰语三种语言
- 📱 **响应式设计**: 移动优先的用户界面
- 🔐 **完善的权限系统**: 多角色管理员权限控制
- 🛡️ **安全可靠**: HTTPS支持、JWT认证、密码加密
- ☁️ **云部署优化**: 特别适配阿里云等云服务器

### 1.2 技术栈概览

| 层级 | 技术栈 | 说明 |
|------|--------|------|
| 前端框架 | Vue 3 + Vite | 三独立 SPA：portal / admin / partner |
| UI 组件库 | Element Plus + Tailwind CSS | Admin 用 Element，Portal 用 Tailwind |
| 状态管理 | Pinia | Vue 3 官方推荐 |
| 国际化 | vue-i18n | zh-CN / en-US / th-TH |
| 后端框架 | Node.js (≥20.9，生产用 22 LTS) + Express 4 | 单进程单 app，PM2 守护 |
| ORM 框架 | Sequelize 6 | 行级原子 UPDATE + 死锁重试 |
| 数据库 | **PostgreSQL 16** | MVCC 真并发；Docker Compose 一键起 |
| 认证方式 | JWT（user/admin/partner 独立 secret） | 无状态 |
| 安全栈 | Helmet + express-rate-limit + LRU 缓存 + 自包含验证码 | 详见 `security-and-edge-defense.md` |
| 文件存储 | 本地（multer + magic-byte 校验） | 头像 + 商品图 + 系统配置图 |
| 测试 | Vitest + Supertest + @vue/test-utils + happy-dom + Playwright | 用例数见 §7 的测试矩阵（自动生成，勿手抄） |

## 2. 系统架构

### 2.1 整体架构图

```
┌─────────────────────────────────────────────────────────────┐
│                    Universal Shop 系统架构                    │
├─────────────────────────────────────────────────────────────┤
│  客户端层 (Client Layer)                                      │
│  ┌─────────────────┐  ┌─────────────────┐                   │
│  │   用户门户        │  │   管理后台        │                   │
│  │  (Portal)        │  │   (Admin)       │                   │
│  │  Vue 3 + Vite   │  │  Vue 3 + Vite   │                   │
│  └─────────────────┘  └─────────────────┘                   │
├─────────────────────────────────────────────────────────────┤
│  网络层 (Network Layer)                                       │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │             HTTP/HTTPS + CORS                           │ │
│  └─────────────────────────────────────────────────────────┘ │
├─────────────────────────────────────────────────────────────┤
│  服务层 (Service Layer)                                       │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │                Express.js 服务器                         │ │
│  │  ┌─────────────┐ ┌─────────────┐ ┌─────────────┐      │ │
│  │  │   路由层     │ │  中间件层    │ │  控制器层    │      │ │
│  │  │  (Routes)   │ │ (Middleware)│ │(Controllers)│      │ │
│  │  └─────────────┘ └─────────────┘ └─────────────┘      │ │
│  └─────────────────────────────────────────────────────────┘ │
├─────────────────────────────────────────────────────────────┤
│  业务逻辑层 (Business Layer)                                  │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │                   Sequelize ORM                        │ │
│  │  ┌─────────────┐ ┌─────────────┐ ┌─────────────┐      │ │
│  │  │   用户模块   │ │   商品模块   │ │   订单模块   │      │ │
│  │  │   (User)    │ │  (Product)  │ │   (Order)   │      │ │
│  │  └─────────────┘ └─────────────┘ └─────────────┘      │ │
│  └─────────────────────────────────────────────────────────┘ │
├─────────────────────────────────────────────────────────────┤
│  数据持久层 (Data Layer)                                      │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │                    PostgreSQL 16                        │ │
│  │  users / products / orders / partners / partner_orders  │ │
│  │  audit_logs / operation_logs / system_config / ...      │ │
│  └─────────────────────────────────────────────────────────┘ │
├─────────────────────────────────────────────────────────────┤
│  文件存储层 (Storage Layer)                                   │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │                   本地文件系统                           │ │
│  │  ┌─────────────┐ ┌─────────────┐ ┌─────────────┐      │ │
│  │  │   商品图片   │ │   用户头像   │ │   系统文件   │      │ │
│  │  │   上传目录   │ │   上传目录   │ │   备份目录   │      │ │
│  │  └─────────────┘ └─────────────┘ └─────────────┘      │ │
│  └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

### 2.2 模块化架构

#### 2.2.1 前端架构 (Vue 3)

```
src/
├── portal/                 # 用户门户端
│   ├── components/         # 可复用组件
│   ├── views/              # 页面组件
│   │   ├── Home.vue        # 首页
│   │   ├── product/        # 商品相关页面
│   │   ├── cart/           # 购物车相关页面
│   │   ├── order/          # 订单相关页面
│   │   └── user/           # 用户相关页面
│   ├── router/             # 路由配置
│   ├── stores/             # Pinia状态管理
│   ├── api/                # API接口封装
│   └── utils/              # 工具函数
├── admin/                  # 管理后台端
│   ├── components/         # 管理后台组件
│   ├── views/              # 管理页面
│   │   ├── Dashboard.vue   # 数据统计页面
│   │   ├── Products.vue    # 商品管理
│   │   ├── Orders.vue      # 订单管理
│   │   ├── Users.vue       # 用户管理
│   │   └── SystemConfig.vue # 系统配置
│   ├── router/             # 管理后台路由
│   └── stores/             # 管理员状态管理
└── config/                 # 配置管理
```

#### 2.2.2 后端架构 (Node.js + Express)

```
src/server/
├── config/                 # 配置文件
│   └── database.js         # 数据库配置
├── models/                 # 数据模型
│   ├── User.js             # 用户模型
│   ├── Product.js          # 商品模型
│   ├── Order.js            # 订单模型
│   ├── OrderItem.js        # 订单项模型
│   ├── Cart.js             # 购物车模型
│   ├── Address.js          # 地址模型
│   ├── Administrator.js    # 管理员模型
│   ├── OperationLog.js     # 操作日志模型
│   └── SystemConfig.js     # 系统配置模型
├── controllers/            # 控制器
│   ├── userController.js   # 用户业务逻辑
│   ├── productController.js# 商品业务逻辑
│   ├── orderController.js  # 订单业务逻辑
│   ├── cartController.js   # 购物车业务逻辑
│   └── ...                 # 其他控制器
├── routes/                 # 路由定义
│   ├── userRoutes.js       # 用户路由
│   ├── productRoutes.js    # 商品路由
│   ├── orderRoutes.js      # 订单路由
│   └── ...                 # 其他路由
├── middlewares/            # 中间件
│   ├── auth.js             # 认证中间件
│   └── adminAuth.js        # 管理员认证中间件
└── utils/                  # 工具函数
```

## 3. 核心模块设计

### 3.1 认证授权模块

#### 3.1.1 用户认证
- **认证方式**: JWT (JSON Web Token)
- **存储位置**: localStorage (前端) + 内存 (服务端验证)
- **过期时间**: 7天（可配置）
- **密码加密**: bcrypt (10轮加盐)

#### 3.1.2 管理员权限系统
- **角色分级**:
  - `super_admin`: 超级管理员（全部权限）
  - `admin`: 管理员（除操作日志外的所有权限）
  - `operator`: 操作员（基本功能权限）

- **权限控制**:
  - 前端：路由守卫 + 组件级权限控制
  - 后端：中间件验证 + 接口级权限检查

### 3.2 数据模型设计

#### 3.2.1 核心实体关系图

```
用户 (User)
├── 一对多 → 订单 (Order)
├── 一对多 → 购物车项 (Cart)
├── 一对多 → 收货地址 (Address)
└── 关联字段：推荐码系统

商品 (Product)
├── 一对多 → 购物车项 (Cart)
├── 一对多 → 订单项 (OrderItem)
└── 属性：分类、价格、库存、折扣

订单 (Order)
├── 多对一 → 用户 (User)
├── 一对多 → 订单项 (OrderItem)
└── 状态：pending → paid → shipped → delivered

管理员 (Administrator)
├── 角色：super_admin / admin / operator
├── 权限：基于角色的访问控制
└── 操作日志：记录所有管理操作
```

### 3.3 API接口设计

#### 3.3.1 RESTful API 规范

| 模块 | 端点前缀 | 说明 |
|------|----------|------|
| 用户认证/资料 | `/api/users` | 注册/登录/资料/积分/手机号校验/推荐码校验 |
| 商品/分类 | `/api/products` `/api/product-categories` | 公开列表、admin 写 |
| 购物车 | `/api/cart` | 用户/匿名（Session-ID）共用 |
| 订单 | `/api/orders` | 创建（含游客）/确认在线支付/查询 |
| 地址 | `/api/addresses` | 用户地址 CRUD + 默认切换 |
| 行政区划 | `/api/administrative-regions` | 省/区/子区/邮编 |
| 合作方门户 | `/api/partner` | 登录/Catalog/下单/支付/地址/订单 |
| 上传 | `/api/upload` | avatar / product-image（admin 写） |
| 管理后台 | `/api/admin` | 用户/订单/合作方/管理员/分类/操作日志 |
| 导出 | `/api/admin/export` | xlsx 用户/订单/合作方订单 |
| 统计 | `/api/admin/statistics` | overview / 趋势 / comprehensive |
| 系统配置 | `/api/system-config` | 公开 + 超管 |
| 安全 | `/api/security` | 自包含验证码 |

#### 3.3.2 响应格式统一

```json
{
  "success": true,
  "message": "操作成功",
  "data": { ... },
  "pagination": {
    "page": 1,
    "pageSize": 20,
    "total": 100
  }
}
```

## 4. 部署架构

### 4.1 部署模式

#### 4.1.1 单机部署（推荐）
```
┌─────────────────────────────────────┐
│           Linux 服务器              │
├─────────────────────────────────────┤
│  ┌─────────────────────────────────┐│
│  │      Express.js 服务器          ││
│  │                                 ││
│  │  ┌─────────────┐ ┌─────────────┐││
│  │  │   静态文件   │ │  API 接口   │││
│  │  │   服务       │ │    服务     │││
│  │  │             │ │             │││
│  │  │  Portal +   │ │   REST API  │││
│  │  │   Admin     │ │             │││
│  │  └─────────────┘ └─────────────┘││
│  └─────────────────────────────────┘│
│                                     │
│  ┌─────────────────────────────────┐│
│  │     PostgreSQL 16（独立进程）   ││
│  │     compose.prod.pg.yml 起      ││
│  └─────────────────────────────────┘│
│                                     │
│  ┌─────────────────────────────────┐│
│  │         文件存储                ││
│  │    (uploads/ 目录)              ││
│  └─────────────────────────────────┘│
└─────────────────────────────────────┘
```

#### 4.1.2 HTTPS安全部署
- **SSL证书**: 自动生成自签名证书
- **端口配置**: 
  - HTTP: 3000 (重定向到HTTPS)
  - HTTPS: 3443
- **安全头**: Helmet.js提供安全防护
- **CORS配置**: 支持跨域请求

### 4.2 环境配置管理

#### 4.2.1 配置文件层级
```
环境变量(.env) → 配置文件(config/) → 默认值
```

#### 4.2.2 核心配置项
- **应用配置**: 端口、环境、应用名称
- **数据库配置**: `DATABASE_URL` / `DATABASE_URL_TEST` / `PG_POOL_*` / `PG_SSL`  
- **JWT配置**: 密钥、过期时间
- **文件上传**: 路径、大小限制、文件类型
- **系统配置**: 语言、货币、免邮费阈值

## 5. 性能与优化

### 5.1 前端优化
- **代码分割**: Vue Router懒加载
- **静态资源**: 版本化文件名 + 缓存策略
- **构建优化**: Vite生产模式优化
- **图片优化**: 支持WebP格式

### 5.2 后端优化
- **数据库索引**: 关键字段建立索引
- **查询优化**: 分页查询、条件筛选
- **缓存策略**: 静态资源缓存
- **压缩传输**: gzip压缩
- **智能数据库管理**:
  - 开箱即用的数据库初始化系统
  - 自动检测和修复错误的数据库约束
  - 智能同步策略，避免 `alter: true` 导致的问题
  - 约束冲突自动解决机制

### 5.3 部署优化
- **进程管理**: 支持后台运行
- **日志管理**: 结构化日志输出
- **健康检查**: `/api/health`端点
- **监控统计**: 操作日志记录

### 5.4 开发体验优化
- **热重载支持**: 
  - 集成 Nodemon 实现服务器代码自动重启
  - `nodemon.json` 配置文件优化监控策略
  - 只监控 `src/server` 目录，忽略不必要文件
- **开发环境配置**:
  - `npm run dev:server` 支持热重载
  - 开发配置不影响生产环境部署
  - 延迟重启机制避免频繁重启
- **代码质量保证**:
  - 统一业务逻辑，减少代码重复
  - 临时调试信息自动清理
  - 完善的错误处理机制

## 6. 安全架构

### 6.1 认证安全
- **密码策略**: bcrypt + `assertPasswordPolicy`（≥8 位 + 字母 + 数字）
- **JWT 安全**: user / admin / partner 三套独立 secret + 失活检测
- **登录守卫**: `loginGuard` 失败次数过阈值 → 强制 `/api/security/captcha` 自包含验证码

### 6.2 限流与边界
- `globalLimiter` 600/min · `loginLimiter` 10/15min · `writeLimiter` 60/min · `enumerationLimiter` 30/min
- 测试环境 `RATE_LIMIT_DISABLED=1` 自动 no-op

### 6.3 数据安全
- **输入验证**: Joi `validate` 中间件统一拦截 body / query / params
- **SQL 注入防护**: 全部走 Sequelize 参数化
- **XSS / Clickjacking**: helmet + CSP（`script-src 'self' 'unsafe-inline' 'unsafe-eval'` 兼容 SPA）+ `frame-ancestors 'self'`
- **CORS**: `ALLOWED_ORIGINS` 白名单 + credentials 显式回写

### 6.4 上传安全
- **MIME + magic byte 双校验**（`file-type`）
- **写权限**: 只有 admin + `products` 权限才能写商品图，普通用户仅能写 avatar

### 6.5 审计
- **AuditLog**：用户/合作方/管理员 的登录失败/成功、下单（含游客）、支付确认、幂等命中
- **OperationLog**：管理员 CRUD / 危险操作（删除订单/重置密码/系统配置删除）/ 数据导出
- 中间件 `logOperation` 同时拦截 `res.json` 与 `res.send`，导出 xlsx 也写日志

## 7. 测试体系

| 类别 | 路径 | 配置 |
|---|---|---|
| 单元/接口（Node 环境 + 真实 PG） | `tests/api/**` | `vitest.config.js`（**node 环境，不装 happy-dom**）；覆盖率走 `vitest.coverage.config.js` |
| 集成（并发/跨端 + 真实 PG） | `tests/integration/**` | 同上（同一份 coverage 配置的 include 覆盖 api + integration） |
| 前端单元（happy-dom） | `tests/vue/**` | `vitest.vue.config.js` |
| E2E（真实浏览器） | `tests/e2e/**` | `playwright.config.js` |

> **用例数不在这里手抄** —— 见下面由 `scripts/docs/gen-test-counts.mjs` 生成的表
> （口径说明见 `docs/test-counts.md`）。
> 手抄的数字是固定漂移源：以前这里写着 1446 / 105 / 273 / 129、合计 1953，
> 而实际早已不是这个数 —— 三份文档各写各的，读者根本不知道该信哪个。

> **契约门禁分三类**（覆盖面不同，别互相顶替）：
> - **前端 ↔ 后端字段**（`tests/api/apiContract.test.js` CT-1）：跨文件扫三端调用点，
>   真实调接口核对前端读的字段 —— 这是唯一能发现"前端读 data.orders、后端返回 data.list"的。
> - **契约自检**（同文件 CT-2~CT-6）：只看 `docs/openapi.json` 本身（凭证字段、
>   requestBody、schema 登记、白名单期限与反向检查）—— 发现不了路由表与文档不一致。
> - **契约对齐**（`tests/api/openapiContract.test.js` OC-1~OC-8）：文档 ↔ 代码
>   （路由表、类型文件、每个 router 是否被文档覆盖）。

<!-- test-counts:start -->
| 类别 | 路径 | 定义数 | 执行数 | 文件数 | 备注 |
|---|---|---|---|---|---|
| 接口 / 单元 | `tests/api/**` | 1781 | 1781 | 256 | Vitest + 真实 PG（vitest.config.js / vitest.coverage.config.js） |
| 集成（并发 / 跨端） | `tests/integration/**` | 105 | 105 | 13 | Vitest + 真实 PG |
| 前端单元 | `tests/vue/**` | 471 | 471 | 85 | Vitest + happy-dom（vitest.vue.config.js） |
| E2E | `tests/e2e/**` | 150 | 300 | 52 | Playwright（playwright.config.js）（**2 个 project**，执行数 = 定义数 × 2） |
| **合计** | | **2507** | **2657** | **406** | |
<!-- test-counts:end -->

> 数字由 `scripts/docs/gen-test-counts.mjs` 生成（别手抄）；刷新方法见 `docs/test-counts.md`。
>
> ⚠️ 共享状态层（`tests/api/sharedState.test.js`）需要 Redis：
> **探测不到 Redis 直接判失败**，不再静默跳过（那半个后端以前一直没被测过）。

- `npm run test:regression`：integration 先行且与 Vue 并行，随后 API；`test:full` 再构建并跑 E2E
- E2E 默认 8 个隔离分片，独立端口 / schema / 日志 / 导出目录 / blob，合并后逐项核对清单
- 数据隔离：每文件独立 PG schema，每测试 `TRUNCATE … CASCADE`（不重置序列，避免旧 token 指向新角色）
- 后端建表：本轮 `pg_dump` 模板包含 `prepareSchema()` 结果，失败时回退逐文件完整建表
- 测试基线：`tests/setup/test-baseline.js` 提供 SystemConfig / 分类 / 行政区划 fixtures

## 7. 监控与维护

### 7.1 日志系统
- **应用日志**: Winston结构化日志
- **访问日志**: Express请求日志
- **错误日志**: 异常捕获和记录
- **操作日志**: 管理员操作审计

### 7.2 健康监控
- **健康检查**: `/api/health`接口
- **数据库连接**: 连接状态检测
- **系统资源**: 内存、磁盘使用情况

## 8. 扩展性设计

### 8.1 水平扩展
- **数据库**: 已使用 PostgreSQL，可平滑切换到云托管 RDS / Aurora / Cloud SQL
- **文件存储**: 当前本地，可扩展至 OSS/S3
- **缓存系统**: 当前 in-process LRU；可平滑替换为 Redis

### 8.2 功能扩展（**现状：以下多数尚未实现**，勿据此对外承诺）

> 本节描述的是**规划**，不是现状。商用交付前请按实际实现情况核对，
> 避免出现"文档声称支持、代码里没有"的对外陈述不实（第 53 轮核查结论）。

| 能力 | 现状 | 说明 |
|---|---|---|
| **支付集成** | 未对接 | 当前为「静态收款二维码 + 人工确认付款」；无第三方支付网关、无 webhook |
| **邮件服务** | **未实现** | 无 SMTP 依赖、无邮件模板、无邮件发送接口；用户侧零邮件触达 |
| **短信服务** | **部分实现** | 仅密码重置 OTP 走 `SMS_WEBHOOK_URL`；订单/发货/售后等事件不发短信 |
| **消息推送（实时）** | **未实现** | 无 SSE / WebSocket：通知是"拉取式"的（用户进门户时拉列表 + 未读数），不是服务端主动推 |
| **站内通知** | **已实现** | `src/server/models/Notification.js` + `routes/notificationRoutes.js`（列表 / 未读数 / 标记已读 / 全部已读）+ `services/notificationService.js`（`notifyUser` / `notifyUsers` / `countUnread`）。通知只存 `type + data + link`，前端按当前语言渲染（中/英/泰都对） |
| **离线缓存** | **未实现** | 无 Service Worker / Workbox |
| **多租户** | **未实现** | 系统配置是全局单例，非按商户隔离 |

---

*最后更新时间: 2026-12-04*
*发布版本: 以 `docs/CHANGELOG.md` 为准（`package.json` 里的 `version` 是历史遗留，见 CHANGELOG 里的「版本号口径」说明）*
