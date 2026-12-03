/**
 * 广场轻量个性化推荐（V1.2-4b R1/R2）纯计算核心与脏标记工具：
 * 设计说明（LEARNING §2）：
 * 1. 全模块零坐标、零性别年龄：仅处理 6 官方切片、小写 #标签、CITIES 白名单粗粒度城市 ID 与站内互动梯度；
 * 2. 7 天半衰期指数衰减（exp(-ln(2) * ageDays / 7)）：近一周交互权重自然高于三周前旧偏好，无需定时离线批处理；
 * 3. 重排打散按「严格（同作者不连出 + 同分区最多连 2 + 15%-20% 新帖探索槽）-> 放宽分区 -> 兜底」逐级降级，
 *    既打破信息茧房，又保证小候选集下绝不漏帖。
 * 4. V1.3-4：广场与信号解耦，亲和与打散维度由信号切片改为 6 个内容分区；信号/碰面事件没有分区，
 *    按 defaultPostCategory 的切片映射折算（如篮球 → 运动户外），slice_weights 继续计算但不再参与打分。
 */
import { defaultPostCategory, type PostCategory, type SliceKey } from '@/data/constants'
import { CITIES } from '@/lib/places'

import type { RedisClient } from '../redis/client'

export const PROFILE_HALF_LIFE_DAYS = 7
export const PROFILE_WINDOW_DAYS = 30
export const PROFILE_REDIS_TTL_SEC = 600
/** V1.3-4 画像结构新增 categoryWeights：缓存键升版，旧结构缓存自然过期不被误读 */
export const PROFILE_REDIS_PREFIX = 'gs:rec:profile:v2:'
export const PROFILE_PG_FRESH_MS = 5 * 60_000
export const REC_FEED_REDIS_TTL_SEC = 600
export const REC_SEEN_WINDOW_MS = 24 * 60 * 60_000
export const REC_SEEN_MAX = 500
export const REC_EXPLORE_MAX_AGE_MS = 48 * 60 * 60_000
export const REC_MAX_SNAPSHOT_ITEMS = 200

const DAY_MS = 24 * 60 * 60_000
const HOUR_MS = 60 * 60_000
const SLICE_MIN = -30
const SLICE_MAX = 100
const TAG_MIN = -20
const TAG_MAX = 60
const TOP_TAGS_KEEP = 30

const VALID_CITY_IDS = new Set(CITIES.map((c) => c.id))
const CITY_BY_NAME_PREFIX = CITIES.map((c) => ({
  id: c.id,
  shortName: c.name.replace(/市$/, ''),
  fullName: c.name,
}))

export type ProfileSignalEventKind =
  | 'meetup'
  | 'conversion'
  | 'signal_create'
  | 'signal_respond'
  | 'favorite'
  | 'comment'
  | 'post_create'
  | 'like'
  | 'view'
  | 'feedback_less'
  | 'feedback_not_interested'

const EVENT_BASE_WEIGHT: Record<ProfileSignalEventKind, number> = {
  meetup: 6.0,
  conversion: 5.0,
  signal_create: 4.0,
  signal_respond: 4.0,
  favorite: 3.0,
  comment: 2.5,
  post_create: 2.5,
  like: 1.5,
  view: 0.5,
  feedback_less: -6.0,
  feedback_not_interested: -3.0,
}

export interface ProfileEvent {
  kind: ProfileSignalEventKind
  slice: SliceKey | null
  /** 帖子类事件的内容分区；信号/碰面事件缺省，按切片映射折算 */
  category?: PostCategory | null
  tags?: readonly string[]
  cityId?: string | null
  placeLabel?: string | null
  atMs: number
}

export interface UserInterestProfile {
  userId: string
  sliceWeights: Partial<Record<SliceKey, number>>
  /** V1.3-4 分区亲和权重（打分与 pref_category 召回用） */
  categoryWeights: Partial<Record<PostCategory, number>>
  tagWeights: Record<string, number>
  homeCityId: string | null
  interactionCount: number
  computedAt: string
}

export type SocialHopTier = 'none' | 'second_degree' | 'following' | 'mutual' | 'buddy'

export interface RecommendCandidate {
  id: string
  authorId: string
  slice: SliceKey | null
  category: PostCategory
  cityId: string | null
  tags: readonly string[]
  likeCount: number
  commentCount: number
  signalCount: number
  meetCount: number
  createdAtMs: number
  relationTier: SocialHopTier
  isExploreCandidate: boolean
  seenAtMs: number | null
}

export interface ScoredCandidate<T extends RecommendCandidate = RecommendCandidate> {
  item: T
  score: number
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val))
}

function round2(val: number): number {
  return Math.round(val * 100) / 100
}

/** 7 天半衰期指数衰减因子（钳位在 [0.05, 1]） */
export function decayFactor(ageMs: number): number {
  const safeDays = Math.max(0, ageMs) / DAY_MS
  return Math.max(0.05, Math.exp((-Math.LN2 * safeDays) / PROFILE_HALF_LIFE_DAYS))
}

