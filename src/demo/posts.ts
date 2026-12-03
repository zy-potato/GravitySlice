import { CITIES, PLACES } from '@/lib/places'
import {
  store as defaultStore,
  type PostAspect,
  type PostCategory,
  type PostImage,
  type PostVideo,
  type SeedCommentInput,
  type SeedPostInput,
  type SeedVisitorInput,
  type SliceKey,
} from '@/data'
import { DEMO_POST_MEDIA as M, DEMO_POST_VIDEOS as V } from './post-media'
import { NAME_ADJECTIVES, NAME_ANIMALS } from './phrases'
import { createRng, hashString, type Rng } from './random'
import type { DemoStore } from './registry'

export interface DemoPostsOptions {
  /** 内置城市 id；null 或不认识时用上海 */
  cityId: string | null
  /** 当前时间（毫秒）；缺省取数据层时钟 */
  now?: number
}

export interface DemoPostsResult {
  cityId: string
  postIds: string[]
  visitorIds: string[]
}

const DEFAULT_CITY_ID = 'sh'
const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const AUTHOR_COUNT = 12

/** where：'here' 在当前城市，'other' 在别的城市；withPlace 表示附内置地点（只对 here 生效） */
interface Draft {
  title?: string
  text: string
  slice: SliceKey | null
  images: PostImage[]
  video?: PostVideo
  /** 显式比例（DATA §21.2）：同一条帖子里的图文件比例都等于它 */
  aspect: PostAspect
  where: 'here' | 'other'
  withPlace: boolean
  minutesAgo: number
  likeCount: number
  /** 「已促成 N 个信号」的种子（DATA §27.3）：有切片的 0–12，不关联切片的恒 0 */
  signalCount: number
  /** 作者可见的浏览数种子（DATA §38.1）：几十到几千 */
  viewCount: number
  /** 「促成 N 次线下局」的种子（DATA §38.1）：0–3，至少两条非 0 */
  meetCount: number
}

/**
 * 20 条：六个切片各 2 条，另 4 条视频帖（三条各属一个切片，一条是 vibe coding 话题，不关联切片），其余 4 条不关联切片；点赞数与时间故意不同序，让「最新」「最热」排出明显不同。
 * 每条的图都与帖子 aspect 同比例（竖 3:4 五条、方 1:1 五条、横 4:3 三条），有图的帖子最多 3 张图。
 * 视频帖（DATA §24.1）images 为空，时间与点赞数错开，使它们在「最新」「最热」里都不连排。
 * 文字只写图里看得到的东西。当前城市的 16 条按「最新」排时，封面比例竖、方、横与纯文字错开，
 * 手机两列瀑布流第一屏就能看出高低错落。
 * 「最新」与「最热」前三条互不重合（本城与全部城市都是），最热第一是两天前的球场帖。
 */
