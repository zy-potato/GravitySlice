// 网格吸附、包围盒、Haversine、距离档位。自包含，算法与 src/lib/{grid,haversine,distance}.ts 逐行一致
// （契约测试断言两边结果相同）。库里只存整数格号，坐标在函数内由格号还原。

export const EARTH_RADIUS_M = 6371000
export const METERS_PER_DEGREE_LAT = 111320
export const SIGNAL_GRID_METERS = 200
export const ORIGIN_GRID_METERS = 100

const METERS_PER_DEGREE = (2 * Math.PI * EARTH_RADIUS_M) / 360
const PAD = 1.001

export function latStepOf(meters) {
  return meters / METERS_PER_DEGREE_LAT
}

export function lngStepAt(snappedLat, meters) {
  const cosLat = Math.cos((snappedLat * Math.PI) / 180)
  return cosLat < 1e-9 ? 360 : meters / (METERS_PER_DEGREE_LAT * cosLat)
}

/** 吸附到 meters 网格，返回整数格号 { latIdx, lngIdx } */
export function snapIndex(lat, lng, meters) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !(meters > 0)) {
    throw new RangeError('snapIndex 需要有效的经纬度和正的网格边长')
  }
  const latStep = latStepOf(meters)
  const latIdx = Math.round(lat / latStep)
  const lngStep = lngStepAt(latIdx * latStep, meters)
  return { latIdx, lngIdx: Math.round(lng / lngStep) }
}

/** 格号 → 网格交点坐标（与 src/lib/grid.ts 的 snapToGrid 输出相同） */
export function gridCoord(latIdx, lngIdx, meters) {
  const latStep = latStepOf(meters)
  const lat = latIdx * latStep
  return { lat, lng: lngIdx * lngStepAt(lat, meters) }
}

export function snapToGrid(lat, lng, meters) {
  const { latIdx, lngIdx } = snapIndex(lat, lng, meters)
  return gridCoord(latIdx, lngIdx, meters)
}

export function haversineMeters(aLat, aLng, bLat, bLng) {
  const toRad = (deg) => (deg * Math.PI) / 180
  const dLat = toRad(bLat - aLat)
  const dLng = toRad(bLng - aLng)
  const sinLat = Math.sin(dLat / 2)
  const sinLng = Math.sin(dLng / 2)
  const h = sinLat * sinLat + sinLng * sinLng * Math.cos(toRad(aLat)) * Math.cos(toRad(bLat))
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

export const BAND_ORDER = {
  '<100m': 0,
  '~200m': 1,
  '~500m': 2,
  '~1km': 3,
  '1-2km': 4,
  '2-5km': 5,
  '5-10km': 6,
  '10km+': 7,
}

const BAND_UPPER_BOUNDS = [
  [100, '<100m'],
  [300, '~200m'],
  [750, '~500m'],
  [1500, '~1km'],
  [2000, '1-2km'],
  [5000, '2-5km'],
  [10000, '5-10km'],
]

export function distanceBand(meters) {
  for (const [upper, band] of BAND_UPPER_BOUNDS) {
    if (meters < upper) return band
  }
  return '10km+'
}

/** 粗筛包围盒（偏宽不偏窄，最终由 Haversine 判定） */
export function boundingBox(lat, lng, radiusMeters) {
  const r = radiusMeters * PAD
  const latDelta = r / METERS_PER_DEGREE
  const edgeLat = Math.min(89.999, Math.abs(lat) + latDelta)
  const cosLat = Math.cos((edgeLat * Math.PI) / 180)
  const lngDelta = r / (METERS_PER_DEGREE * cosLat)
  return { minLat: lat - latDelta, maxLat: lat + latDelta, minLng: lng - lngDelta, maxLng: lng + lngDelta }
}

/** 包围盒的纬度范围换算成 meters 网格的整数格号区间（两端各放宽 1 格） */
export function latIndexRange(box, meters) {
  const step = latStepOf(meters)
  return { min: Math.floor(box.minLat / step) - 1, max: Math.ceil(box.maxLat / step) + 1 }
}

export function validLatLng(lat, lng) {
  return (
    typeof lat === 'number' && typeof lng === 'number' &&
    Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
  )
}
