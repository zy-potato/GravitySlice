import { POST_VIDEO_MAX_MS, POST_VIDEO_TOLERANCE_MS } from '@/data'
import {
  resolveVideoMime,
  UNSUPPORTED_VIDEO_TYPE_MESSAGE,
  VIDEO_FILE_ACCEPT,
  VIDEO_MAX_BYTES,
  VIDEO_MAX_SIZE_LABEL,
  type AllowedVideoMime,
} from '@/lib/videoFormats'
import { encode, makeCanvas, releaseCanvas, type RenderedImage } from '@/app/plaza/compress'

/**
 * 发帖视频的浏览器内处理（DATA §23.2）：浏览器专属适配文件，以后做 App 时整个替换。
 *
 * 1. 选视频时 `prepareVideo`：
 *    - 校验文件属于常见系统视频格式（Windows/macOS/iOS/Android：MP4/MOV/M4V/WebM/MKV/AVI/WMV/ASF/FLV/3GP/TS/MPG/OGV 等）且 ≤ 1GB；
 *    - 尝试用本机 `<video>` 探测宽高与时长（最长 60 分钟 + 1 秒容差）；
 *    - 在 `api` 模式（`allowServerTranscode: true`）下，若浏览器无法直接解码（例如 Windows Chrome 选 iPhone HEVC MOV、MKV、AVI、WMV、FLV、3GP），
 *      不阻断选片，而是标记 `browserPlayable: false` 交给服务端 C++20 `video-worker`（FFmpeg）自动探测并转码为全端兼容的 H.264/AAC MP4。
 * 2. `captureFrame`：把某个时刻的整帧画进画布（不按展示框裁），宽不超过上限，WebP 0.82，不支持时 JPEG。
 *
 * 每次都临时建一个 <video>，用完卸掉 src 让浏览器收回解码器；失败一律抛 VideoPickError，reason 是能直接给人看的一句话。
 */
export const VIDEO_ACCEPT = VIDEO_FILE_ACCEPT
export const MAX_VIDEO_BYTES = VIDEO_MAX_BYTES
export const POSTER_WIDTH_MAX = 1080
export const THUMB_WIDTH_MAX = 480
const POSTER_QUALITY = 0.82
const METADATA_TIMEOUT_MS = 10_000
/** 允许服务端转码时，浏览器本地探测 4 秒不响应即快速放行给云端转码，避免选 HEVC/MKV/AVI 时卡顿 */
const SERVER_FALLBACK_PROBE_TIMEOUT_MS = 4_000
const SEEK_TIMEOUT_MS = 8_000
/** 画面边长上限，与数据层一致（DATA §23.1）；超了发布时也会被拒，选的时候就挡掉 */
const MAX_VIDEO_SIDE = 8192

export const UNPLAYABLE = '这个视频在本浏览器里放不了，换成 MP4 试试'
const FRAME_FAILED = '封面帧没取到，换一帧试试'

/** 视频焦点（DATA §23.1）：画面内 0–1 的比例，0.5 居中；展示时就是 object-position 的百分比 */
export interface Focal {
  x: number
  y: number
}

export const FOCAL_CENTER: Focal = { x: 0.5, y: 0.5 }

export class VideoPickError extends Error {
  constructor(readonly reason: string) {
    super(reason)
    this.name = 'VideoPickError'
  }
}

export interface PreparedVideo {
  /** 原文件；类型已归一化为服务端认可的视频 MIME（slice 不复制字节） */
  blob: Blob
  contentType: AllowedVideoMime
  /** 本浏览器是否能原生解码预览；false 时仅在 api 模式出现，发布时交由 C++20 Worker 云端转码 */
  browserPlayable: boolean
  width: number
  height: number
  durationMs: number
}

export interface PrepareVideoOptions {
  /** api 模式下为 true：浏览器解码不了的系统格式直接放行给服务端 C++20 Worker 转码 */
  allowServerTranscode?: boolean
}

/** 默认封面时刻：开头一帧，为避开黑场取 min(0.1 秒, 时长的一半) */
export function defaultPosterMs(durationMs: number): number {
  return Math.min(100, Math.floor(durationMs / 2))
}

/** 封面滑杆的最大值：与卡片封顶 60:00 口径统一，且最后 0.1 秒不给选（有的浏览器停在结尾取不到画面） */
export function posterMaxMs(durationMs: number): number {
  return Math.max(0, Math.min(durationMs, POST_VIDEO_MAX_MS) - 100)
}

/** 等某个事件，超时或出错就 reject；无论结果如何都解绑 */
function waitFor(video: HTMLVideoElement, event: string, timeoutMs: number, reason = UNPLAYABLE): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (ok: boolean) => {
      window.clearTimeout(timer)
      video.removeEventListener(event, onEvent)
      video.removeEventListener('error', onError)
      if (ok) resolve()
      else reject(new VideoPickError(reason))
    }
    const onEvent = () => done(true)
    const onError = () => done(false)
    const timer = window.setTimeout(() => done(false), timeoutMs)
    video.addEventListener(event, onEvent)
    video.addEventListener('error', onError)
  })
}

/** 临时 <video>：静音、行内（iOS 不静音不行内就不肯解码），不进页面 */
async function openVideo(
  url: string,
  until: 'loadedmetadata' | 'loadeddata',
  timeoutMs = METADATA_TIMEOUT_MS,
): Promise<HTMLVideoElement> {
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = until === 'loadeddata' ? 'auto' : 'metadata'
  const ready = waitFor(video, until, timeoutMs)
  video.src = url
  try {
    await ready
  } catch (error) {
    closeVideo(video)
    throw error
  }
  return video
}