const DRAFTS: readonly Draft[] = [
  {
    title: '下班后的咖啡店',
    text: '下班绕路去了那家新开的咖啡店，拿铁的拉花很好看，又忍不住加了一杯手冲，埃塞的酸像柠檬茶。坐了一个小时没人催。',
    slice: 'coffee',
    images: [M.coffee2, M.coffee1],
    aspect: '1:1',
    where: 'here',
    withPlace: true,
    minutesAgo: 55,
    likeCount: 126,
    signalCount: 6,
    viewCount: 1840,
    meetCount: 2,
  },
  {
    title: '糖浆减半真的更好喝',
    text: '有人试过把燕麦奶拿铁的糖浆减半吗？我今天试了，居然更好喝，之前一直嫌太甜。',
    slice: 'coffee',
    images: [],
    aspect: '3:4',
    where: 'here',
    withPlace: false,
    minutesAgo: 210,
    likeCount: 8,
    signalCount: 2,
    viewCount: 96,
    meetCount: 0,
  },
  {
    title: '深夜面馆续命',
    text: '加班后的深夜面馆，二十八块一碗酸汤面加个荷包蛋，老板还多给了一勺辣油，隔壁桌的红油小锅香得我又加了一份。吃完整个人活过来了。',
    slice: 'meal',
    images: [M.meal1, M.meal3],
    aspect: '3:4',
    where: 'here',
    withPlace: true,
    minutesAgo: 600,
    likeCount: 342,
    signalCount: 9,
    viewCount: 920,
    meetCount: 3,
  },
  {
    text: '周末想吃火锅，但一个人又点不了几样。有没有人和我一样，宁愿等朋友也不想吃一人份的小锅？',
    slice: 'meal',
    images: [M.meal2],
    aspect: '1:1',
    where: 'here',
    withPlace: false,
    minutesAgo: 330,
    likeCount: 27,
    signalCount: 1,
    viewCount: 210,
    meetCount: 0,
  },
  {
    title: '老球场与灯光场',
    text: '傍晚在老球场投了会儿篮，铁链篮筐一进球就哗啦响。天黑后转去公园的灯光球场，三个人打了半场，散场时人都走光了。',
    slice: 'basketball',
    images: [M.basketball1, M.basketball2],
    aspect: '3:4',
    where: 'here',
    withPlace: true,
    minutesAgo: 2650,
    likeCount: 480,
    signalCount: 12,
    viewCount: 2630,
    meetCount: 3,
  },
  {
    text: '新买的拍子穿了 24 磅，第一次打还控不住，十个球有三个出界。下午场的馆便宜不少，上班族可以考虑。',
    slice: 'badminton',
    images: [M.badminton1],
    aspect: '1:1',
    where: 'here',
    withPlace: false,
    minutesAgo: 780,
    likeCount: 15,
    signalCount: 3,
    viewCount: 340,
    meetCount: 0,
  },
  {
    text: '午饭后从老巷子一路走到江边步道，四十分钟，太阳晒得人想睡午觉。',
    slice: 'fresh-air',
    images: [M.walk1, M.walk2],
    aspect: '3:4',
    where: 'here',
    withPlace: true,
    minutesAgo: 95,
    likeCount: 59,
    signalCount: 0,
    viewCount: 58,
    meetCount: 0,
  },
  {
    title: '天桥上的银杏',
    text: '去地铁站要过的那座人行天桥，往下看银杏全黄了。每年就这一周最好看，今天特意早出门十分钟。',
    slice: 'fresh-air',
    images: [M.walk3],
    aspect: '4:3',
    where: 'here',
    withPlace: false,
    minutesAgo: 1500,
    likeCount: 211,
    signalCount: 4,
    viewCount: 760,
    meetCount: 1,
  },
  {
    text: '昨晚连输五把，朋友说我的问题是太想赢。今天换了个稳一点的打法，居然上了一个小段，开心。',
    slice: 'gaming',
    images: [M.gaming1],
    aspect: '4:3',
    where: 'here',
    withPlace: true,
    minutesAgo: 140,
    likeCount: 3,
    signalCount: 0,
    viewCount: 410,
    meetCount: 0,
  },
  {
    title: 'AI 学习第 12 天',
    text: '系统学 AI 的第 12 天，今天啃注意力机制。顺手把概念做成了 30 张卡片，RAG 是第 7 张，贴出来监督自己。',
    slice: null,
    images: [M.aiStudy1],
    aspect: '3:4',
    where: 'here',
    withPlace: false,
    minutesAgo: 260,
    likeCount: 93,
    signalCount: 0,
    viewCount: 135,
    meetCount: 0,
  },
  {
    title: '十分钟的记账工具',
    text: '第一次用 vibe coding 做了个记账小工具，需求只说了三句话，十分钟就在手机上跑起来了。不过改细节还是得自己看代码。',
    slice: null,
    images: [M.vibecoding2],
    aspect: '4:3',
    where: 'here',
    withPlace: true,
    minutesAgo: 4120,
    likeCount: 168,
    signalCount: 0,
    viewCount: 72,
    meetCount: 0,
  },
  {
    text: '站在天桥上看下班的车流，太阳刚好落在两栋楼中间。住了几年才发现这个角度，今天特意多站了十分钟。',
    slice: null,
    images: [M.city1],
    aspect: '3:4',
    where: 'here',
    withPlace: false,
    minutesAgo: 1040,
    likeCount: 41,
    signalCount: 0,
    viewCount: 980,
    meetCount: 0,
  },
  {
    text: '出差一周没碰球，回来手感全无。晚上八点后有人在室外场打一局吗？不打也行，我在旁边投篮。',
    slice: 'basketball',
    images: [],
    aspect: '3:4',
    where: 'other',
    withPlace: false,
    minutesAgo: 620,
    likeCount: 12,
    signalCount: 1,
    viewCount: 245,
    meetCount: 0,
  },
  {
    text: '双打老是配合不上，我改成每次发球前先喊一声。试了两周，失误确实少了。',
    slice: 'badminton',
    images: [],
    aspect: '3:4',
    where: 'other',
    withPlace: false,
    minutesAgo: 2230,
    likeCount: 74,
    signalCount: 0,
    viewCount: 64,
    meetCount: 0,
  },
  {
    title: '手柄漂移修好了',
    text: '手柄终于修好了。摇杆漂移是因为里面进灰，拆开拿棉签擦了一圈，省了两百块。',
    slice: 'gaming',
    images: [M.gaming2],
    aspect: '1:1',
    where: 'other',
    withPlace: false,
    minutesAgo: 900,
    likeCount: 307,
    signalCount: 5,
    viewCount: 1180,
    meetCount: 1,
  },
  {
    text: '周末清单：咖啡、投篮、羽毛球、约饭、开黑。周六已经勾掉两样，写完才发现全是想约人一起的事。',
    slice: null,
    images: [M.weekend1],
    aspect: '1:1',
    where: 'other',
    withPlace: false,
    minutesAgo: 3870,
    likeCount: 36,
    signalCount: 0,
    viewCount: 190,
    meetCount: 0,
  },
  {
    title: '傍晚绕了一圈',
    text: '下班后没急着回家，沿着街道慢慢走了一圈，路灯一盏盏亮起来，风也凉下来了。',
    slice: 'fresh-air',
    images: [],
    video: V.walkDusk,
    aspect: '3:4',
    where: 'here',
    withPlace: false,
    minutesAgo: 120,
    likeCount: 150,
    signalCount: 7,
    viewCount: 1520,
    meetCount: 2,
  },
  {
    title: '手冲的这一杯',
    text: '今天自己手冲了一杯，热气升起来的时候特别治愈。录了一小段，存着慢慢看。',
    slice: 'coffee',
    images: [],
    video: V.coffeePour,
    aspect: '3:4',
    where: 'here',
    withPlace: true,
    minutesAgo: 235,
    likeCount: 82,
    signalCount: 2,
    viewCount: 480,
    meetCount: 0,
  },
  {
    title: '这球进得很干净',
    text: '练了一下午三分，终于有一个空心入网。手感来了，下次想找人打半场。',
    slice: 'basketball',
    images: [],
    video: V.basketballShot,
    aspect: '4:3',
    where: 'here',
    withPlace: false,
    minutesAgo: 1250,
    likeCount: 190,
    signalCount: 3,
    viewCount: 620,
    meetCount: 0,
  },
  {
    title: '看着代码一行行冒出来',
    text: '让 AI 帮我写了个小工具，看它一行一行把代码敲出来，比我自己写快多了。录个屏记一下。',
    slice: null,
    images: [],
    video: V.vibecodingTyping,
    aspect: '1:1',
    where: 'here',
    withPlace: true,
    minutesAgo: 3300,
    likeCount: 48,
    signalCount: 0,
    viewCount: 305,
    meetCount: 0,
  },
]

