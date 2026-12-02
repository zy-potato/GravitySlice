# 测试与验收报告：V1.3-1 香港种子内测上线（2026-12-02）

## 门禁汇总

| 门禁 | 命令 | 结果 | 说明 |
| --- | --- | --- | --- |
| 类型检查 | `pnpm typecheck` | **通过（0 错）** | Web + Server strict 全绿 |
| 代码规范 | `pnpm lint` | **通过（0 错 0 警）** | 含 `no-restricted-imports`、React 19 hooks、安全边界 |
| 单测与契约 | `pnpm test` | **通过（76 组，2334 过 / 28 跳）** | 含 `launch-v13.test.ts`（7/7：SMTP 3 模式、邀请码规范、G1 二维码零坐标）、`platform-guard`、`bundle-budget` |
| 首包与产物预算 | `VITE_DATA_MODE=api pnpm build` | **通过** | 主站首包 **`147.74KB gzip`**（`< 150KB`），`/admin/` 专属 JS **`20.01KB gzip`**（`< 60KB`），全产物零密钥泄漏 |
| 真实容器 API 集成 | `pnpm test:api` | **通过（12 组，63 过 / 1 跳）** | 含 `launch.api.test.ts`（5/5：仅邮箱拦截、并发邀请码不超发、老用户免码、M-3 封禁前置、公告 CRUD、举报回执、违规资料重置） |
| 备份真恢复 | `pnpm ops:backup` | **通过（`restore_check ok`）** | 零宿主机 Node 实现：`441596B`、`migrations=8`、临时库 `pg_restore` 核验 `3745ms`、`600` 权限 |
| 生产配置校验 | `docker compose -f docker-compose.prod.yml config --quiet` + `bash -n` | **通过** | Compose YAML、`backup.sh`、`build-push-prod.sh` 语法无误 |
| `api` 真浏览器 E2E | `pnpm test:e2e:api` | **通过（15/15）** | 含 `admin.spec.ts` 新增公告、邀请码、违规资料重置完整闭环 |
| 新增上线 E2E | `pnpm test:e2e:local tests/e2e/launch-v13.spec.ts` | **通过（4/4）** | 未登录直达协议/隐私（G2）/申诉页、`1.1.0` 版本号、主页与帖子 G1 二维码卡片 |
| 全量 E2E 回归 | `pnpm test:e2e` + 定向复跑 + `test:e2e:smoke` | **通过** | 全量 718 例初跑 703 过 / 10 跳 / 5 败；修复 2 项 `settings.spec.ts` 旧 `V1.1` 正则对齐 `1.1.0` 与 3 项 375px `Welcome` 底部几何重叠 Sonner toast 悬停区后，`settings` / `plaza-extreme` / `perf-lists` / `plaza-hardening` / `launch-v13`（46/46）及 `test:e2e:smoke`（58/58）全部复验通过 |

## 独立安全终审结论

- `reviews/code-v1.3-1.md`：**`APPROVE`**（0 阻塞项）；审查建议的 `M-1`（`.env.prod.example` `SMTP_FROM` 加引号与 `DEPLOY.md` 恢复命令零 `argv` 密码）、`M-2`（`profileResetUser` 删头像补 `post_id IS NULL` 与 `/demo/` 过滤）、`M-3`（`config.ts` 生产 S3 凭据强制非弱默认值）、`L-1`（`NODE_OPTIONS=--max-old-space-size=256`）与 `L-2`（`updateAnnouncement` 仅改 `startsAt` 复检时间窗与契约对齐）均已顺手闭环。
