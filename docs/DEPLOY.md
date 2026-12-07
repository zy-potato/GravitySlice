# 引力切片 GravitySlice — 香港 2C2G 种子内测部署与运维手册（`V1.3-1`）

> 适用环境：香港 CN2 轻量云服务器（2C2G / Ubuntu 24.04 LTS / `x86_64` / 2Gi `/swapfile`）、阿里云香港 ACR 私有仓库、域名 `gravityslice.cn`（免 ICP 备案）、方案 A（轻量 RustFS 持久化卷 + Caddy 同域 HTTPS 预签名反代）、Resend SMTP（`465 TLS`）。
> 安全红线：**绝不把 `.env` 提交 Git，绝不在服务器本机编译 Node/C++20 源码，绝不对线上压测。**
> 日常发版速查：已上线后的常规迭代请直接看 **[§9 日常发版标准流程（按改动类型速查）](#9-日常发版标准流程按改动类型速查)**。

---

## 1. 服务器目录与一次性初始化（SSH 别名 `gs-hk`）

已就绪前提：非 root 用户 `deploy`（SSH 密钥登录，已禁用 root/密码）、安全组与 `ufw` 仅放行 TCP `22 / 80 / 443`、Docker Engine + Compose 已安装、`/opt/gravityslice`（含 `backups/`）归属 `deploy`。

### 1.1 在服务器创建子目录并初始化 `.env`

```bash
ssh gs-hk "mkdir -p /opt/gravityslice/{deploy,dist,scripts,backups} && chmod 700 /opt/gravityslice/backups"
scp .env.prod.example gs-hk:/opt/gravityslice/.env
ssh gs-hk "chmod 600 /opt/gravityslice/.env"
```

在服务器编辑 `/opt/gravityslice/.env`，把全部 `CHANGE_ME_*` 替换为高熵随机值（可在服务器执行 `openssl rand -hex 32` 生成，严禁复用本地开发默认值）：

| 变量 | 说明与生成方式 |
| --- | --- |
| `GS_ACR_REGISTRY` | 阿里云香港 ACR 命名空间，例如 `registry.cn-hongkong.aliyuncs.com/<your-ns>` |
| `GS_PG_PASSWORD` | `openssl rand -hex 24` |
| `GS_AUTH_PEPPER` | `openssl rand -hex 32` |
| `GS_OTP_PEPPER` | `openssl rand -hex 32` |
| `GS_ENC_KEY` | **严格 64 位 hex（32 字节）**：`openssl rand -hex 32` |
| `GS_ADMIN_TOKEN` | 后台 `/admin/` 解锁口令：`openssl rand -hex 24`（仅保存在本地密码管理器） |
| `SMTP_PASS` | Resend 控制台生成的 API Key（`SMTP_HOST=smtp.resend.com`、`SMTP_PORT=465`、`SMTP_SECURE=true`、`SMTP_USER=resend`） |
| `GS_S3_ACCESS_KEY` / `GS_S3_SECRET_KEY` | `openssl rand -hex 16` 与 `openssl rand -hex 24` |
| `AMAP_KEY` | 可选；留空回退内置 68 地点 |
| `COMPOSE_PROFILES` | 方案 A（RustFS）**必须**写 `local-s3`：compose 没有默认 profile，缺了 rustfs 不会被创建 / 更新（`V1.3-4c` 上线终审 H-2）；切 OSS/COS 后清空 |
| `GS_RUSTFS_IMAGE` | 锁定 `rustfs/rustfs@sha256:<digest>`，避免 `:latest` 拉到新版读旧数据卷 |

---

## 2. 本机 Apple Silicon 跨架构构建与首次上线

> 2C2G 服务器只拉镜像、不编译。所有 `linux/amd64` 镜像和前端 `dist/` 均在 Mac 本机构建。

### 2.1 构建前端并推送 `linux/amd64` 镜像到阿里云香港 ACR

```bash
export GS_ACR_REGISTRY="registry.cn-hongkong.aliyuncs.com/<你的命名空间>"
bash scripts/build-push-prod.sh --latest
```

按模块增量构建示例：
- 仅更新前端：`bash scripts/build-push-prod.sh --only web`
- 仅更新 API 镜像：`bash scripts/build-push-prod.sh --only api`

### 2.2 同步部署文件并启动服务

> 首次上线用本节；**已有线上数据的升级发版一律按 §8 清单**（发版前备份、补 `.env`、显式迁移、保留旧 `dist` 以便回滚）。

```bash
TAG="$(git rev-parse --short HEAD)"
rsync -rvz --no-times dist/ gs-hk:/opt/gravityslice/dist/   # 不带 --delete，旧分块隔一版再清（见 §8）；--no-times 让远端 mtime=同步时间
rsync -avz docker-compose.prod.yml gs-hk:/opt/gravityslice/
rsync -avz deploy/Caddyfile gs-hk:/opt/gravityslice/deploy/
rsync -avz server/scripts/backup.sh gs-hk:/opt/gravityslice/scripts/

ssh gs-hk "chmod +x /opt/gravityslice/scripts/backup.sh \
  && cd /opt/gravityslice \
  && sed -i 's/^GS_IMAGE_TAG=.*/GS_IMAGE_TAG=${TAG}/' .env \
  && docker compose -f docker-compose.prod.yml pull \
  && docker compose -f docker-compose.prod.yml up -d --wait"
```

---

## 3. 上线冒烟验收清单（逐项核对）

1. **HTTPS 与健康检查**：
   ```bash
   curl -fsSI https://www.gravityslice.cn | head -n 5   # 应返回 301 → https://gravityslice.cn
   curl -fsS https://gravityslice.cn/api/health          # 应返回 {"ok":true,"db":"ok","redis":"ok",...}
   curl -fsS https://gravityslice.cn/api/config/public   # 应返回 {"authProviders":["email"],"inviteRequired":true}
   ```
2. **端口最小暴露面复核（在服务器执行）**：
   ```bash
   ssh gs-hk "ss -tulpn | grep -E ':(5432|6379|8787|8788|9000|9001)\\b'"
   ```
   期望：**空输出**（仅 `80`/`443` 监听公网）。
3. **RustFS 预签名防越权核验**：
   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' https://gravityslice.cn/gs-media/            # 期望 403
   curl -s -o /dev/null -w '%{http_code}\n' https://gravityslice.cn/gs-media/staging/a   # 无签名 GET 期望 403
   ```
4. **首枚内测邀请码与发信闭环**：
   - 打开 `https://gravityslice.cn/admin/`，输入 `GS_ADMIN_TOKEN` 解锁；
   - 在「邀请码」面板生成 1 枚种子邀请码（单次或多人通用码）；
   - 打开 `https://gravityslice.cn`，确认登录抽屉仅显示「邮箱」且提示填写内测邀请码；用真实邮箱收 Resend 验证码完成注册、发一条带图帖子（验证 RustFS HTTPS 预签名直传与去 EXIF 清洗）、打开主页/帖子分享二维码卡片扫码验证回流、开启实时 WebSocket（`wss://gravityslice.cn/rt`）验证在线通知。
5. **合规页与申诉页直达**：
   - 浏览器无痕模式访问 `https://gravityslice.cn/legal/terms`、`https://gravityslice.cn/legal/privacy`（核对 G2 推荐算法说明）与 `https://gravityslice.cn/appeal`。

---

## 4. 每日自动备份、异地冷备与恢复演练

### 4.1 服务器每日 `cron`（每天 04:00 逻辑备份 + 临时库真恢复核验）

```bash
ssh gs-hk "GS_COMPOSE_FILE=docker-compose.prod.yml /opt/gravityslice/scripts/backup.sh"
```
确认输出 `restore_check ok` 后写入 `deploy` 用户的 crontab：

```bash
ssh gs-hk "(crontab -l 2>/dev/null | grep -v '/opt/gravityslice/scripts/backup.sh'; \
  echo '0 4 * * * GS_COMPOSE_FILE=docker-compose.prod.yml /opt/gravityslice/scripts/backup.sh >> /opt/gravityslice/backups/cron.log 2>&1') | crontab -"
```

- 备份文件权限自动锁死 `600`，`backups/` 权限 `700`，自动保留近 **14 份日备 + 8 份周备**，每份写入 SHA-256 至 `backups/manifest.jsonl`。
- 日志轮转：如 `cron.log` 长期增长，可按月截断或配 `logrotate`（容器日志已由 Compose `json-file max-size=10m max-file=3` 自动轮转）。

### 4.2 本机 Mac 定期拉取异地冷备（零云存储费用）

```bash
mkdir -p ~/Backups/gravityslice-hk && chmod 700 ~/Backups/gravityslice-hk
rsync -avz gs-hk:/opt/gravityslice/backups/ ~/Backups/gravityslice-hk/
find ~/Backups/gravityslice-hk -type f -exec chmod 600 {} +
```

### 4.3 灾难恢复（从指定 `.dump` 恢复）

```bash
ssh gs-hk 'cd /opt/gravityslice \
  && docker compose -f docker-compose.prod.yml stop api realtime video-worker \
  && set -a && . ./.env && set +a \
  && export PGPASSWORD="$GS_PG_PASSWORD" \
  && docker compose -f docker-compose.prod.yml exec -T -e PGPASSWORD postgres \
       pg_restore -U "$GS_PG_USER" -d "$GS_PG_DB" --clean --if-exists --no-owner --no-privileges \
       < /opt/gravityslice/backups/<gs-YYYYMMDDTHHMMSSZ.dump> \
  && docker compose -f docker-compose.prod.yml up -d --wait'
```

---

## 5. 日常运维巡检与快速回滚

- **资源巡检**：
  ```bash
  ssh gs-hk "free -h && df -h / && docker stats --no-stream"
  ```
  健康基线：总常驻内存 `< 1.1Gi`、`realtime` `< 20MiB`、`api` `< 300MiB`、Swap 使用率低且稳定。
- **实时查看脱敏日志**：
  ```bash
  ssh gs-hk "cd /opt/gravityslice && docker compose -f docker-compose.prod.yml logs -f --tail=100 api realtime caddy"
  ```
- **一键回滚到上一个提交镜像**（前端需同时回退：发版前保留的 `dist-<旧TAG>` 换回 `dist`，见 §8 回滚段；schema 不回退，迁移对旧代码前向兼容）：
  ```bash
  PREV_TAG="<上一稳定短提交号>"
  ssh gs-hk "cd /opt/gravityslice && sed -i 's/^GS_IMAGE_TAG=.*/GS_IMAGE_TAG=${PREV_TAG}/' .env \
    && docker compose -f docker-compose.prod.yml up -d --wait"
  ```

---

## 6. `V1.3-2` 平滑切换至阿里云 OSS / 腾讯云 COS / Cloudflare R2 + CDN 指南

> 配 `S3_CDN_BASE_URL` 时，CDN 回源响应须放行主站 Origin 的 `Access-Control-Allow-Origin`，否则分享卡（`crossOrigin='anonymous'` 取封面 / 头像）会静默降级为无图版式（`code-v1.3-4c` L-3）。

> `V1.3-2` 已在 Node `server/src/storage/s3.ts` 与 C++20 `server/video-worker/src/s3_client.cpp` 双端补齐 **Virtual-Hosted Style（`S3_FORCE_PATH_STYLE=false`）**、AWS SDK `WHEN_REQUIRED` 校验和兼容、`S3_SKIP_BUCKET_INIT=true` 最小权限子账号支持以及公域媒体 `S3_CDN_BASE_URL` 302 卸载（私域聊天媒体 `/api/chat-media/*` 永不走公网 CDN）。

1. **在云控制台创建私有桶并配最小权限子账号（RAM / CAM）**：
   - 仅授予目标桶的 `GetObject / PutObject / DeleteObject` 权限；
   - Bucket CORS 放行 `https://gravityslice.cn` 执行 `PUT / OPTIONS / HEAD`（`AllowedHeaders: *`，`ExposeHeaders: ETag`）；
   - 如启用 CDN 卸载公域帖子媒体：为 CDN 回源配置私有桶回源鉴权（或仅对 `posts/*`、`videos/*` 前缀放行 CDN 回源，严禁公开 `chat_media/*`、`chat_videos/*` 与 `staging/*`）。
2. **先演练再同步历史对象（仅同步业务前缀，不删源桶）**：
   ```bash
   chmod +x server/scripts/migrate-s3.sh
   # 先 --dry-run 核对对象数，确认无误去掉 --dry-run 执行正式迁移
   SRC_ENDPOINT=... SRC_BUCKET=gs-media SRC_ACCESS_KEY=... SRC_SECRET_KEY=... \
   DST_ENDPOINT=https://oss-cn-hongkong.aliyuncs.com DST_BUCKET=<你的云桶> DST_REGION=oss-cn-hongkong \
   DST_ACCESS_KEY=... DST_SECRET_KEY=... DST_FORCE_PATH_STYLE=false \
   bash server/scripts/migrate-s3.sh --dry-run
   ```
3. **更新 `/opt/gravityslice/.env` 切换云存储并停用本地 RustFS（释放 `256MiB` 内存）**：
   - 阿里云香港 OSS 示例：`S3_ENDPOINT=https://oss-cn-hongkong-internal.aliyuncs.com`（同地域内网免流量）、`S3_PUBLIC_ENDPOINT=https://oss-cn-hongkong.aliyuncs.com`、`S3_REGION=oss-cn-hongkong`、`S3_FORCE_PATH_STYLE=false`、`S3_SKIP_BUCKET_INIT=true`、`S3_CDN_BASE_URL=https://cdn.gravityslice.cn`（可选）；
   - 腾讯云香港 COS 示例：`S3_ENDPOINT=https://cos.ap-hongkong.myqcloud.com`、`S3_PUBLIC_ENDPOINT=https://cos.ap-hongkong.myqcloud.com`、`S3_REGION=ap-hongkong`、`S3_FORCE_PATH_STYLE=false`、`S3_SKIP_BUCKET_INIT=true`；
   - Cloudflare R2 示例：`S3_FORCE_PATH_STYLE=true`、`S3_REGION=auto`、`S3_SKIP_BUCKET_INIT=true`；
   - 清空 `.env` 中 `COMPOSE_PROFILES=`，执行 `docker compose -f docker-compose.prod.yml up -d --wait --remove-orphans` 验证发图、视频转码与聊天私域图无误即可。

## 7. `V1.3-4c` 接通 DeepSeek 辅助帖子转信号（只换配置，不换镜像、不迁移）

> **前提**：线上镜像已包含 `V1.3-2` 及之后的代码（含 `POST /api/plaza/posts/:id/suggest-signal`）。从 `V1.3-1`（`a18de08`）升级时先按 §8 整体发版，本节对应 §8 第 14 步。

> 隐私口径见 `docs/data/v1.3-2-ops-curation.md §6`：只发公开帖子的标题 / 截断正文 / 标签 / 切片 / 公开地名，零坐标零 PII；Key 缺失、超时或返回不合规时自动降级本地规则。DeepSeek 按调用量计费，Key 由负责人本人在 DeepSeek 开放平台创建并充值，**只写进服务器 `.env`，绝不进 Git、聊天记录或日志**。

1. **填 Key**（由用户本人 SSH 上去编辑，避免 Key 出现在命令历史）：`ssh gs-hk`，`vi /opt/gravityslice/.env`，填写 `GS_LLM_API_KEY=`（`GS_LLM_BASE_URL` / `GS_LLM_MODEL` / `GS_LLM_TIMEOUT_MS` 保持默认即可）。
2. **只重建 api 容器**（沿用当前 `GS_IMAGE_TAG`）：
   ```bash
   ssh gs-hk "cd /opt/gravityslice && docker compose -f docker-compose.prod.yml up -d --no-deps --wait api"
   ```
3. **冒烟**：本机执行 `scripts/llm-smoke.sh prod`，期望输出 `{"ok":true,"status":200,...,"jsonOk":true}`；`/admin/`「运维与漏斗」卡片显示「LLM 开」。
4. **回退**：把 `GS_LLM_API_KEY` 清空后重复第 2 步，即恢复本地规则降级。

本机同理：Key 写进仓库根目录 `.env`（已被 `.gitignore`），`docker compose up -d --no-deps api` 后执行 `scripts/llm-smoke.sh local`。

## 8. 升级发版清单（`V1.3-4c` 上线终审定稿：香港 `a18de08` → V1.3-2…4c，按顺序执行）

**本机（发版前）**
1. 修 H-1：还原 `docker-compose.yml` 的 `AMAP_KEY` 默认值；`.gitignore` 加 `.codegraph/` 等（L-2）。
2. 4c 门禁和双审都通过后，**先本地 `git commit`**（得到干净的 `TAG`，见 L-1），再跑完整全量 `pnpm test:e2e`。
3. `bash scripts/build-push-prod.sh`（不加 `--only`，四个产物全量构建；脚本自带 dist 密钥扫描），记下 `TAG`。

**服务器（`ssh gs-hk`，`cd /opt/gravityslice`，低峰期执行；可先在后台挂维护公告）**
4. 记录现状：`grep '^GS_IMAGE_TAG=' .env`（预期 `a18de08`，作为回滚目标）；查出 rustfs 容器的镜像 digest（见 H-2 改法第 2 步）；`docker compose -f docker-compose.prod.yml ps`。
5. **发版前备份**：`GS_COMPOSE_FILE=docker-compose.prod.yml ./scripts/backup.sh`，必须看到 `restore_check ok`。另外建议做一次媒体卷冷备：`docker run --rm -v gravityslice_gs_rustfs_data:/d:ro -v /opt/gravityslice/backups:/b alpine tar czf /b/rustfs-pre-<TAG>.tgz -C /d .`（卷名以 `docker volume ls` 显示为准）。随后把备份拉回本机（§4.2）。
6. **备份旧前端**：`cp -a dist dist-a18de08`（M-2）。
7. **补 `.env`**（由用户本人编辑，不经命令历史；以下都不是密钥）：
   - `COMPOSE_PROFILES=local-s3`
   - `GS_RUSTFS_IMAGE=rustfs/rustfs@sha256:<第 4 步查到的线上 digest>`
   - `S3_FORCE_PATH_STYLE=true`
   - `S3_SKIP_BUCKET_INIT=false`
   - `S3_CDN_BASE_URL=`
   - `GS_MODERATION_PROVIDER=local`、`GS_MODERATION_FAIL_MODE=review`、`GS_MODERATION_TIMEOUT_MS=2500`；`GS_MODERATION_ACCESS_KEY=`、`GS_MODERATION_SECRET_KEY=`、`GS_MODERATION_ENDPOINT=`、`GS_MODERATION_REGION=` 均留空
   - `GS_SENTRY_DSN=`（留空）、`GS_SENTRY_ENV=production`、`GS_SENTRY_RELEASE=<TAG>`
   - `GS_SLOW_REQUEST_MS=500`
   - `GS_RT_INTERNAL_METRICS_URL=http://realtime:8788/metrics`
   - `GS_LLM_BASE_URL=https://api.deepseek.com`、`GS_LLM_MODEL=deepseek-flash`、`GS_LLM_TIMEOUT_MS=6000`、`GS_LLM_API_KEY=`（**先留空**，第 14 步再由用户填写）
8. **同步文件**（本机执行）：`rsync docker-compose.prod.yml`、`deploy/Caddyfile`、`server/scripts/backup.sh`；`rsync -rvz --no-times dist/ gs-hk:/opt/gravityslice/dist/`（一律不带 `--delete`；`--no-times` 让远端 mtime 为同步时间，否则 `-a` 保留本机构建时间、同步旧构建会被下方 `find` 误删，`code-v1.3-6a` M-2，防仍停在旧页面的用户懒加载旧分块 404；同步后 `ssh gs-hk "find /opt/gravityslice/dist/assets -type f -mtime +7 -delete"` 隔一版清旧分块，`code-v1.3-4c` L-5）。构建前工作树须已提交，`build-push-prod.sh` 遇构建相关路径有未提交改动会拒绝（`--allow-dirty` 仅调试用，L-1）。
9. **前置校验**：`docker compose -f docker-compose.prod.yml config --services | grep -qx rustfs || echo ABORT`；`docker compose -f docker-compose.prod.yml config >/dev/null`（确认变量都能展开）。
10. 修改 `GS_IMAGE_TAG=<TAG>`，执行 `docker compose -f docker-compose.prod.yml pull api realtime video-worker`（**不拉 rustfs 和 caddy**，避免顺带升级）。
11. **停写、迁移**：`docker compose -f docker-compose.prod.yml stop api video-worker`；执行 `docker compose -f docker-compose.prod.yml run --rm --no-deps api node server/dist/migrate.mjs`，期望输出 `[migrate] done (3 applied)`（0009、0010、0011）。如果失败，**不要 up**，在旧 TAG 下执行 `up -d` 恢复服务，再排查；必要时用第 5 步的备份 `pg_restore`（§4.3）。
12. **上线**：`docker compose -f docker-compose.prod.yml up -d --wait`（这一步不加 `--remove-orphans`）。再用 `ps` 确认 rustfs、api、realtime、video-worker、caddy 都是 healthy，且 rustfs 的镜像 digest 没有变。
13. **冒烟**：`DEPLOY.md` §3 全部 5 项；再加上：广场四频道和分区、`/search` 热榜、`/admin/` 数据总览三个区间与加精二次确认、带图帖子分享卡导出、`other` 切片发信号、密码直登和忘记密码各走一遍。确认 `docker compose logs api --since 10m` 里没有坐标、邮箱、Token。
14. **DeepSeek**：用户本人在 `.env` 填 `GS_LLM_API_KEY`，执行 `docker compose -f docker-compose.prod.yml up -d --no-deps --wait api`，本机执行 `scripts/llm-smoke.sh prod`，必须返回 `ok:true`（L-6）；后台「运维与漏斗」显示「LLM 开」。
15. 收尾：观察 24 小时（`docker stats` 常驻内存 < 1.1Gi，错误率健康条正常）；确认第二天 04:00 的 cron 备份输出 `restore_check ok`；把本清单回写进 `DEPLOY.md` §2.2（M-4），`dist-a18de08` 保留到下次发版。

**回滚（任一冒烟项失败且无法前向修复时）**：`.env` 改回 `GS_IMAGE_TAG=a18de08`，执行 `rm -rf dist && mv dist-a18de08 dist`，再执行 `docker compose -f docker-compose.prod.yml up -d --wait`。schema 保持新版即可（前向兼容，见上文）；只有在数据损坏时才用第 5 步的备份执行 §4.3 恢复，并接受丢失发版之后写入的数据。回滚后仍保留 `COMPOSE_PROFILES=local-s3`。

---

## 9. 日常发版标准流程（按改动类型速查）

> 适用场景：香港服务器已初始化完成后的所有日常代码迭代上线。原则：**Mac 本机构建产物/跨架构 `linux/amd64` 镜像 → 推送阿里云香港 ACR + `rsync` 前端 → 香港服务器 `gs-hk` 拉取平滑重启**。

### 9.1 发版前统一准备（所有改动必做）

1. **先过门禁并本地 `git commit`**（`scripts/build-push-prod.sh` 会取 `HEAD` 短提交号作 `TAG`，构建路径有未提交改动会被拦截）：
   ```bash
   pnpm typecheck && pnpm lint && pnpm test
   git status -s   # 确认 src/ server/ admin/ deploy/ 等构建路径已提交
   ```
2. **发版前快速备份**（只改前端只需备份旧 `dist`；涉及后端或数据库迁移时同时跑库备份）：
   ```bash
   TAG="$(git rev-parse --short HEAD)"
   PREV="$(ssh gs-hk "grep '^GS_IMAGE_TAG=' /opt/gravityslice/.env | cut -d= -f2")"
   echo "线上当前 TAG=${PREV}，即将发版 TAG=${TAG}"

   # 备份当前前端（用于秒级回滚）
   ssh gs-hk "cd /opt/gravityslice && rm -rf dist-pre-${TAG} && cp -a dist dist-pre-${TAG}"

   # 涉及后端 / 数据库迁移时先做逻辑备份，必须确认输出 restore_check ok
   ssh gs-hk "GS_COMPOSE_FILE=docker-compose.prod.yml /opt/gravityslice/scripts/backup.sh"
   ```

### 9.2 按改动类型选择发版路径

#### 情况 A：只改了前端（`src/`、`admin/`、`public/`、`index.html`）

不需要重建 Docker 镜像、不需要重启后端容器，零停机上线：

```bash
# 1. 本机构建 dist/（VITE_DATA_MODE=api + 自动密钥泄漏扫描）
bash scripts/build-push-prod.sh --only web

# 2. 增量同步到服务器（严禁加 --delete，必加 --no-times）
rsync -rvz --no-times dist/ gs-hk:/opt/gravityslice/dist/

# 3. 隔版清理 7 天前的旧分块
ssh gs-hk "find /opt/gravityslice/dist/assets -type f -mtime +7 -delete"
```

#### 情况 B：改了后端代码（`server/`、C++ 实时网关或视频 Worker）——无新 SQL 迁移

```bash
# 1. 本机跨架构构建 linux/amd64 镜像并推送到阿里云香港 ACR
export GS_ACR_REGISTRY="registry.cn-hongkong.aliyuncs.com/<你的命名空间>"
bash scripts/build-push-prod.sh
# 或按需单模块构建：--only api / --only realtime / --only video-worker

# 2. 按需同步前端、编排与反代配置
rsync -rvz --no-times dist/ gs-hk:/opt/gravityslice/dist/
rsync -avz docker-compose.prod.yml gs-hk:/opt/gravityslice/
rsync -avz deploy/Caddyfile gs-hk:/opt/gravityslice/deploy/

# 3. 服务器拉取业务镜像并平滑重建（只拉 api / realtime / video-worker，不拉 rustfs / caddy）
TAG="$(git rev-parse --short HEAD)"
ssh gs-hk "cd /opt/gravityslice \
  && sed -i 's/^GS_IMAGE_TAG=.*/GS_IMAGE_TAG=${TAG}/' .env \
  && docker compose -f docker-compose.prod.yml pull api realtime video-worker \
  && docker compose -f docker-compose.prod.yml up -d --wait"
```

> 若本次修改了 `deploy/Caddyfile`，额外执行热重载：
> `ssh gs-hk "cd /opt/gravityslice && docker compose -f docker-compose.prod.yml exec caddy caddy reload --config /etc/caddy/Caddyfile"`

#### 情况 C：新增了数据库迁移（`server/migrations/*.sql`）

先完成「情况 B」第 1～2 步，再在第 3 步的 `pull` 与 `up -d` 之间插入**停写 → 显式迁移**：

```bash
TAG="$(git rev-parse --short HEAD)"
ssh gs-hk "cd /opt/gravityslice \
  && sed -i 's/^GS_IMAGE_TAG=.*/GS_IMAGE_TAG=${TAG}/' .env \
  && docker compose -f docker-compose.prod.yml pull api realtime video-worker \
  && docker compose -f docker-compose.prod.yml stop api video-worker \
  && docker compose -f docker-compose.prod.yml run --rm --no-deps api node server/dist/migrate.mjs \
  && docker compose -f docker-compose.prod.yml up -d --wait"
```

> 若 `migrate.mjs` 执行失败：**不要执行 `up -d`**；先把 `.env` 的 `GS_IMAGE_TAG` 改回 `${PREV}` 再 `up -d` 恢复服务，排查后再重试（如已写入脏数据再按 §4.3 恢复备份）。

#### 情况 D：只改了线上环境变量（开关、限额、第三方 Key）

无需构建和推送镜像；由本人 `ssh gs-hk` 直接编辑 `/opt/gravityslice/.env`（切勿经命令行参数或 Git 传递密钥），然后只重建受影响容器：

```bash
ssh gs-hk "cd /opt/gravityslice && docker compose -f docker-compose.prod.yml up -d --no-deps --wait api"
```

### 9.3 上线后 30 秒必跑冒烟

```bash
curl -fsS https://gravityslice.cn/api/health                                # 期望 {"ok":true,"db":"ok","redis":"ok",...}
curl -fsS https://gravityslice.cn/api/config/public                         # 核对登录方式与开关
curl -s -o /dev/null -w '%{http_code}\n' https://gravityslice.cn/gs-media/  # 期望 403
ssh gs-hk "cd /opt/gravityslice && docker compose -f docker-compose.prod.yml ps && docker compose -f docker-compose.prod.yml logs --since 5m api | tail -n 30"
```

确认日志零 `error`、零坐标、零邮箱/手机号/Token 明文，并在浏览器打开主站与 `/admin/` 验证核心流程。

### 9.4 快速回滚

- **仅回滚前端**：
  ```bash
  ssh gs-hk "cd /opt/gravityslice && rm -rf dist && cp -a dist-pre-<本次TAG> dist"
  ```
- **前后端整体回滚到上一个稳定版本 `<PREV>`**：
  ```bash
  ssh gs-hk "cd /opt/gravityslice \
    && sed -i 's/^GS_IMAGE_TAG=.*/GS_IMAGE_TAG=<PREV>/' .env \
    && rm -rf dist && cp -a dist-pre-<本次TAG> dist \
    && docker compose -f docker-compose.prod.yml up -d --wait"
  ```

### 9.5 关键避坑清单

1. **绝不给 `rsync dist/` 加 `--delete`，必加 `--no-times`**：保留旧 hash 分块防止仍停留在旧页面的用户懒加载 404 白屏；`--no-times` 让远端 mtime 等于同步时间，避免 `find -mtime +7 -delete` 误删刚同步的在用分块。
2. **拉镜像固定指定 `api realtime video-worker`**：不顺带拉 `rustfs` / `caddy`，且 `up -d` 不加 `--remove-orphans`，防止版本漂移或误停 RustFS。
3. **长命令防 SSH 断连**：`gs-hk` 偶发 `Connection closed`，耗时拉镜像或备份命令可在服务器包一层 `nohup ... > /tmp/deploy.log 2>&1 &` 后轮询日志。
4. **线上操作守卫**：未经明确同意不执行 `git push` 或修改线上服务器。
