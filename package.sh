#!/bin/bash

# ===========================================
# Universal Shop - 打包脚本
# 遵循项目原有设计，简单可靠
# ===========================================

set -e

# 独立执行 package.sh 也会重装依赖、清理 dist，必须和部署互斥（第 130 轮）。
# deploy-aliyun.sh 已持锁时会传入 DEPLOY_LOCK_HELD=1，由父流程统一释放。
PKG_SELF_DIR_FOR_LOCK="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ "${DEPLOY_LOCK_HELD:-0}" != "1" ]]; then
  # shellcheck source=/dev/null
  source "$PKG_SELF_DIR_FOR_LOCK/scripts/deploy-lock.sh"
  acquire_deploy_lock
  export DEPLOY_LOCK_HELD=1
  trap release_deploy_lock EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
fi

PROJECT_NAME="universal-shop"
VERSION="$(node -p "require('./package.json').version" 2>/dev/null || echo "1.2.0")"
# commit sha：产物名带上它，服务器上的 releases/<时间戳>-<sha>/ 一眼能对上版本，
# 出事时也知道自己部署的是哪一次提交。
GIT_SHA="$(git rev-parse --short HEAD 2>/dev/null || echo "nogit")"
GIT_SHA_FULL="$(git rev-parse HEAD 2>/dev/null || echo "")"
# 产物名：universal-shop-v<版本>-<sha>.tar.gz
#   为什么一定要带 sha：以前产物名恒为 universal-shop-v1.2.0.tar.gz，
#   同一个版本号反复打包，服务器上根本分不清"这次部署的到底是哪份代码"。
PACKAGE_DIR="${PROJECT_NAME}-v${VERSION}-${GIT_SHA}"

# 本脚本自身所在目录（迁移探测要按脚本位置找 migrations，与 CWD 无关）
PKG_SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# ---------------------------------------------------------------------------
# 不可逆迁移探测（第 85 轮）
# ---------------------------------------------------------------------------
# 为什么要有：
#   **自动回滚只回滚代码，不回滚数据库结构** —— scripts/deploy-on-server.sh 的
#   rollback_to_previous() 只做两件事：切 current 软链 + pm2 reload。
#   它不会把数据库结构退回去。
#   所以一旦这次发布里含有"回不去"的迁移，健康检查失败后的自动回滚会留下
#   一个**结构比代码新**的半拉子状态（代码回滚了，列/表/索引留在新结构上；
#   或者反过来：新代码依赖新列，而旧代码根本不用它）。
#
#   判定规则（扫 src/server/migrations/*.js）：
#     - 没有 down() 的
#     - down() 是空壳、而 up() 真的改了结构的
#     - down() 里明确声明"不回退/不还原"的（例如只打一行日志说"不回退"）
#
#   用法：
#     bash package.sh --print-irreversible-migrations   # 只打印清单，退出码 0
#     bash package.sh                                    # 正常打包（顺带告警）
print_irreversible_migrations () {
  local dir="${1:-${PKG_SELF_DIR}/src/server/migrations}"
  [[ -d "$dir" ]] || return 0
  node --input-type=module -e '
    import fs from "node:fs"
    import path from "node:path"
    import { pathToFileURL } from "node:url"
    const dir = process.argv[1]
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")
    const bodyOf = (fn) => {
      if (typeof fn !== "function") return null
      const src = fn.toString()
      const i = src.indexOf("{")
      const j = src.lastIndexOf("}")
      if (i < 0 || j <= i) return ""
      return strip(src.slice(i + 1, j)).trim()
    }
    const isNoop = (fn) => { const b = bodyOf(fn); return b === null || b === "" }
    const declines = (fn) => typeof fn === "function" && /不回退|不还原|不做类型还原|不可回滚|无法回滚/.test(fn.toString())
    let files = []
    try { files = fs.readdirSync(dir) } catch { files = [] }
    const out = []
    for (const f of files.filter((x) => x.endsWith(".js") && x !== "index.js").sort()) {
      let mod
      try { mod = await import(pathToFileURL(path.join(dir, f)).href) } catch { continue }
      const m = mod.default || {}
      let reason = ""
      if (typeof m.down !== "function") reason = "没有 down()"
      else if (isNoop(m.down) && !isNoop(m.up)) reason = "down() 是空壳"
      else if (declines(m.down)) reason = "down() 明确声明不还原"
      if (reason) out.push(f.replace(/\.js$/, "") + "|" + reason)
    }
    process.stdout.write(out.join("\n"))
  ' "$dir" 2>/dev/null || true
}

