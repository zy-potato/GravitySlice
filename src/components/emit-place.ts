import { placeDisplayName, type Place } from '@/lib/places'

/** 发出位置：内置地点（公开的大致中心点）或「我现在的位置」（已吸附 200m 网格）。界面只显示 label，从不显示坐标 */
export interface EmitPlace {
  point: { lat: number; lng: number }
  label: string
  /** 内置地点 id；当前定位为 null */
  placeId: string | null
  /** 「按城市推荐」默认展开哪个城市 */
  cityId: string | null
}

/** 内置地点 → 发出位置（公开的大致中心点；发出前由调用方吸附到 200m 网格） */
export function placeToEmitPlace(place: Place): EmitPlace {
  return {
    point: { lat: place.lat, lng: place.lng },
    label: placeDisplayName(place),
    placeId: place.id,
    cityId: place.cityId,
  }
}
