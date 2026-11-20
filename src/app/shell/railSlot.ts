import { useSyncExternalStore } from 'react'

/**
 * 电脑右栏的「插槽」（≥1024，DESIGN §4）：帖子详情时右栏不放位置与玩法，换成一个空的容器 div（不设地标，评论区 section 自己是有名字的区域），
 * 由详情页把评论区 portal 进来。右栏挂上、卸下时更新，详情页订阅它。
 */
let slot: HTMLElement | null = null
const listeners = new Set<() => void>()

export function setRailSlot(el: HTMLElement | null) {
  if (slot === el) return
  slot = el
  listeners.forEach((l) => l())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useRailSlot(): HTMLElement | null {
  return useSyncExternalStore(
    subscribe,
    () => slot,
    () => null,
  )
}

/** 帖子详情的路径：右栏换成评论区 */
export const POST_DETAIL_PATH = /^\/plaza\/[^/]+\/?$/
