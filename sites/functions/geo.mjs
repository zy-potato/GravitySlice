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

// ---------------------------------------------------------------- GCJ-02 → WGS-84（DATA §19.2）
// 高德返回 GCJ-02。正向公式是公开的 WGS-84 → GCJ-02 近似算法（克拉索夫斯基椭球）；
// 反向没有解析式，用不动点迭代：w ← w − (gcj(w) − g)，十余次内误差远小于 2m。国外坐标两系相同，原样返回。

const GCJ_A = 6378245.0
const GCJ_EE = 0.006693421622965943

/**
 * 落在粗中国包围盒内但明显属于境外的排除矩形 [minLat, maxLat, minLng, maxLng]（M3-6 低-1）：
 * 避免对韩国、日本、蒙古、俄罗斯远东、东南亚及台湾东侧海域误做 GCJ-02 反算，同时保留中国大陆、港澳台全部陆地。
 */
const OUT_OF_CHINA_EXCLUDES = [
  // 韩国及朝鲜半岛大部（首尔 37.57,126.98；釜山 35.18,129.08；济州 33.50,126.53；平壤 39.04,125.76）
  [32.0, 39.5, 124.5, 132.0],
  [38.0, 40.8, 126.8, 132.0],
  // 日本本州西部/四国/九州（大阪 34.69,135.50；福冈 33.59,130.40；东京/札幌已在粗矩形外）
  [24.0, 41.5, 129.5, 137.9],
  // 琉球群岛（冲绳那霸 26.21,127.68）及台湾东侧海域（台湾最东端约 122.01）
  [20.0, 32.0, 123.8, 137.9],
  // 蒙古中北部（乌兰巴托 47.89,106.91）及俄罗斯西伯利亚南侧
  [44.8, 52.0, 96.0, 114.0],
  [49.5, 55.9, 72.0, 115.5],
  // 东南亚南部与中部：新加坡/马来/泰/柬/越中南/缅南/老挝中南（海南最南约 18.15、最西约 108.65）
  [0.8, 18.0, 72.0, 108.5],
  // 越南北部（河内 21.03,105.85；海防 20.84,106.69；中国东兴 21.55,107.97、河口 22.53,103.94）
  [18.0, 21.4, 102.5, 107.6],
  // 泰北/老挝西北/缅甸中北部（清迈 18.79,98.99；云南最南勐腊磨憨 21.19,101.68）
  [18.0, 21.0, 92.0, 102.5],
  // 印度/孟加拉/缅甸西部（曼德勒 21.96,96.09；云南最西瑞丽 24.01,97.85，西藏南界 >= 27.0）
  [18.0, 26.5, 72.0, 96.8],
  // 菲律宾及南海以东海域（马尼拉 14.60,120.98；台湾最南约 21.90）
  [0.8, 20.0, 119.5, 137.9],
]

/** 粗略的中国范围 + 境外常见区域排除（M3-6 低-1）；范围外不做 GCJ 偏移 */
export function outOfChina(lat, lng) {
  if (lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271) return true
  for (const [minLat, maxLat, minLng, maxLng] of OUT_OF_CHINA_EXCLUDES) {
    if (lat >= minLat && lat <= maxLat && lng >= minLng && lng <= maxLng) return true
  }
  return false
}

function transformLat(x, y) {
  let r = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x))
  r += ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0
  r += ((20.0 * Math.sin(y * Math.PI) + 40.0 * Math.sin((y / 3.0) * Math.PI)) * 2.0) / 3.0
  r += ((160.0 * Math.sin((y / 12.0) * Math.PI) + 320 * Math.sin((y * Math.PI) / 30.0)) * 2.0) / 3.0
  return r
}

function transformLng(x, y) {
  let r = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x))
  r += ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0
  r += ((20.0 * Math.sin(x * Math.PI) + 40.0 * Math.sin((x / 3.0) * Math.PI)) * 2.0) / 3.0
  r += ((150.0 * Math.sin((x / 12.0) * Math.PI) + 300.0 * Math.sin((x / 30.0) * Math.PI)) * 2.0) / 3.0
  return r
}

/** WGS-84 → GCJ-02（正向，只给反算迭代与测试用） */
export function wgsToGcj(lat, lng) {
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

/** GCJ-02 → WGS-84：迭代反算，收敛阈值 1e-7 度（约 1cm），最多 20 轮 */
export function gcjToWgs(lat, lng) {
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

/** 高德的 "lng,lat" 字符串 → { lat, lng }；格式不对或越界返回 null */
export function parseAmapLocation(value) {
  if (typeof value !== 'string') return null
  const parts = value.split(',')
  if (parts.length !== 2) return null
  const [lngText, latText] = parts.map((s) => s.trim())
  if (!/^-?\d+(\.\d+)?$/.test(lngText) || !/^-?\d+(\.\d+)?$/.test(latText)) return null
  const lng = Number(lngText)
  const lat = Number(latText)
  return validLatLng(lat, lng) ? { lat, lng } : null
}

export function validLatLng(lat, lng) {
  return (
    typeof lat === 'number' && typeof lng === 'number' &&
    Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
  )
}
