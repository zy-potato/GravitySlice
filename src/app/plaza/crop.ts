import type { PostAspect } from '@/data'

/**
 * 发帖裁剪的纯计算（DATA §21.3）。不引用 React、DOM，只有类型来自 @/data。裁剪状态与画框像素大小无关，只用归一化的三个数描述：
 * - zoom：在「居中铺满」基础上的放大倍数，1–3
 * - cx / cy：画框中心落在图片上的位置（0–1，占图片宽 / 高的比例）
 * 同一个状态既驱动裁剪框、缩略图，也决定发布时 canvas 从原图取哪一块，三处口径一致。
 */
export interface Crop {
  zoom: number
  cx: number
  cy: number
}

/**
 * 帖子比例的数值（宽 / 高），前端只留这一份：postLayout、CropEditor 都从这里引用。
 * 与数据层 store.ts 里的同名数值口径一致（3:4、1:1、4:3）。
 */
export const ASPECT_RATIO: Record<PostAspect, number> = { '3:4': 3 / 4, '1:1': 1, '4:3': 4 / 3 }

export const ZOOM_MIN = 1
export const ZOOM_MAX = 3
export const CROP_DEFAULT: Crop = { zoom: 1, cx: 0.5, cy: 0.5 }

/** 输出宽固定 1080：3:4 → 1080×1440，1:1 → 1080×1080，4:3 → 1080×810 */
export const OUTPUT_WIDTH = 1080

export function outputSize(aspect: PostAspect): { width: number; height: number } {
  return { width: OUTPUT_WIDTH, height: Math.round(OUTPUT_WIDTH / ASPECT_RATIO[aspect]) }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** 画框里看得到图片宽、高的几分之几 */
export function visibleFraction(imageWidth: number, imageHeight: number, aspect: PostAspect, zoom: number) {
  const frame = ASPECT_RATIO[aspect]
  const image = imageWidth / imageHeight
  return { fw: Math.min(1, frame / image) / zoom, fh: Math.min(1, image / frame) / zoom }
}

/** 收进合法范围：倍数 1–3，画框不越过图片边缘（不露底） */
export function clampCrop(crop: Crop, imageWidth: number, imageHeight: number, aspect: PostAspect): Crop {
  const zoom = clamp(Number.isFinite(crop.zoom) ? crop.zoom : 1, ZOOM_MIN, ZOOM_MAX)
  const { fw, fh } = visibleFraction(imageWidth, imageHeight, aspect, zoom)
  return {
    zoom,
    cx: clamp(Number.isFinite(crop.cx) ? crop.cx : 0.5, fw / 2, 1 - fw / 2),
    cy: clamp(Number.isFinite(crop.cy) ? crop.cy : 0.5, fh / 2, 1 - fh / 2),
  }
}

const EPSILON = 1e-4

/** 两份裁剪是不是同一个结果（容差内）：判断「用户是否真的调过」用 */
export function sameCrop(a: Crop, b: Crop): boolean {
  return Math.abs(a.zoom - b.zoom) < EPSILON && Math.abs(a.cx - b.cx) < EPSILON && Math.abs(a.cy - b.cy) < EPSILON
}

/**
 * 工作副本 / 缩略图的缩放后尺寸（compress.ts 用）：按「短边够用」定缩放，再加长边与面积上限，只缩不放。
 * - short / long：短边、长边各自的目标，取两者要求里较大的那个倍数（普通照片由 long 决定，长截图、全景图由 short 决定）
 * - maxLong：长边硬上限；maxPixels：面积硬上限（iOS 单张画布约 1670 万像素）
 */
export function fitSize(
  width: number,
  height: number,
  limit: { short: number; long: number; maxLong: number; maxPixels?: number },
): { width: number; height: number } {
  const shortEdge = Math.min(width, height)
  const longEdge = Math.max(width, height)
  const scale = Math.min(
    1,
    Math.max(limit.short / shortEdge, limit.long / longEdge),
    limit.maxLong / longEdge,
    limit.maxPixels ? Math.sqrt(limit.maxPixels / (width * height)) : 1,
  )
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

export function isDefaultCrop(crop: Crop, imageWidth: number, imageHeight: number, aspect: PostAspect): boolean {
  return sameCrop(crop, clampCrop(CROP_DEFAULT, imageWidth, imageHeight, aspect))
}

/** 发布时从原图（工作副本）取哪一块，单位是该图的像素 */
export function sourceRect(crop: Crop, imageWidth: number, imageHeight: number, aspect: PostAspect) {
  const safe = clampCrop(crop, imageWidth, imageHeight, aspect)
  const { fw, fh } = visibleFraction(imageWidth, imageHeight, aspect, safe.zoom)
  return {
    sx: (safe.cx - fw / 2) * imageWidth,
    sy: (safe.cy - fh / 2) * imageHeight,
    sw: fw * imageWidth,
    sh: fh * imageHeight,
  }
}

/**
 * 缩略图怎么摆：图片相对容器的百分比位置与大小，纯 CSS，容器多大都对。
 * 容器要 `position: relative; overflow: hidden` 且比例等于帖子比例。
 */
export function cropBoxStyle(crop: Crop, imageWidth: number, imageHeight: number, aspect: PostAspect) {
  const safe = clampCrop(crop, imageWidth, imageHeight, aspect)
  const { fw, fh } = visibleFraction(imageWidth, imageHeight, aspect, safe.zoom)
  return {
    width: `${100 / fw}%`,
    height: `${100 / fh}%`,
    left: `${(-(safe.cx - fw / 2) / fw) * 100}%`,
    top: `${(-(safe.cy - fh / 2) / fh) * 100}%`,
  }
}
