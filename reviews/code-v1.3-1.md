# Code Review: V1.3-1 香港种子内测上线与安全终审

- **审查范围**：`V1.3-1` 契约与 `0008` 迁移、SMTP 生产发信、仅邮箱开关与邀请码原子核销、封禁前置校验（`code-v1.2-7` M-3）、举报回执/违规资料重置/公告/邀请码后台、`docker-compose.prod.yml`、`deploy/Caddyfile`、`backup.sh`、`build-push-prod.sh`、合规页与 G1 二维码分享卡片。
- **审查结论**：**`APPROVE`**（0 阻塞项；建议在提交与上线前顺手收口 4 项「中」优先级问题，其余可记入遗留小项）。

---

## 上线安全红线核验摘要

| 红线项 | 结论 | 关键核查点 |
| --- | --- | --- |
| 零密钥/凭据泄漏 | 通过 | 全仓及 `dist/` 扫描零真实密钥；`app.ts` `redact` 覆盖 `smtpPass`/`s3SecretKey`/`x-gs-admin-token`/凭据/坐标；`mailer/index.ts` 异常仅记 `smtpCode`/`smtpResponseCode` 零邮箱与密码外泄。 |
| 网络最小暴露面与 RustFS SigV4 | 通过 | `docker-compose.prod.yml` 仅 `caddy` 发布 `80/443`，其余 6 容器零宿主机端口；`Caddyfile` 仅放行 `/rt`（屏蔽 `/metrics`/`/healthz`）与 `/gs-media/staging/*` 的 `PUT/OPTIONS` + `X-Amz-Signature`（`max_size 52MB` + 原样透传 `Host`，与 `s3.ts` `forcePathStyle` 预签名逐字节一致），其余桶路径恒 `403`。 |
| 2C2G 内存、日志与备份脚本 | 通过 | 7 容器限额合计 `1872m`（`video-worker` 锁单核、`argon2` 并发 2、`redis` `96mb noeviction`），全量 `json-file 10m×3` 轮转；`backup.sh` 零 `set -x`、零 `argv` 密码、零宿主机 Node 依赖、`600/700` 权限与真恢复校验完备。 |
| 认证、邀请码并发与封禁前置 | 通过 | `GS_AUTH_EMAIL_ONLY` 覆盖全部 5 条写路径且不阻断历史账号解绑/注销；`GS_INVITE_REQUIRED` 发码阶段不校验防枚举，注册/升级事务内单条条件 `UPDATE ... WHERE used_count < max_uses` + `CHECK` 防超发 + IP HMAC 滑窗限流；封禁校验已前置至游客合并与旧会话吊销之前。 |
| 隐私、合规与架构红线 | 通过 | G1 分享卡片零坐标/零 PII 且懒加载；G2 推荐算法与关闭开关披露准确；举报回执固定脱敏模板且零写入 `notification_actors`；违规资料重置不触碰密码/凭证/`slice_id`；`src/data/publicConfig.ts` 与 `src/lib/{invite,shareCard}.ts` 零 DOM 依赖。 |

---

## 发现的问题与建议改法

### 高（阻塞上线）
- 无。

### 中（建议上线/提交前顺手修复）

1. **[M-1] 灾难恢复文档命令在 `.env` 下会因未加引号的 `SMTP_FROM` 报错且命令行暴露 DB 密码**
   - **位置**：`.env.prod.example:48`、`docs/DEPLOY.md:125-126`
   - **问题**：`.env.prod.example:48` 为 `SMTP_FROM=引力切片 <no-reply@gravityslice.cn>`（无引号），在 `docs/DEPLOY.md §4.3` 执行 `. ./.env` 时 shell 会把 `<no-reply@gravityslice.cn>` 解析为输入重定向导致恢复命令直接失败；同时 `-e PGPASSWORD="$GS_PG_PASSWORD"` 会把密码展开到宿主机 `ps` 可见的 `argv` 中。
   - **改法**：`.env.prod.example:48` 改为 `SMTP_FROM="引力切片 <no-reply@gravityslice.cn>"`（Docker Compose 会自动去外层双引号）；`docs/DEPLOY.md:125-126` 改为 `export PGPASSWORD="$GS_PG_PASSWORD"` 后仅传 `-e PGPASSWORD`（不带 `=值`），或复用 `backup.sh` 的 `awk` 按键提取方式。

2. **[M-2] `profileResetUser` 清理旧头像未加 `post_id IS NULL` 纵深防护**
   - **位置**：`server/src/services/admin.service.ts:2038`
   - **问题**：删除 `post_images` 时条件为 `WHERE id = $1 AND uploader_id = $2`，缺少 `account.service.ts:1673` 的 `AND post_id IS NULL` 与 `/demo/` 前缀过滤。正常流程下头像行 `post_id` 虽为 `NULL`，但补齐条件可杜绝异常数据误删帖子配图。
   - **改法**：`DELETE FROM post_images WHERE id = $1 AND uploader_id = $2 AND post_id IS NULL RETURNING ...`，并在收集 `oldS3Keys` 时跳过 `/demo/` 前缀。

3. **[M-3] `config.ts` 生产模式未对 `GS_S3_ACCESS_KEY`/`GS_S3_SECRET_KEY` 强制拒绝弱默认值**
   - **位置**：`server/src/config.ts:188-189`
   - **问题**：虽已有 `docker-compose.prod.yml` 的 `:?` 兜底，但 `loadConfig()` 在 `NODE_ENV=production` 下若脱离 Compose 直接启动仍会静默回退到 `gravityslice` / `gravityslice123`。
   - **改法**：与 `GS_AUTH_PEPPER` 一致改用 `readSecret('GS_S3_ACCESS_KEY', 'gravityslice', nodeEnv)` 与 `readSecret('GS_S3_SECRET_KEY', 'gravityslice123', nodeEnv)`。

4. **[M-4] 工作区存在 `.claude/` 未提交改动（提交流程红线）**
   - **位置**：`.claude/settings.json`（modified）、`.claude/CLAUDE.md`（untracked）
   - **问题**：本地工具注入了 CodeGraph 配置，违反 `AGENTS.md`/`CLAUDE.md`「不改 `.claude/`」约定。
   - **改法**：提交 `V1.3-1` 前务必勿暂存 `.claude/`，并按需还原 `.claude/settings.json`。

### 低（轻微打磨）

1. **[L-1] 镜像固定与 Node 堆上限**：`docker-compose.prod.yml:93` `rustfs/rustfs:latest` 建议首次拉通后锁定具体版本标签或 digest；`api`（`mem_limit: 400m`）建议显式配置 `NODE_OPTIONS: --max-old-space-size=256` 为 `sharp`/Argon2id 预留原生内存余量。
2. **[L-2] 边界校验与契约文档同步**：`server/src/services/admin.service.ts:454-473`（`updateAnnouncement`）仅改 `startsAt` 未改 `endsAt` 时建议复检 `nextEndsAt > nextStartsAt`；`docs/data/v1.3-1-launch.md:100` `maxUses?: 1..500` 与代码 `1..1000` 及 §1.4 `login-code`「消耗 OTP 后、合并游客前校验封禁（防未验证邮箱归属时枚举封禁态）」表述可顺手对齐；`scripts/build-push-prod.sh:71` 扫描正则可补充 `GS_S3_SECRET_KEY|GS_AUTH_PEPPER|GS_OTP_PEPPER`。
