import type { DataStore, MemoryStorePrune, MemoryStoreSession } from '@/data'

/** 演示数据只能写进本机内存 store：需要 seed 写入与 prune 清理（DATA.md §7.3、§7.4） */
export type DemoStore = DataStore & MemoryStorePrune & Partial<MemoryStoreSession>

interface DemoEntry {
  visitorIds: string[]
  signalIds: string[]
  /** 前 nearCount 个访客属于近距离组（80m–3km） */
  nearCount: number
}

/** 每个 store 记下 src/demo 生成过的 id，清理只删这些，真实数据一律不动 */
const registry = new WeakMap<DemoStore, DemoEntry>()
/** clearDemoSignals 时要通知的监听者（演示伙伴据此取消未触发的动作） */
const clearListeners = new WeakMap<DemoStore, Set<() => void>>()

export function recordDemo(store: DemoStore, entry: DemoEntry): void {
  registry.set(store, entry)
}

/** 取出并忘掉登记；没有登记返回 null */
export function takeDemo(store: DemoStore): DemoEntry | null {
  const entry = registry.get(store) ?? null
  registry.delete(store)
  return entry
}

/** 已生成的演示访客 id；近距离组在前 */
export function demoVisitorIds(store: DemoStore): { near: string[]; all: string[] } {
  const entry = registry.get(store)
  if (!entry) return { near: [], all: [] }
  return { near: entry.visitorIds.slice(0, entry.nearCount), all: [...entry.visitorIds] }
}

export function onDemoCleared(store: DemoStore, listener: () => void): () => void {
  let listeners = clearListeners.get(store)
  if (!listeners) {
    listeners = new Set()
    clearListeners.set(store, listeners)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function notifyDemoCleared(store: DemoStore): void {
  for (const listener of [...(clearListeners.get(store) ?? [])]) listener()
}
