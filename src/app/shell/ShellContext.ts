import { createContext, useContext } from 'react'
import type { RadiusMeters } from '@/data'
import type { useOrigin } from '@/app/nearby/useOrigin'
import type { Me } from '@/app/shell/identity'
import { CITY_RADIUS, formatRadius } from '@/components/format'

/**
 * 布局层共享状态：定位原点与半径由外壳持有，附近页与电脑右栏的位置卡读同一份（DECISIONS 2026-11-08）。
 * 切到广场 / 消息 / 我的再回来，原点不会丢，也不会重新弹定位。
 */
export interface ShellValue {
  visitorId: string
  /** 本人的代号与头像种子（「我的」身份卡、电脑左栏身份条、导航「我的」图标） */
  me: Me
  location: ReturnType<typeof useOrigin>
  radius: RadiusMeters
  setRadius: (radius: RadiusMeters) => void
  openPlacePicker: () => void
  openCompose: () => void
}

export const ShellContext = createContext<ShellValue | null>(null)

export function useShell(): ShellValue {
  const value = useContext(ShellContext)
  if (!value) throw new Error('useShell 只能在 AppRoot 之内使用')
  return value
}

/** 当前位置的展示名：定位中统一显示「正在定位…」，从不显示坐标 */
export function locationLabelOf(location: ShellValue['location']): string {
  return location.locating ? '正在定位…' : (location.origin?.label ?? '正在定位…')
}

/**
 * 当前范围的展示名（DATA §10.3）：普通半径为「2km 内」；同城为「同城 · 上海」，
 * 原点附近 80km 内没有内置城市（或还没定下原点）时为「同城 · 50km 内」。附近页计数行、空状态与右栏位置卡共用。
 */
export function scopeLabelOf(radius: RadiusMeters, location: ShellValue['location']): string {
  if (radius !== CITY_RADIUS) return `${formatRadius(radius)} 内`
  const city = location.locating ? null : location.origin?.city
  return city ? `同城 · ${city.name}` : '同城 · 50km 内'
}