/**
 * 一条手写的演示评论（DATA §26.1）。by：'op' = 楼主（帖子作者），数字 = 本帖第几位评论的人（同一个数字是同一个人）；
 * re：回复本帖第几条评论（下标），缺省是一级评论。回复某条回复时挂在同一条一级评论下，并显示「回复 某代号」
 */
interface CommentDraft {
  by: 'op' | number
  text: string
  re?: number
}

/** 120 条以上一级评论的那条帖子（深夜面馆）与 0 评论的那条（手柄连输五把，空状态）在 DRAFTS 里的下标 */
const BUSY_POST_INDEX = 2
const QUIET_POST_INDEX = 8
/** 热帖里随手写的一级评论条数；另有 1 条手写的一级评论带 BUSY_THREAD 那串回复 */
const BUSY_TOP_LEVEL = 125
/** 热帖里那串回复的一级评论在多久前发的：落在「最新」第一页里 */
const BUSY_THREAD_MINUTES_AGO = 40

/** 演示评论的作者池（另建的演示访客，不是帖子作者） */
const COMMENTER_COUNT = 48

/** 每条帖子 0–8 条（含回复），按 DRAFTS 下标；热帖与空帖不在这里 */
const COMMENT_DRAFTS: Readonly<Record<number, readonly CommentDraft[]>> = {
  0: [
    { by: 1, text: '那家拉花确实好看，我上次拿到一只天鹅' },
    { by: 2, text: '埃塞的手冲很酸吗？我有点怕酸' },
    { by: 'op', text: '是那种清爽的酸，不涩，可以试试', re: 1 },
    { by: 2, text: '好，周末去试试', re: 2 },
    { by: 3, text: '坐一个小时没人催这点太重要了' },
  ],
  1: [
    { by: 1, text: '我一直点半糖，全糖真的齁' },
    { by: 2, text: '燕麦奶本身就带点甜，糖浆减半刚好' },
    { by: 'op', text: '对，之前完全没想到这一层', re: 1 },
  ],
  3: [
    { by: 1, text: '一人份小锅其实也挺爽，不用迁就别人口味' },
    { by: 2, text: '宁愿等+1，火锅就得一桌人吃' },
    { by: 3, text: '可以发个饭搭子信号试试', re: 1 },
    { by: 'op', text: '好主意，周末试一下', re: 2 },
    { by: 4, text: '回转小火锅可以了解一下，一个人吃不尴尬' },
  ],
  4: [
    { by: 1, text: '铁链篮筐那个声音太有感觉了' },
    { by: 2, text: '灯光球场几点关灯啊' },
    { by: 'op', text: '十点，九点半以后基本就没人了', re: 1 },
    { by: 2, text: '那我下班还赶得上', re: 2 },
    { by: 3, text: '下次三缺一喊我' },
    { by: 4, text: '现在这种老球场越来越少了' },
  ],
  5: [
    { by: 1, text: '24 磅对刚上手的人有点高，可以降到 22 试试' },
    { by: 'op', text: '有道理，下次重穿降两磅', re: 0 },
    { by: 2, text: '下午场便宜多少啊' },
    { by: 'op', text: '差不多一半', re: 2 },
  ],
  6: [
    { by: 1, text: '吃完饭走四十分钟，下午不困吗' },
    { by: 'op', text: '困，回去趴了十分钟', re: 0 },
    { by: 2, text: '江边那段中午人少，挺舒服' },
  ],
  7: [
    { by: 1, text: '每年就等这一周' },
    { by: 2, text: '早上光线最好，再晚一点就有人挤着拍照了' },
    { by: 3, text: '这个角度绝了，求机位' },
    { by: 4, text: '楼主说了啊，去地铁站要过的那座天桥', re: 2 },
    { by: 3, text: '哦哦看漏了', re: 3 },
  ],
  9: [
    { by: 1, text: '注意力机制那块我也卡了好久' },
    { by: 2, text: '卡片能分享吗，想抄作业' },
    { by: 'op', text: '整理好了再发，现在字太丑', re: 1 },
    { by: 3, text: '坚持到第 12 天已经很厉害了，我第 3 天就放弃了' },
    { by: 4, text: '第 3 天+1', re: 3 },
  ],
  10: [
    { by: 1, text: '三句话就能跑起来？我得试试' },
    { by: 2, text: '改细节确实头疼，越改越乱' },
    { by: 'op', text: '所以后来每次只让它改一个地方', re: 1 },
    { by: 2, text: '学到了，我之前一次提五个需求', re: 2 },
    { by: 3, text: '求问用的什么工具' },
  ],
  11: [
    { by: 1, text: '住了几年才发现，懂' },
    { by: 2, text: '落日卡在两栋楼中间，这个时间点抓得好准' },
  ],
  12: [
    { by: 1, text: '八点以后室外场的灯还开着吗' },
    { by: 2, text: '我在旁边投篮也算一个' },
  ],
  13: [
    { by: 1, text: '喊一声这个办法好，我们老是两个人同时去接' },
    { by: 'op', text: '对，就是怕撞拍', re: 0 },
    { by: 2, text: '我们是喊“我的”“你的”，简单粗暴' },
  ],
  14: [
    { by: 1, text: '进灰这个我也遇到过，棉签蘸一点酒精更好擦' },
    { by: 2, text: '敢拆手柄的都是勇士' },
    { by: 3, text: '拆开一看全是小螺丝，装回去多出来一颗', re: 1 },
    { by: 2, text: '哈哈哈多出来那颗最吓人', re: 2 },
  ],
  15: [
    { by: 1, text: '全是想约人一起的事，这个总结好真实' },
    { by: 2, text: '剩下三样打算哪天勾' },
    { by: 'op', text: '周日开黑，羽毛球得看天气', re: 1 },
  ],
  16: [
    { by: 1, text: '路灯一盏盏亮起来那一下好治愈' },
    { by: 2, text: '不急着回家的傍晚最舒服' },
  ],
  17: [
    { by: 1, text: '热气升起来那几秒拍得真好' },
    { by: 2, text: '用的什么豆子' },
    { by: 'op', text: '楼下店里随便买的，中烘', re: 1 },
  ],
  18: [
    { by: 1, text: '空心入网的声音最好听' },
    { by: 2, text: '半场算我一个' },
    { by: 'op', text: '好，下次发信号叫你', re: 1 },
  ],
  19: [
    { by: 1, text: '看它一行行敲出来确实挺解压' },
    { by: 2, text: '最后跑通了吗' },
    { by: 'op', text: '跑通了，中间改了两次', re: 1 },
  ],
}

