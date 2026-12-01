import { useSyncExternalStore } from 'react'
import {
  DataError,
  configureData,
  createHttpApi,
  createSiteApi,
  createSitePostImageUploader,
  exportLocalComments,
  exportLocalPostMarks,
  localData,
  type DataApi,
  type HttpDataApi,
  type SitePostImageUploader,
} from '@/data'
import { withDemoPartner } from '@/demo'
import { storage } from '@/app/storage'

/**
 * 数据模式装配（DATA §13.3、§13.4、§41）：浏览器专属的适配文件，src/data 不读构建变量。
 * - local：本机内存实现 + 演示伙伴（缺省构建）
 * - site：站点构建，走 /functions/v1/app/api
 * - api：独立后端构建，走 /api（HttpApi + Cookie 会话）
 * - fallback：站点构建，但本次会话「进入」时连不上或被限流，已退回本机演示；只记在内存，刷新后重试站点
 *
 * 本模块在被引入时（首次渲染之前）完成装配。
 */
export type DataMode = 'local' | 'site' | 'api' | 'fallback'

/** 退回本机演示的原因：限流 / 连不上（含站点内部错误） */
export type FallbackReason = 'busy' | 'offline'

const SITE_BUILD = import.meta.env.VITE_DATA_MODE === 'site'
const API_BUILD = import.meta.env.VITE_DATA_MODE === 'api'

/** 站点函数的地址前缀：Qoder 网关只把 /functions/v1/app/* 转给站点函数，/api/* 一律 404（2026-11-12 实测） */
const SITE_API_BASE = '/functions/v1/app/api'

/** 密钥只按当前访客 id 取：id 对不上（换过身份）就当没有，适配器会以 unauthorized 拒绝 */
function siteKeyOf(visitorId: string): string | null {
  return storage.getVisitorId() === visitorId ? storage.getVisitorKey() : null
}

let mode: DataMode = API_BUILD ? 'api' : SITE_BUILD ? 'site' : 'local'
const modeListeners = new Set<() => void>()
const unauthorizedListeners = new Set<() => void>()
/** 身份代次：外壳每次作废本页身份就加一，用来认出「作废之前发出、之后才回来」的请求 */
let identityEpoch = 0

export function isUnauthorized(error: unknown): boolean {
  return error instanceof DataError && error.code === 'unauthorized'
}

/** 登录/换绑流程方法自身的凭证或票据校验失败也会返回 unauthorized，不当作「当前会话失效」清掉本机身份 */
const CREDENTIAL_UNAUTHORIZED_METHODS: ReadonlySet<string> = new Set([
  'startPasswordLogin',
  'completePasswordLogin',
  'authenticateWithCode',
  'rebindIdentity',
])

/** 成功后会轮换会话 Cookie 的方法：旧会话发出、迟到的 401 不能算到新会话头上 */
const SESSION_ROTATING_METHODS: ReadonlySet<string> = new Set([
  'authenticateWithCode',
  'upgradeGuestAccount',
  'completePasswordLogin',
])

function isCredentialUnauthorized(name: string, args: readonly unknown[]): boolean {
  if (CREDENTIAL_UNAUTHORIZED_METHODS.has(name)) return true
  if (name === 'sendAuthCode') {
    const input = args[0] as { purpose?: unknown } | undefined
    return input?.purpose === 'password_login'
  }
  return false
}

/**
 * 任何会话级调用以 unauthorized 拒绝 → 通知外壳换新身份（§11.2 第 5 步）。集中在这里拦一次，各调用点不必各写一遍；
 * 登录/换绑凭证或票据校验类调用自身的 unauthorized 原样上抛给调用方，不触发全局清身份。
 * 发出时的身份已被作废（代次变了）的请求不再通知：它迟到的 401 说的是旧身份，不能算到新身份头上（code C-1）。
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
          // 登录/升级成功即轮换会话：推进代次，让轮换前发出的旧会话请求迟到的 401 失效，
          // 否则并发轮询会把刚升级成功的新会话误判为「身份已失效」并踢回首屏。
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

const httpApi: HttpDataApi | null = API_BUILD
  ? createHttpApi({
      baseUrl: '/api',
      getVisitorId: () => storage.getVisitorId(),
      getCsrfToken: readCsrfCookie,
    })
  : null

/**
 * 本机实现套上演示伙伴（DATA §16.3）：仅在非 api 构建实例化；local、fallback 与站点模式的演示部分共用，
 * 同一个动作不会被安排两次。页面代码不知道它存在。保留完整返回类型，以便刷新恢复后调用 resumeDemoPartner。
 */
