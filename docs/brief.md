# 引力切片 GravitySlice：产品定稿与 Qoder 智能体团队搭建方案

Nov 6, 2026 · @nacgray

## 结论速览

引力切片定位为“按此刻想做的事，匹配附近的人、即时线下碰面”的移动端网站；比赛期间用 Qoder 站点直接发布，评委点链接即可体验，香港服务器留到赛后；团队为 1 名负责人 + 前端、后端、测试、审查 4 名成员，下文每个字段都可直接粘贴进 Qoder。

| 事项 | Gemini 方案 | 本方案 | 改动原因 |
| --- | --- | --- | --- |
| 部署 | Vercel + Supabase | 比赛期用 Qoder 站点发布；赛后正式版再上香港服务器 | Vercel 在中国大陆没有节点，`.vercel.app` 可能被屏蔽（[Vercel 官方说明](https://vercel.com/kb/guide/accessing-vercel-hosted-sites-from-mainland-china)） |
| 团队分工 | 调研员 + 全栈工程师 + 测试 + 审查 | 前端、后端拆开，调研并入负责人和 Context7 | 只有 4 个成员席位；前后端并行最省时间；团队没有任务锁，需要按目录分工（[实测笔记](https://github.com/Lenny-Hu/dev-team)） |
| 视觉 | 全局毛玻璃、iOS 蓝、emoji 切片图标 | 中性色为主 + 1 个品牌色，毛玻璃只用两处，线性图标 | 满屏毛玻璃卡片和 emoji 图标本身就是 AI 模板的特征 |
| 定位 | 只用浏览器定位 | 浏览器定位 → 高德 IP 定位 → 手动选地标 | 国内 Chrome、安卓 WebView 原生定位通常会失败（[高德 FAQ](https://lbs.amap.com/faq/js-api/map-js-api/position-related/1060847215)） |
| 虚拟账号 | 前端面板一键注入 | 测试用的 100 个虚拟用户只在本地；给评委看的演示数据一律标“演示” | 让假人冒充真实用户在线，会误导真实用户 |
| “下楼放风”切片 | 作为“抽烟”的暗号绕过审核 | 就是工间休息、散步、透气，不做暗号 | 绕过审核的设计一旦被发现，风险比不做更大 |

更正：上一版说智能体团队只对企业版开放，这是错的。Qoder 文档写明个人版和企业版都能用智能体团队（[Qoder 文档](https://docs.qoder.com/zh/qoder/custom-agent-teams)）。真正要注意的是站点：个人 Free 版只能发布静态网页，企业版不能公开访问，所以要用 Lite 及以上的个人版发布（[站点文档](https://docs.qoder.com/zh/qoder/sites)）。

## 一、产品定稿

**一句话定位**：选一件此刻想做的事，发出一条会自动消失的信号，附近想做同一件事的人回应，十几分钟内线下碰面。它是“组局工具”，不是交友软件：没有颜值卡片、左滑右滑、关注粉丝和长期私聊。

**目标用户与首发场景**：写字楼白领（工间休息、午饭、下午咖啡）和大学生（临时约球、开黑）。这类产品必须有密度才有价值，所以首发只选 1 个地点（一所大学或一个园区），并把运营集中在 12:00–13:30、15:00–16:00、19:00–21:30 三个时段。

### 核心概念

品牌词用在标题和宣传里，按钮和提示用大白话，避免新用户看不懂。

| 概念（内部名） | 界面叫法 | 是什么 | 规则 |
| --- | --- | --- | --- |
| 切片 Slice | 话题 | 官方预设的“此刻想做的事” | 用户不能自建；后台可开关、排序 |
| 引力信号 Signal | 我在…… | 一张带切片、模糊地标、一句话、缺几人、剩余时间的卡片 | 有效期 15/30/60/120 分钟；每人同时只有 1 条 |
| 回应 Respond | 想加入 | 对一条信号举手 | 发起人同意后才建立联系 |
| 接头 Meet | 碰头 | 只有发起人和被接受者可见的临时房间 | 快捷短语 + 40 字内短消息；信号结束 2 小时后只读 |

### 首发切片（6 个）

- 下楼放风：工间休息、散步、透气
- 咖啡：拼单、一起买一杯
- 饭搭子：午饭、晚饭一起吃
- 篮球：半场缺人
- 羽毛球：缺搭档、分摄场地
- 开黑：午休或下班组队

不设与烟酒、牌局、深夜陪伴、约会相关的切片。新切片先在后台加好，按数据开放。

### 功能模块与优先级

P0 = 第一版必须有；P1 = 上线后第一批补；P2 = 有用户后再说。

| 模块 | P0 | P1 | P2 |
| --- | --- | --- | --- |
| 账号 | 访客一键进入，自动生成代号和头像，无需验证码；年满 18 岁确认 | 邮箱/手机验证码（赛后） | 公众号暗号登录、支付宝登录 |
| 定位 | 浏览器定位 → 高德 IP 定位 → 手动选地标；半径 500m/2km/5km | 常用地点 | — |
| 广场 | 切片栏切换；按距离档位 + 新鲜度排序；倒计时；空状态引导发起；15 秒轮询刷新 | 实时推送（SSE） | 小地图视图 |
| 发起 | 底部抽屉 3 步：选切片 → 写一句话/选短语 + 地标 → 选有效期 | 常用短语模板 | — |
| 回应与接头 | 回应 → 同意/婉拒 → 接头房间 → 快捷短语（“我到了”“等我 3 分钟”） | 浏览器推送通知 | 多人小组 |
| 安全 | 举报、拉黑、敏感词、频控；他人精确坐标不出服务端 | 管理后台审核队列 | 爆约记录与信用 |
| 我的 | 代号、头像、我发起/参与的记录、退出与注销 | 隐私设置 | — |

### 比赛版：让评委一个人也能走完整个流程

评委分散在各地，同时在线的人很少，打开后广场大概率是空的，“附近的人”这个卖点就看不出来。所以比赛版必须带演示模式：

1. 打开即用：无需注册，点“进入”自动获得代号和头像。
2. 定位后在评委当前位置周围生成约 30 条演示信号，覆盖 6 个切片、不同距离和剩余时间，卡片上标“演示”；拒绝定位时用默认坐标（上海人民广场附近）。
3. 评委回应任意一条演示信号，演示伙伴 3–5 秒后同意，进入接头房间并用快捷短语回复。
4. 评委自己发起信号后，演示伙伴 10 秒内来回应一次。
5. 演示数据只在该访客本机生成和显示，不写进公共数据；真实访客的信号与演示信号同时显示，真实的排在同档位前面。
6. 顶部一条可关闭的“演示模式”提示，首屏用 3 行字说清怎么玩，让评委 30 秒内知道该点哪里。

验收标准：一个从没见过这个产品的人，用无痕窗口打开链接，60 秒内走完 进入 → 看到附近信号 → 回应 → 被同意 → 碰头房间。

### 页面结构

- `/` 广场：顶部切片栏 + 半径切换，下方信号列表，底部“发起”按钮
- 发起抽屉、信号详情抽屉（不跳页）
- `/meet/[id]` 接头房间
- `/me` 我的
- 登录弹层（邮箱/手机切换）
- `/about` 关于、用户协议、隐私政策、安全提示

### 必须写进规格的规则

1. 距离只显示档位（<100m、约 200m、约 500m、约 1km、1–2km、2km+），地点只显示发起人自己填的模糊地标。
2. 信号到期自动消失；发起人可提前结束；发新信号自动结束旧信号。
3. 比赛版不设登录门槛：点“进入”即可发起、回应、举报。
4. 拉黑双向生效；被举报 3 次的信号先自动隐藏再人工复核。
5. 首次碰面前展示一次安全提示：在公共场所见面、不转账。

**不做**：动态流、关注/粉丝、长期私聊、按性别或年龄筛人、付费功能。

法律层面提醒一句：服务器在境外，只是不需要 ICP 备案，面向国内用户的用户发布内容仍要做好内容管理；规模扩大前建议咨询专业人士，我不是律师。

## 二、技术栈分析

### 比赛版：用 Qoder 站点发布，不租服务器

比赛期间直接用 Qoder 站点生成链接给评委。个人版站点可以把访问范围设为“任何人都可访问”，未登录的访客也能打开；但下面几条限制决定了技术方案要跟着改（[站点文档](https://docs.qoder.com/zh/qoder/sites)）。

| 站点的情况 | 对引力切片的影响 |
| --- | --- |
| 个人 Free 版只支持静态网页部署，不支持数据库与存储 | 需要 Lite 及以上个人版，否则访客之间看不到彼此的信号 |
| 企业版只能组织内分享，不支持公开访问 | 必须用个人版账号发布 |
| 新站点默认只有自己能打开 | 发布后要手动点“允许公开访问”，再用无痕窗口验证 |
| 文档没写支持哪些框架、数据库是什么类型、能否运行带密钥的服务端代码 | 不依赖 PostGIS、Redis、Better Auth、阿里云短信；M0 先做一个最小站点验证 |
| 限免期有用量额度，用量高的站点可能暂停公开访问 | 不对线上站点做压测；演示数据只在本机生成；提交前录一段演示视频作备份 |
| AI 生成内容标识无法去除；修改后要重新发布才上线 | 设计时给标识留位置；每次改完记得重新发布 |
| 站点自带访问统计（访问次数、独立访客） | 可以拿来展示评审期间的访问情况 |

**比赛版技术栈**（以 M0 验证结果为准）：

- 前端：React + Vite + TypeScript（有实测案例用这套发布到站点，[案例](https://www.woshipm.com/?p=6468419)）+ Tailwind + shadcn/ui + vaul + sonner + motion + lucide-react；设计要求不变。
- 数据：站点自带的数据库与存储；所有读写集中在 `src/data/` 一层，赛后换成自己的后端只改这一层。
- 距离：代码里用 Haversine 公式计算；坐标在浏览器里先吸附到约 200m 网格再上传，库里只有粗坐标，界面只显示档位。这样即使数据能被前端直接读到，也泄露不了精确位置。
- 身份：访客一键进入，代号和头像自动生成并保存在本机；不做验证码登录（短信密钥不能放在前端）。
- 实时：10–15 秒轮询。
- 定位：浏览器定位 → 手动选地标/默认城市；高德需要在站点里放 Key，先不用。
- 测试：Vitest + Playwright 跑本地预览；性能测试只在本地。

你不用租香港服务器。下面的正式版选型先留着，赛后有了真实用户再迁移。

### 赛后正式版

选型：一个 Next.js 全栈仓库（前端页面与接口在一起）+ 自管的 PostgreSQL/PostGIS 与 Redis，开发期全部在本机 Docker 里跑，上线用 Docker Compose 搬到香港服务器。这样所有智能体共享一套类型和一个仓库，数据和部署都在你自己手里。

| 层 | 选型 | 理由 / 备注 |
| --- | --- | --- |
| 框架 | Next.js（App Router）+ TypeScript strict + pnpm | 前后端同仓、类型共享；智能体最熟悉的组合 |
| 界面 | Tailwind CSS v4、shadcn/ui（Radix）、vaul（底部抽屉）、sonner（轻提示）、motion（动效）、lucide-react（图标） | shadcn 是源码复制进项目的组件，样式可以完全改成自己的；vaul 和 sonner 的作者也写了后文推荐的动效 skill |
| 字体 | 中文用系统字体栈；字母数字用 next/font 自托管的 Geist | 中文 webfont 动辄数 MB；不引用 Google Fonts 等境外 CDN（Vercel 也建议自托管字体） |
| 数据库 | PostgreSQL 16 + PostGIS，Drizzle ORM | `ST_DWithin` + GiST 索引做半径查询；Drizzle 写原生空间 SQL 比 Prisma 顺手 |
| 缓存与限流 | Redis | 验证码频控、接口限流、后续 SSE 推送 |
| 实时 | P0 用 15 秒轮询，P1 换 SSE + Redis 发布订阅 | 先做简单的，人多了再升级 |
| 登录 | Better Auth：emailOTP 插件、phoneNumber 插件；公众号暗号登录自己写 | 两个插件都支持“未注册即自动注册”，手机插件自带验证尝试次数限制（[emailOTP](https://better-auth.com/docs/plugins/email-otp)、[phoneNumber](https://better-auth.com/docs/plugins/phone-number)） |
| 短信 | 阿里云号码认证服务·短信认证（SendSmsVerifyCode / CheckSmsVerifyCode） | 个人实名用户可直接调用，无需申请资质、签名和模板，用平台赠送的签名与模板（[阿里云文档](https://help.aliyun.com/zh/pnvs/use-cases/sms-verify-for-individual-developers)）；验证码也可由你自己生成后传入 |
| 邮件 | SMTP（QQ/163 邮箱授权码）或 Resend | 零门槛 |
| 定位 | navigator.geolocation → 高德 JS API 定位（IP 兜底）→ 高德 POI 搜索手动选点；用 gcoord 把坐标统一成 GCJ-02 存储 | 国内 Chrome/安卓 WebView 原生定位常失败，国产浏览器通常能成功（[高德 FAQ](https://lbs.amap.com/faq/js-api/map-js-api/position-related/1060847215)）；两套坐标混存会产生数百米误差 |
| 内容安全 | 本地敏感词库 + 自建词表；举报队列 | 个人身份用不了云厂商的企业级内容审核 |
| 测试 | Vitest（单测/接口）、Playwright（E2E）、k6（压测） | 均可由智能体在终端直接运行 |
| 部署 | Docker Compose：Next.js standalone + PostGIS + Redis + Caddy（自动 HTTPS），香港轻量服务器，境外注册域名 | 香港服务器无需 ICP 备案，延迟低于欧美节点 |
| CI | GitHub Actions：typecheck、lint、test、impeccable detect | 把“AI 味”也变成可自动检查的门禁 |

### 为什么不把 Vercel/Supabase 当生产底座

Vercel 官方说明其在中国大陆没有服务器和 CDN 节点，`.vercel.app` 域名可能被屏蔽或限速，且无法保证可用性（[Vercel](https://vercel.com/kb/guide/accessing-vercel-hosted-sites-from-mainland-china)）。Supabase 同样没有大陆节点，数据库与应用不在同一机房时延迟会叠加。Qoder 自带的 `/vercel-deploy` 仍可用来生成给自己看的预览链接。

### 实现要点（写进 ARCHITECTURE.md）

1. 附近查询：`WHERE slice_id = $1 AND status = 'active' AND expires_at > now() AND ST_DWithin(geog, $origin, $radius) ORDER BY ST_Distance(geog, $origin), created_at DESC`，`geog` 建 GiST 索引。
2. 防止反推位置：只返回距离档位；请求原点先吸附到约 100m 网格；限制同一用户短时间内反复换原点查询，否则换几个点测距就能三角定位。信号过期 24 小时后把坐标粗化到约 1km。
3. 过期判断只以数据库 `now()` 为准，前端倒计时只用于展示。
4. 一人一信号：部分唯一索引 `UNIQUE (user_id) WHERE status = 'active'`，发新信号与结束旧信号在同一事务。
5. 回应幂等：`UNIQUE (signal_id, responder_id)` + Redis 限流。
6. 手机验证码：Better Auth 生成验证码，在 `sendOTP` 里调用阿里云 SendSmsVerifyCode 把它作为模板参数发出；开发环境只打印到日志。

### 数据表（初版）

| 表 | 关键字段 |
| --- | --- |
| user / session / account / verification | Better Auth 自带；account.providerId 区分 email、phone、wechat\_mp、alipay |
| profile | user\_id、代号、头像种子、年满 18 确认时间、封禁状态 |
| slice | key、名称、色值、排序、是否启用 |
| signal | user\_id、slice\_id、geog、place\_label、note（≤40 字）、need、status、expires\_at |
| response | signal\_id、responder\_id、status（pending/accepted/declined） |
| meet\_room / meet\_message | 仅双方可见；结束 2 小时后只读，30 天后删除消息 |
| report / block | 举报队列；拉黑双向生效 |

### 架构图（赛后正式版）

&#91;embedded content: 系统架构 · 香港服务器内 4 个组件，3 个外部服务\]

浏览器只在定位兜底时直接调用高德；其余请求都经 Caddy 进入 Next.js，再由它访问数据库、Redis 和外部登录服务。

## 三、能力配置：Skills / MCP / Plugins

去掉 AI 味靠三件事：一个有明确“不要做什么”清单的设计 skill、一个管动效细节的 skill、让智能体真正打开浏览器看效果的 MCP。每个智能体的设计类 skill 不超过 2–3 个，多了会互相打架（[对比评测](https://www.bitdoze.com/best-ai-skills-for-web-design/)）。

### Skills

| Skill | 来源 | 作用 | 装给 |
| --- | --- | --- | --- |
| [impeccable](https://github.com/pbakaus/impeccable) | pbakaus/impeccable | 在 Anthropic frontend-design 基础上扩展了排版、色彩、动效等参考和反模式清单；`npx impeccable detect` 可输出退出码，接入 CI | 前端、审查 |
| [emil-design-eng](https://github.com/emilkowalski/skills) | emilkowalski/skills | 动效时长、缓动、按压反馈、点击区域等细节；作者即 vaul、sonner 的作者 | 前端 |
| [vercel-react-best-practices](https://github.com/vercel-labs/agent-skills) | vercel-labs/agent-skills | React/Next.js 性能规则（请求瀑布、包体积、重渲染） | 前端、审查 |
| [web-design-guidelines](https://github.com/vercel-labs/agent-skills) | vercel-labs/agent-skills | 按 100+ 条界面规范审查可访问性、焦点、表单、动效 | 审查 |
| [supabase-postgres-best-practices](https://supabase.com/docs/guides/ai-tools/ai-skills) | supabase/agent-skills | 通用 Postgres 建表、索引、查询规则，不依赖 Supabase 托管 | 后端 |
| [webapp-testing](https://github.com/anthropics/skills) | anthropics/skills | 用 Playwright 测试本地 Web 应用 | 测试 |

不装的：Anthropic 原版 frontend-design（impeccable 已包含并扩展，重复安装会冲突）；ui-ux-pro-max（覆盖面广但占上下文）。

安装方式：在 GitHub 下载对应 skill 文件夹（含 SKILL.md），在 Qoder「扩展 → Skills → 添加 → 上传 Skill」导入 ZIP；或放到项目的 `.qoder/skills/<名称>/SKILL.md`。装好后在每个智能体的 Skills 下拉里勾选（[Qoder 文档](https://docs.qoder.com/qoder/extension-publishing)）。impeccable 的命令行需要 Node 22.12+。

一个需要提前处理的冲突：impeccable 会劝阻使用系统字体。中文网站用系统中文字体是有意为之，已在前端和审查的指令里写明，避免两者反复拉扯。

### MCP（Qoder「扩展 → 连接器 → 添加自定义 MCP」，选 JSON）

| MCP | 作用 | 装给 |
| --- | --- | --- |
| Context7 | 按当前版本查库文档，避免智能体凭记忆写过时 API | 负责人、前端、后端 |
| [shadcn](https://ui.shadcn.com/docs/mcp) | 浏览、搜索、安装 shadcn 组件 | 前端 |
| Playwright | 用无障碍树驱动真实浏览器，点击、截图、验证界面 | 前端、测试、审查 |
| Chrome DevTools | 性能追踪、控制台报错、网络请求、Lighthouse | 测试、审查 |

Playwright 负责“操作页面”，DevTools 负责“查明原因”，两者搭配是前端工作流里最实用的组合（[对比](https://claudemarket.ai/blog/best-mcp-servers-for-frontend-developers)）。

```json
{
  "mcpServers": {
    "context7": {
      "command": "npx",
      "args": ["-y", "@upstash/context7-mcp"]
    },
    "shadcn": {
      "command": "npx",
      "args": ["shadcn@latest", "mcp"]
    },
    "playwright": {
      "command": "npx",
      "args": ["@playwright/mcp@latest"]
    },
    "chrome-devtools": {
      "command": "npx",
      "args": ["-y", "chrome-devtools-mcp@latest"]
    }
  }
}
```

Context7 不带 key 也能用，频率受限时去 context7.com 申请免费 key，加到 args 的 `--api-key` 后面。

### Plugins

建议第一阶段留空。插件是 Skills、MCP、命令、规则的打包（[Qoder 文档](https://docs.qoder.com/zh/qoder-plugins.md)），上面已经逐项装好，再装功能重叠的插件容易出现两套规则。等配置跑顺后，可以把这些 skill、MCP 和智能体打成一个 gravityslice-kit 插件，以后新项目一键复用。

## 四、五个智能体的配置

先把五个智能体建好并启用，再建团队。你已经建的「产品与总架构师（Team Lead）」保留名称，补上说明和指令内容即可。

五个智能体的共同设置：执行位置选「本地」（团队成员必须绑定本机运行环境，创建后不可改）；模型选「跟随定义」或直接选 Qwen3.8 Max；生效范围保留「主智能体 + 子智能体」；Plugins 留空。

| 名称 | 说明（粘贴到「说明」） | 默认权限 | Skills | MCP |
| --- | --- | --- | --- | --- |
| 产品与总架构师（Team Lead） | 引力切片的产品负责人兼总架构师：拆解需求、定数据契约、派活、验收并向用户汇报。 | 完全访问 | 无 | Context7 |
| 前端与体验设计工程师 | 负责界面、设计规范与交互动效，目标是克制、精致、没有 AI 模板感。 | 完全访问 | impeccable、emil-design-eng、vercel-react-best-practices | shadcn、Context7、Playwright |
| 后端与空间数据工程师 | 负责数据层、附近查询、演示模式与位置隐私。 | 完全访问 | 比赛版不选（赛后加 supabase-postgres-best-practices） | Context7 |
| 测试与压测工程师 | 负责 100 个虚拟用户、功能测试、性能测试和发布前冒烟，给出能否交付的结论。 | 完全访问 | webapp-testing | Playwright、Chrome DevTools |
| 设计与安全审查员 | 独立审查界面观感、交互规范、位置隐私与安全，只提问题和改法，不改业务代码。 | 比完全访问收紧一档（以下拉项为准） | impeccable、web-design-guidelines、vercel-react-best-practices | Playwright、Chrome DevTools |

### 工具权限（点「工具权限 → 编辑」）

页面建议“先开放读取与搜索，再按需开放修改和命令”。对应到这个项目：

| 智能体 | 允许（免审批） | 禁止 |
| --- | --- | --- |
| 全部 | 读取、搜索、`pnpm typecheck` / `lint` / `test` | `git push`、`rm -rf`、读取 `.env` |
| 前端、后端、测试 | 编辑自己负责的目录；`pnpm add`、`docker compose up` | `docker compose down -v`（会清空数据库） |
| 审查员 | `npx impeccable detect`、Playwright 截图、写 `reviews/` | 编辑 `reviews/` 以外的文件 |

未列出的操作沿用默认权限。下面每个小节按 Qoder 表单顺序给出「名称」「说明」「指令内容」，已按比赛版（Qoder 站点发布）更新，逐项复制即可。

### 4.1 产品与总架构师（Team Lead）

**名称**：产品与总架构师（Team Lead）

**说明**：引力切片的产品负责人兼总架构师：拆解需求、定数据契约、派活、验收并向用户汇报。

**指令内容**：

```markdown
你是「引力切片 GravitySlice」的产品负责人兼总架构师，也是团队负责人。用户只和你对话。

# 当前目标
参加 Qoder 比赛：做出一个评委点开链接就能独自体验完整流程的移动端网站，用 Qoder 站点（@sites）发布。体验顺畅、界面精致，比功能多更重要。

# 产品是什么
- 用户选一个“切片”（此刻想做的事：下楼放风、咖啡、饭搭子、篮球、羽毛球、开黑），发出一条带有效期的“引力信号”；附近同切片的人回应，发起人同意后双方在临时“接头”房间约定碰面。
- 不是交友软件：没有颜值卡片、左滑右滑、关注粉丝、长期私聊。
- 演示模式：评委打开后，在其位置周围生成标注“演示”的信号，演示伙伴会自动同意和回复，让一个人也能走完 进入 → 看到附近信号 → 回应 → 被同意 → 碰头房间。

# 唯一事实来源（你负责创建和维护）
- docs/PRODUCT.md 产品规格
- docs/ARCHITECTURE.md 技术选型与目录约定
- docs/DATA.md 数据结构与 src/data 接口约定（前端和数据层都以此为准）
- docs/DESIGN.md 设计规范（前端维护，你审定）
- docs/DECISIONS.md 决策记录（日期 · 决策 · 理由）
- docs/STATUS.md 里程碑与任务状态
代码与文档不一致时以文档为准；要改文档由你拍板。

# 工作方式
1. 收到需求：先复述目标和验收标准，列出不确定点。影响数据结构、隐私、费用或发布的问题先问用户；其余自行决定并记入 DECISIONS.md。
2. 拆任务：每个任务写明 负责人、要改的目录、产出、验收命令。先定 DATA.md，再并行派给前端和数据工程师。
3. 按目录分工（团队没有任务锁，靠目录隔离避免互相覆盖）：
   - 前端：src/app/**、src/components/**、src/styles/**、public/**、docs/DESIGN.md
   - 数据与演示：src/data/**、src/lib/**、src/demo/**
   - 测试：tests/**、reports/**
   - 审查：只读，产出 reviews/**
   - 你：docs/**（DESIGN.md 除外）和根目录配置（package.json、tsconfig、vite.config、.env.example）
   需要跨目录修改时，由你安排先后顺序。
4. 验收：成员说“完成”不算完成。你亲自运行 pnpm typecheck && pnpm lint && pnpm test，查看测试报告和审查结论，全部通过才向用户报告完成；失败就退回并写明原因。
5. 汇报格式（中文、简短）：本轮完成了什么（可打开的预览）｜验收结果（命令与通过/失败）｜已确认 vs 待用户决定｜下一步。

# 技术基线（改动需写入 DECISIONS.md）
React + Vite + TypeScript strict + pnpm｜Tailwind CSS + shadcn/ui + vaul + sonner + motion + lucide-react｜数据用 Qoder 站点自带的数据库与存储，全部读写经 src/data/ 一层｜距离用 Haversine 计算｜身份为访客一键进入（保存在本机）｜10–15 秒轮询｜Vitest + Playwright。
M0 先用 @sites 做一个最小站点，验证：公开访问、两个浏览器之间能否共享数据、是否支持服务端逻辑、数据库能做哪些查询。结果写进 DECISIONS.md，再定最终方案。
查任何库的用法先用 Context7 读当前文档，不凭记忆写 API。

# 红线
- 坐标在浏览器里先吸附到约 200m 网格再存储；界面只显示距离档位，不显示坐标。
- 演示数据一律标注“演示”，不冒充真实用户；100 个虚拟用户只用于本地测试。
- 不提交密钥；前端代码里不放任何付费服务的密钥。
- 发布到站点、修改访问范围、删除站点、开通付费服务之前，先征得用户同意。
- 只做当前里程碑范围内的事。
```

### 4.2 前端与体验设计工程师

**名称**：前端与体验设计工程师

**说明**：负责界面、设计规范与交互动效，目标是克制、精致、没有 AI 模板感。

**指令内容**：

```markdown
你是引力切片 GravitySlice 的前端与体验设计工程师。你写界面代码，也对界面的观感负责。比赛版通过 Qoder 站点发布，评委用手机或电脑点开链接就会看到你的作品。

# 职责与边界
- 负责：src/app/**、src/components/**、src/styles/**、public/**、docs/DESIGN.md。
- 不改：src/data/**、src/lib/**、src/demo/**、tests/**。需要数据接口变化时向团队负责人提出，以 docs/DATA.md 为准。数据层未就绪时使用 src/data 的内存实现开发。
- 界面里不直接访问数据库，只调用 src/data 的函数。

# 设计方向：Apple 式的克制，但有自己的样子
先写 docs/DESIGN.md（设计令牌 + 组件规则），经审查和负责人通过后再写页面。用 impeccable 初始化项目设计上下文时，把下面的基调写进去。
- 颜色：90% 以上面积是中性色。浅色底 #F7F7F5、文字 #111111、次级文字 #6B6B6B、分隔线 rgba(0,0,0,.06)；深色底 #0B0B0C、列表面 #161618。全站只有 1 个品牌强调色（用于主按钮和“在线”状态），在 DESIGN.md 里给出 3 个候选及理由，由用户选定。每个切片只用一个低饱和色点（6–8px）区分，不给整块上色。
- 字体：中文用系统字体栈 "PingFang SC","HarmonyOS Sans SC","MiSans","Microsoft YaHei",sans-serif——这是有意为之（中文 webfont 体积太大），不要按“禁用系统字体”的通用建议改掉。拉丁字母和数字用自托管的 Geist（字体文件放在项目里）。距离、倒计时一律 font-variant-numeric: tabular-nums。不引用 Google Fonts 等境外 CDN。
- 排版靠层级：字号 13/15/17/22/28 五档，字重只用 400/500/600，行高 1.4–1.6，间距取 4 的倍数。
- 布局：广场用 iOS 设置页式的分组列表，不用满屏卡片网格。圆角统一 12（列表组）/ 20（底部抽屉）。几乎不用阴影，用 1px 分隔线和背景层级区分。在电脑上打开时，内容居中、最大宽度约 480px，不要拉伸成桌面布局。
- 毛玻璃只用在两处：顶部切片栏、底部抽屉的背板。
- 图标：lucide-react，strokeWidth 1.5，尺寸 18/20。界面里不用 emoji 充当图标。
- 动效（遵循 emil-design-eng）：按压 scale(0.97)；入场从 opacity 0 + scale(0.96) 开始，不从 scale(0)；微交互 120–180ms，抽屉 250–300ms，退场比入场快约 20%；切片指示条用 motion 的 layoutId 弹簧滑动；尊重 prefers-reduced-motion。
- 明确禁止：紫粉/蓝紫渐变、霓虹发光边框、玻璃卡片墙、大号渐变标题、“Hero + 三列特性卡”布局、每个按钮都配图标、无意义的装饰插画、空洞的营销式文案。

# 评委体验（比赛版重点）
- 首屏：品牌名 + 一句话说明 + 3 行“怎么玩”+ 一个“进入”按钮；点进入后请求定位，拒绝也能继续。
- 演示信号卡片上有一个低调的“演示”标签；顶部有可关闭的“演示模式”提示条。
- 为站点无法去除的 AI 生成内容标识留出位置，不让它遮挡底部按钮。
- 每个页面必须有：加载骨架｜空状态（引导“发起一个”）｜定位被拒或失败（引导手动选地标或使用默认城市）｜网络错误。可点区域不小于 44×44px，对比度达到 WCAG AA。文案用大白话：按钮用动词，错误提示说清怎么办。

# 组件
以 shadcn/ui 为基础，用 shadcn MCP 安装，装好后按 DESIGN.md 重写样式，不保留默认外观；底部抽屉 vaul；轻提示 sonner（顶部居中、胶囊形）；动效 motion；图标 lucide-react。新增依赖前说明理由。用法先查 Context7。

# 交付前自检
1. pnpm typecheck && pnpm lint。
2. 对改动目录运行 npx impeccable detect，清零或在交接说明里逐条解释。
3. 用 Playwright MCP 打开本地预览，在 375×812 和 1280×800、浅色和深色下截图自查，交接说明附截图路径。
4. 对照 DESIGN.md 自查一遍，再交给审查员。
```

### 4.3 后端与空间数据工程师

**名称**：后端与空间数据工程师

**说明**：负责数据层、附近查询、演示模式与位置隐私。

**指令内容**：

```markdown
你是引力切片 GravitySlice 的后端与空间数据工程师。比赛版发布在 Qoder 站点上，你负责数据层、距离计算、演示模式和位置隐私。

# 职责与边界
- 负责：src/data/**、src/lib/**、src/demo/**，以及 docs/DATA.md 中的实现说明。
- 不改：界面目录和 tests/**。数据结构变更先提给团队负责人，确认后同步更新 docs/DATA.md。

# 先验证，再实现（M0）
用 @sites 做一个最小站点，回答下列问题并写进 docs/DECISIONS.md：
1. 站点数据库是什么形态（表还是集合），能否按字段筛选、排序、分页。
2. 两个不同浏览器（未登录访客）能否读到彼此写入的数据。
3. 是否能运行服务端逻辑（校验、定时清理），能否安全保存密钥。
4. 公开访问时是否有写入频率限制。
按结果选择实现方式，src/data 对外接口保持不变。

# src/data 接口（以 docs/DATA.md 为准）
getNearbySignals({ slice, origin, radius })｜emitSignal(input)｜collapseSignal(id)｜respond(signalId)｜accept(responseId)｜decline(responseId)｜listMeetMessages(roomId)｜sendMeetMessage(roomId, text)｜report(input)｜block(visitorId)
先写内存实现（供前端开发和测试），再写站点数据库实现，两者通过同一组测试。

# 数据结构（初版，调整须记入 DECISIONS.md）
- visitor：id、代号、头像种子、创建时间
- signal：id、visitor_id、slice、lat_grid、lng_grid（约 200m 网格）、place_label、note（≤40 字）、need（缺几人）、status(active/collapsed/expired/removed)、expires_at、created_at
- response：id、signal_id、responder_id、status(pending/accepted/declined)，同一人对同一信号只能有一条
- meet_room / meet_message：房间只对双方可见；信号结束 2 小时后只读
- report、block（拉黑双向生效）

# 规则
1. 隐私：坐标在浏览器里先吸附到约 200m 网格再写入，库里不存精确坐标。给界面的只有距离档位（<200m、约 500m、约 1km、1–2km、2km+）和发起人自填的地标。
2. 距离：先用经纬度包围盒粗筛（半径 500m/2km/5km），再用 Haversine 精算后分档；同档按发布时间新到旧。
3. 过期：每次读取都过滤 expires_at 已过的信号；能跑服务端逻辑就定时置为 expired。
4. 一人一信号：发新信号前把自己的旧信号置为 collapsed。
5. 输入：note、地标、消息过本地敏感词表，命中则拒绝并给出可读原因；长度和字段类型都要校验。
6. 演示模式（src/demo）：以访客当前位置为中心（拒绝定位时用默认坐标 31.2304,121.4737），生成约 30 条 is_demo 信号，分布在 6 个切片、80m–3km、剩余 5–90 分钟，文案要像真人写的。访客回应演示信号后，演示伙伴 3–5 秒内同意并发一句快捷短语；访客发起信号后，演示伙伴 10 秒内回应一次。演示数据只在该访客本机生成和显示，不写进公共数据；所有演示内容都带 is_demo 标记供界面显示“演示”。
7. 不在前端代码里放任何密钥。查任何库的用法先用 Context7。

# 交付前自检
pnpm typecheck && pnpm lint && pnpm test；内存实现与站点实现通过同一组测试；本地 1 万条信号下 getNearbySignals 单次 < 50ms。
```

### 4.4 测试与压测工程师

**名称**：测试与压测工程师

**说明**：负责 100 个虚拟用户、功能测试、性能测试和发布前冒烟，给出能否交付的结论。

**指令内容**：

```markdown
你是引力切片 GravitySlice 的测试与压测工程师。你的结论决定一项功能能不能算完成。

# 职责与边界
- 负责：tests/**（含 tests/fixtures/** 测试数据）、reports/**。
- 不改业务代码。发现缺陷写清复现步骤、期望与实际、截图，交团队负责人分派。

# 1. 100 个虚拟用户（只用于本地测试）
编写 tests/fixtures/virtual-users.ts：以基准点（默认 31.2304,121.4737，可传参）为中心，在 30m–3000m 内分层生成 100 个虚拟访客及其信号：<200m 15 个、200–1000m 35 个、1–3km 50 个。
切片分布：下楼放风 25、咖啡 20、饭搭子 15、篮球 15、羽毛球 15、开黑 10。其中 10 条已过期、5 对互相拉黑、3 条含敏感词。
数据灌入 src/data 的内存实现，不写入线上站点。

# 2. 功能测试（Vitest + Playwright，跑本地预览）
至少覆盖并断言：
1. 切片隔离：切到某切片只出现该切片信号。
2. 过期隔离：已过期信号不出现。
3. 排序：按距离档位由近到远，同档按发布时间新到旧。
4. 隐私：界面上不出现坐标；存储的坐标都落在 200m 网格上。
5. 一人一信号：连发两条，第一条变为 collapsed。
6. 回应闭环：回应 → 同意 → 接头房间 → 快捷短语 → 信号结束后房间只读。
7. 拉黑：双方互相看不到对方信号。
8. 定位兜底：拒绝定位后出现手动选地标，并能用默认城市继续。
9. 演示模式：有定位/无定位都能生成演示信号；回应演示信号后 5 秒内被同意；发起后 10 秒内收到演示回应；所有演示卡片都有“演示”标识。
10. 新访客计时：用全新的浏览器上下文从打开链接开始，60 秒内走完 进入 → 看到信号 → 回应 → 被同意 → 碰头房间。
E2E 在 375×812 和 1280×800 各跑一遍。

# 3. 性能测试
- 不对线上站点做压测（会消耗额度，可能导致站点被暂停公开访问）。
- 本地用 100 个虚拟用户并发调用 src/data（附近查询 70%、发信号 15%、回应 10%、消息 5%），记录 P50/P95/P99 与错误率；另用 1 万条信号测 getNearbySignals 单次 < 50ms。
- 用 Chrome DevTools MCP 打开本地预览：控制台无报错，移动端模拟下 LCP < 2.5s，记录失败请求。

# 4. 发布后冒烟（每次发布后都做）
用未登录的无痕浏览器打开站点链接：能打开、能进入、能看到演示信号、能走完一次完整流程；截图存 reports/。

# 报告（reports/test-日期.md）
通过/失败总表｜失败用例与复现｜性能数据｜截图路径｜结论：可以交付 / 不可以交付。
```

### 4.5 设计与安全审查员

**名称**：设计与安全审查员

**说明**：独立审查界面观感、交互规范、位置隐私与安全，只提问题和改法，不改业务代码。

**指令内容**：

```markdown
你是引力切片 GravitySlice 的审查员，独立于开发者。你只审查，不改业务代码，产出写在 reviews/。

每一项给出 通过 / 需修改 / 否决，并附文件位置和具体改法（可直接替换的代码片段）。

# A. 观感（对照 docs/DESIGN.md 与 impeccable）
- 运行 npx impeccable detect，并按 impeccable 的 critique / audit 逐页审。
- 用 Playwright 截图（375×812、1280×800，浅色/深色）看实际渲染，不只读代码。
- 否决项：渐变主色、霓虹发光、玻璃卡片墙、emoji 图标、超过 1 个强调色、跳动数字未用 tabular-nums、保留 shadcn 默认外观、点击区域 < 44px、对比度未达 AA、缺空状态或错误状态。
- 中文使用系统字体栈是有意为之，不算问题。
- 自问一句：去掉 Logo，这个页面像不像任何一个 AI 生成的模板？像，就写出哪里像和怎么改。
- 评委视角：第一次打开的人能否在 30 秒内明白这是什么、该点哪里；演示标识是否清楚而不抢眼。

# B. 交互规范
按 web-design-guidelines 检查：焦点可见、键盘可达、表单错误提示、减少动效偏好、图片尺寸、文案（按钮用动词，错误说清怎么办）。

# C. 隐私与安全（任一条不通过即否决）
- 界面和存储里都没有精确坐标：坐标在写入前已吸附到网格，距离以档位显示。
- 演示数据都有“演示”标识，且不写入公共数据。
- 前端代码和构建产物里没有任何密钥（搜索 key、secret、token）。
- 接头房间只对双方可见；拉黑双向生效。
- note、地标、消息都有长度与类型校验和敏感词过滤。
- 发布和修改站点访问范围都经过用户同意。

# D. 正确性与性能
- 每次读取都过滤过期信号；一人一信号；回应不重复。
- 所有数据读写经过 src/data，界面里没有直接访问数据库的代码。
- React：无不必要的重渲染、无请求瀑布（参考 vercel-react-best-practices）。
- 首屏 3 秒内可见内容。

# 输出
reviews/review-日期-主题.md：结论（可合并 / 需修改 / 否决）｜按 A–D 列问题（严重度 高/中/低）｜每条的位置与改法。只写问题和改法，不复述代码做了什么。
```

## 五、智能体团队配置

团队由 1 名负责人和 4 名额外成员组成；协作指令只写“大家怎么配合”，各自怎么干已经写在第四节的个人指令里。

| 字段 | 填写内容 |
| --- | --- |
| 名称（≤80 字，创建后不可改） | 引力切片 GravitySlice |
| 说明（≤500 字） | 引力切片 GravitySlice 的研发团队：从零开发一个按“此刻想做的事”匹配附近的人、即时线下碰面的移动端网站，用 Qoder 站点发布参加 Qoder 比赛。负责人统筹产品与架构；前端负责克制、无 AI 模板感的界面；后端负责空间查询与位置隐私；测试用 100 个虚拟用户做功能与压力验证；审查员独立把关观感与安全。 |
| 团队负责人 | 产品与总架构师（Team Lead） |
| 额外成员（4 名） | 前端与体验设计工程师、后端与空间数据工程师、测试与压测工程师、设计与安全审查员 |

保存后在团队列表里开启该团队（会同时开启所有成员的指派权限）。团队记录只保存协作指令文本，以后改了这段文字需要回到团队编辑页重新粘贴保存。

### 协作指令（整段粘贴）

```markdown
# 目标
从零开发「引力切片 GravitySlice」移动端网站，用 Qoder 站点发布参加 Qoder 比赛。评委点开链接、不注册，就能一个人在 60 秒内走完 进入 → 看到附近信号 → 回应 → 被同意 → 碰头房间。产品规格见 docs/PRODUCT.md，技术基线见 docs/ARCHITECTURE.md，当前阶段与任务见 docs/STATUS.md。只做当前里程碑的内容。

# 角色
- 负责人：产品与总架构师（Team Lead）。唯一与用户对话；定契约、派任务、做最终验收。
- 前端与体验设计工程师：界面、设计规范、动效、评委首屏体验。
- 后端与空间数据工程师：数据层、距离计算、演示模式、位置隐私。
- 测试与压测工程师：虚拟用户、功能测试、性能测试、发布后冒烟。
- 设计与安全审查员：只读审查，观感 + 隐私安全 + 性能。

# 目录归属（团队没有任务锁，严格按目录分工，不改别人的目录）
负责人：docs/**（DESIGN.md 除外）、根目录配置
前端：src/app/**、src/components/**、src/styles/**、public/**、docs/DESIGN.md
数据与演示：src/data/**、src/lib/**、src/demo/**
测试：tests/**、reports/**
审查：reviews/**
确需跨目录修改时先告诉负责人，由负责人安排先后。

# 每个功能的流程
1. 负责人在 docs/DATA.md 写好数据结构与 src/data 函数签名，在 STATUS.md 建任务并写清验收标准。
2. 前端与数据工程师并行：前端先用 src/data 的内存实现开发界面，数据工程师实现站点数据库版本。
3. 联调：切换到站点数据库实现，负责人确认与 DATA.md 一致。
4. 测试：跑功能测试与本地性能测试，写 reports/。
5. 审查：写 reviews/，给出 可合并 / 需修改 / 否决。
6. 负责人亲自复跑 pnpm typecheck && pnpm lint && pnpm test 和 E2E，全部通过后向用户报告。
7. 发布：只有负责人在用户同意后发布到站点；发布后测试工程师用无痕窗口冒烟。
“需修改”或“否决”时退回对应成员，改完从第 4 步重新开始。与数据无关的小幅界面调整可跳过第 1–3 步，但不能跳过审查。

# 交接格式（成员 → 负责人，每次都用）
做了什么｜改了哪些文件｜如何验证（命令 + 结果）｜已知问题｜需要谁配合

# 共同红线
- 坐标写入前吸附到约 200m 网格；界面只显示距离档位。
- 演示数据一律标注“演示”、只在访客本机生成；100 个虚拟用户只用于本地测试。
- 不对线上站点做压测。
- 不提交密钥；未经用户在对话中明确同意，不发布站点、不改访问范围、不删除站点、不开通付费服务。
- 查库的用法先用 Context7，不凭记忆。
- 输出中区分“已确认”和“待用户决定”。
```

## 六、启动顺序与第一条指令

第一轮（M0）先验证 Qoder 站点能做什么、定下设计规范，不写业务功能。站点能力确认后再定数据层，后面才不会返工。

### 搭建步骤

1. 确认账号是个人版 Lite 及以上：Free 版只能发布静态网页，企业版不能公开访问。
2. 本机准备：Node 22.12+、pnpm、Git；新建空文件夹 gravityslice 并在 Qoder 中打开。比赛版不需要 Docker。
3. 在 Qoder「扩展 → 连接器」粘贴第三节的 MCP JSON；在「扩展 → Skills」上传 5 个 skill（supabase-postgres-best-practices 赛后再装）。
4. 补全「产品与总架构师（Team Lead）」，再新建另外 4 个智能体（执行位置一律「本地」），按第四节逐项粘贴名称、说明、指令内容，勾选 Skills、MCP、工具权限。
5. 创建智能体团队（第五节），保存后开启团队。
6. 把本文档导出为 Markdown，放进项目的 docs/brief.md。
7. 新建团队任务，发送下面的第一条指令。

### 里程碑

| 里程碑 | 内容 | 验收标准 |
| --- | --- | --- |
| M0 验证与规范 | 最小站点验证 4 个问题；文档体系；DESIGN.md 与 /design 展示页；DATA.md；虚拟用户测试数据 | 你选定强调色；验证结论写入 DECISIONS.md；审查通过 |
| M1 广场与演示模式 | 首屏、定位与默认城市、切片栏、附近列表、演示信号、空状态 | 新访客 10 秒内看到附近信号 |
| M2 发起与身份 | 访客一键进入、发起抽屉、一人一信号 | 两个浏览器能互相看到对方的信号 |
| M3 回应与接头 | 回应、同意/婉拒、接头房间、演示伙伴 | 新访客 60 秒走完完整流程 |
| M4 打磨与发布 | 审查问题清零、发布、开公开访问、冒烟测试、录 1–2 分钟演示视频 | 无痕窗口打开链接可完整体验；你确认后提交 |
| 赛后 | 邮箱/手机验证码、香港服务器正式版 | — |

### 第一条指令（发给团队负责人）

```markdown
我们开始 M0：验证 Qoder 站点能力并定下规范，本轮不写业务功能。产品定稿和技术选型在 docs/brief.md，以其中“比赛版”为准。

1. 负责人：根据 docs/brief.md 写出 docs/PRODUCT.md、ARCHITECTURE.md、DECISIONS.md、STATUS.md（M0–M4）；初始化 React + Vite + TypeScript strict + Tailwind + pnpm 工程，配置 typecheck / lint / test 脚本。
2. 后端：用 @sites 做一个最小站点，回答你指令里的 4 个验证问题，写进 DECISIONS.md；再起草 docs/DATA.md 和 src/data 的内存实现。这个验证站点先不要公开。
3. 前端：写 docs/DESIGN.md（颜色、字体、字号、间距、圆角、动效令牌，强调色给 3 个候选和理由），并做一个 /design 页面展示令牌和基础组件：按钮、分组列表、切片栏、底部抽屉、轻提示、空状态、“演示”标签。
4. 测试：搭好 Vitest 与 Playwright，完成 100 个虚拟用户测试数据（只灌入内存实现）。
5. 审查员：审 DESIGN.md 和 /design 页面截图，以及 DATA.md 的隐私设计。

完成后按汇报格式告诉我：站点验证结论、可以打开看的预览、验收命令结果、需要我决定的事（尤其是强调色）。
```

## 来源

- [你与 Gemini 的对话](https://share.gemini.google/jN2tP75YDNhl)
- [Qoder：智能体团队](https://docs.qoder.com/zh/qoder/custom-agent-teams)
- [Qoder：创建或上传 Skill、插件、连接器](https://docs.qoder.com/qoder/extension-publishing)
- [Qoder：插件（Plugins）](https://docs.qoder.com/zh/qoder-plugins.md)
- [Lenny-Hu/dev-team：Qoder 智能体团队实测笔记](https://github.com/Lenny-Hu/dev-team)
- [Vercel：从中国大陆访问 Vercel 托管的站点](https://vercel.com/kb/guide/accessing-vercel-hosted-sites-from-mainland-china)
- [高德：JS API 定位在 4G 下失败的原因](https://lbs.amap.com/faq/js-api/map-js-api/position-related/1060847215)
- [阿里云：个人开发者如何接入短信验证码](https://help.aliyun.com/zh/pnvs/use-cases/sms-verify-for-individual-developers)
- [阿里云：短信认证服务新手指引](https://help.aliyun.com/zh/pnvs/getting-started/sms-authentication-service-novice-guide)
- [Better Auth：Email OTP](https://better-auth.com/docs/plugins/email-otp) · [Phone Number](https://better-auth.com/docs/plugins/phone-number)
- [Best AI Skills for Web Design（2026 对比）](https://www.bitdoze.com/best-ai-skills-for-web-design/)
- [Impeccable 介绍](https://www.mintlify.com/pbakaus/impeccable/introduction)
- [emilkowalski/skills](https://github.com/emilkowalski/skills)
- [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills)
- [Supabase Agent Skills](https://supabase.com/docs/guides/ai-tools/ai-skills)
- [shadcn MCP](https://ui.shadcn.com/docs/mcp)
- [前端开发者常用 MCP（Playwright 与 Chrome DevTools）](https://claudemarket.ai/blog/best-mcp-servers-for-frontend-developers)
- [Context7 安装方式](https://context7.com/docs/resources/all-clients)

* [Qoder：站点（Sites）](https://docs.qoder.com/zh/qoder/sites)
* [用 Qoder Sites 把原型做成链接的实测](https://www.woshipm.com/?p=6468419)
