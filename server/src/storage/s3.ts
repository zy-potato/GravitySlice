/**
 * S3 / RustFS 预签名直传与 Sharp 强制重解码去 EXIF/GPS 防线（V1.2-3，v1.2-3-plaza.md §1.2）。
 *
 * 设计要点（LEARNING §2）：
 * 1. 双 S3Client 分离内外端点：容器内读写走 S3_ENDPOINT（http://rustfs:9000），
 *    签发给浏览器的预签名 PUT URL 必须使用 S3_PUBLIC_ENDPOINT（http://127.0.0.1:9000），
 *    因为 AWS SigV4 会把 Host 参与签名计算，内外网域名不一致会导致直传 SignatureDoesNotMatch；
 * 2. 客户端压缩后仍不信任其二进制：confirm 阶段拉回 staging 对象，校验魔数后用 sharp 重解码并剥离全部元数据，
 *    输出无 metadata 的 WebP 主图与 480w 缩略图，再二次扫描确认零 EXIF/XMP/IPTC 才入库并立刻删除 staging 原图。
 */
import {
  CreateBucketCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import sharp from 'sharp'
import { DataError } from '@/data/errors'

import type { ServerConfig } from '../config'

export const MEDIA_MAX_BYTES = 5 * 1024 * 1024
export const VIDEO_MAX_BYTES = 50 * 1024 * 1024
export const MEDIA_PRESIGN_TTL_SEC = 15 * 60
export const MEDIA_MAIN_MAX_SIDE = 2048
export const MEDIA_THUMB_MAX_WIDTH = 480

export type AllowedImageMime = 'image/webp' | 'image/jpeg' | 'image/png'
export type AllowedVideoMime = 'video/mp4' | 'video/quicktime' | 'video/webm'

const ALLOWED_MIMES: ReadonlySet<string> = new Set(['image/webp', 'image/jpeg', 'image/png'])
const ALLOWED_VIDEO_MIMES: ReadonlySet<string> = new Set(['video/mp4', 'video/quicktime', 'video/webm'])

export function isAllowedImageMime(value: unknown): value is AllowedImageMime {
  return typeof value === 'string' && ALLOWED_MIMES.has(value)
}

export function isAllowedVideoMime(value: unknown): value is AllowedVideoMime {
  return typeof value === 'string' && ALLOWED_VIDEO_MIMES.has(value)
}

function detectImageSignature(buf: Buffer): AllowedImageMime | null {
  if (buf.length < 12) return null
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png'
  }
  // WebP: RIFF....WEBP
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp'
  }
  return null
}

/**
 * 二次安全复检：确认 sharp 重解码后的 WebP 字节中不含 EXIF / XMP / IPTC 元数据或位置块
 */
async function assertCleanWebp(buf: Buffer): Promise<{ width: number; height: number }> {
  const meta = await sharp(buf).metadata()
  if (meta.exif || meta.xmp || meta.iptc) {
    throw new DataError('图片元数据清理未通过，请换一张再试', 'invalid_input', 'images')
  }
  // 扫描 RIFF 块头与特征标签（防隐藏尾部 chunk）
  if (
    buf.includes(Buffer.from('Exif\0\0')) ||
    buf.includes(Buffer.from('http://ns.adobe.com/xap')) ||
    buf.includes(Buffer.from('EXIF')) ||
    buf.includes(Buffer.from('XMP '))
  ) {
    throw new DataError('图片里带有位置等信息，换一张再试', 'invalid_input', 'images')
  }
  const width = meta.width ?? 0
  const height = meta.height ?? 0
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 4096 || height > 4096) {
    throw new DataError('图片尺寸无效，换一张再试', 'invalid_input', 'images')
  }
  return { width, height }
}

export interface SanitizedImages {
  mainBuffer: Buffer
  thumbBuffer: Buffer
  width: number
  height: number
  byteSize: number
}

/**
 * Sharp 重解码管线：魔数核验 → 自动按方向旋转后去全部元数据输出 WebP 主图与缩略图 → 二次复检
 */
