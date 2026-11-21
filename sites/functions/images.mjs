/* global btoa, atob */
// 帖子图片的服务端检查（DATA.md §29.3）：按文件头认类型、读宽高、拒收带位置等元数据的图片；以及分块存库用的 base64。
// 只看字节，不解码图像；不依赖 npm 包与 Node 专有 API。
//
// 判定口径（宁可多拒，不漏）：界面上传的图片都经 canvas 重新编码，本来就不带元数据，所以白名单放得很窄。
// - JPEG：SOI 起逐段解析到 EOI。允许 APP0 里的 JFIF（不带缩略图或只带原始 RGB 缩略图）、APP2 里的 ICC_PROFILE、APP14（Adobe）
//   与 DQT/DHT/DRI/DAC/SOFn/SOS/RSTn；
//   APP1（Exif 或 XMP，及其他任何 APP1）、APP3–APP13、APP15、COM、非 ICC 的 APP2（如 MPF 多图，内含子图的 Exif）→ 元数据拒收；
//   EOI 之后的尾巴里只要有非 0 字节 → 元数据拒收（有的手机把 Exif/XMP 追加在文件尾）。
// - WebP：RIFF 容器内只允许 VP8 / VP8L / VP8X / ALPH / ICCP 块；EXIF、XMP 块或 VP8X 标志位里的 EXIF/XMP → 元数据拒收；
//   ANIM/ANMF 及不认识的块 → 格式不支持；RIFF 之后的尾巴只要有非 0 字节 → 元数据拒收。

export const IMAGE_SIDE_MAX = 4096

/** 检查失败：kind 是 'type'（格式不支持、与声明不符）| 'unreadable'（读不出宽高、结构坏了）| 'meta'（带位置等信息） */
export class ImageCheckError extends Error {
  constructor(kind) {
    super(kind)
    this.name = 'ImageCheckError'
    this.kind = kind
  }
}

const fail = (kind) => {
  throw new ImageCheckError(kind)
}

const ascii = (bytes, from, to) => String.fromCharCode(...bytes.subarray(from, to))
const u16be = (b, i) => (b[i] << 8) | b[i + 1]
const u32le = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0
const u24le = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16)

/** 只看前几个字节判断是哪种格式；都不是返回 null */
export function sniffImageType(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'image/webp'
  return null
}

function sideOk(n) {
  return Number.isInteger(n) && n >= 1 && n <= IMAGE_SIDE_MAX
}

/** 尾巴里有任何非 0 字节就算带了东西 */
function tailHasData(bytes, from) {
  for (let i = from; i < bytes.length; i += 1) if (bytes[i] !== 0) return true
  return false
}

// ---- JPEG

const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])
const ICC = 'ICC_PROFILE\0'

const JFIF = 'JFIF\0'

/**
 * APP0 只收 JFIF（code A-1）：标识 `JFIF\0`，且段长正好是 16 + 3 × 缩略图宽 × 高（无缩略图时为 16，有也只能是原始 RGB 像素）。
 * JFXX（可内嵌带 Exif 的 JPEG 缩略图）、AVI1、CIFF 等其他 APP0 与长度对不上的（夹带 XMP 文本等）一律按元数据拒收。
 * APP2 的 ICC 色彩配置不看内容：相机不往里写位置，接受（登记）
 */
function plainJfif(bytes, payload, length) {
  if (length < 16 || ascii(bytes, payload, payload + 5) !== JFIF) return false
  return length === 16 + 3 * bytes[payload + 12] * bytes[payload + 13]
}

/** 熵编码数据里找下一个标记：0xFF 后跟 0x00（填充）、0xD0–0xD7（RSTn）、0xFF（补位）都不算 */
function nextMarker(bytes, from) {
  for (let i = from; i + 1 < bytes.length; i += 1) {
    if (bytes[i] !== 0xff) continue
    const m = bytes[i + 1]
    if (m === 0x00 || m === 0xff || (m >= 0xd0 && m <= 0xd7)) continue
    return i
  }
  return -1
}

