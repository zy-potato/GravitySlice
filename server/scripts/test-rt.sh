#!/usr/bin/env bash
# 引力切片 GravitySlice — C++20 实时网关 200 连接负载与 4008/1001/4001 编排核验脚本（pnpm test:rt）
#
# 设计说明（LEARNING §2）：
# - 容器内 rt-load（compose ops profile，node:22-alpine）在 Docker 内网直连 api/realtime/redis，不挂载宿主机 docker.sock；
# - 待容器完成 200 WS 建连、500 次推送延迟、4008 慢消费者与 4001 封禁踢线后，通过信号文件通知本脚本采样峰值 RSS 并发送真实 SIGTERM；
# - 无论成功失败，EXIT trap 均确保拉起 realtime 恢复 healthy，并按 ID 精确清理由本次压测创建的临时访客数据。

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

PG_USER="${GS_PG_USER:-gravityslice}"
export PGPASSWORD="${GS_PG_PASSWORD:-gravityslice}"
PG_DB="${GS_PG_DB:-gravityslice}"

READY_FILE="$ROOT_DIR/reports/.rt-ready-for-sigterm"
RSS_FILE="$ROOT_DIR/reports/.rt-rss.txt"
CLEANUP_FILE="$ROOT_DIR/reports/.rt-cleanup.json"
RUNNER_PID=""

cleanup() {
  if [ -n "$RUNNER_PID" ] && kill -0 "$RUNNER_PID" 2>/dev/null; then
    kill "$RUNNER_PID" 2>/dev/null || true
  fi
  rm -f "$READY_FILE" "$RSS_FILE"

  echo "[test:rt] ensuring realtime container is up and healthy..."
  # SIGTERM 优雅停机后进程可能仍在 0.5~1s 内收尾退出，先短暂等待旧进程退出再拉起并等待 healthy
  sleep 1
  docker compose up -d --no-deps --wait realtime >/dev/null || {
    docker compose restart realtime >/dev/null
    docker compose up -d --no-deps --wait realtime >/dev/null
  }

  if [ -f "$CLEANUP_FILE" ]; then
    echo "[test:rt] cleaning up temporary visitors from dev database & Redis..."
    IDS_CSV="$(CLEANUP_PATH="$CLEANUP_FILE" node -e '
      const fs = require("node:fs");
      const data = JSON.parse(fs.readFileSync(process.env.CLEANUP_PATH, "utf8"));
      const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const clean = (data.visitorIds || []).filter((id) => typeof id === "string" && uuidRe.test(id));
      process.stdout.write(clean.join(","));
    ')"
    if [ -n "$IDS_CSV" ]; then
      docker compose exec -T -e PGPASSWORD postgres \
        psql -U "$PG_USER" -d "$PG_DB" -v ids="$IDS_CSV" -q \
        -c "DELETE FROM users WHERE id = ANY(string_to_array(:'ids', ',')::uuid[]);" >/dev/null 2>&1 || true
      IFS=',' read -r -a UID_ARR <<< "$IDS_CSV"
      for uid in "${UID_ARR[@]}"; do
        docker compose exec -T redis redis-cli DEL "gs:ban:${uid}" "gs:user_sess:${uid}" >/dev/null 2>&1 || true
      done
    fi
    rm -f "$CLEANUP_FILE"
  fi
}
trap cleanup EXIT

rm -f "$READY_FILE" "$RSS_FILE" "$CLEANUP_FILE"
docker compose up -d --wait api realtime redis >/dev/null

docker compose --profile ops run --rm -T rt-load &
RUNNER_PID=$!

# 等待容器完成 ①②③⑤ 并进入等待 SIGTERM 状态（最长 90s）
DEADLINE=$(( $(date +%s) + 90 ))
while [ ! -f "$READY_FILE" ]; do
  if ! kill -0 "$RUNNER_PID" 2>/dev/null; then
    wait "$RUNNER_PID"
    exit $?
  fi
  if [ "$(date +%s)" -ge "$DEADLINE" ]; then
    echo "[test:rt] ERROR: timed out waiting for rt-load ready signal" >&2
    exit 1
  fi
  sleep 0.2
done

# 采样 200 连接在线时的 C++ 实时网关真实容器内存 RSS，随后发 SIGTERM 触发 1001 广播（收口 code-v1.2-7 L-1）
RT_CID="$(docker compose ps -q realtime)"
if [ -n "$RT_CID" ]; then
  docker stats --no-stream --format "{{.MemUsage}} ({{.MemPerc}})" "$RT_CID" > "$RSS_FILE" || echo "N/A" > "$RSS_FILE"
else
  echo "N/A" > "$RSS_FILE"
fi
echo "[test:rt] realtime RSS at peak load: $(cat "$RSS_FILE") -> sending SIGTERM..."
docker compose kill -s SIGTERM realtime

wait "$RUNNER_PID"
RUNNER_PID=""
