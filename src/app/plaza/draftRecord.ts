import {
  DRAFTS_MAX,
  POST_ASPECTS,
  POST_IMAGES_MAX,
  POST_MENTIONS_MAX,
  POST_VIDEO_MAX_MS,
  POST_VIDEO_TOLERANCE_MS,
  SLICES,
  isPostCategory,
  type PostAspect,
  type PostCategory,
  type SliceKey,
} from '@/data'
import { isVisitorId } from '@/lib/id'
import { findCity, findPlace } from '@/lib/places'
import { ZOOM_MAX, ZOOM_MIN, type Crop } from '@/app/plaza/crop'

/**
 * 草稿记录的纯逻辑（DATA §38.4）：形状、校验、摘要与排序，不碰 IndexedDB、DOM、React，单测直接引用。
 * 存取（IndexedDB）在 drafts.ts。记录里只有文字、切片、内置城市 / 地点 id、比例、裁剪与媒体的引用 key，
 * 绝不含坐标；搜到的地点（站点模式）不进草稿。
 */
export { DRAFTS_MAX }

/** 正文在抽屉里可以写超（发布时才拦），草稿照样收下，但给个硬上限防坏数据撑爆 */
export const DRAFT_TEXT_HARD_MAX = 5000
export const DRAFT_TITLE_HARD_MAX = 200

/** 一张草稿图：工作副本与缩略图各一份文件（draftMedia 表），这里只记 key 与尺寸、类型 */
export interface DraftImageRecord {
  key: string
  width: number
  height: number
  type: string
  thumbType: string
}

/** 草稿里的视频：原文件与网格缩略帧各一份文件，外加展示框焦点与封面时刻 */
export interface DraftVideoRecord {
  key: string
  width: number
  height: number
  durationMs: number
  posterMs: number
  focalX: number
  focalY: number
  type: string
  thumbType: string
}

export interface DraftRecord {
  id: string
  visitorId: string
  title: string
  text: string
  slice: SliceKey | null
  /** 手动选的内容分区（V1.3-4）；null = 发布时按缺省推导。旧草稿没有这一项，读出来按 null */
  category: PostCategory | null
  /** 内置城市 / 地点 id；null = 不附地点 / 只写城市 */
  cityId: string | null
  placeId: string | null
  /** null = 跟着第一张图或视频自动定 */
  aspect: PostAspect | null
  /** 每张图在各比例下调过的裁剪（key → 比例 → 裁剪） */
  crops: Record<string, Partial<Record<PostAspect, Crop>>>
  images: DraftImageRecord[]
  video: DraftVideoRecord | null
  /** V1.4-6 D2：发帖草稿已选的 `@` 提及用户 ID（旧草稿无此字段，按空数组处理） */
  mentionIds?: string[]
  createdAt: string
  updatedAt: string
}

/** 列表行用的摘要：不带文件 */
export interface DraftSummary {
  id: string
  /** 标题，或正文首行；都没有时为 '' */
  caption: string
  /** 首图缩略图的 key（draftMedia 表）；视频为缩略帧；纯文字为 null */
  coverKey: string | null
  /** 首图 / 视频的比例，用于缩略图 */
  mediaCount: number
  hasVideo: boolean
  slice: SliceKey | null
  updatedAt: string
}

/** draftMedia 表里的 key：同一篇草稿的文件都以草稿 id 开头，删草稿时一次找全 */
export function draftMediaKey(draftId: string, mediaKey: string, part: 'file' | 'thumb'): string {
  return `${draftId}/${mediaKey}/${part}`
}

/** 一篇草稿在 draftMedia 表里占的全部 key */
export function draftMediaKeys(record: Pick<DraftRecord, 'id' | 'images' | 'video'>): string[] {
  const keys: string[] = []
  for (const image of record.images) {
    keys.push(draftMediaKey(record.id, image.key, 'file'), draftMediaKey(record.id, image.key, 'thumb'))
  }
  if (record.video) {
    keys.push(draftMediaKey(record.id, record.video.key, 'file'), draftMediaKey(record.id, record.video.key, 'thumb'))
  }
  return keys
}

