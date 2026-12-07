import crypto from 'node:crypto'
import type { PoolClient } from 'pg'
import {
  PLACE_CITY_MAX,
  POST_ASPECT_DEFAULT,
  POST_EDIT_MAX,
  POST_EDIT_WINDOW_MS,
  POST_IMAGE_SIDE_MAX,
  POST_IMAGES_MAX,
  POST_MENTIONS_MAX,
  POST_REF_MAX,
  POST_TEXT_MAX,
  POST_TITLE_MAX,
  SEARCHED_PLACE_NAME_MAX,
  SLICES,
  closestPostAspect,
  isPostAspect,
  normalizePostText,
  sensitiveText,
  type CreatePostInput,
  type PostAspect,
  type PostImage,
  type PostVideo,
  type PostView,
  type SearchedPlace,
  type SliceKey,
  type VisitorPublic,
  defaultPostCategory,
  isPostCategory,
  type PostCategory,
} from '@/data/constants'
import { DataError } from '@/data/errors'
import { CITIES, PLACES } from '@/lib/places'
import { containsSensitive } from '@/lib/sensitive'
import { STRIPPED_CHARS } from '@/lib/searchText'
import { extractPostTags } from '@/lib/tags'

import { hmacSha256Hex } from '../security/crypto'
import { isUuid, toIso, toIsoRequired, toVisitorPublic, type Queryable } from './signal.shared'

export const POST_INVALID = '内容有误，换一个再试'
export const POST_HOURLY_LIMIT = 10
export const POST_HOURLY_WINDOW_MS = 60 * 60_000
export const POST_AUTO_HIDE_REPORTS = 3
export const COMMENT_AUTO_HIDE_REPORTS = 3
export const API_POSTS_PAGE_DEFAULT = 20

const DEMO_IMAGE_REF = /^\/demo\/plaza\/[a-z0-9-]+\.(webp|svg)$/
export const API_IMAGE_REF = /^\/api\/post-images\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\?variant=thumb)?$/i
export const API_VIDEO_REF = /^\/api\/videos\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i
export const API_VIDEO_POSTER_REF = /^\/api\/videos\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/poster$/i

export interface PostRow {
  id: string
  author_id: string
  title: string | null
  text: string
  aspect: PostAspect
  slice: SliceKey | null
  /** V1.3-4 内容分区（0011） */
  category: PostCategory
  /** V1.3-4 后台加精时刻；null = 未加精 */
  featured_at: Date | string | null
  city_id: string | null
  place_id: string | null
  searched_place_name: string | null
  searched_place_city: string | null
  place_label: string | null
  like_count: number
  comment_count: number
  signal_count: number
  meet_count: number
  view_count: number
  edit_count: number
  edited_at: Date | string | null
  auto_hidden: boolean
  is_demo: boolean
  created_at: Date | string
}

export interface PostImageRow {
  id: string
  uploader_id: string
  post_id: string | null
  position: number | null
  status: 'presigned' | 'ready' | 'attached'
  mime_type: string
  staging_key: string
  object_key: string | null
  thumb_key: string | null
  width: number
  height: number
  byte_size: number
  created_at: Date | string
  confirmed_at: Date | string | null
}

/**
 * 帖子对查看者是否可见的统一 SQL 谓词（DATA §25.1）：
 * 作者本人恒可见；否则要求未被自动隐藏（<3 人举报）、本人未举报过且与作者无双向拉黑。
 */
export function visiblePostWhereSql(alias: string, viewerParam: string): string {
  return `(
    ${alias}.author_id = ${viewerParam}
    OR (
      ${alias}.auto_hidden = false
      AND NOT EXISTS (
        SELECT 1 FROM blocks b
        WHERE (b.blocker_id = ${viewerParam} AND b.blocked_id = ${alias}.author_id)
           OR (b.blocker_id = ${alias}.author_id AND b.blocked_id = ${viewerParam})
      )
      AND NOT EXISTS (
        SELECT 1 FROM reports r
        WHERE r.reporter_id = ${viewerParam} AND r.target_type = 'post' AND r.target_id = ${alias}.id
      )
    )
  )`
}

/**
 * 评论对查看者是否可见的统一 SQL 谓词（DATA §26.1）：
 * 评论作者可见自己的评论（上层仍需确保帖子及父评论对其可见）；他人要求未被自动隐藏、未举报、无拉黑。
 */
