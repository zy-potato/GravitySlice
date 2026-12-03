#!/usr/bin/env bash
# V1.3-4c DeepSeek 真 Key 冒烟：在 api 容器里用它自己的 GS_LLM_* 调一次，确认 Key / 余额 / 出网 / 模型名。
# 用法：scripts/llm-smoke.sh local   （本机 docker compose）
#       scripts/llm-smoke.sh prod    （SSH 别名 gs-hk，/opt/gravityslice）
# 不打印 Key；只输出状态、模型、耗时、JSON 是否可解析。需要先把 Key 写进对应 .env 并重建 api 容器。
set -euo pipefail
cd "$(dirname "$0")/.."
target="${1:-local}"
case "$target" in
  local)
    docker compose exec -T api node --input-type=module - < scripts/llm-smoke.mjs
    ;;
  prod)
    ssh gs-hk "cd /opt/gravityslice && docker compose -f docker-compose.prod.yml exec -T api node --input-type=module -" < scripts/llm-smoke.mjs
    ;;
  *)
    echo "用法：$0 local|prod" >&2
    exit 64
    ;;
esac
