import { useCallback, useSyncExternalStore } from 'react'
import { POST_VIDEO_MAX_MS, type PostAspect, type PostView } from '@/data'
import { ASPECT_RATIO } from '@/app/plaza/crop'

/** 帖子详情的地址（DATA §20.5） */
export function postPath(postId: string): string {
  return `/plaza/${encodeURIComponent(postId)}`
}

/**
 * 帖子比例（DATA §21）：宽 / 高。一篇帖子只用一种，展示一律 object-fit: cover 进这个比例，
 * 不再按图片宽高收窄。手机瀑布流与详情轮播按帖子比例；≥768 网格统一 3:4。
 * 数值只有一份，在纯计算的 crop.ts；这里只放 CSS 写法。
 */
export const ASPECT_CSS: Record<PostAspect, string> = { '3:4': '3 / 4', '1:1': '1 / 1', '4:3': '4 / 3' }

/** 详情轮播的宽：不超过所在列，也不让高超过 min(72dvh, 760px)（电脑上竖图不至于高出屏幕；限宽而不是留边） */
export function carouselWidth(aspect: PostAspect): string {
  return `min(100%, calc(min(72dvh, 760px) * ${ASPECT_RATIO[aspect]}))`
}

/** 画面在这个比例的框里有没有可拖的方向：画面比例和框一样（差不到半个像素）就没有 */
export function canPanVideo(videoWidth: number, videoHeight: number, aspect: PostAspect): boolean {
  return Math.abs(videoWidth / videoHeight / ASPECT_RATIO[aspect] - 1) > 0.002
}

/** 展示用的整秒：按秒四舍五入，不到半秒也记 1 秒；上限 60 秒（容差内的 60–61 秒不显示成 1:01） */
function displaySeconds(durationMs: number): number {
  return Math.min(POST_VIDEO_MAX_MS / 1000, Math.max(1, Math.round(durationMs / 1000)))
}

/** 视频时长「m:ss」（卡片右上角，DATA §23.2），封顶 1:00 */
export function formatDuration(durationMs: number): string {
  const seconds = displaySeconds(durationMs)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/** 读屏念的时长：「45 秒」「1 分 5 秒」 */
export function spokenDuration(durationMs: number): string {
  const seconds = displaySeconds(durationMs)
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  if (minutes === 0) return `${rest} 秒`
  return rest === 0 ? `${minutes} 分钟` : `${minutes} 分 ${rest} 秒`
}

/** 播放器的已播时长「m:ss」（DATA §24.2）：按秒向下取整，不超过总时长的显示值（与 formatDuration 同一口径） */
export function formatElapsed(ms: number, durationMs: number): string {
  const seconds = Math.min(displaySeconds(durationMs), Math.max(0, Math.floor(ms / 1000)))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/** 播放进度条的读屏文字「已播 3 秒，共 6 秒」 */
export function spokenProgress(ms: number, durationMs: number): string {
  const seconds = Math.min(displaySeconds(durationMs), Math.max(0, Math.floor(ms / 1000)))
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  const played = minutes === 0 ? `${rest} 秒` : rest === 0 ? `${minutes} 分钟` : `${minutes} 分 ${rest} 秒`
  return `已播 ${played}，共 ${spokenDuration(durationMs)}`
}

/** 封面帧时刻「0:03.2」（发帖抽屉的滑杆旁，精确到 0.1 秒） */
export function formatFrameTime(ms: number): string {
  const tenths = Math.max(0, Math.floor(ms / 100))
  const seconds = Math.floor(tenths / 10)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}.${tenths % 10}`
}

/** 焦点 → object-position（DATA §23.1：focalX*100% focalY*100%） */
export function focalPosition(focalX: number, focalY: number): string {
  return `${focalX * 100}% ${focalY * 100}%`
}

/** 卡片标题：正文第一个非空行 */
export function firstLine(text: string): string {
  return (
    text
      .split('\n')
      .map((line) => line.trim())
      .find(Boolean) ?? ''
  )
}

/** 文字封面上放什么字（DATA §22.3）：有标题用标题，没有用正文开头（连续空行并成一个换行） */
export function coverTextOf(post: Pick<PostView, 'title' | 'text'>): { source: 'title' | 'text'; text: string } {
  if (post.title) return { source: 'title', text: post.title }
  return { source: 'text', text: post.text.trim().replace(/\n\s*\n+/g, '\n') }
}

const WIDE_QUERY = '(min-width: 768px)'

/** 按宽度切换布局：<768 双列瀑布流，≥768 卡片网格 */
export function useWideLayout(): boolean {
  const subscribe = useCallback((onChange: () => void) => {
    const mq = window.matchMedia(WIDE_QUERY)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return useSyncExternalStore(subscribe, () => window.matchMedia(WIDE_QUERY).matches, () => false)
}

const DESKTOP_QUERY = '(min-width: 1024px)'

/** 电脑三栏（≥1024）：帖子详情的评论区放进右栏（DESIGN §8 评论区） */
export function useDesktopLayout(): boolean {
  const subscribe = useCallback((onChange: () => void) => {
    const mq = window.matchMedia(DESKTOP_QUERY)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return useSyncExternalStore(subscribe, () => window.matchMedia(DESKTOP_QUERY).matches, () => false)
}