export function visibleCommentWhereSql(alias: string, viewerParam: string): string {
  return `(
    ${alias}.author_id = ${viewerParam}
    OR (
      ${alias}.auto_hidden = false
      AND NOT EXISTS (
        SELECT 1 FROM blocks b
        WHERE (b.blocker_id = ${viewerParam} AND b.blocked_id = ${alias}.author_id)
           OR (b.blocker_id = ${alias}.author_id AND b.blocked_id = ${viewerParam})
      )
      AND NOT EXISTS (
        SELECT 1 FROM reports r
        WHERE r.reporter_id = ${viewerParam} AND r.target_type = 'comment' AND r.target_id = ${alias}.id
      )
    )
  )`
}

export async function canViewerSeePost(queryable: Queryable, postId: string, viewerId: string): Promise<PostRow | null> {
  if (!isUuid(postId) || !isUuid(viewerId)) return null
  const res = await queryable.query<PostRow>(
    `SELECT p.* FROM posts p WHERE p.id = $1 AND ${visiblePostWhereSql('p', '$2::uuid')}`,
    [postId, viewerId],
  )
  return res.rows[0] ?? null
}

export function signCursor(pepper: string, payload: Record<string, unknown>): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const sig = hmacSha256Hex(pepper, `gs-cursor-v1:${body}`).slice(0, 32)
  return `${body}.${sig}`
}

export function verifyCursor<T extends Record<string, unknown>>(pepper: string, raw: unknown): T | null {
  if (typeof raw !== 'string' || !raw) return null
  const dot = raw.indexOf('.')
  if (dot <= 0 || dot === raw.length - 1) return null
  const body = raw.slice(0, dot)
  const sig = raw.slice(dot + 1)
  const expected = hmacSha256Hex(pepper, `gs-cursor-v1:${body}`).slice(0, 32)
  if (sig.length !== expected.length) return null
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as unknown
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
    return parsed as T
  } catch {
    return null
  }
}

export function extractApiImageId(ref: string): string | null {
  const m = API_IMAGE_REF.exec(ref)
  return m?.[1]?.toLowerCase() ?? null
}

export function extractApiVideoId(ref: string): string | null {
  const m = API_VIDEO_REF.exec(ref)
  return m?.[1]?.toLowerCase() ?? null
}

export interface NormalizedPostPayload {
  title: string | null
  text: string
  slice: SliceKey | null
  category: PostCategory
  aspect: PostAspect
  cityId: string | null
  placeId: string | null
  searchedPlaceName: string | null
  searchedPlaceCity: string | null
  placeLabel: string | null
  images: Array<{ ref: string; width: number; height: number; apiImageId: string | null }>
  apiImageIds: string[]
  video: { apiVideoId: string; focalX: number; focalY: number } | null
  tags: string[]
}

function normalizeSearchedPlace(raw: unknown): SearchedPlace | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new DataError(POST_INVALID, 'invalid_input')
  const rec = raw as Record<string, unknown>
  if (typeof rec.name !== 'string') throw new DataError(POST_INVALID, 'invalid_input')
  const name = rec.name.replace(STRIPPED_CHARS, '').replace(/\s+/g, ' ').trim()
  const rawCity = rec.city === undefined || rec.city === null ? '' : typeof rec.city === 'string' ? rec.city : null
  if (rawCity === null) throw new DataError(POST_INVALID, 'invalid_input')
  const city = rawCity.replace(STRIPPED_CHARS, '').replace(/\s+/g, ' ').trim()
  if (!name || [...name].length > SEARCHED_PLACE_NAME_MAX || [...city].length > PLACE_CITY_MAX) {
    throw new DataError(POST_INVALID, 'invalid_input')
  }
  const hit = containsSensitive(sensitiveText(name)) ?? (city ? containsSensitive(sensitiveText(city)) : null)
  if (hit) {
    throw new DataError(`地点包含敏感词「${hit}」，请换一个`, 'invalid_input', 'place')
  }
  return { name, city }
}

