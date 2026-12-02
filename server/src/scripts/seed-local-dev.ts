/**
 * 本机 Docker 开发环境专用测试数据种子脚本（仅用于 local dev，严禁连生产库或 gravityslice_test）：
 * 用法：
 *   pnpm server:seed:dev    -> 幂等灌入 100 虚拟账号 / 200 广场帖子 / 100 信号
 *   pnpm server:seed:clean  -> 按 is_demo = true 级联清理虚拟数据与 Redis 推荐缓存，保留真实注册账号
 *
 * 设计说明（LEARNING §2）：
 * 1. 硬安全守卫（纵深防御）：解析 URL 协议、主机白名单与库名白名单，拒绝任何非本机主机及含 test 字样库名，
 *    连库后再通过 SELECT current_database() 二次核验，杜绝误连线上或测试库；
 * 2. 确定性幂等（SEED_PREFIX + SHA-256 UUID + ON CONFLICT）：重复运行 seed 不会膨胀行数，
 *    且更新 users 时不触碰 slice_id，天然遵守 0001_init.sql 的 trg_users_slice_id_immutable 不可改触发器；
 * 3. 隐私与空间索引红线：信号坐标严格经 200m snapToGrid 吸附并按经度在前 ST_MakePoint(lng, lat) 写入 PostGIS geography，
 *    帖子表零坐标、零敏感词；Redis 缓存清理采用游标 SCAN + UNLINK 避免阻塞单线程事件循环。
 */
import crypto from 'node:crypto'
import type { PoolClient } from 'pg'

import {
  BIO_MAX,
  POST_TEXT_MAX,
  POST_TITLE_MAX,
  SIGNAL_NOTE_MAX,
  SLICES,
  closestPostAspect,
  type PostAspect,
  type SliceKey,
} from '@/data/constants'
import { snapToGrid } from '@/lib/grid'
import { CITIES, PLACES, placesInCity, type City, type Place } from '@/lib/places'
import { containsSensitive } from '@/lib/sensitive'
import { extractPostTags } from '@/lib/tags'

import { withTransaction, createPool } from '../db/pool'
import { createRedisClient, type RedisClient } from '../redis/client'

const SEED_PREFIX = 'gs-local-dev-seed-v1'
const DEFAULT_LOCAL_DB_URL = 'postgresql://gravityslice:gravityslice@127.0.0.1:5432/gravityslice'
const DEFAULT_LOCAL_REDIS_URL = 'redis://127.0.0.1:6379/0'

const ALLOWED_LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', 'postgres'])
const ALLOWED_LOCAL_REDIS_HOSTS = new Set(['localhost', '127.0.0.1', 'redis'])
const ALLOWED_LOCAL_DB_NAMES = new Set(['gravityslice', 'gravityslice_dev', 'gravityslice_local'])

const HOUR_MS = 60 * 60_000
const DAY_MS = 24 * HOUR_MS

interface DemoMediaSpec {
  ref: string
  width: number
  height: number
}

const SLICE_MEDIA: Record<SliceKey, readonly DemoMediaSpec[]> = {
  'fresh-air': [
    { ref: '/demo/plaza/walk-1.webp', width: 960, height: 1280 },
    { ref: '/demo/plaza/walk-2.webp', width: 960, height: 1280 },
    { ref: '/demo/plaza/walk-3.webp', width: 1280, height: 960 },
    { ref: '/demo/plaza/city-1.webp', width: 960, height: 1280 },
  ],
  coffee: [
    { ref: '/demo/plaza/coffee-1.webp', width: 1080, height: 1080 },
    { ref: '/demo/plaza/coffee-2.webp', width: 1080, height: 1080 },
  ],
  meal: [
    { ref: '/demo/plaza/meal-1.webp', width: 960, height: 1280 },
    { ref: '/demo/plaza/meal-2.webp', width: 1080, height: 1080 },
    { ref: '/demo/plaza/meal-3.webp', width: 960, height: 1280 },
  ],
  basketball: [
    { ref: '/demo/plaza/basketball-1.webp', width: 960, height: 1280 },
    { ref: '/demo/plaza/basketball-2.webp', width: 960, height: 1280 },
  ],
  badminton: [{ ref: '/demo/plaza/badminton-1.webp', width: 1080, height: 1080 }],
  gaming: [
    { ref: '/demo/plaza/gaming-1.webp', width: 1280, height: 960 },
    { ref: '/demo/plaza/gaming-2.webp', width: 1080, height: 1080 },
  ],
  other: [
    { ref: '/demo/plaza/city-1.webp', width: 960, height: 1280 },
  ],
}

const NAME_ADJECTIVES = [
  '微风', '晚霞', '早安', '热美式', '散步', '追风', '慢半拍', '气泡水',
  '晴天', '树荫', '夜跑', '冰拿铁', '放风', '碰杯', '发呆', '路过',
  '加满冰', '不加糖', '刚下班', '等日落', '去球场', '逛公园', '爱吃面', '找搭子',
  '看云朵',
] as const

const NAME_NOUNS = [
  '小橘猫', '柴犬', '海鸥', '企鹅', '水豚', '松鼠', '考拉', '刺猬',
  '狐狸', '羊驼', '熊猫', '柯基', '兔子', '水獭', '浣熊', '长颈鹿',
  '金毛', '云雀', '白鲸', '小鹿',
] as const

const SLICE_LABELS: Record<SliceKey, string> = {
  'fresh-air': '下楼放风',
  coffee: '喝咖啡',
  meal: '约饭',
  basketball: '打篮球',
  badminton: '打羽毛球',
  gaming: '线下开黑',
  other: '其他',
}

interface SlicePostCopy {
  titles: readonly string[]
  bodies: readonly string[]
  tags: readonly string[]
  signalPlaces: readonly string[]
  signalNotes: readonly string[]
  needRange: readonly [number, number]
}

