#!/usr/bin/env bash
# =============================================================================
# 本机一键：打包 → 上传阿里云 ECS → 在服务器执行增量/首次部署逻辑
#
# 使用方式：
#   1. cp deploy.env.example deploy.env && 填写 ECS、路径等
#   2. cp scripts/deploy-aliyun.example.sh scripts/deploy-aliyun.sh && chmod +x scripts/deploy-aliyun.sh
#   3. npm run deploy:aliyun
#
# （scripts/deploy-aliyun.sh 通常在 .gitignore 中，仅本机保留，勿提交密钥。）
#
# 依赖：本机 bash、ssh、scp、npm、node；服务器 bash、tar、rsync、node、npm、pm2（建议）
# =============================================================================

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "${ROOT}"

if [[ ! -f deploy.env ]]; then
  echo "❌ 缺少 deploy.env。请复制: cp deploy.env.example deploy.env 并填写 ECS 等信息。"
  exit 1
fi

set -a
# shellcheck source=/dev/null
source deploy.env
set +a

: "${DEPLOY_HOST:?请在 deploy.env 中设置 DEPLOY_HOST}"
: "${DEPLOY_USER:?请在 deploy.env 中设置 DEPLOY_USER}"
: "${DEPLOY_PATH:?请在 deploy.env 中设置 DEPLOY_PATH}"

SKIP_NPM="${DEPLOY_UPGRADE_SKIP_NPM:-true}"
# 部署前 PG 快照：**默认开**（第 73 轮）。要关就在 deploy.env 里写 DEPLOY_PG_BACKUP=0。
DEPLOY_PG_BACKUP="${DEPLOY_PG_BACKUP:-1}"
# 保留几个历史版本（>=2 才有回滚价值）
DEPLOY_KEEP_RELEASES="${DEPLOY_KEEP_RELEASES:-5}"
# 健康检查失败时是否自动回切上一个版本
DEPLOY_ROLLBACK_ON_FAILURE="${DEPLOY_ROLLBACK_ON_FAILURE:-1}"
VERSION="$(node -p "require('./package.json').version" 2>/dev/null || echo "1.2.0")"
# 产物名（第 73 轮起带 commit sha）：universal-shop-v<版本>-<sha>.tar.gz
# 以前产物名恒为 universal-shop-v<版本>.tar.gz —— 同一个版本反复打包，
# 服务器上根本分不清"这次部署的到底是哪份代码"。
# ⚠️ 产物在**打包之后**才存在 → 定位放在 package.sh 之后（见下方"本地执行 package.sh"下面）。
#    第 84 轮踩过：先定位会捡到上一版的旧名字包，而 package.sh 打包时会清掉旧名字 → 必然失败。
GIT_SHA="$(git rev-parse --short HEAD 2>/dev/null || echo "nogit")"

SSH_OPTS=()
SCP_OPTS=()
if [[ -n "${DEPLOY_SSH_KEY:-}" ]]; then
  SSH_OPTS+=(-i "${DEPLOY_SSH_KEY}")
  SCP_OPTS+=(-i "${DEPLOY_SSH_KEY}")
fi

REMOTE="${DEPLOY_USER}@${DEPLOY_HOST}"

# ===========================================
# 回归门禁（默认开启）
# ===========================================
#
# 为什么要它：曾经有真 bug 的用例一直好好地躺在 tests/integration 里，
# 但回归只跑了 tests/api + tests/vue —— **测了但没跑 = 没测**。
# 少跑一套测试，等于把那一套里的真 bug 直接放行到生产。
#
# 确实需要跳过时：DEPLOY_SKIP_TESTS=1 bash scripts/deploy-aliyun.sh
if [[ "${DEPLOY_SKIP_TESTS:-0}" != "1" ]]; then
  echo "🧪 回归门禁：integration + api + vue..."
  if ! (cd "${ROOT}" && npm run test:regression); then
    echo "❌ 回归未通过 —— 已中止部署"
    echo "   （确实需要跳过：DEPLOY_SKIP_TESTS=1）"
    exit 1
  fi
  echo "✅ 回归通过"
else
  echo "⚠️ 已显式跳过回归门禁（DEPLOY_SKIP_TESTS=1）"
fi

