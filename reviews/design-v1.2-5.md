# design-v1.2-5 · 一期内置几何表情 `[gs:xxx]`（R2）

日期：2026-11-28｜审查员：design-reviewer｜范围：`public/emoji/gs-emoji.svg`、`GsEmoji*`、`useGsEmojiPicker`、私信 / 评论 / 接头 / 发帖 / 编辑与卡片、信号一句话接入点

## 结论：APPROVE（可合并）｜高 0 · 中 3 · 低 6

我自己截的图（5180 端口，local 模式）放在 scratchpad，没有存进仓库：16/20/24px 图形表（浅 / 深）、4 档字号行内对齐与单行截断、1280 深色（附近、发帖选择器、详情 + 评论选择器、键盘插入 + Esc），以及 375 WebKit 浅 / 深（发帖抽屉、超字数提示）。`impeccable detect` 对本轮文件 0 条。

通过项：
- 16 个图形和切片图标是同一套笔触（1.5 线宽、圆端、无填充），视觉重心大致一致，看不出 AI 模板味，也没有仿彩色 emoji。
- 深色下对比与正文同色，强调色只出现在「引力」的卫星点，符合 §17.1。
- 行内 `1.25em` + 负外边距：13/15/17/22 四档都不撑高行，基线对齐正常。`truncate` 单行截断能正确出省略号。
- 网格每格 44×44，焦点环可见。方向键漫游、键盘打开时焦点进第一格、Esc 还焦点给按钮都实测通过。
- 超字数播报一次，减弱动效下由全局规则降级。
- 纯文本出口用 `[咖啡]`，和常见聊天产品的习惯一致，读起来得体。

## 阻塞问题

无。

## 中

1. **「击掌」图形读不出来**｜`public/emoji/gs-emoji.svg:57-63`
   - 问题：两枚斜放的胶囊加外侧短线，16/20px 下像「肺」「豆子」「ఊ」，48px 的纯文字封面上也一样。触屏用户插入前看不到名字（见低 1），只能靠图形猜。
   - 改法：改画成两只竖直、镜像的手掌，掌心带指缝，拇指朝外，指尖在中线相抵，上方保留三道迸线。我渲染了一版，至少能读成「两只手」，可以作为起点再调：
     ```xml
     <path d="M11.25 21V8.5a1 1 0 0 0-2 0V7a1 1 0 0 0-2 0v1a1 1 0 0 0-2 0v13"/>
     <path d="M5.25 15 3.5 13.25a1 1 0 0 0-1.5 1.25L5.25 19"/>
     <path d="M12.75 21V8.5a1 1 0 0 1 2 0V7a1 1 0 0 1 2 0v1a1 1 0 0 1 2 0v13"/>
     <path d="M18.75 15l1.75-1.75a1 1 0 0 1 1.5 1.25L18.75 19"/>
     <path d="M12 2v2.5"/><path d="M8.5 2.75l1 1.5"/><path d="M15.5 2.75l-1 1.5"/>
     ```
   - 「在路上」（S 形路径）在 16px 下也容易读成字母 S。可以把起点圆点改成空心环加实心点（定位针意象），再观察一轮。

2. **电脑宽度下评论输入框被挤到约 114px**｜`src/app/plaza/CommentComposer.tsx:133-135`
   - 问题：右栏约 320px，`@` 44 + 表情 44 + 发送约 62 + 3 个间距 + 内边距，剩给输入框的宽度一行只能放约 7 个汉字。「明天也来[gs:ok]」要折成两行。手机宽度下约 170px，可以接受。
   - 改法：≥1024 时把 `@` 和表情放到输入框下方的工具行，输入框独占整行：
     ```tsx
     <form onSubmit={submit} className="flex flex-wrap items-end gap-2 lg:gap-y-1">
       <div className="contents lg:order-2 lg:flex lg:flex-1 lg:gap-2">{mentionTrigger}{emoji.button}</div>
       <textarea … className="… min-w-0 flex-1 lg:order-1 lg:basis-full" />
       {/* 发送按钮 lg:order-3，与工具行同一行靠右 */}
     </form>
     ```
     或者更简单：≥1024 时隐藏 `@` 触发（右栏已有 @ 补全）。二选一即可。

3. **面板底边被抽屉底栏盖掉 2–4px**｜`src/components/GsEmojiPicker.tsx:36,73`（发帖 375/1280、编辑抽屉同样）
   - 原因：`scrollIntoView({block:'nearest'})` 在挂载那一帧量尺寸，这时 `state-in` 的 `scale(0.96)` 还没结束，面板量出来短了约 9px，滚动不够，底部描边和内边距压在底栏线下。
   - 改法：面板加滚动外边距，同时让滚动等入场结束：
     ```tsx
     className="state-in w-fit scroll-mb-3 rounded-card border border-line bg-surface p-1.5"
     // effect 里：
     requestAnimationFrame(() => root.current?.scrollIntoView({ block: 'nearest' }))
     ```
     只加 `scroll-mb-3` 就够用（scrollIntoView 会算上 scroll-margin）。

## 遗留小项（低）

- 低 1｜`GsEmojiPicker.tsx:79`｜触屏时没有悬停，名字只闪一下。点格子插入后，顶行改成显示「已插入：击掌」，约 1.5s 后回到默认文案，让触屏用户也能认识表情名。
- 低 2｜`GsEmojiPicker.tsx:73,77`｜出现超字数提示时，`w-fit` 面板会被长文案撑宽（375 实测约宽 30px），网格整体左跳。提示行加 `w-0 min-w-full truncate`，文案缩短为「放不下了，最多 N 字」。
- 低 3｜`useGsEmojiPicker.tsx:90`｜按钮读屏名「表情」不是动词，按规范改为「插入表情」。
- 低 4｜`NotificationRow.tsx:147`｜缩略字截前 4 个字，会把「[饭搭子]」截成「[饭搭子」。先对 `gsEmojiToPlain` 的结果按短码边界截，或者直接去掉方括号再截。
- 低 5｜`MeetComposer.tsx`｜接头消息上限 40 字，一个短码按原文算 9–13 字，剩余字数会一下掉十几，用户可能困惑。这是契约口径，不改实现。建议把提示文案写成「表情按 1 个短码计」，或在 V1.2-6 二期改为按 1 字计。
- 低 6｜首包「原文闪一下」：附近 / 右栏第一次遇到短码时会先显示 `[gs:coffee]` 再换成图形，长句可能因此换行、行高跳变。信号抽屉没有选择器，这种情况很少见，可以接受。想消除的话，在首屏空闲时 `requestIdleCallback(() => import('@/components/gsEmojiChunk'))` 预取，不占首包预算。
- 附：输入框里显示的是英文短码 `[gs:highfive]`，这是「存储即原文」契约下的取舍，不算问题。二期如果做富文本输入，再考虑显示成图形。
