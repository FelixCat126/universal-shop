#!/usr/bin/env bash
# ===========================================
# 一键：本地打包 → 上传 → 服务器部署（首次 / 增量自动识别）
# - 首次：npm install、数据库初始化/迁移、PM2 启动、写入 .deploy_initialized
# - 增量：默认跳过 npm（可通过 deploy.env 关闭跳过）、同步代码、执行 DB 升级脚本、PM2 重启
# - 保留服务器 database/、public/uploads/、.env、ssl/ 等
# - 每次部署前备份 database/shop.sqlite
#
# SQL 参考：scripts/db/init/sqlite-init-reference.sql（运维查阅；实际建表以 Sequelize + patches 为准）
# ===========================================

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# 发布全程互斥（第 130 轮）：必须在读配置/跑回归/打包之前拿锁。
# package.sh 通过 DEPLOY_LOCK_HELD 识别这是同一个发布流程，不重复申请。
# shellcheck source=/dev/null
source "$ROOT/scripts/deploy-lock.sh"
acquire_deploy_lock
export DEPLOY_LOCK_HELD=1
trap release_deploy_lock EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

ENV_FILE="${DEPLOY_ENV_FILE:-$ROOT/deploy.env}"
if [[ ! -f "$ENV_FILE" ]]; then
  echo "❌ 未找到 $ENV_FILE"
  echo "   请复制 deploy.env.example 为 deploy.env 并填写 DEPLOY_HOST、DEPLOY_PATH 等"
  exit 1
fi

# shellcheck source=/dev/null
set -a
source "$ENV_FILE"
set +a

: "${DEPLOY_HOST:?请在 deploy.env 中设置 DEPLOY_HOST}"
: "${DEPLOY_USER:?请在 deploy.env 中设置 DEPLOY_USER}"
: "${DEPLOY_PATH:?请在 deploy.env 中设置 DEPLOY_PATH}"

DEPLOY_PUBLIC_URL="${DEPLOY_PUBLIC_URL:-https://eshop.cider-bar.com}"
DEPLOY_UPGRADE_SKIP_NPM="${DEPLOY_UPGRADE_SKIP_NPM:-true}"
# 部署前数据库快照：**默认开**（第 73 轮改的）。
# 以前默认关 → 生产上"看起来有备份流程"，其实一次快照都没落过，
# 出事才发现没有回滚点。确实要关就在 deploy.env 里写 DEPLOY_PG_BACKUP=0。
DEPLOY_PG_BACKUP="${DEPLOY_PG_BACKUP:-1}"
# 版本目录保留几个（>=2 才有回滚价值）
DEPLOY_KEEP_RELEASES="${DEPLOY_KEEP_RELEASES:-5}"
# 健康检查失败时是否自动回切上一个版本
DEPLOY_ROLLBACK_ON_FAILURE="${DEPLOY_ROLLBACK_ON_FAILURE:-1}"
# 部署用哪个 node（第 85 轮新增）：
#   传给服务器端的 ecosystem.config.cjs 当 interpreter —— PM2 自己的 node
#   可能是系统 Node 18，而本项目要 Node 22（sharp@0.35.5 要求 Node ≥20.9），
#   不显式绑定的话 reload/回滚会把应用重启到 Node 18 上 → 启动即崩 → 死循环。
DEPLOY_NODE_BIN="${DEPLOY_NODE_BIN:-/usr/local/bin/node}"
# 健康门禁 / 回滚窗口（第 86 轮）：**必须转发给服务器端** ——
# 服务器端的 deploy-on-server.sh 只读自己的环境变量，本机不转发就等于没配。
# 语义见 deploy.env.example：现在是「总时长上限」，不是「次数 × 间隔」。
DEPLOY_HEALTH_TIMEOUT="${DEPLOY_HEALTH_TIMEOUT:-180}"
DEPLOY_HEALTH_DELAY="${DEPLOY_HEALTH_DELAY:-3}"
DEPLOY_HEALTH_RETRIES="${DEPLOY_HEALTH_RETRIES:-0}"
DEPLOY_ROLLBACK_GRACE="${DEPLOY_ROLLBACK_GRACE:-120}"
DEPLOY_ROLLBACK_HEALTH_TIMEOUT="${DEPLOY_ROLLBACK_HEALTH_TIMEOUT:-120}"
# 含不可逆迁移时是否显式接受「失败后不自动回滚」（默认 0 = 本地闸门直接中止部署）
DEPLOY_ALLOW_IRREVERSIBLE="${DEPLOY_ALLOW_IRREVERSIBLE:-0}"
# 异地备份（OSS）的凭据（同样只从 deploy.env / 环境变量读，不进仓库）
OSS_ACCESS_KEY_ID="${OSS_ACCESS_KEY_ID:-}"
OSS_ACCESS_KEY_SECRET="${OSS_ACCESS_KEY_SECRET:-}"
OSS_BUCKET="${OSS_BUCKET:-}"
OSS_ENDPOINT="${OSS_ENDPOINT:-}"
OSS_PREFIX="${OSS_PREFIX:-}"