export function validateCreatePostInput(input: CreatePostInput): NormalizedPostPayload {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new DataError(POST_INVALID, 'invalid_input')
  }
  if (input.title !== undefined && input.title !== null && typeof input.title !== 'string') {
    throw new DataError(POST_INVALID, 'invalid_input')
  }
  if (input.text !== undefined && typeof input.text !== 'string') {
    throw new DataError(POST_INVALID, 'invalid_input')
  }

  const rawImages = input.images ?? []
  if (!Array.isArray(rawImages)) throw new DataError(POST_INVALID, 'invalid_input')
  if (rawImages.length > POST_IMAGES_MAX) {
    throw new DataError(`最多 ${POST_IMAGES_MAX} 张图`, 'invalid_input', 'images')
  }

  let parsedVideo: NormalizedPostPayload['video'] = null
  if (input.video !== undefined && input.video !== null) {
    if (rawImages.length > 0) {
      throw new DataError('图文和视频不能同时发', 'invalid_input', 'video')
    }
    if (typeof input.video !== 'object' || Array.isArray(input.video)) {
      throw new DataError(POST_INVALID, 'invalid_input', 'video')
    }
    const v = input.video as Partial<PostVideo>
    const vid = typeof v.ref === 'string' ? extractApiVideoId(v.ref) : null
    const pm = typeof v.posterRef === 'string' ? API_VIDEO_POSTER_REF.exec(v.posterRef) : null
    if (!vid || !pm?.[1] || pm[1].toLowerCase() !== vid) {
      throw new DataError('视频还没准备好或已过期，请重选', 'invalid_input', 'video')
    }
    const focalX = typeof v.focalX === 'number' && Number.isFinite(v.focalX) ? Math.max(0, Math.min(1, v.focalX)) : 0.5
    const focalY = typeof v.focalY === 'number' && Number.isFinite(v.focalY) ? Math.max(0, Math.min(1, v.focalY)) : 0.5
    parsedVideo = { apiVideoId: vid, focalX, focalY }
  }

  const normalized = normalizePostText({ title: input.title ?? null, text: input.text ?? '' })
  if (normalized.titleLength > POST_TITLE_MAX) {
    throw new DataError(`标题最多 ${POST_TITLE_MAX} 字`, 'invalid_input', 'title')
  }
  if (normalized.textLength > POST_TEXT_MAX) {
    throw new DataError(`最多 ${POST_TEXT_MAX} 字`, 'invalid_input', 'text')
  }
  if (!normalized.title && !normalized.text && rawImages.length === 0 && !parsedVideo) {
    throw new DataError('写点什么，或者加一张图', 'invalid_input')
  }

  const images: NormalizedPostPayload['images'] = []
  const seenApiIds = new Set<string>()
  const apiImageIds: string[] = []
  for (const img of rawImages) {
    if (typeof img !== 'object' || img === null || Array.isArray(img)) {
      throw new DataError(POST_INVALID, 'invalid_input')
    }
    if (
      typeof img.ref !== 'string' ||
      img.ref.length === 0 ||
      img.ref.length > POST_REF_MAX ||
      !Number.isInteger(img.width) ||
      !Number.isInteger(img.height) ||
      img.width < 1 ||
      img.width > POST_IMAGE_SIDE_MAX ||
      img.height < 1 ||
      img.height > POST_IMAGE_SIDE_MAX
    ) {
      throw new DataError(POST_INVALID, 'invalid_input')
    }
    const apiId = extractApiImageId(img.ref)
    if (!apiId && !DEMO_IMAGE_REF.test(img.ref)) {
      throw new DataError(POST_INVALID, 'invalid_input')
    }
    if (apiId) {
      if (seenApiIds.has(apiId)) throw new DataError('图片重复引用', 'invalid_input', 'images')
      seenApiIds.add(apiId)
      apiImageIds.push(apiId)
    }
    images.push({
      ref: apiId ? `/api/post-images/${apiId}` : img.ref,
      width: img.width,
      height: img.height,
      apiImageId: apiId,
    })
  }

  let slice: SliceKey | null = null
  if (input.slice !== undefined && input.slice !== null) {
    if (typeof input.slice !== 'string' || !SLICES.some((s) => s.key === input.slice)) {
      throw new DataError(POST_INVALID, 'invalid_input')
    }
    slice = input.slice
  }

  // V1.3-4 内容分区（契约 §1.2）：与 local normalizePostCategory 同口径；meetup 资格需查库，由 plaza.service 另判
  let category: PostCategory
  if (input.category === undefined || input.category === null) {
    category = defaultPostCategory({ video: parsedVideo, slice })
  } else if (!isPostCategory(input.category)) {
    throw new DataError('内容分区无效', 'invalid_input', 'category')
  } else if (input.category === 'video' && !parsedVideo) {
    throw new DataError('精选视频分区需要附一段视频', 'invalid_input', 'category')
  } else {
    category = input.category
  }

  let aspect: PostAspect
  if (input.aspect !== undefined) {
    if (!isPostAspect(input.aspect)) throw new DataError(POST_INVALID, 'invalid_input')
    aspect = input.aspect
  } else if (images[0]) {
    aspect = closestPostAspect(images[0].width, images[0].height)
  } else {
    aspect = POST_ASPECT_DEFAULT
  }

  const searched = normalizeSearchedPlace(input.searchedPlace)
  if (searched && input.placeId) {
    throw new DataError(POST_INVALID, 'invalid_input')
  }

  let cityId: string | null = null
  let placeId: string | null = null
  let searchedPlaceName: string | null = null
  let searchedPlaceCity: string | null = null
  let placeLabel: string | null = null

  if (searched) {
    searchedPlaceName = searched.name
    searchedPlaceCity = searched.city
    const cityKey = searched.city.replace(/市$/, '')
    const matchedCity = cityKey ? CITIES.find((c) => c.name.replace(/市$/, '') === cityKey) : undefined
    cityId = matchedCity?.id ?? null
    placeLabel = matchedCity
      ? `${matchedCity.name} · ${searched.name}`
      : searched.city
        ? `${searched.city} · ${searched.name}`
        : searched.name
  } else if (input.placeId !== undefined && input.placeId !== null) {
    if (typeof input.placeId !== 'string') throw new DataError(POST_INVALID, 'invalid_input')
    const place = PLACES.find((p) => p.id === input.placeId)
    if (!place) throw new DataError(POST_INVALID, 'invalid_input')
    const city = CITIES.find((c) => c.id === place.cityId)
    cityId = place.cityId
    placeId = place.id
    placeLabel = city ? `${city.name} · ${place.name}` : place.name
  } else if (input.cityId !== undefined && input.cityId !== null) {
    if (typeof input.cityId !== 'string') throw new DataError(POST_INVALID, 'invalid_input')
    const city = CITIES.find((c) => c.id === input.cityId)
    if (!city) throw new DataError(POST_INVALID, 'invalid_input')
    cityId = city.id
    placeLabel = city.name
  }

  // 敏感词校验在结构校验之后（DATA §25.1）
  if (normalized.title) {
    const hit = containsSensitive(sensitiveText(normalized.title))
    if (hit) throw new DataError(`标题包含敏感词「${hit}」，请修改后重试`, 'invalid_input', 'title')
  }
  if (normalized.text) {
    const hit = containsSensitive(sensitiveText(normalized.text))
    if (hit) throw new DataError(`正文包含敏感词「${hit}」，请修改后重试`, 'invalid_input', 'text')
    for (const tag of extractPostTags(normalized.text)) {
      const th = containsSensitive(sensitiveText(tag))
      if (th) throw new DataError(`话题标签包含敏感词「${th}」，请修改后重试`, 'invalid_input', 'text')
    }
  }

  return {
    title: normalized.title || null,
    text: normalized.text,
    slice,
    category,
    aspect,
    cityId,
    placeId,
    searchedPlaceName,
    searchedPlaceCity,
    placeLabel,
    images,
    apiImageIds,
    video: parsedVideo,
    tags: extractPostTags(normalized.text),
  }
}