const SLICE_COPY: Record<SliceKey, SlicePostCopy> = {
  'fresh-air': {
    titles: [
      '傍晚风正好，出来晃两圈',
      '下楼透口气顺便看晚霞',
      '午后公园长椅发呆计划',
      '饭后消食慢走三公里',
      '阴天也适合城市漫步',
      '今天云层很有层次感',
    ],
    bodies: [
      '坐了一天肩颈僵硬，下楼走二十来分钟整个人清醒好多。沿着树荫慢慢逛，风吹过来特别舒服。',
      '趁太阳落山前出来踩踩风，顺手拍了张街角的光影。不赶时间的话，在附近转转真的很解压。',
      '最近养成午饭后散步十五分钟的习惯，比硬撑着午睡管用多了，有同在附近的下次可以搭个伴。',
      '刚绕着河边步道走了一圈，偶遇一只不怕人的三花猫，心情瞬间回满血，明天继续出门放风。',
    ],
    tags: ['下楼放风', '城市漫步', '晚霞散步', '公园发呆', '饭后消食', '街角光影'],
    signalPlaces: ['地铁站出口旁', '小公园长椅边', '街角便利店外', '河边步道入口', '广场花坛附近'],
    signalNotes: [
      '刚忙完想下楼透口气，走二十来分钟',
      '晚饭后消消食，有没有一起晃晃的',
      '天气不错出来晒晒太阳，随便走走',
      '坐太久了出来拉伸放风，不赶路',
    ],
    needRange: [1, 2],
  },
  coffee: {
    titles: [
      '手冲豆子香气太治愈',
      '下午茶续命冰美式打卡',
      '安静窗边位适合放空一会儿',
      '试试街角新上的冷萃风味',
      '带本闲书来喝杯热拿铁',
      '雨天咖啡馆避暑小记',
    ],
    bodies: [
      '点了一杯浅烘手冲，带点柑橘尾韵，喝完刚好把下午的困意赶走。店里背景乐很轻，坐着很放松。',
      '第二杯半价但一个人喝不完，索性慢慢坐着看会儿书。喜欢这种不用硬找话题的同桌氛围。',
      '这周发现一家采光很好的窗边咖啡角，冰美式出品很稳定，周末下午经常会过来坐半小时。',
      '工作间隙出来买杯拿铁，奶泡打得很细腻。喝完这杯回去继续冲，欢迎同频咖啡搭子偶尔拼一单。',
    ],
    tags: ['咖啡续命', '手冲日常', '冰美式', '探店日记', '窗边发呆', '午后咖啡'],
    signalPlaces: ['街角咖啡馆门口', '书店二楼咖啡区', '商场一楼咖啡角', '地铁口旁咖啡店', '广场树荫外摆位'],
    signalNotes: [
      '下午犯困求拼一杯冰美式，AA',
      '想找人一起坐会儿喝咖啡，闲聊发呆都行',
      '刚发现一家手冲店，来个搭子一起尝尝',
      '喝完这杯就回去忙，纯放松半小时',
    ],
    needRange: [1, 2],
  },
  meal: {
    titles: [
      '热气腾腾一碗面真满足',
      '一个人点不了锅底求饭搭',
      '今天终于拔草这家小馆子',
      '清淡口还是重口味都可以',
      '下班顺路吃顿热乎晚饭',
      '周末中午拼桌尝尝新菜',
    ],
    bodies: [
      '路过那家老面馆香味实在太勾人，浇头给得扎实，汤底也鲜。每次吃这种热乎家常菜都很踏实。',
      '一直想吃两人份的干锅和酸菜鱼，但自己一个人点太浪费了，蹲个饭点正好有空的饭搭子AA。',
      '今天换了条街觅食，发现一家性价比很高的小炒店，出餐快还不踩雷，吃饱喝足幸福感拉满。',
      '约饭主打一个轻松自在、各付各的、吃完就散，不尬聊也不强求社交，能一起多点两道菜就好。',
    ],
    tags: ['饭搭子', '干饭日记', '拼桌AA', '巷口小馆', '晚饭打卡', '热乎面食'],
    signalPlaces: ['美食广场正门口', '商场负一楼电梯口', '巷口面馆门口', '商业街入口牌坊下', '地铁站B口集合'],
    signalNotes: [
      '一个人吃火锅点不了几个菜，求AA饭搭子',
      '下班随便吃顿热乎的，吃完就散不尬聊',
      '想试新开的小馆子，来一两个能拼菜的',
      '中午快餐随便吃点，有顺路的吗',
    ],
    needRange: [1, 3],
  },
  basketball: {
    titles: [
      '晚上灯光球场三缺一',
      '投篮手汗出了才算爽',
      '周末半场节奏刚刚好',
      '找球风干净的兄弟一起打',
      '刚热完身手感还不错',
      '室外场吹着晚风练三分',
    ],
    bodies: [
      '下班过来投了一个小时篮，汗透了反而精神很好。全场太累，打半场三对三节奏最舒服，不伤膝盖。',
      '平时主打投投篮和传切，不搞大动作也不上头，场上有空位就过来凑一队，新人也欢迎。',
      '最近把中投稳定性练回来了一点，灯光球场晚上微风吹着打球特别爽，固定常在这片场地出没。',
      '带了新打气好的篮球，场地篮网也是新换的。欢迎附近球风友好的朋友下班后一起出出汗。',
    ],
    tags: ['野球日常', '半场三对三', '投篮练习', '下班出汗', '灯光球场', '球风友好'],
    signalPlaces: ['体育公园室外篮球场', '社区中心篮球场边', '河边公共篮球架', '东侧灯光球场入口', '公园南门球场'],
    signalNotes: [
      '半场三缺一，水平一般纯出汗，有球',
      '下班投投篮打两局，球风友好欢迎新手',
      '刚热完身差两个人凑队，速来',
      '练练中投顺便斗牛，打到九点撤',
    ],
    needRange: [2, 5],
  },
  badminton: {
    titles: [
      '周中夜场双打缺一搭档',
      '多带了副拍子人来就行',
      '拉高远球太解压了',
      '新手友好局轻松出出汗',
      '今天场地风小适合室外拉球',
      '打完两小时痛快喝水',
    ],
    bodies: [
      '定好了一块室内场地，带了两桶球，现在还缺一位业余水平的朋友轮换双打，节奏适中不卷杀球。',
      '最近一直在练网前放小球和反手过渡，打羽毛球真的比单纯跑步有意思多了，两小时不知不觉就过去。',
      '如果临时没带拍子也没关系，我包里常备两支入门备用拍，下班过来直接热身开打。',
      '约球讲究准时和气氛轻松，打完各回各家或者顺路喝瓶电解质水都行，同城球友欢迎勾搭。',
    ],
    tags: ['羽毛球局', '双打缺人', '新手友好', '下班暴汗', '球馆打卡', '拉高远球'],
    signalPlaces: ['综合体育馆羽毛球门', '社区羽毛球馆前台', '运动中心东门', '公园无风空地集合', '球馆休息区长椅'],
    signalNotes: [
      '场地已订好双打缺一，业余友好局',
      '多带了一副拍子和球，人来出汗就行',
      '想找人对拉高远球一小时，新手可带',
      '今晚八点场还有空位，AA场费',
    ],
    needRange: [1, 3],
  },
  gaming: {
    titles: [
      '线下连坐五排氛围太好',
      '桌面合作局差一两个朋友',
      '打两把放松不上头',
      '带好充电宝准备开一局',
      '周末下午轻松桌游局',
      '新版本一起研究下套路',
    ],
    bodies: [
      '线上语音总感觉少点意思，周末和几个朋友在休息区面对面开黑，赢了击掌输了互相吐槽欢乐翻倍。',
      '只打娱乐局和常规排位，绝不压力队友也不抱怨，菜但开心才是周末休息的正确打开方式。',
      '顺便带了一盒轻策略桌游，规则五分钟就能讲明白，玩完正好去附近吃顿便饭，社恐也容易融入。',
      '找几个作息相近的同城开黑搭子，平时晚上打一两把就睡，不熬夜不拖节奏。',
    ],
    tags: ['线下开黑', '五排缺人', '桌游局', '不上头', '周末摸鱼', '娱乐排位'],
    signalPlaces: ['商圈电玩城门口', '社区咖啡馆二楼', '地铁口桌游吧楼下', '休息区长桌旁', '网咖入口处'],
    signalNotes: [
      '五排差两位，娱乐局不上头，语音随意',
      '轻策略桌游三缺一，新手五分钟教会',
      '面对面连坐开黑两把，打完就撤',
      '带好充电宝了，来个能沟通的队友',
    ],
    needRange: [1, 4],
  },
  other: {
    titles: [
      '周末临时起意逛个小众展',
      '附近旧书店淘书找个搭子',
      '随时聊聊，凑个伴随便走走',
    ],
    bodies: [
      '不拘泥固定主题，附近正好有空就出来逛个展、淘淘书或者随便坐会儿聊聊天。',
      '临时起意最容易遇到有意思的人，节奏轻松，聊完各自回家无负担。',
    ],
    tags: ['随时聊聊', '逛展搭子', '旧书店', '临时起意'],
    signalPlaces: ['附近书店门口', '商场中庭', '地铁站出口'],
    signalNotes: [
      '随时聊聊，楼下碰个面随便转转',
      '临时凑个伴，逛展看电影都行',
    ],
    needRange: [1, 3],
  },
}

