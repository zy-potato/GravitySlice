/**
 * 媒体预签名直传、Sharp 去 EXIF/GPS、C++20 视频转码入队/状态同步与公私域读回鉴权服务（V1.2-3 / V1.2-6）。
 */
import crypto from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { POST_VIDEO_MAX_MS, POST_VIDEO_TOLERANCE_MS, type MediaPurpose, type VideoStatusView } from '@/data/constants'
import { DataError } from '@/data/errors'
import { UNSUPPORTED_VIDEO_TYPE_MESSAGE, VIDEO_MAX_SIZE_LABEL } from '@/lib/videoFormats'

import type { ServerConfig } from '../config'
import { withTransaction } from '../db/pool'
import type { ModerationService } from '../moderation'
import type { RedisClient } from '../redis/client'
import {
  extensionForVideoMime,
  isAllowedImageMime,
  MEDIA_MAX_BYTES,
  MEDIA_PRESIGN_TTL_SEC,
  normalizeVideoMime,
  sanitizeAndThumbnailImage,
  VIDEO_MAX_BYTES,
  VIDEO_PRESIGN_TTL_SEC,
  type S3Storage,
} from '../storage/s3'
import { cleanupOrphanImages, type PostImageRow } from './plaza.shared'
import { consumeRateBucket, isUuid, requireActiveUser, requireWritableUser } from './signal.shared'

const MEDIA_UPLOAD_HOURLY_LIMIT = 60
const CHAT_IMAGE_HOURLY_LIMIT = 30
const VIDEO_UPLOAD_HOURLY_LIMIT = 10
const MEDIA_UPLOAD_WINDOW_MS = 60 * 60_000
const VIDEO_ORPHAN_CUTOFF_MS = 2 * 60 * 60_000

export interface MediaVideoRow {
  id: string
  uploader_id: string
  purpose: MediaPurpose
  post_id: string | null
  conversation_id: string | null
  room_id: string | null
  status: VideoStatusView['status']
  mime_type: string
  staging_key: string
  object_key: string | null
  poster_key: string | null
  width: number
  height: number
  duration_ms: number
  poster_ms: number
  focal_x: number
  focal_y: number
  byte_size: number
  error_code: string | null
  error_reason: string | null
  created_at: Date | string
}

export interface ChatImageRow {
  id: string
  uploader_id: string
  conversation_id: string | null
  room_id: string | null
  status: 'presigned' | 'ready' | 'attached'
  mime_type: string
  staging_key: string
  object_key: string | null
  thumb_key: string | null
  width: number
  height: number
  byte_size: number
  created_at: Date | string
}

export interface VideoWorkerResult {
  mediaId: string
  status: 'processing' | 'ready' | 'failed'
  objectKey: string | null
  posterKey: string | null
  width: number
  height: number
  durationMs: number
  byteSize: number
  errorCode: string | null
  errorReason: string | null
}

export interface MediaServiceDeps {
  pool: Pool
  redis: RedisClient
  s3: S3Storage
  config: ServerConfig
  now: () => number
  moderationService?: ModerationService
}

function parsePurpose(raw: unknown): MediaPurpose {
  if (raw === undefined || raw === null) return 'post'
  if (raw === 'post' || raw === 'chat') return raw
  throw new DataError('媒体用途参数无效', 'invalid_input')
}

