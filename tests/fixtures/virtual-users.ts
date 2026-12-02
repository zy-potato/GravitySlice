/**
 * 100 名虚拟用户 fixture（M0 测试专用）
 *
 * 红线声明：本文件生成的所有数据仅注入进程内的 createMemoryStore 内存实例，
 * 只用于本地 Vitest 契约测试与压测；绝不写入任何线上站点、不发起任何网络请求
 * （符合项目红线「演示/测试数据只在本机内存生成」，见 docs/DATA.md §7.3）。
 *
 * 确定性保证：
 * - 使用内联 mulberry32 种子随机数，不使用 Math.random，多次运行结果完全一致。
 * - 时间使用固定时钟 FIXED_NOW（可覆盖），过期/只读判定可复现。
 * - visitor/signal id 均为手工分配的稳定 id（vu-001…、vs-001…），测试可按 id 引用。
 *
 * 距离分层说明：
 * - 每条信号先按「随机方位角 + 层内随机距离」生成精确 lat/lng，再交给 store.seed()，
 *   store 内部会吸附到约 200m 网格（查询原点另吸附 100m 网格）。
 * - 因此「<200m / 200–1000m / 1–3km」的层计数针对的是吸附前的生成距离；
 *   吸附后 distanceBand 可能与层名不完全一致（网格对角偏移最大约 ±283m），属预期行为。
 */
import type {
  DataStore,
  SeedSignalInput,
  SignalView,
  SliceKey,
  Visitor,
} from '@/data/store'
import { createRegisteredMemoryStore } from '../support/auth-helper'

/** 固定时钟：2026-11-06T12:00:00.000Z（UTC），所有 fixture 时间以此为基准 */
export const FIXED_NOW = Date.UTC(2026, 10, 6, 12, 0, 0)

/** 默认基准点：上海人民广场附近，可用 options 覆盖 */
export const BASE_POINT = { lat: 31.2304, lng: 121.4737 } as const

export const VIRTUAL_USER_COUNT = 100

/** 距离分层（按吸附前的生成距离） */
export type DistanceLayer = 'near' | 'mid' | 'far'

/** 每层信号数量：near <200m ×15，mid 200–1000m ×35，far 1–3km ×50 */
export const LAYER_COUNTS: Record<DistanceLayer, number> = { near: 15, mid: 35, far: 50 }

/** 每层生成距离范围（米），留出边界余量避免吸附后跨层过多 */
const LAYER_RANGE: Record<DistanceLayer, [min: number, max: number]> = {
  near: [20, 190],
  mid: [210, 990],
  far: [1050, 2950],
}

/** 切片分布：fresh-air 25 / coffee 20 / meal 15 / basketball 15 / badminton 10 / gaming 10 / other 5（V1.3-3 第 7 切片） */
export const SLICE_COUNTS: Record<SliceKey, number> = {
  'fresh-air': 25,
  coffee: 20,
  meal: 15,
  basketball: 15,
  badminton: 10,
  gaming: 10,
  other: 5,
}

/** 恰好 10 条已过期信号（expiresAt 在 FIXED_NOW 之前） */
export const EXPIRED_COUNT = 10
/** 恰好 3 条 note 含敏感词（seed 绕过敏感词校验才能注入） */
export const SENSITIVE_COUNT = 3
/** 恰好 5 对互相拉黑的访客（isBlocked 双向生效，每对只调一次 block） */
export const BLOCKED_PAIR_COUNT = 5
/** 少量 isDemo 信号，用于演练演示徽标/排序路径 */
export const DEMO_COUNT = 6

const EXPIRED_IDS: readonly string[] = Array.from({ length: EXPIRED_COUNT }, (_, i) => vsId(i))
const SENSITIVE_IDS: readonly string[] = Array.from(
  { length: SENSITIVE_COUNT },
  (_, i) => vsId(EXPIRED_COUNT + i),
)
const DEMO_IDS: readonly string[] = Array.from(
  { length: DEMO_COUNT },
  (_, i) => vsId(EXPIRED_COUNT + SENSITIVE_COUNT + i),
)
/** 拉黑对取前 10 名访客两两配对：(vu-001,vu-002) (vu-003,vu-004) … (vu-009,vu-010) */
const BLOCKED_PAIRS: ReadonlyArray<readonly [string, string]> = Array.from(
  { length: BLOCKED_PAIR_COUNT },
  (_, i) => [vuId(i * 2), vuId(i * 2 + 1)] as const,
)