const COMMENT_OPENERS = [
  '这个看着真不错，下周我也想去逛逛',
  '同城路过！这个时间点光线确实很绝',
  '太真实了，坐久了真的得出来透口气',
  '先收藏起来，周末刚好有空去试试',
  '好巧，前两天刚在附近晃过一次',
  '氛围感拉满，下次发信号记得带上我',
  '这节奏太舒服了，一点也不赶',
  '看完突然也想出门走两圈了',
] as const

const COMMENT_REPLIES = [
  '哈哈对，随时约着一起就行',
  '谢谢，下午四五点去最舒服',
  '来呀，下回发信号直接点回应',
  '是吧，亲测不踩雷',
  '同感，出门透口气比宅着强太多',
  '好嘞，下次提前在广场喊一声',
] as const

/** 硬安全守卫（DATABASE_URL）：只允许连接本机/Docker 内网的本地开发库，严禁生产库与测试库 */
export function assertSafeLocalDevDatabase(databaseUrl: string): {
  host: string
  port: string
  dbName: string
} {
  let parsed: URL
  try {
    parsed = new URL(databaseUrl)
  } catch {
    throw new Error('安全拦截：DATABASE_URL 格式无效，拒绝执行种子脚本')
  }

  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error(`安全拦截：不支持的数据库协议 ${parsed.protocol}，仅允许 postgres/postgresql`)
  }

  const host = parsed.hostname.toLowerCase()
  if (!ALLOWED_LOCAL_HOSTS.has(host)) {
    throw new Error(`安全拦截：禁止连接非本地开发主机 "${host}"（仅允许 localhost / 127.0.0.1 / postgres）`)
  }

  const dbName = parsed.pathname.replace(/^\/+/, '').trim()
  if (!dbName || dbName.toLowerCase().includes('test')) {
    throw new Error(`安全拦截：严禁污染测试数据库 "${dbName || '(empty)'}"`)
  }
  if (!ALLOWED_LOCAL_DB_NAMES.has(dbName)) {
    throw new Error(
      `安全拦截：数据库名 "${dbName}" 不在本地开发白名单（${[...ALLOWED_LOCAL_DB_NAMES].join(', ')}）内`,
    )
  }

  return {
    host,
    port: parsed.port || '5432',
    dbName,
  }
}

/** 硬安全守卫（REDIS_URL）：只允许本机/Docker 内网 DB 0，拒绝 DB 1 测试库 */
export function assertSafeLocalDevRedis(redisUrl: string): {
  host: string
  port: string
  dbIndex: number
} {
  let parsed: URL
  try {
    parsed = new URL(redisUrl)
  } catch {
    throw new Error('安全拦截：REDIS_URL 格式无效，拒绝执行种子脚本')
  }

  if (parsed.protocol !== 'redis:') {
    throw new Error(`安全拦截：不支持的 Redis 协议 ${parsed.protocol}，仅允许 redis:`)
  }

  const host = parsed.hostname.toLowerCase()
  if (!ALLOWED_LOCAL_REDIS_HOSTS.has(host)) {
    throw new Error(`安全拦截：禁止连接非本地 Redis 主机 "${host}"（仅允许 localhost / 127.0.0.1 / redis）`)
  }

  const dbSegment = parsed.pathname.replace(/^\/+/, '').trim()
  const dbIndex = dbSegment === '' ? 0 : Number(dbSegment)
  if (!Number.isInteger(dbIndex) || dbIndex !== 0) {
    throw new Error(`安全拦截：仅允许清理 Redis 0 号开发库（收到 "/${dbSegment}"，严禁触碰测试库 /1）`)
  }

  return {
    host,
    port: parsed.port || '6379',
    dbIndex,
  }
}