# 只打印清单的用法（给 deploy-aliyun.sh 调用）
if [[ "${1:-}" == "--print-irreversible-migrations" ]]; then
  print_irreversible_migrations
  exit 0
fi

echo "📦 Universal Shop 打包"
echo "====================="
echo "版本: ${VERSION}"
echo "提交: ${GIT_SHA}${GIT_SHA_FULL:+ (${GIT_SHA_FULL})}"
echo "产物: ${PACKAGE_DIR}.tar.gz"
echo ""

# ---------------------------------------------------------------------------
# 脏工作树闸门（第 73 轮）
# ---------------------------------------------------------------------------
# 为什么要有：
#   打包就是把**当前目录的内容**原样拷进 tar.gz。之前没有任何检查，
#   所以"本地改了没提交"的东西会被一起打进去 → 部署到生产的是一份
#   **仓库里根本不存在的代码**：出了 bug 谁都复现不了（git log 里没有那次改动），
#   回滚也回不到对应的版本。
#
#   例外：确实需要打"临时救急包"时，显式 DEPLOY_ALLOW_DIRTY=1 —— 但会把脏状态记进产物里。
DIRTY_SUMMARY=""
if command -v git >/dev/null 2>&1 && git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  DIRTY_SUMMARY="$(git status --porcelain 2>/dev/null || true)"
else
  echo "⚠️ 当前目录不是 git 仓库 —— 无法校验工作树是否干净（继续）"
fi

if [[ -n "$DIRTY_SUMMARY" ]]; then
  if [[ "${DEPLOY_ALLOW_DIRTY:-0}" != "1" ]]; then
    echo "❌ 工作树不干净 —— 已中止打包"
    echo "   下面这些改动会被打进包里，但它们**不在任何一次提交里**（出事无法复现/回滚）："
    printf '%s\n' "$DIRTY_SUMMARY" | head -50
    TOTAL_CHANGED="$(printf '%s\n' "$DIRTY_SUMMARY" | grep -c . || true)"
    echo "   共 ${TOTAL_CHANGED} 处改动"
    echo ""
    echo "   处理办法二选一："
    echo "     a) 先提交（git add -A && git commit）再打包 —— 推荐"
    echo "     b) 确实要打脏包（临时救急）：DEPLOY_ALLOW_DIRTY=1 ./package.sh"
    exit 1
  fi
  echo "⚠️ 已显式允许打**脏包**（DEPLOY_ALLOW_DIRTY=1）—— 未提交的改动会被打进产物"
  printf '%s\n' "$DIRTY_SUMMARY" | head -20
  echo "   （完整脏状态会记录在产物内的 .release-info 里）"
fi

# 清理环境（第 86 轮：**挪到 npm ci 之后**）
# ⚠️ 以前这里先把 dist/ 删掉，再去 npm ci + 构建 —— 一旦 npm ci 失败（原生模块编译不了、
#    网络抖动），dist/ 就被删了却没能重建：部署预检直接判「源码比 dist 新」拒绝部署，
#    本机也从「能跑」变成「不能跑」。现在先装依赖，**装成功了才清**。

# ---------------------------------------------------------------------------
# 不可逆迁移告警（第 85 轮）
# ---------------------------------------------------------------------------
# 自动回滚**只回滚代码，不回滚数据库结构**。
# 含不可逆迁移时，健康检查失败后的自动回滚会留下"结构比代码新"的半拉子状态。
# 这里先把清单算出来（后面写进 .release-info），并明确告警。
IRREVERSIBLE_DETAIL="$(print_irreversible_migrations)"
# .release-info 里只记迁移名（逗号分隔）；详情留给屏幕与日志
IRREVERSIBLE_LIST="$(printf '%s\n' "$IRREVERSIBLE_DETAIL" | grep -v '^$' | cut -d'|' -f1 | tr '\n' ',' | sed 's/,$//')"
if [[ -n "$IRREVERSIBLE_LIST" ]]; then
  echo ""
  echo "⚠️  本次发布含**不可逆迁移**（down() 回不去，回滚代码时数据库结构不会跟着退）："
  printf '%s\n' "$IRREVERSIBLE_DETAIL" | grep -v '^$' | while IFS='|' read -r mig_name mig_reason; do
    [[ -z "$mig_name" ]] && continue
    echo "   - ${mig_name} —— ${mig_reason}"
  done
  echo "   → 自动回滚只能回滚代码 → 结构会留在新版本上 → 部署前请人工确认"
  echo "   → 详见 deploy/RUNTIME.md「自动回滚不回滚数据库结构」"
  echo ""
