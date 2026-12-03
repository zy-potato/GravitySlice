# code-v1.3-4c 审查报告（代码复核 + 香港上线终审 R2）

> 审查日期：2026-12-03｜范围：`git diff`（基线 `dd5f3a3`，未提交部分）+ 未跟踪新文件（`OverviewPage.tsx`、`overviewLib.ts`、`FeaturePostControl.tsx`、`scripts/llm-smoke.{sh,mjs}`、两份新单测）；上线面对照线上 `a18de08`（V1.3-1）→ 当前工作树的 `docker-compose.prod.yml`、`docs/DEPLOY.md` §2/§3/§5/§7、`scripts/build-push-prod.sh`、`server/migrations/0009–0011`、`server/src/db/migrate.ts`、`server/Dockerfile`、`server/src/config.ts`。
> 依据：`docs/data/v1.3-4-plaza-search-metrics.md` §2.2/§5.3–§5.4/§6/§9、`reviews/code-v1.3-4a.md` M-1/M-5、`CLAUDE.md` 红线；负责人补充的服务器 `.env` 缺失变量名清单（只比对变量名，未读取值）。
> 本人未读取任何 `.env`；本报告不含任何密钥值。

## 结论：需修改（2 项 High，均不涉及业务代码逻辑，改完即可发版）

- 本轮业务代码（后台数据流、加精、分享卡、4b 遗留、DeepSeek 接线）没有阻塞问题：大屏只渲染城市级聚合，没有坐标字段；加精只走 `PUT /api/admin/posts/:id/featured`，前端做 UUID 校验并二次确认，服务端幂等并记审计；分享卡只放行同源媒体，图片用 `crossOrigin='anonymous'` 加载，4s 超时，`toBlob` 不抛错，有图失败时重绘无图版；`llm-smoke` 不输出 Key、请求头或响应体。
- 两项阻塞：一是工作树里写死了一个真实第三方 Key（H-1）；二是发版时服务器 `.env` 缺 `COMPOSE_PROFILES`，RustFS 会脱离编排（H-2）。
- `code-v1.3-4a` M-1 余项（找回密码毫秒级时序差）**判定不阻塞上线**，理由见 M-1，仍按原计划在 `V1.3-5` 修。
- 自跑验证：`pnpm typecheck` 0 错，`pnpm lint` 0 错；`vitest run admin-overview / trending-badges / launch-v13` 3 个文件 24/24 通过。按约定未跑 Playwright，也未动 docker compose。

## 阻塞问题（High）

### H-1 本机 `docker-compose.yml` 把真实高德 Key 写成了默认值（红线：不提交密钥）
- 位置：`docker-compose.yml:101`，`AMAP_KEY: ${AMAP_KEY:-<32 位真实 Key>}`。原来是 `${AMAP_KEY:-}`，本轮 diff 把它改成了写死的 Key。经核对，这个 Key 目前只出现在工作树的这个文件里，`git log -S` 没有命中，说明还没进历史。但 compose 是受版本控制的文件，本轮一旦 commit 就会进入 Git 历史。性质和 DECISIONS 2026-12-03 记录的「真 Key 写进 `docker-compose.prod.yml` 默认值」相同。
- 改法：
  1. 还原为 `AMAP_KEY: ${AMAP_KEY:-}`，真 Key 只写进仓库根目录 `.env`（已在 `.gitignore` 中）。
  2. commit 前执行 `git diff --cached | grep -E 'AMAP_KEY|GS_LLM_API_KEY'`，确认只剩空默认值。
  3. 这个 Key 已经被 `.codegraph/` 索引进本地 sqlite（见 L-2）。只要 `.codegraph/` 不提交，就不必轮换；如果它曾被同步到任何外部位置，建议在高德控制台轮换，或绑定服务端 IP 白名单。

### H-2 服务器 `.env` 缺 `COMPOSE_PROFILES=local-s3`，新编排下 RustFS 脱离管理（媒体上传和读取中断）
- 位置：`docker-compose.prod.yml:90-91`。`rustfs` 新增了 `profiles: ['local-s3']`，同时 `caddy`、`api`、`video-worker` 都删掉了 `depends_on: rustfs`。compose 自身**没有**默认 profile，注释里「默认 COMPOSE_PROFILES=local-s3」只在 `.env.prod.example` 里成立。线上 `.env`（V1.3-1 版）没有这一行。
- 按现有清单执行 `pull && up -d --wait` 的后果：
  - `rustfs` 服务被视为未启用：`pull` 不拉它，`up` 不创建、不更新它，`--wait` 也不等它。
  - 线上已有的 V1.3-1 `rustfs` 容器在当前 Compose v2 下一般会保持原样继续运行，但它已不受编排管理。之后任何一次 `down` 再 `up`、§4.3 灾难恢复、或 §6 里带 `--remove-orphans` 的命令，都可能把它停掉或移除，而且不会被重新拉起。部分 Compose 版本对未启用 profile 的容器认定不同，可能直接把它当孤儿处理。
  - 一旦 `rustfs` 不在，Caddy 的 `/gs-media/*` 反代返回 502，预签名直传失败；`api` 的 `ensureBucket` 是懒执行的，所以 api 不会崩，但发图、发视频、看图全部失败。
