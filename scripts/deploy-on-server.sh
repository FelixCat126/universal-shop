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
#   DEPLOY_HEALTH_TIMEOUT     健康检查**总时长上限**秒（默认 180；第 86 轮起不再是"次数×间隔"）
#   DEPLOY_HEALTH_DELAY       两次健康探测之间的间隔秒（默认 3）
#   DEPLOY_HEALTH_RETRIES     健康探测次数上限（默认 0 = 由总时长推导；显式设置才生效）
#   DEPLOY_ROLLBACK_GRACE     回滚前的**宽限窗口**秒（默认 120：先多等一会儿，别回滚"只是慢"的版本）
#   DEPLOY_ROLLBACK_HEALTH_TIMEOUT 回滚之后**复探健康**的窗口秒（默认 120）
#   DEPLOY_ALLOW_IRREVERSIBLE 本次新增不可逆迁移时是否显式接受"失败后不自动回滚"（默认 0）
# =============================================================================

set -euo pipefail

# ============================================================================
# 回滚策略（纯函数）—— 可在**不连生产**的情况下干跑验证
# ============================================================================
# 为什么单独抽出来：部署失败后的处置是**最贵**的一段逻辑
# （切版本、重启、决定要不要连数据库结构一起退），却只能在服务器上验证一次。
# 抽成纯函数后就能用假数据把每条分支跑一遍：
#
#   bash -c 'source scripts/deploy-on-server.sh; decide_rollback_action 1 1 "" 1 /tmp/snap.sql.gz'
#
# （source 时用 DEPLOY_POLICY_ONLY=1 只取函数、不执行部署。）
decide_rollback_action () {
  # 用法：decide_rollback_action <自动回滚开关> <有回滚目标?> <不可逆迁移列表> <快照可用?> <快照路径>
  # 输出：第一行 = 动作（ROLLBACK / MANUAL_DISABLED / MANUAL_NO_TARGET / MANUAL_IRREVERSIBLE），
  #       之后每行 = 给运维看的说明。
  local rollback_on="${1:-1}" prev_exists="${2:-0}" irreversible="${3:-}" snapshot_ok="${4:-0}" snapshot_path="${5:-}"
  # 顺序：不可逆迁移 → 显式关闭 → 没有回滚目标 → 可回滚
  # 为什么不可逆排第一：它的后果最重（代码退回去、结构停在新版 = 前后不一致），
  # 而且它给出的处置（人工恢复）与"显式关闭"不是一回事。
  if [[ -n "$irreversible" ]]; then
    echo "MANUAL_IRREVERSIBLE"
    echo "本次包含**不可逆迁移**：${irreversible//,/, }"
    echo "自动回滚只退代码、不退数据库结构 —— 代码退回去、结构停在新版 = 前后不一致"
    if [[ "$rollback_on" != "1" ]]; then
      echo "（另外 DEPLOY_ROLLBACK_ON_FAILURE=0 —— 自动回滚本来就是关的）"
    fi
    return 0
  fi
  if [[ "$rollback_on" != "1" ]]; then
    echo "MANUAL_DISABLED"
    echo "DEPLOY_ROLLBACK_ON_FAILURE=0 —— 已显式关闭自动回滚"
    return 0
  fi
  if [[ "$prev_exists" != "1" ]]; then
    echo "MANUAL_NO_TARGET"
    echo "没有可回滚的历史版本（首次部署，或上一个版本目录已不在）"
    return 0
  fi
  if [[ "$snapshot_ok" != "1" ]]; then
    echo "ROLLBACK"
    echo "可以自动回滚（代码层面）：没有不可逆迁移"
    echo "⚠️ 没有可用的部署前快照 —— 回滚只退代码，数据库结构留在新版"
    return 0
  fi
  echo "ROLLBACK"
  echo "可以自动回滚：没有不可逆迁移，部署前快照可用（${snapshot_path}）"
  return 0
}

