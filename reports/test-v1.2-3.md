# V1.2-3 测试与验收报告（广场独立后端、RustFS/Sharp、高德代理与多人信号群聊）

日期：2026-11-27  
范围：`V1.2-3`（[docs/data/v1.2-3-plaza.md](../docs/data/v1.2-3-plaza.md)、`0003_plaza.sql`、`@aws-sdk/client-s3` + `sharp`、`P1`–`P4`、`GET /api/places/search` 高德代理、`VITE_DATA_MODE=api` 首包预算与 `S1` 多人信号群聊）+ 阻塞项 `H-1` 与 `M-1` / `M-2` 返工复测

## 1. 静态门禁与构建产物

- `pnpm typecheck && pnpm lint`：**0 错误 / 0 警告**（覆盖前端、共享数据层、`server/`、`tests/`）。
- `pnpm --filter @gravityslice/server build`：通过（`dist/index.mjs 332.9kb`、`dist/migrate.mjs 6.3kb`）。
- **首包预算（`VITE_DATA_MODE=api`）**：按需拆出 `src/data/http/{authAccount,plaza,upload,stubs}.ts` 与 `src/app/plaza/localPosts.api.ts`（`vite.config.ts` `API_BUILD` 别名）后，实测全口径首包 JS **147.48KB gzip**（`151,021 bytes` < `153,600 bytes` / 150KB 红线）。

## 2. 单元与契约测试（`pnpm test`）

- 执行命令：`pnpm test`（已包含 `H-1` / `M-1` / `M-2` 返工后最终状态）
- 结果：**68 组测试文件全部通过**，**2279 通过 / 28 跳过**（总 2307）。
  - 含 `tests/unit/bundle-budget.test.ts`（4/4，验证 `VITE_DATA_MODE=api` < 150KB gzip 与无内存/演示代码泄露）
  - 含 `tests/unit/posts.contract.test.ts`（`P2` 负反馈屏蔽、`personalizeEnabled` 持久化与 `site` 拦截）
  - 含 `tests/unit/http.adapter.test.ts`（89 方法签名、`P1`/`P2` 路由与 RustFS 直传三段链路单测）
  - 含 `tests/unit/platform-guard.test.ts` 等全仓守卫与高并发随机调度回归。

## 3. 真实容器集成测试（`pnpm test:api`）

- 容器状态（`docker compose up -d --build --wait`）：5 容器（`api`、`postgres`、`redis`、`rustfs`、`mailpit`）全部 `Up (healthy)`；`GET /api/health` 返回 `{"ok":true,"db":"ok","redis":"ok","postgis":"3.5 USE_GEOS=1 USE_PROJ=1 USE_STATS=1"}`。
- 执行命令：`pnpm test:api`（`H-1` / `M-1` / `M-2` 修复并重建 `api` 容器后执行）
- 结果：**4/4 测试套件、30/30 用例全部通过**（总耗时 4.66s）：
  - `tests/api/plaza.api.test.ts`：**7/7 通过**
    1. RustFS 预签名直传 + `sharp` 重解码剥离 EXIF/GPS + 480w 缩略图 + `staging/` 原图立即删除 + 未绑帖 404 + 畸形字节拒收；
    2. `P1` 键集游标分页（`local` 最新/最热与 `discover`）+ 翻页并发插帖不漂移 + 篡改/跨筛选游标 400 + `EXPLAIN` 命中 `idx_posts_latest`；
    3. 同感/收藏/限时编辑/24h 浏览去重/二级评论回复/3 人举报 `auto_hidden`/删帖级联与原图 404；
    4. 广场↔信号转换（`sourcePostId` → `signalCount` 与首次碰面 `meetCount`）+ `P4` 同城同切片 `nearbyActive`（零坐标外泄断言）；
    5. `P2` 负反馈仅对本人屏蔽与 `personalizeEnabled` 开关持久化；
    6. `S1` 多人信号群聊返回独立发送者 `sender.id` / `sender.name` 与 `lastMessage.senderName`，成员退出后历史发言保留昵称；
    7. 高德地点代理（`GET /api/places/search`）无 Key 回退内置 68 地点、有 Key 仅传关键词与可选城市 + GCJ-02→WGS-84 + 100m 吸附 + 上游故障脱敏 503。
  - `tests/api/signals.api.test.ts`：**9/9 通过**；`password.api.test.ts`：**5/5 通过**；`account.api.test.ts`：**9/9 通过**。