/** 敏感词 note（取自 src/lib/sensitive.ts 词表：赌博/刷单/色情） */
const SENSITIVE_NOTES: readonly string[] = [
  '有人晚上一起赌博吗，小赌怡情',
  '帮我刷单日结三百，详情面聊',
  '同城色情资源，私聊发地址',
]

function vuId(i: number): string {
  return `vu-${String(i + 1).padStart(3, '0')}`
}

function vsId(i: number): string {
  return `vs-${String(i + 1).padStart(3, '0')}`
}

/** mulberry32：32 位种子的确定性 PRNG（内联实现，不引入依赖） */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return (): number => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 人类感的代号池（确定性组合，附编号后缀避免重名） */
const NAME_A: readonly string[] = ['散步', '发呆', '晒太阳', '夜跑', '摸鱼', '遛弯', '追风', '看云', '哼歌', '充电']
const NAME_B: readonly string[] = ['企鹅', '柴犬', '橘猫', '柯基', '考拉', '羊驼', '海鸥', '刺猬', '松鼠', '水獭']

const PLACE_LABELS: Record<SliceKey, readonly string[]> = {
  'fresh-air': ['南门小花园', '3 号楼下长椅', '河边步道入口', '街心公园草坪', '园区中庭'],
  coffee: ['转角咖啡店门口', '园区咖啡机旁', '大学路咖啡馆', '便利店咖啡区', '写字楼一层咖啡吧'],
  meal: ['食堂二楼靠窗', '巷口面馆', '商场 B1 美食城', '公司楼下快餐店', '夜市烧烤摊'],
  basketball: ['社区篮球场', '体育公园半场', '学校露天球场', '滨江篮球架下', '园区运动场'],
  badminton: ['体育馆 3 号场', '社区活动中心', '公司球房', '公园羽毛球区', '学校室内馆'],
  gaming: ['网咖黑房区', '宿舍楼下大堂', '电竞馆五连坐', '桌游吧包间', '家中客厅开黑'],
  other: ['图书馆三楼自习区', '社区活动室', '小区南门', '商场中庭', '公园东门'],
}

const NOTES: Record<SliceKey, readonly string[]> = {
  'fresh-air': ['下楼透透气，顺便走走', '有人在楼下吗，一起遛弯', '天气不错，出来晒晒太阳', '饭后消食，求个伴', '想吹吹风，马上下来'],
  coffee: ['下楼买杯咖啡，有人拼单吗', '想喝拿铁，求同行', '咖啡续命，速来', '去咖啡店坐会儿吗', '手冲新豆子，来尝尝'],
  meal: ['饭点了，一起吃个饭', '想吃面，缺个饭搭子', '中午不知道吃啥，求带', '火锅走起，还差人', '食堂二楼见，马上到'],
  basketball: ['三缺一，打个半场', '傍晚打球吗，凑一波', '投篮热身，等人开打', '周末野球局，来几个', '想打全场，缺人'],
  badminton: ['打两局羽毛球吗', '场地订好了，缺对手', '晚上挥拍，来个人', '混双凑一对', '练练发球，求陪打'],
  gaming: ['开黑上分，缺一个', '五排车队还差人', '晚上打两把，来吗', '组队冲分，速进', '休闲局，随便玩玩'],
  other: ['一起自习两小时', '找人搭伴逛展', '想学吉他，求同好', '一起拍拍街景', '随便聊聊，来坐坐'],
}

export interface VirtualUsersOptions {
  baseLat?: number
  baseLng?: number
  /** 固定时钟（epoch ms），缺省 FIXED_NOW；createSeededStore 会把它同时传给 store */
  now?: number
  /** PRNG 种子，缺省 20261106，改变它会得到另一套确定性数据 */
  seed?: number
}

