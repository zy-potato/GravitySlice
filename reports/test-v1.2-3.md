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
