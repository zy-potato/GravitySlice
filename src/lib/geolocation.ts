export type LocationResult =
  | { status: 'granted'; lat: number; lng: number; accuracyMeters: number }
  | { status: 'denied' }
  | { status: 'unavailable'; message: string; timedOut?: true }

export type LateLocationResult = Extract<LocationResult, { status: 'granted' } | { status: 'denied' }>

export interface RequestLocationOptions {
  timeoutMs?: number
  /** 超时 resolve 之后，窗口内浏览器才给出的 granted/denied 会回调一次（DATA.md §9.1「迟到结果」） */
  onLateResult?: (result: LateLocationResult) => void
  lateWindowMs?: number
}

const DEFAULT_TIMEOUT_MS = 4000
const DEFAULT_LATE_WINDOW_MS = 30_000

const MESSAGE_UNSUPPORTED = '当前浏览器不支持定位，可以手动选一个地标'
const MESSAGE_TIMEOUT = '定位有点慢，先用默认地标，也可以手动选一个'
const MESSAGE_UNAVAILABLE = '暂时拿不到位置，可以手动选一个地标'

// GeolocationPositionError 的数值常量；node 下没有这个全局对象，直接写数值
const PERMISSION_DENIED = 1
const TIMEOUT = 3

/**
 * 请求一次浏览器定位，永不 reject：拒绝 → denied，其余失败 → unavailable（message 可直接展示）。
 * 返回的是精确坐标，调用方必须立刻按 DATA.md §9.2 吸附到 200m 网格，之后不再使用精确值。
 * 传了 onLateResult 时，超时后不放弃这次请求：lateWindowMs 内迟到的 granted/denied 回调一次。
 */
export function requestLocation(options: RequestLocationOptions = {}): Promise<LocationResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const { onLateResult } = options
  const lateWindowMs = options.lateWindowMs ?? DEFAULT_LATE_WINDOW_MS
  const geolocation = typeof navigator === 'undefined' ? undefined : navigator.geolocation
  if (!geolocation || typeof geolocation.getCurrentPosition !== 'function') {
    return Promise.resolve({ status: 'unavailable', message: MESSAGE_UNSUPPORTED })
  }

  return new Promise<LocationResult>((resolve) => {
    // pending → 等首个结果；late → 已超时 resolve，等迟到结果；closed → 一切后续回调忽略
    let phase: 'pending' | 'late' | 'closed' = 'pending'
    let lateTimer: ReturnType<typeof setTimeout> | undefined

    const close = (): void => {
      phase = 'closed'
      clearTimeout(guard)
      clearTimeout(lateTimer)
    }
    const handle = (result: LocationResult): void => {
      if (phase === 'pending') {
        close()
        resolve(result)
      } else if (phase === 'late') {
        close()
        if (result.status !== 'unavailable') onLateResult?.(result)
      }
    }

    // 外层兜底：有的浏览器在权限弹窗挂着时不计 timeout，这里保证 timeoutMs 后一定 resolve
    const guard = setTimeout(() => {
      if (phase !== 'pending') return
      resolve({ status: 'unavailable', message: MESSAGE_TIMEOUT, timedOut: true })
      if (onLateResult && lateWindowMs > timeoutMs) {
        phase = 'late'
        lateTimer = setTimeout(close, lateWindowMs - timeoutMs)
      } else {
        close()
      }
    }, timeoutMs)

    try {
      geolocation.getCurrentPosition(
        (position) => {
          const { latitude, longitude, accuracy } = position.coords
          if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
            handle({ status: 'unavailable', message: MESSAGE_UNAVAILABLE })
            return
          }
          handle({
            status: 'granted',
            lat: latitude,
            lng: longitude,
            accuracyMeters: Number.isFinite(accuracy) ? accuracy : 0,
          })
        },
        (error) => {
          if (error.code === PERMISSION_DENIED) handle({ status: 'denied' })
          else if (error.code === TIMEOUT) handle({ status: 'unavailable', message: MESSAGE_TIMEOUT })
          else handle({ status: 'unavailable', message: MESSAGE_UNAVAILABLE })
        },
        // 规范里 timeout 不含等权限的时间；要接迟到结果时放宽到覆盖整个迟到窗口
        { enableHighAccuracy: false, timeout: onLateResult ? Math.max(timeoutMs, lateWindowMs) : timeoutMs, maximumAge: 60_000 },
      )
    } catch {
      // 部分环境（如被策略禁用的 iframe）会同步抛错
      handle({ status: 'unavailable', message: MESSAGE_UNAVAILABLE })
    }
  })
}
