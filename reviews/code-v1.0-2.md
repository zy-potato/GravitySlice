# V1.0-2 代码审查报告（账号体系与不可改专属引力号）

- **审查对象**：`3ba4f87..8646fd3`（`src/**`，含新增 `src/lib/{hash,sliceId,auth}.ts`、`src/app/me/*` 及数据层/外壳层全量改动）
- **审查基准**：`docs/DATA.md §32`、`docs/DECISIONS.md`（2026-11-24 两项正式版决策）、`CLAUDE.md` 红线
- **审查日期**：2026-11-24
- **审查员**：`code-reviewer`（独立对抗式审查）
- **静态与单测验证**：
  - `pnpm typecheck`：通过（0 错误）
  - `pnpm lint`：通过（0 错误）
  - `pnpm test`：53 个测试文件、1964 通过 / 28 跳过（既有契约与并发单测全绿）
  - 未运行 Playwright（按约束避开 QA 端口）

---

## 最终结论：**可合并**（经第二轮复审签发）

- **第一轮结论（2026-11-24）**：需修改（2 个 P0、5 个 P1、6 个 P2）。
- **第二轮复审结论（2026-11-24）**：**可合并**——全部 2 个 P0、5 个 P1 及 4 个可在本轮收口的 P2（P2-1 / P2-2 / P2-4 / P2-5）与 QA 缺陷 #2 均已彻底修复并通过核验，契约文档 `docs/DATA.md §32.4` 已同步对齐，无新增阻塞项或安全/隐私回归。余下 P2-3（`V1.0-1` 独立后端管理员鉴权）与 P2-6（`V2.0-1` 多端 `crypto` polyfill）属后续里程碑架构备忘，不阻塞当前合并。

---

## 一、阻塞项清单（P0 / P1）

### [P0-1] `checkSliceIdAvailability` 的 `available` 混入 `!info.reserved`，导致管理员预留靓号检测与游客选靓号升级全线失效

- **文件与行号**：
  - `src/data/store.ts:4484–4489`
  - `src/data/site.ts:902–905`
  - `src/app/me/AdminSliceIdSheet.tsx:86–108, 248–264`
- **问题详情**：
  1. `store.ts:4487` 将 `available` 计算为：
     ```ts
     const available = info.valid && !info.reserved && !sliceIdOwners.has(info.normalized)
     ```
     （`site.ts:904` 同理：`available: info.valid && !info.reserved`）。
  2. 然而 `AdminSliceIdSheet.tsx` 将 `check.available` 当作「未被其他账号占用」来使用：
     - 第 88 行：`const canApply = Boolean(check?.valid && check.available && !isCurrentMine)`；
     - 第 257–263 行：当 `check.available === false` 时界面直接显示红色报错 **「占用状态：已被其他账号占用」**；
     - 第 101–105 行：游客点击「升级时使用此靓号」直接命中 `if (!check.available)`，报错 **「该引力号已被占用，请换一个」** 并直接阻断！
  3. **实测影响**：打开管理员预留靓号抽屉后，默认的 4 个候选预留靓号（`GS88888888`、`XL00000001`、`GS12345678`、`XL52013140`）以及任何 7 类预留池靓号，即使**完全没有被任何账号占用**，也会全部返回 `available: false`：
     - 界面恒显示红字「已被其他账号占用」；
     - 主操作按钮呈 `aria-disabled` 禁用外观；
     - 游客「选预留靓号 → 升级正式账号」流程 100% 失败无法通过。
  4. **契约层面**：返回值已有独立字段 `reserved`，若 `available` 再叠加 `!info.reserved`，调用方将彻底无法区分「落入预留池但未占用（管理员可分配）」与「已被他人占用（管理员亦不可分配）」。
- **修复建议**：
  - 将 `checkSliceIdAvailability` 中的 `available` 收敛为纯粹的「格式合法且未被占用」（与 `reserved` 正交）：
    - `store.ts:4487`：`const available = info.valid && !sliceIdOwners.has(info.normalized)`；
    - `site.ts:904`：`available: info.valid`（无服务端占用数据时按格式有效降级）；
  - 同步在 `docs/DATA.md §32.4` 注明 `available = 格式合法且未被占用`（普通注册自动跳过 `reserved === true`，管理员入口只要 `valid && available` 即可分配）；
  - 在 `AdminSliceIdSheet.tsx:257–263` 区分文案：当 `check.reserved && check.available` 时展示「预留池可用（管理员可分配）」。

