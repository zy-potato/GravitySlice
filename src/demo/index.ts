import {
  SLICES,
  TTL_MINUTES,
  store as defaultStore,
  type SeedSignalInput,
  type SeedVisitorInput,
  type SliceKey,
  type TtlMinutes,
} from '@/data'
import { snapToGrid } from '@/lib/grid'
import { haversineMeters } from '@/lib/haversine'
import { nearestCity } from '@/lib/places'
import { NAME_ADJECTIVES, NAME_ANIMALS, SLICE_PHRASES } from './phrases'
import { demoPostSourceFor } from './posts'
import { createRng, hashString, type Rng } from './random'
import { notifyDemoCleared, recordDemo, takeDemo, type DemoStore } from './registry'

export type { DemoStore } from './registry'
export * from './partner'
export * from './posts'
export * from './post-media'

export interface DemoOptions {
  origin: { lat: number; lng: number }
  count?: number
  /** 远距离组条数（5–45km，同城视图用）；缺省 14，须为切片数（7）的倍数，0 不生成 */
  farCount?: number
  seed?: number
  store?: DemoStore
}

export interface DemoResult {
  visitorIds: string[]
  signalIds: string[]
  count: number
}

/** 每切片 5 条（V1.3-3 起 7 个切片，原 6 × 5 = 30）；远距离组每切片 2 条 */
const DEFAULT_COUNT = 5 * SLICES.length
const DEFAULT_FAR_COUNT = 2 * SLICES.length
const SIGNAL_GRID_METERS = 200
const ORIGIN_GRID_METERS = 100
const METERS_PER_DEGREE_LAT = 111320
const MAX_PLACEMENT_ATTEMPTS = 64

type Tier = 'lead' | 'near' | 'mid' | 'far' | 'city-a' | 'city-b'

/**
 * 引用演示帖的演示信号（DATA §27.3）：前 SOURCE_SIGNAL_COUNT 个切片（缺省切片「下楼放风」在第 0 个）各自第 0 名的那条。
 * 缺省切片的那条放在 'lead' 档（~200m 档位），附近列表里至多排在同切片另一条近距离信号之后，稳在前 3
 */
const SOURCE_SIGNAL_COUNT = 3
const DEFAULT_SLICE_INDEX = 0

/**
 * 每档的目标距离（生成用）与验收距离（按吸附后实际距离判定）。
 * 验收边界离契约边界留 10m，避免浮点误差让信号落到半径外。
 */
const TIERS: Record<Tier, { target: [number, number]; accept: [number, number] }> = {
  // 落在 ~200m 档位（100–300m），两端留余量
  lead: { target: [150, 270], accept: [110, 290] },
  near: { target: [150, 480], accept: [80, 490] },
  mid: { target: [600, 1900], accept: [510, 1990] },
  far: { target: [2100, 2900], accept: [2010, 2990] },
  // 同城远距离组：5–10km 与 10–45km（边界同样留余量）
  'city-a': { target: [5300, 9500], accept: [5100, 9900] },
  'city-b': { target: [10500, 44000], accept: [10100, 44500] },
}

const MINUTE_MS = 60_000

export function seedFromOrigin(origin: { lat: number; lng: number }): number {
  return hashString(`${origin.lat.toFixed(6)},${origin.lng.toFixed(6)}`)
}

/** 只删本模块生成过的演示信号与演示访客；并让演示伙伴取消尚未触发的动作（DATA §16.3） */
export function clearDemoSignals(store: DemoStore = defaultStore): void {
  notifyDemoCleared(store)
  const entry = takeDemo(store)
  if (!entry) return
  store.prune({ signalIds: entry.signalIds, visitorIds: entry.visitorIds })
}

/**
 * 以访客原点为中心生成演示信号（只进本机内存，绝不写公共数据）。
 * 同一 origin（或 seed）重复调用结果一致：先清后建，id、代号、文案、相对剩余时间都确定。
 */