function seedUuid(key: string): string {
  const hash = crypto.createHash('sha256').update(`${SEED_PREFIX}:${key}`).digest()
  // 设置 RFC 4122 version 5 与 variant bits，确保满足 PostgreSQL uuid 校验
  hash[6] = (hash[6]! & 0x0f) | 0x50
  hash[8] = (hash[8]! & 0x3f) | 0x80
  const hex = hash.subarray(0, 16).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function assertCleanText(label: string, text: string, maxLen: number): string {
  const cpLen = [...text].length
  if (cpLen === 0 || cpLen > maxLen) {
    throw new Error(`种子文案超长或为空（${label}，len=${cpLen}, max=${maxLen}）`)
  }
  const hit = containsSensitive(text)
  if (hit) {
    throw new Error(`种子文案命中敏感词（${label}: ${hit}）`)
  }
  return text
}

function truncateCodePoints(text: string, maxLen: number): string {
  return [...text].slice(0, maxLen).join('')
}

/**
 * 使用非阻塞 SCAN + UNLINK 清理推荐缓存（gs:rec:*），
 * 不使用 KEYS（O(N) 阻塞单线程事件循环），也不误删登录态（gs:sess:*）。
 */
async function purgeRecommendRedisKeys(redis: RedisClient): Promise<number> {
  let cursor = '0'
  let deleted = 0
  do {
    const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', 'gs:rec:*', 'COUNT', 200)
    cursor = nextCursor
    if (keys.length > 0) {
      deleted += await redis.unlink(...keys)
    }
  } while (cursor !== '0')
  return deleted
}

interface SeedUser {
  id: string
  sliceId: string
  name: string
  avatarSeed: string
  bio: string
  city: City
  preferredSlice: SliceKey
  createdAt: Date
}

interface SeedPost {
  id: string
  author: SeedUser
  title: string | null
  text: string
  aspect: PostAspect
  slice: SliceKey
  cityId: string
  placeId: string | null
  placeLabel: string
  images: readonly DemoMediaSpec[]
  tags: readonly string[]
  createdAt: Date
  viewCount: number
}

function buildSeedUsers(nowMs: number, rng: () => number): SeedUser[] {
  const users: SeedUser[] = []
  const usedNames = new Set<string>()
  const totalUsers = 100

  for (let i = 1; i <= totalUsers; i += 1) {
    const city = CITIES[(i - 1) % CITIES.length]!
    const preferredSlice = SLICES[(i - 1) % SLICES.length]!.key
    const slice2 = SLICES[(i + 1) % SLICES.length]!.key

    // 25 * 20 = 500 组合，100 人内可确定性生成绝不重名的自然昵称
    let name = ''
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const adjIdx = (i - 1 + attempt * 7 + Math.floor(rng() * 3)) % NAME_ADJECTIVES.length
      const nounIdx = (Math.floor((i - 1) / 3) + attempt * 5 + Math.floor(rng() * 5)) % NAME_NOUNS.length
      const candidate = `${NAME_ADJECTIVES[adjIdx]!}的${NAME_NOUNS[nounIdx]!}`
      if (!usedNames.has(candidate)) {
        usedNames.add(candidate)
        name = candidate
        break
      }
    }
    if (!name) {
      name = `切片邻友${String(i).padStart(2, '0')}`
    }
    assertCleanText(`user.name[${i}]`, name, 20)

    const sliceId = `GS${String(90_000_000 + i)}`
    const avatarSeed = crypto
      .createHash('sha256')
      .update(`${SEED_PREFIX}:avatar:${i}`)
      .digest('hex')
      .slice(0, 8)
    const bio = assertCleanText(
      `user.bio[${i}]`,
      truncateCodePoints(
        `常驻${city.name}，喜欢${SLICE_LABELS[preferredSlice]}和${SLICE_LABELS[slice2]}，同频随时约`,
        BIO_MAX,
      ),
      BIO_MAX,
    )
    const ageDays = 15 + Math.floor(rng() * 45)
    const createdAt = new Date(nowMs - ageDays * DAY_MS - Math.floor(rng() * DAY_MS))

    users.push({
      id: seedUuid(`user:${i}`),
      sliceId,
      name,
      avatarSeed,
      bio,
      city,
      preferredSlice,
      createdAt,
    })
  }

  return users
}