# ===========================================
# 静态检查门禁（默认开启）
# ===========================================
#
# 为什么要有它：npm run lint 此前是 echo（Linting completed)（空壳），
# 而 .eslintrc.js 又因 ESM/CJS 不匹配加载不了 —— 静态检查网形同虚设，
# 连「给 const 重新赋值」这种会让接口 500 的错误都漏了过去。
#
# 现在 lint 是真的：正确性问题（error 级）会挡部署，风格问题只提醒。
if [[ "${DEPLOY_SKIP_LINT:-0}" != "1" ]]; then
  echo "🔍 静态检查（eslint）..."
  if ! (cd "${ROOT}" && npm run lint); then
    echo "❌ 静态检查未通过 —— 已中止部署"
    echo "   （确实需要跳过：DEPLOY_SKIP_LINT=1）"
    exit 1
  fi
  echo "✅ 静态检查通过"
else
  echo "⚠️ 已显式跳过静态检查（DEPLOY_SKIP_LINT=1）"
fi
echo "📦 本地执行 package.sh ..."
bash "${ROOT}/package.sh"

# 打包完成后才定位产物（见上面"产物名"注释）
TGZ="universal-shop-v${VERSION}-${GIT_SHA}.tar.gz"
if [[ ! -f "${ROOT}/${TGZ}" ]]; then
  # 兜底：sha 对不上（打包发生在别的提交上）时，取最新的一个产物
  TGZ="$(basename "$(ls -1t "${ROOT}"/universal-shop-v*.tar.gz 2>/dev/null | head -1)" 2>/dev/null || echo "")"
fi
if [[ -z "${TGZ}" || ! -f "${ROOT}/${TGZ}" ]]; then
  echo "❌ 未找到压缩包（期望 ${ROOT}/universal-shop-v${VERSION}-${GIT_SHA}.tar.gz）"
  exit 1
fi
TGZ_BASENAME="$(basename "${TGZ}")"

echo "📤 上传 ${TGZ} → ${REMOTE}:/tmp/${TGZ_BASENAME}"
scp "${SCP_OPTS[@]}" "${ROOT}/${TGZ}" "${REMOTE}:/tmp/${TGZ_BASENAME}"

echo "🚀 远端解压并调用 deploy-on-server.sh（DEPLOY_PATH=${DEPLOY_PATH}） ..."
ssh "${SSH_OPTS[@]}" "${REMOTE}" bash -s "${TGZ_BASENAME}" "${DEPLOY_PATH}" "${SKIP_NPM}" "${DEPLOY_PG_BACKUP}" "${DEPLOY_KEEP_RELEASES}" "${DEPLOY_ROLLBACK_ON_FAILURE}" <<'ENDREMOTE'
set -euo pipefail
TGZ_REMOTE="/tmp/$1"
DEPLOY_REMOTE="$2"
SKIP_NPM_RAW="$3"
PG_BACKUP_RAW="${4:-1}"
KEEP_RELEASES_RAW="${5:-5}"
ROLLBACK_RAW="${6:-1}"
STAGE="$(mktemp -d "/tmp/uni-unpack.XXXXXX")"
cleanup() { rm -rf "${STAGE}"; }
trap cleanup EXIT
tar -xzf "${TGZ_REMOTE}" -C "${STAGE}"
SRC="$(find "${STAGE}" -maxdepth 1 -type d -name 'universal-shop-v*' ! -path "${STAGE}" | head -1)"
if [[ -z "${SRC}" || ! -d "${SRC}" ]]; then
  echo "❌ 解压后未找到 universal-shop-v* 目录"
  exit 1
fi
chmod +x "${SRC}/scripts/deploy-on-server.sh" 2>/dev/null || true
export DEPLOY_UPGRADE_SKIP_NPM="${SKIP_NPM_RAW}"
export DEPLOY_PATH="${DEPLOY_REMOTE}"
export DEPLOY_PG_BACKUP="${PG_BACKUP_RAW}"
export DEPLOY_KEEP_RELEASES="${KEEP_RELEASES_RAW}"
export DEPLOY_ROLLBACK_ON_FAILURE="${ROLLBACK_RAW}"
bash "${SRC}/scripts/deploy-on-server.sh" --deploy-path "${DEPLOY_REMOTE}" --source "${SRC}"
echo "✅ 远端部署脚本已执行。"
ENDREMOTE

if [[ -n "${DEPLOY_PUBLIC_URL:-}" ]]; then
  echo ""
  echo "🌐 建议健康检查: curl -sS -o /dev/null -w '%{http_code}' ${DEPLOY_PUBLIC_URL}/portal/ || true"
fi

echo ""
echo "✅ deploy-aliyun 流程结束（详见服务器 PM2 logs）"
