import type { PostAspect } from '@/data'
import { fitSize, outputSize, sourceRect, type Crop } from '@/app/plaza/crop'

/**
 * 发帖图片的浏览器内处理（DATA §20.5、§21.3）：浏览器专属适配文件，分两段。
 *
 * 1. 选图时 `prepareImage`：只收 JPEG / PNG / WebP / HEIC（HEIC 要浏览器自己能解码，目前主要是 Safari）；
 *    单张原图 ≤20MB、≤5000 万像素。解码一次（按 EXIF 摆正），产出两份：
 *    - 工作副本：按「短边够用」缩放，裁剪框与发布都用它。普通照片长边 ≤2160（和以前一样）；
 *      长截图、全景图这类极端比例改由短边决定（短边尽量留到 1440：3:4 输出高 1440、4:3 输出宽 1080 都不用放大），
 *      长边不超过 8192、总像素不超过 1600 万（iOS 单张画布上限约 1670 万，RGBA 约 64MB）。
 *      实际内存峰值（2a F3）：选图 drawImage 瞬间原图位图（上限 5000 万像素 ≈ 200MB RGBA；常见 1200 万像素 ≈ 48MB）
 *      与工作副本画布（上限 64MB；常见 2160×1620 ≈ 14MB）短暂并存，极端峰值约 264MB，drawImage 后立即 close 释放原图；
 *      编码期工作副本画布与缩略图画布（≤2.6MB）并存后全部释放；发布 renderCrop 一次仅处理一张，工作副本位图 + 输出画布
 *      （最大 1080×1440 ≈ 6.2MB）峰值约 70MB，用完即放。
 *    - 缩略图：普通照片长边 ≤640；极端比例短边尽量留到 320、长边不超过 2048。发帖抽屉的网格用它。
 *    原图解码出的位图用完立刻释放，不留在内存里。
 * 2. 发布时 `renderCrop`：逐张把工作副本按裁剪结果画进 1080 宽的画布（3:4 → 1080×1440、1:1 → 1080×1080、
 *    4:3 → 1080×810），WebP 0.82，不支持 WebP 编码时 JPEG。一次只解一张，画完就释放位图和画布。
 *    site 模式另给一个上限（DATA §29.5，`SITE_IMAGE_BUDGET`）：长边 ≤1280、单张 ≤300KB，质量逐级降到满足为止，
 *    最低一档还超就把尺寸再缩一圈重来；local 模式不传，参数不变。
 *
 * 失败一律抛 ImagePickError，reason 是能直接给人看的一句话。
 */
export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif'
export const MAX_SOURCE_BYTES = 20 * 1024 * 1024
/** 像素总数上限：再大的图整张解码要占 200MB 以上 RGBA 内存，手机上会把页面撑崩，解码前与解码后双保险挡掉 */
const MAX_SOURCE_PIXELS = 50_000_000
/** 工作副本上限：单张画布 ≤1600 万像素 ≈ 64MB RGBA（选图 drawImage 瞬间与原图并存极端峰值 ≈ 264MB，画完立即释放原图） */
const WORK_LIMIT = { short: 1440, long: 2160, maxLong: 8192, maxPixels: 16_000_000 }
const THUMB_LIMIT = { short: 320, long: 640, maxLong: 2048 }
const WORK_QUALITY = 0.9
const THUMB_QUALITY = 0.8
const OUTPUT_QUALITY = 0.82

/** 输出上限（site 模式）：长边像素与单张字节 */
export interface ImageBudget {
  longMax: number
  maxBytes: number
}

/** site 模式发帖图片（DATA §29.5）：服务端体上限 400KB，前端压到 300KB 留余量 */
export const SITE_IMAGE_BUDGET: ImageBudget = { longMax: 1280, maxBytes: 300 * 1024 }
/** 超出预算时依次试的质量；最低一档还超就缩尺寸 */
const BUDGET_QUALITIES = [OUTPUT_QUALITY, 0.74, 0.66, 0.58, 0.5, 0.42] as const
const BUDGET_SHRINK = 0.8
const BUDGET_SHRINK_ROUNDS = 3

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

function assertDecodedSize(width: number, height: number, close: () => void): void {
  if (width < 1 || height < 1) {
    close()
    throw new ImagePickError('有一张图打不开，换一张试试')
  }
  if (width * height > MAX_SOURCE_PIXELS) {
    close()
    throw new ImagePickError('这张图太大了，换一张小一点的')
  }
}

async function decode(source: Blob): Promise<Decoded> {
  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | null = null
    try {
      bitmap = await createImageBitmap(source, { imageOrientation: 'from-image' })
    } catch {
      // 退回 <img> 解码（老 Safari 不支持 createImageBitmap 的部分格式）
    }
    if (bitmap) {
      const close = () => bitmap.close()
      // 无论 probeSize 是否先拿到宽高，解码后立刻校验 5000 万像素上限，不退回 <img> 二次解码（M3.5-1 N-2）
      assertDecodedSize(bitmap.width, bitmap.height, close)
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close }
    }
  }
  const url = URL.createObjectURL(source)
  const img = new Image()
  const close = () => {
    URL.revokeObjectURL(url)
    img.src = ''
  }
  try {
    img.decoding = 'async'
    img.src = url
    await img.decode()
  } catch {
    close()
    throw new ImagePickError('有一张图打不开，换一张试试')
  }
  assertDecodedSize(img.naturalWidth, img.naturalHeight, close)
  return { source: img, width: img.naturalWidth, height: img.naturalHeight, close }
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