VERSION="$(node -p "require('./package.json').version" 2>/dev/null || echo "")"
if [[ -z "$VERSION" ]]; then
  echo "❌ 无法读取 package.json version"
  exit 1
fi

# 产物名（第 73 轮起带 commit sha）：universal-shop-v<版本>-<sha>.tar.gz
# 以前产物名恒为 universal-shop-v<版本>.tar.gz —— 同一个版本反复打包，
# 服务器上根本分不清"这次部署的到底是哪份代码"。
#
# ⚠️ 产物**在打包之后才存在**，所以真正的定位放在 package.sh **之后**
# （见"1/4 本地打包"下面那一段）。第 84 轮踩过：在这里先定位，
# 兜底会捡到上一版留下的旧名字包，而 package.sh 打包时又会把旧名字清掉
# → 后面的校验必然失败，部署静默停在这一步。
GIT_SHA="$(git rev-parse --short HEAD 2>/dev/null || echo "nogit")"

SSH_BASE=(ssh -o ConnectTimeout=20)
if [[ -n "${DEPLOY_SSH_KEY:-}" ]]; then
  SSH_BASE+=(-i "$DEPLOY_SSH_KEY")
fi

RSYNC_SSH=(rsync -avz --progress)
if [[ -n "${DEPLOY_SSH_KEY:-}" ]]; then
  RSYNC_SSH+=(-e "ssh -i \"$DEPLOY_SSH_KEY\" -o ConnectTimeout=20")
else
  RSYNC_SSH+=(-e "ssh -o ConnectTimeout=20")
fi

echo "🔎 检查前端构建产物是否为最新..."
if ! node scripts/check-build-fresh.mjs; then
  echo "❌ 源码比 dist/ 新 —— 先执行 npm run build:all 再部署"
  exit 1
fi

# ===========================================
# 静态检查门禁（默认开启）
# ===========================================
#
# 为什么要有它：npm run lint 此前是 echo（Linting completed）（空壳），
# 而 .eslintrc.js 又因 ESM/CJS 不匹配加载不了 —— 静态检查网形同虚设，
# 连「给 const 重新赋值」这种会让接口 500 的错误都漏了过去。
#
# 现在 lint 是真的：正确性问题（error 级）会挡部署，风格问题只提醒。
if [[ "${DEPLOY_SKIP_LINT:-0}" != "1" ]]; then
  echo "🔍 静态检查（eslint）..."
  if ! npm run lint; then
    echo "❌ 静态检查未通过 —— 已中止部署"
    echo "   （确实需要跳过：DEPLOY_SKIP_LINT=1）"
    exit 1
  fi
  echo "✅ 静态检查通过"
else
  echo "⚠️ 已显式跳过静态检查（DEPLOY_SKIP_LINT=1）"
