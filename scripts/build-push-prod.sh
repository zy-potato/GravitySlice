#!/usr/bin/env bash
# 引力切片 GravitySlice — Mac Apple Silicon 跨架构构建 linux/amd64 镜像并推送阿里云香港 ACR（V1.3-1）
#
# 用法示例：
#   GS_ACR_REGISTRY=registry.cn-hongkong.aliyuncs.com/<ns> bash scripts/build-push-prod.sh
#   GS_ACR_REGISTRY=registry.cn-hongkong.aliyuncs.com/<ns> bash scripts/build-push-prod.sh --tag v1.3.0-rc1 --only api
#   GS_ACR_REGISTRY=registry.cn-hongkong.aliyuncs.com/<ns> bash scripts/build-push-prod.sh --only web
#   bash scripts/build-push-prod.sh --only web --allow-dirty   # 仅调试：允许构建相关路径有未提交改动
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
ALLOW_DIRTY="false"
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
    --allow-dirty)
      ALLOW_DIRTY="true"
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

# 脏工作树守卫（code-v1.3-4c L-1）：TAG 取自 HEAD 提交号，构建相关路径有未提交改动时
# 镜像 / dist 内容与标签对不上，回滚会回到「另一份代码」。只看会进入产物的路径，
# 外部工具生成物（.claude/、.mcp.json、AGENTS.md 等）不影响构建，不拦。
BUILD_PATHS=(src server public admin index.html package.json pnpm-lock.yaml pnpm-workspace.yaml .dockerignore vite.config.ts tsconfig.json tsconfig.app.json tsconfig.node.json docker-compose.prod.yml deploy)
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  DIRTY="$(git status --porcelain -- "${BUILD_PATHS[@]}" 2>/dev/null || true)"
  if [ -n "$DIRTY" ] && [ "$ALLOW_DIRTY" != "true" ]; then
    echo "[build-push] ERROR: 构建相关路径有未提交改动，TAG=${TAG} 与产物内容会对不上；先 git commit，或调试时加 --allow-dirty：" >&2
    echo "$DIRTY" >&2
    exit 1
  fi
fi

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

# 前端产物同步只在本次确实构建了 dist/ 时打印（code-v1.3-6a M-2）：
# rsync 用 --no-times 让远端 mtime = 同步时间，否则 -a 保留本机构建时间，
# 同步一份 7 天前构建的 dist/ 后 find -mtime +7 会把在用分块全删、线上白屏。
WEB_HINT=""
DIST_CMDS=""
if [ "$ONLY" = "all" ] || [ "$ONLY" = "web" ]; then
  WEB_HINT="与前端静态产物"
  DIST_CMDS='     rsync -rvz --no-times dist/ gs-hk:/opt/gravityslice/dist/
     # 不带 --delete（code-v1.3-4c L-5）：旧页面上的用户懒加载旧 hash 分块不会 404；
     # 隔一版再清理 7 天前的旧分块（--no-times 使本次同步的文件 mtime 为当前时间）：
     ssh gs-hk "find /opt/gravityslice/dist/assets -type f -mtime +7 -delete"
'
fi

cat <<EOF

[build-push] DONE (tag=${TAG}, scope=${ONLY})

下一步（在确认线上 .env 已就绪后手动执行）：
  1) 同步编排、Caddyfile、备份脚本${WEB_HINT}到 gs-hk：
${DIST_CMDS}     rsync -avz docker-compose.prod.yml gs-hk:/opt/gravityslice/
     rsync -avz deploy/Caddyfile gs-hk:/opt/gravityslice/deploy/
     rsync -avz server/scripts/backup.sh gs-hk:/opt/gravityslice/scripts/

  2) 登录服务器拉取镜像并平滑更新：
     ssh gs-hk "cd /opt/gravityslice && sed -i 's/^GS_IMAGE_TAG=.*/GS_IMAGE_TAG=${TAG}/' .env && docker compose -f docker-compose.prod.yml pull && docker compose -f docker-compose.prod.yml up -d --wait"

  3) 回滚时只需把 .env 中 GS_IMAGE_TAG 改回旧提交号并重新 docker compose -f docker-compose.prod.yml up -d --wait。
EOF
