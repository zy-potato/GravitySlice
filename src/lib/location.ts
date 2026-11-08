export interface Place {
  id: string
  name: string
  lat: number
  lng: number
}

/** 默认城市坐标：上海人民广场（brief 指定）。拒绝定位或定位失败时回落到这里。 */
export const DEFAULT_PLACE: Place = { id: 'sh-peoples-square', name: '上海 · 人民广场', lat: 31.2304, lng: 121.4737 }

/**
 * 手动可选地标，首项即默认。坐标是公开地标的大致中心点，不含任何个人位置；
 * 界面使用前仍按 DATA.md §9.2 吸附到 200m 网格。id 用于 localStorage 记忆，不可改。
 */
export const PLACES: readonly Place[] = [
  DEFAULT_PLACE,
  { id: 'sh-lujiazui', name: '上海 · 陆家嘴', lat: 31.2397, lng: 121.4998 },
  { id: 'bj-guomao', name: '北京 · 国贸', lat: 39.9087, lng: 116.4605 },
  { id: 'bj-zhongguancun', name: '北京 · 中关村', lat: 39.9834, lng: 116.3162 },
  { id: 'sz-civic-center', name: '深圳 · 市民中心', lat: 22.5431, lng: 114.0596 },
  { id: 'gz-tianhe-sports', name: '广州 · 天河体育中心', lat: 23.1365, lng: 113.3247 },
]

export function findPlace(id: string): Place | undefined {
  return PLACES.find((place) => place.id === id)
}
