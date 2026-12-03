/**
 * HttpApi 共享请求内核（DATA §41.4）：零 DOM/window，支持 Cookie/CSRF 与 Bearer 双通道。
 */
import type { DataErrorField } from '../constants'
import { DataError } from '../errors'

export interface HttpApiOptions {
  /** 缺省 '/api' */
  baseUrl?: string
  /** 可选读取当前本机访客 ID */
  getVisitorId?: () => string | null
  /** 可选读取当前 CSRF Cookie（M-2 兜底，保持 src/data 零 DOM） */
  getCsrfToken?: () => string | null
  /** 可选读取 Bearer Token（为 V2.0 原生端/测试预留） */
  getBearerToken?: () => string | null
  /** 测试注入 */
  fetch?: typeof fetch
  /** 请求超时毫秒，缺省 10000 */
  timeoutMs?: number
}

export const HTTP_REASON = {
  rateLimited: '现在人有点多，稍后再试',
  network: '没能连上，请稍后重试',
  notImplemented: '该功能将在后续独立后端阶段接入',
} as const

const ERROR_FIELDS: readonly string[] = [
  'slice',
  'note',
  'placeLabel',
  'need',
  'ttl',
  'place',
  'title',
  'text',
  'images',
  'video',
  'comment',
  'phone',
  'email',
  'code',
  'bio',
  'avatar',
  'sliceId',
  'name',
  'password',
  'oldPassword',
  'inviteCode',
  'category',
] satisfies DataErrorField[]

interface ErrorBody {
  code: string
  reason: string
  field?: DataErrorField
}

function errorBodyOf(parsed: unknown): ErrorBody | null {
  if (typeof parsed !== 'object' || parsed === null) return null
  const error = (parsed as { error?: unknown }).error
  if (typeof error !== 'object' || error === null) return null
  const { code, reason, field } = error as { code?: unknown; reason?: unknown; field?: unknown }
  if (typeof code !== 'string' || !code || typeof reason !== 'string' || !reason) return null
  return typeof field === 'string' && ERROR_FIELDS.includes(field)
    ? { code, reason, field: field as DataErrorField }
    : { code, reason }
}

function errorFromResponse(status: number, parsed: unknown): DataError {
  const body = errorBodyOf(parsed)
  if (status === 429) return new DataError(body?.reason ?? HTTP_REASON.rateLimited, 'rate_limited', body?.field)
  if (!body) return new DataError(HTTP_REASON.network, 'network')
  if (status === 401) return new DataError(body.reason, 'unauthorized', body.field)
  return new DataError(body.reason, body.code, body.field)
}

export interface CallOptions {
  body?: unknown
  nullOn404?: boolean
  empty?: boolean
  signal?: AbortSignal
}

export const seg = (id: string): string => encodeURIComponent(id)

export function createHttpRequester(options: HttpApiOptions = {}) {
  const baseUrl = (options.baseUrl ?? '/api').replace(/\/+$/, '')
  const timeoutMs = options.timeoutMs ?? 10_000
  const doFetch: typeof fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init))
  let csrfToken: string | null = null

  function syncCsrfFromResponse(res: Response, parsed: unknown): void {
    const headerToken = res.headers?.get?.('x-gs-csrf-token')
    if (typeof headerToken === 'string' && headerToken.length > 0) {
      csrfToken = headerToken
      return
    }
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      const bodyToken = (parsed as { csrfToken?: unknown }).csrfToken
      if (typeof bodyToken === 'string' && bodyToken.length > 0) {
        csrfToken = bodyToken
      }
    }
  }

  async function call<T>(method: string, path: string, opts: CallOptions = {}): Promise<T> {
    const headers: Record<string, string> = { accept: 'application/json' }
    const bearer = options.getBearerToken?.()
    if (typeof bearer === 'string' && bearer.length > 0) {
      headers.authorization = `Bearer ${bearer}`
    }
    if (method !== 'GET' && method !== 'HEAD') {
      headers['x-gs-requested-with'] = 'fetch'
      const effectiveCsrf = options.getCsrfToken?.() ?? csrfToken ?? null
      if (effectiveCsrf) headers['x-gs-csrf-token'] = effectiveCsrf
    }
    let body: string | undefined
    if (opts.body !== undefined) {
      headers['content-type'] = 'application/json'
      body = JSON.stringify(opts.body)
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const onExternalAbort = () => controller.abort()
    if (opts.signal) {
      if (opts.signal.aborted) controller.abort()
      else opts.signal.addEventListener('abort', onExternalAbort, { once: true })
    }
    let res: Response
    let text: string
    try {
      res = await doFetch(`${baseUrl}${path}`, {
        method,
        headers,
        body,
        credentials: 'include',
        cache: 'no-store',
        signal: controller.signal,
      })
      text = await res.text()
    } catch {
      if (opts.signal?.aborted) {
        throw new DataError('已取消操作', 'invalid_input')
      }
      throw new DataError(HTTP_REASON.network, 'network')
    } finally {
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onExternalAbort)
    }

    let parsed: unknown = undefined
    if (text) {
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = undefined
      }
    }
    syncCsrfFromResponse(res, parsed)

    if (res.ok) {
      if (opts.empty) return undefined as T
      if (parsed === undefined) throw new DataError(HTTP_REASON.network, 'network')
      return parsed as T
    }
    if (res.status === 404 && opts.nullOn404 && errorBodyOf(parsed)?.code === 'not_found') {
      return null as T
    }
    throw errorFromResponse(res.status, parsed)
  }

  return {
    call,
    clearCsrf() {
      csrfToken = null
    },
    getVisitorId: options.getVisitorId,
  }
}

export type HttpRequester = ReturnType<typeof createHttpRequester>

/** 最近一次 createHttpApi 的请求内核（V1.2-5）：实时票据复用同一套 Cookie/CSRF/Bearer 通道 */
let sharedRequester: HttpRequester | null = null
export const setSharedHttpRequester = (r: HttpRequester): void => {
  sharedRequester = r
}
export const getSharedHttpRequester = (): HttpRequester | null => sharedRequester
