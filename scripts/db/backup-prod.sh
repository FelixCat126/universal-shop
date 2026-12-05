#!/usr/bin/env bash
# 生产备份：pg_dump + uploads 打包 + 保留期清理；不修改数据库内容
#
# 兼容两种 PG 部署形态（自动判定）：
#   - 宿主机安装了 postgresql-client → 直连 pg_dump
#   - PG 跑在容器里（宿主机无 client）→ docker exec 进容器执行
# 详见 scripts/db/pg-lib.sh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

# shellcheck source=scripts/db/pg-lib.sh
source "$SCRIPT_DIR/pg-lib.sh"

ENV_FILE="${BACKUP_ENV_FILE:-$ROOT/.env}"
if [[ ! -f "$ENV_FILE" ]]; then
  echo "❌ 未找到环境文件: $ENV_FILE"
  exit 1
fi

# 只读取需要的键，避免 .env 中含空格/特殊字符的未加引号值导致 source 报错
DB_URL="$(grep -E '^DATABASE_URL=' "$ENV_FILE" | head -1 | cut -d= -f2- | sed 's/^"//; s/"$//')"
: "${DB_URL:?请在 $ENV_FILE 中设置 DATABASE_URL}"

TS="$(date +%Y%m%d-%H%M%S)"
BACKUP_ROOT="${BACKUP_DIR:-$ROOT/database/backups}"
BACKUP_DIR="$BACKUP_ROOT/$TS"
mkdir -p "$BACKUP_DIR"

echo "📥 备份 PostgreSQL 到 $BACKUP_DIR/shop.sql.gz"
# 先在当前 shell 初始化一次，让 PG_MODE 在后续 manifest 中可见
# （pg_dump_stream 内部走管道子 shell，变量不会回传）
pg_init "$DB_URL"
pg_dump_stream "$DB_URL" | gzip > "$BACKUP_DIR/shop.sql.gz"

# 空/损坏备份必须在第一时间失败，而不是留到恢复时才发现
if [[ ! -s "$BACKUP_DIR/shop.sql.gz" ]]; then
  echo "❌ 备份文件为空，已中止" >&2
  rm -f "$BACKUP_DIR/shop.sql.gz"
  exit 1
fi
# gzip 完整性校验（管道写坏时能立刻发现）
if ! gzip -t "$BACKUP_DIR/shop.sql.gz" 2>/dev/null; then
  echo "❌ 备份文件 gzip 校验失败，已中止" >&2
  rm -f "$BACKUP_DIR/shop.sql.gz"
  exit 1
fi
BACKUP_SIZE="$(du -h "$BACKUP_DIR/shop.sql.gz" | cut -f1)"
echo "   备份大小: $BACKUP_SIZE"

if [[ -d "$ROOT/public/uploads" ]]; then
  echo "📦 打包 public/uploads"
  tar -czf "$BACKUP_DIR/uploads.tar.gz" -C "$ROOT/public" uploads
  test -s "$BACKUP_DIR/uploads.tar.gz" || { echo "❌ uploads 打包失败" >&2; exit 1; }
fi

# 写一份元数据，便于人工核对备份对应的时间点与库表数量
{
  echo "timestamp=$TS"
  echo "size_bytes=$(stat -c %s "$BACKUP_DIR/shop.sql.gz" 2>/dev/null || stat -f %z "$BACKUP_DIR/shop.sql.gz")"
  echo "pg_mode=${PG_MODE:-unknown}"
  echo "table_count=$(pg_scalar "$DB_URL" "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'")"
} > "$BACKUP_DIR/manifest.txt"

#
# 异地备份标记（第 73 轮）
# ---------------------------------------------------------------------------
# 为什么要有：
#   以前"异地备份有没有在跑"只能看**日志里的一行字** —— 日志没人看，
#   于是"OSS 凭据过期 / 上传脚本改坏了 / 定时器停了"这些情况，
#   在监控里**一直是绿的**（本地备份成功 = 巡检通过）。
#   现在上传成功后写一个标记文件，巡检直接读它：
#   没有标记 = 异地备份从没成功过 → 报红。
write_offsite_marker () {
  local target="$1" bytes="$2" kind="$3"
  mkdir -p "$ROOT/logs" 2>/dev/null || true
  {
    echo "{"
    echo "  \"at\": \"$(date -u +%Y-%m-%dT%H:%M:%SZ)\","
    echo "  \"timestamp\": \"$TS\","
    echo "  \"target\": \"$target\","
    echo "  \"kind\": \"$kind\","
    echo "  \"bytes\": $bytes"
    echo "}"
  } > "$ROOT/logs/offsite-backup.json"
  echo "   🏁 已写异地备份标记: $ROOT/logs/offsite-backup.json"
}

if [[ -n "${BACKUP_OFFSITE_DIR:-}" ]]; then
  echo "☁️ 复制到异地目录: $BACKUP_OFFSITE_DIR"
  mkdir -p "$BACKUP_OFFSITE_DIR"
  cp -a "$BACKUP_DIR" "$BACKUP_OFFSITE_DIR/"
  write_offsite_marker "$BACKUP_OFFSITE_DIR" "$(du -sk "$BACKUP_DIR" | awk '{print $1 * 1024}')" "dir"
fi

# 异地对象存储（阿里云 OSS，第 72 轮）：
# 目录副本还在**同一块盘**上（只防误删，不防盘坏）→ 真异地要 OSS。
# 没配凭据就跳过（不能因为没配就让每日备份失败）。
if [[ -n "${OSS_ACCESS_KEY_ID:-}" && -n "${OSS_ACCESS_KEY_SECRET:-}" && -n "${OSS_BUCKET:-}" ]]; then
  echo "☁️ 上传到 OSS: ${OSS_BUCKET}/${OSS_PREFIX:-universal-shop}/$TS"
  # 失败只报错、不影响本次备份（本地备份已经成功了）
  # 但**不写标记** —— 巡检要靠这个标记判断"异地副本到底还在不在"。
  if node "$ROOT/scripts/db/backup-offsite-upload.mjs" "$BACKUP_DIR"; then
    write_offsite_marker "oss://${OSS_BUCKET}/${OSS_PREFIX:-universal-shop}/$TS" "$(du -sk "$BACKUP_DIR" | awk '{print $1 * 1024}')" "oss"
  else
    echo "⚠️ 异地上传失败（本地备份仍然有效）"
  fi
else
  echo "ℹ️ 未配置 OSS 凭据，跳过异地对象存储上传（备份仍在本地）"
fi

# 保留最近 14 天（BACKUP_RETENTION_DAYS 可覆盖）
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -mtime +"$RETENTION_DAYS" -exec rm -rf {} +

echo "✅ 备份完成: $BACKUP_DIR"