---

### [P0-2] 比赛版 `site` 模式「改代号」功能回归损坏

- **文件与行号**：
  - `src/data/site.ts:898–900`
  - `src/app/shell/identity.ts:233–237`
  - `src/app/me/ProfileEditSheet.tsx:253`
- **问题详情**：
  1. 比赛版 `site` 模式下访客原本可在「我的」页修改代号（通过 `data.updateVisitorName` -> `PATCH /visitors/me`）。
  2. V1.0-2 将「我的」页改代号入口统一合并进 `ProfileEditSheet.tsx`，并在 `ProfileEditSheet.tsx:253` 调用 `data.updateProfile(visitorId, patch)`；同时 `identity.ts:234` 的 `renameVisitor` 也从 `data.updateVisitorName` 改为了 `data.updateProfile(id, { name })`。
  3. 而 `src/data/site.ts:898–900` 对 `updateProfile` 无条件调用 `rejectSiteAccountWrite()` 抛出 `DataError(..., 'not_implemented')`。
  4. **结果**：在 `VITE_DATA_MODE=site` 下，访客点击「编辑资料」修改代号必然失败并报「当前站点模式暂未开放账号服务」，破坏了 `CLAUDE.md` 规定的比赛版 `site` 适配器向后兼容基线。
- **修复建议**：
  - 在 `src/data/site.ts` 的 `updateProfile(visitorId, input)` 中：
    1. 先检查运行时非法修改 `sliceId`（抛 `forbidden`/`sliceId`）；
    2. 若请求修改了 `bio`、`avatarUrl` 或 `avatarSeed`，抛 `not_implemented`；
    3. 若仅修改 `name`（且 `input.name !== undefined`），降级调用 `api.updateVisitorName(visitorId, input.name)` 并返回最新的 guest `AccountView`；若为空 patch 则返回当前 `getAccount(visitorId)`。
  - 在 `ProfileEditSheet.tsx` 中，当 `useDataMode() === 'site'` 时仅开放昵称/代号修改（隐藏或置灰头像上传与简介区块并附简短说明），确保 `site` 模式改代号端到端可用。

---

### [P1-1] `mergeGuestIntoAccount` 归并举报数据时未排除自举报，合并后用户会成为自己评论/帖子的举报人

- **文件与行号**：`src/data/store.ts:2081–2088, 2227–2275`
- **问题详情**：
  1. **评论举报自举报（`store.ts:2268–2275`）**：
     ```ts
     for (const [, byReporter] of commentReports) {
       const guestRep = byReporter.get(guestId)
       if (!guestRep) continue
       byReporter.delete(guestId)
       if (!byReporter.has(targetId)) {
         byReporter.set(targetId, { ...guestRep, reporterId: targetId })
       }
     }
     ```
     若游客 `guestId` 合并前曾举报过目标正式账号 `targetId` 的评论 `C`，上述逻辑未判断 `comments.get(commentId)?.authorId === targetId`，直接将举报记录改挂到 `targetId` 名下，导致 `targetId` 成为自己评论的举报人并计入 `COMMENT_AUTO_HIDE_REPORTS`（3 人自动隐藏）计数！此外删除后未在 `byReporter.size === 0` 时清理空 Map 键。
  2. **反向自举报残留（`store.ts:2081–2088, 2237`）**：
     若目标账号 `targetId` 合并前曾举报过游客 `guestId` 的帖子 `P` 或信号 `S`，步骤 3 清理了 `postHides` 与 `postReporters` 中的 `targetId`，但步骤 9（第 2237 行 `if (rep.reporterId !== guestId) continue`）未扫描 `rep.reporterId === targetId` 的条目，导致 `reports` Map 中仍残留 `targetId` 举报自己帖子/信号的记录。