function buildSeedPosts(users: readonly SeedUser[], nowMs: number, rng: () => number): SeedPost[] {
  const usersByCity = new Map<string, SeedUser[]>()
  for (const u of users) {
    const list = usersByCity.get(u.city.id) ?? []
    list.push(u)
    usersByCity.set(u.city.id, list)
  }
  const cityAuthorCursor = new Map<string, number>()

  const posts: SeedPost[] = []
  const totalPosts = 200

  for (let i = 1; i <= totalPosts; i += 1) {
    const idx = i - 1
    // 前 48 篇专门覆盖 8 城市 × 6 切片并全部落入近 48 小时，保障新帖探索池和「最新」流体验
    const city = CITIES[idx % CITIES.length]!
    const slice =
      idx < 48 ? SLICES[Math.floor(idx / CITIES.length) % SLICES.length]!.key : SLICES[(idx + Math.floor(idx / 8)) % SLICES.length]!.key

    const cityUsers = usersByCity.get(city.id)!
    const authorOffset = cityAuthorCursor.get(city.id) ?? 0
    cityAuthorCursor.set(city.id, authorOffset + 1)
    const author = cityUsers[authorOffset % cityUsers.length]!

    const copy = SLICE_COPY[slice]
    const cityPlaces = placesInCity(city.id)
    const withPlace = idx % 4 !== 3 && cityPlaces.length > 0
    const place: Place | null = withPlace ? cityPlaces[(idx + Math.floor(rng() * cityPlaces.length)) % cityPlaces.length]! : null

    const title =
      idx % 5 === 0
        ? null
        : assertCleanText(`post.title[${i}]`, truncateCodePoints(copy.titles[idx % copy.titles.length]!, POST_TITLE_MAX), POST_TITLE_MAX)

    const bodyBase = copy.bodies[idx % copy.bodies.length]!
    const tagA = copy.tags[idx % copy.tags.length]!
    const tagB = copy.tags[(idx + 2) % copy.tags.length]!
    const tagC = `${city.name}${SLICE_LABELS[slice]}`
    const placeHint = place ? `在${place.name}附近逛完顺手记一下。` : `周末在${city.name}随便走走。`
    const rawText = `${placeHint}${bodyBase} #${tagA} #${tagB} #${tagC}`
    const text = assertCleanText(`post.text[${i}]`, rawText, POST_TEXT_MAX)
    const tags = extractPostTags(text)
    for (const tag of tags) {
      assertCleanText(`post.tag[${i}]`, tag, 16)
    }

    // 约 55% 帖子配图，复用 public/demo/plaza/*.webp 且同帖图比例一致
    const hasImages = idx % 11 < 6
    let images: DemoMediaSpec[] = []
    let aspect: PostAspect = '3:4'
    if (hasImages) {
      const pool = SLICE_MEDIA[slice]
      const primary = pool[idx % pool.length]!
      aspect = closestPostAspect(primary.width, primary.height)
      const second = pool.find((m) => m.ref !== primary.ref && closestPostAspect(m.width, m.height) === aspect)
      images = second && idx % 4 === 0 ? [primary, second] : [primary]
    }

    // 时间分布：前 56 篇落在 1–46 小时内（覆盖 48h 新帖探索池），其余跨越 2–14 天
    const ageMs =
      idx < 56
        ? (1 + (idx * 45) / 56 + rng() * 0.8) * HOUR_MS
        : (2 + ((idx - 56) / (totalPosts - 56)) * 12 + rng() * 0.5) * DAY_MS
    const createdAt = new Date(Math.min(nowMs - 60_000, nowMs - Math.floor(ageMs)))

    posts.push({
      id: seedUuid(`post:${i}`),
      author,
      title,
      text,
      aspect,
      slice,
      cityId: city.id,
      placeId: place?.id ?? null,
      placeLabel: place ? `${city.name} · ${place.name}` : city.name,
      images,
      tags,
      createdAt,
      viewCount: 30 + Math.floor(rng() * 420),
    })
  }

  return posts
}