# ---------------------------------------------------------------------------
# 本次新增的不可逆迁移（服务器端判定）
# ---------------------------------------------------------------------------
# 为什么服务器端还要再判一次：
#   本地闸门（scripts/deploy-aliyun.sh）靠 SSH 比对服务器 current 的迁移**文件名**，
#   探不到时只能退回"全部不可逆迁移都算新增"。服务器端手里有 PREV_RELEASE，
#   能算出**真正新增**的那几条 —— 谁新谁旧，一目了然。
#
# 判定口径与 package.sh 的 print_irreversible_migrations **完全一致**：
#   - 没有 down()
#   - down() 是空壳、而 up() 真的改了结构
#   - down() 里明确声明"不回退/不还原"（014_orders_shipped_at_timestamptz 就是这种）
# ⚠️ 两处口径必须一起改（package.sh 打包时告警，这里决定要不要自动回滚）。
#
# "新增"的判定 = 文件层面新增（新版本有、上一个版本没有）
#              **或** 数据库层面新增（schema_migrations 里还没有它）
# detect_new_irreversible_migrations <新版本迁移目录> <上一个版本迁移目录>
# 输出：每行 "<迁移名>|<原因>"
detect_new_irreversible_migrations () {
  local new_dir="${1:-}" prev_dir="${2:-}"
  local script
  script="$(cat <<'NODE_EOF'
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"

const newDir = process.argv[1] || ""
const prevDir = process.argv[2] || ""

// 口径与 package.sh 的 print_irreversible_migrations 一致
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

const listFiles = (dir) => {
  if (!dir) return []
  try {
    return fs.readdirSync(dir).filter((x) => x.endsWith(".js") && x !== "index.js").sort()
  } catch { return [] }
}

// 已应用的迁移名（只读 SELECT；表不存在 / 连不上 → null = 未知）
const appliedSet = await (async () => {
  try {
    const root = path.resolve(newDir, "../../..")
    // ⚠️ 必须**自己**把版本根目录的 .env 读进 process.env（第 86 轮修）：
    //   config/database.js **不读 .env**（读 .env 的是 app.js），只 import 它的话
    //   DATABASE_URL 是空的 → 走默认回退地址 → 生产上报
    //   `password authentication failed for user "shop"` → appliedSet=null
    //   → 保守地把**所有**迁移都当成「新增」→ 早已上线的 014 把部署拦下来。
    //   （scripts/check-data-invariants.mjs 早就因为同样的原因踩过这个坑。）
    try {
      const envText = fs.readFileSync(path.join(root, ".env"), "utf8")
      for (const line of envText.split("\n")) {
        if (line.trim().startsWith("#")) continue
        const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
        if (!m) continue
        let v = m[2].trim()
        // ⚠️ 这段 node 脚本在 $(cat <<NODE_EOF …) 里，**一个单引号都不能出现**（第 86 轮踩过）：
        //   bash 3.2 解析命令替换时会把 heredoc 里的单引号当成引号开始 → 一路找到文件尾，
        //   报 unexpected EOF while looking for matching quote（默认 bash 5.x 能过，bash -n 查不出来）。
        //   所以首尾引号用字符码判断：34 = 双引号，39 = 单引号。
        if (v.length >= 2 && (v.charCodeAt(0) === 34 || v.charCodeAt(0) === 39) && v.charCodeAt(v.length - 1) === v.charCodeAt(0)) v = v.slice(1, -1)
        if (process.env[m[1]] === undefined) process.env[m[1]] = v
      }
    } catch { /* 没有 .env 就靠继承的环境变量 */ }
    // 再 chdir 到版本根目录：有些模块按 cwd 找 .env
    try { process.chdir(root) } catch {}
    const dbPath = path.join(root, "src/server/config/database.js")
    const { default: sequelize } = await import(pathToFileURL(dbPath).href)
    try {
      const rows = await sequelize.query("SELECT name FROM schema_migrations", { type: "SELECT" })
      const list = Array.isArray(rows) ? rows : (rows?.[0] || [])
      return new Set(list.map((r) => r && r.name).filter(Boolean))
    } finally {
      await sequelize.close().catch(() => {})
    }
  } catch (e) {
    // ⚠️ 不再静默吞掉（第 86 轮）：读不到库就按最保守处理（全部算新增），
    //   但**必须把原因写进部署日志** —— 否则运维只看到「新增了不可逆迁移」却不知道为什么。
    console.error("⚠️  探测器读不到 schema_migrations（" + (e && e.message ? e.message : e) + "）→ 按最保守处理：本次所有不可逆迁移都算新增")
    return null
  }
})()

// prevDir 现在只用于兼容旧调用签名；「新增」不再看文件层面（见下）
const out = []
for (const f of listFiles(newDir)) {
  let mod
  try { mod = await import(pathToFileURL(path.join(newDir, f)).href) } catch { continue }
  const m = mod.default || {}
  const migName = m.name || f.replace(/\.js$/, "")
  // 「新增」只看**数据库里有没有应用过**（第 86 轮修）：
  //   文件层面新增**不能**作为依据 —— 首次迁到 releases/ 结构时 prevDir 为空，
  //   所有文件都算「文件新增」，早已应用的 014 于是被误判成新增，**部署被拦**。
  //   而已经应用过的迁移这次不会再动结构，回滚它没有风险。
  //   读不到库（appliedSet === null）→ 保守：全算新增。
  const newByDb = appliedSet === null ? true : !appliedSet.has(migName)
  if (!newByDb) continue
  let reason = ""
  if (typeof m.down !== "function") reason = "没有 down()"
  else if (isNoop(m.down) && !isNoop(m.up)) reason = "down() 是空壳"
  else if (declines(m.down)) reason = "down() 明确声明不还原"
  if (reason) out.push(f.replace(/\.js$/, "") + "|" + reason)
}
process.stdout.write(out.join("\n"))
NODE_EOF
)"
  # 不再屏蔽 stderr（第 86 轮）：探测器读不到库时会把原因打出来，部署日志里看得见
  node --input-type=module -e "$script" "$new_dir" "$prev_dir" || true
}

print_recovery_hints () {
  # 恢复手段（人工介入时必须能看到"**实际可用的路径**"）
  # 用法：print_recovery_hints <快照可用?> <快照路径>
  local snapshot_ok="${1:-0}" snapshot_path="${2:-}"
  echo "   📦 恢复手段：" >&2
  if [[ "$snapshot_ok" == "1" && -n "$snapshot_path" ]]; then
    echo "      ① 部署前数据库快照（pg_dump，**含结构 + 数据**）：" >&2
    echo "         ${snapshot_path}" >&2
    echo "         恢复： gunzip -c '$snapshot_path' | psql "\$DATABASE_URL"   # 或用 scripts/db/restore-prod.sh" >&2
  else
    echo "      ① 部署前数据库快照：**没有可用快照**（DEPLOY_PG_BACKUP=0 或快照内容为空）" >&2
    echo "         → 结构层只能靠迁移回退（见 ②）" >&2
  fi
  echo "      ② 结构层回退（迁移实现了 down 时）： cd ${DEPLOY_PATH:-<部署根目录>}/current && npm run migrate:rollback" >&2
  echo "         （一次退一条；要退多条就多跑几次；无 down 的迁移退不了）" >&2
  echo "      ③ 人工回切代码：见 deploy/RUNTIME.md「手动回滚」" >&2
}

# 健康探针与结局记录（放在一起：都是**可干跑验证**的纯逻辑）
# 前向部署的运行时硬核对：响应里报的 process.version 必须等于期望 Node 二进制自身的版本。
# 防止 PM2 cluster 模式忽略 interpreter，让服务跑在系统 Node 18 上却返回 ready:true（生产实测发生过）。
runtime_node_matches () {
  local body="${1:-}"
  local node_bin="${DEPLOY_NODE_BIN:-/usr/local/bin/node}"
  if [[ ! -x "$node_bin" ]]; then
    # 期望解释器不存在本身就是运行环境错误，不能放行。
    return 1
  fi
  local expected
  expected="$("$node_bin" -p 'process.version' 2>/dev/null || true)"
  if [[ -z "$expected" ]]; then return 1; fi
  printf '%s' "$body" | grep -Eq "\"node\":[[:space:]]*\"${expected}\""
}

