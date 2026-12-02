import { useSyncExternalStore } from 'react'
import {
  DataError,
  configureData,
  createHttpApi,
  localData,
  type DataApi,
  type HttpDataApi,
  type SitePostImageUploader,
} from '@/data'
import { withDemoPartner } from '@/demo'
import { storage } from '@/app/storage'

/**
 * 数据模式装配（DATA §41、V1.3-2 退役比赛版 site 后）：浏览器专属适配文件，src/data 不读构建变量。
 * - local：本机内存实现 + 演示伙伴（缺省构建）
 * - api：独立后端构建，走 /api（HttpApi + Cookie 会话）
 *
 * 本模块在被引入时（首次渲染之前）完成装配。
 */
export type DataMode = 'local' | 'api'

const API_BUILD = import.meta.env.VITE_DATA_MODE === 'api'

const mode: DataMode = API_BUILD ? 'api' : 'local'
const modeListeners = new Set<() => void>()
const unauthorizedListeners = new Set<() => void>()
const authRequiredListeners = new Set<() => void>()
/** 身份代次：外壳每次作废本页身份就加一，用来认出「作废之前发出、之后才回来」的请求 */
let identityEpoch = 0

export function isUnauthorized(error: unknown): boolean {
  return error instanceof DataError && error.code === 'unauthorized'
}

/** 登录/改密/找回/换绑流程方法自身的凭证校验失败也会返回 unauthorized，不当作「当前会话失效」清掉本机身份 */
const CREDENTIAL_UNAUTHORIZED_METHODS: ReadonlySet<string> = new Set([
  'loginWithPassword',
  'setPassword',
  'resetPassword',
  'authenticateWithCode',
  'rebindIdentity',
])

/** 成功后会轮换会话 Cookie 的方法：旧会话发出、迟到的 401 不能算到新会话头上 */
const SESSION_ROTATING_METHODS: ReadonlySet<string> = new Set([
  'authenticateWithCode',
  'upgradeGuestAccount',
  'loginWithPassword',
])

function isCredentialUnauthorized(name: string, args: readonly unknown[]): boolean {
  if (CREDENTIAL_UNAUTHORIZED_METHODS.has(name)) return true
  if (name === 'sendAuthCode') {
    const input = args[0] as { purpose?: unknown } | undefined
    return input?.purpose === 'reset_password'
  }
  return false
}

/**
 * 任何会话级调用以 unauthorized 拒绝 → 通知外壳换新身份。集中在这里拦一次，各调用点不必各写一遍；
 * 登录/换绑凭证或票据校验类调用自身的 unauthorized 原样上抛给调用方，不触发全局清身份。
 * 发出时的身份已被作废（代次变了）的请求不再通知：它迟到的 401 说的是旧身份，不能算到新身份头上。
 */
function watchUnauthorized(api: DataApi): DataApi {
  const wrapped: Record<string, unknown> = {}
  for (const [name, fn] of Object.entries(api) as [string, unknown][]) {
    if (typeof fn !== 'function') continue
    wrapped[name] = (...args: unknown[]) => {
      const epoch = identityEpoch
      const skipNotify = isCredentialUnauthorized(name, args)
      const rotatesSession = SESSION_ROTATING_METHODS.has(name)
      return (fn as (...a: unknown[]) => Promise<unknown>)(...args).then(
        (value) => {
          if (rotatesSession) identityEpoch += 1
          return value
        },
        (error: unknown) => {
          if (!skipNotify && isUnauthorized(error) && epoch === identityEpoch) {
            unauthorizedListeners.forEach((listener) => listener())
          }
          throw error
        },
      )
    }
  }
  return wrapped as DataApi
}

export function isAuthRequired(error: unknown): boolean {
  return error instanceof DataError && error.code === 'auth_required'
}