/** 热帖里那条一级评论与它下面的 28 条回复（含回复的回复）；by 的数字在热帖里另起一套人 */
const BUSY_THREAD: readonly CommentDraft[] = [
  { by: 0, text: '上周去吃过，老板说汤是自己酸了一个月的，跟外面调出来的完全不一样' },
  { by: 1, text: '自己酸的？那难怪', re: 0 },
  { by: 'op', text: '对，老板说一缸能用好久，我也是听他说的', re: 0 },
  { by: 2, text: '下次帮问问能不能外带汤底', re: 2 },
  { by: 'op', text: '可以，上次看到有人打包了一整盒', re: 3 },
  { by: 3, text: '求店名+1', re: 0 },
  { by: 4, text: '+1', re: 5 },
  { by: 'op', text: '店名不说了怕排队哈哈，地铁站出口往里走那条小街，黄色招牌', re: 0 },
  { by: 5, text: '黄色招牌，我好像知道是哪家了', re: 7 },
  { by: 6, text: '那条街晚上还有一家烤串也不错', re: 0 },
  { by: 7, text: '烤串那家是不是只开到十点', re: 9 },
  { by: 6, text: '周五周六开到十二点', re: 10 },
  { by: 8, text: '酸一个月的汤，懂的都知道有多难得', re: 0 },
  { by: 9, text: '我吃不了太酸的，有别的推荐吗', re: 0 },
  { by: 'op', text: '他家还有清汤的，加点辣油也好吃', re: 13 },
  { by: 10, text: '今晚加班到十点，准备去', re: 0 },
  { by: 11, text: '去了回来汇报', re: 15 },
  { by: 10, text: '汇报：确实好吃，荷包蛋是现煎的', re: 16 },
  { by: 12, text: '看你们聊得我也想去了', re: 0 },
  { by: 13, text: '有没有人周末一起，一个人点不了几样', re: 0 },
  { by: 14, text: '可以啊，周六晚上？', re: 19 },
  { by: 13, text: '行，到时候发个信号', re: 20 },
  { by: 15, text: '隔壁桌那个红油小锅是单点的吗', re: 0 },
  { by: 'op', text: '单点，三十几块，两个人吃刚好', re: 22 },
  { by: 16, text: '记下了，明天就去', re: 0 },
  { by: 17, text: '这楼越盖越高了', re: 0 },
  { by: 18, text: '深夜放毒楼', re: 25 },
  { by: 19, text: '我刚点了外卖，不是这家，但也算吃上了', re: 0 },
  { by: 20, text: '第一次见评论区这么热闹', re: 0 },
]

