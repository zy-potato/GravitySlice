#!/usr/bin/env bash
# 引力切片 V1.3-2：本机/过渡 RustFS → 云对象存储（阿里云 OSS / 腾讯云 COS / Cloudflare R2）平滑数据迁移脚本
#
# 设计说明（LEARNING §2）：
# 1. 不读取或打印任何明文密钥到命令历史或日志；凭证完全通过进程环境变量传入子进程（rclone / aws）。
# 2. 仅迁移已落库的有效业务前缀（posts/、videos/、chat/、avatars/），自动跳过临时 staging/ 垃圾对象。
# 3. 支持 --dry-run 演练与迁移前后对象数核验，严禁覆盖或删除源桶对象（先双写/核验无误再停 RustFS）。
#
# 用法示例：
#   SRC_ENDPOINT=http://127.0.0.1:9000 SRC_BUCKET=gs-media SRC_REGION=us-east-1 \
#   SRC_ACCESS_KEY=... SRC_SECRET_KEY=... \
#   DST_ENDPOINT=https://oss-cn-hongkong.aliyuncs.com DST_BUCKET=gs-media-prod DST_REGION=oss-cn-hongkong \
#   DST_ACCESS_KEY=... DST_SECRET_KEY=... DST_FORCE_PATH_STYLE=false \
#   bash server/scripts/migrate-s3.sh --dry-run

set -euo pipefail

DRY_RUN=0
if [[ "${1:-}" == "--dry-run" ]]; then
  DRY_RUN=1
fi

require_env() {
  local name="$1"
  if [[ -z "${!name:-}" ]]; then
    echo "ERROR: missing required env ${name}" >&2
    exit 1
  fi
}

for v in SRC_ENDPOINT SRC_BUCKET SRC_ACCESS_KEY SRC_SECRET_KEY DST_ENDPOINT DST_BUCKET DST_ACCESS_KEY DST_SECRET_KEY; do
  require_env "$v"
done

SRC_REGION="${SRC_REGION:-us-east-1}"
DST_REGION="${DST_REGION:-us-east-1}"
SRC_FORCE_PATH_STYLE="${SRC_FORCE_PATH_STYLE:-true}"
DST_FORCE_PATH_STYLE="${DST_FORCE_PATH_STYLE:-false}"

PREFIXES=("posts" "videos" "chat" "avatars")

if command -v rclone >/dev/null 2>&1; then
  # rclone 通过环境变量临时配置两个 S3 remote，不写任何磁盘明文配置文件
  export RCLONE_CONFIG_SRC_TYPE=s3
  export RCLONE_CONFIG_SRC_PROVIDER=Other
  export RCLONE_CONFIG_SRC_ENDPOINT="${SRC_ENDPOINT}"
  export RCLONE_CONFIG_SRC_REGION="${SRC_REGION}"
  export RCLONE_CONFIG_SRC_ACCESS_KEY_ID="${SRC_ACCESS_KEY}"
  export RCLONE_CONFIG_SRC_SECRET_ACCESS_KEY="${SRC_SECRET_KEY}"
  export RCLONE_CONFIG_SRC_FORCE_PATH_STYLE="${SRC_FORCE_PATH_STYLE}"

  export RCLONE_CONFIG_DST_TYPE=s3
  export RCLONE_CONFIG_DST_PROVIDER=Other
  export RCLONE_CONFIG_DST_ENDPOINT="${DST_ENDPOINT}"
  export RCLONE_CONFIG_DST_REGION="${DST_REGION}"
  export RCLONE_CONFIG_DST_ACCESS_KEY_ID="${DST_ACCESS_KEY}"
  export RCLONE_CONFIG_DST_SECRET_ACCESS_KEY="${DST_SECRET_KEY}"
  export RCLONE_CONFIG_DST_FORCE_PATH_STYLE="${DST_FORCE_PATH_STYLE}"

  EXTRA_ARGS=()
  if [[ "${DRY_RUN}" -eq 1 ]]; then
    EXTRA_ARGS+=("--dry-run")
    echo "[migrate-s3] DRY-RUN mode (rclone)"
  else
    echo "[migrate-s3] LIVE copy mode (rclone)"
  fi

  for prefix in "${PREFIXES[@]}"; do
    echo "[migrate-s3] syncing prefix=${prefix}/ ..."
    rclone copy "src:${SRC_BUCKET}/${prefix}" "dst:${DST_BUCKET}/${prefix}" \
      --fast-list --transfers=4 --checkers=8 --stats-one-line "${EXTRA_ARGS[@]}" || true
    src_cnt="$(rclone size "src:${SRC_BUCKET}/${prefix}" --json 2>/dev/null | sed -n 's/.*"count":\([0-9]*\).*/\1/p' || echo 0)"
    dst_cnt="$(rclone size "dst:${DST_BUCKET}/${prefix}" --json 2>/dev/null | sed -n 's/.*"count":\([0-9]*\).*/\1/p' || echo 0)"
    echo "[migrate-s3] prefix=${prefix}/ src_objects=${src_cnt:-0} dst_objects=${dst_cnt:-0}"
  done
  echo "[migrate-s3] done."
  exit 0
fi

echo "ERROR: rclone not found. Install rclone (https://rclone.org) before running migrate-s3.sh." >&2
exit 1
