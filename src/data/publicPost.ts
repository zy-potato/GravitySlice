/**
 * V1.4-5 D1 单帖只读分享落地公开读取模块（纯 TS，零 DOM 依赖，严禁引用 ./store）。
 * 仅由懒加载的 PublicPostPreviewPage 动态引入，保持 api 模式主站首包 0B 增量。
 */
import type { PublicPostPreview } from './constants'
import { DataError } from './errors'

const PUBLIC_POST_TIMEOUT_MS = 8_000

function isPreviewPayload(raw: unknown): raw is PublicPostPreview {
  if (typeof raw !== 'object' || raw === null) return false
  const obj = raw as Record<string, unknown>
  return (
    typeof obj.id === 'string' &&
    typeof obj.authorName === 'string' &&
    typeof obj.authorAvatarSeed === 'string' &&
    typeof obj.text === 'string' &&
    Array.isArray(obj.images) &&
    typeof obj.createdAt === 'string'
  )
}

/**
 * api 模式无会话读取公开单帖只读预览（GET /api/public/posts/:id）。
 * 404 返回 null；429 / 网络错误抛 DataError 供落地页展示重试态。
 */
export async function fetchApiPublicPostPreview(
  postId: string,
  baseUrl = '',
): Promise<PublicPostPreview | null> {
  const id = typeof postId === 'string' ? postId.trim() : ''
  if (!id) return null
  const prefix = baseUrl.replace(/\/+$/, '')
  const url = `${prefix}/api/public/posts/${encodeURIComponent(id)}`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PUBLIC_POST_TIMEOUT_MS)
  try {
    const res = await fetch(url, {
      method: 'GET',
      credentials: 'omit',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
    if (res.status === 404) return null
    if (!res.ok) {
      let reason = '帖子暂时无法加载，请稍后重试'
      let code: 'rate_limited' | 'internal' = res.status === 429 ? 'rate_limited' : 'internal'
      try {
        const body = (await res.json()) as { error?: { reason?: string; code?: string } }
        if (typeof body?.error?.reason === 'string' && body.error.reason) {
          reason = body.error.reason
        }
        if (body?.error?.code === 'rate_limited') code = 'rate_limited'
      } catch {
        // ignore invalid json
      }
      throw new DataError(reason, code)
    }
    const payload = (await res.json()) as unknown
    if (!isPreviewPayload(payload)) return null
    return payload
  } catch (error) {
    if (error instanceof DataError) throw error
    if (error instanceof Error && error.name === 'AbortError') {
      throw new DataError('加载超时，请稍后重试', 'unavailable')
    }
    throw new DataError('网络开小差了，请稍后重试', 'unavailable')
  } finally {
    clearTimeout(timer)
  }
}