async function seedLocalDev(client: PoolClient, nowMs: number): Promise<void> {
  const rng = createMulberry32(0x47532026)
  const nowIso = new Date(nowMs).toISOString()

  const users = buildSeedUsers(nowMs, rng)
  const posts = buildSeedPosts(users, nowMs, rng)

  // 1. 灌入 100 个虚拟测试账号（is_demo=true，更新时不改 slice_id 以遵守不可改触发器）
  for (const u of users) {
    const createdIso = u.createdAt.toISOString()
    await client.query(
      `INSERT INTO users (
         id, is_registered, status, slice_id, name, avatar_seed, avatar_url, bio,
         age_confirmed_at, is_demo, created_at, updated_at
       )
       VALUES ($1, true, 'active', $2, $3, $4, NULL, $5, $6::timestamptz, true, $6::timestamptz, $7::timestamptz)
       ON CONFLICT (id) DO UPDATE
         SET name = EXCLUDED.name,
             avatar_seed = EXCLUDED.avatar_seed,
             bio = EXCLUDED.bio,
             updated_at = EXCLUDED.updated_at`,
      [u.id, u.sliceId, u.name, u.avatarSeed, u.bio, createdIso, nowIso],
    )
    await client.query(
      `INSERT INTO user_privacy_settings (user_id, hide_follow_lists, hide_from_nickname_search, personalize_enabled, updated_at)
       VALUES ($1, false, false, true, $2::timestamptz)
       ON CONFLICT (user_id) DO NOTHING`,
      [u.id, nowIso],
    )
  }

  // 2. 在 100 个虚拟账号间建立适量关注 / 互关 / 搭子关系（优先同城同切片）
  const usersByCity = new Map<string, SeedUser[]>()
  for (const u of users) {
    const list = usersByCity.get(u.city.id) ?? []
    list.push(u)
    usersByCity.set(u.city.id, list)
  }

  let followCount = 0
  let buddyCount = 0
  for (let i = 0; i < users.length; i += 1) {
    const u = users[i]!
    const cityPeers = usersByCity.get(u.city.id)!.filter((p) => p.id !== u.id)
    // 同城内建立双向互关（约 110+ 对）
    const p1 = cityPeers[i % cityPeers.length]
    const p2 = cityPeers[(i + 2) % cityPeers.length]
    for (const peer of [p1, p2]) {
      if (!peer) continue
      const fAt = new Date(nowMs - (1 + Math.floor(rng() * 14)) * DAY_MS).toISOString()
      await client.query(
        `INSERT INTO follows (follower_id, followee_id, created_at)
         VALUES ($1, $2, $3::timestamptz), ($2, $1, $3::timestamptz)
         ON CONFLICT (follower_id, followee_id) DO NOTHING`,
        [u.id, peer.id, fAt],
      )
      followCount += 2
    }

    // 额外建立跨城/同城单向关注
    for (let k = 1; k <= 2; k += 1) {
      const target = users[(i + k * 7) % users.length]!
      if (target.id === u.id) continue
      const fAt = new Date(nowMs - (1 + Math.floor(rng() * 20)) * DAY_MS).toISOString()
      await client.query(
        `INSERT INTO follows (follower_id, followee_id, created_at)
         VALUES ($1, $2, $3::timestamptz)
         ON CONFLICT (follower_id, followee_id) DO NOTHING`,
        [u.id, target.id, fAt],
      )
      followCount += 1
    }

    // 前 45 位用户与各自同城首对互关成为线下搭子（严格遵守 a_id < b_id 规范化顺序）
    if (i < 45 && p1) {
      const aId = u.id < p1.id ? u.id : p1.id
      const bId = u.id < p1.id ? p1.id : u.id
      const bAt = new Date(nowMs - (1 + Math.floor(rng() * 10)) * DAY_MS).toISOString()
      await client.query(
        `INSERT INTO buddies (a_id, b_id, room_id, created_at)
         VALUES ($1, $2, NULL, $3::timestamptz)
         ON CONFLICT (a_id, b_id) DO NOTHING`,
        [aId, bId, bAt],
      )
      buddyCount += 1
    }
  }

  // 3. 灌入 200 篇广场帖子 + 图片 + #标签
  for (let pIdx = 0; pIdx < posts.length; pIdx += 1) {
    const p = posts[pIdx]!
    const createdIso = p.createdAt.toISOString()
    await client.query(
      `INSERT INTO posts (
         id, author_id, title, text, aspect, slice, city_id, place_id,
         searched_place_name, searched_place_city, place_label,
         like_count, comment_count, signal_count, meet_count, view_count,
         edit_count, edited_at, auto_hidden, is_demo, created_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL, NULL, $9, 0, 0, 0, 0, $10, 0, NULL, false, true, $11::timestamptz)
       ON CONFLICT (id) DO UPDATE
         SET author_id = EXCLUDED.author_id,
             title = EXCLUDED.title,
             text = EXCLUDED.text,
             aspect = EXCLUDED.aspect,
             slice = EXCLUDED.slice,
             city_id = EXCLUDED.city_id,
             place_id = EXCLUDED.place_id,
             place_label = EXCLUDED.place_label,
             view_count = EXCLUDED.view_count,
             created_at = EXCLUDED.created_at`,
      [
        p.id,
        p.author.id,
        p.title,
        p.text,
        p.aspect,
        p.slice,
        p.cityId,
        p.placeId,
        p.placeLabel,
        p.viewCount,
        createdIso,
      ],
    )

    // 重建本帖静态演示图片与话题标签，确保幂等重跑时无残留旧条目
    await client.query(`DELETE FROM post_images WHERE post_id = $1`, [p.id])
    for (let pos = 0; pos < p.images.length; pos += 1) {
      const img = p.images[pos]!
      await client.query(
        `INSERT INTO post_images (
           id, uploader_id, post_id, position, status, mime_type,
           staging_key, object_key, width, height, created_at, confirmed_at
         )
         VALUES ($1, $2, $3, $4, 'attached', 'image/webp', $5, $5, $6, $7, $8::timestamptz, $8::timestamptz)
         ON CONFLICT (id) DO UPDATE
           SET position = EXCLUDED.position,
               object_key = EXCLUDED.object_key,
               width = EXCLUDED.width,
               height = EXCLUDED.height`,
        [seedUuid(`post_image:${pIdx + 1}:${pos}`), p.author.id, p.id, pos, img.ref, img.width, img.height, createdIso],
      )
    }

    await client.query(`DELETE FROM post_tags WHERE post_id = $1`, [p.id])
    for (let tPos = 0; tPos < p.tags.length; tPos += 1) {
      await client.query(
        `INSERT INTO post_tags (post_id, tag, position)
         VALUES ($1, $2, $3)
         ON CONFLICT (post_id, tag) DO NOTHING`,
        [p.id, p.tags[tPos]!, tPos],
      )
    }
  }

  // 4. 灌入真实点赞、收藏与两层评论（覆盖热点、常规与 48h 低赞探索帖分层）
  for (let pIdx = 0; pIdx < posts.length; pIdx += 1) {
    const p = posts[pIdx]!
    const isFreshExplore = pIdx < 48 && pIdx % 3 === 0
    const likeTarget = isFreshExplore ? 1 + (pIdx % 3) : pIdx % 7 === 0 ? 14 + (pIdx % 10) : 4 + (pIdx % 8)
    const favTarget = isFreshExplore ? 1 : 2 + (pIdx % 4)

    for (let l = 0; l < likeTarget; l += 1) {
      const liker = users[(pIdx * 5 + l * 3 + 1) % users.length]!
      if (liker.id === p.author.id) continue
      const markAt = new Date(Math.min(nowMs - 30_000, p.createdAt.getTime() + (l + 1) * 600_000)).toISOString()
      await client.query(
        `INSERT INTO post_marks (post_id, user_id, kind, created_at)
         VALUES ($1, $2, 'liked', $3::timestamptz)
         ON CONFLICT (post_id, user_id, kind) DO NOTHING`,
        [p.id, liker.id, markAt],
      )
    }

    for (let f = 0; f < favTarget; f += 1) {
      const faver = users[(pIdx * 7 + f * 11 + 2) % users.length]!
      if (faver.id === p.author.id) continue
      const markAt = new Date(Math.min(nowMs - 30_000, p.createdAt.getTime() + (f + 1) * 900_000)).toISOString()
      await client.query(
        `INSERT INTO post_marks (post_id, user_id, kind, created_at)
         VALUES ($1, $2, 'favorited', $3::timestamptz)
         ON CONFLICT (post_id, user_id, kind) DO NOTHING`,
        [p.id, faver.id, markAt],
      )
    }

    const topComments = pIdx % 4 === 0 ? 3 : 2
    for (let c = 0; c < topComments; c += 1) {
      const commenter = users[(pIdx * 3 + c * 13 + 4) % users.length]!
      const commentId = seedUuid(`comment:${pIdx + 1}:${c}`)
      const cText = COMMENT_OPENERS[(pIdx + c) % COMMENT_OPENERS.length]!
      const cAt = new Date(Math.min(nowMs - 20_000, p.createdAt.getTime() + (c + 1) * 1_200_000))
      const authorLiked = c === 0 && pIdx % 2 === 0

      await client.query(
        `INSERT INTO post_comments (
           id, post_id, author_id, parent_id, reply_to_id, text,
           auto_hidden, like_count, author_liked, created_at
         )
         VALUES ($1, $2, $3, NULL, NULL, $4, false, $5, $6, $7::timestamptz)
         ON CONFLICT (id) DO UPDATE
           SET text = EXCLUDED.text,
               author_liked = EXCLUDED.author_liked`,
        [commentId, p.id, commenter.id, cText, authorLiked ? 1 : 0, authorLiked, cAt.toISOString()],
      )

      if (authorLiked) {
        await client.query(
          `INSERT INTO post_comment_likes (comment_id, user_id, created_at)
           VALUES ($1, $2, $3::timestamptz)
           ON CONFLICT (comment_id, user_id) DO NOTHING`,
          [commentId, p.author.id, cAt.toISOString()],
        )
      }

      // 部分一级评论附带作者或路人二级回复
      if (c === 0 && pIdx % 2 === 0) {
        const replyId = seedUuid(`reply:${pIdx + 1}:${c}`)
        const replier = pIdx % 4 === 0 ? p.author : users[(pIdx + 17) % users.length]!
        const rText = COMMENT_REPLIES[(pIdx + c) % COMMENT_REPLIES.length]!
        const rAt = new Date(Math.min(nowMs - 10_000, cAt.getTime() + 600_000)).toISOString()
        await client.query(
          `INSERT INTO post_comments (
             id, post_id, author_id, parent_id, reply_to_id, text,
             auto_hidden, like_count, author_liked, created_at
           )
           VALUES ($1, $2, $3, $4, $4, $5, false, 0, false, $6::timestamptz)
           ON CONFLICT (id) DO UPDATE
             SET text = EXCLUDED.text`,
          [replyId, p.id, replier.id, commentId, rText, rAt],
        )
      }
    }
  }

  // 5. 灌入 100 条信号（前 68 条活跃覆盖全 68 地点与 8 城 × 6 切片；后 32 条为历史 expired/collapsed）
  const activePostsByCitySlice = new Map<string, string>()
  for (const p of posts) {
    const key = `${p.cityId}:${p.slice}`
    if (!activePostsByCitySlice.has(key)) {
      activePostsByCitySlice.set(key, p.id)
    }
  }

  const placeCount = PLACES.length
  const citySliceCounter = new Map<string, number>()

  for (let sIdx = 0; sIdx < 100; sIdx += 1) {
    const isActive = sIdx < placeCount
    const place = PLACES[sIdx % placeCount]!
    const city = CITIES.find((c) => c.id === place.cityId)!
    const countInCity = citySliceCounter.get(city.id) ?? 0
    citySliceCounter.set(city.id, countInCity + 1)

    // 每座城市至少有 8 个内置地点，前 6 个依次轮转 6 切片 -> 保证 8 城 × 6 切片全部覆盖活跃信号
    const slice = SLICES[countInCity % SLICES.length]!.key
    const copy = SLICE_COPY[slice]
    const initiator = users[sIdx]!

    // 围绕公开地点做确定性小幅偏移后严格吸附到 200m 网格，杜绝精确坐标入库
    const rawLat = place.lat + ((sIdx % 5) - 2) * 0.0012
    const rawLng = place.lng + (((sIdx * 3) % 5) - 2) * 0.0012
    const snapped = snapToGrid(rawLat, rawLng, 200)

    const [minNeed, maxNeed] = copy.needRange
    const need = minNeed + (sIdx % (maxNeed - minNeed + 1))
    const ttlMinutes = isActive ? (sIdx % 2 === 0 ? 120 : 60) : 60
    const placeLabel = `${city.name} · ${place.name} · ${copy.signalPlaces[sIdx % copy.signalPlaces.length]!}`
    const truncatedPlaceLabel = truncateCodePoints(placeLabel, 30)
    const note = assertCleanText(
      `signal.note[${sIdx + 1}]`,
      truncateCodePoints(copy.signalNotes[sIdx % copy.signalNotes.length]!, SIGNAL_NOTE_MAX),
      SIGNAL_NOTE_MAX,
    )

    const createdAt = isActive
      ? new Date(nowMs - (3 + (sIdx % 20)) * 60_000)
      : new Date(nowMs - (6 + (sIdx - placeCount) * 9) * HOUR_MS)
    const expiresAt = new Date(createdAt.getTime() + ttlMinutes * 60_000)
    const status = isActive ? 'active' : sIdx % 3 === 0 ? 'collapsed' : 'expired'
    const endedAt = isActive ? null : new Date(Math.min(nowMs - 60_000, expiresAt.getTime())).toISOString()

    const sourcePostId = isActive && sIdx % 4 === 0 ? (activePostsByCitySlice.get(`${city.id}:${slice}`) ?? null) : null
    const signalId = seedUuid(`signal:${sIdx + 1}`)

    // PostGIS 经度在前（lng, lat）构建 WGS-84 geography(Point, 4326)
    await client.query(
      `INSERT INTO signals (
         id, visitor_id, slice, lat_grid, lng_grid, geom, place_label, note,
         need, ttl_minutes, status, is_demo, source_post_id,
         extended_count, extended_at, expires_at, ended_at, created_at
       )
       VALUES (
         $1, $2, $3, $4, $5, ST_SetSRID(ST_MakePoint($5, $4), 4326)::geography,
         $6, $7, $8, $9, $10, true, $11, 0, NULL, $12::timestamptz, $13::timestamptz, $14::timestamptz
       )
       ON CONFLICT (id) DO UPDATE
         SET slice = EXCLUDED.slice,
             lat_grid = EXCLUDED.lat_grid,
             lng_grid = EXCLUDED.lng_grid,
             geom = EXCLUDED.geom,
             place_label = EXCLUDED.place_label,
             note = EXCLUDED.note,
             need = EXCLUDED.need,
             ttl_minutes = EXCLUDED.ttl_minutes,
             status = EXCLUDED.status,
             source_post_id = EXCLUDED.source_post_id,
             expires_at = EXCLUDED.expires_at,
             ended_at = EXCLUDED.ended_at,
             created_at = EXCLUDED.created_at`,
      [
        signalId,
        initiator.id,
        slice,
        snapped.lat,
        snapped.lng,
        truncatedPlaceLabel,
        note,
        need,
        ttlMinutes,
        status,
        sourcePostId,
        expiresAt.toISOString(),
        endedAt,
        createdAt.toISOString(),
      ],
    )

    if (sourcePostId) {
      await client.query(
        `INSERT INTO post_conversions (signal_id, post_id, visitor_id, created_at)
         VALUES ($1, $2, $3, $4::timestamptz)
         ON CONFLICT (signal_id) DO NOTHING`,
        [signalId, sourcePostId, initiator.id, createdAt.toISOString()],
      )
    }

    // 为部分活跃信号生成待处理回应（确保 remaining >= 1，便于手动点击回应测试）
    if (isActive && sIdx % 3 === 0) {
      const responder = users[(sIdx + 15) % users.length]!
      if (responder.id !== initiator.id) {
        await client.query(
          `INSERT INTO signal_responses (id, signal_id, responder_id, status, created_at, updated_at)
           VALUES ($1, $2, $3, 'pending', $4::timestamptz, $4::timestamptz)
           ON CONFLICT (signal_id, responder_id) DO NOTHING`,
          [seedUuid(`sig_resp:${sIdx + 1}`), signalId, responder.id, new Date(nowMs - 120_000).toISOString()],
        )
      }
    }
  }

  // 6. 基于真实明细行精确回写种子帖子的 like_count / comment_count / signal_count
  await client.query(
    `UPDATE posts p
     SET like_count = (SELECT COUNT(*)::int FROM post_marks m WHERE m.post_id = p.id AND m.kind = 'liked'),
         comment_count = (SELECT COUNT(*)::int FROM post_comments c WHERE c.post_id = p.id AND c.auto_hidden = false),
         signal_count = (SELECT COUNT(*)::int FROM post_conversions pc WHERE pc.post_id = p.id)
     WHERE p.is_demo = true`,
  )

  console.log(
    `[seed-local-dev] seeded summary: users=${users.length}, posts=${posts.length}, signals=100, follows>=${followCount}, buddies=${buddyCount}`,
  )
}

