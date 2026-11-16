import { CITIES, PLACES } from '@/lib/places'
import { store as defaultStore, type PostAspect, type PostImage, type PostVideo, type SeedPostInput, type SeedVisitorInput, type SliceKey } from '@/data'
import { DEMO_POST_MEDIA as M, DEMO_POST_VIDEOS as V } from './post-media'
import { NAME_ADJECTIVES, NAME_ANIMALS } from './phrases'
import { createRng, hashString } from './random'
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
  },
]

/** 每个 store 当前的演示帖登记；换城市先清旧的，同城重复调用不重建 */
const registry = new WeakMap<DemoStore, DemoPostsResult>()

/** 只删本模块生成的演示帖与它们的演示作者；真实数据一律不动 */
export function clearDemoPosts(store: DemoStore = defaultStore): void {
  const entry = registry.get(store)
  if (!entry) return
  registry.delete(store)
  store.prune({ postIds: entry.postIds, visitorIds: entry.visitorIds })
}

/**
 * 生成 20 条广场演示帖（只进本机内存，不写公共数据）：幂等，同一城市重复调用不变；换城市先清旧的再建。
 * 16 条在 cityId 所在城市（约一半附内置地点），4 条在其他城市；createdAt 在过去 72 小时内。
 */
export function ensureDemoPosts(options: DemoPostsOptions, store: DemoStore = defaultStore): DemoPostsResult {
  const cityId = CITIES.some((city) => city.id === options.cityId) ? (options.cityId as string) : DEFAULT_CITY_ID
  const existing = registry.get(store)
  if (existing && existing.cityId === cityId) return existing
  clearDemoPosts(store)

  const rng = createRng(hashString(`posts:${cityId}`))
  const visitorIds = Array.from({ length: AUTHOR_COUNT }, (_, i) => `demo-pv-${cityId}-${i}`)
  const postIds = DRAFTS.map((_, i) => `demo-p-${cityId}-${i}`)
  // 先登记再写入：中途失败时下次清理也能删干净
  const result: DemoPostsResult = { cityId, postIds, visitorIds }
  registry.set(store, result)

  const names = rng.shuffle(NAME_ADJECTIVES.flatMap((adj) => NAME_ANIMALS.map((animal) => `${adj}的${animal}`)))
  const visitors: SeedVisitorInput[] = visitorIds.map((id, i) => ({
    id,
    name: names[i] ?? '散步的企鹅',
    avatarSeed: `${id}-${Math.floor(rng.next() * 0xffffffff).toString(36)}`,
    isDemo: true,
  }))
  const seeded = store.seed({ visitors })
  const nowMs = options.now ?? Date.parse(seeded.visitors[0]?.createdAt ?? '')
  if (Number.isNaN(nowMs)) throw new RangeError('无法读取数据层时钟')

  const hereIndex = CITIES.findIndex((city) => city.id === cityId)
  const others = CITIES.filter((city) => city.id !== cityId)
  const placesOf = (id: string) => PLACES.filter((place) => place.cityId === id)
  let otherIndex = 0

  const posts: SeedPostInput[] = DRAFTS.map((draft, i) => {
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
      visitorId: visitorIds[i % AUTHOR_COUNT]!,
      title: draft.title ?? null,
      text: draft.text,
      images: draft.images,
      video: draft.video ?? null,
      aspect: draft.aspect,
      slice: draft.slice,
      cityId: postCity,
      placeId,
      likeCount: draft.likeCount,
      isDemo: true,
      createdAt: new Date(nowMs - draft.minutesAgo * MINUTE_MS).toISOString(),
    }
  })
  store.seed({ posts })
  return result
}