/** 热帖随手评论的短语池：单用前半句、单用后半句、或两句拼起来；按固定随机数组合，不连续重复 */
const BUSY_OPENERS: readonly string[] = [
  '大半夜刷到这个，饿了', '看饿了', '这个点发这个不太厚道', '酸汤面是我的最爱', '荷包蛋就得是溏心的',
  '二十八一碗还行啊', '辣油那一勺是灵魂', '隔壁那锅看着也太香了', '加班的人表示共鸣', '深夜一碗面真的续命',
  '我也刚下班', '这汤色绝了', '看完立刻点了外卖', '说好的减肥呢', '老板人真好',
  '这种小店往往最好吃', '收藏了', '被你种草了', '酸汤配荷包蛋，懂吃', '这家我好像去过',
  '想起大学门口那家面馆了', '太真实了', '刚吃完泡面看到这个', '又是想吃面的一天', '晚上十一点的面最香',
  '羡慕能吃辣的', '一个人吃面也挺好', '深夜放毒', '画面感太强了', '多给一勺辣油这个细节好评',
]
const BUSY_DETAILS: readonly string[] = [
  '在哪一块啊', '开到几点', '能免费加面吗', '辣度可以选吗', '下次叫上我',
  '我一般再加份酥肉', '汤底是番茄的还是贵州那种', '周末人多吗', '求个店名', '排队久不久',
  '这价钱在这边算良心了', '老板是不是贵州人', '我上次去没开门', '酸汤里放点木姜子更对味', '蛋煎得好看',
  '记下了', '小锅是什么口味的', '明天中午就去试试', '感觉可以带同事去', '分量看着挺足',
  '这周必须去一次', '好想喝那口汤', '刚好下班顺路', '先存着', '他家凉菜也不错',
  '有没有不辣的', '现在还开着吗', '第二张图彻底破防', '下回一起拼一桌', '明晚加班就去这家',
]

/** 同一个前半句或后半句至少隔这么多条才再用，读起来不像复读 */
const BUSY_REUSE_GAP = 10

