/**
 * 坐标系转换工具（GCJ-02 → WGS-84，DATA §19.2）。
 * 高德地图返回火星坐标系（GCJ-02），而本系统 PostGIS 空间索引与网格吸附统一使用 WGS-84。
 * 正向偏移为非解析三角函数，故采用不动点迭代 w <- w - (gcj(w) - g)，10 余次即可收敛到厘米级。
 */
const GCJ_A = 6378245.0
const GCJ_EE = 0.006693421622965943

/**
 * 落在粗中国矩形内但明显属于境外的排除矩形 [minLat, maxLat, minLng, maxLng]，
 * 防止韩国/日本/蒙古/东南亚地点被误做 GCJ-02 反算。
 */
const OUT_OF_CHINA_EXCLUDES: readonly [number, number, number, number][] = [
  [32.0, 39.5, 124.5, 132.0],
  [38.0, 40.8, 126.8, 132.0],
  [24.0, 41.5, 129.5, 137.9],
  [20.0, 32.0, 123.8, 137.9],
  [44.8, 52.0, 96.0, 114.0],
  [49.5, 55.9, 72.0, 115.5],
  [0.8, 18.0, 72.0, 108.5],
  [18.0, 21.4, 102.5, 107.6],
  [18.0, 21.0, 92.0, 102.5],
  [18.0, 26.5, 72.0, 96.8],
  [0.8, 20.0, 119.5, 137.9],
]

export function outOfChina(lat: number, lng: number): boolean {
  if (lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271) return true
  for (const [minLat, maxLat, minLng, maxLng] of OUT_OF_CHINA_EXCLUDES) {
    if (lat >= minLat && lat <= maxLat && lng >= minLng && lng <= maxLng) return true
  }
  return false
}

function transformLat(x: number, y: number): number {
  let r = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x))
  r += ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0
  r += ((20.0 * Math.sin(y * Math.PI) + 40.0 * Math.sin((y / 3.0) * Math.PI)) * 2.0) / 3.0
  r += ((160.0 * Math.sin((y / 12.0) * Math.PI) + 320 * Math.sin((y * Math.PI) / 30.0)) * 2.0) / 3.0
  return r
}

function transformLng(x: number, y: number): number {
  let r = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x))
  r += ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0
  r += ((20.0 * Math.sin(x * Math.PI) + 40.0 * Math.sin((x / 3.0) * Math.PI)) * 2.0) / 3.0
  r += ((150.0 * Math.sin((x / 12.0) * Math.PI) + 300.0 * Math.sin((x / 30.0) * Math.PI)) * 2.0) / 3.0
  return r
}

export function wgsToGcj(lat: number, lng: number): { lat: number; lng: number } {
  if (outOfChina(lat, lng)) return { lat, lng }
  let dLat = transformLat(lng - 105.0, lat - 35.0)
  let dLng = transformLng(lng - 105.0, lat - 35.0)
  const radLat = (lat / 180.0) * Math.PI
  let magic = Math.sin(radLat)
  magic = 1 - GCJ_EE * magic * magic
  const sqrtMagic = Math.sqrt(magic)
  dLat = (dLat * 180.0) / (((GCJ_A * (1 - GCJ_EE)) / (magic * sqrtMagic)) * Math.PI)
  dLng = (dLng * 180.0) / ((GCJ_A / sqrtMagic) * Math.cos(radLat) * Math.PI)
  return { lat: lat + dLat, lng: lng + dLng }
}

export function gcjToWgs(lat: number, lng: number): { lat: number; lng: number } {
  if (outOfChina(lat, lng)) return { lat, lng }
  let wLat = lat
  let wLng = lng
  for (let i = 0; i < 20; i += 1) {
    const g = wgsToGcj(wLat, wLng)
    const eLat = g.lat - lat
    const eLng = g.lng - lng
    wLat -= eLat
    wLng -= eLng
    if (Math.abs(eLat) < 1e-7 && Math.abs(eLng) < 1e-7) break
  }
  return { lat: wLat, lng: wLng }
}

export function validLatLng(lat: number, lng: number): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  )
}

/** 高德返回的 "lng,lat" 字符串解析与合法性检查 */
export function parseAmapLocation(value: unknown): { lat: number; lng: number } | null {
  if (typeof value !== 'string') return null
  const parts = value.split(',')
  if (parts.length !== 2) return null
  const lngText = parts[0]!.trim()
  const latText = parts[1]!.trim()
  if (!/^-?\d+(\.\d+)?$/.test(lngText) || !/^-?\d+(\.\d+)?$/.test(latText)) return null
  const lng = Number(lngText)
  const lat = Number(latText)
  return validLatLng(lat, lng) ? { lat, lng } : null
}
