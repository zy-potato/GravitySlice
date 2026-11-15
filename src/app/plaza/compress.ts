/**
 * 发帖选图的浏览器内压缩（DATA §20.5）：浏览器专属适配文件。
 * 只收 JPEG / PNG / WebP / HEIC（HEIC 要浏览器自己能解码，目前主要是 Safari）；单张原图 ≤20MB、≤5000 万像素；
 * 长边缩到 ≤1600px，编码成 WebP，浏览器不支持 WebP 编码时退回 JPEG（先铺白底，透明处不变黑）。
 * 失败一律抛 ImagePickError，reason 是能直接给人看的一句话。
 */
export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif'
export const MAX_SOURCE_BYTES = 20 * 1024 * 1024
const MAX_EDGE = 1600
/** 像素总数上限：再大的图整张解码要占几百 MB 以上内存，手机上会把页面撑崩，解码前就挡掉 */
const MAX_SOURCE_PIXELS = 50_000_000
const WEBP_QUALITY = 0.8
const JPEG_QUALITY = 0.82

const ACCEPTED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])

export class ImagePickError extends Error {
  constructor(readonly reason: string) {
    super(reason)
    this.name = 'ImagePickError'
  }
}

export interface CompressedImage {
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

async function decode(file: File): Promise<Decoded> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() }
    } catch {
      // 退回 <img> 解码（老 Safari 不支持 createImageBitmap 的部分格式）
    }
  }
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.decoding = 'async'
    img.src = url
    await img.decode()
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) }
  } catch {
    URL.revokeObjectURL(url)
    throw new ImagePickError('有一张图打不开，换一张试试')
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality))
}

export async function compressImage(file: File): Promise<CompressedImage> {
  if (!isAccepted(file)) throw new ImagePickError('只能用 JPG、PNG、WebP 或 HEIC 图片')
  if (file.size > MAX_SOURCE_BYTES) throw new ImagePickError('单张图片不能超过 20MB')
  const size = await probeSize(file)
  if (size && size.width * size.height > MAX_SOURCE_PIXELS) throw new ImagePickError('这张图太大了，换一张小一点的')
  const decoded = await decode(file)
  try {
    if (decoded.width < 1 || decoded.height < 1) throw new ImagePickError('有一张图打不开，换一张试试')
    const scale = Math.min(1, MAX_EDGE / Math.max(decoded.width, decoded.height))
    const width = Math.max(1, Math.round(decoded.width * scale))
    const height = Math.max(1, Math.round(decoded.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new ImagePickError('这个浏览器处理不了图片，换个浏览器试试')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(decoded.source, 0, 0, width, height)
    let blob = await toBlob(canvas, 'image/webp', WEBP_QUALITY)
    // 不支持 WebP 编码的浏览器会悄悄给回 PNG：改用 JPEG
    if (!blob || blob.type !== 'image/webp') {
      ctx.globalCompositeOperation = 'destination-over'
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, width, height)
      blob = await toBlob(canvas, 'image/jpeg', JPEG_QUALITY)
    }
    if (!blob) throw new ImagePickError('有一张图没处理好，换一张试试')
    return { blob, width, height }
  } finally {
    decoded.close()
  }
}