/** 有没有值得存的内容：标题、正文、图片、视频任一（只有空白不算） */
export function draftHasContent(input: { title: string; text: string; imageCount: number; hasVideo: boolean }): boolean {
  return input.title.trim() !== '' || input.text.trim() !== '' || input.imageCount > 0 || input.hasVideo
}

/** 标题优先，否则正文第一行非空行；按码点截到 40 */
export function draftCaption(record: Pick<DraftRecord, 'title' | 'text'>): string {
  const title = record.title.trim()
  const source = title || (record.text.split(/\r?\n/).find((line) => line.trim() !== '') ?? '').trim()
  return [...source].slice(0, 40).join('')
}

export function summarizeDraft(record: DraftRecord): DraftSummary {
  const cover = record.video ?? record.images[0] ?? null
  return {
    id: record.id,
    caption: draftCaption(record),
    coverKey: cover ? draftMediaKey(record.id, cover.key, 'thumb') : null,
    mediaCount: record.video ? 1 : record.images.length,
    hasVideo: record.video !== null,
    slice: record.slice,
    updatedAt: record.updatedAt,
  }
}

/** 列表顺序：最近改的在前，同一时刻按 id 稳定排序 */
export function sortDrafts<T extends { id: string; updatedAt: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (a.updatedAt === b.updatedAt ? a.id.localeCompare(b.id) : a.updatedAt < b.updatedAt ? 1 : -1))
}

const SLICE_KEYS = new Set<string>(SLICES.map((slice) => slice.key))
const MEDIA_KEY = /^[0-9a-f-]{8,64}$/
const IMAGE_TYPE = /^image\/[a-z0-9.+-]{1,40}$/
const VIDEO_TYPE = /^video\/[a-z0-9.+-]{1,40}$/
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/

function isIso(value: unknown): value is string {
  return typeof value === 'string' && ISO.test(value) && !Number.isNaN(Date.parse(value))
}

function isSide(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 20_000
}

function isUnit(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
}

function parseCrop(value: unknown): Crop | null {
  if (typeof value !== 'object' || value === null) return null
  const { zoom, cx, cy } = value as Record<string, unknown>
  if (typeof zoom !== 'number' || !Number.isFinite(zoom) || zoom < ZOOM_MIN || zoom > ZOOM_MAX) return null
  if (!isUnit(cx) || !isUnit(cy)) return null
  return { zoom, cx, cy }
}

function parseImage(value: unknown): DraftImageRecord | null {
  if (typeof value !== 'object' || value === null) return null
  const { key, width, height, type, thumbType } = value as Record<string, unknown>
  if (typeof key !== 'string' || !MEDIA_KEY.test(key)) return null
  if (!isSide(width) || !isSide(height)) return null
  if (typeof type !== 'string' || !IMAGE_TYPE.test(type)) return null
  if (typeof thumbType !== 'string' || !IMAGE_TYPE.test(thumbType)) return null
  return { key, width, height, type, thumbType }
}

function parseVideo(value: unknown): DraftVideoRecord | null {
  if (typeof value !== 'object' || value === null) return null
  const { key, width, height, durationMs, posterMs, focalX, focalY, type, thumbType } = value as Record<string, unknown>
  if (typeof key !== 'string' || !MEDIA_KEY.test(key)) return null
  if (!isSide(width) || !isSide(height)) return null
  if (
    typeof durationMs !== 'number' ||
    !Number.isInteger(durationMs) ||
    durationMs < 1 ||
    durationMs > POST_VIDEO_MAX_MS + POST_VIDEO_TOLERANCE_MS
  ) {
    return null
  }
  if (typeof posterMs !== 'number' || !Number.isFinite(posterMs) || posterMs < 0 || posterMs > durationMs) return null
  if (!isUnit(focalX) || !isUnit(focalY)) return null
  if (typeof type !== 'string' || !VIDEO_TYPE.test(type)) return null
  if (typeof thumbType !== 'string' || !IMAGE_TYPE.test(thumbType)) return null
  return { key, width, height, durationMs, posterMs, focalX, focalY, type, thumbType }
}