fi
# ---------------------------------------------------------------------------
# 探测 Redis 是否可达（第 85 轮）
# ---------------------------------------------------------------------------
# 为什么要在跑回归**之前**探：
#   tests/api/sharedState.test.js 的 SR-0 要求 Redis 可达，探测不到直接失败
#   （这是有意的：Redis 那半的类型契约用例被跳过 = 假绿）。
#   但 docker-compose.yml 里 redis 在 `profiles: [test]` ——
#   `docker compose up -d` / `npm run db:up` **不会**起它。
#   于是部署会停在一个"看起来像代码 bug"的失败上，其实是环境没准备好。
#   这里提前探一次，缺 Redis 就给一句能直接照抄的命令。
probe_redis () {
  local url="${1:-redis://127.0.0.1:6379/0}"
  node --input-type=module -e '
    import net from "node:net"
    const raw = process.argv[1]
    let u
    try { u = new URL(raw) } catch { process.exit(2) }
    const host = u.hostname || "127.0.0.1"
    const port = Number(u.port || 6379)
    const socket = net.connect({ host, port })
    const done = (ok) => { socket.destroy(); process.exit(ok ? 0 : 1) }
    socket.setTimeout(1500)
    socket.once("connect", () => done(true))
    socket.once("error", () => done(false))
    socket.once("timeout", () => done(false))
  ' "$url" 2>/dev/null
}

# ===========================================
# 不可逆迁移闸门（第 85 轮）
# ===========================================
#
# 为什么要有：
#   **自动回滚只回滚代码，不回滚数据库结构** ——
#   scripts/deploy-on-server.sh 的 rollback_to_previous() 只做两件事：
#   切 current 软链 + pm2 reload。它不会把数据库结构退回去。
#
#   所以这次发布里只要含有"down() 回不去"的迁移，
#   健康检查失败后的自动回滚就会留下一个**结构比代码新**的半拉子状态
#   （代码回滚了，新列/新表/新索引留在库上；或者反过来）。
#
#   处置：含不可逆迁移时**禁止自动回滚**，必须人工确认后再部署。
#   （失败后不自动回滚 = 部署失败 + 服务可能仍是坏的，由人决定"回退结构"还是"向前修"。）
# 为了不让这个闸门"永远报警"（仓库里只要存在一个不可逆迁移就每次都拦人，
# 那它就不是闸门而是摆设）：先看服务器上**当前部署版本**已经有哪些迁移，
# 只把**这次新增**的不可逆迁移算进去。已上线的老迁移不该每次部署都拦人。
# SSH 探不到（首次部署 / 网络不通）→ 退回保守做法：本次发布里所有不可逆迁移都算。
IRREVERSIBLE_ALL="$(bash "$ROOT/package.sh" --print-irreversible-migrations 2>/dev/null || true)"
IRREVERSIBLE_MIGRATIONS="$IRREVERSIBLE_ALL"
if [[ -n "$IRREVERSIBLE_ALL" ]]; then
  # ⚠️ 这里是 `$( ... )` **命令替换**（第 86 轮修）：
  #   以前写成 `"${( ... )}"` —— 那是**坏的参数替换**，bash 跑到这一行会
  #   `bad substitution` 直接中止部署（而包里只要含不可逆迁移就会走到这里）。
  DEPLOYED_MIGRATIONS="$("${SSH_BASE[@]}" "${DEPLOY_USER}@${DEPLOY_HOST}" \
    "ls -1 '${DEPLOY_PATH}/current/src/server/migrations/' 2>/dev/null || true" 2>/dev/null || true)"
  if [[ -z "$DEPLOYED_MIGRATIONS" ]]; then
    # 服务器还是**旧扁平结构**（还没有 releases/current）：代码就在 DEPLOY_PATH 根下。
    # 以前这里直接当「探不到」→ 按最保守处理 → 把**早已上线**的不可逆迁移（014）
    # 也算成本次新增，于是第一次用新结构部署必然被闸门拦下。回退读扁平路径才对。
    DEPLOYED_MIGRATIONS="$("${SSH_BASE[@]}" "${DEPLOY_USER}@${DEPLOY_HOST}" \
      "ls -1 '${DEPLOY_PATH}/src/server/migrations/' 2>/dev/null || true" 2>/dev/null || true)"
    if [[ -n "$DEPLOYED_MIGRATIONS" ]]; then
      echo "ℹ️  服务器还是旧扁平结构（没有 current）—— 按 ${DEPLOY_PATH}/src/server/migrations/ 判断哪些迁移已上线"
    fi
  fi
  if [[ -n "$DEPLOYED_MIGRATIONS" ]]; then
    NEW_IRREVERSIBLE=""
    while IFS='|' read -r mig_name mig_reason; do
      [[ -z "$mig_name" ]] && continue
      if ! printf '%s\n' "$DEPLOYED_MIGRATIONS" | grep -qx "${mig_name}.js"; then
        NEW_IRREVERSIBLE="${NEW_IRREVERSIBLE}${mig_name}|${mig_reason}"$'\n'
      fi
    done <<< "$IRREVERSIBLE_ALL"
    IRREVERSIBLE_MIGRATIONS="${NEW_IRREVERSIBLE%$'\n'}"
    if [[ -z "$IRREVERSIBLE_MIGRATIONS" ]]; then
      echo "✅ 本次发布**没有新增**不可逆迁移（已有的都早已上线）—— 自动回滚照常可用"
    fi
  else
    echo "⚠️  探不到服务器当前版本的迁移清单（首次部署？SSH 不通？）—— 按最保守处理"
  fi