function inspectJpeg(bytes) {
  let i = 2
  let size = null
  let sawScan = false
  for (;;) {
    if (i + 1 >= bytes.length) fail('unreadable') // 没有 EOI
    if (bytes[i] !== 0xff) fail('unreadable')
    const marker = bytes[i + 1]
    if (marker === 0xff) {
      i += 1 // 标记前的补位 0xFF
      continue
    }
    if (marker === 0xd9) {
      if (!sawScan || !size) fail('unreadable')
      if (tailHasData(bytes, i + 2)) fail('meta')
      return size
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) fail('unreadable') // 段之间不该出现
    if (i + 4 > bytes.length) fail('unreadable')
    const length = u16be(bytes, i + 2)
    const end = i + 2 + length
    if (length < 2 || end > bytes.length) fail('unreadable')
    const payload = i + 4
    if (marker >= 0xe0 && marker <= 0xef) {
      const app = marker - 0xe0
      const okApp = (app === 0 && plainJfif(bytes, payload, length)) || app === 14 || (app === 2 && ascii(bytes, payload, Math.min(end, payload + ICC.length)) === ICC)
      if (!okApp) fail('meta')
    } else if (marker === 0xfe) {
      fail('meta') // COM
    } else if (SOF.has(marker)) {
      if (size) fail('unreadable') // 多个帧头
      if (length < 8) fail('unreadable')
      const height = u16be(bytes, payload + 1)
      const width = u16be(bytes, payload + 3)
      if (!sideOk(width) || !sideOk(height)) fail('unreadable')
      size = { width, height }
    } else if (marker === 0xda) {
      if (!size) fail('unreadable')
      sawScan = true
      const next = nextMarker(bytes, end)
      if (next < 0) fail('unreadable')
      i = next
      continue
    } else if (marker !== 0xdb && marker !== 0xc4 && marker !== 0xdd && marker !== 0xcc) {
      fail('meta') // 其他段（DNL、DHP、EXP、JPG 扩展等）一律不收
    }
    i = end
  }
}

// ---- WebP

const WEBP_ALLOWED = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ICCP'])

function inspectWebp(bytes) {
  const riffEnd = 8 + u32le(bytes, 4)
  if (riffEnd > bytes.length || riffEnd < 12) fail('unreadable')
  let size = null
  let canvas = null
  let i = 12
  while (i < riffEnd) {
    if (i + 8 > riffEnd) fail('unreadable')
    const fourcc = ascii(bytes, i, i + 4)
    const length = u32le(bytes, i + 4)
    const payload = i + 8
    const end = payload + length
    if (end > riffEnd) fail('unreadable')
    if (fourcc === 'EXIF' || fourcc === 'XMP ') fail('meta')
    if (!WEBP_ALLOWED.has(fourcc)) fail('type')
    if (fourcc === 'VP8X') {
      if (length < 10) fail('unreadable')
      const flags = bytes[payload]
      if (flags & 0x0c) fail('meta') // bit 3 EXIF、bit 2 XMP
      if (flags & 0x02) fail('type') // 动图
      canvas = { width: u24le(bytes, payload + 4) + 1, height: u24le(bytes, payload + 7) + 1 }
    } else if (fourcc === 'VP8 ') {
      if (length < 10 || bytes[payload + 3] !== 0x9d || bytes[payload + 4] !== 0x01 || bytes[payload + 5] !== 0x2a) fail('unreadable')
      size = { width: (bytes[payload + 6] | (bytes[payload + 7] << 8)) & 0x3fff, height: (bytes[payload + 8] | (bytes[payload + 9] << 8)) & 0x3fff }
    } else if (fourcc === 'VP8L') {
      if (length < 5 || bytes[payload] !== 0x2f) fail('unreadable')
      const bits = u32le(bytes, payload + 1)
      size = { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
    }
    i = end + (length & 1) // 奇数长度补一个字节
  }
  if (i > bytes.length) fail('unreadable')
  if (tailHasData(bytes, riffEnd)) fail('meta')
  const out = canvas ?? size
  if (!size || !out || !sideOk(out.width) || !sideOk(out.height)) fail('unreadable')
  return out
}

/**
 * 检查一张图：返回 { type, width, height }；不合格抛 ImageCheckError。
 * declared 是请求声明的类型（已规整为小写、去掉参数）；与文件头不符按 'type' 拒
 */
export function inspectImage(bytes, declared) {
  const type = sniffImageType(bytes)
  if (!type || type !== declared) fail('type')
  const { width, height } = type === 'image/jpeg' ? inspectJpeg(bytes) : inspectWebp(bytes)
  return { type, width, height }
}

// ---- base64（分块存库）

const STEP = 0x8000

export function bytesToBase64(bytes) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += STEP) binary += String.fromCharCode(...bytes.subarray(i, i + STEP))
  return btoa(binary)
}

/** 不是合法 base64 返回 null */
export function base64ToBytes(text) {
  if (typeof text !== 'string') return null
  let binary
  try {
    binary = atob(text)
  } catch {
    return null
  }
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i)
  return out
}