/** 热帖的 125 条随手评论：同一条文案不出现两次，前后 BUSY_REUSE_GAP 条内不共用前半句或后半句 */
function busyTexts(seed: number): string[] {
  const rng = createRng(seed)
  const used = new Set<string>()
  const texts: string[] = []
  const recentOpeners: number[] = []
  const recentDetails: number[] = []
  const remember = (recent: number[], index: number): void => {
    recent.push(index)
    if (recent.length > BUSY_REUSE_GAP) recent.shift()
  }
  while (texts.length < BUSY_TOP_LEVEL) {
    const mode = rng.next()
    const o = rng.int(0, BUSY_OPENERS.length - 1)
    const d = rng.int(0, BUSY_DETAILS.length - 1)
    const useOpener = mode < 0.75
    const useDetail = mode >= 0.3
    if ((useOpener && recentOpeners.includes(o)) || (useDetail && recentDetails.includes(d))) continue
    const text =
      useOpener && useDetail
        ? `${BUSY_OPENERS[o]}${rng.next() < 0.8 ? '，' : ' '}${BUSY_DETAILS[d]}`
        : useOpener
          ? (BUSY_OPENERS[o] as string)
          : (BUSY_DETAILS[d] as string)
    if (used.has(text)) continue
    used.add(text)
    texts.push(text)
    if (useOpener) remember(recentOpeners, o)
    if (useDetail) remember(recentDetails, d)
  }
  return texts
}

/**
 * 把一条帖子的评论草稿落成 seed 记录：id 由帖子 id 与序号决定；回复挂在所属一级评论下，回复某条回复时记下被回复的那条。
 * times 与 drafts 一一对应，调用方保证回复晚于被回复的那条
 */
function toSeedComments(
  postId: string,
  drafts: readonly CommentDraft[],
  times: readonly number[],
  authorOf: (by: 'op' | number) => string,
  firstIndex = 0,
): SeedCommentInput[] {
  const ids = drafts.map((_, i) => `${postId}-c${firstIndex + i}`)
  const parentOf: (string | null)[] = []
  return drafts.map((draft, i) => {
    let parentId: string | null = null
    let replyToId: string | null = null
    if (draft.re !== undefined) {
      const targetId = ids[draft.re]!
      parentId = parentOf[draft.re] ?? targetId
      replyToId = targetId
    }
    parentOf.push(parentId)
    return {
      id: ids[i]!,
      postId,
      visitorId: authorOf(draft.by),
      parentId,
      replyToId,
      text: draft.text,
      isDemo: true,
      createdAt: new Date(times[i]!).toISOString(),
    }
  })
}

/** n 个落在 (fromMs, toMs) 之间、按下标递增的时刻 */
function spreadTimes(n: number, fromMs: number, toMs: number, rng: Rng): number[] {
  const span = toMs - fromMs
  return Array.from({ length: n }, (_, k) => Math.round(fromMs + (span * (k + 0.2 + 0.6 * rng.next())) / n))
}

/**
 * 演示评论（DATA §26.1）：每条帖子 0–8 条（含回复），热帖 125 条随手评论 + 1 条带 28 条回复的一级评论，一条帖子 0 评论。
 * 时间都在帖子发出之后、nowMs 之前
 */
function demoComments(
  posts: readonly SeedPostInput[],
  postAuthors: readonly string[],
  commenterIds: readonly string[],
  nowMs: number,
  seed: number,
): SeedCommentInput[] {
  const rng = createRng(seed)
  const result: SeedCommentInput[] = []
  posts.forEach((post, i) => {
    const postId = post.id!
    const postMs = Date.parse(post.createdAt!)
    const op = postAuthors[i]!
    const person = (offset: number) => (by: 'op' | number): string =>
      by === 'op' ? op : commenterIds[(offset + by) % commenterIds.length]!
    if (i === QUIET_POST_INDEX) return
    if (i === BUSY_POST_INDEX) {
      // 随手评论均匀铺在帖子发出之后；作者在评论者里轮着来
      const texts = busyTexts(seed ^ 0x5bd1e995)
      const times = spreadTimes(texts.length, postMs, nowMs, rng)
      const drafts = texts.map((text, k) => ({ by: (k * 7) % commenterIds.length, text }))
      result.push(...toSeedComments(postId, drafts, times, person(0)))
      // 那串回复：一级评论在 BUSY_THREAD_MINUTES_AGO 分钟前，回复铺在它之后
      const threadMs = Math.max(postMs + MINUTE_MS, nowMs - BUSY_THREAD_MINUTES_AGO * MINUTE_MS)
      const threadTimes = [threadMs, ...spreadTimes(BUSY_THREAD.length - 1, threadMs, nowMs, rng)]
      result.push(...toSeedComments(postId, BUSY_THREAD, threadTimes, person(20), texts.length))
      return
    }
    const drafts = COMMENT_DRAFTS[i] ?? []
    result.push(...toSeedComments(postId, drafts, spreadTimes(drafts.length, postMs, nowMs, rng), person(i * 5)))
  })
  return result
}