- **修复建议**：
  - `commentReports` 合并循环改为 `for (const [commentId, byReporter] of commentReports)`，若 `comments.get(commentId)?.authorId === targetId` 仅删除 `guestId` 不迁入 `targetId`，并在 `byReporter.size === 0` 时删除 `commentId` 键；
  - `reports` 合并循环同步清理 `rep.reporterId === targetId` 且目标信号/帖子现已归属 `targetId` 的自举报条目；`postReporters` 删除 `guestId` 后若 `size === 0` 同步 `delete` 外层键。

---

### [P1-2] `Welcome.tsx` 传入内联 `target` 字面量叠加 `AuthDrawer` 引用判等，任意父级重渲染会清空登录表单与倒计时

- **文件与行号**：
  - `src/app/home/Welcome.tsx:157`
  - `src/app/me/AuthDrawer.tsx:114–151`
- **问题详情**：
  - `Welcome.tsx:157` 每次渲染都创建新的对象字面量：`target={{ mode: 'login', context: 'welcome' }}`。
  - `AuthDrawer.tsx:116` 在渲染期通过引用判等触发整表重置：`if (open !== wasOpen || (open && target !== prevTarget))`。
  - 一旦用户在首屏打开登录抽屉并输入手机号/获取验证码，只要 `Welcome`（或 `AppRoot`）发生任何重渲染（例如 `notice` 变更、`useReducedMotion`、`useDataMode` 等），`target !== prevTarget` 立即成立，`phoneValue`、`emailValue`、`code`、`demoCode`、`cooldownUntil`、`maskedSentTo` 及错误提示会被全部静默清空。
- **修复建议**：
  - 在 `Welcome.tsx` 模块顶层抽离稳定常量 `const WELCOME_LOGIN_TARGET: AuthDrawerTarget = { mode: 'login', context: 'welcome' }`；
  - 在 `AuthDrawer.tsx` 中用结构化 key（例如根据 `mode` + `context` / `initialProvider` / `identity.id` 拼出的字符串）替代 `target !== prevTarget` 对象引用比较，从根本上消除此类 React 脆弱耦合。

---

### [P1-3] `authenticateWithCode` 新注册分支忽略 `mergeGuestData: false`

- **文件与行号**：`src/data/store.ts:4092–4118`（对照 `src/app/me/AuthDrawer.tsx:307–315, 743–767`）
- **问题详情**：
  - 在「游客 → 登录已有账号」界面，用户可主动取消勾选「将当前设备上的信号、搭子与帖子合并到登录账号」（`mergeGuestData: false`）。
  - 凭证已存在时，`store.ts:4075` 正确检查了 `input.mergeGuestData !== false`；
  - 但当用户输入了一个**尚未注册的新手机号/邮箱**时，新注册分支（`store.ts:4094–4115`）未检查 `input.mergeGuestData !== false`，仍然强行将 `guestVisitorId` 原地升级，把用户明确拒绝合并的游客信号、搭子与帖子全部并入了新注册账号。
- **修复建议**：
  - 在 `store.ts:4094–4097` 为 `upgradableGuest` 增加 `input.mergeGuestData !== false` 条件：当调用方显式传 `mergeGuestData: false` 时，不原地升级该游客，而是调用 `createVisitor` 创建全新独立正式账号。

---

### [P1-4] 跨账号切换登录后 `switchAccountSession` 调用了旧闭包 `refreshMySignals()` / `refreshMeetRooms()`

- **文件与行号**：
  - `src/app/shell/AppRoot.tsx:264–283`
  - `src/app/shell/useMySignals.ts:30, 66–70`
- **问题详情**：
  - 当游客 `G` 登录已有正式账号 `A` 并完成归并时：
    1. `authenticateWithCode` 已在内存 `store` 中删除 `G`；
    2. `migrateLocalVisitorData(G, A)` 刚将 `G` 从 `localPosts.ts` 的 `marksReady`/`commentsReady`/`conversionsReady`/`sessionReady`/`restoring` 中全部清除；
    3. 紧接着 `AppRoot.tsx:272–273` 调用 `refreshMySignals()` 与 `refreshMeetRooms()`——二者仍捕获着旧的 `visitorId = G`！
    4. `useMySignals.refresh()` 随即执行 `load(G)` -> `restoreLocalPostsOnce(G)`，**将已删除的 `G` 重新写入上述 5 个模块级缓存集合并多跑一遍 `pruneOrphanImages()`**，随后 `data.listMySignals(G)` 抛出「访客不存在」异常（虽被 catch 且被后续 `A` 的 `useEffect` 序号覆盖，但已造成脏缓存与无效请求）。