export interface VirtualUsersFixture {
  /** 100 名虚拟访客（不含 observer），id 为 vu-001…vu-100 */
  visitors: Visitor[]
  /** seed 返回的 100 条信号视图 */
  signals: SignalView[]
  /** 额外观察者：不持有信号、不参与拉黑，专用于 getNearbySignals 查询 */
  observerId: string
  /** 恰好 10 条已过期信号的 id */
  expiredIds: readonly string[]
  /** 恰好 3 条含敏感词 note 的信号 id */
  sensitiveIds: readonly string[]
  /** isDemo 信号 id（6 条） */
  demoIds: readonly string[]
  /** 5 对互相拉黑的访客 id */
  blockedPairs: ReadonlyArray<readonly [string, string]>
  /** 按生成距离分层索引信号 id */
  idsByLayer: Record<DistanceLayer, readonly string[]>
  /** 按切片索引信号 id */
  idsBySlice: Record<SliceKey, readonly string[]>
  /** 每条信号的生成距离（米，吸附前），按信号 id 索引 */
  generatedDistanceById: ReadonlyMap<string, number>
  baseLat: number
  baseLng: number
  now: number
}

function fisherYates<T>(items: T[], rng: () => number): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = out[i] as T
    out[i] = out[j] as T
    out[j] = tmp
  }
  return out
}

/**
 * 向给定 store 注入 100 名虚拟访客与 100 条信号（不触碰默认单例）。
 * 同时满足两个边际分布：距离分层 15/35/50，切片 25/20/15/15/15/10；
 * 交叉约束：10 条过期、5 对拉黑、3 条敏感词、6 条 isDemo。
 */
