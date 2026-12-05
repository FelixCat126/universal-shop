#!/usr/bin/env bash
# =============================================================================
# 服务器端部署入口（由 deploy-aliyun.sh 解压包后调用，勿单独在开发机执行）
#
# 重要变更（2026-05）：本项目已彻底切换到 PostgreSQL，移除 SQLite。
# - 全新部署：要求 .env 含 DATABASE_URL；不再创建 database/shop.sqlite
# - 旧站升级：若检测到旧版 SQLite 但未跑过迁移（无 .pg_migration_done），
#   本脚本会拒绝继续，提示先执行 scripts/migrate-prod-to-postgres.sh
#
# 重要变更（第 73 轮）：**版本目录 + 自动回滚**
# - 旧做法：`rsync --delete` 直接覆盖 DEPLOY_PATH → 旧版本被**物理覆盖**，回不去。
#   一旦新版本起不来（依赖装不上、接口 500、迁移不兼容），只能靠人工回忆去改代码。
# - 新做法：代码进 `releases/<时间戳>-<commit>/`，`current` 软链指向当前版本；
#   **共享数据**（.env / database / public/uploads / logs / ssl）**仍留在 DEPLOY_PATH**，
#   在每个 release 里软链过去 —— 这样老的扁平目录结构也能平滑迁过来（不用重装）。
# - 健康检查失败 → 自动把 `current` 切回上一个版本并重启 PM2 → 部署判失败（非零退出）。
#   以前这一步是 "best-effort"：5 次 curl 失败只打印一个 ⚠️，脚本照样退出 0 ——
#   CI/人工都以为部署成功了，实际上服务是挂的。
#
# 用法:
#   bash scripts/deploy-on-server.sh --deploy-path /path/to/app --source /tmp/stage/universal-shop-v1.2.0-abc1234
#
# 环境变量（可选）:
#   DEPLOY_UPGRADE_SKIP_NPM   非首次部署是否跳过依赖安装（默认 true；依赖变更请设 false）
#   DEPLOY_PG_BACKUP          部署前用 pg_dump 做快照（**默认 1=开**；显式设 0 才关）
#   DEPLOY_KEEP_RELEASES      保留最近几个版本（默认 5；>=2 才有回滚价值）
#   DEPLOY_ROLLBACK_ON_FAILURE 健康检查/初始化失败时是否自动回切上一版本（默认 1）
#   DEPLOY_HEALTH_RETRIES     健康检查重试次数（默认 10）
#   DEPLOY_HEALTH_DELAY       健康检查重试间隔秒（默认 3）
# =============================================================================

set -euo pipefail

DEPLOY_PATH=""
SOURCE_DIR=""
RELEASE_ID_ARG=""
SKIP_NPM_ON_UPGRADE="${DEPLOY_UPGRADE_SKIP_NPM:-true}"
# 部署前 PG 快照：**默认开**（第 73 轮改的）。
# 为什么改：以前默认关 → 生产上"看起来有备份流程"，其实一次快照都没落过；
# 出了问题才发现没有回滚点。快照本身很轻（一��库十几 MB），失败也只是"没有回滚点"，
# 不该让部署停摆，所以失败只告警不中止。确实要关（磁盘紧张 / 演练）时显式 DEPLOY_PG_BACKUP=0。
DEPLOY_PG_BACKUP="${DEPLOY_PG_BACKUP:-1}"
# 保留几个历史版本
KEEP_RELEASES="${DEPLOY_KEEP_RELEASES:-5}"
# 健康检查/初始化失败时是否自动回滚
ROLLBACK_ON_FAILURE="${DEPLOY_ROLLBACK_ON_FAILURE:-1}"
# 健康检查重试次数与间隔
HEALTH_RETRIES="${DEPLOY_HEALTH_RETRIES:-10}"
HEALTH_DELAY="${DEPLOY_HEALTH_DELAY:-3}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --deploy-path) DEPLOY_PATH="${2:?}"; shift 2;;
    --source) SOURCE_DIR="${2:?}"; shift 2;;
    --release-id) RELEASE_ID_ARG="${2:?}"; shift 2;;
    *) echo "未知参数: $1"; exit 1;;
  esac
done

if [[ -z "$DEPLOY_PATH" || -z "$SOURCE_DIR" ]]; then
  echo "用法: $0 --deploy-path /app --source /path/to/universal-shop-vX.Y.Z-<sha>"
  exit 1
fi

if [[ ! -d "$SOURCE_DIR" ]]; then
  echo "❌ 源码包目录不存在: $SOURCE_DIR"
  exit 1
fi