- **修复建议**：
  - 在 `AppRoot.tsx:272–273` 仅当原地升级（`result.account.id === visitorId`）时调用 `refreshMySignals()` / `refreshMeetRooms()`；跨账号切换（`result.account.id !== visitorId`）直接依赖 `setPhase` 变更 `visitorId` 触发各自的 `useEffect([visitorId])` 加载新账号数据即可。

---

### [P1-5] `useMeetRooms` 的 `sameRooms` 漏比 `peer.avatarUrl`，对方更新自定义头像后房间列表不刷新

- **文件与行号**：`src/app/shell/useMeetRooms.ts:139–141`（对照 `src/app/meet/MeetRoomPage.tsx:519`）
- **问题详情**：
  - `MeetRoomPage.tsx:519` 已补充 `a.peer.avatarUrl === b.peer.avatarUrl`，但 `useMeetRooms.ts:139–141` 仅比较了 `peer.name` 与 `peer.avatarSeed`。
  - 当接头房间对方更换或重置自定义头像时，`useMeetRooms` 误判房间列表未变并复用旧引用，导致消息页与碰面记录里的对方头像不会及时更新。
- **修复建议**：在 `useMeetRooms.ts:140` 补上 `&& room.peer.avatarUrl === other.peer.avatarUrl`。

---

## 二、非阻塞建议（P2）

### [P2-1] 注销冷静期（`pending_deletion`）未拦截业务写操作（特别是 `emitSignal` / `updateProfile`）
- **位置**：`src/data/store.ts:2953, 3000+, 4416`
- **说明**：`requestAccountDeletion` 提交后立即自动 `collapse` 了本人所有进行中信号，且冷静期内已拦截 `bind`/`rebind`/`unbind`/`delete_account`；但 `emitSignal`、`updateProfile`、`updateVisitorName`、`createPost` 等写接口未检查 `pending_deletion`，允许用户在未撤销注销的状态下立即再次发出进行中信号。建议与负责人确认口径：在冷静期内禁止 `emitSignal`（或同步拦截 `updateProfile`），或明确写入 `docs/DATA.md §32.4`。

### [P2-2] `sendAuthCode` 对 `upgrade` / `bind` / `rebind_bind_new` 未强制校验 `visitorId`
- **位置**：`src/data/store.ts:3934–3997, 2005`
- **说明**：当 `purpose` 为 `upgrade`/`bind`/`rebind_bind_new` 且未传 `visitorId` 时，`sendAuthCode` 仍执行占用预检并抛 `conflict`（匿名可探测任意手机号/邮箱是否已注册），且生成的 `AuthChallenge.visitorId` 为 `null`，在 `checkAuthChallenge:2005` 会跳过 `visitorId` 归属比对。前端 `AuthDrawer.tsx:251` 目前总是会传 `visitorId`，建议在数据层（及后续 `V1.0-1` 独立后端）强制要求这三个 `purpose` 必须携带合法 `visitorId`。

### [P2-3] `authenticateWithCode` / `upgradeGuestAccount` 的 `adminReservedSliceId` 须在 `V1.0-1` 服务端严控权限
- **位置**：`src/data/store.ts:1968–1980, 4104, 4174`
- **说明**：当前 `local` 内存实现按 `DATA.md §32.4` 允许传入 `adminReservedSliceId` 以便本机体验管理员靓号注册；后续 `V1.0-1` 独立后端落地时，公开认证 HTTP 接口严禁接受普通用户传入 `adminReservedSliceId`（必须强校验服务端管理员凭证/角色），防止普通用户绕过 7 类靓号预留池。