probe_health () {
  # 探一次健康（带**总时长上限**，而不是"次数×间隔"）。
  # 用法：probe_health <超时秒数> [标签前缀] [严格核对Node版本 0/1]
  # 退出码：0 = 健康；1 = 超时内始终不健康
  # 结果写进全局 HEALTH_CODE / HEALTH_BODY / HEALTH_PROBE
  local timeout_s="${1:-180}" label="${2:-}" strict_runtime="${3:-0}"
  local start now elapsed attempts=0
  [[ "$timeout_s" =~ ^[0-9]+$ ]] || timeout_s=180
  start="$(date +%s)"
  while true; do
    attempts=$((attempts + 1))
    # 优先探就绪探针 /readyz（第 84 轮新增，语义与 /api/health 相同：探库）。
    # 回滚到**旧版本**时旧代码没有 /readyz（会 404）→ 回退到 /api/health，
    # 否则"回滚后的健康检查"会误判成失败。
    RESP="$(curl -s --max-time 5 -w '\n%{http_code}' "http://127.0.0.1:${PORT_TO_CHECK}/readyz" 2>/dev/null || true)"
    HEALTH_CODE="$(printf '%s' "$RESP" | tail -n 1)"
    HEALTH_BODY="$(printf '%s' "$RESP" | sed '$d')"
    HEALTH_PROBE="/readyz"
    # 旧版本没有 /readyz：未知路径会被 SPA 兜底**重定向（302）**而不是 404 ——
    # 只认 404 的话回退永远不触发，健康门禁会一直判失败（第 86 轮在生产上就是这么卡住的）。
    if [[ "$HEALTH_CODE" == "404" || "$HEALTH_CODE" =~ ^3[0-9][0-9]$ ]]; then
      RESP="$(curl -s --max-time 5 -w '\n%{http_code}' "http://127.0.0.1:${PORT_TO_CHECK}/api/health" 2>/dev/null || true)"
      HEALTH_CODE="$(printf '%s' "$RESP" | tail -n 1)"
      HEALTH_BODY="$(printf '%s' "$RESP" | sed '$d')"
      HEALTH_PROBE="/api/health（旧版本无 /readyz，已回退）"
    fi
    # 200 且 ready:true 才算健康：数据库未就绪时返回 503，
    # 这里再核一次 ready，避免"200 但还没就绪"被当成成功。
    if [[ "$HEALTH_CODE" == "200" ]] && printf '%s' "$HEALTH_BODY" | grep -q '"ready":true'; then
      if [[ "$strict_runtime" == "1" ]] && ! runtime_node_matches "$HEALTH_BODY"; then
        echo "   ⚠️ ${label}HTTP 200 但运行中 Node 版本与期望解释器不一致（body=$(printf '%s' "$HEALTH_BODY" | head -c 200)）—— 继续等待正确运行时"
      else
        echo "✅ ${label}健康检查通过（${HEALTH_PROBE} 200 OK，ready:true，第 ${attempts} 次探测，用时 $(( $(date +%s) - start ))s）"
        return 0
      fi
    fi
    now="$(date +%s)"
    elapsed=$((now - start))
    if (( elapsed >= timeout_s )); then
      echo "   ❌ ${label}健康检查在 ${elapsed}s 内未通过（HTTP ${HEALTH_CODE:-无响应}）"
      return 1
    fi
    if [[ "$HEALTH_RETRIES" -gt 0 && "$attempts" -ge "$HEALTH_RETRIES" ]]; then
      echo "   ❌ ${label}健康检查已达次数上限 ${HEALTH_RETRIES}（用了 ${elapsed}s，HTTP ${HEALTH_CODE:-无响应}）"
      return 1
    fi
    echo "   … ${label}第 ${attempts} 次健康检查未通过（HTTP ${HEALTH_CODE:-无响应}），${HEALTH_DELAY}s 后重试（已用 ${elapsed}s / 上限 ${timeout_s}s）"
    sleep "$HEALTH_DELAY"
  done
}

write_deploy_outcome () {
  local rc="${1:-0}" reason="${2:-}"
  local out="${DEPLOY_PATH}/logs/last-deploy-outcome.json"
  mkdir -p "${DEPLOY_PATH}/logs" 2>/dev/null || true
  {
    echo "{"
    echo "  \"at\": \"$(date -u +%Y-%m-%dT%H:%M:%SZ)\","
    echo "  \"release\": \"${RELEASE_ID}\","
    echo "  \"exitCode\": ${rc},"
    echo "  \"ok\": $([[ "$rc" == "0" ]] && echo true || echo false),"
    echo "  \"rolledBack\": $([[ "$rc" == "10" || "$rc" == "11" ]] && echo true || echo false),"
    echo "  \"healthyAfterRollback\": $([[ "$rc" == "10" ]] && echo true || echo false),"
    echo "  \"reason\": \"${reason}\","
    echo "  \"snapshot\": \"${SNAPSHOT_FILE}\","
    echo "  \"snapshotUsable\": $([[ "$SNAPSHOT_USABLE" == "1" ]] && echo true || echo false),"
    echo "  \"irreversibleMigrations\": \"${IRREVERSIBLE_MIGRATIONS}\""
    echo "}"
  } > "$out" 2>/dev/null || true
  echo "📄 部署结局已记录: $out" >&2
}

