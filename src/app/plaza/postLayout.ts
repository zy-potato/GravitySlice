import { useCallback, useSyncExternalStore } from 'react'
import type { PostAspect, PostView } from '@/data'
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