# DEPLOY_PATH 必须是绝对路径：软链（current / 共享数据）与 PM2 的 cwd 都基于它算相对路径
if [[ "${DEPLOY_PATH:0:1}" != "/" ]]; then
  DEPLOY_PATH="$(cd "$DEPLOY_PATH" && pwd)"
fi
DEPLOY_PATH="${DEPLOY_PATH%/}"

TS="$(date +%Y%m%d%H%M%S)"

# --------------------------------------------------------------------------
# 0. 解析版本信息（打包时写进 .release-info；老包没有就退化成 unknown）
# --------------------------------------------------------------------------
RELEASE_COMMIT="unknown"
RELEASE_VERSION=""
if [[ -f "${SOURCE_DIR}/.release-info" ]]; then
  RELEASE_COMMIT="$(grep -E '^commit=' "${SOURCE_DIR}/.release-info" | tail -n 1 | cut -d '=' -f 2- || true)"
  RELEASE_VERSION="$(grep -E '^version=' "${SOURCE_DIR}/.release-info" | tail -n 1 | cut -d '=' -f 2- || true)"
fi
[[ -n "$RELEASE_COMMIT" ]] || RELEASE_COMMIT="unknown"

# 版本目录名：时间戳在前 → 同一个 commit 连续部署两次也不会撞名；
# commit 在后 → 一眼能看出这是哪个版本。
RELEASE_ID="${RELEASE_ID_ARG:-${TS}-${RELEASE_COMMIT}}"
RELEASES_DIR="${DEPLOY_PATH}/releases"
RELEASE_DIR="${RELEASES_DIR}/${RELEASE_ID}"
CURRENT_LINK="${DEPLOY_PATH}/current"

IS_FIRST="0"
if [[ ! -f "${DEPLOY_PATH}/.deploy_initialized" ]]; then
  IS_FIRST="1"
fi

echo "📂 部署根目录: ${DEPLOY_PATH}"
echo "📦 软件包源: ${SOURCE_DIR}"
echo "🗂  版本目录: ${RELEASE_ID}（commit=${RELEASE_COMMIT}${RELEASE_VERSION:+ version=${RELEASE_VERSION}}）"
if [[ "$IS_FIRST" == "1" ]]; then
  echo "🆕 检测到首次部署（无 .deploy_initialized）"
else
  echo "🔄 增量部署（依赖变更时设 DEPLOY_UPGRADE_SKIP_NPM=false 触发依赖安装）"
fi

mkdir -p "${DEPLOY_PATH}/database/backups" "${DEPLOY_PATH}/public/uploads" "${DEPLOY_PATH}/logs"

# --------------------------------------------------------------------------
# 1. SQLite → PG 迁移闸门：旧库存在但未迁移则拒绝继续
# --------------------------------------------------------------------------
SQLITE_PATH="${DEPLOY_PATH}/database/shop.sqlite"
PG_DONE_MARK="${DEPLOY_PATH}/.pg_migration_done"

if [[ -f "$SQLITE_PATH" && ! -f "$PG_DONE_MARK" ]]; then
  cat <<EOF
❌ 检测到旧版 SQLite 数据但尚未迁移到 PostgreSQL：
   ${SQLITE_PATH}

本版本已彻底移除 SQLite。请先在服务器上执行一次性迁移：

   cd ${DEPLOY_PATH}
   bash scripts/migrate-prod-to-postgres.sh \\
       --pg-host <RDS地址或127.0.0.1> \\
       --pg-port 5432 \\
       --pg-db shop_prod \\
       --pg-user shop_app \\
       --pg-password '<强密码>'

   迁移成功后会生成 .pg_migration_done 文件，再重新跑本部署即可。
EOF
  exit 1
fi

if [[ -f "$PG_DONE_MARK" ]]; then
  echo "✅ 已有 PG 迁移完成标记: $PG_DONE_MARK"
fi

