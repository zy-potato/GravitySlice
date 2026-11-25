# 设计审查 · V1.1-2 互动通知界面（R2）

- 审查人：design-reviewer（Opus）｜日期：2026-11-25｜依据：`docs/DESIGN.md` §0–§12、`docs/DATA.md` §34.7
- 范围：`/messages` 分段与互动通知（筛选 tablist、六类行、回关、行内快捷回复、空态 / 骨架 / 错误）、免打扰抽屉、底栏 / 侧栏未读徽标、`/plaza/:id?comment=` 楼层直达置顶与高亮、收藏提示文案、「我的 → 找人」
- 实测：本地 `pnpm dev`（5173），自写 Playwright 脚本走真实流程（发帖 → 演示互动 → 徽标 → 通知页 → 快捷回复 → 楼层直达 → 免打扰 → 找人），375×812 WebKit 浅 / 深、1280×800 Chromium 浅 / 深；截图在 `scratchpad/review/`。`impeccable detect`（源码 + 运行页）0 条。

## 结论：通过（可合并）

没有高（阻塞）问题。主流程走得通，内容没有遮挡或溢出到看不见（筛选条超宽时可以横向滚动，见 M-2），所有可点目标实测 ≥ 44px（「回复」/「收起」26×20 + 伪元素 = 50×44；回关胶囊 32 + 伪元素 = 44；头像 44；筛选 / 分段 44），浅 / 深色对比度都在令牌表范围内，没有触犯 DESIGN §9 禁止项。去掉 Logo 也不像 AI 模板：整页都是中性色，强调色只出现在「发起」和输入后的「发送」，徽标用中性实底，下划线筛选和广场三流切换是同一套外观。

## 阻塞问题（高）

无。

## 遗留小项

### 中

- **M-1 评论 / 回复通知看不出是哪篇帖子**：`NotificationRow.tsx:227-254`。评论、回复行只显示评论原文，判断「哪篇」全靠右侧 44 缩略图；纯文字帖的缩略图都是同一个「≡」图标（`PostThumb`，`:133`），作者有两篇以上文字帖时就分不清。同一个图标在列表里连排三次，也是整页最像模板的地方。改法：文字帖缩略图改成正文前两个字（与广场 TextCover 一个思路），不增加行高：
  ```tsx
  {post.cover ? (
    <PostPicture image={post.cover} alt="" />
  ) : (
    <span className="px-1 text-center text-xs leading-4 font-medium text-text line-clamp-2 break-all">
      {post.excerpt.slice(0, 4)}
    </span>
  )}
  ```
- **M-2 筛选条在 375 宽出现未读徽标后超宽 15px，且没有滚动提示**：`NotificationsPanel.tsx:405/427`。实测 scrollWidth 390 / clientWidth 375：在「全部」时最右的「新增关注 n」会被裁掉一截，又没有滚动条和渐隐，看不出还能往右滑。改法（二选一）：每项 `px-2` → `px-1.5`，容器 `px-2` → `px-1`（四项加徽标刚好放下）；或者在当前项不是「全部」时不给「全部」显示徽标（它的数和底栏徽标重复）。
- **M-3 筛选项的键盘焦点环上下被裁掉**：`NotificationsPanel.tsx:405`。容器设了 `overflow-x-auto`，纵向也会跟着裁切；`focus-ring` 带 2px 偏移，实测（m-03）只剩左右两条竖线。改法：给筛选按钮换成内描边。
  ```tsx
  'focus-ring-inset relative flex h-11 flex-auto shrink-0 …'   // 替换 'focus-ring relative …'
  ```

### 低

- L-1 「免打扰」按钮在没有开任何一类时也用划线铃 `BellOff`，新用户会以为已经处于免打扰状态：`MessagesPage.tsx:100`。建议 `muted > 0 ? BellOff : Bell`。
- L-2 免打扰的开关只念「评论与回复，开关，开」，开代表的是「免打扰」还是「接收」要靠抽屉标题去推：`NotificationSettingsSheet.tsx:90`。建议 `SwitchRow` 给 `hint="开了不提醒、不算红点"`，或者把 label 改成「评论与回复 免打扰」。
- L-3 一个开关还在保存时去拨另一个，会被 `if (saving) return` 静默吞掉，界面没有任何反应：`NotificationSettingsSheet.tsx:53`。建议按分组分别排队，或者在保存期间给其他行加 `aria-disabled`。
- L-4 楼层高亮（`-mx-2`）比正文栏左右各多出 8px，在 375 宽下右边离屏幕边只剩 8px，和上方输入框的边缘对不齐：`PostComments.tsx:116`。建议只给目标行加 `mx-0 px-2` 的高亮版本，或者接受现状。
- L-5 「找人」报错时，危险色焦点环和 1.5px 内描边叠成两道红圈，显得偏重：`FindBySliceId.tsx:81`（快捷回复输入框 `NotificationRow.tsx:416` 同理）。报错时保留内描边就够了，聚焦环可以改回 `--line-strong`。
- L-6 聚合通知的叠放头像里，后面那枚被前面那枚挡掉大半，只露出一块不完整的几何形，看着像碎片：`NotificationRow.tsx:103-111`。可以把错位加大到 12px（`top-0 right-0` → 容器 48 宽），或者给后面那枚加 `opacity-70`。
- L-7 本轮没有实测平板 768 宽图标栏的徽标叠放（代码与手机同一个 `overlay`），收尾全量截图时请顺带看一眼。