const JPEG_SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])

function jpegAscii(bytes: Uint8Array, from: number, to: number): string {
  return String.fromCharCode(...bytes.subarray(from, to))
}

function nextJpegMarker(bytes: Uint8Array, from: number): number {
  for (let i = from; i + 1 < bytes.length; i += 1) {
    if (bytes[i] !== 0xff) continue
    const m = bytes[i + 1]
    if (m === undefined || m === 0x00 || m === 0xff || (m >= 0xd0 && m <= 0xd7)) continue
    return i
  }
  return -1
}

/**
 * 去掉 canvas 导出的 JPEG 里平台自带的元数据段（macOS / iOS WebKit 的 ImageIO 会在 canvas.toBlob('image/jpeg')
 * 里自动塞入 APP1 Exif 与 APP13 Photoshop 3.0，会被服务端白名单拒收）。
 * 只保留图像必需段与安全色彩段（纯 JFIF APP0、ICC_PROFILE APP2、APP14、DQT/DHT/DRI/DAC/SOFn/SOS/EOI），
 * 不重编码像素；结构异常时原样返回。
 */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes
  const parts: Uint8Array[] = [bytes.subarray(0, 2)]
  let changed = false
  let i = 2
  for (;;) {
    if (i + 1 >= bytes.length || bytes[i] !== 0xff) return bytes
    let start = i
    while (start + 1 < bytes.length && bytes[start + 1] === 0xff) start += 1
    const marker = bytes[start + 1]
    if (marker === undefined) return bytes
    if (marker === 0xd9) {
      parts.push(bytes.subarray(start, start + 2))
      if (start + 2 < bytes.length) changed = true
      break
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) return bytes
    if (start + 4 > bytes.length) return bytes
    const hi = bytes[start + 2]
    const lo = bytes[start + 3]
    if (hi === undefined || lo === undefined) return bytes
    const length = (hi << 8) | lo
    const end = start + 2 + length
    if (length < 2 || end > bytes.length) return bytes
    if (marker === 0xda) {
      const next = nextJpegMarker(bytes, end)
      if (next < 0) return bytes
      parts.push(bytes.subarray(start, next))
      i = next
      continue
    }
    const payload = start + 4
    const thumbW = bytes[payload + 12]
    const thumbH = bytes[payload + 13]
    const keep =
      marker === 0xdb ||
      marker === 0xc4 ||
      marker === 0xdd ||
      marker === 0xcc ||
      JPEG_SOF.has(marker) ||
      marker === 0xee ||
      (marker === 0xe0 &&
        length >= 16 &&
        thumbW !== undefined &&
        thumbH !== undefined &&
        jpegAscii(bytes, payload, payload + 5) === 'JFIF\0' &&
        length === 16 + 3 * thumbW * thumbH) ||
      (marker === 0xe2 && jpegAscii(bytes, payload, Math.min(end, payload + 12)) === 'ICC_PROFILE\0')
    if (keep) parts.push(bytes.subarray(start, end))
    else changed = true
    i = end
  }
  if (!changed) return bytes
  const total = parts.reduce((sum, p) => sum + p.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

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
  const raw = new Uint8Array(await blob.arrayBuffer())
  const cleaned = stripJpegMetadata(raw)
  return cleaned === raw ? blob : new Blob([cleaned as BlobPart], { type: 'image/jpeg' })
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

/**
 * 发布时按裁剪结果输出一张（宽 1080，高由比例定）；一次只处理一张，位图与画布用完即放。
 * 给了 budget（site 模式）：先把长边缩到 longMax 以内，再按 BUDGET_QUALITIES 逐级降质量直到不超过 maxBytes；
 * 最低一档还超就把尺寸乘 0.8 重画再试，最多缩 3 圈，还不行就报错（实际照片在第一圈内就够了）。
 */
export async function renderCrop(source: Blob, crop: Crop, aspect: PostAspect, budget?: ImageBudget): Promise<RenderedImage> {
  const decoded = await decode(source)
  /** 当前这张画布（缩尺寸重画时先放掉上一张） */
  const held: { target: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null } = { target: null }
  try {
    const base = outputSize(aspect)
    const { sx, sy, sw, sh } = sourceRect(crop, decoded.width, decoded.height, aspect)
    const draw = (scale: number) => {
      if (held.target) releaseCanvas(held.target.canvas)
      const width = Math.max(1, Math.round(base.width * scale))
      const height = Math.max(1, Math.round(base.height * scale))
      const target = makeCanvas(width, height)
      held.target = target
      target.ctx.drawImage(decoded.source, sx, sy, sw, sh, 0, 0, width, height)
      return target
    }
    if (!budget) {
      const { canvas, ctx } = draw(1)
      decoded.close()
      const blob = await encode(canvas, ctx, OUTPUT_QUALITY)
      return { blob, width: canvas.width, height: canvas.height }
    }
    let scale = Math.min(1, budget.longMax / Math.max(base.width, base.height))
    for (let round = 0; round <= BUDGET_SHRINK_ROUNDS; round += 1) {
      const { canvas, ctx } = draw(scale)
      for (const quality of BUDGET_QUALITIES) {
        const blob = await encode(canvas, ctx, quality)
        if (blob.size <= budget.maxBytes) return { blob, width: canvas.width, height: canvas.height }
      }
      scale *= BUDGET_SHRINK
    }
    throw new ImagePickError('有一张图压不到能上传的大小，换一张试试')
  } finally {
    decoded.close()
    if (held.target) releaseCanvas(held.target.canvas)
  }
}
