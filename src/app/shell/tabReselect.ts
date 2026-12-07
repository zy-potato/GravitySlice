import { useEffect, useLayoutEffect, useRef } from 'react'

/** 主导航四个一级分区键（用于「再点当前 Tab：滚远回顶、已在顶部则刷新」V1.4-3 F5） */
export type NavTabKey = 'nearby' | 'plaza' | 'messages' | 'me'

const listeners = new Map<NavTabKey, Set<() => void>>()

export function tabKeyForPath(to: string): NavTabKey | null {
  if (to === '/') return 'nearby'
  if (to === '/plaza') return 'plaza'
  if (to === '/messages') return 'messages'
  if (to === '/me') return 'me'
  return null
}

export function emitTabReselect(tab: NavTabKey): void {
  const set = listeners.get(tab)
  if (!set) return
  for (const listener of set) listener()
}

export function useTabReselect(tab: NavTabKey, handler: () => void): void {
  const latest = useRef(handler)
  useLayoutEffect(() => {
    latest.current = handler
  })
  useEffect(() => {
    let set = listeners.get(tab)
    if (!set) {
      set = new Set()
      listeners.set(tab, set)
    }
    const fn = () => latest.current()
    set.add(fn)
    return () => {
      set.delete(fn)
    }
  }, [tab])
}