async function cleanLocalDev(client: PoolClient): Promise<{
  deletedPosts: number
  deletedSignals: number
  deletedUsers: number
}> {
  // 严格按 is_demo = true 清理，绝不触碰任何手工真实注册/访客账号及内容
  const postsRes = await client.query(`DELETE FROM posts WHERE is_demo = true`)
  const signalsRes = await client.query(`DELETE FROM signals WHERE is_demo = true`)
  const usersRes = await client.query(`DELETE FROM users WHERE is_demo = true`)

  // 若演示账号曾在真实帖子下留过赞/评论，顺带校准剩余真实帖子计数
  await client.query(
    `UPDATE posts p
     SET like_count = (SELECT COUNT(*)::int FROM post_marks m WHERE m.post_id = p.id AND m.kind = 'liked'),
         comment_count = (SELECT COUNT(*)::int FROM post_comments c WHERE c.post_id = p.id AND c.auto_hidden = false),
         signal_count = (SELECT COUNT(*)::int FROM post_conversions pc WHERE pc.post_id = p.id)
     WHERE p.is_demo = false`,
  )

  return {
    deletedPosts: postsRes.rowCount ?? 0,
    deletedSignals: signalsRes.rowCount ?? 0,
    deletedUsers: usersRes.rowCount ?? 0,
  }
}