export async function sanitizeAndThumbnailImage(rawBuffer: Buffer, expectedMime: AllowedImageMime): Promise<SanitizedImages> {
  if (rawBuffer.length === 0 || rawBuffer.length > MEDIA_MAX_BYTES) {
    throw new DataError('图片大小超出限制', 'payload_too_large', 'images')
  }
  const detected = detectImageSignature(rawBuffer)
  if (!detected || detected !== expectedMime) {
    throw new DataError('图片格式不对，换一张再试', 'invalid_input', 'images')
  }

  let mainBuffer: Buffer
  let thumbBuffer: Buffer
  try {
    // rotate() 根据 EXIF Orientation 转正像素后再丢弃全部 EXIF（不调用 keepMetadata/withMetadata）
    const basePipeline = sharp(rawBuffer, { limitInputPixels: 25_000_000 }).rotate()
    mainBuffer = await basePipeline
      .clone()
      .resize({ width: MEDIA_MAIN_MAX_SIDE, height: MEDIA_MAIN_MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer()

    thumbBuffer = await basePipeline
      .clone()
      .resize({ width: MEDIA_THUMB_MAX_WIDTH, withoutEnlargement: true })
      .webp({ quality: 75 })
      .toBuffer()
  } catch {
    throw new DataError('图片无法解码，换一张再试', 'invalid_input', 'images')
  }

  const dims = await assertCleanWebp(mainBuffer)
  await assertCleanWebp(thumbBuffer)

  return {
    mainBuffer,
    thumbBuffer,
    width: dims.width,
    height: dims.height,
    byteSize: mainBuffer.length,
  }
}

/**
 * 仅允许公域已挂载前缀（posts/*、videos/*）构造 CDN 直链；
 * 严格按白名单放行，杜绝 chat_media/*、chat_videos/*、staging/* 或路径穿越泄露至公网 CDN。
 */
export function buildPublicCdnUrlFromBase(base: string, key: string): string | null {
  const cleanBase = base.trim().replace(/\/+$/, '')
  if (!cleanBase) return null
  const cleanKey = key.replace(/^\/+/, '')
  if (
    !cleanKey ||
    cleanKey.includes('..') ||
    cleanKey.includes('\\') ||
    /[?#\s]/.test(cleanKey) ||
    /%2e/i.test(cleanKey)
  ) {
    return null
  }
  if (!cleanKey.startsWith('posts/') && !cleanKey.startsWith('videos/')) return null
  return `${cleanBase}/${cleanKey}`
}

export function createS3Storage(config: ServerConfig) {
  const credentials = {
    accessKeyId: config.s3AccessKey,
    secretAccessKey: config.s3SecretKey,
  }
  // V1.3-2（LEARNING §2）：
  // 1. 阿里云 OSS / 腾讯云 COS 强制要求 Virtual-Hosted Style（forcePathStyle: false），
  //    而本机 RustFS / R2 走 Path-Style（forcePathStyle: true），由 S3_FORCE_PATH_STYLE 统一切换；
  // 2. AWS SDK v3 >= 3.729 默认 WHEN_SUPPORTED 会在预签名 PUT 附加 CRC32 校验和头，
  //    部分 OSS/COS S3 兼容网关不认该参数会导致 403/400，显式锁定 WHEN_REQUIRED 规避。
  const commonClientOpts = {
    region: config.s3Region,
    forcePathStyle: config.s3ForcePathStyle,
    requestChecksumCalculation: 'WHEN_REQUIRED' as const,
    responseChecksumValidation: 'WHEN_REQUIRED' as const,
    credentials,
  }
  const internalClient = new S3Client({
    ...commonClientOpts,
    endpoint: config.s3Endpoint,
  })
  // 预签名 URL 供宿主浏览器 / 测试直连 S3/OSS/COS，Host 必须匹配对外端点
  const presignClient =
    config.s3PublicEndpoint === config.s3Endpoint
      ? internalClient
      : new S3Client({
          ...commonClientOpts,
          endpoint: config.s3PublicEndpoint,
        })

  let bucketReadyPromise: Promise<void> | null = null

  async function ensureBucket(): Promise<void> {
    if (config.s3SkipBucketInit) return
    if (!bucketReadyPromise) {
      bucketReadyPromise = (async () => {
        try {
          await internalClient.send(new HeadBucketCommand({ Bucket: config.s3Bucket }))
        } catch {
          try {
            await internalClient.send(new CreateBucketCommand({ Bucket: config.s3Bucket }))
          } catch (err: unknown) {
            const name = (err as { name?: string })?.name
            if (name !== 'BucketAlreadyOwnedByYou' && name !== 'BucketAlreadyExists') {
              bucketReadyPromise = null
              throw err
            }
          }
        }
        // 配置 CORS 放行白名单 Origin 的浏览器预签名直传 PUT
        try {
          await internalClient.send(
            new PutBucketCorsCommand({
              Bucket: config.s3Bucket,
              CORSConfiguration: {
                CORSRules: [
                  {
                    AllowedHeaders: ['*'],
                    AllowedMethods: ['GET', 'PUT', 'HEAD'],
                    AllowedOrigins: [...config.allowedOrigins],
                    ExposeHeaders: ['ETag'],
                    MaxAgeSeconds: 3600,
                  },
                ],
              },
            }),
          )
        } catch {
          // 部分 S3 兼容网关可能不支持或已预设 CORS，不阻断主流程
        }
      })()
    }
    return bucketReadyPromise
  }

  async function streamToBuffer(body: unknown, maxBytes: number): Promise<Buffer> {
    if (!body || typeof body !== 'object') {
      throw new DataError('图片还没上传完，请重试', 'not_found', 'images')
    }
    const chunks: Buffer[] = []
    let total = 0
    for await (const chunk of body as AsyncIterable<Uint8Array>) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      total += buf.length
      if (total > maxBytes) {
        throw new DataError('图片大小超出限制', 'payload_too_large', 'images')
      }
      chunks.push(buf)
    }
    return Buffer.concat(chunks)
  }

  return {
    ensureBucket,

    /** 仅限公域已挂载对象（posts/*、videos/*）构造 CDN 直链；私域 chat_media/* / chat_videos/* 严禁外泄 */
    buildPublicCdnUrl(key: string): string | null {
      return buildPublicCdnUrlFromBase(config.s3CdnBaseUrl, key)
    },

    async presignStagingPut(key: string, contentType: AllowedImageMime | AllowedVideoMime): Promise<string> {
      await ensureBucket()
      const cmd = new PutObjectCommand({
        Bucket: config.s3Bucket,
        Key: key,
        ContentType: contentType,
      })
      return getSignedUrl(presignClient, cmd, { expiresIn: MEDIA_PRESIGN_TTL_SEC })
    },

    async getObjectStreamWithRange(
      key: string,
      rangeHeader?: string,
    ): Promise<{
      stream: AsyncIterable<Uint8Array>
      statusCode: 200 | 206
      contentLength: number | undefined
      contentRange: string | undefined
      contentType: string
    }> {
      await ensureBucket()
      const cleanRange =
        typeof rangeHeader === 'string' && /^bytes=\d*-\d*$/i.test(rangeHeader.trim())
          ? rangeHeader.trim()
          : undefined
      try {
        const res = await internalClient.send(
          new GetObjectCommand({
            Bucket: config.s3Bucket,
            Key: key,
            ...(cleanRange ? { Range: cleanRange } : {}),
          }),
        )
        if (!res.Body || typeof res.Body !== 'object') {
          throw new DataError('视频不存在', 'not_found')
        }
        const statusCode: 200 | 206 = cleanRange && res.ContentRange ? 206 : 200
        return {
          stream: res.Body as AsyncIterable<Uint8Array>,
          statusCode,
          contentLength: typeof res.ContentLength === 'number' ? res.ContentLength : undefined,
          contentRange: res.ContentRange,
          contentType: res.ContentType || 'video/mp4',
        }
      } catch (err: unknown) {
        if (err instanceof DataError) throw err
        const status = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode
        if (status === 416) {
          throw new DataError('视频分片范围无效', 'invalid_input')
        }
        if (status === 404 || (err as { name?: string })?.name === 'NoSuchKey') {
          throw new DataError('视频不存在', 'not_found')
        }
        throw err
      }
    },

    async getObjectBuffer(key: string, maxBytes = MEDIA_MAX_BYTES): Promise<Buffer> {
      await ensureBucket()
      try {
        const res = await internalClient.send(new GetObjectCommand({ Bucket: config.s3Bucket, Key: key }))
        return await streamToBuffer(res.Body, maxBytes)
      } catch (err: unknown) {
        if (err instanceof DataError) throw err
        const status = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode
        if (status === 404 || (err as { name?: string })?.name === 'NoSuchKey') {
          throw new DataError('图片已过期或未上传，请重新添加', 'invalid_input', 'images')
        }
        throw err
      }
    },

    async putObjectBuffer(key: string, buffer: Buffer, contentType: string): Promise<void> {
      await ensureBucket()
      await internalClient.send(
        new PutObjectCommand({
          Bucket: config.s3Bucket,
          Key: key,
          Body: buffer,
          ContentType: contentType,
        }),
      )
    },

    async deleteObjects(keys: string[]): Promise<void> {
      const filtered = keys.filter(Boolean)
      if (filtered.length === 0) return
      await ensureBucket()
      await internalClient
        .send(
          new DeleteObjectsCommand({
            Bucket: config.s3Bucket,
            Delete: {
              Objects: filtered.map((Key) => ({ Key })),
              Quiet: true,
            },
          }),
        )
        .catch(() => undefined)
    },

    async close(): Promise<void> {
      internalClient.destroy()
      if (presignClient !== internalClient) presignClient.destroy()
    },
  }
}

export type S3Storage = ReturnType<typeof createS3Storage>