- 数据卷是否安全：`gs_rustfs_data` 是具名卷，`up --remove-orphans`、`down`（不带 `-v`）都**不会**删除它，数据安全。风险在服务可用性上，不在数据上。
- 附带风险：补上 `COMPOSE_PROFILES` 之后，`GS_RUSTFS_IMAGE` 仍未设置，会回落到 `rustfs/rustfs:latest`。这时 `pull` 会拉取最新版 RustFS（alpha 软件），并用它重建容器读取旧数据卷，有存储格式不兼容的风险。所以必须同时把镜像锁到线上正在运行的版本。
- 改法（只改服务器 `.env` 和文档，不改代码）：
  1. 服务器 `.env` 追加 `COMPOSE_PROFILES=local-s3`。
  2. 用 `docker image inspect $(docker inspect -f '{{.Image}}' <rustfs 容器名>) -f '{{index .RepoDigests 0}}'` 查出线上 RustFS 的 digest，写入 `GS_RUSTFS_IMAGE=rustfs/rustfs@sha256:<该 digest>`。
  3. 在 `up` 之前加一道前置校验：`docker compose -f docker-compose.prod.yml config --services | grep -qx rustfs`，不通过就中止。
  4. 修正 `docker-compose.prod.yml:89` 的注释，写明「compose 无默认 profile，必须在 `.env` 设置」；`DEPLOY.md` §1.1 的变量表补上这两行。

## 上线终审判断

### 迁移顺序、停机窗口与 M-5
- `server/Dockerfile:32` 的 CMD 是 `migrate.mjs && index.mjs`。`runMigrations` 加了 advisory lock，按文件名顺序逐个执行，每个文件单独一个事务。所以 `0009 → 0010 → 0011` 的顺序是自动保证的，单个文件失败只回滚该文件。
- M-5（先停旧 api 再迁移）对**本次**发版的风险比 4a 评估时更低：线上 `a18de08` 是 V1.3-1，根本不读写 `rec_funnel_daily`（该表由 0009 引入），不存在「旧代码 ON CONFLICT 找不到主键、数据被静默吞掉」的问题。另外 compose 重建容器默认先停旧的再起新的。但如果迁移失败，api 会按 `restart: unless-stopped` 反复重启，进入不可控状态。所以清单仍要求**显式停 api，再用 `run --rm` 单独跑迁移，确认成功后再 `up`**，把失败挡在启动之前。
- 停机窗口：`0011` 的回填会重写全部 posts 行，并重算生成列和 GIN 索引，期间持有 ACCESS EXCLUSIVE 锁。种子期数据量很小，预计秒级；整个窗口（停 api → 迁移 → 起新容器）预计 1–3 分钟。建议在低峰期执行，并先挂公告横幅。

### 回滚（镜像回退 + 迁移前向兼容）
- 三段迁移都**不可逆**（没有 down 脚本），但对 `a18de08` 旧代码**前向兼容**：0009 只新增表；0010 只放宽 CHECK 约束；0011 新增的列都带默认值或允许为空，新索引和新表旧代码都不会碰。`rec_funnel_daily` 主键变更不影响 V1.3-1。新增的 `slice='other'` 行，旧前端 `sliceMeta` 会兜底成第一个切片，不会崩溃。结论：**回滚只回退镜像和 dist，不回退 schema**；真要恢复 schema，只能用发版前的备份做 `pg_restore`（会丢失发版之后写入的数据）。
- 缺口：`DEPLOY.md` §5 和 `build-push-prod.sh` 输出的回滚步骤只改 `GS_IMAGE_TAG`，没有回退 `dist/`。而 §2.2 用 `rsync --delete` 覆盖了线上 dist，回滚后会变成新前端对旧 API，热榜、分区等接口 404（见 M-2）。