## 4. 定向 Playwright E2E 与冒烟测试

- 执行条件：`uptime` 负载 `< 25`，无并发 Playwright 进程，`caffeinate -i` 守护。
- 定向 E2E（`GS_E2E_SCOPE=local` 跑 `plaza.spec.ts`、`plaza-entry.spec.ts`、`plaza-comments.spec.ts`、`perf-lists.spec.ts`、`privacy.spec.ts`、`meet.spec.ts`）：**186 通过 / 8 跳过**（总 194，0 失败，2.4m）。
- 冒烟套件（`pnpm test:e2e:smoke`）：**58/58 通过**（40.8s）。

---

## 5. V1.2-3b 遗漏功能全量补齐复测（2026-11-27，基于 `b819545` 增量）

补齐范围：`S2` 撤回举手（`SignalCard.tsx` `withdraw-join` 保持 88×32px 不变式 + `NearbyPage.tsx`）与 1v1 退出接头（`SafetySheet.tsx` `safety-leave-room`）、`S3` 发起人续时 UI（`MySignalCard.tsx` / `AppRoot.tsx` / `NearbyPage.tsx` / `MePage.tsx`）、高德真实环境变量排障与脱敏告警日志（`places.service.ts`、`package.json` `dev:api`）、`api` 模式自定义头像 RustFS 上传与 `code-v1.2-3` `M-3` 换图/合号/删号 S3 清理（`account.service.ts`、`ProfileEditSheet.tsx`）、广场 `480w` 缩略图 `?variant=thumb` + 桌面端刷新钮 + `L-6` 下拉归零 + 双原因 `P2` 负反馈（`PostCard.tsx` / `PostPicture.tsx` / `PlazaPage.tsx` / `SafetySheet.tsx`）、群聊分成员 `wishBuddy(targetVisitorId)` + `memberBuddyStates` + `L-5` 修复（`MeetRoomPage.tsx` / `meet.service.ts` / `safety.service.ts` / `store.ts`）。

- **`pnpm typecheck && pnpm lint`**：0 错误 / 0 警告。
- **服务端构建与首包预算**：`pnpm --filter @gravityslice/server build` 通过（`dist/index.mjs 338.7kb`、`dist/migrate.mjs 6.3kb`）；`VITE_DATA_MODE=api` 首包 JS **148.21KB gzip**（`151,767 bytes` across 16 chunks < `153,600 bytes` / 150KB 预算）。
- **单测与契约（`pnpm test`）**：**68 组测试文件全部通过**，**2279 通过 / 28 跳过**（总 2307，含 `http.adapter.test.ts` 与 `bundle-budget.test.ts`）。
- **真实容器集成测试（`pnpm test:api`）**：**4/4 套件、32/32 用例全部通过**（`plaza.api.test.ts` 9/9，含 Tests 8–9 群聊分成员 `wishBuddy` 与 RustFS 头像全链 + `M-3` 清理；`signals` 9/9、`password` 5/5、`account` 9/9）。
- **真实高德在线探活**：将用户误填入 `.env.example` 的 Key 迁至 `.gitignore` 忽略的 `.env` 且还原 `.env.example` 后重建 `api` 容器（`AMAP_KEY=SET`），实测 `GET http://127.0.0.1:8787/api/places/search?q=故宫博物院` 返回 HTTP 200 与 10 条经 GCJ-02→WGS-84 转换并吸附 100m 网格的真实 POI，服务端日志无密钥泄露。
- **定向 E2E 与冒烟（最后一次代码改动后复测）**：
  - `GS_E2E_SCOPE=local` `tests/e2e/respond.spec.ts`：**16/16 通过**；
  - `GS_E2E_SCOPE=local` `tests/e2e/meet.spec.ts tests/e2e/buddy.spec.ts`：**49 通过 / 1 跳过**（桌面/手机跨端跳过，0 失败）；
  - 修改前全批（含 `plaza`、`plaza-entry`、`privacy`、`account`）：该 4 组 **0 失败**（整批 166 中仅 `respond.spec.ts:219` 因 88px 宽度回归失败并已于上一步修复复测通过）；
  - `pnpm test:e2e:smoke`：**58/58 通过**。
- **代码审查（[reviews/code-v1.2-3b.md](../reviews/code-v1.2-3b.md)）**：`APPROVE`（0 高 0 中 4 低，`L-1`~`L-4` 记入 `docs/STATUS.md`「遗留小项」）。
