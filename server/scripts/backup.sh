#!/usr/bin/env bash
# 引力切片 GravitySlice — PostgreSQL 逻辑备份与临时库真恢复核验脚本（V1.2-7b / V1.3 cron 通用）
#
# 设计说明（LEARNING §2）：
# 1. 原子落盘与失败留证：先写入 backups/gs-<UTC>.dump.tmp（权限立即锁 600），只有通过 TOC 校验 +
#    临时库 gravityslice_restore_check 全量 pg_restore 核验后才原子 mv 为正式 .dump；任一步失败非零退出并保留 .tmp 排障。
# 2. 为什么必须做真恢复核验（而非只看 pg_dump 退出码）：pg_dump 退出码 0 仅代表流写出成功，
#    磁盘静默位翻转、PostGIS 扩展依赖顺序或损坏索引只有在独立库真实 pg_restore 并核对 schema_migrations 与核心表行数才能检出。
# 3. 零敏感信息泄露：严禁开启 set -x，严禁拼接带密码的命令行参数（ps 可见），凭据仅经 docker compose exec -e PGPASSWORD 传入容器内存。

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

PG_USER="${GS_PG_USER:-gravityslice}"
export PGPASSWORD="${GS_PG_PASSWORD:-gravityslice}"
PG_DB="${GS_PG_DB:-gravityslice}"
CHECK_DB="gravityslice_restore_check"
BACKUP_DIR="${GS_BACKUP_DIR:-$ROOT_DIR/backups}"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

START_EPOCH_MS="$(node -e 'process.stdout.write(String(Date.now()))')"
UTC_STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BASE_NAME="gs-${UTC_STAMP}.dump"
TMP_FILE="${BACKUP_DIR}/${BASE_NAME}.tmp"
FINAL_FILE="${BACKUP_DIR}/${BASE_NAME}"
MANIFEST_FILE="${BACKUP_DIR}/manifest.jsonl"

cleanup_check_db() {
  docker compose exec -T -e PGPASSWORD postgres \
    psql -U "$PG_USER" -d postgres -v ON_ERROR_STOP=1 -q \
    -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${CHECK_DB}' AND pid <> pg_backend_pid();" \
    -c "DROP DATABASE IF EXISTS ${CHECK_DB};" >/dev/null 2>&1 || true
}
trap cleanup_check_db EXIT

# ① 执行自定义压缩格式备份（-Fc 自带 zlib 压缩与并发恢复目录，--no-owner/--no-privileges 便于异机恢复）
: > "$TMP_FILE"
chmod 600 "$TMP_FILE"

echo "[backup] dumping database '${PG_DB}' -> backups/${BASE_NAME}.tmp ..."
docker compose exec -T -e PGPASSWORD postgres \
  pg_dump -U "$PG_USER" -d "$PG_DB" -Fc --no-owner --no-privileges > "$TMP_FILE"

BYTE_SIZE="$(wc -c < "$TMP_FILE" | tr -d ' ')"
if [ "$BYTE_SIZE" -le 0 ]; then
  echo "[backup] ERROR: dump file is empty" >&2
  exit 1
fi

# ② 校验 a：TOC 目录可读且非空
TOC_LINES="$(docker compose exec -T postgres pg_restore --list < "$TMP_FILE" | wc -l | tr -d ' ')"
if [ "$TOC_LINES" -lt 10 ]; then
  echo "[backup] ERROR: pg_restore --list TOC too small (${TOC_LINES} lines)" >&2
  exit 1
fi

# ② 校验 b：创建独立临时库真恢复并比对迁移版本与四张核心业务表行数（误差 < 5%）
cleanup_check_db
docker compose exec -T -e PGPASSWORD postgres \
  psql -U "$PG_USER" -d postgres -v ON_ERROR_STOP=1 -q \
  -c "CREATE DATABASE ${CHECK_DB};" \
  -c "\\connect ${CHECK_DB}" \
  -c "CREATE EXTENSION IF NOT EXISTS postgis;"

docker compose exec -T -e PGPASSWORD postgres \
  pg_restore -U "$PG_USER" -d "$CHECK_DB" --no-owner --no-privileges --exit-on-error < "$TMP_FILE"

query_scalar() {
  local db="$1"
  local sql="$2"
  docker compose exec -T -e PGPASSWORD postgres \
    psql -U "$PG_USER" -d "$db" -At -v ON_ERROR_STOP=1 -c "$sql" | tr -d '[:space:]'
}

SRC_MIG="$(query_scalar "$PG_DB" "SELECT COUNT(*) FROM schema_migrations;")"
RST_MIG="$(query_scalar "$CHECK_DB" "SELECT COUNT(*) FROM schema_migrations;")"

