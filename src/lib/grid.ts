const METERS_PER_DEGREE_LAT = 111320

/**
 * 吸附到约 meters 大小的网格交点，确定性输出（同输入必同输出）。
 * 先按纬度步长吸附纬度，再用吸附后的纬度换算经度步长，保证网格线对齐。
 */
export function snapToGrid(
  lat: number,
  lng: number,
  meters: number,
): { lat: number; lng: number } {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || meters <= 0) {
    throw new RangeError('snapToGrid 需要有效的经纬度和正的网格边长')
  }
  const latStep = meters / METERS_PER_DEGREE_LAT
  const snappedLat = Math.round(lat / latStep) * latStep
  const cosLat = Math.cos((snappedLat * Math.PI) / 180)
  // 极点附近经度一度收敛为 0，退化为整圈一步，避免除零
  const lngStep = cosLat < 1e-9 ? 360 : meters / (METERS_PER_DEGREE_LAT * cosLat)
  const snappedLng = Math.round(lng / lngStep) * lngStep
  return { lat: snappedLat, lng: snappedLng }
}