# 写 PM2 重启基线（第 86 轮）—— 抽成函数是为了能**干跑验证**。
#
# ⚠️ 基线**必须写成"数字 + 时间戳"**，而且**失败时不能留下空文件**：
#   以前是 `> file`（先截断），pm2 jlist 失败就留下空文件；
#   而巡检那边 `Number('')` = 0 → 基线取 0 → 增量 = **累计**重启数
#   → 永久误红"崩溃重启 200 次"。
#   现在：先写临时文件 → 校验确实是数字 → 才落盘（附带时间戳，便于人工判读）；
#   拿不到就**保留原基线**，绝不写空。
write_pm2_restart_baseline () {
  mkdir -p "${DEPLOY_PATH}/logs" 2>/dev/null || true
  local tmp="${DEPLOY_PATH}/logs/.pm2-restart-baseline.tmp"
  local file="${DEPLOY_PATH}/logs/pm2-restart-baseline.txt"
  pm2 jlist 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const a=JSON.parse(s);const p=a.find(x=>x.name==="universal-shop");console.log(p&&typeof p.pm2_env.restart_time==="number"?p.pm2_env.restart_time:"")}catch(e){console.log("")}})' \
    > "$tmp" 2>/dev/null || true
  local num
  num="$(tr -d '[:space:]' < "$tmp" 2>/dev/null | head -n 1)"
  if [[ "$num" =~ ^[0-9]+$ ]]; then
    printf '%s\n# baseline written at %s\n' "$num" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$file"
    # 成功分支也要清临时文件 —— 以前只有失败分支清，于是每次成功部署都在 logs/ 里
    # 留一个 .pm2-restart-baseline.tmp（巡检的"遗留临时文件"项迟早会把它当垃圾报出来）。
    rm -f "$tmp"
    echo "   📌 PM2 重启基线已写入: ${file}（${num}）"
  else
    rm -f "$tmp"
    echo "⚠️  拿不到 PM2 重启次数（基线未知）—— **保留原基线文件**，不写空文件" >&2
    echo "   （巡检会跳过「崩溃重启」这一项并说明原因，不会误报）" >&2
  fi
}

# 只取函数、不执行部署（干跑判定逻辑用）
if [[ "${DEPLOY_POLICY_ONLY:-0}" == "1" ]]; then
  return 0 2>/dev/null || exit 0
fi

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
# 健康检查窗口（第 86 轮：改成**总时长上限**）
#
# 为什么不再用"次数×间隔"（10 次 × 3 秒 = 30 秒）：
#   启动链要等 runSchemaPhase() 跑完（sync + prepareSchema 数十条 ALTER + 迁移）
#   才把 dbReadyState 置 ready，在此之前 /api/health 恒 503。
#   大库 / 慢盘时启动超过 30 秒 → **好版本被判失败** → 自动回滚
#   （而回滚目标更老、往往启动更慢）→ 好版本被自己回滚掉。
# 现在：默认最长等 180 秒，仍不健康再进"宽限窗口"。
HEALTH_TIMEOUT="${DEPLOY_HEALTH_TIMEOUT:-180}"
HEALTH_DELAY="${DEPLOY_HEALTH_DELAY:-3}"
HEALTH_RETRIES="${DEPLOY_HEALTH_RETRIES:-0}"   # 0 = 由总时长推导
# 回滚前的**宽限窗口**：再等一会儿，避免把"只是启动慢"的版本回滚掉
ROLLBACK_GRACE="${DEPLOY_ROLLBACK_GRACE:-120}"
# 回滚之后的健康复探窗口（回滚目标可能同样慢）
ROLLBACK_HEALTH_TIMEOUT="${DEPLOY_ROLLBACK_HEALTH_TIMEOUT:-120}"
# 本次新增不可逆迁移时，是否显式接受"失败后不自动回滚"
ALLOW_IRREVERSIBLE="${DEPLOY_ALLOW_IRREVERSIBLE:-0}"
# 部署前 pg_dump 快照（路径与"可用"标记，回滚/人工恢复时要用）
SNAPSHOT_FILE=""
SNAPSHOT_USABLE="0"
# 本次新增的不可逆迁移（逗号分隔，带原因）；空 = 没有
IRREVERSIBLE_MIGRATIONS=""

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
# 回滚目标**实际存在**吗（目录可能已被清理）—— 回滚策略要用
PREV_EXISTS="0"
if [[ -n "$PREV_RELEASE" && -d "$PREV_RELEASE" ]]; then
  PREV_EXISTS="1"
fi

# --------------------------------------------------------------------------
# 3. 备份策略
#    - 旧 SQLite 文件（如果还在）：保留为冷备份，防回滚
#    - PG 数据：pg_dump 快照（DEPLOY_PG_BACKUP，默认开）
# --------------------------------------------------------------------------
echo "💾 备份阶段..."

if [[ -f "$SQLITE_PATH" && -f "$PG_DONE_MARK" ]]; then
  echo "   ℹ️  旧 SQLite 已留作回滚冷备：${SQLITE_PATH}（PG 稳定一段时间后可手动清理）"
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
        SNAPSHOT_FILE="$DUMP_FILE"
        SNAPSHOT_USABLE="1"
        echo "   ✅ 部署前快照完成（$(du -h "$DUMP_FILE" | cut -f1)，解压 ${DUMP_BYTES} 字节）"
        echo "      路径：${DUMP_FILE}（回滚失败时这就是**人工恢复数据库**的东西）"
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
# 共享数据软链的实现在 scripts/lib/link-shared.sh（可单测）。
# 第 92 轮事故：这里原来写死 ln -s "../../$1" —— public/uploads 比 database 多嵌套一层，
# 少一层 .. 就指向了 releases/public/uploads（不存在）→ 商品图全部 404，而部署照样成功。
# 现在用绝对路径建链 + 建完立即验证可达；不可达直接让部署失败（set -e）。
DEPLOY_SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${DEPLOY_SCRIPT_DIR}/lib/link-shared.sh"