### [P2-4] 纯账号读/校验接口调用了全表扫信号的 `expireOverdue()`
- **位置**：`src/data/store.ts:3864, 3871, 4149, 4206, 4251, 4302, 4378, 4417, 4485, 4492, 4579`
- **说明**：`settleOverdueDeletions()` 在无待注销账号时为 `O(1)`，非常高效；但上述纯账号方法均调用了 `expireOverdue()`，导致每次查账号、发验证码、甚至 `AdminSliceIdSheet` 每敲一个字符调 `checkSliceIdAvailability` 都会全表扫描 `signals.values()`。建议仅在涉及信号的 `authenticateWithCode` 与 `requestAccountDeletion` 中调 `expireOverdue()`，其余 11 个纯账号方法直接调 `settleOverdueDeletions()`。

### [P2-5] `purgeDeletedAccount` 可顺带清理已注销账号残留的 `authChallenges`
- **位置**：`src/data/store.ts:1742–1758, 1766–1861`
- **说明**：注销到期清理已彻底覆盖全部业务实体与索引（`sliceIdOwners`、`identityOwners`、`rebindTickets`、帖子/评论/同感/收藏/隐藏/转换/信号/回应/房间/消息/搭子/意愿/拉黑/举报/访客），仅 `authChallenges` 里可能残留 5 分钟内的旧验证码对象（尽管旧 `visitorId` 已不存在无法消费）。可在 `detachAccountIndexes` 中顺带删除 `challenge.visitorId === visitorId` 的条目。

### [P2-6] 多端 `V2.0-1` 预演：`globalThis.crypto.getRandomValues` 在老旧 RN/小程序环境需留意 Polyfill
- **位置**：`src/lib/sliceId.ts:147`、`src/data/store.ts:1671`
- **说明**：当前浏览器、Node 20+ 与现代 WebView 均原生支持，满足平台无关守卫；后续 `V2.0-1` 抽离 `packages/core` 对接 React Native / 微信小程序时，需确保宿主提供 `crypto.getRandomValues` 或支持注入随机源（`generateRandomSliceId` 已支持注入 `randomInt`，设计良好）。

---

## 三、分维度核查明细

