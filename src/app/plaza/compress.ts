import type { PostAspect } from '@/data'
import { fitSize, outputSize, sourceRect, type Crop } from '@/app/plaza/crop'

/**
 * 发帖图片的浏览器内处理（DATA §20.5、§21.3）：浏览器专属适配文件，分两段。
 *
 * 1. 选图时 `prepareImage`：只收 JPEG / PNG / WebP / HEIC（HEIC 要浏览器自己能解码，目前主要是 Safari）；
 *    单张原图 ≤20MB、≤5000 万像素。解码一次（按 EXIF 摆正），产出两份：
 *    - 工作副本：按「短边够用」缩放，裁剪框与发布都用它。普通照片长边 ≤2160（和以前一样）；
 *      长截图、全景图这类极端比例改由短边决定（短边尽量留到 1440：3:4 输出高 1440、4:3 输出宽 1080 都不用放大），
 *      长边不超过 8192、总像素不超过 1600 万（iOS 单张画布上限约 1670 万）。
 *    - 缩略图：普通照片长边 ≤640；极端比例短边尽量留到 320、长边不超过 2048。发帖抽屉的网格用它。
 *    原图解码出的位图用完立刻释放，不留在内存里。
 * 2. 发布时 `renderCrop`：逐张把工作副本按裁剪结果画进 1080 宽的画布（3:4 → 1080×1440、1:1 → 1080×1080、
 *    4:3 → 1080×810），WebP 0.82，不支持 WebP 编码时 JPEG。一次只解一张，画完就释放位图和画布。
 *
 * 失败一律抛 ImagePickError，reason 是能直接给人看的一句话。
 */
export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif'
export const MAX_SOURCE_BYTES = 20 * 1024 * 1024
/** 像素总数上限：再大的图整张解码要占几百 MB 以上内存，手机上会把页面撑崩，解码前就挡掉 */
const MAX_SOURCE_PIXELS = 50_000_000
const WORK_LIMIT = { short: 1440, long: 2160, maxLong: 8192, maxPixels: 16_000_000 }
const THUMB_LIMIT = { short: 320, long: 640, maxLong: 2048 }
const WORK_QUALITY = 0.9
const THUMB_QUALITY = 0.8
const OUTPUT_QUALITY = 0.82

const ACCEPTED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])

export class ImagePickError extends Error {
  constructor(readonly reason: string) {
    super(reason)
    this.name = 'ImagePickError'
  }
}

/** 选图处理结果：工作副本（裁剪框、发布用）+ 缩略图；宽高是工作副本的像素 */
export interface PreparedImage {
  blob: Blob
  thumb: Blob
  width: number
  height: number
}

export interface RenderedImage {
  blob: Blob
  width: number
  height: number
}

function isAccepted(file: File): boolean {
  if (ACCEPTED_TYPES.has(file.type)) return true
  // 有的系统给 HEIC 的类型是空串，只能看扩展名
  return file.type === '' && /\.(heic|heif)$/i.test(file.name)
}

interface Decoded {
  source: CanvasImageSource
  width: number
  height: number
  close: () => void
}

/**
 * 只读出像素尺寸，不整张解码：<img> 加载完成时已有 naturalWidth / naturalHeight，位图要到绘制时才解。
 * 读不出来返回 null，交给后面的解码去报「打不开」。
 */
function probeSize(file: File): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    const done = (size: { width: number; height: number } | null) => {
      URL.revokeObjectURL(url)
      resolve(size)
    }
    img.onload = () => done({ width: img.naturalWidth, height: img.naturalHeight })
    img.onerror = () => done(null)
    img.src = url
  })
}

async function decode(source: Blob): Promise<Decoded> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(source, { imageOrientation: 'from-image' })
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() }
    } catch {
      // 退回 <img> 解码（老 Safari 不支持 createImageBitmap 的部分格式）
    }
  }
  const url = URL.createObjectURL(source)
  try {
    const img = new Image()
    img.decoding = 'async'
    img.src = url
    await img.decode()
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      close: () => {
        URL.revokeObjectURL(url)
        img.src = ''
      },
    }
  } catch {
    URL.revokeObjectURL(url)
    throw new ImagePickError('有一张图打不开，换一张试试')
  }
}

