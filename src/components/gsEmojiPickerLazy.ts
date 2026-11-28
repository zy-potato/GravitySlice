import { lazy } from 'react'

/**
 * 面板单独成块：打开（或悬停 / 聚焦「表情」按钮时预取）才下载。动态 import 本身有模块缓存，预取与 lazy 共用同一次下载。
 * 不用 lazyWithPreload / ChunkErrorBoundary：它们在首包里，被本模块（多个懒页面共享的块）引用会被打包器拆成单独的共享块，首包各多 0.3KB 左右。
 */
const loadPicker = () => import('@/components/GsEmojiPicker')
export const GsEmojiPicker = lazy(() => loadPicker().then((m) => ({ default: m.GsEmojiPicker })))
export const preloadGsEmojiPicker = () => void loadPicker().catch(() => undefined)
