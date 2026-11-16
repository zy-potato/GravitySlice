# 广场演示素材来源（DATA §20.4）

成品在 `public/demo/plaza/`，共 25 个文件：14 张照片 + 3 张插画（合计约 1.4MB，单张最大 walk-3.webp 210KB）+ 4 段演示视频与 4 张封面帧（合计约 2.5MB，见文末「演示视频」）。演示媒体总额 15MB（DATA §24.1）。

2026-11-16（M3.5-2c，用户定）删除闲置的 coffee-3.webp、badminton-2.webp、city-2.webp、ai-study-2.svg、vibecoding-1.svg，下面的表里已去掉。

## 照片（14 张，全部来自 Unsplash，2026-11-14 下载）

许可：[Unsplash License](https://unsplash.com/license)：可免费商用，不要求署名；不得原样转售，不得用于组建与 Unsplash 竞争的图库。全部是免费图，没有用 Unsplash+ 付费图。

处理：从 `images.unsplash.com` 下载长边 2000px 的 JPEG → 等比缩放铺满目标尺寸 → 居中裁切（竖向居中）→ WebP 质量 78（method 6；超过 215KB 时每次降 4，walk-3 银杏叶细节多，最终质量 58）。裁切后逐张目检：没有可辨认的人脸正面特写、车牌和商标特写；遗留：gaming-2 的手柄能认出是哪家的产品（按键符号与中间的标识键），M4 换一张无标识的手柄或键盘照（最初选的一张傍晚街景两侧有银行、手表品牌的招牌，已换掉）。

| 文件 | 尺寸 | 内容 | 作者 | 原图页面 |
| --- | --- | --- | --- | --- |
| coffee-1.webp | 1080×1080（M3.5-2a 由竖改方） | 手冲咖啡壶与滤杯 | Nadia Valko | https://unsplash.com/photos/pouring-hot-water-over-coffee-grounds-in-a-pour-over-brewer-F0XGFD9Z1Uk |
| coffee-2.webp | 1080×1080 | 拉花拿铁 | tabitha turner | https://unsplash.com/photos/3n3mPoGko8g |
| meal-1.webp | 960×1280 | 一碗汤面 | Mae Mu | https://unsplash.com/photos/noddle-dish-on-white-ceramic-bowl-H5Hj8QV2Tx4 |
| meal-2.webp | 1080×1080 | 鸳鸯锅 | Xiong Gordon | https://unsplash.com/photos/vegetable-dish-on-brown-ceramic-bowl-kpC36hIsODQ |
| meal-3.webp | 960×1280 | 红汤火锅一桌 | Leongsan | https://unsplash.com/photos/spicy-hot-pot-broth-with-various-ingredients-on-a-table-U_jfjAxoD4g |
| basketball-1.webp | 960×1280 | 户外篮球架 | Nimble Essence | https://unsplash.com/photos/zjGsG9-ncps |
| basketball-2.webp | 960×1280（M3.5-2a 由横改竖） | 夜里的街头球场 | Dmitriy Zarivniy | https://unsplash.com/photos/onveVR4hHgs |
| badminton-1.webp | 1080×1080 | 球拍与羽毛球 | Allison Saeng | https://unsplash.com/photos/VRqmHMYMq1c |
| walk-1.webp | 960×1280 | 老小区巷子 | tommao wang | https://unsplash.com/photos/p_T_Rd4tHjY |
| walk-2.webp | 960×1280 | 公园步道 | Jisang Jung | https://unsplash.com/photos/paved-park-path-toward-city-skyline-7fZmUsksWzg |
| walk-3.webp | 1280×960 | 两排金黄银杏的街道（对应演示帖「小区门口的银杏黄了」） | XS Xue | https://unsplash.com/photos/YX9y_2JJt9E |
| gaming-1.webp | 1280×960 | 横屏玩手游 | Amanz | https://unsplash.com/photos/hands-holding-a-smartphone-playing-a-video-game-5H3nenSZSkg |
| gaming-2.webp | 1080×1080 | 手柄（橙色底） | Georgiy Lyamin | https://unsplash.com/photos/a-black-video-game-controller-on-an-orange-background-jS_U3jo41Gg |
| city-1.webp | 960×1280 | 街道尽头的高楼 | Felix yu | https://unsplash.com/photos/82EUXfUWXoQ |

## 插画（3 张，SVG，2026-11-14 手写代码绘制）

自己绘制，无第三方素材，可随意使用。风格：平涂色块 + 粗墨线描边（贴纸感），自带不透明底色，深浅色主题下看到的都一样。用色：墨 `#1D1B19`、信号橙 `#FB8C3C` / `#E8590C`（只作小块点缀，不作整张底色：手机上卡片紧挨橙色「发起」按钮）、柠檬黄 `#FFD23F`、薄荷 `#5ED3B0`、天蓝 `#7CC6F2`、珊瑚 `#FF6B5B`、奶油 `#FFF6E8`；不用紫粉、蓝紫渐变。文字只用等宽字体的英文（系统字体，不引网络字体）。

| 文件 | 尺寸 | 内容 |
| --- | --- | --- |
| ai-study-1.svg | 960×1280 | 学 AI 的线圈笔记本：神经网络草图、打勾清单、便利贴「prompt ≠ magic」、铅笔 |
| vibecoding-2.svg | 1280×960 | 终端「pnpm dev / git commit」+ 手机预览 |
| weekend-1.svg | 1080×1080 | 周末计划清单夹板，每行末尾一个小图（咖啡、篮球、羽毛球、饭碗、手柄） |

清单里所有条目都下载到了合适的照片，没有用插画顶替照片。

## M3.5-2a 重裁（2026-11-15，DATA §21.2）

一条演示帖里所有图的文件比例都等于帖子比例，两张图换了比例。两张都从原图页面重新下载（`https://unsplash.com/photos/<id>/download?w=2000`，同一 Unsplash License），没有从现有成品二次裁：

- coffee-1.webp → 1080×1080：原图 2000×3000，取 x 0–2000、y 700–2700 的正方形（壶嘴、滤杯、分享壶都在框内），缩到 1080×1080，WebP 质量 78，约 24KB。
- basketball-2.webp → 960×1280：原图 2000×1333，取 x 980–1980 的 1000×1333 竖条（中间与右侧两个篮板、灯杆），缩到 960×1280，WebP 质量 78，约 57KB。

裁后目检：没有人脸、车牌、商标特写。当时目录合计约 1.9MB（上限 4MB），单张最大仍是 walk-3.webp 210KB。

## 演示视频（4 段，2026-11-16，DATA §24.1）

**代码绘制，无第三方素材**，可随意使用。画风与上面的插画一致（平涂色块 + 粗墨线 + 错位投影，同一色板），画面里没有人脸五官、商标与可读的中文。

- 画面：`design/plaza-demo/scenes.js`，每段是时间的纯函数，所有运动以时长为周期，首尾帧逐像素一致（循环不跳）。
- 生成：`node design/plaza-demo/make-videos.mjs`（本机 Google Chrome，Playwright `channel: 'chrome'`；canvas 逐帧绘制 → WebCodecs `VideoEncoder` 编 H.264 High@4.0（`avc1.640028`）、30fps、无 B 帧、每 2 秒一个关键帧、不带音轨 → `design/plaza-demo/mp4.mjs` 封成 MP4，moov 在前）。封面帧取 `posterAt` 时刻的整帧，WebP 质量 0.86，与视频同像素。没有用 ffmpeg。只改了 `posterAt` 时用 `node design/plaza-demo/make-videos.mjs --posters <名字>` 单独重出封面帧，MP4 不动（2026-11-16 design 审查必改 6：篮球封面帧由 1.05 秒改到 1.6 秒，`basketball-shot.mp4` 未重新生成）。
- 自检：`node design/plaza-demo/verify-videos.mjs [截图目录]`，在 Playwright 的 webkit 里确认能解码、像素、时长（误差 ≤100ms）、封面帧格式与像素、循环播放跨过结尾接着走。

| 文件 | 画面 | 像素 | 时长 | 大小 | 封面帧 |
| --- | --- | --- | --- | --- | --- |
| walk-dusk.mp4 | 傍晚街道，两个人并肩散步，远景、楼、路灯三层视差 | 720×1280 | 6.00 秒（180 帧） | 1,114,164 B（1.06MB） | walk-dusk-poster.webp，1.2 秒处，27,804 B |
| coffee-pour.mp4 | 蓝色马克杯与三缕升起的热气，曲奇、闪烁的星 | 720×960 | 6.00 秒（180 帧） | 660,752 B（645KB） | coffee-pour-poster.webp，0.35 秒处，25,244 B |
| basketball-shot.mp4 | 投篮弧线（虚线拖尾）入筐、网晃动、球弹两下滚出画面 | 1280×720 | 5.00 秒（150 帧） | 469,544 B（459KB） | basketball-shot-poster.webp，1.6 秒处（球飞到篮板前，和篮筐同侧），25,414 B |
| vibecoding-typing.mp4 | 深色编辑器里 7 行代码逐字出现，「✓ ready」胶囊，结尾淡出回到空编辑器 | 720×720 | 8.00 秒（240 帧） | 262,649 B（256KB） | vibecoding-typing-poster.webp，7.1 秒处，19,026 B |

四段合计 2,507,109 B（约 2.4MB，上限 6MB）；加封面帧约 2.5MB（上限 6.5MB）。