# --------------------------------------------------------------------------
# 2. 记住"上一个版本"（回滚目标）
# --------------------------------------------------------------------------
PREV_RELEASE=""
if [[ -L "$CURRENT_LINK" ]]; then
  PREV_TARGET="$(readlink "$CURRENT_LINK" || true)"
  if [[ -n "$PREV_TARGET" ]]; then
    if [[ "$PREV_TARGET" = /* ]]; then
      PREV_RELEASE="$PREV_TARGET"
    else
      PREV_RELEASE="${DEPLOY_PATH}/${PREV_TARGET}"
    fi
  fi
fi
if [[ -n "$PREV_RELEASE" ]]; then
  echo "🧭 上一个版本（回滚目标）: ${PREV_RELEASE}"
else
  echo "🧭 没有历史版本（首次用新结构）—— 本次失败无法自动回滚"
fi

# --------------------------------------------------------------------------
# 3. 备份策略
#    - 旧 SQLite 文件（如果还在）：保留为冷备份，防回滚
#    - PG 数据：pg_dump 快照（DEPLOY_PG_BACKUP，默认开）
# --------------------------------------------------------------------------
echo "💾 备份阶段..."

if [[ -f "$SQLITE_PATH" && -f "$PG_DONE_MARK" ]]; then
  echo "   ℹ️  旧 SQLite 已留作回滚冷备：$SQLITE_PATH（PG 稳定一段时间后可手动清理）"
fi

if [[ "$DEPLOY_PG_BACKUP" == "1" ]]; then
  #
  # 用 scripts/db/pg-lib.sh 的 pg_dump_stream，**不要**直接调宿主机的 pg_dump。
  #
  # 为什么（第 71 轮）：
  #   生产 PG 跑在 docker 容器 `universal-shop-pg`（postgres:16-alpine），
  #   **宿主机没有 psql/pg_dump**（源里只有 PG 13 客户端，装了也导不出 16 的库）。
  #   原来这段直接 `command -v pg_dump` 判断 → 找不到就"跳过备份" →
  #   **部署前快照其实一直在空转**（服务器上只剩 2 份 8 月/10 月的）。
  #
  # pg-lib.sh 会自动判定：宿主有 pg_dump 就直连，否则 `docker exec` 进容器用**同版本**的 pg_dump ✓
  #
  if [[ -f "${DEPLOY_PATH}/.env" ]]; then
    DB_URL_LINE="$(grep -E '^DATABASE_URL=' "${DEPLOY_PATH}/.env" | tail -n 1 | cut -d '=' -f 2- | sed 's/^"//; s/"$//' || true)"
  else
    DB_URL_LINE=""
  fi
  if [[ -n "$DB_URL_LINE" ]]; then
    DUMP_FILE="${DEPLOY_PATH}/database/backups/pg-dump.predeploy.${TS}.sql.gz"
    echo "   📥 部署前快照 → ${DUMP_FILE}"
    # pg-lib.sh 在哪：第 73 轮起代码进了 releases/<id>/，老结构里它在 DEPLOY_PATH 根下。
    #   两个位置都试 —— 少找一个就意味着"部署前快照静默失效"（第 71 轮踩过这个坑）。
    PG_LIB=""
    for cand in "${PREV_RELEASE:-}/scripts/db/pg-lib.sh" "${RELEASE_DIR}/scripts/db/pg-lib.sh" "${DEPLOY_PATH}/scripts/db/pg-lib.sh"; do
      if [[ -n "$cand" && -f "$cand" ]]; then PG_LIB="$cand"; break; fi
    done
    if [[ -n "$PG_LIB" ]]; then
      # shellcheck source=scripts/db/pg-lib.sh
      source "$PG_LIB" 2>/dev/null || true
    fi
    if declare -F pg_dump_stream >/dev/null 2>&1; then
      # ⚠️ 管道失败**不能中断部署**（set -euo pipefail 下会）——
      #    快照失败只是"没有回滚点"，不该让代码停在"已同步、未重启"的半截状态。
      #    所以这里显式吞掉退出码，失败由下面的校验判定。
      ( pg_dump_stream "$DB_URL_LINE" 2>/dev/null || true ) | gzip > "$DUMP_FILE" || true
      # 校验：**解开后必须有实际内容**。
      #   光看 "文件非空 + gzip -t 通过" 是不够的 ——
      #   一个**空的 gzip 流**只有 20 字节，gzip -t 照样通过（实测踩过）。
      DUMP_BYTES="$(gzip -dc "$DUMP_FILE" 2>/dev/null | wc -c | tr -d ' ')"
      if [[ "${DUMP_BYTES:-0}" -gt 1024 ]]; then
        echo "   ✅ 部署前快照完成（$(du -h "$DUMP_FILE" | cut -f1)，解压 ${DUMP_BYTES} 字节）"
      else
        echo "   ⚠️ 部署前快照**内容为空**（解压 ${DUMP_BYTES:-0} 字节）—— 继续部署，但**没有回滚点**"
        echo "      （检查：PG_CONTAINER=${PG_CONTAINER:-未设置} / PG_MODE=${PG_MODE:-未设置}）"
        rm -f "$DUMP_FILE"
      fi
    else
      echo "   ⚠️ 找不到 scripts/db/pg-lib.sh（试过：上一个版本 / 本次版本 / DEPLOY_PATH），跳过部署前快照"
    fi
  else
    echo "   ⚠️ .env 未找到 DATABASE_URL，跳过部署前快照"
  fi
elif [[ "$DEPLOY_PG_BACKUP" == "0" ]]; then
  echo "   ⚠️ 已显式关闭部署前快照（DEPLOY_PG_BACKUP=0）—— 这次部署**没有回滚点**"
fi

# --------------------------------------------------------------------------
# 4. 准备版本目录（releases/<id>/）+ 共享数据软链
# --------------------------------------------------------------------------
echo "📦 准备版本目录: ${RELEASE_DIR}"
mkdir -p "${RELEASES_DIR}"

# 4.1 首次迁移：把老的扁平目录登记成一个"版本"，好让本次失败还能回滚回去。
#     做法不是搬文件（搬 = 有风险），而是**软链** DEPLOY_PATH 下的每个条目：
#     releases/legacy-<ts>/src -> ../../src …… 老的代码原地不动，随时能切回去。
LEGACY_RELEASE_DIR=""
create_legacy_release () {
  LEGACY_RELEASE_DIR="${RELEASES_DIR}/legacy-${TS}"
  mkdir -p "$LEGACY_RELEASE_DIR"
  local entry base
  # dotglob：把 .env / .deps-hash 这些点文件也纳进来
  shopt -s dotglob nullglob
  for entry in "${DEPLOY_PATH}"/*; do
    base="$(basename "$entry")"
    case "$base" in
      releases|current) continue;;
    esac
    rm -f "${LEGACY_RELEASE_DIR}/${base}" 2>/dev/null || true
    ln -s "../../${base}" "${LEGACY_RELEASE_DIR}/${base}"
  done
  shopt -u dotglob nullglob
  echo "   🧓 已把旧扁平目录登记为可回滚版本: ${LEGACY_RELEASE_DIR}"
}

# `-L` 也要看：current 可能是**悬空软链**（指向的版本目录被删了），
# 那种情况 `-e` 是 false → 会被误判成"首次迁移"。
if [[ ! -L "$CURRENT_LINK" && ! -e "$CURRENT_LINK" ]]; then
  # 没有 current → 这是第一次用新结构。
  # 如果 DEPLOY_PATH 下已经有代码（老部署），先把它登记成 legacy 版本。
  if [[ -e "${DEPLOY_PATH}/src" || -e "${DEPLOY_PATH}/ecosystem.config.cjs" ]]; then
    create_legacy_release
    PREV_RELEASE="$LEGACY_RELEASE_DIR"
  fi
fi

# 4.2 rsync 代码到版本目录
#     这里**不再用 --delete 覆盖 DEPLOY_PATH**，而是每次铺一个全新的版本目录 ——
#     旧版本原样留在 releases/ 里，回滚时只要切软链。
#     排除清单 = "服务器上有、包里没有"的东西（共享数据），
#     它们由下面的软链接接回去，不能被包里的空目录覆盖掉。
rm -rf "$RELEASE_DIR"
mkdir -p "$RELEASE_DIR"
rsync -a \
  --exclude 'database/' \
  --exclude 'public/uploads/' \
  --exclude '.env' \
  --exclude 'node_modules/' \
  --exclude 'logs/' \
  --exclude 'ssl/' \
  --exclude '.pg_migration_done' \
  --exclude '.deploy_initialized' \
  --exclude '.deps-hash' \
  "${SOURCE_DIR}/" "${RELEASE_DIR}/"

# 4.3 共享数据软链：代码在 releases 里，**数据仍然留在 DEPLOY_PATH**（原位置不变）
#     这样老结构（.env / database / uploads / logs / node_modules 都在 DEPLOY_PATH 下）
#     迁过来之后，那些路径继续可用，不用搬数据、不用改 Nginx、不用改 systemd。
link_shared () {
  local name="$1" target="${DEPLOY_PATH}/$1" link="${RELEASE_DIR}/$1"
  if [[ -e "$target" ]]; then
    rm -rf "$link" 2>/dev/null || true
    ln -s "../../$1" "$link"
  fi
}
link_shared ".env"
link_shared "database"
link_shared "logs"
link_shared "ssl"
mkdir -p "${RELEASE_DIR}/public"
link_shared "public/uploads"
echo "   🔗 共享数据软链已就位（.env / database / logs / ssl / public/uploads）"

if [[ ! -f "${DEPLOY_PATH}/.env" ]] && [[ -f "${RELEASE_DIR}/env.example" ]]; then
  cp "${RELEASE_DIR}/env.example" "${DEPLOY_PATH}/.env"
  echo "📝 已从 env.example 创建 .env，请登录服务器核对 DATABASE_URL / JWT_SECRET / INIT_SECRET / CAPTCHA_SECRET 等"
fi

# --------------------------------------------------------------------------
# 5. .env 健康检查（必须含 DATABASE_URL）
# --------------------------------------------------------------------------
if ! grep -qE "^DATABASE_URL=postgres" "${DEPLOY_PATH}/.env"; then
  cat <<EOF
❌ .env 中未找到有效的 DATABASE_URL=postgres://... 配置

请编辑 ${DEPLOY_PATH}/.env：
  DATABASE_URL=postgres://shop_app:<密码>@<RDS地址>:5432/shop_prod
  PG_SSL=true                # 阿里云 RDS 一般需要
  JWT_SECRET=...             # 32+ 随机字符
  INIT_SECRET=...
  CAPTCHA_SECRET=...
  ALLOWED_ORIGINS=https://your-domain.com
  TRUST_PROXY=1

修改完成后再次运行本部署。
EOF
  exit 1
fi

# --------------------------------------------------------------------------
# 6. 生产依赖（npm ci）
# --------------------------------------------------------------------------
# 为什么用 npm ci 而不是 npm install：
#   - npm install 会**改写 package-lock.json**（本地那份和服务器装出来的不一致，
#     下次再装又是另一个树，"锁文件"就失去意义了）；
#   - npm ci **严格按 lock 装**，lock 与 package.json 不一致时直接报错 ——
#     这正是我们要的：发布包里的 lock 必须和 package.json 对得上。
RUN_NPM="0"
DEPS_HASH_FILE="${RELEASE_DIR}/.deps-hash"
LEGACY_DEPS_HASH_FILE="${DEPLOY_PATH}/.deps-hash"

if [[ "$IS_FIRST" == "1" ]]; then
  RUN_NPM="1"
  echo "📦 首次部署：npm ci --omit=dev ..."
elif [[ "${SKIP_NPM_ON_UPGRADE}" != "true" && "${SKIP_NPM_ON_UPGRADE}" != "1" ]]; then
  RUN_NPM="1"
  echo "📦 增量部署：DEPLOY_UPGRADE_SKIP_NPM=false → 执行 npm ci --omit=dev ..."
else
  # 自动检测依赖是否变化（第 41 轮）。
  # 为什么不能只靠开关：依赖升级后如果没人记得把
  # DEPLOY_UPGRADE_SKIP_NPM 改成 false，部署会"成功"，
  # 但服务器上跑的还是**旧版本依赖** —— 代码与依赖不一致，
  # 而且这种不一致**不报错**，要到出问题时才发现。
  # 做法：比较 package-lock.json 的哈希，与上次部署记录的哈希不同就装。
  NEW_DEPS_HASH=""
  if [[ -f "${RELEASE_DIR}/package-lock.json" ]]; then
    if command -v sha256sum >/dev/null 2>&1; then
      NEW_DEPS_HASH="$(sha256sum "${RELEASE_DIR}/package-lock.json" | awk '{print $1}')"
    else
      NEW_DEPS_HASH="$(shasum -a 256 "${RELEASE_DIR}/package-lock.json" | awk '{print $1}')"
    fi
  fi
  OLD_DEPS_HASH=""
  if [[ -n "$PREV_RELEASE" && -f "${PREV_RELEASE}/.deps-hash" ]]; then
    OLD_DEPS_HASH="$(cat "${PREV_RELEASE}/.deps-hash")"
  elif [[ -f "$LEGACY_DEPS_HASH_FILE" ]]; then
    OLD_DEPS_HASH="$(cat "$LEGACY_DEPS_HASH_FILE")"
  fi
  if [[ -n "$NEW_DEPS_HASH" && "$NEW_DEPS_HASH" != "$OLD_DEPS_HASH" ]]; then
    RUN_NPM="1"
    echo "📦 检测到依赖变化（lock 哈希不同）→ 自动执行 npm ci --omit=dev ..."
  else
    echo "⏭️  增量部署：依赖未变化，跳过依赖安装"
  fi
fi

cd "${RELEASE_DIR}"

if [[ "$RUN_NPM" == "1" ]]; then
  echo "📦 安装生产依赖：npm ci --omit=dev（严格按 package-lock.json，不改写 lock）"
  if ! npm ci --omit=dev --silent; then
    echo "❌ npm ci 失败（package-lock.json 与 package.json 不一致，或网络/源不可用）" >&2
    echo "   已回滚到部署前的状态（本次版本目录会被清理）" >&2
    rm -rf "${RELEASE_DIR}"
    exit 1
  fi
  # 已切到 PG，确保 sqlite3 二进制不再残留
  if [[ -d "${RELEASE_DIR}/node_modules/sqlite3" ]]; then
    echo "🧹 检测到残留 sqlite3 模块，清理..."
    npm uninstall --no-save --silent sqlite3 2>/dev/null || true
  fi
  # 运行时兼容性检查（第 41 轮）：
  # 依赖"能在当前 Node 上加载"只有 import 一下才知道，而 npm ci 不做这种检查。
  # universal-shop 生产进程使用 Node 22（/usr/local/bin/node），
  # 同机其它项目仍可能是 Node 18 —— 必须检查**实际部署运行时**
  # （第 41 轮就因为 file-type 22 的依赖用了 Node 20+ 的正则标志，
  #   导致服务启动即崩、PM2 重启 200+ 次）。
  # 这里在**重启服务之前**检查，不兼容就中止部署：服务继续跑旧版本依赖。
  if [[ -f "${RELEASE_DIR}/scripts/check-runtime-compat.mjs" ]]; then
    if ! node "${RELEASE_DIR}/scripts/check-runtime-compat.mjs"; then
      echo "❌ 生产依赖在当前 Node 上不兼容 —— 中止部署（服务保持旧依赖继续运行）" >&2
      rm -rf "${RELEASE_DIR}"
      exit 1
    fi
  fi
else
  # 依赖没变 → 不用重装，但**新版本目录得有 node_modules 才能跑**。
  # 从上一个版本硬链接复制（-l 几乎不占磁盘，几秒完成）；
  # 这样每个版本的依赖是**独立的**，回滚时依赖也跟着回滚，不会出现
  # "代码回滚了、依赖还是新的"这种最难查的组合。
  if [[ -n "$PREV_RELEASE" && -d "${PREV_RELEASE}/node_modules" ]]; then
    echo "📦 复用上一个版本的依赖（硬链接复制，不重新下载）"
    mkdir -p "${RELEASE_DIR}/node_modules"
    cp -al "${PREV_RELEASE}/node_modules/." "${RELEASE_DIR}/node_modules/" 2>/dev/null \
      || cp -a "${PREV_RELEASE}/node_modules/." "${RELEASE_DIR}/node_modules/" \
      || echo "   ⚠️ 依赖复制失败（新版本目录将没有 node_modules）"
  else
    echo "📦 依赖未变化但没有可复用的 node_modules → 执行 npm ci --omit=dev"
    npm ci --omit=dev --silent
  fi
fi

# 记录本次依赖指纹：下次部署据此判断"依赖有没有变"
# （两处都写：版本目录内的副本 + DEPLOY_PATH 根下的旧位置，老工具仍能读到）
if [[ -f "${RELEASE_DIR}/package-lock.json" ]]; then
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "${RELEASE_DIR}/package-lock.json" | awk '{print $1}' > "$DEPS_HASH_FILE"
    sha256sum "${RELEASE_DIR}/package-lock.json" | awk '{print $1}' > "$LEGACY_DEPS_HASH_FILE"
  else
    shasum -a 256 "${RELEASE_DIR}/package-lock.json" | awk '{print $1}' > "$DEPS_HASH_FILE"
    shasum -a 256 "${RELEASE_DIR}/package-lock.json" | awk '{print $1}' > "$LEGACY_DEPS_HASH_FILE"
  fi
fi

# --------------------------------------------------------------------------
# 7. PG sync + SQL 补丁（幂等）
# --------------------------------------------------------------------------
echo "🌱 PostgreSQL 模型同步 + SQL 补丁（幂等；不重置管理员密码）..."
# setup 失败时不能让服务停着：新的版本目录已经铺好，
# 但 **current 还没切过去** → 服务仍是老版本在跑（可用）。
# 这里的处理：记失败 → 后面回滚（current 不切）→ 以非零码退出让 CI/人工感知。
SETUP_OK=1
if ! NODE_ENV=production node scripts/production-deploy-setup.mjs; then
  SETUP_OK=0
  echo "❌ 数据库准备/种子步骤失败（详见上方错误）" >&2
  echo "   仍会尝试拉起服务以保持可用性；请修复后重新执行部署" >&2
fi

# --------------------------------------------------------------------------
# 8. 切换 current + PM2 启动/重启
# --------------------------------------------------------------------------
# 8.1 清理"部署到别处"的重复 PM2 进程
#     同一个应用被部署到多个目录时，PM2 里会有多份 universal-shop，
#     它们抢同一个端口 → 谁先起来另一个就 502。
#     判定：cwd 在 DEPLOY_PATH 之下（含 DEPLOY_PATH 本身和 releases/*）的留下，
#     其它的一律删掉 —— 新结构下 current/旧版本目录都在 DEPLOY_PATH 之下，不会被误删。
if command -v pm2 >/dev/null 2>&1; then
  export DEPLOY_PATH
  pm2 jlist 2>/dev/null \
    | node -e '
        let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
          try {
            const list = JSON.parse(s);
            const target = process.env.DEPLOY_PATH || "";
            for (const p of list) {
              if (p && p.name === "universal-shop") {
                const cwd = (p.pm2_env && (p.pm2_env.pm_cwd || p.pm2_env.cwd)) || "";
                // cwd 读不到时保守处理（KEEP）：删错了会直接停掉正在服务的进程
                const inDeploy = cwd === target || (target && cwd.startsWith(target + "/"));
                const tag = (!cwd || inDeploy) ? "KEEP" : "DELETE";
                console.log(`${tag} ${p.pm_id} ${cwd}`);
              }
            }
          } catch (e) { console.error("jlist parse fail:", e.message); }
        });
      ' \
    | while read -r tag pmid cwd; do
        if [[ "$tag" == "DELETE" ]]; then
          echo "   pm2 delete $pmid ($cwd)"
          pm2 delete "$pmid" >/dev/null 2>&1 || true
        fi
      done
fi

echo "🚀 切换 current 并 PM2 启动/重启..."
export NODE_ENV=production
cd "${RELEASE_DIR}"
# 旧版本生成的是 ecosystem.config.js（ESM 项目里 PM2 加载不了）→ 删掉，避免误用
rm -f ecosystem.config.js

# 先把 current 指到新版本，再让 PM2 用新版本的配置重启 —— 顺序反了的话，
# PM2 还按老 cwd 跑，回滚时又要再切一次。
ln -sfn "releases/${RELEASE_ID}" "$CURRENT_LINK"
echo "   🔗 current → releases/${RELEASE_ID}"

if command -v pm2 >/dev/null 2>&1; then
  if pm2 describe universal-shop >/dev/null 2>&1; then
    # 带配置文件 reload：PM2 才会**重新应用**配置（如 kill_timeout、cwd）。
    # `pm2 reload universal-shop` 用的是 PM2 内存里的旧配置，
    # 改了 ecosystem.config.cjs 不会生效（kill_timeout 之类）。
    # ⚠️ 配置文件必须是 .cjs：项目 package.json 是 "type": "module"，
    # .js 会被 Node 当 ESM，PM2 用 require() 加载会 ERR_REQUIRE_ESM →
    # reload 失败 → 老进程已停、新进程没起 → 服务 502。
    if [[ -f ecosystem.config.cjs ]]; then
      pm2 reload ecosystem.config.cjs --update-env
    else
      pm2 reload universal-shop --update-env
    fi
  elif [[ -f ecosystem.config.cjs ]]; then
    pm2 start ecosystem.config.cjs
  else
    pm2 start src/server/index.js --name universal-shop
  fi
  pm2 save 2>/dev/null || true
  # 记下"此刻的重启次数"当基线（第 71 轮）：
  # PM2 的 restart_time 把**部署时的 reload 也算进去** → 那个数会一直涨（实测 202 次全是正常部署）。
  # 巡检要看的是**部署之后的增量**（= 崩溃重启次数），所以这里写基线。
  mkdir -p "${DEPLOY_PATH}/logs" 2>/dev/null || true
  pm2 jlist 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const a=JSON.parse(s);const p=a.find(x=>x.name==="universal-shop");console.log(p?p.pm2_env.restart_time:0)}catch(e){console.log(0)}})' \
    > "${DEPLOY_PATH}/logs/pm2-restart-baseline.txt" 2>/dev/null || true
else
  echo "⚠️  未安装 PM2，请手动: cd ${DEPLOY_PATH}/current && NODE_ENV=production node src/server/index.js"
fi

if [[ "$IS_FIRST" == "1" ]]; then
  touch "${DEPLOY_PATH}/.deploy_initialized"
  echo "✅ 已写入首次部署标记: ${DEPLOY_PATH}/.deploy_initialized"
  if command -v pm2 >/dev/null 2>&1; then
    echo "💡 若需开机自启，请在服务器执行一次（需 root）: pm2 startup 并按提示执行生成的命令"
  fi
fi

# --------------------------------------------------------------------------
# 9. 健康检查（**失败 = 部署失败** + 自动回滚）
# --------------------------------------------------------------------------
# 为什么不再是 "best-effort"：
#   以前这里 5 次 curl 失败只打印一个 ⚠️，脚本照样 exit 0 ——
#   部署"成功"了，服务却是 502，而 CI/人工都以为没事。
#   **服务不可用就是部署失败**，必须让退出码说话。
PORT_TO_CHECK="${PORT:-3000}"
HEALTH_OK="0"
HEALTH_CODE=""
HEALTH_BODY=""
if command -v curl >/dev/null 2>&1; then
  for ((i = 1; i <= HEALTH_RETRIES; i++)); do
    RESP="$(curl -s --max-time 5 -w '\n%{http_code}' "http://127.0.0.1:${PORT_TO_CHECK}/api/health" 2>/dev/null || true)"
    HEALTH_CODE="$(printf '%s' "$RESP" | tail -n 1)"
    HEALTH_BODY="$(printf '%s' "$RESP" | sed '$d')"
    # 200 且 ready:true 才算健康：
    # /api/health 在数据库未就绪时返回 503（已处理），
    # 这里再核一次 ready，避免"200 但还没就绪"被当成成功。
    if [[ "$HEALTH_CODE" == "200" ]] && printf '%s' "$HEALTH_BODY" | grep -q '"ready":true'; then
      HEALTH_OK="1"
      echo "✅ /api/health 200 OK（ready:true，第 ${i} 次探测）"
      break
    fi
    if [[ "$i" -lt "$HEALTH_RETRIES" ]]; then
      echo "   … 第 ${i}/${HEALTH_RETRIES} 次健康检查未通过（HTTP ${HEALTH_CODE:-无响应}），${HEALTH_DELAY}s 后重试"
      sleep "$HEALTH_DELAY"
    fi
  done
else
  echo "❌ 服务器上没有 curl，无法做健康检查 —— 按失败处理"
fi

# --------------------------------------------------------------------------
# 10. 失败处理：回滚到上一个可用版本
# --------------------------------------------------------------------------
rollback_to_previous () {
  if [[ "$ROLLBACK_ON_FAILURE" != "1" ]]; then
    echo "⚠️ DEPLOY_ROLLBACK_ON_FAILURE=0 —— 不自动回滚，请人工介入" >&2
    return 0
  fi
  if [[ -z "$PREV_RELEASE" || ! -d "$PREV_RELEASE" ]]; then
    echo "❌ 没有可回滚的历史版本（首次部署）—— 服务当前可能是坏的，需要人工介入" >&2
    return 1
  fi
  echo "↩️  自动回滚到上一个版本: ${PREV_RELEASE}" >&2
  ln -sfn "releases/$(basename "$PREV_RELEASE")" "$CURRENT_LINK"
  if command -v pm2 >/dev/null 2>&1; then
    (
      cd "$PREV_RELEASE" || exit 1
      export NODE_ENV=production
      if [[ -f ecosystem.config.cjs ]]; then
        pm2 reload ecosystem.config.cjs --update-env
      else
        pm2 reload universal-shop --update-env
      fi
    ) || echo "   ⚠️ PM2 回滚重载失败，请人工执行: pm2 reload universal-shop" >&2
    pm2 save 2>/dev/null || true
  fi
  echo "✅ 已回滚到: ${PREV_RELEASE}" >&2
  return 0
}

if [[ "$HEALTH_OK" != "1" ]]; then
  echo "❌ 健康检查失败（HTTP ${HEALTH_CODE:-无响应}）—— **部署判定为失败**" >&2
  echo "   响应：${HEALTH_BODY:0:300}" >&2
  rollback_to_previous || true
  exit 1
fi

if [[ "${SETUP_OK:-1}" != "1" ]]; then
  echo "❌ 部署过程中数据库准备步骤失败，部署标记为失败" >&2
  rollback_to_previous || true
  exit 1
fi

# --------------------------------------------------------------------------
# 11. 清理旧版本（保留最近 KEEP_RELEASES 个）
# --------------------------------------------------------------------------
echo "🧹 清理旧版本（保留最近 ${KEEP_RELEASES} 个）..."
if [[ -d "$RELEASES_DIR" ]]; then
  KEPT=0
  while IFS= read -r d; do
    d="${d%/}"
    [[ -z "$d" ]] && continue
    # 软链一律不删：legacy-* 是迁移期的回滚目标，别的软链可能是人工放的
    [[ -L "$d" ]] && continue
    [[ "$d" == "$RELEASE_DIR" ]] && continue
    [[ -n "$PREV_RELEASE" && "$d" == "$PREV_RELEASE" ]] && continue
    KEPT=$((KEPT + 1))
    if [[ "$KEPT" -gt "$KEEP_RELEASES" ]]; then
      echo "   🗑️  删除旧版本: $(basename "$d")"
      rm -rf "$d"
    fi
  done < <(ls -1dt "${RELEASES_DIR}"/*/ 2>/dev/null || true)
fi

echo ""
echo "✅ deploy-on-server.sh 执行完毕"
echo "   当前版本: $(readlink "$CURRENT_LINK")"
echo "   共享数据: ${DEPLOY_PATH}/.env · database/ · public/uploads/ · logs/"
echo "   回滚方法: 见 deploy/RUNTIME.md「回滚」一节"