fi

# 安装依赖并构建前端
# 用 npm ci（不是 npm install）：
#   npm install 会**改写 package-lock.json** —— 打出来的包里 lock 和本地不一样，
#   服务器再 npm ci 就会因为"lock 与 package.json 不一致"直接失败；
#   更糟的是 lock 被悄悄改掉后，谁都说不清生产上装的到底是哪个依赖树。
# npm ci 严格按 lock 装，lock 与 package.json 不一致时立刻报错 —— 这正是我们要的。
echo "🔨 构建前端..."
# npm 源：默认走仓库根目录的 .npmrc（国内镜像 + replace-registry-host=npmjs）。
# 临时换源（CI / 境外机器）：NPM_REGISTRY=https://registry.npmjs.org ./package.sh
# 也可以在 deploy.env 里写 DEPLOY_NPM_REGISTRY=...（deploy-aliyun.sh 会导出它）。
NPM_REGISTRY="${NPM_REGISTRY:-${DEPLOY_NPM_REGISTRY:-}}"

# ⚠️ 不要用 `npm ci --silent`（第 86 轮）：失败时 npm 的报错会被**全部吞掉**，
#   package.sh 只留下一句「🔨 构建前端...」就以 1 退出 —— 这次部署就是这么卡了半天
#   （真因是 bcrypt 要从源码编译、而本机 CommandLineTools 缺 C++ 头文件）。
#   失败时把 npm 调试日志的尾部打出来。
npm_ci () {
  # macOS 不让 node-pre-gyp 下载 bcrypt 预编译包（第 132 轮）：
  # 它从 GitHub 拉包时**没有超时**，这次 TCP 建连后 2 小时无数据，部署一直
  # 卡在 npm ci。源码编译只要几秒，而且本机 Xcode/CLT 本来就是构建前置条件；
  # Linux 生产机仍按原路径使用预编译包，不额外要求编译工具链。
  if [[ "$(uname -s)" == "Darwin" ]]; then
    echo "   🧩 macOS：bcrypt 走本地源码编译（绕过无超时的 GitHub 预编译包下载）"
    export npm_config_build_from_source=true
  fi

  # macOS：CommandLineTools 的**默认** include 路径可能缺 C++ 头文件，但 SDK 里有（第 86 轮）。
  # 不显式指定的话原生模块（bcrypt）会编译失败 —— 而它的预编译包还要从 GitHub 下，
  # 网络一抖就退回源码编译，于是打包随机失败（这次部署就是这么挂的）。
  if [[ "$(uname -s)" == "Darwin" ]] && command -v xcrun >/dev/null 2>&1; then
    local sdk
    sdk="$(xcrun --show-sdk-path 2>/dev/null || true)"
    # ⚠️ 必须按**头文件**判断，不能按目录：默认路径的 v1 目录是存在的、只是里面缺 functional
    #   （第 86 轮踩过：按目录判断时兜底根本没触发，打包又挂了）。
    if [[ -n "$sdk" && -f "$sdk/usr/include/c++/v1/functional" && ! -f /Library/Developer/CommandLineTools/usr/include/c++/v1/functional ]]; then
      echo "   🧩 macOS：SDK 里有 C++ 头文件但默认路径没有 → 显式指定 sysroot（原生模块走源码编译）"
      export SDKROOT="$sdk"
      export CXXFLAGS="${CXXFLAGS:-} -isysroot $sdk -I$sdk/usr/include/c++/v1"
      export CFLAGS="${CFLAGS:-} -isysroot $sdk"
    fi
  fi
  if npm ci "$@"; then
    return 0
  fi
  echo "❌ npm ci 失败（依赖没装上，后面的构建不会成功）" >&2
  # 只找本项目这次安装能对应的日志（第 152 轮）。
  # 以前直接取全机最新文件；并行项目只要随后跑一次 npm，就会把别人的日志
  # 打印出来，排障方向完全被带偏（第 132 轮实际观察到过 myagent 的日志）。
  local latest_log candidate log_dir
  latest_log=""
  log_dir="$HOME/.npm/_logs"
  while IFS= read -r candidate; do
    if grep -qF "verbose cwd ${PKG_SELF_DIR}" "$log_dir/$candidate" 2>/dev/null; then
      latest_log="$candidate"
      break
    fi
  done < <(ls -t "$log_dir" 2>/dev/null)
  if [[ -n "$latest_log" ]]; then
    echo "--- ~/.npm/_logs/${latest_log} 尾部 ---" >&2
    tail -20 "$log_dir/$latest_log" >&2
  else
    echo "（未找到 cwd=${PKG_SELF_DIR} 的 npm 调试日志）" >&2
  fi
  return 1
}

