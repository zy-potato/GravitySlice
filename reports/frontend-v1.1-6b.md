# frontend · V1.1-6b T2 交付（2026-11-26）

契约 `docs/DATA.md §39.3`；规范 `docs/DESIGN.md §15`。截图：`reports/2026-11-26-v1.1-6b-frontend/`（375 / 1280 × 浅 / 深，68 张，含完整「升级 → 设置密码 → 切主题刷新 → 退出 → 引力号密码 + 验证码登录」流程，四档均无 console 错误）。

## 做了什么
- **「我的」重组**：页头齿轮 + 底部「设置」行；名片卡整块去主页（无点头像编辑、无「编辑资料」）；删 `FindBySliceId`（文件已删）、搭子 / 提醒 / 账号与安全区块；游客仍在名片卡升级 / 登录。冷静期横幅抽成 `DeletionCoolingBanner`，「我的」与设置页顶部都显示。
- **主页就地编辑**：`/u/:sliceId` 本人「编辑资料」打开 `ProfileEditSheet`，保存后 `applyAccount` + 重取主页。
- **我发起的分段**：`Segmented`（tablist）「进行中 N / 历史信号 N」，`useNow` 到点自动归档，两段各自空态，`sessionStorage gs.meSignalsTab`。
- **组局足迹钻取**：四个数（摘要与足迹页）都是链接 → `/me/footprint/{month,all,slices,buddies}`；`/all?slice=`；本月按 UTC+8；超出 50 条注明「只显示最近 50 次」（切片页「次数按最近 50 次统计」）；搭子页搬 `BuddySections`。
- **设置 `/me/settings`** 八组 + **`/me/settings/about`**（版本 `V1.1 · 构建 <git 短号>`，vite define 注入；产品边界 + 社区公约）。管理员靓号的待用号改为内存共享 store（`reservedSliceId.ts`），名片卡与设置页都读得到。
- **主题 / 减弱动效**：`src/app/settings/theme.ts`、`src/components/motionPreference.ts`；`index.html` 首帧内联脚本；`index.css` 增 `[data-motion=reduce]` 规则与 `motion-safe` / `motion-reduce` 自定义变体（已在构建产物核对）；`App` 挂 `MotionConfig`；全站 13 处 `useReducedMotion` 与 5 处 `matchMedia('(prefers-reduced-motion…)')` 统一换成 helper。
- **本机数据**：清除 `gs.searchHistory.<id>` + `gs.recentPlaces`（新增 `storage.clearRecentPlaces`、外壳 `clearRecentPlaces` 同步内存）。
- **密码**：登录抽屉 login 模式（欢迎页、游客两种上下文）加「引力号密码登录」两步（`PasswordLogin.tsx`）；设置「登录密码」行 + 设置 / 修改抽屉（`PasswordRow.tsx`）；共用零件 `authFields.tsx` / `authCode.ts`。

## 动到的全局底座（建议 qa 跑全量 `test:e2e:local`）
`App.tsx`（路由 + MotionConfig）、`AppRoot.tsx` / `ShellContext.ts`（新增 `clearRecentPlaces`）、`storage.ts`、`index.css`、`index.html`、`vite.config.ts`（仅 define）。