link_shared ".env" "${DEPLOY_PATH}" "${RELEASE_DIR}"
link_shared "database" "${DEPLOY_PATH}" "${RELEASE_DIR}"
link_shared "logs" "${DEPLOY_PATH}" "${RELEASE_DIR}"
link_shared "ssl" "${DEPLOY_PATH}" "${RELEASE_DIR}"
link_shared "public/uploads" "${DEPLOY_PATH}" "${RELEASE_DIR}"
echo "   🔗 共享数据软链已就位（.env / database / logs / ssl / public/uploads）"

if [[ ! -f "${DEPLOY_PATH}/.env" ]] && [[ -f "${RELEASE_DIR}/env.example" ]]; then
  cp "${RELEASE_DIR}/env.example" "${DEPLOY_PATH}/.env"
  echo "📝 已从 env.example 创建 .env，请登录服务器核对 DATABASE_URL / JWT_SECRET / INIT_SECRET / CAPTCHA_SECRET 等"
fi

# --------------------------------------------------------------------------
# 5. .env 前置校验（必需变量缺失 / 占位 / 过短 → 立刻失败）
# --------------------------------------------------------------------------
# 第 84 轮补：以前只查 DATABASE_URL，于是 JWT_SECRET / CAPTCHA_SECRET 是占位值时
# 也要等**应用启动**才抛错（captcha.js 现在生产缺密钥直接启动失败 —— 失败得早、
# 错得清楚，但仍然要人跑到服务器上看日志）。这里把"必需"与"建议"分开：
#   必需缺失/占位/过短 → exit 1（部署前就拦住）
#   建议缺失 → 只警告（JWT_ADMIN/JWT_PARTNER 会从 JWT_SECRET 派生独立子密钥）
ENV_FILE="${DEPLOY_PATH}/.env"

env_value () {
  grep -E "^$1=" "$ENV_FILE" 2>/dev/null | tail -n 1 | cut -d= -f2- || true
}

is_placeholder () {
  local v="$1"
  [[ -z "$v" ]] && return 0
  [[ "$v" == your-* ]] && return 0
  [[ "$v" == *"<"* ]] && return 0
  return 1
}

