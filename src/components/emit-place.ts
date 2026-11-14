import { nearestCity, placeDisplayName, type Place } from '@/lib/places'
import type { PlaceHit } from '@/data'

/** 发出位置：内置地点（公开的大致中心点）、「我现在的位置」（已吸附 200m 网格）或搜索到的地点。界面只显示 label，从不显示坐标 */
export interface EmitPlace {
  point: { lat: number; lng: number }
  label: string
  /** 内置地点 id；当前定位与搜索到的地点为 null */
  placeId: string | null
  /** 「按城市推荐」默认展开哪个城市 */
  cityId: string | null
  /** 搜索到的地点（site 模式，DATA §19.3）：选位置视图据此不给「用我现在的位置」打对勾 */
  searched?: boolean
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

/** 搜索到的地点 → 发出位置（label 用地点名；坐标已由数据层吸附 100m，发出前再由调用方吸附到 200m 网格） */
export function hitToEmitPlace(hit: PlaceHit): EmitPlace {
  const city = nearestCity(hit.lat, hit.lng)
  return {
    point: { lat: hit.lat, lng: hit.lng },
    label: hit.name,
    placeId: null,
    cityId: city?.id ?? null,
    searched: true,
  }
}