async function cleanupOrphanChatImages(client: PoolClient, nowMs: number): Promise<string[]> {
  const cutoffIso = new Date(nowMs - 60 * 60_000).toISOString()
  const res = await client.query<{ staging_key: string; object_key: string | null; thumb_key: string | null }>(
    `DELETE FROM chat_images
     WHERE id IN (
       SELECT id FROM chat_images
       WHERE status IN ('presigned', 'ready') AND created_at < $1::timestamptz
       ORDER BY created_at ASC
       LIMIT 30
     )
     RETURNING staging_key, object_key, thumb_key`,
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

async function cleanupOrphanVideos(client: PoolClient, nowMs: number): Promise<string[]> {
  const cutoffIso = new Date(nowMs - VIDEO_ORPHAN_CUTOFF_MS).toISOString()
  const res = await client.query<{ staging_key: string; object_key: string | null; poster_key: string | null }>(
    `DELETE FROM media_videos
     WHERE id IN (
       SELECT id FROM media_videos
       WHERE status IN ('presigned', 'queued', 'processing', 'ready', 'failed')
         AND created_at < $1::timestamptz
       ORDER BY created_at ASC
       LIMIT 20
     )
     RETURNING staging_key, object_key, poster_key`,
    [cutoffIso],
  )
  const keys: string[] = []
  for (const row of res.rows) {
    if (row.staging_key) keys.push(row.staging_key)
    if (row.object_key) keys.push(row.object_key)
    if (row.poster_key) keys.push(row.poster_key)
  }
  return keys
}

function toVideoStatusView(row: MediaVideoRow): VideoStatusView {
  const available = row.status === 'ready' || row.status === 'attached'
  const ref = available
    ? row.purpose === 'chat'
      ? `/api/chat-media/video/${row.id}`
      : `/api/videos/${row.id}`
    : null
  const posterRef = available
    ? row.purpose === 'chat'
      ? `/api/chat-media/video/${row.id}/poster`
      : `/api/videos/${row.id}/poster`
    : null
  return {
    id: row.id,
    purpose: row.purpose,
    status: row.status,
    ref,
    posterRef,
    width: row.width,
    height: row.height,
    durationMs: row.duration_ms,
    errorReason: row.error_reason,
  }
}

export function createMediaService(deps: MediaServiceDeps) {
  const { pool, redis, s3, config, now } = deps

  async function canViewerReadChatMedia(
    viewerId: string,
    mediaId: string,
    uploaderId: string,
    conversationId: string | null,
    roomId: string | null,
  ): Promise<boolean> {
    if (conversationId) {
      const convRes = await pool.query<{
        a_id: string
        b_id: string
        deleted_seq_a: string
        deleted_seq_b: string
      }>(
        `SELECT a_id, b_id, deleted_seq_a, deleted_seq_b FROM direct_conversations WHERE id = $1`,
        [conversationId],
      )
      const conv = convRes.rows[0]
      if (!conv) return false
      if (conv.a_id !== viewerId && conv.b_id !== viewerId) return false
      const peerId = conv.a_id === viewerId ? conv.b_id : conv.a_id
      const delSeq = Number(conv.a_id === viewerId ? conv.deleted_seq_a : conv.deleted_seq_b)

      const [blk, msg] = await Promise.all([
        pool.query<{ ok: number }>(
          `SELECT 1 AS ok FROM blocks WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1) LIMIT 1`,
          [viewerId, peerId],
        ),
        pool.query<{ ok: number }>(
          `SELECT 1 AS ok FROM direct_messages WHERE conversation_id = $1 AND media_id = $2 AND seq > $3 LIMIT 1`,
          [conversationId, mediaId, delSeq],
        ),
      ])
      return blk.rows.length === 0 && msg.rows.length > 0
    }

    if (roomId) {
      const [member, blk] = await Promise.all([
        pool.query<{ ok: number }>(
          `SELECT 1 AS ok FROM meet_room_members WHERE room_id = $1 AND user_id = $2 AND status = 'active' LIMIT 1`,
          [roomId, viewerId],
        ),
        pool.query<{ ok: number }>(
          `SELECT 1 AS ok FROM blocks WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1) LIMIT 1`,
          [viewerId, uploaderId],
        ),
      ])
      return member.rows.length > 0 && blk.rows.length === 0
    }

    return false
  }

  return {
    async presignImageUpload(
      visitorId: string,
      input: { contentType?: unknown; byteSize?: unknown; purpose?: unknown },
    ): Promise<{
      mediaId: string
      uploadUrl: string
      expiresIn: number
      requiredHeaders: Record<string, string>
    }> {
      const user = await requireWritableUser(pool, visitorId)
      if (user.status === 'pending_deletion') {
        throw new DataError('账号正在注销冷静期，撤销注销后才能上传图片', 'forbidden')
      }
      const purpose = parsePurpose(input?.purpose)
      if (!isAllowedImageMime(input?.contentType)) {
        throw new DataError('只支持 WebP、JPEG、PNG 图片', 'invalid_input', 'images')
      }
      if (
        typeof input?.byteSize !== 'number' ||
        !Number.isInteger(input.byteSize) ||
        input.byteSize < 1 ||
        input.byteSize > MEDIA_MAX_BYTES
      ) {
        throw new DataError(
          input?.byteSize && typeof input.byteSize === 'number' && input.byteSize > MEDIA_MAX_BYTES
            ? '单张图片不能超过 5MB'
            : '图片大小无效',
          input?.byteSize && typeof input.byteSize === 'number' && input.byteSize > MEDIA_MAX_BYTES
            ? 'payload_too_large'
            : 'invalid_input',
          'images',
        )
      }

      const nowMs = now()
      await consumeRateBucket(
        redis,
        purpose === 'chat' ? `gs:rl:chat-img:${visitorId}` : `gs:rl:media:${visitorId}`,
        nowMs,
        MEDIA_UPLOAD_WINDOW_MS,
        purpose === 'chat' ? CHAT_IMAGE_HOURLY_LIMIT : MEDIA_UPLOAD_HOURLY_LIMIT,
        '传图太频繁了，稍后再试',
      )

      const mediaId = crypto.randomUUID()
      const ext = input.contentType === 'image/png' ? 'png' : input.contentType === 'image/jpeg' ? 'jpg' : 'webp'
      const stagingKey = purpose === 'chat' ? `staging/chat/${mediaId}.${ext}` : `staging/${mediaId}.${ext}`
      const nowIso = new Date(nowMs).toISOString()

      const orphanKeys = await withTransaction(pool, async (client) => {
        if (purpose === 'chat') {
          const keys = await cleanupOrphanChatImages(client, nowMs)
          await client.query(
            `INSERT INTO chat_images (id, uploader_id, status, mime_type, staging_key, byte_size, created_at)
             VALUES ($1, $2, 'presigned', $3, $4, $5, $6::timestamptz)`,
            [mediaId, visitorId, input.contentType, stagingKey, input.byteSize, nowIso],
          )
          return keys
        }
        const keys = await cleanupOrphanImages(client, nowMs)
        await client.query(
          `INSERT INTO post_images (id, uploader_id, status, mime_type, staging_key, byte_size, created_at)
           VALUES ($1, $2, 'presigned', $3, $4, $5, $6::timestamptz)`,
          [mediaId, visitorId, input.contentType, stagingKey, input.byteSize, nowIso],
        )
        return keys
      })

      if (orphanKeys.length > 0) {
        void s3.deleteObjects(orphanKeys)
      }

      const uploadUrl = await s3.presignStagingPut(stagingKey, input.contentType)
      return {
        mediaId,
        uploadUrl,
        expiresIn: MEDIA_PRESIGN_TTL_SEC,
        requiredHeaders: { 'content-type': input.contentType },
      }
    },

    async confirmImageUpload(
      visitorId: string,
      mediaId: string,
    ): Promise<{ ref: string; thumbRef: string; width: number; height: number }> {
      await requireWritableUser(pool, visitorId)
      if (!isUuid(mediaId)) {
        throw new DataError('图片不存在或已过期', 'not_found', 'images')
      }

      const postRowRes = await pool.query<PostImageRow>(`SELECT * FROM post_images WHERE id = $1`, [mediaId])
      const postRow = postRowRes.rows[0]
      if (postRow) {
        if (postRow.uploader_id !== visitorId) {
          throw new DataError('只能确认自己上传的图片', 'forbidden', 'images')
        }
        if (postRow.status === 'ready' || postRow.status === 'attached') {
          return {
            ref: `/api/post-images/${postRow.id}`,
            thumbRef: `/api/post-images/${postRow.id}?variant=thumb`,
            width: postRow.width,
            height: postRow.height,
          }
        }
        const rawBuffer = await s3.getObjectBuffer(postRow.staging_key, MEDIA_MAX_BYTES)
        if (!isAllowedImageMime(postRow.mime_type)) {
          throw new DataError('图片格式不支持，换一张再试', 'invalid_input', 'images')
        }
        const processed = await sanitizeAndThumbnailImage(rawBuffer, postRow.mime_type)
        // V1.3-2：去 EXIF 重解码后再执行云端图片机审，block 立即拦截并清临时对象，review 落机审复审队列
        const imgVerdict = deps.moderationService
          ? await deps.moderationService.moderateImage('post_image', processed.mainBuffer)
          : null
        if (imgVerdict?.decision === 'block') {
          await s3.deleteObjects([postRow.staging_key])
          throw new DataError('图片未通过安全审核，请换一张再试', 'invalid_input', 'images')
        }
        const objectKey = `posts/${postRow.id}.webp`
        const thumbKey = `posts/${postRow.id}_thumb.webp`
        await s3.putObjectBuffer(objectKey, processed.mainBuffer, 'image/webp')
        await s3.putObjectBuffer(thumbKey, processed.thumbBuffer, 'image/webp')
        if (imgVerdict?.decision === 'review' && deps.moderationService) {
          void deps.moderationService.enqueueTask(pool, {
            targetType: 'post_image',
            targetId: postRow.id,
            ownerId: visitorId,
            scene: 'post_image',
            verdict: imgVerdict,
            snippet: `post_image:${postRow.id}`,
          })
        }

        const confirmedIso = new Date(now()).toISOString()
        await withTransaction(pool, async (client) => {
          const locked = await client.query<PostImageRow>(`SELECT * FROM post_images WHERE id = $1 FOR UPDATE`, [
            mediaId,
          ])
          const current = locked.rows[0]
          if (!current) {
            throw new DataError('图片已过期，请重新添加', 'invalid_input', 'images')
          }
          if (current.status === 'presigned') {
            await client.query(
              `UPDATE post_images
               SET status = 'ready', mime_type = 'image/webp', object_key = $2, thumb_key = $3,
                   width = $4, height = $5, byte_size = $6, confirmed_at = $7::timestamptz
               WHERE id = $1`,
              [mediaId, objectKey, thumbKey, processed.width, processed.height, processed.byteSize, confirmedIso],
            )
          }
        })
        await s3.deleteObjects([postRow.staging_key])
        return {
          ref: `/api/post-images/${postRow.id}`,
          thumbRef: `/api/post-images/${postRow.id}?variant=thumb`,
          width: processed.width,
          height: processed.height,
        }
      }

      const chatRowRes = await pool.query<ChatImageRow>(`SELECT * FROM chat_images WHERE id = $1`, [mediaId])
      const chatRow = chatRowRes.rows[0]
      if (!chatRow) {
        throw new DataError('图片不存在或已过期', 'not_found', 'images')
      }
      if (chatRow.uploader_id !== visitorId) {
        throw new DataError('只能确认自己上传的图片', 'forbidden', 'images')
      }
      if (chatRow.status === 'ready' || chatRow.status === 'attached') {
        return {
          ref: `/api/chat-media/${chatRow.id}`,
          thumbRef: `/api/chat-media/${chatRow.id}?variant=thumb`,
          width: chatRow.width,
          height: chatRow.height,
        }
      }
      const rawBuffer = await s3.getObjectBuffer(chatRow.staging_key, MEDIA_MAX_BYTES)
      if (!isAllowedImageMime(chatRow.mime_type)) {
        throw new DataError('图片格式不支持，换一张再试', 'invalid_input', 'images')
      }
      const processed = await sanitizeAndThumbnailImage(rawBuffer, chatRow.mime_type)
      const chatImgVerdict = deps.moderationService
        ? await deps.moderationService.moderateImage('chat_image', processed.mainBuffer)
        : null
      if (chatImgVerdict?.decision === 'block') {
        await s3.deleteObjects([chatRow.staging_key])
        throw new DataError('图片未通过安全审核，请换一张再试', 'invalid_input', 'images')
      }
      const objectKey = `chat_media/${chatRow.id}.webp`
      const thumbKey = `chat_media/${chatRow.id}_thumb.webp`
      await s3.putObjectBuffer(objectKey, processed.mainBuffer, 'image/webp')
      await s3.putObjectBuffer(thumbKey, processed.thumbBuffer, 'image/webp')
      if (chatImgVerdict?.decision === 'review' && deps.moderationService) {
        void deps.moderationService.enqueueTask(pool, {
          targetType: 'chat_image',
          targetId: chatRow.id,
          ownerId: visitorId,
          scene: 'chat_image',
          verdict: chatImgVerdict,
          snippet: `chat_image:${chatRow.id}`,
        })
      }

      const confirmedIso = new Date(now()).toISOString()
      await withTransaction(pool, async (client) => {
        const locked = await client.query<ChatImageRow>(`SELECT * FROM chat_images WHERE id = $1 FOR UPDATE`, [
          mediaId,
        ])
        const current = locked.rows[0]
        if (!current) {
          throw new DataError('图片已过期，请重新添加', 'invalid_input', 'images')
        }
        if (current.status === 'presigned') {
          await client.query(
            `UPDATE chat_images
             SET status = 'ready', mime_type = 'image/webp', object_key = $2, thumb_key = $3,
                 width = $4, height = $5, byte_size = $6, confirmed_at = $7::timestamptz
             WHERE id = $1`,
            [mediaId, objectKey, thumbKey, processed.width, processed.height, processed.byteSize, confirmedIso],
          )
        }
      })
      await s3.deleteObjects([chatRow.staging_key])
      return {
        ref: `/api/chat-media/${chatRow.id}`,
        thumbRef: `/api/chat-media/${chatRow.id}?variant=thumb`,
        width: processed.width,
        height: processed.height,
      }
    },

    async getAttachedImageDelivery(
      mediaId: string,
      variant: 'main' | 'thumb',
    ): Promise<{ redirectUrl: string } | { buffer: Buffer; contentType: string }> {
      if (!isUuid(mediaId)) {
        throw new DataError('图片不存在', 'not_found')
      }
      // V1.4-5 / V1.4-6a（收口 code-v1.4-5 M-1）：附着于帖子的图片同步核对 posts.auto_hidden = false、
      // 作者 u.status = 'active' 且无生效中 ban 处罚（头像 post_id IS NULL 照常放行），与 D1 单帖预览同口径
      const nowIso = new Date(now()).toISOString()
      const res = await pool.query<{ status: string; object_key: string | null; thumb_key: string | null }>(
        `SELECT pi.status, pi.object_key, pi.thumb_key
         FROM post_images pi
         LEFT JOIN posts p ON p.id = pi.post_id
         LEFT JOIN users u ON u.id = p.author_id
         WHERE pi.id = $1
           AND (
             pi.post_id IS NULL
             OR (
               p.auto_hidden = false
               AND u.status = 'active'
               AND NOT EXISTS (
                 SELECT 1 FROM admin_penalties ap
                 WHERE ap.user_id = p.author_id
                   AND ap.status = 'active'
                   AND ap.kind = 'ban'
                   AND (ap.ends_at IS NULL OR ap.ends_at > $2::timestamptz)
               )
             )
           )`,
        [mediaId, nowIso],
      )
      const row = res.rows[0]
      if (!row || row.status !== 'attached' || !row.object_key) {
        throw new DataError('图片不存在', 'not_found')
      }
      const key = variant === 'thumb' && row.thumb_key ? row.thumb_key : row.object_key
      const cdnUrl = s3.buildPublicCdnUrl(key)
      if (cdnUrl) return { redirectUrl: cdnUrl }
      const buffer = await s3.getObjectBuffer(key, MEDIA_MAX_BYTES)
      return { buffer, contentType: 'image/webp' }
    },

    async getAttachedImageBytes(
      mediaId: string,
      variant: 'main' | 'thumb',
    ): Promise<{ buffer: Buffer; contentType: string }> {
      if (!isUuid(mediaId)) {
        throw new DataError('图片不存在', 'not_found')
      }
      // V1.4-5 / V1.4-6a（收口 code-v1.4-5 M-1）：同口径校验帖子未隐藏且作者未封禁、未进入注销冷静期
      const nowIso = new Date(now()).toISOString()
      const res = await pool.query<{ status: string; object_key: string | null; thumb_key: string | null }>(
        `SELECT pi.status, pi.object_key, pi.thumb_key
         FROM post_images pi
         LEFT JOIN posts p ON p.id = pi.post_id
         LEFT JOIN users u ON u.id = p.author_id
         WHERE pi.id = $1
           AND (
             pi.post_id IS NULL
             OR (
               p.auto_hidden = false
               AND u.status = 'active'
               AND NOT EXISTS (
                 SELECT 1 FROM admin_penalties ap
                 WHERE ap.user_id = p.author_id
                   AND ap.status = 'active'
                   AND ap.kind = 'ban'
                   AND (ap.ends_at IS NULL OR ap.ends_at > $2::timestamptz)
               )
             )
           )`,
        [mediaId, nowIso],
      )
      const row = res.rows[0]
      if (!row || row.status !== 'attached' || !row.object_key) {
        throw new DataError('图片不存在', 'not_found')
      }
      const key = variant === 'thumb' && row.thumb_key ? row.thumb_key : row.object_key
      const buffer = await s3.getObjectBuffer(key, MEDIA_MAX_BYTES)
      return { buffer, contentType: 'image/webp' }
    },

    async getAuthorizedChatImageBytes(
      viewerId: string,
      mediaId: string,
      variant: 'main' | 'thumb',
    ): Promise<{ buffer: Buffer; contentType: string }> {
      await requireActiveUser(pool, viewerId)
      if (!isUuid(mediaId)) {
        throw new DataError('图片不存在', 'not_found')
      }
      const res = await pool.query<ChatImageRow>(`SELECT * FROM chat_images WHERE id = $1`, [mediaId])
      const row = res.rows[0]
      if (!row || row.status !== 'attached' || !row.object_key) {
        throw new DataError('图片不存在', 'not_found')
      }
      const allowed = await canViewerReadChatMedia(viewerId, row.id, row.uploader_id, row.conversation_id, row.room_id)
      if (!allowed) {
        throw new DataError('图片不存在', 'not_found')
      }
      const key = variant === 'thumb' && row.thumb_key ? row.thumb_key : row.object_key
      const buffer = await s3.getObjectBuffer(key, MEDIA_MAX_BYTES)
      return { buffer, contentType: 'image/webp' }
    },

    async presignVideoUpload(
      visitorId: string,
      input: { contentType?: unknown; byteSize?: unknown; purpose?: unknown },
    ): Promise<{
      mediaId: string
      uploadUrl: string
      expiresIn: number
      requiredHeaders: Record<string, string>
    }> {
      const user = await requireWritableUser(pool, visitorId)
      if (user.status === 'pending_deletion') {
        throw new DataError('账号正在注销冷静期，撤销注销后才能上传视频', 'forbidden')
      }
      const purpose = parsePurpose(input?.purpose)
      const canonicalMime = normalizeVideoMime(input?.contentType)
      if (!canonicalMime) {
        throw new DataError(UNSUPPORTED_VIDEO_TYPE_MESSAGE, 'invalid_input', 'video')
      }
      if (
        typeof input?.byteSize !== 'number' ||
        !Number.isInteger(input.byteSize) ||
        input.byteSize < 1 ||
        input.byteSize > VIDEO_MAX_BYTES
      ) {
        throw new DataError(
          input?.byteSize && typeof input.byteSize === 'number' && input.byteSize > VIDEO_MAX_BYTES
            ? `视频不能超过 ${VIDEO_MAX_SIZE_LABEL}`
            : '视频大小无效',
          input?.byteSize && typeof input.byteSize === 'number' && input.byteSize > VIDEO_MAX_BYTES
            ? 'payload_too_large'
            : 'invalid_input',
          'video',
        )
      }

      const nowMs = now()
      await consumeRateBucket(
        redis,
        `gs:rl:video:${visitorId}`,
        nowMs,
        MEDIA_UPLOAD_WINDOW_MS,
        VIDEO_UPLOAD_HOURLY_LIMIT,
        '发视频太频繁了，稍后再试',
      )

      const mediaId = crypto.randomUUID()
      const ext = extensionForVideoMime(canonicalMime)
      const stagingKey = `staging/videos/${mediaId}.${ext}`
      const nowIso = new Date(nowMs).toISOString()

      const orphanKeys = await withTransaction(pool, async (client) => {
        const keys = await cleanupOrphanVideos(client, nowMs)
        await client.query(
          `INSERT INTO media_videos (id, uploader_id, purpose, status, mime_type, staging_key, byte_size, created_at)
           VALUES ($1, $2, $3, 'presigned', $4, $5, $6, $7::timestamptz)`,
          [mediaId, visitorId, purpose, canonicalMime, stagingKey, input.byteSize, nowIso],
        )
        return keys
      })

      if (orphanKeys.length > 0) {
        void s3.deleteObjects(orphanKeys)
      }

      const uploadUrl = await s3.presignStagingPut(stagingKey, canonicalMime, VIDEO_PRESIGN_TTL_SEC)
      return {
        mediaId,
        uploadUrl,
        expiresIn: VIDEO_PRESIGN_TTL_SEC,
        requiredHeaders: { 'content-type': canonicalMime },
      }
    },

    async confirmVideoUpload(
      visitorId: string,
      mediaId: string,
      input: { posterMs?: unknown; focalX?: unknown; focalY?: unknown } = {},
    ): Promise<VideoStatusView> {
      await requireWritableUser(pool, visitorId)
      if (!isUuid(mediaId)) {
        throw new DataError('视频不存在或已过期', 'not_found', 'video')
      }

      const posterMsRaw = typeof input.posterMs === 'number' && Number.isFinite(input.posterMs) ? input.posterMs : 0
      const posterMs = Math.max(0, Math.min(POST_VIDEO_MAX_MS + POST_VIDEO_TOLERANCE_MS, Math.round(posterMsRaw)))
      const focalX =
        typeof input.focalX === 'number' && Number.isFinite(input.focalX) ? Math.max(0, Math.min(1, input.focalX)) : 0.5
      const focalY =
        typeof input.focalY === 'number' && Number.isFinite(input.focalY) ? Math.max(0, Math.min(1, input.focalY)) : 0.5

      const confirmedIso = new Date(now()).toISOString()
      const { row, shouldEnqueue } = await withTransaction(pool, async (client) => {
        const locked = await client.query<MediaVideoRow>(
          `SELECT * FROM media_videos WHERE id = $1 FOR UPDATE`,
          [mediaId],
        )
        const current = locked.rows[0]
        if (!current) {
          throw new DataError('视频不存在或已过期', 'not_found', 'video')
        }
        if (current.uploader_id !== visitorId) {
          throw new DataError('只能确认自己上传的视频', 'forbidden', 'video')
        }
        if (current.status !== 'presigned') {
          return { row: current, shouldEnqueue: false }
        }
        const upd = await client.query<MediaVideoRow>(
          `UPDATE media_videos
           SET status = 'queued', poster_ms = $2, focal_x = $3, focal_y = $4, confirmed_at = $5::timestamptz
           WHERE id = $1
           RETURNING *`,
          [mediaId, posterMs, focalX, focalY, confirmedIso],
        )
        return { row: upd.rows[0]!, shouldEnqueue: true }
      })

      if (shouldEnqueue) {
        const jobsStream = `${config.vidStreamPrefix}:jobs`
        await redis.xadd(
          jobsStream,
          '*',
          'media_id',
          row.id,
          'purpose',
          row.purpose,
          'staging_key',
          row.staging_key,
          'poster_ms',
          String(row.poster_ms),
          'max_bytes',
          String(VIDEO_MAX_BYTES),
          'created_at',
          confirmedIso,
        )
      }

      return toVideoStatusView(row)
    },

    async getVideoStatus(visitorId: string, mediaId: string): Promise<VideoStatusView> {
      await requireActiveUser(pool, visitorId)
      if (!isUuid(mediaId)) {
        throw new DataError('视频不存在或已过期', 'not_found', 'video')
      }
      const res = await pool.query<MediaVideoRow>(`SELECT * FROM media_videos WHERE id = $1`, [mediaId])
      const row = res.rows[0]
      if (!row || row.uploader_id !== visitorId) {
        throw new DataError('视频不存在或已过期', 'not_found', 'video')
      }
      return toVideoStatusView(row)
    },

    async applyVideoResult(result: VideoWorkerResult): Promise<void> {
      if (!isUuid(result.mediaId)) return
      const nowIso = new Date(now()).toISOString()
      if (result.status === 'processing') {
        await pool.query(
          `UPDATE media_videos SET status = 'processing' WHERE id = $1 AND status = 'queued'`,
          [result.mediaId],
        )
        return
      }
      if (result.status === 'ready') {
        const PG_INT32_MAX = 2_147_483_647
        const safeInt = (v: number, min: number) =>
          Number.isFinite(v) ? Math.min(PG_INT32_MAX, Math.max(min, Math.round(v))) : min
        await pool.query(
          `UPDATE media_videos
           SET status = 'ready',
               object_key = $2,
               poster_key = $3,
               width = $4,
               height = $5,
               duration_ms = $6,
               byte_size = $7,
               error_code = NULL,
               error_reason = NULL,
               ready_at = $8::timestamptz
           WHERE id = $1 AND status IN ('queued', 'processing')`,
          [
            result.mediaId,
            result.objectKey,
            result.posterKey,
            safeInt(result.width, 1),
            safeInt(result.height, 1),
            safeInt(result.durationMs, 1),
            safeInt(result.byteSize, 0),
            nowIso,
          ],
        )
        // V1.3-2：视频抽帧封面异步复审（仅当启用云端机审时拉取去元数据后的封面帧送审）
        if (deps.moderationService && deps.moderationService.effectiveProvider !== 'local' && result.posterKey) {
          const posterKey = result.posterKey
          void s3
            .getObjectBuffer(posterKey, MEDIA_MAX_BYTES)
            .then((buf) => deps.moderationService!.moderateImage('video_poster', buf))
            .then((verdict) => {
              if (verdict.decision !== 'pass') {
                return deps.moderationService!.enqueueTask(pool, {
                  targetType: 'video_poster',
                  targetId: result.mediaId,
                  ownerId: null,
                  scene: 'video_poster',
                  verdict,
                  snippet: `video_poster:${result.mediaId}`,
                })
              }
              return undefined
            })
            .catch(() => undefined)
        }
        return
      }
      if (result.status === 'failed') {
        await pool.query(
          `UPDATE media_videos
           SET status = 'failed',
               error_code = $2,
               error_reason = $3,
               ready_at = $4::timestamptz
           WHERE id = $1 AND status IN ('queued', 'processing')`,
          [
            result.mediaId,
            result.errorCode || 'invalid_input',
            result.errorReason || '视频处理失败，换一段再试',
            nowIso,
          ],
        )
      }
    },

    async getAttachedPostVideoDelivery(mediaId: string, rangeHeader?: string) {
      if (!isUuid(mediaId)) throw new DataError('视频不存在', 'not_found')
      const nowIso = new Date(now()).toISOString()
      const res = await pool.query<{ status: string; purpose: string; object_key: string | null }>(
        `SELECT v.status, v.purpose, v.object_key
         FROM media_videos v
         LEFT JOIN posts p ON p.id = v.post_id
         LEFT JOIN users u ON u.id = p.author_id
         WHERE v.id = $1
           AND (
             v.post_id IS NULL
             OR (
               p.auto_hidden = false
               AND u.status = 'active'
               AND NOT EXISTS (
                 SELECT 1 FROM admin_penalties ap
                 WHERE ap.user_id = p.author_id
                   AND ap.status = 'active'
                   AND ap.kind = 'ban'
                   AND (ap.ends_at IS NULL OR ap.ends_at > $2::timestamptz)
               )
             )
           )`,
        [mediaId, nowIso],
      )
      const row = res.rows[0]
      if (!row || row.purpose !== 'post' || row.status !== 'attached' || !row.object_key) {
        throw new DataError('视频不存在', 'not_found')
      }
      const cdnUrl = s3.buildPublicCdnUrl(row.object_key)
      if (cdnUrl) return { redirectUrl: cdnUrl } as const
      return s3.getObjectStreamWithRange(row.object_key, rangeHeader)
    },

    async getAttachedPostVideoStream(mediaId: string, rangeHeader?: string) {
      if (!isUuid(mediaId)) throw new DataError('视频不存在', 'not_found')
      const nowIso = new Date(now()).toISOString()
      const res = await pool.query<{ status: string; purpose: string; object_key: string | null }>(
        `SELECT v.status, v.purpose, v.object_key
         FROM media_videos v
         LEFT JOIN posts p ON p.id = v.post_id
         LEFT JOIN users u ON u.id = p.author_id
         WHERE v.id = $1
           AND (
             v.post_id IS NULL
             OR (
               p.auto_hidden = false
               AND u.status = 'active'
               AND NOT EXISTS (
                 SELECT 1 FROM admin_penalties ap
                 WHERE ap.user_id = p.author_id
                   AND ap.status = 'active'
                   AND ap.kind = 'ban'
                   AND (ap.ends_at IS NULL OR ap.ends_at > $2::timestamptz)
               )
             )
           )`,
        [mediaId, nowIso],
      )
      const row = res.rows[0]
      if (!row || row.purpose !== 'post' || row.status !== 'attached' || !row.object_key) {
        throw new DataError('视频不存在', 'not_found')
      }
      return s3.getObjectStreamWithRange(row.object_key, rangeHeader)
    },

    async getAttachedPostVideoPosterDelivery(
      mediaId: string,
    ): Promise<{ redirectUrl: string } | { buffer: Buffer; contentType: string }> {
      if (!isUuid(mediaId)) throw new DataError('视频不存在', 'not_found')
      const nowIso = new Date(now()).toISOString()
      const res = await pool.query<{ status: string; purpose: string; poster_key: string | null }>(
        `SELECT v.status, v.purpose, v.poster_key
         FROM media_videos v
         LEFT JOIN posts p ON p.id = v.post_id
         LEFT JOIN users u ON u.id = p.author_id
         WHERE v.id = $1
           AND (
             v.post_id IS NULL
             OR (
               p.auto_hidden = false
               AND u.status = 'active'
               AND NOT EXISTS (
                 SELECT 1 FROM admin_penalties ap
                 WHERE ap.user_id = p.author_id
                   AND ap.status = 'active'
                   AND ap.kind = 'ban'
                   AND (ap.ends_at IS NULL OR ap.ends_at > $2::timestamptz)
               )
             )
           )`,
        [mediaId, nowIso],
      )
      const row = res.rows[0]
      if (!row || row.purpose !== 'post' || row.status !== 'attached' || !row.poster_key) {
        throw new DataError('视频不存在', 'not_found')
      }
      const cdnUrl = s3.buildPublicCdnUrl(row.poster_key)
      if (cdnUrl) return { redirectUrl: cdnUrl }
      const buffer = await s3.getObjectBuffer(row.poster_key, MEDIA_MAX_BYTES)
      return { buffer, contentType: 'image/jpeg' }
    },

    async getAttachedPostVideoPoster(mediaId: string): Promise<{ buffer: Buffer; contentType: string }> {
      if (!isUuid(mediaId)) throw new DataError('视频不存在', 'not_found')
      const nowIso = new Date(now()).toISOString()
      const res = await pool.query<{ status: string; purpose: string; poster_key: string | null }>(
        `SELECT v.status, v.purpose, v.poster_key
         FROM media_videos v
         LEFT JOIN posts p ON p.id = v.post_id
         LEFT JOIN users u ON u.id = p.author_id
         WHERE v.id = $1
           AND (
             v.post_id IS NULL
             OR (
               p.auto_hidden = false
               AND u.status = 'active'
               AND NOT EXISTS (
                 SELECT 1 FROM admin_penalties ap
                 WHERE ap.user_id = p.author_id
                   AND ap.status = 'active'
                   AND ap.kind = 'ban'
                   AND (ap.ends_at IS NULL OR ap.ends_at > $2::timestamptz)
               )
             )
           )`,
        [mediaId, nowIso],
      )
      const row = res.rows[0]
      if (!row || row.purpose !== 'post' || row.status !== 'attached' || !row.poster_key) {
        throw new DataError('视频不存在', 'not_found')
      }
      const buffer = await s3.getObjectBuffer(row.poster_key, MEDIA_MAX_BYTES)
      return { buffer, contentType: 'image/jpeg' }
    },

    async getAuthorizedChatVideoStream(viewerId: string, mediaId: string, rangeHeader?: string) {
      await requireActiveUser(pool, viewerId)
      if (!isUuid(mediaId)) throw new DataError('视频不存在', 'not_found')
      const res = await pool.query<MediaVideoRow>(`SELECT * FROM media_videos WHERE id = $1`, [mediaId])
      const row = res.rows[0]
      if (!row || row.purpose !== 'chat' || row.status !== 'attached' || !row.object_key) {
        throw new DataError('视频不存在', 'not_found')
      }
      const allowed = await canViewerReadChatMedia(viewerId, row.id, row.uploader_id, row.conversation_id, row.room_id)
      if (!allowed) throw new DataError('视频不存在', 'not_found')
      return s3.getObjectStreamWithRange(row.object_key, rangeHeader)
    },

    async getAuthorizedChatVideoPoster(
      viewerId: string,
      mediaId: string,
    ): Promise<{ buffer: Buffer; contentType: string }> {
      await requireActiveUser(pool, viewerId)
      if (!isUuid(mediaId)) throw new DataError('视频不存在', 'not_found')
      const res = await pool.query<MediaVideoRow>(`SELECT * FROM media_videos WHERE id = $1`, [mediaId])
      const row = res.rows[0]
      if (!row || row.purpose !== 'chat' || row.status !== 'attached' || !row.poster_key) {
        throw new DataError('视频不存在', 'not_found')
      }
      const allowed = await canViewerReadChatMedia(viewerId, row.id, row.uploader_id, row.conversation_id, row.room_id)
      if (!allowed) throw new DataError('视频不存在', 'not_found')
      const buffer = await s3.getObjectBuffer(row.poster_key, MEDIA_MAX_BYTES)
      return { buffer, contentType: 'image/jpeg' }
    },
  }
}

export type MediaService = ReturnType<typeof createMediaService>