if [ -z "$SRC_MIG" ] || [ "$SRC_MIG" -le 0 ] || [ "$SRC_MIG" != "$RST_MIG" ]; then
  echo "[backup] ERROR: schema_migrations mismatch (source=${SRC_MIG}, restored=${RST_MIG})" >&2
  exit 1
fi

for tbl in users signals reports direct_messages; do
  EXISTS_FLAG="$(query_scalar "$CHECK_DB" "SELECT CASE WHEN to_regclass('public.${tbl}') IS NOT NULL THEN 1 ELSE 0 END;")"
  if [ "$EXISTS_FLAG" != "1" ]; then
    echo "[backup] ERROR: missing core table '${tbl}' in restored database" >&2
    exit 1
  fi
  SRC_CNT="$(query_scalar "$PG_DB" "SELECT COUNT(*) FROM ${tbl};")"
  RST_CNT="$(query_scalar "$CHECK_DB" "SELECT COUNT(*) FROM ${tbl};")"
  if [ "$SRC_CNT" -gt 0 ]; then
    if [ "$RST_CNT" -le 0 ]; then
      echo "[backup] ERROR: restored table '${tbl}' has 0 rows (source=${SRC_CNT})" >&2
      exit 1
    fi
    DIFF=$(( SRC_CNT > RST_CNT ? SRC_CNT - RST_CNT : RST_CNT - SRC_CNT ))
    if [ $(( DIFF * 100 )) -ge $(( SRC_CNT * 5 + 1 )) ]; then
      echo "[backup] ERROR: table '${tbl}' row count drift >= 5% (source=${SRC_CNT}, restored=${RST_CNT})" >&2
      exit 1
    fi
  elif [ "$RST_CNT" != "0" ]; then
    echo "[backup] ERROR: table '${tbl}' expected 0 rows, got ${RST_CNT}" >&2
    exit 1
  fi
done

cleanup_check_db

# 校验全部通过后原子转正并锁死 600 权限
mv "$TMP_FILE" "$FINAL_FILE"
chmod 600 "$FINAL_FILE"

# ③ 计算 SHA-256（兼容 macOS shasum 与 Linux sha256sum）并追加 manifest.jsonl
if command -v sha256sum >/dev/null 2>&1; then
  SHA256="$(sha256sum "$FINAL_FILE" | awk '{print $1}')"
else
  SHA256="$(shasum -a 256 "$FINAL_FILE" | awk '{print $1}')"
fi

END_EPOCH_MS="$(node -e 'process.stdout.write(String(Date.now()))')"
DURATION_MS=$(( END_EPOCH_MS - START_EPOCH_MS ))

printf '{"file":"%s","bytes":%s,"sha256":"%s","migrations":%s,"durationMs":%s,"createdAt":"%s"}\n' \
  "$BASE_NAME" "$BYTE_SIZE" "$SHA256" "$RST_MIG" "$DURATION_MS" "$UTC_STAMP" >> "$MANIFEST_FILE"
chmod 600 "$MANIFEST_FILE"

# ④ 保留策略：日备最近 14 份 + 周备最近 8 份（按文件 UTC 日期归桶，超出集合的旧 .dump 自动清理）
BACKUP_DIR_ENV="$BACKUP_DIR" node -e '
const fs = require("node:fs");
const path = require("node:path");
const dir = process.env.BACKUP_DIR_ENV;
const files = fs.readdirSync(dir)
  .filter((f) => /^gs-\d{8}T\d{6}Z\.dump$/.test(f))
  .sort()
  .reverse();

const keep = new Set();
const dailySeen = new Set();
const weeklySeen = new Set();

function isoWeekKey(yyyymmdd) {
  const y = Number(yyyymmdd.slice(0, 4));
  const m = Number(yyyymmdd.slice(4, 6)) - 1;
  const d = Number(yyyymmdd.slice(6, 8));
  const dt = new Date(Date.UTC(y, m, d));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((dt - yearStart) / 86400000) + 1) / 7);
  return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

// 同一天最新一份计入日备（最多 14 天），当日内更新运行也保留最新 14 个文件防止同日多次演练误删刚产出的备份
for (const f of files.slice(0, 14)) keep.add(f);
for (const f of files) {
  const day = f.slice(3, 11);
  if (dailySeen.size < 14 && !dailySeen.has(day)) {
    dailySeen.add(day);
    keep.add(f);
  }
  const wk = isoWeekKey(day);
  if (weeklySeen.size < 8 && !weeklySeen.has(wk)) {
    weeklySeen.add(wk);
    keep.add(f);
  }
}

for (const f of files) {
  if (!keep.has(f)) {
    fs.unlinkSync(path.join(dir, f));
  }
}
'

echo "[backup] restore_check ok | file=${BASE_NAME} bytes=${BYTE_SIZE} migrations=${RST_MIG} durationMs=${DURATION_MS}"