fi
if [[ -n "$IRREVERSIBLE_MIGRATIONS" ]]; then
  echo "⚠️  本次发布**新增**了不可逆迁移（数据库结构回不去）："
  printf '%s\n' "$IRREVERSIBLE_MIGRATIONS" | grep -v '^$' | while IFS='|' read -r mig_name mig_reason; do
    [[ -z "$mig_name" ]] && continue
    echo "   - ${mig_name} —— ${mig_reason}"
  done
  echo "   → 自动回滚只回滚代码 → 结构会留在新版本上（半拉子状态）"
  if [[ "${DEPLOY_ALLOW_IRREVERSIBLE:-0}" != "1" ]]; then
    echo "❌ 已中止部署 —— 含不可逆迁移时不允许自动回滚，需要人工确认"
    echo "   确认要继续（并接受失败后不自动回滚、改由人工处置）时："
    echo "     DEPLOY_ALLOW_IRREVERSIBLE=1 npm run deploy:aliyun"
    echo "   详见 deploy/RUNTIME.md「自动回滚不回滚数据库结构」"
    exit 1
  fi
  echo "   → 已显式确认（DEPLOY_ALLOW_IRREVERSIBLE=1）：本次部署**禁用自动回滚**"
  DEPLOY_ROLLBACK_ON_FAILURE=0
fi

# ===========================================
# 回归门禁（默认开启）
# ===========================================
#
# 为什么要它：2026-11-13 那轮"组合包重复加购后购物车数量显示不对"的真 bug，
# 就是因为回归只跑了 tests/api + tests/vue、**漏了 tests/integration** 而漏网的
# （该 bug 的用例其实一直存在于 tests/integration/bundle.test.js）。
#
# 门禁跑的是三套全量（integration + api + vue），不是只跑 api ——
# 少跑一套就等于把那一套里的真 bug 直接放行到生产。
#
# 确实需要跳过时：DEPLOY_SKIP_TESTS=1 npm run deploy:aliyun
if [[ "${DEPLOY_SKIP_TESTS:-0}" != "1" ]]; then
  # 先探 Redis：SR-0 要求 Redis 可达，缺了就直接失败并给出可执行命令，
  # 而不是让失败信息指向 api 套件内部（那是"环境没准备好"，不是代码坏了）。
  REDIS_URL_FOR_TESTS="${TEST_REDIS_URL:-${REDIS_URL:-redis://127.0.0.1:6379/0}}"
  if ! probe_redis "$REDIS_URL_FOR_TESTS"; then
    echo "❌ Redis 不可达（${REDIS_URL_FOR_TESTS}）—— 回归门禁需要它"
    echo "   原因：docker-compose.yml 里 redis 在 profiles:[test]，"
    echo "        `docker compose up -d` / `npm run db:up` 不会起它。"
    echo "   起 Redis（任选其一）："
    echo "     npm run test:setup:all     # postgres + redis 一起起"
    echo "     npm run test:redis:up      # 只起 redis"
    echo "   端口被占用时（compose 侧与测试侧要一致）："
    echo "     TEST_REDIS_PORT=6380 npm run test:redis:up"
    echo "     TEST_REDIS_URL=redis://127.0.0.1:6380/0 npm run test:regression"
    echo "   （确实要跳过回归：DEPLOY_SKIP_TESTS=1）"
    exit 1
  fi
  echo "✅ Redis 可达（${REDIS_URL_FOR_TESTS}）"
  echo "🧪 回归门禁：integration + api + vue..."
  if [[ "${DEPLOY_FAST:-0}" == "1" ]]; then
    echo "⚡ DEPLOY_FAST=1：执行快速冒烟门禁（Vue 全量 + 核心契约/安全测试）..."
    if ! npm run test:vue || ! npx vitest --run tests/api/securityHardening.test.js tests/api/openapiContract.test.js; then
      echo "❌ 快速门禁未通过 —— 已中止部署"
      exit 1
    fi
  elif ! npm run test:regression; then
    echo "❌ 回归未通过 —— 已中止部署"
    echo "   （确实需要跳过：DEPLOY_SKIP_TESTS=1；快速冒烟：DEPLOY_FAST=1）"
    exit 1
  fi
  echo "✅ 回归通过"
  # 文档里的测试数字也必须一致（第 86 轮）：否则「文档说 300 个用例、实际 335 个」会随部署混进生产
  if ! npm run docs:test-counts:check; then
    echo "❌ 文档测试数字与源码不一致 —— 已中止部署（跑一次 npm run docs:test-counts -- --write）"
    exit 1
  fi
