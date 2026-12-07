/**
 * 全平台视频格式白名单与 MIME/扩展名归一化（Windows / macOS / iOS / Android，纯 TS 零 DOM）。
 * 单独成文件避免进入主站 api 首包；供前端选片、HttpApi 上传适配器与服务端预签名校验共用。
 */

/** 单个视频体积上限：1 GiB（适配 60 分钟长视频，且安全落在 PG media_videos.byte_size int32 上限内） */
export const VIDEO_MAX_BYTES = 1024 * 1024 * 1024
export const VIDEO_MAX_SIZE_LABEL = '1GB'

export type AllowedVideoMime =
  | 'video/mp4'
  | 'video/quicktime'
  | 'video/webm'
  | 'video/x-m4v'
  | 'video/x-matroska'
  | 'video/x-msvideo'
  | 'video/x-ms-wmv'
  | 'video/x-ms-asf'
  | 'video/x-flv'
  | 'video/3gpp'
  | 'video/3gpp2'
  | 'video/mpeg'
  | 'video/mp2t'
  | 'video/ogg'

// 使用 Map 而非普通对象索引，彻底杜绝 "constructor" / "__proto__" 原型链属性查找绕过校验（code-video-upgrade H-2）
const MIME_ALIAS_MAP: ReadonlyMap<string, AllowedVideoMime> = new Map([
  ['video/mp4', 'video/mp4'],
  ['video/x-mp4', 'video/mp4'],
  ['video/mp4v-es', 'video/mp4'],
  ['video/quicktime', 'video/quicktime'],
  ['video/mov', 'video/quicktime'],
  ['video/webm', 'video/webm'],
  ['video/x-m4v', 'video/x-m4v'],
  ['video/m4v', 'video/x-m4v'],
  ['video/x-matroska', 'video/x-matroska'],
  ['video/matroska', 'video/x-matroska'],
  ['video/mkv', 'video/x-matroska'],
  ['video/x-msvideo', 'video/x-msvideo'],
  ['video/avi', 'video/x-msvideo'],
  ['video/msvideo', 'video/x-msvideo'],
  ['video/vnd.avi', 'video/x-msvideo'],
  ['video/x-ms-wmv', 'video/x-ms-wmv'],
  ['video/wmv', 'video/x-ms-wmv'],
  ['video/x-ms-asf', 'video/x-ms-asf'],
  ['video/asf', 'video/x-ms-asf'],
  ['video/x-flv', 'video/x-flv'],
  ['video/flv', 'video/x-flv'],
  ['video/x-f4v', 'video/x-flv'],
  ['video/3gpp', 'video/3gpp'],
  ['video/3gp', 'video/3gpp'],
  ['video/3gpp2', 'video/3gpp2'],
  ['video/3g2', 'video/3gpp2'],
  ['video/mpeg', 'video/mpeg'],
  ['video/mpg', 'video/mpeg'],
  ['video/mp2t', 'video/mp2t'],
  ['video/vnd.dlna.mpeg-tts', 'video/mp2t'],
  ['video/mts', 'video/mp2t'],
  ['video/m2ts', 'video/mp2t'],
  ['video/ogg', 'video/ogg'],
  ['video/ogv', 'video/ogg'],
])

const EXT_TO_VIDEO_MIME: ReadonlyMap<string, AllowedVideoMime> = new Map([
  ['mp4', 'video/mp4'],
  ['m4p', 'video/mp4'],
  ['mp4v', 'video/mp4'],
  ['mov', 'video/quicktime'],
  ['qt', 'video/quicktime'],
  ['webm', 'video/webm'],
  ['m4v', 'video/x-m4v'],
  ['mkv', 'video/x-matroska'],
  ['mk3d', 'video/x-matroska'],
  ['mks', 'video/x-matroska'],
  ['avi', 'video/x-msvideo'],
  ['wmv', 'video/x-ms-wmv'],
  ['asf', 'video/x-ms-asf'],
  ['flv', 'video/x-flv'],
  ['f4v', 'video/x-flv'],
  ['3gp', 'video/3gpp'],
  ['3gpp', 'video/3gpp'],
  ['3g2', 'video/3gpp2'],
  ['3gpp2', 'video/3gpp2'],
  ['mpg', 'video/mpeg'],
  ['mpeg', 'video/mpeg'],
  ['mpe', 'video/mpeg'],
  ['vob', 'video/mpeg'],
  ['ts', 'video/mp2t'],
  ['m2ts', 'video/mp2t'],
  ['mts', 'video/mp2t'],
  ['ogv', 'video/ogg'],
  ['ogg', 'video/ogg'],
])

const MIME_TO_EXT: ReadonlyMap<AllowedVideoMime, string> = new Map([
  ['video/mp4', 'mp4'],
  ['video/quicktime', 'mov'],
  ['video/webm', 'webm'],
  ['video/x-m4v', 'm4v'],
  ['video/x-matroska', 'mkv'],
  ['video/x-msvideo', 'avi'],
  ['video/x-ms-wmv', 'wmv'],
  ['video/x-ms-asf', 'asf'],
  ['video/x-flv', 'flv'],
  ['video/3gpp', '3gp'],
  ['video/3gpp2', '3g2'],
  ['video/mpeg', 'mpg'],
  ['video/mp2t', 'ts'],
  ['video/ogg', 'ogv'],
])

/** `<input type="file" accept>`：兼顾 iOS/Android 相册与 Windows/macOS 文件选择器 */
export const VIDEO_FILE_ACCEPT =
  'video/*,.mp4,.mov,.m4v,.webm,.mkv,.avi,.wmv,.asf,.flv,.f4v,.3gp,.3g2,.ts,.m2ts,.mts,.mpg,.mpeg,.ogv'

export const UNSUPPORTED_VIDEO_TYPE_MESSAGE = '不支持这种视频格式，请选常见视频文件'

function stripMimeParams(raw: string): string {
  const semi = raw.indexOf(';')
  return (semi >= 0 ? raw.slice(0, semi) : raw).trim().toLowerCase()
}

/** 仅按 MIME 归一化（供服务端 presign 校验使用，自动去除 codecs 参数并兼容各系统别名） */
export function normalizeVideoMime(value: unknown): AllowedVideoMime | null {
  if (typeof value !== 'string') return null
  const base = stripMimeParams(value)
  return MIME_ALIAS_MAP.get(base) ?? null
}

export function isAllowedVideoMime(value: unknown): value is AllowedVideoMime {
  return normalizeVideoMime(value) !== null
}

/** 结合浏览器的 file.type 与文件名扩展名解析标准视频 MIME（兼容 Windows/Android 返回空串或 octet-stream） */
export function resolveVideoMime(rawMime: string | null | undefined, fileName?: string): AllowedVideoMime | null {
  const cleaned = typeof rawMime === 'string' ? stripMimeParams(rawMime) : ''
  if (cleaned) {
    const direct = MIME_ALIAS_MAP.get(cleaned)
    if (direct) return direct
  }
  const canFallbackToExt =
    cleaned === '' ||
    cleaned === 'application/octet-stream' ||
    cleaned === 'binary/octet-stream' ||
    cleaned.startsWith('video/')
  if (canFallbackToExt && typeof fileName === 'string') {
    const ext = /\.([a-z0-9]+)$/i.exec(fileName.trim())?.[1]?.toLowerCase()
    if (ext) {
      const byExt = EXT_TO_VIDEO_MIME.get(ext)
      if (byExt) return byExt
    }
  }
  return null
}

export function extensionForVideoMime(mime: AllowedVideoMime): string {
  return MIME_TO_EXT.get(mime) ?? 'mp4'
}