export async function loadPostImagesMap(
  queryable: Queryable,
  postIds: readonly string[],
): Promise<Map<string, PostImage[]>> {
  const map = new Map<string, PostImage[]>()
  if (postIds.length === 0) return map
  const res = await queryable.query<{ id: string; post_id: string; object_key: string | null; width: number; height: number }>(
    `SELECT id, post_id, object_key, width, height
     FROM post_images
     WHERE post_id = ANY($1::uuid[]) AND status = 'attached'
     ORDER BY post_id ASC, position ASC`,
    [postIds],
  )
  for (const row of res.rows) {
    const list = map.get(row.post_id) ?? []
    // code-v1.2-3 L-4：兼容测试传入的 /demo/plaza/ 静态图片路径
    const ref = row.object_key && row.object_key.startsWith('/demo/') ? row.object_key : `/api/post-images/${row.id}`
    list.push({
      ref,
      width: row.width,
      height: row.height,
    })
    map.set(row.post_id, list)
  }
  return map
}

export async function loadPostVideosMap(
  queryable: Queryable,
  postIds: readonly string[],
): Promise<Map<string, PostVideo>> {
  const map = new Map<string, PostVideo>()
  if (postIds.length === 0) return map
  const res = await queryable.query<{
    id: string
    post_id: string
    width: number
    height: number
    duration_ms: number
    focal_x: number
    focal_y: number
  }>(
    `SELECT id, post_id, width, height, duration_ms, focal_x, focal_y
     FROM media_videos
     WHERE post_id = ANY($1::uuid[]) AND purpose = 'post' AND status = 'attached'`,
    [postIds],
  )
  for (const row of res.rows) {
    map.set(row.post_id, {
      ref: `/api/videos/${row.id}`,
      posterRef: `/api/videos/${row.id}/poster`,
      width: row.width,
      height: row.height,
      durationMs: row.duration_ms,
      focalX: Number(row.focal_x ?? 0.5),
      focalY: Number(row.focal_y ?? 0.5),
    })
  }
  return map
}