if [[ -n "$NPM_REGISTRY" ]]; then
  echo "   npm registry: ${NPM_REGISTRY}"
  npm_ci --registry="$NPM_REGISTRY"
else
  npm_ci
fi

# 依赖装成功了才清环境（第 86 轮）：清理是破坏性的，必须放在「能重建」之后。
echo "🧹 清理环境..."
# 顺带清掉**旧命名**的产物（不带 sha 的那个），免得上传时传错文件
rm -rf dist/ ${PACKAGE_DIR}/ ${PACKAGE_DIR}.tar.gz "${PROJECT_NAME}-v${VERSION}.tar.gz" "${PROJECT_NAME}-v${VERSION}"

npm run build:portal
npm run build:admin
npm run build:partner

# 创建打包目录结构
echo "📁 创建打包目录..."
mkdir -p "${PACKAGE_DIR}"

# 复制所有必要文件（保持原有结构）
echo "📋 复制项目文件..."
cp -r src "${PACKAGE_DIR}/"
cp -r dist "${PACKAGE_DIR}/"
cp package.json package-lock.json "${PACKAGE_DIR}/"
# .npmrc 也要进产物（第 86 轮）：否则服务器端 npm ci 只能靠 root 的 ~/.npmrc 碰运气，
# 换机器/换用户就会直连官方源（阿里云境内可能很慢甚至卡住）。
cp .npmrc "${PACKAGE_DIR}/" 2>/dev/null || true
cp setup.js "${PACKAGE_DIR}/"
cp env.example "${PACKAGE_DIR}/"
cp vite.config.js vite.admin.config.js vite.partner.config.js "${PACKAGE_DIR}/"
cp tailwind.config.js postcss.config.js "${PACKAGE_DIR}/" 2>/dev/null || true
cp nodemon.json "${PACKAGE_DIR}/" 2>/dev/null || true
cp start-https-production.js "${PACKAGE_DIR}/"
cp README.md DEPLOYMENT_GUIDE.md "${PACKAGE_DIR}/" 2>/dev/null || true

# PG 部署相关：Docker Compose（生产专用，仅 127.0.0.1:5432 暴露）
cp compose.prod.pg.yml "${PACKAGE_DIR}/" 2>/dev/null || true

# 复制文档目录
cp -r docs "${PACKAGE_DIR}/" 2>/dev/null || true

# 复制部署资产目录（第 85 轮补）
# 以前产物里**没有** deploy/ —— 而服务器上的 deploy-on-server.sh 结尾会提示
# "回滚方法见 deploy/RUNTIME.md"，那个文件在服务器上根本不存在；
# systemd 单元 / logrotate 规则 / nginx 片段也无法从产物安装。
cp -r deploy "${PACKAGE_DIR}/"

# 复制脚本目录（含 migrate-prod-to-postgres.sh、deploy-on-server.sh、迁移工具脚本等）
cp -r scripts "${PACKAGE_DIR}/" 2>/dev/null || true
chmod +x "${PACKAGE_DIR}/scripts/deploy-on-server.sh" 2>/dev/null || true