async function main(): Promise<void> {
  const mode = (process.argv[2] ?? 'seed').trim()
  if (mode !== 'seed' && mode !== 'clean') {
    console.error(`Usage: tsx src/scripts/seed-local-dev.ts [seed|clean] (got "${mode}")`)
    process.exitCode = 1
    return
  }

  const databaseUrl = process.env.DATABASE_URL?.trim() || DEFAULT_LOCAL_DB_URL
  const redisUrl = process.env.REDIS_URL?.trim() || DEFAULT_LOCAL_REDIS_URL

  const pgTarget = assertSafeLocalDevDatabase(databaseUrl)
  const redisTarget = assertSafeLocalDevRedis(redisUrl)

  const pool = createPool(databaseUrl)
  const redis = createRedisClient(redisUrl)

  try {
    const dbCheck = await pool.query<{ db: string }>('SELECT current_database() AS db')
    const actualDb = dbCheck.rows[0]?.db ?? ''
    if (!actualDb || actualDb.toLowerCase().includes('test') || !ALLOWED_LOCAL_DB_NAMES.has(actualDb)) {
      throw new Error(`安全拦截：实际连接的数据库 "${actualDb}" 非本机开发库，已中止操作`)
    }

    if (mode === 'seed') {
      await withTransaction(pool, (client) => seedLocalDev(client, Date.now()))
      const clearedKeys = await purgeRecommendRedisKeys(redis)
      const counts = await pool.query<{
        demo_users: number
        demo_posts: number
        demo_signals: number
        real_users: number
        real_posts: number
        real_signals: number
      }>(
        `SELECT
           (SELECT COUNT(*)::int FROM users WHERE is_demo = true) AS demo_users,
           (SELECT COUNT(*)::int FROM posts WHERE is_demo = true) AS demo_posts,
           (SELECT COUNT(*)::int FROM signals WHERE is_demo = true) AS demo_signals,
           (SELECT COUNT(*)::int FROM users WHERE is_demo = false) AS real_users,
           (SELECT COUNT(*)::int FROM posts WHERE is_demo = false) AS real_posts,
           (SELECT COUNT(*)::int FROM signals WHERE is_demo = false) AS real_signals`,
      )
      console.log(
        `[seed-local-dev] done on ${pgTarget.host}:${pgTarget.port}/${pgTarget.dbName} & redis://${redisTarget.host}:${redisTarget.port}/${redisTarget.dbIndex}; clearedRedisRecKeys=${clearedKeys}; counts=${JSON.stringify(counts.rows[0])}`,
      )
    } else {
      const deleted = await withTransaction(pool, (client) => cleanLocalDev(client))
      const clearedKeys = await purgeRecommendRedisKeys(redis)
      console.log(
        `[seed-local-dev] clean done on ${pgTarget.host}:${pgTarget.port}/${pgTarget.dbName}; deleted=${JSON.stringify(deleted)}; clearedRedisRecKeys=${clearedKeys}`,
      )
    }
  } finally {
    await redis.quit().catch(() => undefined)
    await pool.end().catch(() => undefined)
  }
}

void main().catch((err) => {
  console.error('[seed-local-dev] aborted:', err instanceof Error ? err.message : String(err))
  process.exitCode = 1
})