/** 12 位演示帖作者 demo-pv-${cityId}-0..11 的口语化短简介（≤80 字，无坐标与敏感词，DATA §33.4） */
const DEMO_AUTHOR_BIOS: readonly string[] = [
  '周末不是在找新开的咖啡店，就是在球场边热身投篮。',
  '燕麦拿铁要半糖，羽毛球双打稳一点就好，约球随时喊我。',
  '加班后专治饿肚子的深夜面馆爱好者，顺便也折腾手柄和小工具。',
  '一个人吃火锅总点不齐菜，正在攒各种周末一起逛吃的小伙伴。',
  '喜欢天暗下来之后去室外球场走走，吹吹风比什么都解压。',
  '下午场羽毛球常驻选手，回家自己磨豆手冲一杯最舒服。',
  '午休习惯出门溜达四十分钟，顺手记点路上的小事。',
  '通勤路上爱看树叶变黄，晚上写点有趣的小玩意儿。',
  '连输五把也不慌，心态稳住就能慢慢打回来，欢迎一起开黑。',
  '最近在把学到的东西拆成小卡片，每天推进一点点就算赚到。',
  '想到顺手的小需求就拿工具搭个原型，边学边改挺有意思的。',
  '下班喜欢慢慢走一段路，专门收集天色刚暗下来的那十分钟。',
]

/** 每个 store 当前的演示帖登记；换城市先清旧的，同城重复调用不重建 */
const registry = new WeakMap<DemoStore, DemoPostsResult>()

/**
 * 当前城市演示帖的作者与评论者 id（DATA §34.5 演示互动的人选）；还没生成或已清掉（演示隐藏）时为空数组
 */
export function demoPostVisitorIds(store: DemoStore = defaultStore): string[] {
  return [...(registry.get(store)?.visitorIds ?? [])]
}

/** 只删本模块生成的演示帖与它们的演示作者；真实数据一律不动 */
export function clearDemoPosts(store: DemoStore = defaultStore): void {
  const entry = registry.get(store)
  if (!entry) return
  registry.delete(store)
  store.prune({ postIds: entry.postIds, visitorIds: entry.visitorIds })
}

/**
 * 生成 20 条广场演示帖与它们的演示评论（只进本机内存，不写公共数据）：幂等，同一城市重复调用不变；换城市先清旧的再建。
 * 16 条在 cityId 所在城市（约一半附内置地点），4 条在其他城市；createdAt 在过去 72 小时内。
 * visitorIds 含帖子作者与评论作者（另建的 COMMENTER_COUNT 位演示访客）。
 */
