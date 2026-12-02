# 引力切片 GravitySlice — 香港 2C2G 种子内测部署与运维手册（`V1.3-1`）

> 适用环境：香港 CN2 轻量云服务器（2C2G / Ubuntu 24.04 LTS / `x86_64` / 2Gi `/swapfile`）、阿里云香港 ACR 私有仓库、域名 `gravityslice.cn`（免 ICP 备案）、方案 A（轻量 RustFS 持久化卷 + Caddy 同域 HTTPS 预签名反代）、Resend SMTP（`465 TLS`）。
> 安全红线：**绝不把 `.env` 提交 Git，绝不在服务器本机编译 Node/C++20 源码，绝不对线上压测。**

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

```bash
TAG="$(git rev-parse --short HEAD)"
rsync -avz --delete dist/ gs-hk:/opt/gravityslice/dist/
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
- **一键回滚到上一个提交镜像**：
  ```bash
  PREV_TAG="<上一稳定短提交号>"
  ssh gs-hk "cd /opt/gravityslice && sed -i 's/^GS_IMAGE_TAG=.*/GS_IMAGE_TAG=${PREV_TAG}/' .env \
    && docker compose -f docker-compose.prod.yml up -d --wait"
  ```

---

## 6. `V1.3-2` 平滑切换至阿里云 OSS / 腾讯云 COS / Cloudflare R2 + CDN 指南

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
