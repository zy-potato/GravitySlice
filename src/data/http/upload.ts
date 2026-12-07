/**
 * V1.2-3 / V1.2-6 RustFS 预签名直传适配器（零 DOM/window，支持测试注入 fetch 与 CSRF）。
 * - 图片链路：POST /api/media/presign -> PUT uploadUrl -> POST /api/media/:id/confirm（sharp 去 EXIF）
 * - 视频链路：POST /api/media/video/presign -> PUT uploadUrl -> POST /api/media/video/:id/confirm -> 轮询 GET /api/media/video/:id
 */
import type { ChatImageAttachment, MediaPurpose, PostImage, VideoStatusView } from '../constants'
import { DataError } from '../errors'
import { VIDEO_MAX_SIZE_LABEL, type AllowedVideoMime } from '@/lib/videoFormats'
import { createHttpRequester, seg, type HttpApiOptions } from './client'

export type PostImageBody = Blob | ArrayBuffer | Uint8Array

export type ApiPostImageUploader = (
  visitorId: string,
  body: PostImageBody,
  contentType: 'image/webp' | 'image/jpeg' | 'image/png',
) => Promise<PostImage>

export type ApiChatImageUploader = (
  visitorId: string,
  body: PostImageBody,
  contentType: 'image/webp' | 'image/jpeg' | 'image/png',
) => Promise<ChatImageAttachment>

export interface ApiVideoUploadOptions {
  purpose: MediaPurpose
  posterMs?: number
  focalX?: number
  focalY?: number
  signal?: AbortSignal
  onPhase?: (phase: 'uploading' | 'processing') => void
}

export type ApiVideoUploader = (
  visitorId: string,
  body: PostImageBody,
  contentType: AllowedVideoMime,
  options: ApiVideoUploadOptions,
) => Promise<VideoStatusView>

interface PresignResponse {
  mediaId: string
  uploadUrl: string
  expiresIn: number
  requiredHeaders: Record<string, string>
}

interface ConfirmResponse {
  ref: string
  thumbRef?: string
  width: number
  height: number
}

function toBlob(body: PostImageBody, contentType: string): { blob: Blob; byteLength: number } {
  if (body instanceof Blob) return { blob: body, byteLength: body.size }
  if (body instanceof ArrayBuffer) return { blob: new Blob([body], { type: contentType }), byteLength: body.byteLength }
  const slice = body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer
  return { blob: new Blob([slice], { type: contentType }), byteLength: body.byteLength }
}

function createImageUploaderForPurpose(purpose: MediaPurpose, options: HttpApiOptions = {}): ApiPostImageUploader {
  const requester = createHttpRequester({
    ...options,
    timeoutMs: options.timeoutMs ?? 20_000,
  })
  const doFetch: typeof fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init))

  return async (visitorId, body, contentType) => {
    const { blob, byteLength } = toBlob(body, contentType)
    const presign = await requester.call<PresignResponse>('POST', '/media/presign', {
      body: { visitorId, contentType, byteSize: byteLength, purpose },
    })

    let putRes: Response
    try {
      putRes = await doFetch(presign.uploadUrl, {
        method: 'PUT',
        headers: {
          ...presign.requiredHeaders,
          'content-type': contentType,
        },
        body: blob,
      })
    } catch {
      throw new DataError('图片上传失败，请重试', 'network')
    }

    if (!putRes.ok) {
      throw new DataError(
        putRes.status === 413 ? '图片太大了，换一张小一点的' : '图片上传失败，请重试',
        putRes.status === 413 ? 'payload_too_large' : 'network',
      )
    }

    const confirmed = await requester.call<ConfirmResponse>('POST', `/media/${seg(presign.mediaId)}/confirm`, {
      body: { visitorId },
    })
    return {
      ref: confirmed.ref,
      width: confirmed.width,
      height: confirmed.height,
    }
  }
}

export function createApiPostImageUploader(options: HttpApiOptions = {}): ApiPostImageUploader {
  return createImageUploaderForPurpose('post', options)
}

export function createApiChatImageUploader(options: HttpApiOptions = {}): ApiChatImageUploader {
  return createImageUploaderForPurpose('chat', options)
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DataError('已取消上传', 'invalid_input'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new DataError('已取消上传', 'invalid_input'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export function createApiVideoUploader(options: HttpApiOptions = {}): ApiVideoUploader {
  const requester = createHttpRequester({
    ...options,
    timeoutMs: options.timeoutMs ?? 60_000,
  })
  const doFetch: typeof fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init))

  return async (visitorId, body, contentType, uploadOptions) => {
    const { blob, byteLength } = toBlob(body, contentType)
    uploadOptions.onPhase?.('uploading')
    const presign = await requester.call<PresignResponse>('POST', '/media/video/presign', {
      body: {
        visitorId,
        contentType,
        byteSize: byteLength,
        purpose: uploadOptions.purpose,
      },
      signal: uploadOptions.signal,
    })

    let putRes: Response
    try {
      putRes = await doFetch(presign.uploadUrl, {
        method: 'PUT',
        headers: {
          'content-type': contentType,
          ...presign.requiredHeaders,
        },
        body: blob,
        signal: uploadOptions.signal,
      })
    } catch {
      if (uploadOptions.signal?.aborted) {
        throw new DataError('已取消上传', 'invalid_input')
      }
      throw new DataError('视频上传失败，请重试', 'network')
    }

    if (!putRes.ok) {
      throw new DataError(
        putRes.status === 413 ? `视频不能超过 ${VIDEO_MAX_SIZE_LABEL}` : '视频上传失败，请重试',
        putRes.status === 413 ? 'payload_too_large' : 'network',
      )
    }

    uploadOptions.onPhase?.('processing')
    let status = await requester.call<VideoStatusView>('POST', `/media/video/${seg(presign.mediaId)}/confirm`, {
      body: {
        visitorId,
        posterMs: uploadOptions.posterMs ?? 0,
        focalX: uploadOptions.focalX ?? 0.5,
        focalY: uploadOptions.focalY ?? 0.5,
      },
      signal: uploadOptions.signal,
    })

    // 自适应轮询：前 5s 每 250ms 探测（配合 C++ 快速重封装毫秒级完成），5–30s 每 600ms，长视频转码期每 1500ms，上限 55 分钟
    const pollStart = Date.now()
    const deadline = pollStart + 55 * 60_000
    while (status.status === 'queued' || status.status === 'processing' || status.status === 'presigned') {
      const elapsed = Date.now() - pollStart
      if (Date.now() >= deadline) {
        throw new DataError('视频处理超时，请稍后再试', 'network')
      }
      const intervalMs = elapsed < 5_000 ? 250 : elapsed < 30_000 ? 600 : 1_500
      await sleepAbortable(intervalMs, uploadOptions.signal)
      status = await requester.call<VideoStatusView>(
        'GET',
        `/media/video/${seg(presign.mediaId)}?visitorId=${seg(visitorId)}`,
        { signal: uploadOptions.signal },
      )
    }

    if (status.status === 'failed') {
      throw new DataError(status.errorReason || '视频处理失败，换一段再试', 'invalid_input', 'video')
    }
    if (!status.ref || !status.posterRef) {
      throw new DataError('视频还没准备好，请重试', 'internal', 'video')
    }
    return status
  }
}