# 生成PM2配置文件
# ⚠️ 必须是 .cjs：项目的 package.json 声明了 "type": "module"，
# .js 会被 Node 当成 ESM，而 PM2 用 require() 加载配置文件 → ERR_REQUIRE_ESM，
# 部署时 pm2 reload 失败 → **老进程已停、新进程没起，服务直接 502**。
cat > "${PACKAGE_DIR}/ecosystem.config.cjs" << 'EOF'
module.exports = {
  apps: [{
    name: 'universal-shop',
    script: 'src/server/index.js',
    /**
     * cwd：PM2 进程的**工作目录**。
     *
     * 第 73 轮起代码放在 releases/<时间戳>-<sha>/，current 软链指向当前版本。
     * 这里显式写死成"配置文件所在目录"（= 本版本目录），
     * 免得 PM2 用"调用 pm2 命令时的当前目录" —— 那个目录一变，
     * 进程的 cwd 就跟着变，./logs、./database 这些相对路径就指向别处了。
     *
     * 日志（out_file/error_file）是相对路径 → 落在本版本的 logs/ 下，
     * 而 logs/ 是指向共享目录的软链 → 日志仍然集中在一处，轮转规则只需要一份。
     */
    // ⚠️ cwd 用 **<部署根>/current**（第 86 轮）：
    //   写 __dirname（= 本版本目录）的话，每部署一次 script/cwd 都变，
    //   而 PM2 的 reload **不会**改已存在 app 的 script/cwd → 只能 delete + start。
    //   用 current 这个软链，路径跨版本稳定，reload 就能换到新代码。
    //   本文件在 <部署根>/releases/<版本>/ 下，所以 ../.. 就是部署根。
    cwd: require('path').join(require('path').resolve(__dirname, '../..'), 'current'),
    /**
     * interpreter：Node 可执行文件的**绝对路径**。
     *
     * 为什么必须写死：
     *   不写的话，PM2 会用**自己那个 node**（PM2 装在哪个 node 下就用哪个）
     *   去启动应用。而 pm2 reload ecosystem.config.cjs 会**重新应用**这份配置 ——
     *   于是每次部署/回滚，应用都可能被重启到 PM2 自己的 node 上。
     *   如果 PM2 装在系统 Node 18 下，而本项目要 Node 22
     *   （sharp@0.35.5 要求 Node ≥20.9），应用**启动即崩**：
     *   健康检查红 → 自动回滚 → 旧版本同样崩 → 死循环。
     *
     *   覆盖方式：部署时 export DEPLOY_NODE_BIN=/usr/local/bin/node
     *   （ecosystem.config.cjs 是运行时读的 .cjs，可以在文件里读 env）
     */
    interpreter: process.env.DEPLOY_NODE_BIN || '/usr/local/bin/node',
    /**
     * exec_mode 必须显式写 'fork'！
     *
     * 血泪教训（2026-12 生产实测）：只写 instances: 1 不写 exec_mode，PM2 会默认用
     * cluster_mode；cluster_mode 下 worker 由 PM2 守护进程（本身跑 Node 18）用
     * cluster.fork() 派生，**完全忽略 interpreter**，而且 `pm2 reload` 只等默认
     * listen_timeout=3000ms 就 SIGINT/SIGKILL 旧进程（应用在 15s 内根本没跑完优雅停机，
     * 新进程 schema 阶段还没就绪就接流量）。生产 `/api/admin/metrics` 实测跑的是 v18.20.8。
     */
    exec_mode: 'fork',
    instances: 1,
    autorestart: true,
    watch: false,
    max_memory_restart: '1G',
    /**
     * kill_timeout 必须**严格大于**应用自身的优雅停机超时（15s）：
     * 应用 15s 自行兜底退出，PM2 20s 才 SIGKILL，不能两个计时器同时到点互抢。
     * listen_timeout 也放宽到 20s，避免慢启动被 PM2 误判。
     */
    kill_timeout: 20000,
    listen_timeout: 20000,
    env: {
      NODE_ENV: 'production',
      PORT: 3000
    },
    /**
     * PM2 日志与 Winston 日志文件分开（不要写 log_file: './logs/combined.log'）：
     * Winston 自己已经写 combined.log / error.log 并输出 stdout；若 PM2 再把 stdout
     * 合并写回 combined.log，同一份请求日志会被写两遍且两个句柄争抢 copytruncate。
     * pm2-out.log / pm2-error.log 仍然落在 logs/ 下，已被 logrotate 的 *.log 规则覆盖。
     */
    error_file: './logs/pm2-error.log',
    out_file: './logs/pm2-out.log',
    merge_logs: true,
    time: true
  }]
}
EOF

# 创建必要目录
rm -f "${PACKAGE_DIR}/ecosystem.config.js"

mkdir -p "${PACKAGE_DIR}/public/uploads"
mkdir -p "${PACKAGE_DIR}/database"
mkdir -p "${PACKAGE_DIR}/ssl"
mkdir -p "${PACKAGE_DIR}/logs"