else
  echo "⚠️ 已显式跳过回归门禁（DEPLOY_SKIP_TESTS=1）"
  # 留痕（第 86 轮）：跳过的包会在 .release-info 里写明 tests_skipped=1，
  # 服务器上的版本目录与部署结局都查得到 —— 否则「这个包没跑过测试」只有部署的人知道。
  export DEPLOY_TESTS_SKIPPED=1
fi

echo "📦 1/4 本地打包（./package.sh）..."
bash "$ROOT/package.sh"

# 打包完成后才定位产物（见上面"产物名"那段注释）
TARBALL="${ROOT}/universal-shop-v${VERSION}-${GIT_SHA}.tar.gz"
if [[ ! -f "$TARBALL" ]]; then
  # 第 85 轮：**不再**用 `ls -1t universal-shop-v*.tar.gz` 通配兜底。
  # 那个兜底会捡到上一版留下的旧包（甚至几个月前的老包）——
  # 产物名里的 commit sha 对不上却照样上传，服务器上跑的是"不知道是哪次提交"的代码，
  # 出事时连回滚目标都找不到。
  # 找不到**带 commit sha** 的产物 = 打包没成功 → 直接失败，让人重新打包。
  echo "❌ 未找到打包产物：${TARBALL}"
  echo "   （不再用通配兜底 —— 旧包会被误当成这次的产物上传）"
  echo "   请重新打包：bash package.sh"
  exit 1
fi
# 解压出来的目录名 = 产物名去掉 .tar.gz
PKG_DIR="$(basename "${TARBALL:-}" .tar.gz)"

if [[ -z "$TARBALL" || ! -f "$TARBALL" ]]; then
  echo "❌ 未找到打包产物（期望 ${ROOT}/universal-shop-v${VERSION}-${GIT_SHA}.tar.gz）"
  exit 1
fi
echo "📦 使用产物: $(basename "$TARBALL")（目录 ${PKG_DIR}）"

echo "📤 2/4 上传压缩包..."
"${RSYNC_SSH[@]}" "$TARBALL" "${DEPLOY_USER}@${DEPLOY_HOST}:/tmp/${PKG_DIR}.tar.gz"