### 新增环境变量的降级（服务器 `.env` 缺失时）
| 变量 | 缺失时的行为 | 结论 |
| --- | --- | --- |
| `COMPOSE_PROFILES` | 见 H-2 | **阻塞** |
| `GS_RUSTFS_IMAGE` | 回落 `:latest`，补 profile 后会拉取新版 | 并入 H-2，锁 digest |
| `S3_FORCE_PATH_STYLE` | compose 默认 `true`，`config.ts:222` 默认也是 `true`；video-worker 同样默认 `true` | 安全，RustFS 必须 path-style，已满足 |
| `S3_SKIP_BUCKET_INIT` | 默认 `false`：首次媒体操作时 HeadBucket，桶已存在则跳过；之后用 `GS_ALLOWED_ORIGINS` 重写 CORS，内容与 V1.3-1 相同 | 安全 |
| `S3_CDN_BASE_URL` | 空，不做 302 卸载，媒体由 api 直出 | 安全 |
| `GS_MODERATION_PROVIDER/…` | 默认 `local`：文本走本地词表，图片直接 pass（`moderation/index.ts:309-362`）；`FAIL_MODE` 默认 `review`，只在云端供应商不可用时生效，local 模式下不会被触发 | 安全，零费用 |
| `GS_SENTRY_DSN/ENV/RELEASE` | DSN 为空则不上报；RELEASE 默认 `1.1.0` | 安全（版本号见 L-4） |
| `GS_SLOW_REQUEST_MS` | 默认 500 | 安全 |
| `GS_RT_INTERNAL_METRICS_URL` | compose 默认 `http://realtime:8788/metrics`，只走内网 | 安全 |
| `GS_LLM_*` | Key 为空则走本地规则；模型默认 `deepseek-flash` | 安全（模型名以 prod 冒烟结果为准） |
- 启动强依赖的 `:?` 变量（PG、各类 pepper、`GS_ENC_KEY`、`GS_ADMIN_TOKEN`、`SMTP_PASS`、S3 凭据、`GS_ACR_REGISTRY`）与 V1.3-1 相同，没有新增必填项，所以不会因缺变量启动失败。

### `code-v1.3-4a` M-1 余项是否阻塞：**不阻塞**（保持 Medium，`V1.3-5` 修）
- 现状：`resolveResetAccount`（`account.service.ts:624-660`）按引力号命中时多 1 次 `getUserAndIdentities`。`resetPassword`（`:2128-2136`）在账号不存在时直接返回 401，不调用 Lua。命中与否的差距是 1–2 次内网 PG/Redis 往返，在亚毫秒到毫秒级。
- 判断依据：
  - 两条路径的响应码和响应体完全一致。`verifyAndConsumeOtp` 把 LOCKED 也映射成 `invalid_input`，`consumeOrReject` 统一改写为 401，没有可以直接区分的状态码。
  - 跨境到香港的公网 RTT 抖动是数十毫秒量级，比这个时序差高出 1–2 个数量级。
  - 种子期仅限邀请码注册，用户规模很小。
  - 发码接口已有 IP 限频（20 次/小时），而且排在查库之前。
- 仍须在 `V1.3-5` 修：`resetPassword` **没有 IP 限频**，攻击者可以无限采样，这是剩余风险中最实际的一项。改法：复用 `reset_ip` 滑动窗口（同一个 key 前缀或单独的 `reset_submit_ip`），并在 `resolveResetAccount` 之前执行；账号不存在时对 `gs:otp_noop:<hash>` 跑一次 `gsVerifyConsumeOtp`；用户和身份合并为一条 JOIN。

## 遗留小项（Medium / Low，记入 STATUS.md）

### Medium
1. **M-1**：`code-v1.3-4a` M-1 余项，同上；`resetPassword` 补 IP 限频是首要改动（`V1.3-5`）。
2. **M-2**：回滚不完整。`DEPLOY.md` §2.2/§5 和 `build-push-prod.sh:170-182` 回滚时不回退 `dist/`。改法：发版前在服务器执行 `cp -a dist dist-<旧TAG>`（或改成 `dist-<TAG>` 目录加软链），回滚时同时还原 dist 和 `GS_IMAGE_TAG`。
3. **M-3**：`DEPLOY.md` §7 写着「只换配置，不换镜像、不迁移」「沿用当前 `GS_IMAGE_TAG`」，但线上是 V1.3-1 镜像，没有 suggest-signal，compose 也不透传 `GS_LLM_*`。按 §7 单独执行是无效的（DECISIONS 已记录，手册还没改）。改法：§7 开头注明「前提：已完成 V1.3-2+ 整体发版」。
4. **M-4**：`DEPLOY.md` §2.2 缺「发版前备份」「显式迁移」「`.env` 补变量」三步，本次以报告末尾清单为准，发版后把清单回写进 §2.2。

