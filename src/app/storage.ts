import { RADIUS_OPTIONS, SLICES, type RadiusMeters, type SliceKey } from '@/data'
import { findPlace } from '@/lib/location'

/**
 * 本地持久化：只用 DATA.md §9.5 列出的 gs.* 键。
 * 禁止存精确坐标、禁止存他人数据。隐私窗口 / 禁用存储时读写静默失败，界面照常可用。
 */
export type StoredOrigin = { placeId: string } | { lat: number; lng: number; snapped: true }

const KEYS = {
  visitorId: 'gs.visitorId',
  origin: 'gs.origin',
  radius: 'gs.radius',
  recentPlaces: 'gs.recentPlaces',
  slice: 'gs.slice',
  demoHidden: 'gs.demoHidden',
  demoBannerClosed: 'gs.demoBannerClosed',
} as const

function readRaw(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function read(key: string): unknown {
  const raw = readRaw(key)
  if (raw === null) return null
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return null
  }
}

/** 字符串原样存（gs.visitorId、gs.slice），其余 JSON 序列化 */
function write(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value))
  } catch {
    // 存储不可用时只是不记忆，不影响当次使用
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function remove(key: string) {
  try {
    window.localStorage.removeItem(key)
  } catch {
    // 同 write
  }
}

/** 本机访客 id 只接受 crypto.randomUUID() 的格式（src/lib/id.ts）；演示访客的 demo- 前缀等一律视为无效 */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isValidVisitorId(value: string): boolean {
  return UUID_PATTERN.test(value)
}

export const RECENT_PLACES_MAX = 5

export const storage = {
  /** 只返回格式合法的 id；hasVisitorId 区分「从没来过」与「存着无效值」 */
  getVisitorId(): string | null {
    const value = readRaw(KEYS.visitorId)
    return value && isValidVisitorId(value) ? value : null
  },
  hasVisitorId(): boolean {
    return Boolean(readRaw(KEYS.visitorId))
  },
  setVisitorId(id: string) {
    write(KEYS.visitorId, id)
  },

  getOrigin(): StoredOrigin | null {
    const value = read(KEYS.origin)
    if (value === null) return null
    if (typeof value !== 'object') {
      remove(KEYS.origin)
      return null
    }
    const v = value as Record<string, unknown>
    if (typeof v.placeId === 'string') return { placeId: v.placeId }
    const { lat, lng } = v
    if (
      v.snapped === true &&
      isFiniteNumber(lat) &&
      isFiniteNumber(lng) &&
      Math.abs(lat) <= 90 &&
      Math.abs(lng) <= 180
    ) {
      return { lat, lng, snapped: true }
    }
    // 形状或范围不合法（如手改成 lat 999）：当作没有记忆值，并清掉坏数据
    remove(KEYS.origin)
    return null
  },
  /** 坐标形式只接受已吸附到 200m 网格的值（§9.2），由调用方保证 */
  setOrigin(origin: StoredOrigin) {
    write(KEYS.origin, origin)
  },

  getRadius(): RadiusMeters {
    const value = read(KEYS.radius)
    return RADIUS_OPTIONS.find((r) => r === value) ?? 2000
  },
  setRadius(radius: RadiusMeters) {
    write(KEYS.radius, radius)
  },

  /** 最近使用的内置地点 id（最近的在前，最多 5 个）；失效 id、重复项、非字符串一律丢掉（DATA §9.5、§10.2） */
  getRecentPlaces(): string[] {
    const value = read(KEYS.recentPlaces)
    if (!Array.isArray(value)) return []
    const ids: string[] = []
    for (const item of value) {
      if (typeof item === 'string' && findPlace(item) && !ids.includes(item)) ids.push(item)
      if (ids.length === RECENT_PLACES_MAX) break
    }
    return ids
  },
  /** 只存内置地点 id，不存坐标 */
  setRecentPlaces(ids: readonly string[]) {
    write(KEYS.recentPlaces, ids.slice(0, RECENT_PLACES_MAX))
  },

  getSlice(): SliceKey {
    const value = readRaw(KEYS.slice)
    return SLICES.find((s) => s.key === value)?.key ?? 'fresh-air'
  },
  setSlice(slice: SliceKey) {
    write(KEYS.slice, slice)
  },

  getDemoHidden(): boolean {
    return read(KEYS.demoHidden) === true
  },
  setDemoHidden(hidden: boolean) {
    write(KEYS.demoHidden, hidden)
  },

  getDemoBannerClosed(): boolean {
    return read(KEYS.demoBannerClosed) === true
  },
  setDemoBannerClosed(closed: boolean) {
    write(KEYS.demoBannerClosed, closed)
  },
}