export async function loadPostTagsMap(
  queryable: Queryable,
  postIds: readonly string[],
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>()
  if (postIds.length === 0) return map
  const res = await queryable.query<{ post_id: string; tag: string }>(
    `SELECT post_id, tag FROM post_tags WHERE post_id = ANY($1::uuid[]) ORDER BY post_id ASC, position ASC`,
    [postIds],
  )
  for (const row of res.rows) {
    const list = map.get(row.post_id) ?? []
    list.push(row.tag)
    map.set(row.post_id, list)
  }
  return map
}

export async function syncPostTags(client: PoolClient, postId: string, tags: readonly string[]): Promise<void> {
  await client.query(`DELETE FROM post_tags WHERE post_id = $1`, [postId])
  for (let i = 0; i < tags.length; i += 1) {
    await client.query(
      `INSERT INTO post_tags (post_id, tag, position) VALUES ($1, $2, $3) ON CONFLICT (post_id, tag) DO NOTHING`,
      [postId, tags[i]!, i],
    )
  }
}

export async function loadCommentLikesMap(
  queryable: Queryable,
  commentIds: readonly string[],
  viewerId: string,
): Promise<Set<string>> {
  const set = new Set<string>()
  if (commentIds.length === 0 || !isUuid(viewerId)) return set
  const res = await queryable.query<{ comment_id: string }>(
    `SELECT comment_id FROM post_comment_likes WHERE comment_id = ANY($1::uuid[]) AND user_id = $2::uuid`,
    [commentIds, viewerId],
  )
  for (const row of res.rows) set.add(row.comment_id)
  return set
}

export async function loadCommentMentionsMap(
  queryable: Queryable,
  commentIds: readonly string[],
  viewerId: string,
): Promise<Map<string, VisitorPublic[]>> {
  const map = new Map<string, VisitorPublic[]>()
  if (commentIds.length === 0 || !isUuid(viewerId)) return map
  const res = await queryable.query<{
    comment_id: string
    id: string
    name: string
    avatar_seed: string
    avatar_url: string | null
    slice_id: string | null
    is_demo: boolean
  }>(
    `SELECT cm.comment_id, u.id, u.name, u.avatar_seed, u.avatar_url, u.slice_id, u.is_demo
     FROM comment_mentions cm
     JOIN users u ON u.id = cm.mentioned_user_id
     WHERE cm.comment_id = ANY($1::uuid[])
       AND u.status IN ('guest', 'active')
       AND NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_id = $2::uuid AND b.blocked_id = u.id)
            OR (b.blocker_id = u.id AND b.blocked_id = $2::uuid)
       )
     ORDER BY cm.created_at ASC, cm.mentioned_user_id ASC`,
    [commentIds, viewerId],
  )
  for (const row of res.rows) {
    const list = map.get(row.comment_id) ?? []
    list.push(toVisitorPublic(row))
    map.set(row.comment_id, list)
  }
  return map
}