function closeVideo(video: HTMLVideoElement) {
  video.removeAttribute('src')
  video.load()
}

/**
 * 有的 WebM（浏览器录屏、MediaRecorder 录的）元数据里没写时长，duration 是 Infinity：
 * 跳到极远处逼浏览器扫一遍文件，拿到真实时长后再跳回开头。拿不到返回 null。
 */
async function settleDuration(video: HTMLVideoElement, timeoutMs: number): Promise<number | null> {
  if (Number.isFinite(video.duration)) return video.duration
  try {
    const changed = waitFor(video, 'durationchange', timeoutMs)
    video.currentTime = Number.MAX_SAFE_INTEGER
    await changed
  } catch {
    return null
  }
  const duration = video.duration
  video.currentTime = 0
  return Number.isFinite(duration) ? duration : null
}

export async function prepareVideo(file: File, options: PrepareVideoOptions = {}): Promise<PreparedVideo> {
  const allowServerTranscode = options.allowServerTranscode === true
  const type = resolveVideoMime(file.type, file.name)
  if (!type) throw new VideoPickError(UNSUPPORTED_VIDEO_TYPE_MESSAGE)
  if (file.size < 1) throw new VideoPickError(UNPLAYABLE)
  if (file.size > MAX_VIDEO_BYTES) throw new VideoPickError(`视频不能超过 ${VIDEO_MAX_SIZE_LABEL}`)
  const blob = file.type === type ? file : file.slice(0, file.size, type)
  const url = URL.createObjectURL(blob)
  let video: HTMLVideoElement | null = null
  const probeTimeout = allowServerTranscode ? SERVER_FALLBACK_PROBE_TIMEOUT_MS : METADATA_TIMEOUT_MS
  try {
    video = await openVideo(url, 'loadedmetadata', probeTimeout)
    const width = video.videoWidth
    const height = video.videoHeight
    const duration = await settleDuration(video, probeTimeout)
    if (width < 1 || height < 1 || duration === null) {
      if (allowServerTranscode) {
        return { blob, contentType: type, browserPlayable: false, width: 720, height: 1280, durationMs: 0 }
      }
      throw new VideoPickError(UNPLAYABLE)
    }
    if (width > MAX_VIDEO_SIDE || height > MAX_VIDEO_SIDE) throw new VideoPickError(UNPLAYABLE)
    const durationMs = Math.round(duration * 1000)
    if (durationMs < 1) {
      if (allowServerTranscode) {
        return { blob, contentType: type, browserPlayable: false, width: 720, height: 1280, durationMs: 0 }
      }
      throw new VideoPickError(UNPLAYABLE)
    }
    if (durationMs > POST_VIDEO_MAX_MS + POST_VIDEO_TOLERANCE_MS) throw new VideoPickError('视频最长 60 分钟')
    return { blob, contentType: type, browserPlayable: true, width, height, durationMs }
  } catch (error) {
    // 浏览器无法解码（如 HEVC MOV、MKV、AVI、WMV、FLV、3GP 等），在 api 模式下交由服务端 C++20 Worker 转码
    if (allowServerTranscode && error instanceof VideoPickError && error.reason === UNPLAYABLE) {
      return { blob, contentType: type, browserPlayable: false, width: 720, height: 1280, durationMs: 0 }
    }
    throw error
  } finally {
    if (video) closeVideo(video)
    URL.revokeObjectURL(url)
  }
}

/** 跳到某个时刻，等画面真的出来（seeked 之后 readyState 还没到「有当前帧」就再等一下） */
async function seekTo(video: HTMLVideoElement, seconds: number): Promise<void> {
  if (Math.abs(video.currentTime - seconds) > 0.001) {
    const seeked = waitFor(video, 'seeked', SEEK_TIMEOUT_MS, FRAME_FAILED)
    video.currentTime = seconds
    await seeked
  }
  if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) await waitFor(video, 'loadeddata', SEEK_TIMEOUT_MS, FRAME_FAILED)
}

/** 取 timeMs 处的整帧，宽不超过 maxWidth（只缩不放），高按画面比例 */
export async function captureFrame(url: string, timeMs: number, maxWidth: number): Promise<RenderedImage> {
  let video: HTMLVideoElement | null = null
  let target: ReturnType<typeof makeCanvas> | null = null
  try {
    video = await openVideo(url, 'loadeddata')
    const limit = Number.isFinite(video.duration) ? Math.max(0, video.duration - 0.05) : timeMs / 1000
    await seekTo(video, Math.min(Math.max(0, timeMs / 1000), limit))
    const scale = Math.min(1, maxWidth / video.videoWidth)
    const width = Math.max(1, Math.round(video.videoWidth * scale))
    const height = Math.max(1, Math.round(video.videoHeight * scale))
    target = makeCanvas(width, height)
    target.ctx.drawImage(video, 0, 0, width, height)
    closeVideo(video)
    video = null
    const blob = await encode(target.canvas, target.ctx, POSTER_QUALITY)
    return { blob, width, height }
  } catch (error) {
    throw error instanceof VideoPickError ? error : new VideoPickError(FRAME_FAILED)
  } finally {
    if (video) closeVideo(video)
    if (target) releaseCanvas(target.canvas)
  }
}