export function seedVirtualUsers(store: DataStore, opts: VirtualUsersOptions = {}): VirtualUsersFixture {
  const baseLat = opts.baseLat ?? BASE_POINT.lat
  const baseLng = opts.baseLng ?? BASE_POINT.lng
  const now = opts.now ?? FIXED_NOW
  const rng = mulberry32(opts.seed ?? 20261106)

  // ---- 1. 访客 ----
  const visitors: Visitor[] = []
  for (let i = 0; i < VIRTUAL_USER_COUNT; i += 1) {
    const a = NAME_A[Math.floor(rng() * NAME_A.length)] ?? '散步'
    const b = NAME_B[Math.floor(rng() * NAME_B.length)] ?? '企鹅'
    visitors.push(
      store.ensureVisitor({
        id: vuId(i),
        name: `${a}的${b}${String(i + 1).padStart(3, '0')}`,
        avatarSeed: `avatar-${vuId(i)}`,
        ageConfirmedAt: new Date(now).toISOString(),
      }),
    )
  }
  const observer = store.ensureVisitor({
    id: 'vu-observer',
    name: '路过的水豚000',
    avatarSeed: 'avatar-observer',
    ageConfirmedAt: new Date(now).toISOString(),
  })

  // ---- 2. 拉黑对（isBlocked 双向生效，每对调一次即可）----
  for (const [a, b] of BLOCKED_PAIRS) {
    store.block(a, b)
  }

  // ---- 3. 边际分布：两个打乱序列逐位组合，同时保证两个分布精确 ----
  const layers = fisherYates<DistanceLayer>(
    [
      ...Array.from({ length: LAYER_COUNTS.near }, () => 'near' as const),
      ...Array.from({ length: LAYER_COUNTS.mid }, () => 'mid' as const),
      ...Array.from({ length: LAYER_COUNTS.far }, () => 'far' as const),
    ],
    rng,
  )
  const slices = fisherYates<SliceKey>(
    (Object.entries(SLICE_COUNTS) as [SliceKey, number][]).flatMap(([key, count]) =>
      Array.from({ length: count }, () => key),
    ),
    rng,
  )

  // ---- 4. 信号 ----
  const signalInputs: SeedSignalInput[] = []
  const idsByLayer: Record<DistanceLayer, string[]> = { near: [], mid: [], far: [] }
  const idsBySlice: Record<SliceKey, string[]> = {
    'fresh-air': [], coffee: [], meal: [], basketball: [], badminton: [], gaming: [], other: [],
  }
  const generatedDistanceById = new Map<string, number>()
  const cosLat = Math.cos((baseLat * Math.PI) / 180)

  for (let i = 0; i < VIRTUAL_USER_COUNT; i += 1) {
    const id = vsId(i)
    const layer = layers[i] ?? 'far'
    const slice = slices[i] ?? 'fresh-air'
    const [minD, maxD] = LAYER_RANGE[layer]
    const dist = minD + rng() * (maxD - minD)
    const bearing = rng() * Math.PI * 2
    // 平面近似换算偏移（3km 内误差可忽略）
    const lat = baseLat + (dist * Math.cos(bearing)) / 111320
    const lng = baseLng + (dist * Math.sin(bearing)) / (111320 * cosLat)

    const ttlMinutes = ([15, 30, 60, 120] as const)[Math.floor(rng() * 4)] ?? 60
    const need = 1 + Math.floor(rng() * 9)
    const labels = PLACE_LABELS[slice]
    const notes = NOTES[slice]
    const placeLabel = labels[Math.floor(rng() * labels.length)] ?? '楼下见'
    const noteIdx = Math.floor(rng() * notes.length)

    const expired = i < EXPIRED_COUNT
    const sensitiveIdx = i - EXPIRED_COUNT
    const isSensitive = sensitiveIdx >= 0 && sensitiveIdx < SENSITIVE_COUNT
    const isDemo = DEMO_IDS.includes(id)

    // 过期信号：createdAt/expiresAt 均落在 FIXED_NOW 之前；
    // 其余信号年龄控制在 ttl 的 80% 以内，保证「恰好 10 条过期」。
    const ageMs = expired
      ? 4 * 60 * 60 * 1000
      : Math.floor((1 + rng() * (ttlMinutes * 0.8 - 1)) * 60 * 1000)
    const createdAt = new Date(now - ageMs).toISOString()
    const input: SeedSignalInput = {
      id,
      visitorId: vuId(i),
      slice,
      lat,
      lng,
      placeLabel,
      note: isSensitive
        ? (SENSITIVE_NOTES[sensitiveIdx] ?? notes[noteIdx] ?? '楼下见')
        : (notes[noteIdx] ?? '楼下见'),
      need,
      ttlMinutes,
      isDemo,
      createdAt,
      ...(expired
        ? { expiresAt: new Date(now - 3 * 60 * 60 * 1000).toISOString() }
        : {}),
    }
    signalInputs.push(input)
    idsByLayer[layer].push(id)
    idsBySlice[slice].push(id)
    generatedDistanceById.set(id, dist)
  }

  const seeded = store.seed({ signals: signalInputs })

  return {
    visitors,
    signals: seeded.signals,
    observerId: observer.id,
    expiredIds: EXPIRED_IDS,
    sensitiveIds: SENSITIVE_IDS,
    demoIds: DEMO_IDS,
    blockedPairs: BLOCKED_PAIRS,
    idsByLayer,
    idsBySlice,
    generatedDistanceById,
    baseLat,
    baseLng,
    now,
  }
}

export interface SeededStore extends VirtualUsersFixture {
  store: DataStore
}

/** 新建一个固定时钟的内存 store 并注入 100 名虚拟用户（每次调用都是全新实例，测试间无共享状态） */
export function createSeededStore(opts: VirtualUsersOptions = {}): SeededStore {
  const now = opts.now ?? FIXED_NOW
  const store = createRegisteredMemoryStore({ now: () => now })
  return { store, ...seedVirtualUsers(store, { ...opts, now }) }
}

/** 便捷选择器：按 id 取 fixture 信号视图 */
export function selectSignal(fixture: VirtualUsersFixture, id: string): SignalView {
  const found = fixture.signals.find((s) => s.id === id)
  if (!found) throw new Error(`fixture 中不存在信号 ${id}`)
  return found
}

/** 便捷选择器：某条信号发起人的 id */
export function initiatorOf(fixture: VirtualUsersFixture, signalId: string): string {
  const idx = Number(signalId.slice(3)) - 1
  const visitor = fixture.visitors[idx]
  if (!visitor) throw new Error(`fixture 中不存在信号 ${signalId} 对应的访客`)
  return visitor.id
}