| 审查维度 | 核查项 | 结果 | 说明 |
| --- | --- | --- | --- |
| **1. 契约与错误一致性** | 13 个接口签名与导出（`DataStore` / `DataApi` / `createLocalApi` / `data` / `withDemoPartner` / `site`） | 通过 | 6 处转发完全一致，无遗漏 |
| | 常量值（60s / 5min / 5次 / 10次/h / 10min / 30天2次 / 7天冷静期 / 80字简介 / 20账号） | 通过 | 全部与 `docs/DATA.md §32` 精确一致 |
| | `DataError` 的 `reason` / `code` / `field` 映射与 `site.ts` `ERROR_FIELDS` 白名单 | 通过 | 7 个新 `AccountField` 已完整加入白名单 |
| | `checkSliceIdAvailability` 语义与前端消费一致性 | **不通过（P0-1）** | `available` 混入 `!info.reserved` 导致管理员抽屉误判预留靓号「已被占用」 |
| | `site.ts` 降级兼容（比赛版旧功能无回归） | **不通过（P0-2）** | `site` 模式改代号经 `ProfileEditSheet`/`renameVisitor` 调 `updateProfile` 恒抛 `not_implemented` |
| **2. 隐私与安全红线** | 内存/`gs.accounts`/视图零明文手机号、邮箱、验证码、坐标 | 通过 | 仅存 64 位 SHA-256 哈希与脱敏串；纯 TS SHA-256 向量与 `node:crypto` 一致 |
| | `ViewsContainNoCoordinates` & `ViewsContainNoRawCredentials` 编译期守卫 | 通过 | 真实生效并覆盖全部对外视图与账号视图 |
| | 全仓库零 `console.*` 敏感打印、`demoCode` 仅限 `local` 返回 | 通过 | `src/` 下零 `console.` 调用，`site.ts` 不返回 `demoCode` |
| | 自定义头像 1:1 裁剪 + `stripJpegMetadata` 去 EXIF + IndexedDB `ArrayBuffer + mimeType` + URL 白名单 | 通过 | 仅允许 `null` / `idb:avatar-<id>` / `/api/avatars/<uuid>`，防跟踪像素与 XSS |
| | 平台无关层零 DOM/React/window/Node 依赖 & `sites/functions/index.ts` `dev: false` | 通过 | grep 复核全净，`dev: false` 保持不变 |
| **3. 状态与边界攻防** | 7 类靓号预留池规则与边界、普通用户不可改 `sliceId` | 通过 | 7 类判定与优先级（4a→5→6→4b）准确无漏判误判；`updateProfile` 拦截任何 `sliceId` 篡改 |
| | 验证码冷却/小时限流/过期/错误次数/跨 `purpose` 防串用 | 通过 | `challengeKey` 与 `codeDigestOf` 均绑定 `purpose`，拿 `login_or_register` 码调 `delete_account` 必被拒 |
| | 游客原地升级与跨账号合并（信号超限 collapse、同感重算、回应/房间/搭子/评论/拉黑/IndexedDB 帖子迁移） | **不通过（P1-1, P1-3, P1-4）** | 存在自举报残留/错迁、`mergeGuestData: false` 新注册分支未生效、跨账号切换调旧闭包 refresh 污染缓存 |
| | 两步换绑（票据绑定 `(visitorId, identityId)`、冲突不伤原绑定、单次消费）与解绑 `>= 1` 防线 | 通过 | 票据与原绑定强绑定，换绑失败不修改原记录，解绑在发码与提交双处拦截剩余 `<= 1` |
| | 昵称 30 天滚动窗口限频（`updateProfile` + `updateVisitorName` 同步受控、首次升级与同名保存不计入） | 通过 | 逻辑完整且滚动窗口 `nextAvailableAt` 计算准确 |
| | 7 天注销冷静期（自动收起信号、撤销/重登恢复、期满惰性彻底清理与释放、回访不误复活） | 通过（含 P2-1/P2-5 建议） | `restoreVisitor` 优先查 `gs.accounts` + `getAccount`，期满清本地全量数据并抛 `DeletedAccountError` 回首屏，不误调 `ensureVisitor` |
| | `restoreLocalAccounts` 脏数据防御、`store.prune` 保护正式账号、`pruneOrphanImages` 保护 `avatar-*` | 通过 | 脏字段单条丢弃、唯一索引冲突拦截、超期注销自动清理、`prune` 保护正式账号、`avatar-*` 纳入引用集合 |
| **4. 兼容性与前端状态** | 未升级游客 `VisitorPublic` 严格 4 键 & `gs.profile` 严格 3 键 | 通过 | `publicOf` 仅在非空时挂可选键；`saveProfile` 严格写 3 键 |
| | 前端组件状态稳定性与头像实时同步 | **不通过（P1-2, P1-5）** | `Welcome.tsx` 传内联 `target` 导致 `AuthDrawer` 重渲染清表单；`useMeetRooms.ts` `sameRooms` 漏比 `peer.avatarUrl` |

---

## 四、第二轮独立代码复审记录（2026-11-24）

- **复审范围**：`git diff 8646fd3 -- src/ docs/DATA.md`（共 9 个文件：`docs/DATA.md`、`src/data/store.ts`、`src/data/site.ts`、`src/app/home/Welcome.tsx`、`src/app/me/AdminSliceIdSheet.tsx`、`src/app/me/AuthDrawer.tsx`、`src/app/me/ProfileEditSheet.tsx`、`src/app/shell/AppRoot.tsx`、`src/app/shell/useMeetRooms.ts`）。
- **静态验证**：`pnpm typecheck` 与 `pnpm lint` 均 0 错误通过（业务代码全部符合预期；注：`tests/unit/account.contract.test.ts:664` 有 1 处 QA 新增测试的举报顺序问题，先举报帖子再举报同帖评论被可见性规则正常拒收，非业务缺陷）。

### 逐项复核结果

