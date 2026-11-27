/**
 * V1.2-3 RustFS 预签名直传图片适配器（零 DOM/window，支持测试注入 fetch 与 CSRF）。
 * 链路：POST /api/media/presign -> PUT uploadUrl（直传 RustFS）-> POST /api/media/:id/confirm（去 EXIF + 缩略图）。
 */
import type { PostImage } from '../constants'
import { DataError } from '../errors'
import { createHttpRequester, seg, type HttpApiOptions } from './client'

export type PostImageBody = Blob | ArrayBuffer | Uint8Array

export type ApiPostImageUploader = (
  visitorId: string,
  body: PostImageBody,
  contentType: 'image/webp' | 'image/jpeg' | 'image/png',
) => Promise<PostImage>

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

export function createApiPostImageUploader(options: HttpApiOptions = {}): ApiPostImageUploader {
  const requester = createHttpRequester({
    ...options,
    timeoutMs: options.timeoutMs ?? 20_000,
  })
  const doFetch: typeof fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init))

  return async (visitorId, body, contentType) => {
    const { blob, byteLength } = toBlob(body, contentType)
    const presign = await requester.call<PresignResponse>('POST', '/media/presign', {
      body: { visitorId, contentType, byteSize: byteLength },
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
      throw new DataError(putRes.status === 413 ? '图片太大了，换一张小一点的' : '图片上传失败，请重试', putRes.status === 413 ? 'payload_too_large' : 'network')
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
