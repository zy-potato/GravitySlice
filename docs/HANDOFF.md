# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**无**。`V1.4-4`（登录页全屏重设计 F3 · 方案 A「轨道刻度」：`/login` 全屏路由替代登录抽屉与旧首屏，手机 375 轨道品牌+沉底操作栈与全屏步进表单、电脑 1280 55:45 左右分栏+静态「示例」切片卡零坐标零真用户、本轮游客入口降为页底次级文字链「先逛逛」、开放重定向防御与回跳原页、公开配置等高骨架零闪帧 + 5s 超时；顺手收口 `code-v1.4-3 L-2` 私信 Tab 再点刷新）**已完成、本地提交并纯前端发版香港**（2026-12-07，前端 `5fe765f` 含 `V1.4-1`～`V1.4-4`，**未 `git push`**）。下一棒：**`V1.4-5` 取消游客访问**（F2，高风险，D1–D4 已定），其后 `V1.4-6` 候选池，V1.4 全部完成后再启动 `V-AgentReviewer`。

## 一、本轮 `V1.4-4` 结论（2026-12-07，Antigravity）

- **核心交付**：
  1. **全屏 `/login` 路由与方案 A「轨道刻度」**（`src/app/login/LoginPage.tsx`、`LoginCodeForm.tsx`、`loginReturn.ts`，经 `React.lazy` 独立成块 `7.79KB` gzip，**零首包增量**；移除旧 `src/app/home/Welcome.tsx`）：
     - **手机（`<1024px`）**：`min-h-dvh` 单列全屏，上半屏 1px 开口轨道线 + `BrandLockup (lg)` + 宣言 + 7 切片中性胶囊横带（仅图标上色），下半屏沉底操作栈（主按钮「手机号登录 / 注册」、次按钮「邮箱登录 / 注册」、文字按钮「密码登录」、22px 18 岁与协议悬挂缩进勾选行、页底次级文字链「先逛逛 · 账号申诉」）。
     - **电脑（`≥1024px`）**：`55% : 45%` 全屏左右分栏，左栏 `--bg` 暖灰底 + 1px 轨道几何标尺 + 3 条带「示例」徽章的静态聚合切片卡（模糊距离档位，零真实坐标与真实用户）+ 底部产品边界声明；右栏 `--surface` 无框居中登录区。
     - **步进表单与回跳**：点入手机号 / 邮箱 / 密码登录进入正常文档流全屏步进（顶栏返回、右上快捷切换手机/邮箱、17px 输入、`tel`/`email`/`one-time-code`/`current-password` 语义齐全，延迟聚焦不抢已聚焦输入）；站内所有登录入口与游客写拦截（`requireRegistered`）统一跳 `/login?from=...`，登录后回跳原页并续接意图（`completingGuestLogin` 防 `<Navigate>` 抢跑、`resume` 消费即清且登出/401/注销同步清理）；`sanitizeReturnTo` 大小写不敏感拦外部 URL / `//` / `/\` / 控制字符 / `/login` 死循环。账号安全页的「升级 / 绑定 / 换绑 / 解绑」保留 `AuthDrawer`（`FormModal`）。
  2. **顺手闭环两项遗留**：
     - **`reports/test-v1.3-6b.md` 公开配置仅邮箱闪帧**：`src/data/publicConfig.ts` 与 `src/data/index.api.ts` 新增 `peekPublicConfig`、并发请求合并与 5s `AbortController` 超时（不缓存失败回退值），`LoginPage` 在配置未就绪前渲染等高骨架占位，`AuthDrawer` 配置就绪后再展示页签。
     - **`code-v1.4-3 L-2`**：`src/app/messages/DmListPanel.tsx` 接入 `useTabReselect('messages', ...)`，`/messages?tab=dm` 处于顶部时再点「消息」Tab 同步静默合并刷新会话列表。
  3. **同步文档**：更新 `docs/DESIGN.md`（§19.2、§20）、`docs/DECISIONS.md`、`docs/STATUS.md`、`reports/test-v1.4-4.md`。
- **门禁与双审**：`pnpm typecheck && pnpm lint` 0 错 0 警；`pnpm test` 73/73 组 1,237 过（首包预算 `bundle-budget.test.ts` 5/5 过）；新增 `v144-login.spec.ts` 10/10 过；本机全量 `test:e2e:local` 655 过 17 跳 0 败；冒烟 62/62 过；真后端 `test:e2e:api` 19 过 2 跳 0 败；独立 `design-reviewer`（`reviews/design-v1.4-4.md`）0 高可合并（4 中 2 低当轮闭环）、独立 `code-reviewer`（`reviews/code-v1.4-4.md`）H-1/H-2/M-1/M-2/L-1/L-2 一轮复审通过可合并可发版。

## 二、线上现状（2026-12-07 `V1.4-4` 纯前端发版香港，零停机）

- 镜像：api / realtime / video-worker = `e3f9282`（`e3f9282..5fe765f` 零后端/DB 迁移改动，未重启容器）；rustfs digest 未变（`69bd3c4d8d79`）；caddy / postgres / redis 未动；仍 11 条迁移。
- 前端：**`5fe765f`**（连带 `V1.4-1` 输入三分法与 F6/F7、`V1.4-2` 创作与对话输入、`V1.4-3` 全屏媒体查看器与回到顶部、`V1.4-4` 全屏 `/login` 方案 A 同步上线）；备份 `dist-pre-5fe765f`（= `e3f9282`，秒级回滚目标）；库备份仍 `backups/gs-20261204T075831Z.dump`（`restore_check ok`）。
- 冒烟实测：`/api/health` ok、`/api/config/public` = `{"authProviders":["phone","email"],"inviteRequired":false,"smsSignName":"恒创联众"}`、9 路由（含 `/login`、`/admin/`）200、`/gs-media/` 403、`index.html` 与本机 `dist` 字节级一致、`LoginPage-BY_MhcDi.js` 200、7 容器全 healthy、api 日志零 error / 零 PII / 零坐标。
- 仅前端秒级回滚：`ssh gs-hk "cd /opt/gravityslice && rm -rf dist && cp -a dist-pre-5fe765f dist"`。
- SSH 到 `gs-hk` 偶发 `Connection closed`；长命令用服务器端 `nohup … > /tmp/*.log` 再轮询。

## 三、下一步（按顺序）

1. **用户真机矩阵体验 `https://gravityslice.cn`（已含 `V1.4-1`～`V1.4-4`）**：在 iPhone Safari / iPhone 微信 / 安卓 Chrome / 安卓微信上直接打开线上核验全屏 `/login`（375/1280 浅深色、手机短信一键填入）、全屏表单输入三分法、全屏媒体查看器与悬浮回顶。
2. **`V1.4-5` 取消游客访问（F2，高风险，D1–D4 已定，见 `docs/V1.4-UX-ITERATION.md §6`）**：
   - 前端路由守卫（除 `/login`、`/legal/*`、`/appeal` 与 D1 单帖只读分享落地页外全部需正式账号登录），移除 `/login` 页底「先逛逛」文字链；
   - 后端业务接口统一要求正式账号会话（退役游客票据，同步清理 `code-v1.3-6b-register` M-4 `/api/visitors/ensure` 遗留）；
   - D1 单帖只读预览 + 底部「登录查看更多」、D2 存量游客登录提示并入与 30 天清理、D3 仅 `local` 构建登录页提供「本机演示账号」一键登录；
   - E2E 夹具从 `enter(page)` 迁至登录态夹具；同步改写 `docs/PRODUCT.md` / `docs/DATA.md` 口径。
3. 其后 `V1.4-6` 候选池（开工前用户勾选），V1.4 全部完成后再启动 `V-AgentReviewer`。

## 四、未决与提醒

1. **⚠ 会话 shell 环境可能仍导出 `SMS_MODE=local_code` 与阿里云短信 Key**：跑 `test:api` / `test:e2e:api` / 启动本机 api 前一律用 `env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off ...`。
2. `pnpm test:e2e` 默认只跑本机 mobile/desktop，api 档须另跑 `pnpm test:e2e:api`；`video-api` 预检 403 时先重启本机 api 让桶 CORS 重写。
3. 外部工具生成物（`.claude/settings.json`、`.mcp.json`、`AGENTS.md` 改动及 `.claude/CLAUDE.md`、`.codex/`、`.cursor/`、`.vscode/`）保持隔离未提交。严禁读取或提交 `.env`。仅本地 `git commit`，未 `git push`。
