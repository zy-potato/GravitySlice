import type { ChatImageAttachment, MediaPurpose, VideoStatusView } from '@/data'
import type { AllowedVideoMime } from '@/lib/videoFormats'
import { storage } from '@/app/storage'

const API_BUILD = import.meta.env.VITE_DATA_MODE === 'api'

function readCsrfCookie(): string | null {
  if (typeof document === 'undefined') return null
  for (const part of document.cookie.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    if (part.slice(0, idx).trim() === 'gs_csrf') {
      const val = part.slice(idx + 1).trim()
      try {
        return val ? decodeURIComponent(val) : null
      } catch {
        return val || null
      }
    }
  }
  return null
}

/** api 模式聊天图片预签名直传（与 dataMode 拆开，确保不进 api 首包） */
export const uploadApiChatImage:
  | ((
      visitorId: string,
      body: Blob | ArrayBuffer | Uint8Array,
      contentType: 'image/webp' | 'image/jpeg' | 'image/png',
    ) => Promise<ChatImageAttachment>)
  | null = API_BUILD
  ? async (visitorId, body, contentType) => {
      const { createApiChatImageUploader } = await import('@/data/http/upload')
      const uploader = createApiChatImageUploader({
        baseUrl: '/api',
        getVisitorId: () => storage.getVisitorId(),
        getCsrfToken: readCsrfCookie,
      })
      return uploader(visitorId, body, contentType)
    }
  : null

/** api 模式异步视频直传与 C++20 Worker 转码等待（与 dataMode 拆开，确保不进 api 首包） */
export const uploadApiVideo:
  | ((
      visitorId: string,
      body: Blob | ArrayBuffer | Uint8Array,
      contentType: AllowedVideoMime,
      options: {
        purpose: MediaPurpose
        posterMs?: number
        focalX?: number
        focalY?: number
        signal?: AbortSignal
        onPhase?: (phase: 'uploading' | 'processing') => void
      },
    ) => Promise<VideoStatusView>)
  | null = API_BUILD
  ? async (visitorId, body, contentType, options) => {
      const { createApiVideoUploader } = await import('@/data/http/upload')
      const uploader = createApiVideoUploader({
        baseUrl: '/api',
        getVisitorId: () => storage.getVisitorId(),
        getCsrfToken: readCsrfCookie,
      })
      return uploader(visitorId, body, contentType, options)
    }
  : null