/**
 * V1.4-6 D2（含 code-v1.4-6a M-2）：批量加载帖子正文被 `@` 的互关/搭子，
 * 按当前查看者过滤双向拉黑、已进入注销冷静期及生效中封禁用户（零坐标/零敏感字段）。
 */
export async function loadPostMentionsMap(
  queryable: Queryable,
  postIds: readonly string[],
  viewerId: string,
  nowIso: string = new Date().toISOString(),
): Promise<Map<string, VisitorPublic[]>> {
  const map = new Map<string, VisitorPublic[]>()
  if (postIds.length === 0 || !isUuid(viewerId)) return map
  const res = await queryable.query<{
    post_id: string
    id: string
    name: string
    avatar_seed: string
    avatar_url: string | null
    slice_id: string | null
    is_demo: boolean
  }>(
    `SELECT pm.post_id,
            u.id, u.name, u.avatar_seed, u.avatar_url, u.slice_id, u.is_demo
     FROM post_mentions pm
     JOIN users u ON u.id = pm.mentioned_user_id
     WHERE pm.post_id = ANY($1::uuid[])
       AND u.status = 'active'
       AND NOT EXISTS (
         SELECT 1 FROM admin_penalties ap
         WHERE ap.user_id = u.id
           AND ap.status = 'active'
           AND ap.kind = 'ban'
           AND (ap.ends_at IS NULL OR ap.ends_at > $3::timestamptz)
       )
       AND NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_id = $2::uuid AND b.blocked_id = u.id)
            OR (b.blocker_id = u.id AND b.blocked_id = $2::uuid)
       )
     ORDER BY pm.created_at ASC, pm.mentioned_user_id ASC`,
    [postIds, viewerId, nowIso],
  )
  for (const row of res.rows) {
    const list = map.get(row.post_id) ?? []
    list.push(toVisitorPublic(row))
    map.set(row.post_id, list)
  }
  return map
}

/**
 * V1.4-6 D2：发帖/编辑帖子 `@` 候选 ID 规范化 + 事务内权限过滤：
 * 1. 先去重、排除本人并截断至 POST_MENTIONS_MAX（5），防超大数组探测；
 * 2. 仅保留正常态（status='active'、无生效中 ban）、无双向拉黑且与作者互关或已认证为搭子的用户，其余静默丢弃。
 */
export function normalizePostMentionIds(raw: unknown, authorId: string): string[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) {
    throw new DataError('提及用户格式有误', 'invalid_input', 'text')
  }
  const result: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string' || !isUuid(item) || item === authorId || seen.has(item)) continue
    seen.add(item)
    result.push(item)
    if (result.length >= POST_MENTIONS_MAX) break
  }
  return result
}

export async function filterAllowedPostMentions(
  client: PoolClient,
  authorId: string,
  candidateIds: readonly string[],
  nowIso: string,
): Promise<string[]> {
  if (candidateIds.length === 0) return []
  const res = await client.query<{ id: string }>(
    `SELECT u.id
     FROM users u
     WHERE u.id = ANY($1::uuid[])
       AND u.status = 'active'
       AND NOT EXISTS (
         SELECT 1 FROM admin_penalties ap
         WHERE ap.user_id = u.id
           AND ap.status = 'active'
           AND ap.kind = 'ban'
           AND (ap.ends_at IS NULL OR ap.ends_at > $3::timestamptz)
       )
       AND NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_id = $2::uuid AND b.blocked_id = u.id)
            OR (b.blocker_id = u.id AND b.blocked_id = $2::uuid)
       )
       AND (
         EXISTS (SELECT 1 FROM buddies bd WHERE bd.a_id = LEAST($2::uuid, u.id) AND bd.b_id = GREATEST($2::uuid, u.id))
         OR (
           EXISTS (SELECT 1 FROM follows f1 WHERE f1.follower_id = $2::uuid AND f1.followee_id = u.id)
           AND EXISTS (SELECT 1 FROM follows f2 WHERE f2.follower_id = u.id AND f2.followee_id = $2::uuid)
         )
       )`,
    [candidateIds, authorId, nowIso],
  )
  const allowed = new Set(res.rows.map((r) => r.id))
  return candidateIds.filter((id) => allowed.has(id))
}

export interface PostViewRow extends PostRow {
  author_name: string
  author_avatar_seed: string
  author_avatar_url: string | null
  author_slice_id: string | null
  author_is_demo: boolean
  author_status: 'guest' | 'active' | 'pending_deletion'
  viewer_liked: boolean
  viewer_favorited: boolean
  visible_comment_count?: number
}