/** 仅从粗粒度城市 ID 或 place_label 前缀提取白名单 CITIES 城市 ID，绝不接触坐标 */
export function inferWhitelistCityId(cityId?: string | null, placeLabel?: string | null): string | null {
  if (cityId && VALID_CITY_IDS.has(cityId)) return cityId
  if (typeof placeLabel === 'string' && placeLabel.trim()) {
    const trimmed = placeLabel.trim()
    for (const c of CITY_BY_NAME_PREFIX) {
      if (trimmed.startsWith(c.fullName) || trimmed.startsWith(c.shortName)) {
        return c.id
      }
    }
  }
  return null
}

/** 根据近 30 天站内事件聚合轻量规则画像（零坐标、零性别年龄） */
export function buildInterestProfileFromEvents(
  userId: string,
  events: readonly ProfileEvent[],
  nowMs: number,
): UserInterestProfile {
  const sliceScores = new Map<SliceKey, number>()
  const categoryScores = new Map<PostCategory, number>()
  const tagScores = new Map<string, number>()
  const cityCounts = new Map<string, number>()
  const windowCutoffMs = nowMs - PROFILE_WINDOW_DAYS * DAY_MS

  let interactionCount = 0
  for (const ev of events) {
    if (!Number.isFinite(ev.atMs) || ev.atMs < windowCutoffMs) continue
    interactionCount += 1
    const base = EVENT_BASE_WEIGHT[ev.kind]
    const w = base * decayFactor(nowMs - ev.atMs)

    if (ev.slice) {
      sliceScores.set(ev.slice, (sliceScores.get(ev.slice) ?? 0) + w)
    }
    const category = ev.category ?? (ev.slice ? defaultPostCategory({ video: null, slice: ev.slice }) : null)
    if (category) {
      categoryScores.set(category, (categoryScores.get(category) ?? 0) + w)
    }
    if (ev.tags && ev.tags.length > 0) {
      for (const rawTag of ev.tags) {
        const t = rawTag.trim().toLowerCase()
        if (!t) continue
        tagScores.set(t, (tagScores.get(t) ?? 0) + w)
      }
    }
    if (base > 0) {
      const cid = inferWhitelistCityId(ev.cityId, ev.placeLabel)
      if (cid) {
        cityCounts.set(cid, (cityCounts.get(cid) ?? 0) + 1)
      }
    }
  }

  const sliceWeights: Partial<Record<SliceKey, number>> = {}
  for (const [slice, score] of sliceScores.entries()) {
    const rounded = round2(clamp(score, SLICE_MIN, SLICE_MAX))
    if (rounded !== 0) sliceWeights[slice] = rounded
  }
  const categoryWeights: Partial<Record<PostCategory, number>> = {}
  for (const [category, score] of categoryScores.entries()) {
    const rounded = round2(clamp(score, SLICE_MIN, SLICE_MAX))
    if (rounded !== 0) categoryWeights[category] = rounded
  }

  const sortedTags = [...tagScores.entries()]
    .map(([tag, score]) => [tag, round2(clamp(score, TAG_MIN, TAG_MAX))] as const)
    .filter(([, score]) => score !== 0)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .slice(0, TOP_TAGS_KEEP)

  const tagWeights: Record<string, number> = {}
  for (const [tag, score] of sortedTags) {
    tagWeights[tag] = score
  }

  let homeCityId: string | null = null
  let bestCityCount = 0
  for (const [cid, count] of cityCounts.entries()) {
    if (count > bestCityCount) {
      bestCityCount = count
      homeCityId = cid
    }
  }

  return {
    userId,
    sliceWeights,
    categoryWeights,
    tagWeights,
    homeCityId,
    interactionCount,
    computedAt: new Date(nowMs).toISOString(),
  }
}

const RELATION_BONUS: Record<SocialHopTier, number> = {
  none: 0,
  second_degree: 1.2,
  following: 2.2,
  mutual: 3.5,
  buddy: 5.0,
}

/** 个性化粗排打分：基础时间衰减热度 + 切片/标签亲和 + 同城 + 一二度关系 + 新帖探索 - 已曝光惩罚 */
export function scoreCandidate(
  candidate: RecommendCandidate,
  profile: UserInterestProfile,
  nowMs: number,
): number {
  const ageHours = Math.max(0, (nowMs - candidate.createdAtMs) / HOUR_MS)
  const engagement =
    candidate.likeCount * 1.0 +
    candidate.commentCount * 2.0 +
    candidate.signalCount * 3.0 +
    candidate.meetCount * 4.0 +
    0.5
  const baseHot = (Math.log1p(engagement) / Math.pow(ageHours + 2.0, 0.7)) * 10.0

  const categoryAffinity = (profile.categoryWeights?.[candidate.category] ?? 0) * 0.25

  let tagAffinity = 0
  for (const rawTag of candidate.tags) {
    const w = profile.tagWeights[rawTag.toLowerCase()]
    if (w !== undefined) tagAffinity += w * 0.2
  }
  tagAffinity = clamp(tagAffinity, -8, 12)

  const cityBonus = profile.homeCityId && candidate.cityId === profile.homeCityId ? 2.5 : 0
  const relationBonus = RELATION_BONUS[candidate.relationTier]
  const exploreBonus =
    candidate.isExploreCandidate && ageHours <= 48 && candidate.likeCount <= 5 ? 1.2 : 0

  // 已曝光帖子排在未曝光帖子之后；若未曝光不足需兜底，越早曝光的越优先返回
  let seenPenalty = 0
  if (candidate.seenAtMs !== null) {
    const sinceSeenHours = Math.max(0, (nowMs - candidate.seenAtMs) / HOUR_MS)
    seenPenalty = -1000 + Math.min(24, sinceSeenHours) * 0.2
  }

  return round2(baseHot + categoryAffinity + tagAffinity + cityBonus + relationBonus + exploreBonus + seenPenalty)
}