const localWithPartner = API_BUILD ? null : withDemoPartner(localData)

/** 刷新恢复本机会话后，替本机未结束信号与 pending 演示回应补排演示伙伴动作（DATA §31.2）；api 模式为空操作 */
export function resumeLocalDemoPartner(visitorId: string): void {
  localWithPartner?.resumeDemoPartner(visitorId)
}

if (httpApi) {
  configureData(watchUnauthorized(httpApi))
} else if (SITE_BUILD && localWithPartner) {
  configureData(
    watchUnauthorized(
      createSiteApi({
        baseUrl: SITE_API_BASE,
        getKey: siteKeyOf,
        getVisitorId: () => storage.getVisitorId(),
        // 站点模式下演示伙伴只碰本机演示数据：访客发的真实信号在站点上，它不回应（红线：演示数据不写进公共数据）
        demo: localWithPartner,
        // 「我的同感 / 收藏」里演示帖按本机记下的时刻与站点帖合并排序（DATA §29.2）
        demoPostMarks: exportLocalPostMarks,
        // 刷新后识别已恢复到本机的演示帖评论，删除 / 举报 / 展开回复继续走本机，不发到站点（DATA §30）
        hasDemoComment: (visitorId, commentId) => exportLocalComments(visitorId).mine.some((c) => c.id === commentId),
      }),
    ),
  )
} else if (localWithPartner) {
  configureData(localWithPartner)
}

/**
 * site / api 模式发帖图片的上传（DATA §29.3、v1.2-3-plaza.md）：
 * - site 模式：经站点函数上传分块
 * - api 模式：按需动态加载 http/upload，通过 RustFS 预签名直传 + 服务端去 EXIF/GPS 复检
 * - local 模式：null
 */
export const uploadSitePostImage: SitePostImageUploader | null = SITE_BUILD
  ? createSitePostImageUploader({ baseUrl: SITE_API_BASE, getKey: siteKeyOf })
  : API_BUILD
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

/** api 模式下吊销服务端 Redis 会话并清除会话 Cookie；其余模式为空操作 */
export async function logoutApiSession(): Promise<void> {
  if (!API_BUILD || !httpApi) return
  await httpApi.logout().catch(() => undefined)
}

function setMode(next: DataMode) {
  if (mode === next) return
  mode = next
  modeListeners.forEach((listener) => listener())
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

/** 界面订阅运行时模式（fallback 期间显示常驻说明） */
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

/** 外壳作废本页身份时调用：此前发出的请求再 401 不再通知 */
export function retireIdentity() {
  identityEpoch += 1
}

function fallbackReasonOf(error: unknown, freshIdentity: boolean): FallbackReason | null {
  if (!(error instanceof DataError)) return null
  if (error.code === 'rate_limited') return 'busy'
  if (error.code === 'network' || error.code === 'internal') return 'offline'
  // 部署类失败（DATA §13.6 C-2）：进入时 forbidden 只会是请求来源被拒；全新身份仍 unauthorized 是平台去掉了身份头
  if (error.code === 'forbidden') return 'offline'
  if (error.code === 'unauthorized' && freshIdentity) return 'offline'
  return null
}

/**
 * 「进入」（首次与回访自动进入）专用（DATA §13.4）：站点模式下失败且为限流 / 连不上 / 站点内部错误 / 请求来源被拒 →
 * 切到本机实现、模式记 fallback，再用同一身份进入一次（attempt 自己从本机存储读 id，所以是同一个 id）。
 * 之后不再发任何 /api 请求。unauthorized 原样抛出，由调用方换新身份再进；
 * 只有 freshIdentity（这次用的已经是刚生成的全新身份）时，unauthorized 也退回本机，不再换第三个身份。
 */
export async function enterWithFallback<T>(
  attempt: () => Promise<T>,
  { freshIdentity = false }: { freshIdentity?: boolean } = {},
): Promise<{ value: T; fellBack: FallbackReason | null }> {
  try {
    return { value: await attempt(), fellBack: null }
  } catch (error) {
    // 按构建判断而不是按当前模式：StrictMode 下两次并发的进入，后失败的那次也要退回本机（模式此时已是 fallback）
    const reason = SITE_BUILD && localWithPartner ? fallbackReasonOf(error, freshIdentity) : null
    if (!reason || !localWithPartner) throw error
    configureData(localWithPartner)
    setMode('fallback')
    return { value: await attempt(), fellBack: reason }
  }
}