export function buildPostView(
  row: PostViewRow,
  images: PostImage[],
  viewerId: string,
  nowMs: number,
  nearbyActive?: boolean,
  tags?: readonly string[],
  video: PostVideo | null = null,
  mentions?: readonly VisitorPublic[],
): PostView {
  const isMine = row.author_id === viewerId
  const createdMs = Date.parse(toIsoRequired(row.created_at))
  const editableUntilMs = createdMs + POST_EDIT_WINDOW_MS
  const authorEditable = row.author_status === 'guest' || row.author_status === 'active'
  const canEdit =
    isMine &&
    !row.is_demo &&
    authorEditable &&
    row.edit_count < POST_EDIT_MAX &&
    nowMs < editableUntilMs

  const author: VisitorPublic = toVisitorPublic({
    id: row.author_id,
    name: row.author_name,
    avatar_seed: row.author_avatar_seed,
    avatar_url: row.author_avatar_url,
    slice_id: row.author_slice_id,
    is_demo: row.author_is_demo,
  })

  const view: PostView = {
    id: row.id,
    author,
    title: row.title,
    text: row.text,
    images,
    video,
    slice: row.slice,
    category: row.category,
    cityId: row.city_id,
    placeId: row.place_id,
    placeLabel: row.place_label,
    likeCount: row.like_count,
    liked: Boolean(row.viewer_liked),
    favorited: Boolean(row.viewer_favorited),
    isDemo: Boolean(row.is_demo),
    isMine,
    createdAt: toIsoRequired(row.created_at),
    aspect: row.aspect,
    commentCount: row.visible_comment_count ?? row.comment_count,
    signalCount: row.signal_count,
    editedAt: toIso(row.edited_at),
    editableUntil: canEdit ? new Date(editableUntilMs).toISOString() : null,
    editsLeft: canEdit ? POST_EDIT_MAX - row.edit_count : null,
    viewCount: isMine ? row.view_count : null,
    meetCount: row.meet_count,
  }
  if (row.featured_at) {
    view.featured = true
  }
  if (nearbyActive) {
    view.nearbyActive = true
  }
  if (tags && tags.length > 0) {
    view.tags = [...tags]
  }
  if (mentions && mentions.length > 0) {
    view.mentions = [...mentions]
  }
  return view
}

/**
 * 统计指定帖子对某位查看者可见的评论总数（一级 + 所属一级可见的二级回复）
 */
export async function countVisibleCommentsForPost(
  queryable: Queryable,
  postId: string,
  viewerId: string,
): Promise<number> {
  const res = await queryable.query<{ cnt: number }>(
    `SELECT COUNT(*)::int AS cnt
     FROM post_comments c
     WHERE c.post_id = $1
       AND ${visibleCommentWhereSql('c', '$2::uuid')}
       AND (
         c.parent_id IS NULL
         OR EXISTS (
           SELECT 1 FROM post_comments p
           WHERE p.id = c.parent_id AND ${visibleCommentWhereSql('p', '$2::uuid')}
         )
       )`,
    [postId, viewerId],
  )
  return res.rows[0]?.cnt ?? 0
}

/**
 * 惰性回收超过 1 小时的未挂载临时图片（staging 对象与数据库元信息一并清除）
 */
export async function cleanupOrphanImages(
  client: PoolClient,
  nowMs: number,
): Promise<string[]> {
  const cutoffIso = new Date(nowMs - 60 * 60_000).toISOString()
  const res = await client.query<{ id: string; staging_key: string; object_key: string | null; thumb_key: string | null }>(
    `DELETE FROM post_images
     WHERE id IN (
       SELECT id FROM post_images
       WHERE status IN ('presigned', 'ready') AND created_at < $1::timestamptz
       ORDER BY created_at ASC
       LIMIT 30
     )
     RETURNING id, staging_key, object_key, thumb_key`,
    [cutoffIso],
  )
  const keys: string[] = []
  for (const row of res.rows) {
    if (row.staging_key) keys.push(row.staging_key)
    if (row.object_key) keys.push(row.object_key)
    if (row.thumb_key) keys.push(row.thumb_key)
  }
  return keys
}