export function generateDemoSignals(options: DemoOptions): DemoResult {
  const store = options.store ?? defaultStore
  const count = options.count ?? DEFAULT_COUNT
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError('count 需要是非负整数')
  }
  const farCount = options.farCount ?? DEFAULT_FAR_COUNT
  if (!Number.isInteger(farCount) || farCount < 0 || farCount % SLICES.length !== 0) {
    throw new RangeError(`farCount 需要是 ${SLICES.length} 的倍数（可为 0）`)
  }
  const seed = (options.seed ?? seedFromOrigin(options.origin)) >>> 0
  const rng = createRng(seed)
  // 远距离组用独立随机流，保证 farCount 变化不改变近距离组的结果
  const farRng = createRng((seed ^ 0x9e3779b9) >>> 0)
  const tag = seed.toString(36)

  clearDemoSignals(store)
  if (count === 0 && farCount === 0) return { visitorIds: [], signalIds: [], count: 0 }

  const total = count + farCount
  const visitorIds = Array.from({ length: total }, (_, i) => `demo-v-${tag}-${i}`)
  const signalIds = Array.from({ length: total }, (_, i) => `demo-s-${tag}-${i}`)
  // 先登记再写入：即使写入中途失败，下次清理也能把半成品删干净
  recordDemo(store, { visitorIds, signalIds, nearCount: count })

  const names = rng.shuffle(NAME_ADJECTIVES.flatMap((adj) => NAME_ANIMALS.map((animal) => `${adj}的${animal}`)))
  const visitors: SeedVisitorInput[] = visitorIds.map((id, i) => ({
    id,
    name: names[i % names.length] ?? '散步的企鹅',
    avatarSeed: `${id}-${Math.floor((i < count ? rng : farRng).next() * 0xffffffff).toString(36)}`,
    isDemo: true,
  }))
  // store 未暴露时钟，但 ensureVisitor 的 createdAt 就是数据层时钟（演示访客刚被清掉，必为新建）
  const seeded = store.seed({ visitors })
  const createdAt = seeded.visitors[0]?.createdAt
  const nowMs = createdAt ? Date.parse(createdAt) : Number.NaN
  if (Number.isNaN(nowMs)) throw new RangeError('无法读取数据层时钟')

  const queryOrigin = snapToGrid(options.origin.lat, options.origin.lng, ORIGIN_GRID_METERS)
  // 引用的演示帖按原点所在城市（取不到按演示帖的缺省城市）；演示帖还没生成时引用读成 null（DATA §27.3）
  const cityId = nearestCity(queryOrigin.lat, queryOrigin.lng)?.id ?? null
  const sliceDecks = new Map<SliceKey, { places: string[]; notes: string[] }>()
  for (const slice of SLICES) {
    const phrases = SLICE_PHRASES[slice.key]
    sliceDecks.set(slice.key, { places: rng.shuffle(phrases.places), notes: rng.shuffle(phrases.notes) })
  }

  const signals: SeedSignalInput[] = signalIds.map((id, i) => {
    const sliceIndex = (i >= count ? i - count : i) % SLICES.length
    const rank = Math.floor(i / SLICES.length)
    const slice = SLICES[sliceIndex]!.key
    const deck = sliceDecks.get(slice)!
    const isFar = i >= count
    const r = isFar ? farRng : rng
    // 远距离组名次从 0 重新数；文案牌组接在近距离组之后取，避免与近距离重复
    const farRank = Math.floor((i - count) / SLICES.length)
    const source = !isFar && rank === 0 && sliceIndex < SOURCE_SIGNAL_COUNT ? demoPostSourceFor(cityId, slice) : null
    const tier = isFar
      ? farRank < Math.ceil(farCount / SLICES.length / 2)
        ? 'city-a'
        : 'city-b'
      : source && sliceIndex === DEFAULT_SLICE_INDEX
        ? 'lead'
        : tierFor(rng, sliceIndex, rank)
    const phraseRank = isFar ? Math.ceil(count / SLICES.length) + farRank : rank
    const point = placePoint(r, queryOrigin, tier)
    const remainingMs = remainingFor(r, isFar ? farRank : rank)
    const ttlMinutes = ttlFor(r, remainingMs)
    const expiresAtMs = nowMs + remainingMs
    const [needMin, needMax] = SLICE_PHRASES[slice].need
    return {
      id,
      visitorId: visitorIds[i]!,
      slice,
      lat: point.lat,
      lng: point.lng,
      placeLabel: deck.places[phraseRank % deck.places.length]!,
      // 引用演示帖的那几条也用该切片的演示短语（设计审查 D）：用帖子标题会和访客自己转出的信号、广场卡片撞成两条一样的话，
      // 关联只靠卡片上「来自一篇帖子」那一行
      note: deck.notes[phraseRank % deck.notes.length]!,
      need: r.int(needMin, needMax),
      ttlMinutes,
      isDemo: true,
      createdAt: new Date(expiresAtMs - ttlMinutes * MINUTE_MS).toISOString(),
      expiresAt: new Date(expiresAtMs).toISOString(),
      sourcePostId: source?.postId ?? null,
    }
  })
  // 演示伙伴要以演示访客身份回应，回应要求已确认年满 18 岁；用同一时钟补上确认时刻
  store.seed({ visitors: visitorIds.map((id) => ({ id, ageConfirmedAt: createdAt })), signals })

  return { visitorIds: [...visitorIds], signalIds: [...signalIds], count }
}