# 写版本信息文件
# 服务器上的版本目录名是 releases/<时间戳>-<commit>/ —— commit 从哪来？
# 就从这个文件里读（打包时写进去）。老包没有这个文件时服务器会退化成 "unknown"，
# 不影响部署，只是版本名不好看。
DIRTY_FLAG="false"
DIRTY_COUNT=0
if [[ -n "$DIRTY_SUMMARY" ]]; then
  DIRTY_FLAG="true"
  DIRTY_COUNT="$(printf '%s\n' "$DIRTY_SUMMARY" | grep -c . || true)"
fi
{
  echo "version=${VERSION}"
  echo "commit=${GIT_SHA}"
  echo "commit_full=${GIT_SHA_FULL}"
  echo "built_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "dirty=${DIRTY_FLAG}"
  echo "dirty_count=${DIRTY_COUNT}"
  # 不可逆迁移清单（逗号分隔；空 = 全部可回滚）
  # 部署脚本据此判断"能不能自动回滚"，运维据此判断"要不要人工介入"
  echo "irreversible_migrations=${IRREVERSIBLE_LIST}"
  # 回归门禁是否被跳过（第 86 轮留痕）
  echo "tests_skipped=${DEPLOY_TESTS_SKIPPED:-0}"
} > "${PACKAGE_DIR}/.release-info"
echo "📝 版本信息: ${PACKAGE_DIR}/.release-info（commit=${GIT_SHA} dirty=${DIRTY_FLAG}）"

# 生成安装脚本
echo "📝 生成安装脚本..."
cat > "${PACKAGE_DIR}/install.sh" << 'EOF'
#!/bin/bash
echo "🚀 Universal Shop 安装"
echo "===================="

# 检查Node.js版本
node --version || { echo "❌ 需要Node.js 18+"; exit 1; }

# 安装生产依赖（npm ci：严格按 package-lock.json 装，不改写 lock）
echo "📦 安装依赖..."
npm ci --omit=dev --silent

# 创建环境配置
if [ ! -f ".env" ]; then
    cp env.example .env
    echo "📝 已创建.env配置文件"
fi

# 创建必要目录
mkdir -p public/uploads database ssl logs

# 初始化管理员账户
echo "👤 初始化管理员账户..."
npm run setup

echo "✅ 安装完成！"
echo ""
echo "🚀 启动服务: ./start.sh"
echo "🔑 管理员：admin（密码由 npm run setup 随机生成并打印；可用 INIT_ADMIN_PASSWORD 指定）"
EOF

# 生成启动脚本
cat > "${PACKAGE_DIR}/start.sh" << 'EOF'
#!/bin/bash
echo "🚀 启动 Universal Shop (HTTP模式)..."

# 设置生产环境
export NODE_ENV=production

# 检查是否安装了PM2
if command -v pm2 >/dev/null 2>&1; then
    echo "📦 使用PM2启动 (推荐，支持持久化)..."
    pm2 start src/server/index.js --name "universal-shop" --watch --ignore-watch="database node_modules public/uploads"
    pm2 save
    pm2 startup
    echo "✅ 服务已启动！"
    echo "📊 查看状态: pm2 status"
    echo "📋 查看日志: pm2 logs universal-shop"
    echo "🛑 停止服务: pm2 stop universal-shop"
else
    echo "⚠️  PM2未安装，使用普通模式启动..."
    echo "💡 安装PM2获得更好体验: npm install -g pm2"
    node src/server/index.js
fi
EOF

# 生成HTTPS启动脚本
cat > "${PACKAGE_DIR}/start-https.sh" << 'EOF'
#!/bin/bash
echo "🚀 启动 Universal Shop (HTTPS模式)..."

# 检查SSL证书
if [ ! -f "ssl/server.key" ] || [ ! -f "ssl/server.crt" ]; then
    echo "❌ SSL证书不存在，请先生成证书："
    echo "mkdir -p ssl"
    echo "openssl req -x509 -newkey rsa:4096 -keyout ssl/server.key -out ssl/server.crt -days 365 -nodes"
    exit 1
fi

# 设置生产环境
export NODE_ENV=production

# 启动HTTPS服务器
node start-https-production.js
EOF

# 生成停止脚本
cat > "${PACKAGE_DIR}/stop.sh" << 'EOF'
#!/bin/bash
echo "🛑 停止 Universal Shop..."

# 优先使用PM2停止
if command -v pm2 >/dev/null 2>&1; then
    pm2 stop universal-shop || echo "PM2进程未运行"
    pm2 delete universal-shop || echo "PM2进程不存在"