/**
 * R2 重排打散（V1.2-4b）：
 * 1. 同作者不连出；
 * 2. 未指定分区筛选时，同分区最多连续出现 2 条（V1.3-4 由切片改为内容分区）；
 * 3. 15%–20% 新帖探索穿插（每 5 条的末位 index=4,9,14... 优先放 48h 探索池非主导切片高分帖）；
 * 4. 候选不足时按「放宽切片连出 -> 放宽同作者连出」优雅降级，确保不丢帖。
 */
export function rerankCandidates<T extends RecommendCandidate>(
  scored: readonly ScoredCandidate<T>[],
  options: { limit: number; hasCategoryFilter: boolean; dominantCategory?: PostCategory | null },
): T[] {
  const maxItems = Math.min(scored.length, Math.max(options.limit, REC_MAX_SNAPSHOT_ITEMS))
  const pool = [...scored].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    if (b.item.createdAtMs !== a.item.createdAtMs) return b.item.createdAtMs - a.item.createdAtMs
    return a.item.id.localeCompare(b.item.id)
  })

  const picked: T[] = []
  const used = new Array<boolean>(pool.length).fill(false)

  const violatesAuthor = (cand: T): boolean => {
    const prev = picked[picked.length - 1]
    return Boolean(prev && prev.authorId === cand.authorId)
  }

  const violatesSliceRun = (cand: T): boolean => {
    if (options.hasCategoryFilter || picked.length < 2) return false
    const p1 = picked[picked.length - 1]
    const p2 = picked[picked.length - 2]
    return p1?.category === cand.category && p2?.category === cand.category
  }

  const pickByPredicate = (predicate: (c: T) => boolean): number => {
    for (let i = 0; i < pool.length; i += 1) {
      if (used[i]) continue
      if (predicate(pool[i]!.item)) return i
    }
    return -1
  }

  for (let slot = 0; slot < maxItems; slot += 1) {
    const isExploreSlot = slot % 5 === 4
    let chosenIdx = -1

    if (isExploreSlot) {
      // 探索槽：优先挑 48h 内未曝光且非主导切片的新帖，同时遵守作者与切片打散
      chosenIdx = pickByPredicate(
        (c) =>
          c.isExploreCandidate &&
          c.seenAtMs === null &&
          (!options.dominantCategory || c.category !== options.dominantCategory) &&
          !violatesAuthor(c) &&
          !violatesSliceRun(c),
      )
      if (chosenIdx < 0) {
        chosenIdx = pickByPredicate(
          (c) => c.isExploreCandidate && c.seenAtMs === null && !violatesAuthor(c) && !violatesSliceRun(c),
        )
      }
      if (chosenIdx < 0) {
        chosenIdx = pickByPredicate((c) => c.isExploreCandidate && !violatesAuthor(c))
      }
    }

    if (chosenIdx < 0) {
      // Level 0：严格遵守同作者不连出 + 同切片最多连 2 条
      chosenIdx = pickByPredicate((c) => !violatesAuthor(c) && !violatesSliceRun(c))
    }
    if (chosenIdx < 0) {
      // Level 1：仅遵守同作者不连出
      chosenIdx = pickByPredicate((c) => !violatesAuthor(c))
    }
    if (chosenIdx < 0) {
      // Level 2：兜底取剩余最高分
      chosenIdx = pickByPredicate(() => true)
    }
    if (chosenIdx < 0) break

    used[chosenIdx] = true
    picked.push(pool[chosenIdx]!.item)
  }

  return picked
}

/** 异步置脏用户推荐画像并失效 Redis 画像缓存（best-effort，不阻塞主事务） */
export async function markRecommendProfileDirty(redis: RedisClient, userId: string): Promise<void> {
  if (!userId) return
  try {
    await Promise.all([
      redis.set(`gs:rec:dirty:${userId}`, '1', 'EX', PROFILE_REDIS_TTL_SEC),
      redis.del(`${PROFILE_REDIS_PREFIX}${userId}`),
    ])
  } catch {
    // 推荐缓存失效属于旁路加速优化，Redis 瞬断不影响主业务正确性
  }
}