## data-testid 变更
| 类别 | testid | 说明 |
| --- | --- | --- |
| 删除 | `me-edit-profile`、`me-avatar-button` | 编辑资料改到主页 `profile-edit-btn` |
| 删除 | `me-find-slice-id-input/-submit/-error`、`me-find-results`、`me-find-result-row`、`me-find-empty` | 找人统一在 `/search` |
| 挪位置（不变） | `security-phone-row/bind/rebind/unbind`、`security-email-*`、`security-logout-button`、`security-delete-account-trigger`、`admin-slice-id-trigger`、`me-privacy-entry`、`me-system-notify`、`me-system-notify-note` | `/me` → `/me/settings` |
| 挪位置（不变） | `buddy-row`、`buddy-list`、`buddies-empty`、`buddy-remove`、`buddy-remove-confirm`、`buddy-stat`、`buddy-profile-link` | `/me` → `/me/footprint/buddies` |
| 挪位置（不变） | `me-deletion-banner`、`me-cancel-deletion` | `/me` 与 `/me/settings` 顶部各一份 |
| 不变 | `me-nickname`、`me-slice-id`、`me-copy-slice-id`、`me-bio`、`me-count-*`、`me-open-profile`、`me-upgrade-trigger`、`me-login-trigger`、`me-liked-entry`、`me-favorites-entry`、`me-drafts-entry`、`me-footprint`、`me-footprint-entry`、`footprint-stats`、`footprint-month/total/slices/buddies`（数值）、`meet-record(s)`、`meet-records-empty` | `footprint-stats` 由 `<dl>` 改为 `<ul>` 链接 |
| 新增 · 我的 | `me-settings-gear`、`me-settings-entry`、`me-card-profile-link`、`me-signals-tabs`、`me-signals-tab-live`、`me-signals-tab-history`、`me-signals-panel-live/-history`、`me-signals-live-empty`、`me-signals-history-empty`、`me-signals-history`、`me-history-signal` | |
| 新增 · 足迹 | `footprint-month-link`、`footprint-total-link`、`footprint-slices-link`、`footprint-buddies-link`、`footprint-{month,all,slices,buddies}-page`、`footprint-detail-back`、`footprint-detail-empty`、`footprint-slice-count`（`data-slice`/`data-lit`）、`footprint-slice-counts`、`footprint-all-clear-slice`、`footprint-recent-cap` | |
| 新增 · 设置 | `settings-page`、`settings-back`、`settings-account`、`settings-slice-id-row`、`settings-slice-id`、`settings-upgrade-trigger`、`settings-login-trigger`、`settings-password-row`、`settings-password-state`、`settings-privacy`、`settings-appearance`、`settings-theme-system/light/dark`、`settings-motion`、`settings-motion-reduce`、`settings-local`、`settings-clear-local`、`settings-clear-local-confirm`、`settings-drafts-entry`、`settings-about-entry`、`settings-about-page`、`settings-about-back`、`settings-about-version` | |
| 新增 · 密码 | `password-sheet`、`password-new-input`、`password-confirm-input`、`password-visibility-toggle`、`password-submit`；登录抽屉 `auth-switch-password`、`auth-switch-code`、`auth-password-form`（`data-step=1/2`）、`auth-password-slice-id`、`auth-password-input`、`auth-password-toggle`、`auth-password-back`、`auth-identity-option`（`data-provider`）、`auth-identity-single`；抽屉根 `auth-drawer` 增 `data-login-method` | 密码表单内复用 `auth-submit-button`、`auth-send-code`、`auth-code-input`、`auth-demo-code`、`auth-fill-demo-code`、`auth-merge-guest` |
| 新增 · 主页 | `profile-edit-btn` | 打开的抽屉仍是 `profile-edit-sheet` |

## 老路径 / 入口变化（修 spec 用）
- 换绑 / 解绑 / 退出 / 注销 / 隐私入口 / 系统横幅开关 / 管理员靓号：先进 `/me/settings`（`me-settings-gear` 或 `me-settings-entry`）。
- 搭子：`/me/footprint/buddies`（或 `/me` → `footprint-buddies-link`）。
- 编辑资料：`/me` → `me-open-profile` → `profile-edit-btn`。
- 历史（已结束 / 到期）信号：`/me` 默认只显示进行中，需点 `me-signals-tab-history`；「我发起的」右侧原「进行中 N / 3」字样已去掉（改在分段标签里）。
- 原 `/me` 页「找人」已删，spec 改走 `/search`。

## 已知问题
- detector 唯一告警 `overused-font: Geist` 为项目定死的拉丁 / 数字字体（CLAUDE / DESIGN §2），不改。
- 主题切换即时生效，未做深浅色交叉淡化（刻意，见 DESIGN §15.4）。
