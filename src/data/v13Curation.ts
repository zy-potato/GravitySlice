/**
 * V1.3-2 前端轻量只读/AI 辅助 HTTP 适配（纯 TS，零 DOM 依赖，仅在懒加载页面/抽屉按需导入，不进主站首包）：
 * - P7 广场官方精选专题列表与详情
 * - DeepSeek 辅助帖子转信号建议
 */
import type {
  PlazaCollectionDetailView,
  PlazaCollectionView,
  PostSignalSuggestion,
} from './constants'
import { DataError } from './errors'

export async function fetchPlazaCollections(
  mode: 'local' | 'api',
  baseUrl = '/api',
): Promise<PlazaCollectionView[]> {
  if (mode !== 'api') return []
  try {
    const res = await fetch(`${baseUrl}/plaza/collections`, {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    })
    if (!res.ok) return []
    const payload = (await res.json()) as { items?: PlazaCollectionView[] }
    return Array.isArray(payload?.items) ? payload.items : []
  } catch {
    return []
  }
}

export async function fetchPlazaCollectionDetail(
  slug: string,
  mode: 'local' | 'api',
  visitorId?: string | null,
  baseUrl = '/api',
): Promise<PlazaCollectionDetailView | null> {
  if (mode !== 'api') return null
  const qs = visitorId ? `?visitorId=${encodeURIComponent(visitorId)}` : ''
  const res = await fetch(`${baseUrl}/plaza/collections/${encodeURIComponent(slug)}${qs}`, {
    method: 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  })
  if (res.status === 404) return null
  if (!res.ok) {
    throw new DataError('加载专题失败，请稍后重试', 'unavailable')
  }
  return (await res.json()) as PlazaCollectionDetailView
}

export async function suggestSignalFromPost(
  postId: string,
  mode: 'local' | 'api',
  opts: { visitorId?: string | null; csrfToken?: string | null; baseUrl?: string } = {},
): Promise<PostSignalSuggestion> {
  if (mode !== 'api') {
    throw new DataError('本机演示模式不支持智能邀约建议', 'not_implemented')
  }
  const baseUrl = opts.baseUrl ?? '/api'
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'X-GS-Requested-With': 'fetch',
  }
  if (opts.csrfToken) headers['X-GS-CSRF-Token'] = opts.csrfToken

  let res: Response
  try {
    res = await fetch(`${baseUrl}/plaza/posts/${encodeURIComponent(postId)}/suggest-signal`, {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify(opts.visitorId ? { visitorId: opts.visitorId } : {}),
    })
  } catch {
    throw new DataError('网络开小差了，请稍后重试', 'network')
  }
  if (!res.ok) {
    let payload: { error?: { code?: string; reason?: string } } | null = null
    try {
      payload = (await res.json()) as { error?: { code?: string; reason?: string } }
    } catch {
      // ignore
    }
    throw new DataError(
      payload?.error?.reason ?? '生成建议失败，请稍后重试',
      (payload?.error?.code as DataError['code']) ?? 'unavailable',
    )
  }
  return (await res.json()) as PostSignalSuggestion
}