echo "🔧 3/4 在服务器解压并执行 deploy-on-server.sh..."
REMOTE_RC=0
"${SSH_BASE[@]}" "${DEPLOY_USER}@${DEPLOY_HOST}" \
  env \
    DEPLOY_PATH="$DEPLOY_PATH" \
    PKG_DIR="$PKG_DIR" \
    DEPLOY_UPGRADE_SKIP_NPM="$DEPLOY_UPGRADE_SKIP_NPM" \
    DEPLOY_PG_BACKUP="$DEPLOY_PG_BACKUP" \
    DEPLOY_KEEP_RELEASES="$DEPLOY_KEEP_RELEASES" \
    DEPLOY_ROLLBACK_ON_FAILURE="$DEPLOY_ROLLBACK_ON_FAILURE" \
    DEPLOY_NODE_BIN="$DEPLOY_NODE_BIN" \
    DEPLOY_HEALTH_TIMEOUT="$DEPLOY_HEALTH_TIMEOUT" \
    DEPLOY_HEALTH_DELAY="$DEPLOY_HEALTH_DELAY" \
    DEPLOY_HEALTH_RETRIES="$DEPLOY_HEALTH_RETRIES" \
    DEPLOY_ROLLBACK_GRACE="$DEPLOY_ROLLBACK_GRACE" \
    DEPLOY_ROLLBACK_HEALTH_TIMEOUT="$DEPLOY_ROLLBACK_HEALTH_TIMEOUT" \
    DEPLOY_ALLOW_IRREVERSIBLE="$DEPLOY_ALLOW_IRREVERSIBLE" \
    OSS_ACCESS_KEY_ID="${OSS_ACCESS_KEY_ID:-}" \
    OSS_ACCESS_KEY_SECRET="${OSS_ACCESS_KEY_SECRET:-}" \
    OSS_BUCKET="${OSS_BUCKET:-}" \
    OSS_ENDPOINT="${OSS_ENDPOINT:-}" \
    OSS_PREFIX="${OSS_PREFIX:-}" \
  bash -s <<'REMOTE' || REMOTE_RC=$?
set -euo pipefail
TS=$(date +%Y%m%d%H%M%S)
TARBALL="/tmp/${PKG_DIR}.tar.gz"
if [[ ! -f "$TARBALL" ]]; then
  echo "❌ 未找到上传包: $TARBALL"
  exit 1
fi
# 第 85 轮：临时目录改用 mktemp -d + trap cleanup。
# 以前是固定名 /tmp/universal-shop-deploy-<时间戳>，而且**失败时不清理** ——
# 每次失败部署都在 /tmp 里留一个目录（服务器巡检报的"遗留临时文件"就是这么攒出来的）。
STAGE="$(mktemp -d /tmp/universal-shop-deploy.XXXXXX)"
# 第 86 轮：上传到 /tmp 的**产物包本身**也要删 —— 以前只删暂存目录，
# 于是每次部署都在 /tmp 留一个 2.5~2.7MB 的 tar.gz（这台机器上已经攒了 9 个）。
cleanup_stage() { rm -rf "${STAGE}"; rm -f "${TARBALL}"; }
trap cleanup_stage EXIT
# 忽略 Mac 打包产生的未知 PAX 关键字（如 LIBARCHIVE.xattr.com.apple.provenance），GNU tar 1.23+ 支持
if tar --help 2>&1 | grep -q 'no-unknown-keyword'; then
  tar --warning=no-unknown-keyword -xzf "$TARBALL" -C "${STAGE}"
else
  tar -xzf "$TARBALL" -C "${STAGE}"
fi
SRC="${STAGE}/${PKG_DIR}"
if [[ ! -d "${SRC}" ]]; then
  echo "❌ 解压后未找到 ${SRC}"
  exit 1
fi
# 部署本身（失败也要往下走：下面还有一步只读的 dry-run 要跑）
DEPLOY_RC=0
# ⚠️ `< /dev/null`（第 86 轮修）：远端脚本是用 `bash -s` 从 **stdin** 读的，
#   而 deploy-on-server.sh 的子进程（npm ci / pm2 / node）会继承同一个 stdin ——
#   一旦有谁读了 stdin，就把**远端脚本剩下的部分吃掉**，远端提前结束、ssh 返回 0，
#   本机于是把失败当成功（这次部署就是这么变成「4/4 完成」的）。
bash "${SRC}/scripts/deploy-on-server.sh" --deploy-path "${DEPLOY_PATH}" --source "${SRC}" < /dev/null || DEPLOY_RC=$?