export function ensureDemoPosts(options: DemoPostsOptions, store: DemoStore = defaultStore): DemoPostsResult {
  const cityId = CITIES.some((city) => city.id === options.cityId) ? (options.cityId as string) : DEFAULT_CITY_ID
  const existing = registry.get(store)
  if (existing && existing.cityId === cityId) return existing
  clearDemoPosts(store)

  const rng = createRng(hashString(`posts:${cityId}`))
  const authorIds = Array.from({ length: AUTHOR_COUNT }, (_, i) => `demo-pv-${cityId}-${i}`)
  const commenterIds = Array.from({ length: COMMENTER_COUNT }, (_, i) => `demo-pc-${cityId}-${i}`)
  const visitorIds = [...authorIds, ...commenterIds]
  const postIds = DRAFTS.map((_, i) => `demo-p-${cityId}-${i}`)
  // 先登记再写入：中途失败时下次清理也能删干净（评论随作者一起清）
  const result: DemoPostsResult = { cityId, postIds, visitorIds }
  registry.set(store, result)

  const names = rng.shuffle(NAME_ADJECTIVES.flatMap((adj) => NAME_ANIMALS.map((animal) => `${adj}的${animal}`)))
  const visitors: SeedVisitorInput[] = visitorIds.map((id, i) => {
    const bio = i < AUTHOR_COUNT ? DEMO_AUTHOR_BIOS[i] : undefined
    return {
      id,
      name: names[i] ?? '散步的企鹅',
      avatarSeed: `${id}-${Math.floor(rng.next() * 0xffffffff).toString(36)}`,
      isDemo: true,
      ...(bio !== undefined ? { bio } : {}),
    }
  })
  const seeded = store.seed({ visitors })
  // 时间基准对齐到整小时：同一小时内（含刷新、换城市再换回）重建出的帖子与评论时间完全相同，
  // 本人已恢复的评论与回复不会因重建而排到被回复的那条之前。显式传入 now 时原样使用。
  const clockMs = Date.parse(seeded.visitors[0]?.createdAt ?? '')
  const nowMs = options.now ?? Math.floor(clockMs / HOUR_MS) * HOUR_MS
  if (Number.isNaN(nowMs)) throw new RangeError('无法读取数据层时钟')

  const hereIndex = CITIES.findIndex((city) => city.id === cityId)
  const others = CITIES.filter((city) => city.id !== cityId)
  const placesOf = (id: string) => PLACES.filter((place) => place.cityId === id)
  let otherIndex = 0

  const posts: SeedPostInput[] = DRAFTS.map((draft, i) => {
    const createdAtMs = nowMs - draft.minutesAgo * MINUTE_MS
    let postCity: string = cityId
    let placeId: string | null = null
    if (draft.where === 'other') {
      // 别的城市：从当前城市之后依次取，保证换城市时内容也跟着变
      postCity = others[(hereIndex + otherIndex * 2) % others.length]?.id ?? cityId
      otherIndex += 1
    } else if (draft.withPlace) {
      const list = placesOf(cityId)
      placeId = list[(i * 3 + 1) % Math.max(list.length, 1)]?.id ?? null
    }
    return {
      id: postIds[i]!,
      visitorId: authorIds[i % AUTHOR_COUNT]!,
      title: draft.title ?? null,
      text: draft.text,
      images: draft.images,
      video: draft.video ?? null,
      aspect: draft.aspect,
      slice: draft.slice,
      // V1.3-4 内容分区：少数帖子显式指定，其余按 defaultPostCategory 推导；六个分区都有内容
      ...(DEMO_CATEGORY_OVERRIDES[i] ? { category: DEMO_CATEGORY_OVERRIDES[i] } : {}),
      // V1.3-4 引力精选：演示加精时刻 = 发帖后 30 分钟（不晚于当前）
      featuredAt: DEMO_FEATURED_INDEXES.has(i) ? new Date(Math.min(nowMs, createdAtMs + 30 * MINUTE_MS)).toISOString() : null,
      cityId: postCity,
      placeId,
      likeCount: draft.likeCount,
      signalCount: draft.signalCount,
      viewCount: draft.viewCount,
      meetCount: draft.meetCount,
      isDemo: true,
      createdAt: new Date(createdAtMs).toISOString(),
    }
  })
  const postAuthors = posts.map((post) => post.visitorId)
  const comments = demoComments(posts, postAuthors, commenterIds, nowMs, hashString(`comments:${cityId}`))
  store.seed({ posts, comments })
  return result
}

/** V1.3-4 演示分区覆盖（DRAFTS 下标）：面馆返图 → 约局返图；AI 学习 / 记账工具 → 学习站 */
const DEMO_CATEGORY_OVERRIDES: Readonly<Partial<Record<number, PostCategory>>> = { 2: 'meetup', 9: 'study', 10: 'study' }
/** V1.3-4 演示加精（DRAFTS 下标）：约 20% */
const DEMO_FEATURED_INDEXES: ReadonlySet<number> = new Set([2, 4, 9, 16])

/**
 * 引用演示帖的演示信号用哪篇帖子（DATA §27.3）：每个切片一篇本城（where 'here'）有标题的帖子，DRAFTS 下标。
 * 这些帖子的 signalCount 种子都 ≥ 1（演示信号的引用不计入，由种子代表）
 */
const SIGNAL_SOURCE_DRAFTS: Readonly<Partial<Record<SliceKey, number>>> = {
  'fresh-air': 16,
  coffee: 0,
  meal: 2,
  basketball: 4,
}

export interface DemoPostSource {
  postId: string
  slice: SliceKey
  title: string | null
  text: string
}

/**
 * 某城市里可被演示信号引用的那篇演示帖（不建帖，只算出 id 与文字，DATA §27.3）。
 * cityId 为 null 或不认识时按 ensureDemoPosts 的缺省城市；该切片没有指定帖子时返回 null
 */
export function demoPostSourceFor(cityId: string | null, slice: SliceKey): DemoPostSource | null {
  const city = CITIES.some((item) => item.id === cityId) ? (cityId as string) : DEFAULT_CITY_ID
  const index = SIGNAL_SOURCE_DRAFTS[slice]
  const draft = index === undefined ? undefined : DRAFTS[index]
  if (index === undefined || !draft || draft.slice !== slice || draft.where !== 'here') return null
  return { postId: `demo-p-${city}-${index}`, slice, title: draft.title ?? null, text: draft.text }
}
