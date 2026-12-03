#!/usr/bin/env bash
# 引力切片 GravitySlice — Mac Apple Silicon 跨架构构建 linux/amd64 镜像并推送阿里云香港 ACR（V1.3-1）
#
# 用法示例：
#   GS_ACR_REGISTRY=registry.cn-hongkong.aliyuncs.com/<ns> bash scripts/build-push-prod.sh
#   GS_ACR_REGISTRY=registry.cn-hongkong.aliyuncs.com/<ns> bash scripts/build-push-prod.sh --tag v1.3.0-rc1 --only api
#   GS_ACR_REGISTRY=registry.cn-hongkong.aliyuncs.com/<ns> bash scripts/build-push-prod.sh --only web
#
# 约束：
# - 仅在本机执行构建、前端编译与镜像推送；不自动 SSH 修改线上服务器，结束后打印可直接复制的上线与回滚命令。
# - 严禁向 dist/ 注入任何密钥；推送完成后校验 dist/ 中无 VITE_ADMIN / SMTP_PASS / GS_ENC_KEY 泄漏。

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

REGISTRY="${GS_ACR_REGISTRY:-}"
TAG="${GS_IMAGE_TAG:-$(git rev-parse --short HEAD 2>/dev/null || date -u +%Y%m%d%H%M)}"
ONLY="all"
ALSO_LATEST="false"
APT_MIRROR="${GS_APT_MIRROR:-}"
NPM_REGISTRY="${GS_NPM_REGISTRY:-https://registry.npmjs.org}"

while [ $# -gt 0 ]; do
  case "$1" in
    --tag)
      TAG="${2:?missing --tag value}"
      shift 2
      ;;
    --only)
      ONLY="${2:?missing --only value (all|api|realtime|video-worker|web)}"
      shift 2
      ;;
    --latest)
      ALSO_LATEST="true"
      shift
      ;;
    -h|--help)
      sed -n '2,15p' "$0"
      exit 0
      ;;
    *)
      echo "[build-push] ERROR: unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

case "$ONLY" in
  all|api|realtime|video-worker|web) ;;
  *)
    echo "[build-push] ERROR: --only must be one of: all, api, realtime, video-worker, web" >&2
    exit 1
    ;;
esac

if [ "$ONLY" != "web" ]; then
  REGISTRY="${REGISTRY%/}"
  if [ -z "$REGISTRY" ]; then
    echo "[build-push] ERROR: please set GS_ACR_REGISTRY (e.g. registry.cn-hongkong.aliyuncs.com/gravityslice)" >&2
    exit 1
  fi
  if printf '%s' "$REGISTRY" | grep -qE '[<>[:space:]]'; then
    echo "[build-push] ERROR: GS_ACR_REGISTRY contains invalid characters (<, >, or space): $REGISTRY" >&2
    exit 1
  fi
fi

build_web() {
  echo "[build-push] building frontend dist/ (VITE_DATA_MODE=api)..."
  VITE_DATA_MODE=api pnpm build

  if [ ! -f dist/index.html ] || [ ! -f dist/admin/index.html ]; then
    echo "[build-push] ERROR: dist/index.html or dist/admin/index.html missing" >&2
    exit 1
  fi
  if grep -rnE "VITE_ADMIN|GS_ADMIN_TOKEN|GS_ENC_KEY|SMTP_PASS|GS_S3_SECRET_KEY|GS_AUTH_PEPPER|GS_OTP_PEPPER|dev-local-admin-token|ALIBABA_CLOUD|LTAI[0-9A-Za-z]{12}" dist/ >/dev/null 2>&1; then
    echo "[build-push] ERROR: secret marker detected in dist/! Aborting." >&2
    exit 1
  fi
  echo "[build-push] frontend dist/ built & secret-scan passed."
}

ensure_buildx() {
  if ! docker buildx version >/dev/null 2>&1; then
    echo "[build-push] ERROR: docker buildx is required for linux/amd64 cross-builds" >&2
    exit 1
  fi
  if ! docker buildx inspect gs-amd64-builder >/dev/null 2>&1; then
    echo "[build-push] creating buildx builder 'gs-amd64-builder'..."
    docker buildx create --name gs-amd64-builder --driver docker-container --use >/dev/null
  else
    docker buildx use gs-amd64-builder >/dev/null
  fi
  docker buildx inspect --bootstrap >/dev/null
}

push_image() {
  local name="$1"
  local context="$2"
  local dockerfile="$3"
  local target="$4"
  shift 4

  local tag_args=(-t "${REGISTRY}/${name}:${TAG}")
  if [ "$ALSO_LATEST" = "true" ]; then
    tag_args+=(-t "${REGISTRY}/${name}:latest")
  fi

  local build_args=(
    --platform linux/amd64
    --provenance=false
    --sbom=false
    -f "$dockerfile"
  )
  if [ -n "$target" ]; then
    build_args+=(--target "$target")
  fi
  build_args+=("${tag_args[@]}")
  if [ $# -gt 0 ]; then
    build_args+=("$@")
  fi

  echo "[build-push] building & pushing ${REGISTRY}/${name}:${TAG} (linux/amd64)..."
  docker buildx build "${build_args[@]}" --push "$context"
}

if [ "$ONLY" = "all" ] || [ "$ONLY" = "web" ]; then
  build_web
fi

if [ "$ONLY" != "web" ]; then
  ensure_buildx
fi

if [ "$ONLY" = "all" ] || [ "$ONLY" = "api" ]; then
  push_image "api" "." "server/Dockerfile" "" \
    --build-arg "NPM_REGISTRY=${NPM_REGISTRY}"
fi

if [ "$ONLY" = "all" ] || [ "$ONLY" = "realtime" ]; then
  push_image "realtime" "./server/realtime-gateway" "./server/realtime-gateway/Dockerfile" "runtime" \
    --build-arg "APT_MIRROR=${APT_MIRROR}"
fi

if [ "$ONLY" = "all" ] || [ "$ONLY" = "video-worker" ]; then
  push_image "video-worker" "./server/video-worker" "./server/video-worker/Dockerfile" "runtime" \
    --build-arg "APT_MIRROR=${APT_MIRROR}"
fi

cat <<EOF

[build-push] DONE (tag=${TAG}, scope=${ONLY})

下一步（在确认线上 .env 已就绪后手动执行）：
  1) 同步编排、Caddyfile、备份脚本与前端静态产物到 gs-hk：
     rsync -avz --delete dist/ gs-hk:/opt/gravityslice/dist/
     rsync -avz docker-compose.prod.yml gs-hk:/opt/gravityslice/
     rsync -avz deploy/Caddyfile gs-hk:/opt/gravityslice/deploy/
     rsync -avz server/scripts/backup.sh gs-hk:/opt/gravityslice/scripts/

  2) 登录服务器拉取镜像并平滑更新：
     ssh gs-hk "cd /opt/gravityslice && sed -i 's/^GS_IMAGE_TAG=.*/GS_IMAGE_TAG=${TAG}/' .env && docker compose -f docker-compose.prod.yml pull && docker compose -f docker-compose.prod.yml up -d --wait"

  3) 回滚时只需把 .env 中 GS_IMAGE_TAG 改回旧提交号并重新 docker compose -f docker-compose.prod.yml up -d --wait。
EOF