# ---------------------------------------------------------------------------
# 历史凭据清理：**只跑 dry-run**（第 85 轮加）
# ---------------------------------------------------------------------------
# 为什么放在这里、而且只在服务器上跑：
#   生产 operation_logs 里还留着历史明文临时密码（审计表保留期 730 天），
#   清理工具是 scripts/db/redact-operation-log-credentials.mjs。
#   它**默认就是 dry-run** —— 只打印命中行数与动作名，**绝不打印任何值**；
#   要真清必须显式加 --apply。
#
#   部署流程**只跑 dry-run**：把"还有多少行待清"摆到部署日志里，
#   由人核对后**手工**执行 --apply。
#   清库这种事不该由部署脚本顺手做掉 —— 那是不可逆的数据变更。
#
#   必须等部署完成：新版本目录里才有 node_modules 与 .env 软链，
#   脚本靠 dotenv 从 cwd 读 .env 拿 DATABASE_URL。
echo "🔍 历史凭据清理 dry-run（只读；部署流程**不会**自动清库）..."
NODE_BIN="${DEPLOY_NODE_BIN:-/usr/local/bin/node}"
[[ -x "$NODE_BIN" ]] || NODE_BIN="$(command -v node || echo node)"
REDACT_SCRIPT="${DEPLOY_PATH}/current/scripts/db/redact-operation-log-credentials.mjs"
if [[ -f "$REDACT_SCRIPT" ]]; then
  REDACT_OUT=""
  REDACT_RC=0
  REDACT_OUT="$(cd "${DEPLOY_PATH}/current" && "$NODE_BIN" "$REDACT_SCRIPT" < /dev/null 2>&1)" || REDACT_RC=$?
  if [[ "$REDACT_RC" == "0" ]]; then
    echo "$REDACT_OUT"
    echo "   ↑ 上面是 dry-run 结果（只打印命中行数与动作名，不打印任何值）"
    echo "   要真清请**人工**执行："
    echo "     cd ${DEPLOY_PATH}/current && ${NODE_BIN} scripts/db/redact-operation-log-credentials.mjs --apply"
  else
    echo "   ⚠️ dry-run 没跑成（退出码 ${REDACT_RC}；不影响部署，请人工到服务器上执行）"
    echo "$REDACT_OUT" | tail -5
  fi
else
  echo "   ⚠️ 当前版本里没有 scripts/db/redact-operation-log-credentials.mjs —— 跳过（请人工确认）"
fi

if [[ "$DEPLOY_RC" != "0" ]]; then
  echo "❌ 服务器端部署失败（退出码 ${DEPLOY_RC}）"
  exit "${DEPLOY_RC}"
fi
REMOTE

# ⚠️ 远端失败必须让本机也失败（第 86 轮修）：以前这里不看 ssh 的退出码，
#   远端被闸门中止了也照样打印「4/4 完成」并返回 0 —— 失败被当成成功。
if [[ "${REMOTE_RC:-0}" != "0" ]]; then
  echo ""
  echo "❌ 服务器端部署失败（退出码 ${REMOTE_RC}）—— 本机流程到此为止"
  exit "${REMOTE_RC}"
fi

echo ""
echo "4/4 完成。"
echo "   公网访问: ${DEPLOY_PUBLIC_URL}"
echo "   健康检查: curl -s ${DEPLOY_PUBLIC_URL}/api/health"
echo "   前端构建信息（核对 index 是否为新部署）:"
echo "     curl -s ${DEPLOY_PUBLIC_URL}/api/portal-build"
echo "     curl -s http://${DEPLOY_HOST}:3000/api/portal-build"
echo "   若 portalIndexModified 很旧或域名与直连 IP 不一致，多为 Nginx/ CDN 未指向本机 dist（见 scripts/nginx-portal-proxy.example.conf）"
echo ""
echo "💡 说明:"
echo "   - 首次部署：安装依赖、执行 production-deploy-setup、PM2 启动并写入 ${DEPLOY_PATH}/.deploy_initialized"
echo "   - 增量部署：默认跳过 npm（deploy.env 中 DEPLOY_UPGRADE_SKIP_NPM=false 可强制安装依赖）"
echo "   - 不使用 sequelize.sync({ force:true })；增量 DDL 见 scripts/db/patches/ 与 scripts/db/init/sqlite-init-reference.sql"
echo "   - 生产环境不重置管理员密码；每次部署前打 PG 快照 database/backups/pg-dump.predeploy.<时间戳>.sql.gz"