else
    # 备用方案：直接杀进程
    pkill -f "node.*src/server" || pkill -f "node.*start-https-production" || echo "没有运行的进程"
fi

echo "✅ 服务已停止"
EOF

# 设置权限
chmod +x "${PACKAGE_DIR}"/*.sh

# 生成部署指南
cat > "${PACKAGE_DIR}/DEPLOY.md" << 'EOF'
# Universal Shop 部署指南 (v1.2)

## 🚀 快速部署 (推荐PM2)

### 1. 安装PM2 (用于持久化运行)
```bash
npm install -g pm2
```

### 2. 部署应用
```bash
# 1. 安装 (自动初始化管理员)
./install.sh

# 2. 启动服务 (自动使用PM2)
./start.sh

# 3. 访问系统
# 用户端: http://your-server:3000/portal/
# 管理端: http://your-server:3000/admin/
# 合作方: http://your-server:3000/partner/
# 账户: admin（密码由 npm run setup 随机生成并打印；可用 INIT_ADMIN_PASSWORD 指定）
```

## ✨ v1.2版本新特性
- ✅ 推荐码系统完全修复 - 游客下单推荐码正确写入
- ✅ 订单地址系统全面优化 - 完整地址信息管理  
- ✅ 购物车多商品支持 - 数据库约束优化
- ✅ 智能数据库管理 - 开箱即用，自动修复约束
- ✅ 开发体验提升 - 热重载支持（仅开发环境）
- ✅ 订单状态国际化 - 三语言导出支持

## 📊 PM2 管理命令
```bash
# 查看服务状态
pm2 status

# 查看日志
pm2 logs universal-shop

# 重启服务
pm2 restart universal-shop

# 停止服务
pm2 stop universal-shop

# 删除服务
pm2 delete universal-shop

# 查看监控面板
pm2 monit
```

## 🔧 手动PM2部署
```bash
# 使用配置文件启动
pm2 start ecosystem.config.cjs

# 保存PM2进程列表
pm2 save

# 设置开机自启
pm2 startup
```

## HTTPS模式 (可选)
```bash
# 1. 生成SSL证书
mkdir -p ssl
openssl req -x509 -newkey rsa:4096 -keyout ssl/server.key -out ssl/server.crt -days 365 -nodes

# 2. 启动HTTPS服务
./start-https.sh
```

## 停止服务
```bash
./stop.sh
```

## 注意事项
- 管理员初始化只能在无管理员时执行
- 首次登录后请立即修改密码
- 生产环境建议使用HTTPS
EOF

# 打包（macOS：禁止把 xattr / AppleDouble / provenance 等打进包，减少 Linux 解压时 tar 刷屏警告）
echo "🗜️ 创建压缩包..."
export COPYFILE_DISABLE=1
export COPY_EXTENDED_ATTRIBUTES_DISABLE=1
if tar --help 2>&1 | grep -q 'no-mac-metadata'; then
  tar --no-mac-metadata -czf "${PACKAGE_DIR}.tar.gz" "${PACKAGE_DIR}/"
else
  tar -czf "${PACKAGE_DIR}.tar.gz" "${PACKAGE_DIR}/"
fi
unset COPYFILE_DISABLE 2>/dev/null || true
unset COPY_EXTENDED_ATTRIBUTES_DISABLE 2>/dev/null || true
SIZE=$(du -h "${PACKAGE_DIR}.tar.gz" | cut -f1)

# 清理临时目录
rm -rf "${PACKAGE_DIR}/"

echo ""
echo "🎉 打包完成!"
echo "📦 文件: ${PACKAGE_DIR}.tar.gz (${SIZE})"
echo "   版本目录名(服务器): releases/<时间戳>-${GIT_SHA}/"
if [[ "$DIRTY_FLAG" == "true" ]]; then
  echo "   ⚠️ 这是一个**脏包**（含未提交改动）—— 出问题无法用 git 复现"
fi
echo ""
echo "🚀 部署步骤:"
echo "1. 上传: scp ${PACKAGE_DIR}.tar.gz user@server:/path/"
echo "2. 解压: tar -xzf ${PACKAGE_DIR}.tar.gz"
echo "3. 安装: cd ${PACKAGE_DIR} && ./install.sh (自动初始化管理员)"
echo "4. 启动: ./start.sh"
echo ""
echo "📋 管理员：admin（密码随机生成，install 时打印；可用 INIT_ADMIN_PASSWORD 指定）"