MISSING=()
for key in DATABASE_URL JWT_SECRET CAPTCHA_SECRET; do
  v="$(env_value "$key")"
  if is_placeholder "$v"; then
    MISSING+=("${key}（缺失或仍是占位值）")
    continue
  fi
  case "$key" in
    DATABASE_URL)
      [[ "$v" == postgres* ]] || MISSING+=("${key}（不是 postgres:// 连接串）")
      ;;
    JWT_SECRET|CAPTCHA_SECRET)
      [[ ${#v} -ge 32 ]] || MISSING+=("${key}（长度 ${#v} < 32）")
      ;;
  esac
done

if [[ ${#MISSING[@]} -gt 0 ]]; then
  echo "❌ .env 缺少必需的可用配置（占位值 / 过短 / 格式不对都算）："
  printf "  - %s\n" "${MISSING[@]}"
  cat <<EOF

请编辑 ${ENV_FILE} 后重新部署。示例：
  DATABASE_URL=postgres://shop_app:<密码>@<RDS地址>:5432/shop_prod
  JWT_SECRET=<openssl rand -hex 32>
  CAPTCHA_SECRET=<openssl rand -hex 32>
  INIT_SECRET=<openssl rand -hex 32>
  ALLOWED_ORIGINS=https://your-domain.com
  TRUST_PROXY=1
EOF
  exit 1
fi

for key in JWT_ADMIN_SECRET JWT_PARTNER_SECRET INIT_SECRET; do
  v="$(env_value "$key")"
  if is_placeholder "$v"; then
    echo "⚠️  $key 未配置 —— 建议显式设置（缺省会从 JWT_SECRET 派生独立子密钥：边界仍有效，但不支持单域轮换）"
  fi
done
echo "✅ .env 必需配置校验通过"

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
  # ⚠️ 不要 --silent（第 86 轮）：失败时 npm 的报错会被吞掉，日志里只剩一句「npm ci 失败」，
  #   分不清是网络/源还是 lock 与 package.json 不一致。失败时把 npm 调试日志尾部打出来。
  if ! npm ci --omit=dev; then
    echo "❌ npm ci 失败（package-lock.json 与 package.json 不一致，或网络/源不可用）" >&2
    tail -20 "$(ls -t "$HOME/.npm/_logs" 2>/dev/null | head -1)" 2>/dev/null >&2 || true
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
    if ! cp -al "${PREV_RELEASE}/node_modules/." "${RELEASE_DIR}/node_modules/" 2>/dev/null \
      && ! cp -a "${PREV_RELEASE}/node_modules/." "${RELEASE_DIR}/node_modules/"; then
      # 复制失败就**中止**（第 86 轮）：以前只告警继续 → 新版本目录没有 node_modules →
      # PM2 起不来 → 靠健康检查 + 回滚兜住，白折腾一轮。此刻 current 还没切，代价最小。
      echo "❌ 依赖复制失败（新版本目录会没有 node_modules）—— 中止部署（线上仍是老版本）" >&2
      rm -rf "${RELEASE_DIR}"
      exit 1
    fi
  else
    echo "📦 依赖未变化但没有可复用的 node_modules → 执行 npm ci --omit=dev"
    if ! npm ci --omit=dev; then
      echo "❌ npm ci 失败 —— 中止部署（线上仍是老版本）" >&2
      tail -20 "$(ls -t "$HOME/.npm/_logs" 2>/dev/null | head -1)" 2>/dev/null >&2 || true
      rm -rf "${RELEASE_DIR}"
      exit 1
    fi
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
# 7.0 本次新增的不可逆迁移（决定"能不能自动回滚"）
# --------------------------------------------------------------------------
# 为什么在**跑迁移之前**判：此刻数据库还没动、current 也没切 ——
# 真要拦，拦在这里最安全（什么都不用回滚）。
#
# 为什么服务器端要判：本地闸门（deploy-aliyun.sh）靠 SSH 比对文件名，
# 探不到时只能"全部不可逆迁移都算新增"；服务器端手里有 PREV_RELEASE，
# 能算出**真正新增**的那几条。
echo "🧱 检查本次新增的不可逆迁移（自动回滚只退代码，不退数据库结构）..."
NEW_IRREVERSIBLE_DETAIL="$(detect_new_irreversible_migrations "${RELEASE_DIR}/src/server/migrations" "${PREV_RELEASE:-}/src/server/migrations")"
if [[ -n "$NEW_IRREVERSIBLE_DETAIL" ]]; then
  IRREVERSIBLE_MIGRATIONS=""
  while IFS='|' read -r mig_name mig_reason; do
    [[ -z "$mig_name" ]] && continue
    IRREVERSIBLE_MIGRATIONS="${IRREVERSIBLE_MIGRATIONS:+${IRREVERSIBLE_MIGRATIONS,}${mig_name}（${mig_reason}）}"
  done <<< "$NEW_IRREVERSIBLE_DETAIL"
  echo "⚠️  本次发布**新增**了不可逆迁移（数据库结构回不去）："
  printf '%s\n' "$NEW_IRREVERSIBLE_DETAIL" | grep -v '^$' | while IFS='|' read -r mig_name mig_reason; do
    [[ -z "$mig_name" ]] && continue
    echo "   - ${mig_name} —— ${mig_reason}"
  done
  echo "   → 自动回滚只能退代码 → 结构会留在新版本上（半拉子状态）" >&2
  if [[ "$ALLOW_IRREVERSIBLE" != "1" && "$ROLLBACK_ON_FAILURE" == "1" ]]; then
    echo "❌ 已中止部署 —— 含不可逆迁移时不允许自动回滚，需要人工确认" >&2
    echo "   （此刻**还没跑迁移、也没切 current**：数据库与线上服务都还是老样子）" >&2
    echo "   确认要继续（接受失败后不自动回滚、改由人工处置）时：" >&2
    echo "     DEPLOY_ALLOW_IRREVERSIBLE=1 bash scripts/deploy-on-server.sh --deploy-path ... --source ..." >&2
    echo "   详见 deploy/RUNTIME.md「自动回滚 / 手动回滚」一节" >&2
    print_recovery_hints "$SNAPSHOT_USABLE" "$SNAPSHOT_FILE" >&2
    exit 1
  fi
  echo "   → 已显式接受（DEPLOY_ALLOW_IRREVERSIBLE=1 / DEPLOY_ROLLBACK_ON_FAILURE=0）：本次部署**禁用自动回滚**" >&2
  ROLLBACK_ON_FAILURE="0"
else
  echo "✅ 本次发布没有新增不可逆迁移 —— 自动回滚照常可用"
fi

# --------------------------------------------------------------------------
# 7. PG sync + SQL 补丁（幂等）
# --------------------------------------------------------------------------
echo "🌱 PostgreSQL 模型同步 + SQL 补丁（幂等；不重置管理员密码）..."
# setup 失败时不能让服务停着：新的版本目录已经铺好，
# 但 **current 还没切过去** → 服务仍是老版本在跑（可用）。
# 这里的处理：记失败 → 后面回滚（current 不切）→ 以非零码退出让 CI/人工感知。
SETUP_OK=1
# DDL 阶段用更宽的语句超时（第 86 轮）：业务连接默认 15s，而 ALTER TABLE 要等
# AccessExclusiveLock（线上有流量时等几秒很常见），15s 一到就被 cancel（57014）。
# 可用 DEPLOY_DB_STATEMENT_TIMEOUT 覆盖。
if ! NODE_ENV=production PG_STATEMENT_TIMEOUT="${DEPLOY_DB_STATEMENT_TIMEOUT:-300000}" node scripts/production-deploy-setup.mjs; then
  SETUP_OK=0
  echo "❌ 数据库准备/种子步骤失败（详见上方错误）" >&2
fi

# ⚠️ 数据库没准备好就**不切 current、不动 PM2**（第 86 轮修）：
#   注释早就写着「current 不切」，但实现里并没有拦住 —— 继续切 current + 重启 PM2，
#   等于让新代码跑在没准备好的库上，再靠回滚救回来（这次部署就是这么白折腾一轮）。
#   现在直接失败退出：线上仍是老版本在跑（可用），修好再重新部署。
if [[ "$SETUP_OK" != "1" ]]; then
  echo "   → 不切 current、不动 PM2（线上仍是老版本在跑）" >&2
  # 失败就删掉这个版本目录（第 86 轮）：否则每次失败都在 releases/ 里留一个 50~100MB 的目录
  # （这轮 7 次失败就是这么攒出 9 个版本目录的）。此刻 current 还没切、PM2 也没动，删掉是安全的。
  rm -rf "${RELEASE_DIR}" 2>/dev/null || true
  write_deploy_outcome 1 "数据库准备步骤失败（未切 current，线上仍是老版本）"
  exit 1
fi

# --------------------------------------------------------------------------
# 回滚与部署失败出口（必须在第 8 节 PM2 切换之前定义，供 PM2 启动失败立即调用）
# --------------------------------------------------------------------------
rollback_to_previous () {
  local reasons decision
  reasons="$(decide_rollback_action "$ROLLBACK_ON_FAILURE" "$PREV_EXISTS" "$IRREVERSIBLE_MIGRATIONS" "$SNAPSHOT_USABLE" "$SNAPSHOT_FILE")"
  decision="$(printf '%s\n' "$reasons" | head -n 1)"
  printf '%s\n' "$reasons" | tail -n +2 | while IFS= read -r line; do
    [[ -z "$line" ]] && continue
    echo "   ${line}" >&2
  done
  case "$decision" in
    ROLLBACK) ;;
    *)
      echo "⛔ **不自动回滚**（${decision}）—— 保持现状，需要人工确认后处置" >&2
      print_recovery_hints "$SNAPSHOT_USABLE" "$SNAPSHOT_FILE" >&2
      return 1
      ;;
  esac
  echo "↩️  自动回滚到上一个版本: ${PREV_RELEASE}" >&2
  ln -sfn "releases/$(basename "$PREV_RELEASE")" "$CURRENT_LINK"
  if command -v pm2 >/dev/null 2>&1; then
    # 回滚**不能用旧 release 的 ecosystem.config.cjs**：旧配置可能有 instances:1 却没写 exec_mode，
    # 在 PM2 下会再次落成 cluster_mode（忽略 interpreter 跑回 PM2 守护进程的 Node 18）。
    # 裸脚本启动且不带 instances：PM2 determineExecMode 必走 fork_mode；
    # 也不传 --fork CLI：PM2 6 已移除该选项（unknown option '--fork'）。
    if ! (
      cd "$PREV_RELEASE" || exit 1
      export NODE_ENV=production
      export DEPLOY_NODE_BIN="${DEPLOY_NODE_BIN:-/usr/local/bin/node}"
      pm2 delete universal-shop >/dev/null 2>&1 || true
      pm2 start src/server/index.js --name universal-shop --interpreter "${DEPLOY_NODE_BIN}"
    ); then
      echo "   ⚠️ PM2 回滚启动命令执行失败 —— 下面继续用健康探测判定回滚后是否真实可用" >&2
    fi
    pm2 save 2>/dev/null || true
  fi
  echo "✅ 已回滚到: ${PREV_RELEASE}" >&2
  if [[ "$SNAPSHOT_USABLE" == "1" && -n "$SNAPSHOT_FILE" ]]; then
    echo "ℹ️  部署前数据库快照（人工恢复结构+数据时用）：${SNAPSHOT_FILE}" >&2
  else
    echo "ℹ️  本次没有可用的部署前快照 —— 自动回滚只退代码，**数据库结构留在新版上**" >&2
  fi
  return 0
}

# 部署失败的统一出口：回滚 → 复探健康 → 用**能一眼分辨**的退出码结束
deploy_failed () {
  local reason="${1:-部署失败}"
  local rc=1
  echo "❌ ${reason} —— **部署判定为失败**" >&2
  if rollback_to_previous; then
    if probe_health "$ROLLBACK_HEALTH_TIMEOUT" "回滚后 "; then
      echo "✅ **回滚成功，且回滚后服务健康** —— 当前版本：$(readlink "$CURRENT_LINK" 2>/dev/null || echo 未知)" >&2
      rc=10
    else
      echo "❌ **回滚已执行，但回滚后服务仍不健康** —— 需要人工介入" >&2
      print_recovery_hints "$SNAPSHOT_USABLE" "$SNAPSHOT_FILE" >&2
      rc=11
    fi
  else
    rc=12
  fi
  write_deploy_outcome "$rc" "$reason"
  exit "$rc"
}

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
ln -sfn "releases/${RELEASE_ID}" "$CURRENT_LINK" || deploy_failed "current 软链切换失败"
echo "   🔗 current → releases/${RELEASE_ID}"

if command -v pm2 >/dev/null 2>&1; then
  export DEPLOY_NODE_BIN="${DEPLOY_NODE_BIN:-/usr/local/bin/node}"
  if pm2 describe universal-shop >/dev/null 2>&1; then
    if [[ -f ecosystem.config.cjs ]]; then
      # PM2 reload 不会更新已存在进程的 script / cwd / exec_mode / interpreter。
      # 其中 exec_mode / exec_interpreter 不一致曾导致生产长期跑 Node 18（cluster 模式忽略 interpreter），
      # 必须把这四项一起比对，任何一项不一致都走 delete + start。
      # 注意：不传 --fork CLI（PM2 6 已移除），fork 由 ecosystem.config.cjs 的 exec_mode: 'fork' 保证。
      PM2_STATE="$(pm2 jlist 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const a=JSON.parse(s);const p=a.find(x=>x.name==="universal-shop");const e=(p&&p.pm2_env)||{};console.log((e.pm_exec_path||"")+"|"+(e.pm_cwd||"")+"|"+(e.exec_mode||"")+"|"+(e.exec_interpreter||""))}catch(err){console.log("|||")}})')"
      IFS='|' read -r PM2_SCRIPT_PATH PM2_CWD PM2_EXEC_MODE PM2_INTERP <<< "$PM2_STATE"
      PM2_PATH_OK=0
      PM2_CWD_OK=0
      PM2_MODE_OK=0
      PM2_INTERP_OK=0
      case "$PM2_SCRIPT_PATH" in
        "${DEPLOY_PATH}/current/src/server/index.js"|"${DEPLOY_PATH}/releases/"*/src/server/index.js) PM2_PATH_OK=1 ;;
      esac
      case "$PM2_CWD" in
        "${DEPLOY_PATH}/current"|"${DEPLOY_PATH}/releases/"*) PM2_CWD_OK=1 ;;
      esac
      if [[ "$PM2_EXEC_MODE" == "fork_mode" || "$PM2_EXEC_MODE" == "fork" ]]; then
        PM2_MODE_OK=1
      fi
      if [[ "$PM2_INTERP" == "$DEPLOY_NODE_BIN" ]]; then
        PM2_INTERP_OK=1
      fi
      if [[ -z "$PM2_SCRIPT_PATH" || "$PM2_PATH_OK" != "1" || "$PM2_CWD_OK" != "1" || "$PM2_MODE_OK" != "1" || "$PM2_INTERP_OK" != "1" ]]; then
        echo "   🔁 PM2 运行参数与目标配置不一致（script=${PM2_SCRIPT_PATH} cwd=${PM2_CWD} mode=${PM2_EXEC_MODE} interp=${PM2_INTERP}，期望 mode=fork interp=${DEPLOY_NODE_BIN}）→ delete + start"
        pm2 delete universal-shop >/dev/null 2>&1 || true
        pm2 start ecosystem.config.cjs --interpreter "${DEPLOY_NODE_BIN}" || deploy_failed "PM2 delete+start 失败（ecosystem）"
      else
        DEPLOY_NODE_BIN="$DEPLOY_NODE_BIN" pm2 reload ecosystem.config.cjs --update-env || deploy_failed "PM2 reload 失败"
      fi
    else
      pm2 delete universal-shop >/dev/null 2>&1 || true
      pm2 start src/server/index.js --name universal-shop --interpreter "${DEPLOY_NODE_BIN}" || deploy_failed "PM2 start 失败（裸脚本）"
    fi
  elif [[ -f ecosystem.config.cjs ]]; then
    pm2 start ecosystem.config.cjs --interpreter "${DEPLOY_NODE_BIN}" || deploy_failed "PM2 首次 start 失败（ecosystem）"
  else
    pm2 start src/server/index.js --name universal-shop --interpreter "${DEPLOY_NODE_BIN}" || deploy_failed "PM2 首次 start 失败（裸脚本）"
  fi
  pm2 save 2>/dev/null || true
  # 记下"此刻的重启次数"当基线（第 71 轮）：
  # PM2 的 restart_time 把**部署时的 reload 也算进去** → 那个数会一直涨（实测 202 次全是正常部署）。
  # 巡检要看的是**部署之后的增量**（= 崩溃重启次数），所以这里写基线。
  write_pm2_restart_baseline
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
HEALTH_PROBE=""

if command -v curl >/dev/null 2>&1; then
  if probe_health "$HEALTH_TIMEOUT" "" "1"; then
    HEALTH_OK="1"
  else
    # 回滚前**再等一次更长窗口**（第 86 轮 M11）：
    # 启动链要等 runSchemaPhase()（sync + prepareSchema + 迁移）跑完才 ready，
    # 大库/慢盘时启动慢是常态 —— 这时候回滚 = 把**好版本**回滚掉
    # （而回滚目标更老、往往启动更慢）。
    echo "⚠️  健康检查未通过 —— 进入**宽限窗口**（再等 ${ROLLBACK_GRACE}s），别急着回滚" >&2
    if probe_health "$ROLLBACK_GRACE" "宽限窗口 " "1"; then
      HEALTH_OK="1"
      echo "✅ 宽限窗口内恢复健康 —— **不触发回滚**" >&2
    fi
  fi
else
  echo "❌ 服务器上没有 curl，无法做健康检查 —— 按失败处理" >&2
fi

# --------------------------------------------------------------------------
# 10. 失败处理：回滚到上一个可用版本（+ 复探健康 + 能一眼分辨的退出码）
# --------------------------------------------------------------------------
# 第 86 轮改了三件事：
#   ① 回滚**之后重新探一次健康** —— 以前回滚完直接 exit 1，
#      运维从输出里分不出"回滚成功"和"回滚后服务仍是坏的"。
#   ② 退出码**能一眼分辨**（见下表），CI/人工不用去猜。
#   ③ 不可回滚/回滚失败时，明确指出**部署前快照**是可用的恢复手段（实际路径）。
#
#   退出码：
#     10 = 部署失败，但已自动回滚且**回滚后健康**（服务已恢复）
#     11 = 部署失败，已回滚但**回滚后仍不健康**（要人工介入）
#     12 = 部署失败，**没有回滚**（无回滚目标 / 含不可逆迁移 / 显式关闭）→ 要人工介入
#      1 = 部署失败（其它路径，如 npm ci 失败）
# 退出码：
#   10 = 部署失败，但已自动回滚且**回滚后健康**（服务已恢复）
#   11 = 部署失败，已回滚但**回滚后仍不健康**（要人工介入）
#   12 = 部署失败，**没有回滚**（无回滚目标 / 含不可逆迁移 / 显式关闭）→ 要人工介入
#    1 = 部署失败（其它路径，如 npm ci 失败）
# 注：rollback_to_previous 与 deploy_failed 的定义已前移到第 8 节之前 ——
# 因为 PM2 delete + start / reload 本身失败时也要调用 deploy_failed 自动回滚，
# bash 函数必须先定义后调用。

if [[ "$HEALTH_OK" != "1" ]]; then
  echo "   响应：${HEALTH_BODY:0:300}" >&2
  deploy_failed "健康检查未通过（HTTP ${HEALTH_CODE:-无响应}）"
fi

if [[ "${SETUP_OK:-1}" != "1" ]]; then
  deploy_failed "部署过程中数据库准备步骤失败"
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
    # 软链一律不删（可能是人工放的）
    [[ -L "$d" ]] && continue
    # legacy-* 是**真目录**（迁移期登记的旧扁平结构），是「随时能切回去」的退路 → 永不清理。
    # （第 86 轮：原注释写反了，说 legacy 是软链；实际它会被第 6 个之后的清理删掉。）
    [[ "$(basename "$d")" == legacy-* ]] && continue
    [[ "$d" == "$RELEASE_DIR" ]] && continue
    [[ -n "$PREV_RELEASE" && "$d" == "$PREV_RELEASE" ]] && continue
    KEPT=$((KEPT + 1))
    if [[ "$KEPT" -gt "$KEEP_RELEASES" ]]; then
      echo "   🗑️  删除旧版本: $(basename "$d")"
      rm -rf "$d"
    fi
  done < <(ls -1dt "${RELEASES_DIR}"/*/ 2>/dev/null || true)
fi

write_deploy_outcome 0 "部署成功"

echo ""
echo "✅ deploy-on-server.sh 执行完毕"
echo "   当前版本: $(readlink "$CURRENT_LINK")"
echo "   共享数据: ${DEPLOY_PATH}/.env · database/ · public/uploads/ · logs/"
echo "   回滚方法: 见 deploy/RUNTIME.md「自动回滚 / 手动回滚」一节（注意：自动回滚不回滚数据库结构）"
if [[ -n "$SNAPSHOT_FILE" ]]; then
  echo "   本次部署前快照: ${SNAPSHOT_FILE}"
fi
