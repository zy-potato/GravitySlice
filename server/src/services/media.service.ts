/**
 * 媒体预签名直传、服务端 Sharp 重解码去 EXIF/GPS 与图片读取服务（V1.2-3）。
 */
import crypto from 'node:crypto'
import type { Pool } from 'pg'
import { DataError } from '@/data/errors'

import { withTransaction } from '../db/pool'
import type { RedisClient } from '../redis/client'
import {
  isAllowedImageMime,
  MEDIA_MAX_BYTES,
  MEDIA_PRESIGN_TTL_SEC,
  sanitizeAndThumbnailImage,
  type S3Storage,
} from '../storage/s3'
import { cleanupOrphanImages, type PostImageRow } from './plaza.shared'
import { consumeRateBucket, isUuid, requireActiveUser } from './signal.shared'

const MEDIA_UPLOAD_HOURLY_LIMIT = 60
const MEDIA_UPLOAD_WINDOW_MS = 60 * 60_000

export interface MediaServiceDeps {
  pool: Pool
  redis: RedisClient
  s3: S3Storage
  now: () => number
}

export function createMediaService(deps: MediaServiceDeps) {
  const { pool, redis, s3, now } = deps

  return {
    async presignImageUpload(
      visitorId: string,
      input: { contentType?: unknown; byteSize?: unknown },
    ): Promise<{
      mediaId: string
      uploadUrl: string
      expiresIn: number
      requiredHeaders: Record<string, string>
    }> {
      const user = await requireActiveUser(pool, visitorId)
      if (user.status === 'pending_deletion') {
        throw new DataError('账号正在注销冷静期，撤销注销后才能上传图片', 'forbidden')
      }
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
        `gs:rl:media:${visitorId}`,
        nowMs,
        MEDIA_UPLOAD_WINDOW_MS,
        MEDIA_UPLOAD_HOURLY_LIMIT,
        '传图太频繁了，稍后再试',
      )

      const mediaId = crypto.randomUUID()
      const ext = input.contentType === 'image/png' ? 'png' : input.contentType === 'image/jpeg' ? 'jpg' : 'webp'
      const stagingKey = `staging/${mediaId}.${ext}`
      const nowIso = new Date(nowMs).toISOString()

      const orphanKeys = await withTransaction(pool, async (client) => {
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
      await requireActiveUser(pool, visitorId)
      if (!isUuid(mediaId)) {
        throw new DataError('图片不存在或已过期', 'not_found', 'images')
      }

      const rowRes = await pool.query<PostImageRow>(`SELECT * FROM post_images WHERE id = $1`, [mediaId])
      const row = rowRes.rows[0]
      if (!row) {
        throw new DataError('图片不存在或已过期', 'not_found', 'images')
      }
      if (row.uploader_id !== visitorId) {
        throw new DataError('只能确认自己上传的图片', 'forbidden', 'images')
      }
      // 幂等支持：已确认过的图片直接返回结果，避免网络抖动重试失败
      if (row.status === 'ready' || row.status === 'attached') {
        return {
          ref: `/api/post-images/${row.id}`,
          thumbRef: `/api/post-images/${row.id}?variant=thumb`,
          width: row.width,
          height: row.height,
        }
      }

      // 从 RustFS staging 拉回原图，经 sharp 重解码剥离全部 EXIF/GPS/XMP 并生成 480w 缩略图
      const rawBuffer = await s3.getObjectBuffer(row.staging_key, MEDIA_MAX_BYTES)
      if (!isAllowedImageMime(row.mime_type)) {
        throw new DataError('图片格式不支持，换一张再试', 'invalid_input', 'images')
      }
      const processed = await sanitizeAndThumbnailImage(rawBuffer, row.mime_type)

      const objectKey = `posts/${row.id}.webp`
      const thumbKey = `posts/${row.id}_thumb.webp`
      await s3.putObjectBuffer(objectKey, processed.mainBuffer, 'image/webp')
      await s3.putObjectBuffer(thumbKey, processed.thumbBuffer, 'image/webp')

      const confirmedIso = new Date(now()).toISOString()
      await withTransaction(pool, async (client) => {
        const locked = await client.query<PostImageRow>(
          `SELECT * FROM post_images WHERE id = $1 FOR UPDATE`,
          [mediaId],
        )
        const current = locked.rows[0]
        if (!current) {
          throw new DataError('图片已过期，请重新添加', 'invalid_input', 'images')
        }
        if (current.status === 'presigned') {
          await client.query(
            `UPDATE post_images
             SET status = 'ready',
                 mime_type = 'image/webp',
                 object_key = $2,
                 thumb_key = $3,
                 width = $4,
                 height = $5,
                 byte_size = $6,
                 confirmed_at = $7::timestamptz
             WHERE id = $1`,
            [mediaId, objectKey, thumbKey, processed.width, processed.height, processed.byteSize, confirmedIso],
          )
        }
      })

      // 确认无元数据重编码对象已入桶并落库后，立刻删除 staging 中的用户原始文件（防留存带 GPS 原图）
      await s3.deleteObjects([row.staging_key])

      return {
        ref: `/api/post-images/${row.id}`,
        thumbRef: `/api/post-images/${row.id}?variant=thumb`,
        width: processed.width,
        height: processed.height,
      }
    },

    async getAttachedImageBytes(
      mediaId: string,
      variant: 'main' | 'thumb',
    ): Promise<{ buffer: Buffer; contentType: string }> {
      if (!isUuid(mediaId)) {
        throw new DataError('图片不存在', 'not_found')
      }
      const res = await pool.query<{ status: string; object_key: string | null; thumb_key: string | null }>(
        `SELECT status, object_key, thumb_key FROM post_images WHERE id = $1`,
        [mediaId],
      )
      const row = res.rows[0]
      // 仅对已成功挂载到未删除帖子的图片开放匿名读回（防止探测待认领/已删图片）
      if (!row || row.status !== 'attached' || !row.object_key) {
        throw new DataError('图片不存在', 'not_found')
      }
      const key = variant === 'thumb' && row.thumb_key ? row.thumb_key : row.object_key
      const buffer = await s3.getObjectBuffer(key, MEDIA_MAX_BYTES)
      return { buffer, contentType: 'image/webp' }
    },
  }
}

export type MediaService = ReturnType<typeof createMediaService>