| 编号 | 修复内容与精确位置 | 复审状态 |
| --- | --- | --- |
| **P0-1** | `store.ts:4546` 改为 `info.valid && !sliceIdOwners.has(info.normalized)`，`site.ts:914` 改为 `info.valid`；`AdminSliceIdSheet.tsx:86–122, 268–278` 区分「当前账号正在使用 / 已被其他账号占用 / 预留池可用（管理员可分配） / 普通号段可用」并在提交时兜底实时查询；`docs/DATA.md §32.4` 同步明确 `available` 与 `reserved` 正交 | **已闭环** |
| **P0-2** | `site.ts:449–468, 897–910` 在 `updateProfile` 中保留 `sliceId` 不可改守卫、对仅修改 `name` 降级走 `updateVisitorName` 并返回 guest `AccountView`、对修改 `bio`/`avatarUrl`/`avatarSeed` 抛 `not_implemented`；`ProfileEditSheet.tsx:209, 218–244, 305–395, 416–484` 在 `site` 模式下隐藏头像上传/简介编辑并仅提交 `{ name }`；`docs/DATA.md §32.4` 已同步 | **已闭环** |
| **P1-1** | `store.ts:2086–2100, 2123–2135, 2244–2312` 抽出 `isSelfReportTarget`，完整消除正向与反向的帖子/评论/信号/访客自举报（含 `reports`、`postReporters`、`commentReports`、`postHides`、`commentHides`）并清理空集合外层键，且对第三方重复举报去重 | **已闭环** |
| **P1-2** | `Welcome.tsx:20, 74` 抽离模块常量 `WELCOME_LOGIN_TARGET`；`AuthDrawer.tsx:57–72, 127–136` 引入穷尽 `switch` 的 `targetKeyOf(target)` 结构化字符串键替代对象引用判等，彻底消除重渲染误清表单 | **已闭环** |
| **P1-3** | `store.ts:4149–4155` 在 `authenticateWithCode` 新注册分支为 `upgradableGuest` 补上 `input.mergeGuestData !== false` 条件，与 `docs/DATA.md §32.4` 同步对齐 | **已闭环** |
| **P1-4** | `AppRoot.tsx:275–288` 在 `switchAccountSession` 中限定仅当 `result.account.id === visitorId`（原地升级）时调用 `refreshMySignals()` / `refreshMeetRooms()` 并补齐 `visitorId` 依赖，避免旧闭包 ID 污染 `localPosts` 模块级缓存 | **已闭环** |
| **P1-5** | `useMeetRooms.ts:141` 在 `sameRooms` 中补齐 `room.peer.avatarUrl === other.peer.avatarUrl` | **已闭环** |
| **P2-1** | `store.ts:3003–3005, 3053–3055, 4478–4480` 在 `pending_deletion` 注销冷静期内拦截 `emitSignal`、`updateProfile` 与 `updateVisitorName`（抛 `forbidden`），`docs/DATA.md §32.4` 已同步 | **已闭环** |
| **P2-2** | `store.ts:3983–3991` 在 `sendAuthCode` 对 `upgrade`/`bind`/`rebind_bind_new` 强制要求存在且非演示的 `visitorId`（缺省或无效抛 `unauthorized`），在目标占用预检之前拦截匿名探测，`docs/DATA.md §32.4` 已同步 | **已闭环** |
| **P2-4** | `store.ts` 中 11 个纯账号读/校验/变更方法全部由 `expireOverdue()` 收窄为 `O(1)` 快速路径 `settleOverdueDeletions()`，仅 `authenticateWithCode` 与 `requestAccountDeletion` 保留 `expireOverdue()` | **已闭环** |
| **P2-5** | `store.ts:1744–1771` 在 `detachAccountIndexes` 移除 `if (!acc) return` 早退，并连带清理 `challenge.visitorId === visitorId` 的残留 `authChallenges` | **已闭环** |
| **QA 缺陷 #2** | `Welcome.tsx:35–49` 将「账号登录」入口上移至顶栏右侧并与品牌区对齐、底部留白增至 `+64px`；`AppRoot.tsx:118, 147, 257, 541, 545, 558` 在全部回到首屏路径执行 `toast.dismiss()` 且退出登录改用内联 `welcomeNotice`，彻底消除首屏 Toast 遮挡与悬停冲突 | **已闭环** |
| **P2-3 / P2-6** | `V1.0-1` 独立后端 `adminReservedSliceId` 服务端鉴权约束、`V2.0-1` 多端 `globalThis.crypto` polyfill 备忘 | **留作后续里程碑备忘（非阻塞）** |

### 第二轮复审结论

- **正式签发：「可合并」**（满足隐私安全红线、数据契约一致性、向后兼容性与状态机完整性全部要求）。