/**
 * 每切片按名次分档：第 0 条近（保证 500m 半径不空），第 1 条前三个切片近、其余中，
 * 第 2、3 条中，第 4 条远；count=30 时近 9 / 中 15 / 远 6。超出 30 条的部分随机分档。
 */
function tierFor(rng: Rng, sliceIndex: number, rank: number): Tier {
  if (rank === 0) return 'near'
  if (rank === 1) return sliceIndex < 3 ? 'near' : 'mid'
  if (rank === 2 || rank === 3) return 'mid'
  if (rank === 4) return 'far'
  return rng.pick<Tier>(['near', 'mid', 'mid', 'far'])
}

/** 剩余 6–88 分钟（契约 5–90，两端留余量）；每切片第 0 条 >30 分钟 */
function remainingFor(rng: Rng, rank: number): number {
  const minMinutes = rank === 0 ? 35 : 6
  return Math.round(rng.range(minMinutes, 88) * MINUTE_MS)
}

/** 有效期只取能覆盖剩余时间的档位，保证 createdAt 不晚于现在 */
function ttlFor(rng: Rng, remainingMs: number): TtlMinutes {
  const options = TTL_MINUTES.filter((ttl) => ttl * MINUTE_MS >= remainingMs)
  return rng.pick(options.length > 0 ? options : [120])
}

/**
 * 在查询原点周围按档位取点，并按「吸附 200m 后与 100m 原点的实际距离」验收，
 * 不达标就换方位重试；返回的已是网格坐标，不产生任何精确位置。
 */
function placePoint(rng: Rng, origin: { lat: number; lng: number }, tier: Tier): { lat: number; lng: number } {
  const { target, accept } = TIERS[tier]
  let best: { lat: number; lng: number } | null = null
  let bestGap = Number.POSITIVE_INFINITY
  for (let attempt = 0; attempt < MAX_PLACEMENT_ATTEMPTS; attempt += 1) {
    const distance = rng.range(target[0], target[1])
    const bearing = rng.range(0, 2 * Math.PI)
    const lat = origin.lat + (distance * Math.cos(bearing)) / METERS_PER_DEGREE_LAT
    const lng =
      origin.lng +
      (distance * Math.sin(bearing)) / (METERS_PER_DEGREE_LAT * Math.cos((origin.lat * Math.PI) / 180))
    const snapped = snapToGrid(lat, lng, SIGNAL_GRID_METERS)
    const actual = haversineMeters(origin.lat, origin.lng, snapped.lat, snapped.lng)
    if (actual >= accept[0] && actual <= accept[1]) return snapped
    const gap = actual < accept[0] ? accept[0] - actual : actual - accept[1]
    if (gap < bestGap) {
      best = snapped
      bestGap = gap
    }
  }
  return best ?? snapToGrid(origin.lat, origin.lng, SIGNAL_GRID_METERS)
}
