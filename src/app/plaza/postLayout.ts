import { useCallback, useSyncExternalStore } from 'react'
import type { PostImage } from '@/data'

/** 帖子详情的地址（DATA §20.5） */
export function postPath(postId: string): string {
  return `/plaza/${encodeURIComponent(postId)}`
}

/** 卡片封面的宽高比（宽 / 高）：按原图比例预留，极端比例收进 3:4–4:3（DATA §20.5） */
export function coverRatio(image: PostImage): number {
  return Math.min(4 / 3, Math.max(3 / 4, image.width / image.height))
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

