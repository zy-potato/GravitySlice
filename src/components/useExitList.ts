import { useEffect, useRef, useState } from 'react'

export interface ExitEntry<T> {
  key: string
  item: T
  /** 已从数据里移除、正在淡出：渲染时加淡出样式，并对读屏与指针隐藏 */
  exiting: boolean
}

/**
 * 轻量的「退场保留」（替代首屏上的 motion AnimatePresence，DATA §40.4：首屏不带 motion）：
 * 条目从 items 里消失后，在原位置再留 exitMs 毫秒、标 exiting，由调用方用 CSS 淡出；到时再真正移除。
 * 新出现的条目直接出现（与原先 AnimatePresence initial={false}、无入场的写法一致）。exitMs = 0（减弱动效）时立即移除。
 */
export function useExitList<T>(items: readonly T[], keyOf: (item: T) => string, exitMs: number): ExitEntry<T>[] {
  const [entries, setEntries] = useState<ExitEntry<T>[]>(() =>
    items.map((item) => ({ key: keyOf(item), item, exiting: false })),
  )
  const [seenItems, setSeenItems] = useState(items)
  if (seenItems !== items) {
    setSeenItems(items)
    const nextKeys = new Set(items.map(keyOf))
    const merged: ExitEntry<T>[] = []
    const fresh = items.map((item) => ({ key: keyOf(item), item, exiting: false }))
    // 先按新顺序放现有条目；被移除的（仍在淡出窗口内）插回它在旧列表里的前一个条目之后
    let cursor = 0
    for (const prev of entries) {
      if (nextKeys.has(prev.key)) {
        const at = fresh.findIndex((entry) => entry.key === prev.key)
        while (cursor <= at) merged.push(fresh[cursor++]!)
      } else if (exitMs > 0) {
        merged.push({ ...prev, exiting: true })
      }
    }
    while (cursor < fresh.length) merged.push(fresh[cursor++]!)
    setEntries(merged)
  }

  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  useEffect(() => {
    const pending = timers.current
    for (const entry of entries) {
      if (!entry.exiting || pending.has(entry.key)) continue
      pending.set(
        entry.key,
        setTimeout(() => {
          pending.delete(entry.key)
          setEntries((prev) => prev.filter((candidate) => !(candidate.key === entry.key && candidate.exiting)))
        }, exitMs),
      )
    }
    // 退场中的条目又回来了：取消它的移除
    for (const [key, timer] of pending) {
      if (!entries.some((entry) => entry.key === key && entry.exiting)) {
        clearTimeout(timer)
        pending.delete(key)
      }
    }
  }, [entries, exitMs])
  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const timer of pending.values()) clearTimeout(timer)
      pending.clear()
    }
  }, [])
  return entries
}