export function makeCanvas(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new ImagePickError('这个浏览器处理不了图片，换个浏览器试试')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  return { canvas, ctx }
}

/** 画布用完立刻缩成 0×0：iOS Safari 给所有画布的总内存有上限，不释放的话发到第几张就会画不出来 */
export function releaseCanvas(canvas: HTMLCanvasElement) {
  canvas.width = 0
  canvas.height = 0
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality))
}

/** 浏览器能不能编 WebP：试过一次就记住，不支持的浏览器（Safari）不必每张都先白编一份 PNG */
let webpEncodes: boolean | null = null

export async function encode(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, quality: number): Promise<Blob> {
  if (webpEncodes !== false) {
    const blob = await toBlob(canvas, 'image/webp', quality)
    // 不支持 WebP 编码的浏览器会悄悄给回 PNG
    if (blob && blob.type === 'image/webp') {
      webpEncodes = true
      return blob
    }
    if (blob) webpEncodes = false
  }
  // JPEG 没有透明：先在图下面铺白底，透明处不变黑
  ctx.globalCompositeOperation = 'destination-over'
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.globalCompositeOperation = 'source-over'
  const blob = await toBlob(canvas, 'image/jpeg', quality)
  if (!blob) throw new ImagePickError('有一张图没处理好，换一张试试')
  return blob
}

export async function prepareImage(file: File): Promise<PreparedImage> {
  if (!isAccepted(file)) throw new ImagePickError('只能用 JPG、PNG、WebP 或 HEIC 图片')
  if (file.size > MAX_SOURCE_BYTES) throw new ImagePickError('单张图片不能超过 20MB')
  const size = await probeSize(file)
  if (size && size.width * size.height > MAX_SOURCE_PIXELS) throw new ImagePickError('这张图太大了，换一张小一点的')
  const decoded = await decode(file)
  let work: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null = null
  let thumb: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null = null
  try {
    if (decoded.width < 1 || decoded.height < 1) throw new ImagePickError('有一张图打不开，换一张试试')
    if (decoded.width * decoded.height > MAX_SOURCE_PIXELS) throw new ImagePickError('这张图太大了，换一张小一点的')
    const workSize = fitSize(decoded.width, decoded.height, WORK_LIMIT)
    work = makeCanvas(workSize.width, workSize.height)
    work.ctx.drawImage(decoded.source, 0, 0, workSize.width, workSize.height)
    // 原图位图到这里就用完了，先放掉再编码，峰值内存少一整张
    decoded.close()
    const thumbSize = fitSize(workSize.width, workSize.height, THUMB_LIMIT)
    thumb = makeCanvas(thumbSize.width, thumbSize.height)
    thumb.ctx.drawImage(work.canvas, 0, 0, thumbSize.width, thumbSize.height)
    const [workBlob, thumbBlob] = await Promise.all([
      encode(work.canvas, work.ctx, WORK_QUALITY),
      encode(thumb.canvas, thumb.ctx, THUMB_QUALITY),
    ])
    return { blob: workBlob, thumb: thumbBlob, width: workSize.width, height: workSize.height }
  } finally {
    decoded.close()
    if (work) releaseCanvas(work.canvas)
    if (thumb) releaseCanvas(thumb.canvas)
  }
}

/** 发布时按裁剪结果输出一张（宽 1080，高由比例定）；一次只处理一张，位图与画布用完即放 */
export async function renderCrop(source: Blob, crop: Crop, aspect: PostAspect): Promise<RenderedImage> {
  const decoded = await decode(source)
  let target: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null = null
  try {
    const { width, height } = outputSize(aspect)
    const { sx, sy, sw, sh } = sourceRect(crop, decoded.width, decoded.height, aspect)
    target = makeCanvas(width, height)
    target.ctx.drawImage(decoded.source, sx, sy, sw, sh, 0, 0, width, height)
    decoded.close()
    const blob = await encode(target.canvas, target.ctx, OUTPUT_QUALITY)
    return { blob, width, height }
  } finally {
    decoded.close()
    if (target) releaseCanvas(target.canvas)
  }
}