### Low
1. **L-1**：`build-push-prod.sh` 的 TAG 取自 `git rev-parse --short HEAD`，工作树是脏的也照样构建，标签和镜像内容会对不上。改法：先 commit 再构建；脚本可以在 `git status --porcelain` 非空时拒绝构建（加 `--allow-dirty` 逃生开关）。
2. **L-2**：未跟踪的 `.codegraph/`（81M，含工作树代码索引，也包括 H-1 的 Key）、`.codex/`、`.cursor/`、`.vscode/` 都不在 `.gitignore` 里，容易被 `git add -A` 一起提交。改法：把 `.codegraph/` 等加入 `.gitignore`（负责人目录）。
3. **L-3**：分享卡封面和头像走 `/api/post-images/*`，以后配置 `S3_CDN_BASE_URL` 后会被 302 到 CDN。在 `crossOrigin='anonymous'` 下，CDN 必须返回 `Access-Control-Allow-Origin`，否则卡片会静默降级为无图（不污染画布，不报错）。改法：在 `DEPLOY.md` §6 CDN 步骤里补一条「CDN 回源响应头放行主站 Origin」。
4. **L-4**：`GS_SENTRY_RELEASE` 默认 `1.1.0`，经过本次三个里程碑后已不准确，发版时建议在 `.env` 里显式写成本次 TAG。
5. **L-5**：`rsync --delete dist/` 会立刻删除旧的带 hash 分块，仍停在旧页面的用户懒加载时会报 chunk 404。改法：先 `rsync` 不带 `--delete`，下次发版再清理旧产物；或确认路由层的 chunk 加载失败兜底会提示刷新。
6. **L-6**：`deepseek-flash` 模型名以 `scripts/llm-smoke.sh prod` 的结果为准。如果返回非 200，服务端会静默降级为本地规则，用户无感，但「LLM 开」状态会误导运营，发版清单里必须看到 `ok:true`。

## 发版清单（香港 `a18de08` → V1.3-2…4c，按顺序执行）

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
8. **同步文件**（本机执行）：`rsync docker-compose.prod.yml`、`deploy/Caddyfile`、`server/scripts/backup.sh`；`rsync -avz dist/ gs-hk:/opt/gravityslice/dist/`（这次先不带 `--delete`，见 L-5）。
9. **前置校验**：`docker compose -f docker-compose.prod.yml config --services | grep -qx rustfs || echo ABORT`；`docker compose -f docker-compose.prod.yml config >/dev/null`（确认变量都能展开）。
10. 修改 `GS_IMAGE_TAG=<TAG>`，执行 `docker compose -f docker-compose.prod.yml pull api realtime video-worker`（**不拉 rustfs 和 caddy**，避免顺带升级）。
11. **停写、迁移**：`docker compose -f docker-compose.prod.yml stop api video-worker`；执行 `docker compose -f docker-compose.prod.yml run --rm --no-deps api node server/dist/migrate.mjs`，期望输出 `[migrate] done (3 applied)`（0009、0010、0011）。如果失败，**不要 up**，在旧 TAG 下执行 `up -d` 恢复服务，再排查；必要时用第 5 步的备份 `pg_restore`（§4.3）。
12. **上线**：`docker compose -f docker-compose.prod.yml up -d --wait`（这一步不加 `--remove-orphans`）。再用 `ps` 确认 rustfs、api、realtime、video-worker、caddy 都是 healthy，且 rustfs 的镜像 digest 没有变。
13. **冒烟**：`DEPLOY.md` §3 全部 5 项；再加上：广场四频道和分区、`/search` 热榜、`/admin/` 数据总览三个区间与加精二次确认、带图帖子分享卡导出、`other` 切片发信号、密码直登和忘记密码各走一遍。确认 `docker compose logs api --since 10m` 里没有坐标、邮箱、Token。
14. **DeepSeek**：用户本人在 `.env` 填 `GS_LLM_API_KEY`，执行 `docker compose -f docker-compose.prod.yml up -d --no-deps --wait api`，本机执行 `scripts/llm-smoke.sh prod`，必须返回 `ok:true`（L-6）；后台「运维与漏斗」显示「LLM 开」。
15. 收尾：观察 24 小时（`docker stats` 常驻内存 < 1.1Gi，错误率健康条正常）；确认第二天 04:00 的 cron 备份输出 `restore_check ok`；把本清单回写进 `DEPLOY.md` §2.2（M-4），`dist-a18de08` 保留到下次发版。

**回滚（任一冒烟项失败且无法前向修复时）**：`.env` 改回 `GS_IMAGE_TAG=a18de08`，执行 `rm -rf dist && mv dist-a18de08 dist`，再执行 `docker compose -f docker-compose.prod.yml up -d --wait`。schema 保持新版即可（前向兼容，见上文）；只有在数据损坏时才用第 5 步的备份执行 §4.3 恢复，并接受丢失发版之后写入的数据。回滚后仍保留 `COMPOSE_PROFILES=local-s3`。
