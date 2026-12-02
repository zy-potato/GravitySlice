/**
 * V1.3-1 公开运行配置、公告横幅与无会话申诉 HTTP 辅助（纯 TS，零 DOM 依赖）。
 * 仅在懒加载组件（AuthDrawer / AppealPage / AnnouncementBanner）按需导入，不进入主站首包。
 */
import type { PublicAnnouncementView, PublicRuntimeConfig } from './constants'
import { DataError } from './errors'

const DEFAULT_PUBLIC_CONFIG: PublicRuntimeConfig = {
  authProviders: ['phone', 'email'],
  inviteRequired: false,
}

const PUBLIC_CONFIG_TTL_MS = 30_000
let cachedConfig: { value: PublicRuntimeConfig; fetchedAt: number } | null = null

export function resetPublicConfigCache(): void {
  cachedConfig = null
}

/** 读取服务端公开运行配置（仅 api 模式请求网络，其余模式返回全开缺省） */
export async function fetchPublicConfig(
  mode: 'local' | 'site' | 'api',
  baseUrl = '/api',
): Promise<PublicRuntimeConfig> {
  if (mode !== 'api') return DEFAULT_PUBLIC_CONFIG
  const now = Date.now()
  if (cachedConfig && now - cachedConfig.fetchedAt < PUBLIC_CONFIG_TTL_MS) {
    return cachedConfig.value
  }
  try {
    const res = await fetch(`${baseUrl}/config/public`, {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    })
    if (!res.ok) return DEFAULT_PUBLIC_CONFIG
    const raw = (await res.json()) as Partial<PublicRuntimeConfig>
    const providers = Array.isArray(raw.authProviders)
      ? raw.authProviders.filter((p): p is 'phone' | 'email' => p === 'phone' || p === 'email')
      : []
    const value: PublicRuntimeConfig = {
      authProviders: providers.length > 0 ? providers : ['email'],
      inviteRequired: raw.inviteRequired === true,
    }
    cachedConfig = { value, fetchedAt: now }
    return value
  } catch {
    return cachedConfig?.value ?? DEFAULT_PUBLIC_CONFIG
  }
}

/** 读取当前生效的顶部公告（仅 api 模式请求网络，其余模式返回 null） */
export async function fetchActiveAnnouncement(
  mode: 'local' | 'site' | 'api',
  baseUrl = '/api',
): Promise<PublicAnnouncementView | null> {
  if (mode !== 'api') return null
  try {
    const res = await fetch(`${baseUrl}/announcements/active`, {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    })
    if (!res.ok) return null
    const raw = (await res.json()) as Record<string, unknown> | null
    if (!raw || typeof raw !== 'object') return null
    const candidate = (
      'announcement' in raw && raw.announcement && typeof raw.announcement === 'object'
        ? raw.announcement
        : 'announcement' in raw
          ? null
          : raw
    ) as Partial<PublicAnnouncementView> | null
    if (
      !candidate ||
      typeof candidate.id !== 'string' ||
      typeof candidate.title !== 'string' ||
      typeof candidate.body !== 'string' ||
      typeof candidate.startsAt !== 'string'
    ) {
      return null
    }
    return {
      id: candidate.id,
      title: candidate.title,
      body: candidate.body,
      startsAt: candidate.startsAt,
      endsAt: typeof candidate.endsAt === 'string' ? candidate.endsAt : null,
    }
  } catch {
    return null
  }
}

/** 无会话提交封禁申诉（POST /api/appeals，恒 202 防枚举） */
export async function submitUnauthAppeal(
  input: { sliceId: string; reason: string },
  mode: 'local' | 'site' | 'api',
  baseUrl = '/api',
): Promise<{ ok: true }> {
  if (mode !== 'api') {
    throw new DataError('本机演示模式不支持提交申诉', 'not_implemented')
  }
  let res: Response
  try {
    res = await fetch(`${baseUrl}/appeals`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-GS-Requested-With': 'fetch',
      },
      body: JSON.stringify(input),
    })
  } catch {
    throw new DataError('没能连上服务器，请稍后重试', 'unavailable')
  }
  if (res.status === 202 || res.ok) {
    return { ok: true }
  }
  let payload: { error?: { code?: string; reason?: string } } | null = null
  try {
    payload = (await res.json()) as { error?: { code?: string; reason?: string } }
  } catch {
    // 非 JSON 错误体按状态码回退
  }
  const code = (payload?.error?.code ?? (res.status === 429 ? 'rate_limited' : 'invalid_input')) as DataError['code']
  const reason = payload?.error?.reason ?? '提交失败，请检查引力号与申诉说明后重试'
  throw new DataError(reason, code)
}
