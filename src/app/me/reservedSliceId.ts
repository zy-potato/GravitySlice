import { useSyncExternalStore } from 'react'

/**
 * 管理员在「设置 → 预留靓号分配」里选好、等升级时绑定的引力号（仅 local）。
 * 「我的」名片卡的升级引导与「设置」的升级入口都要读它，二者在不同路由，放在这里共享；只在内存，刷新即清。
 */
let pending: string | null = null
const listeners = new Set<() => void>()

export function setPendingReservedSliceId(next: string | null) {
  pending = next
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function usePendingReservedSliceId(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => pending,
    () => null,
  )
}
