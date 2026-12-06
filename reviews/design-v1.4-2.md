# V1.4-2 设计审查报告（创作与对话输入三分法收口）

- **审查日期**：2026-12-06
- **审查对象**：`V1.4-2`（选位置 / 发起信号 / 发帖 / 编辑帖子全屏化迁入 `FormModal`、帖子评论「占位条 → 遮罩 + 贴键盘输入条」、私信与接头房间可视视口 + flex 列尾布局、移除旧抽屉键盘补偿）
- **结论**：**可合并**（无高优阻塞项；记录 2 项中优、2 项低优供下轮顺手打磨）

## 1. 审查依据

- 规范基线：`docs/DESIGN.md`（§0–§6、§8、§18 移动端输入三分法与输入属性底线）、`docs/V1.4-UX-ITERATION.md`、`reviews/design-v1.4-1.md`。
- 代码与样式：`FormModal.tsx`、`PlacePickerDrawer.tsx`、`EmitDrawer.tsx`、`PostComposer.tsx`、`PostEditSheet.tsx`、`CommentComposer.tsx`、`PostDetailPage.tsx`、`PostActions.tsx`、`DmRoomPage.tsx`、`MeetRoomPage.tsx`、`SheetRoot.tsx`、`useVisualViewport.ts`、`src/styles/index.css`。
- 静态与实机视觉：检索全站剩余 7 处 `SheetRoot` 确认**零文本输入框**，旧 `useKeyboardInset` / `.kb-dock` / `.kb-sheet-*` / `data-keyboard` / `compose-pop-out` 彻底清零；逐一核验 `test-results/run-76685/` 下 375px 手机与 1280px 电脑共 9 张实机渲染 PNG 截图。

## 2. 阻塞问题（高）

无。

## 3. 非阻塞问题（中 / 低）

1. **【中】透明原生 `<select>` 继承 `text-sm`（15px），未显式设 `text-base`（17px）**
   - **位置**：`src/app/plaza/PostComposer.tsx:2273,2282`（发帖「城市 / 具体地点」`SelectField`）、`src/app/plaza/PlazaFilters.tsx:169,179`。
   - **说明**：透明覆盖层 `<select>` 未单独声明字号，继承父 `<label>` 的 `text-sm`（15px），不符合 `DESIGN §18.2` 全站 `<input>/<textarea>/<select>` 统一 ≥16px 的防 iOS Safari 聚焦缩放底线。
   - **建议**：直接给上述 `<select>` 补 `text-base`（`opacity-0` 不改变视觉外观）。

2. **【中】375px 私信空输入框占位文案折行，空态高于两侧 44px 按钮**
   - **位置**：`src/app/messages/DmRoomPage.tsx:1037-1042,1118`（见 `v1.4-2-dm-room-mobile.png`）。
   - **说明**：`placeholder="发一条消息请求，200 字以内"` 在 375px 下折成两行，使空 `<textarea>` 撑高至约 66px，与左右 44px 表情 / 发送按钮底部对齐后上方探出一截；正常对话态叠加图片/视频按钮后输入框更窄，`说点什么，500 字以内` 亦易折行。
   - **建议**：精简占位词（请求态上方提示行已有 `≤200 字`，输入框改用「发一条消息请求」；普通态用「说点什么」），让空态保持单行 44px 齐平。

3. **【低】评论遮罩浮层未做键盘 Tab 闭环，且 `@` 与表情按钮底色不对称**
   - **位置**：`src/app/plaza/CommentComposer.tsx:273`、`src/app/plaza/PostDetailPage.tsx:789`（见 `v1.4-2-comment-overlay-mobile.png`）。
   - **说明**：① `CommentInputOverlay` 声明了 `role="dialog" aria-modal="true"`，但在平板外接键盘连续按 Tab 时会逸出浮层回到遮罩后方页面；② 左侧 `@` 钮带 `bg-subtle` 方底而紧邻表情钮为透明底，视觉节奏略不对称（沿袭自 V1.3-3）。
   - **建议**：补轻量焦点循环，并视下轮顺手统一 `@` 与表情钮的轻量底色或透明态。

4. **【低】`DESIGN.md §4` 残留 V1.3-6a 旧键盘补偿与 `sticky` 描述**
   - **位置**：`docs/DESIGN.md:106,121`。
   - **说明**：§4 仍写接头房间输入区 `sticky bottom-0` 及 `SheetRoot` + `useKeyboardInset.ts` / `.kb-dock` 键盘补偿整段规则，与 §18.1（L533–534）已彻底移除的现状冲突。
   - **建议**：下轮同步删改 §4 L106、L121 并指向 §18。

## 4. 视觉核验与 `design-v1.4-1` 收口确认

- **三分法全面落地**：选地点（固定搜索框 + flex 滚动 + 电脑端稳定 680px 高）、发起信号（三步与选位置子视图返回链）、发帖（顶栏「收起 / 发布」+ 底部轻量工具条 + `md:grid-cols-5` 缩略图）、编辑帖子（顶栏「取消 / 保存」未改动置灰与未保存确认）、评论遮罩浮层（3 行自增清晰、操作条静止）、私信 / 接头房间（100dvh + flex 列尾 + 独立消息滚动）在 375px 与 1280px 下排版、对比度、焦点环与 44px 热区均达标。
- **`design-v1.4-1` 历史项全部收口**：中 1（`FormModal` 顶栏 `px-4` + 左钮 `-ml-2.5`，右缘主钮与正文 16px 栅格齐平）、低 1（`form-modal-in-mobile` 前 40% 不透明到位，3 张手机全屏截图零底层重影）、低 2（清理死关键帧 `compose-pop-out` 并同步 `DESIGN.md §3 / §4`）均已落实。

---

## 交接摘要

- **做了什么**：对照 `docs/DESIGN.md`（§0–§6、§8、§18）、`docs/V1.4-UX-ITERATION.md` 与 `reviews/design-v1.4-1.md`，完成 V1.4-2 创作与对话输入的代码核查、全站底部抽屉三分法合规审计及 9 张 375px / 1280px 实机渲染截图视觉审查，给出「可合并」结论。
- **改了哪些文件**：仅新增 `reviews/design-v1.4-2.md`（未改动任何业务代码、测试或其他文档）。
- **如何验证**：已逐一用 `read_file` 审阅 `test-results/run-76685/` 下全部 9 张 375/1280 PNG 截图，并检索确认 `src/` 下剩余 7 处 `SheetRoot` 零文本输入框、旧抽屉键盘补偿代码与 CSS 零残留。
- **已知问题**：无阻塞项；记录 2 项中优（透明 `<select>` 补 `text-base`、375px 私信空态占位词折行）与 2 项低优（评论浮层 Tab 焦点循环与 `@`/表情按钮视觉统一、`DESIGN.md §4` 旧键盘补偿文案清理）。
- **需要谁配合**：负责人可按「可合并」推进 V1.4-2 合并与收尾，并在后续里程碑（如 V1.4-3）顺手处理上述 4 项非阻塞打磨与文档同步。