/**
 * 读出来的一条记录 → 草稿；任何一项不合规就整条不认（返回 null，调用方当作没有并清掉）。
 * 地点只认内置 id，且地点必须属于该城市；visitorId 必须是本人。
 */
export function parseDraftRecord(value: unknown, visitorId: string): DraftRecord | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  if (!isVisitorId(v.id) || v.visitorId !== visitorId) return null
  if (typeof v.title !== 'string' || [...v.title].length > DRAFT_TITLE_HARD_MAX) return null
  if (typeof v.text !== 'string' || [...v.text].length > DRAFT_TEXT_HARD_MAX) return null
  if (v.slice !== null && (typeof v.slice !== 'string' || !SLICE_KEYS.has(v.slice))) return null
  // 分区是 V1.3-4 新增的可选项：缺失或不认识的值按 null（发布时缺省推导），不因此丢整篇草稿
  const category = isPostCategory(v.category) ? v.category : null
  if (v.cityId !== null && (typeof v.cityId !== 'string' || !findCity(v.cityId))) return null
  if (v.placeId !== null) {
    if (typeof v.placeId !== 'string' || typeof v.cityId !== 'string') return null
    if (findPlace(v.placeId)?.cityId !== v.cityId) return null
  }
  if (v.aspect !== null && !(POST_ASPECTS as readonly unknown[]).includes(v.aspect)) return null
  if (!isIso(v.createdAt) || !isIso(v.updatedAt)) return null
  if (!Array.isArray(v.images) || v.images.length > POST_IMAGES_MAX) return null
  const images: DraftImageRecord[] = []
  const seen = new Set<string>()
  for (const raw of v.images as unknown[]) {
    const image = parseImage(raw)
    if (!image || seen.has(image.key)) return null
    seen.add(image.key)
    images.push(image)
  }
  const video = v.video === null ? null : parseVideo(v.video)
  if (v.video !== null && !video) return null
  if (video && images.length > 0) return null
  const crops: DraftRecord['crops'] = {}
  if (typeof v.crops === 'object' && v.crops !== null && !Array.isArray(v.crops)) {
    for (const [key, perAspect] of Object.entries(v.crops as Record<string, unknown>)) {
      if (!seen.has(key) || typeof perAspect !== 'object' || perAspect === null) continue
      const entry: Partial<Record<PostAspect, Crop>> = {}
      for (const aspect of POST_ASPECTS) {
        const crop = parseCrop((perAspect as Record<string, unknown>)[aspect])
        if (crop) entry[aspect] = crop
      }
      crops[key] = entry
    }
  }
  // V1.4-6 D2：发帖 @ 提及 ID，旧草稿缺失按 undefined，非法项静默跳过
  let mentionIds: string[] | undefined
  if (Array.isArray(v.mentionIds)) {
    const uniq = new Set<string>()
    const valid: string[] = []
    for (const item of v.mentionIds) {
      if (typeof item !== 'string' || !isVisitorId(item) || item === visitorId || uniq.has(item)) continue
      uniq.add(item)
      valid.push(item)
      if (valid.length >= POST_MENTIONS_MAX) break
    }
    if (valid.length > 0) mentionIds = valid
  }
  return {
    id: v.id,
    visitorId,
    title: v.title,
    text: v.text,
    slice: v.slice as SliceKey | null,
    category,
    cityId: v.cityId as string | null,
    placeId: v.placeId as string | null,
    aspect: v.aspect as PostAspect | null,
    crops,
    images,
    video,
    ...(mentionIds ? { mentionIds } : {}),
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
  }
}
