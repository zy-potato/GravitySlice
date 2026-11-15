# 广场演示素材来源（DATA §20.4）

成品在 `public/demo/plaza/`，共 22 个文件（17 张照片 + 5 张插画），合计约 1.9MB（上限 4MB），单张最大 walk-3.webp 210KB（上限 220KB）。

## 照片（17 张，全部来自 Unsplash，2026-11-14 下载）

许可：[Unsplash License](https://unsplash.com/license)：可免费商用，不要求署名；不得原样转售，不得用于组建与 Unsplash 竞争的图库。全部是免费图，没有用 Unsplash+ 付费图。

处理：从 `images.unsplash.com` 下载长边 2000px 的 JPEG → 等比缩放铺满目标尺寸 → 居中裁切（竖向居中）→ WebP 质量 78（method 6；超过 215KB 时每次降 4，walk-3 银杏叶细节多，最终质量 58）。裁切后逐张目检：没有可辨认的人脸正面特写、车牌和商标特写；遗留：gaming-2 的手柄能认出是哪家的产品（按键符号与中间的标识键），M4 换一张无标识的手柄或键盘照（最初选的一张傍晚街景两侧有银行、手表品牌的招牌，已换掉）。

| 文件 | 尺寸 | 内容 | 作者 | 原图页面 |
| --- | --- | --- | --- | --- |
| coffee-1.webp | 1080×1080（M3.5-2a 由竖改方） | 手冲咖啡壶与滤杯 | Nadia Valko | https://unsplash.com/photos/pouring-hot-water-over-coffee-grounds-in-a-pour-over-brewer-F0XGFD9Z1Uk |
| coffee-2.webp | 1080×1080 | 拉花拿铁 | tabitha turner | https://unsplash.com/photos/3n3mPoGko8g |
| coffee-3.webp | 1280×960 | 咖啡馆窗边座位与绿植（2026-11-14 返工：左下角桌上有一块带红色标识的台卡，改从成品右上 980×735 区域裁出、放大回 1280×960、WebP 质量 80 重导出） | Azimbek Assarov | https://unsplash.com/photos/green-plant-on-brown-wooden-table-xmIPGDOG_Bg |
| meal-1.webp | 960×1280 | 一碗汤面 | Mae Mu | https://unsplash.com/photos/noddle-dish-on-white-ceramic-bowl-H5Hj8QV2Tx4 |
| meal-2.webp | 1080×1080 | 鸳鸯锅 | Xiong Gordon | https://unsplash.com/photos/vegetable-dish-on-brown-ceramic-bowl-kpC36hIsODQ |
| meal-3.webp | 960×1280 | 红汤火锅一桌 | Leongsan | https://unsplash.com/photos/spicy-hot-pot-broth-with-various-ingredients-on-a-table-U_jfjAxoD4g |
| basketball-1.webp | 960×1280 | 户外篮球架 | Nimble Essence | https://unsplash.com/photos/zjGsG9-ncps |
| basketball-2.webp | 960×1280（M3.5-2a 由横改竖） | 夜里的街头球场 | Dmitriy Zarivniy | https://unsplash.com/photos/onveVR4hHgs |
| badminton-1.webp | 1080×1080 | 球拍与羽毛球 | Allison Saeng | https://unsplash.com/photos/VRqmHMYMq1c |
| badminton-2.webp | 960×1280 | 球拍与一地羽毛球 | Irish83 | https://unsplash.com/photos/aFZ1F3y-ZtU |
| walk-1.webp | 960×1280 | 老小区巷子 | tommao wang | https://unsplash.com/photos/p_T_Rd4tHjY |
| walk-2.webp | 960×1280 | 公园步道 | Jisang Jung | https://unsplash.com/photos/paved-park-path-toward-city-skyline-7fZmUsksWzg |
| walk-3.webp | 1280×960 | 两排金黄银杏的街道（对应演示帖「小区门口的银杏黄了」） | XS Xue | https://unsplash.com/photos/YX9y_2JJt9E |
| gaming-1.webp | 1280×960 | 横屏玩手游 | Amanz | https://unsplash.com/photos/hands-holding-a-smartphone-playing-a-video-game-5H3nenSZSkg |
| gaming-2.webp | 1080×1080 | 手柄（橙色底） | Georgiy Lyamin | https://unsplash.com/photos/a-black-video-game-controller-on-an-orange-background-jS_U3jo41Gg |
| city-1.webp | 960×1280 | 街道尽头的高楼 | Felix yu | https://unsplash.com/photos/82EUXfUWXoQ |
| city-2.webp | 1080×1080 | 城市夜景俯瞰 | Yiran Ding | https://unsplash.com/photos/shanghai-skyline-at-night-g-Z4_2nnXcc |

## 插画（5 张，SVG，2026-11-14 手写代码绘制）

自己绘制，无第三方素材，可随意使用。风格：平涂色块 + 粗墨线描边（贴纸感），自带不透明底色，深浅色主题下看到的都一样。用色：墨 `#1D1B19`、信号橙 `#FB8C3C` / `#E8590C`（只作小块点缀，不作整张底色：手机上卡片紧挨橙色「发起」按钮）、柠檬黄 `#FFD23F`、薄荷 `#5ED3B0`、天蓝 `#7CC6F2`、珊瑚 `#FF6B5B`、奶油 `#FFF6E8`；不用紫粉、蓝紫渐变。文字只用等宽字体的英文（系统字体，不引网络字体）。

| 文件 | 尺寸 | 内容 |
| --- | --- | --- |
| ai-study-1.svg | 960×1280 | 学 AI 的线圈笔记本：神经网络草图、打勾清单、便利贴「prompt ≠ magic」、铅笔 |
| ai-study-2.svg | 1080×1080 | 三张叠放的学习卡片「What is RAG?」 |
| vibecoding-1.svg | 960×1280 | 编辑器里彩色的代码行 + 对话气泡「make the button feel nicer」；底色珊瑚 `#FF6B5B`（原为信号橙，2026-11-14 返工改掉） |
| vibecoding-2.svg | 1280×960 | 终端「pnpm dev / git commit」+ 手机预览 |
| weekend-1.svg | 1080×1080 | 周末计划清单夹板，每行末尾一个小图（咖啡、篮球、羽毛球、饭碗、手柄） |

清单里所有条目都下载到了合适的照片，没有用插画顶替照片。

## M3.5-2a 重裁（2026-11-15，DATA §21.2）

一条演示帖里所有图的文件比例都等于帖子比例，两张图换了比例。两张都从原图页面重新下载（`https://unsplash.com/photos/<id>/download?w=2000`，同一 Unsplash License），没有从现有成品二次裁：

- coffee-1.webp → 1080×1080：原图 2000×3000，取 x 0–2000、y 700–2700 的正方形（壶嘴、滤杯、分享壶都在框内），缩到 1080×1080，WebP 质量 78，约 24KB。
- basketball-2.webp → 960×1280：原图 2000×1333，取 x 980–1980 的 1000×1333 竖条（中间与右侧两个篮板、灯杆），缩到 960×1280，WebP 质量 78，约 57KB。

裁后目检：没有人脸、车牌、商标特写。目录合计约 1.9MB（上限 4MB），单张最大仍是 walk-3.webp 210KB。
