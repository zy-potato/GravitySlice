export type DistanceBand = '<100m' | '~200m' | '~500m' | '~1km' | '1-2km' | '2km+'

export const bandOrder: Record<DistanceBand, number> = {
  '<100m': 0,
  '~200m': 1,
  '~500m': 2,
  '~1km': 3,
  '1-2km': 4,
  '2km+': 5,
}

const BAND_UPPER_BOUNDS: ReadonlyArray<[upperMeters: number, band: DistanceBand]> = [
  [100, '<100m'],
  [300, '~200m'],
  [750, '~500m'],
  [1500, '~1km'],
  [2000, '1-2km'],
]

export function distanceBand(meters: number): DistanceBand {
  for (const [upper, band] of BAND_UPPER_BOUNDS) {
    if (meters < upper) return band
  }
  return '2km+'
}

export interface BoundingBox {
  minLat: number
  maxLat: number
  minLng: number
  maxLng: number
}

/** 粗筛用包围盒；不做跨 180° 经线处理（首发场景为单一城市）。 */
export function boundingBox(lat: number, lng: number, radiusMeters: number): BoundingBox {
  const latDelta = radiusMeters / 111320
  const cosLat = Math.cos((lat * Math.PI) / 180)
  const lngDelta = cosLat < 1e-9 ? 360 : radiusMeters / (111320 * cosLat)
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
