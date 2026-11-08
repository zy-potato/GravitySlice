import { EARTH_RADIUS_M } from './haversine'

export type DistanceBand = '<100m' | '~200m' | '~500m' | '~1km' | '1-2km' | '2-5km' | '5-10km' | '10km+'

export const bandOrder: Record<DistanceBand, number> = {
  '<100m': 0,
  '~200m': 1,
  '~500m': 2,
  '~1km': 3,
  '1-2km': 4,
  '2-5km': 5,
  '5-10km': 6,
  '10km+': 7,
}

const BAND_UPPER_BOUNDS: ReadonlyArray<[upperMeters: number, band: DistanceBand]> = [
  [100, '<100m'],
  [300, '~200m'],
  [750, '~500m'],
  [1500, '~1km'],
  [2000, '1-2km'],
  [5000, '2-5km'],
  [10000, '5-10km'],
]

export function distanceBand(meters: number): DistanceBand {
  for (const [upper, band] of BAND_UPPER_BOUNDS) {
    if (meters < upper) return band
  }
  return '10km+'
}

export interface BoundingBox {
  minLat: number
  maxLat: number
  minLng: number
  maxLng: number
}

const METERS_PER_DEGREE = (2 * Math.PI * EARTH_RADIUS_M) / 360 // 与 Haversine 同源
const PAD = 1.001 // 粗筛只能偏宽不能偏窄，最终由 Haversine 精确判定

/** 粗筛用包围盒；不做跨 180° 经线处理（首发场景为单一城市）。 */
export function boundingBox(lat: number, lng: number, radiusMeters: number): BoundingBox {
  const r = radiusMeters * PAD
  const latDelta = r / METERS_PER_DEGREE
  // 经度跨度按离极点更近的那条边（纬度绝对值更大）计算，该处每度经度最短
  const edgeLat = Math.min(89.999, Math.abs(lat) + latDelta)
  const cosLat = Math.cos((edgeLat * Math.PI) / 180)
  const lngDelta = r / (METERS_PER_DEGREE * cosLat)
  return {
    minLat: lat - latDelta,
    maxLat: lat + latDelta,
    minLng: lng - lngDelta,
    maxLng: lng + lngDelta,
  }
}

export function inBoundingBox(lat: number, lng: number, box: BoundingBox): boolean {
  return lat >= box.minLat && lat <= box.maxLat && lng >= box.minLng && lng <= box.maxLng
}