/**
 * 游客写拦截兜底（V1.3-3 §4.1）：任何调用以 auth_required 拒绝 → 通知外壳打开全局登录抽屉。
 * 页面入口已按 requireRegistered 先拦一道；这里兜住漏网的入口，错误仍原样抛给调用方（页面照常回滚乐观更新）。
 * 用 Proxy 包装，local 实现上 DataApi 以外的方法（如演示伙伴）也原样透传。
 */
function watchAuthRequired<T extends object>(api: T): T {
  return new Proxy(api, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver)
      if (typeof value !== 'function') return value
      return (...args: unknown[]) => {
        const result: unknown = (value as (...a: unknown[]) => unknown).apply(target, args)
        if (result instanceof Promise) {
          return result.catch((error: unknown) => {
            if (isAuthRequired(error)) authRequiredListeners.forEach((listener) => listener())
            throw error
          })
        }
        return result
      }
    },
  })
}

export function readCsrfCookie(): string | null {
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

const httpApi: HttpDataApi | null = API_BUILD
  ? createHttpApi({
      baseUrl: '/api',
      getVisitorId: () => storage.getVisitorId(),
      getCsrfToken: readCsrfCookie,
    })
  : null

/**
 * 本机实现套上演示伙伴（DATA §16.3）：仅在 local 构建实例化。页面代码不知道它存在。
 */
const localWithPartner = API_BUILD ? null : withDemoPartner(localData)

/** 刷新恢复本机会话后，替本机未结束信号与 pending 演示回应补排演示伙伴动作（DATA §31.2）；api 模式为空操作 */
export function resumeLocalDemoPartner(visitorId: string): void {
  localWithPartner?.resumeDemoPartner(visitorId)
}

if (httpApi) {
  configureData(watchAuthRequired(watchUnauthorized(httpApi)))
} else if (localWithPartner) {
  configureData(watchAuthRequired(localWithPartner))
}

/**
 * api 模式发帖图片的上传（v1.2-3-plaza.md）：
 * 按需动态加载 http/upload，通过 S3/OSS/COS 预签名直传 + 服务端去 EXIF/GPS 复检；local 模式为 null。
 */
export const uploadSitePostImage: SitePostImageUploader | null = API_BUILD
  ? async (visitorId, body, contentType) => {
      const { createApiPostImageUploader } = await import('@/data/http/upload')
      const uploader = createApiPostImageUploader({
        baseUrl: '/api',
        getVisitorId: () => storage.getVisitorId(),
        getCsrfToken: readCsrfCookie,
      })
      return uploader(visitorId, body, contentType)
    }
  : null

/** api 模式下吊销服务端 Redis 会话并清除会话 Cookie；local 模式为空操作 */
export async function logoutApiSession(): Promise<void> {
  if (!API_BUILD || !httpApi) return
  await httpApi.logout().catch(() => undefined)
}

export function getDataMode(): DataMode {
  return mode
}

function subscribeMode(listener: () => void) {
  modeListeners.add(listener)
  return () => {
    modeListeners.delete(listener)
  }
}

export function useDataMode(): DataMode {
  return useSyncExternalStore(subscribeMode, getDataMode, getDataMode)
}

/** 外壳订阅「身份失效」；返回取消函数 */
export function onUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener)
  return () => {
    unauthorizedListeners.delete(listener)
  }
}

/** 外壳订阅「需要正式账号」（游客写被拒）；返回取消函数 */
export function onAuthRequired(listener: () => void): () => void {
  authRequiredListeners.add(listener)
  return () => {
    authRequiredListeners.delete(listener)
  }
}

/** 外壳作废本页身份时调用：此前发出的请求再 401 不再通知 */
export function retireIdentity() {
  identityEpoch += 1
}

export async function enterWithFallback<T>(
  attempt: () => Promise<T>,
  _opts: { freshIdentity?: boolean } = {},
): Promise<{ value: T; fellBack: null }> {
  return { value: await attempt(), fellBack: null }
}
