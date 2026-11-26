import { lazy, useState, type ComponentType } from 'react'

/**
 * 按需加载的组件（DATA §40.4、DESIGN §16）：`React.lazy` 外加一个 `preload()`，
 * 悬停 / 按下 / 聚焦触发器时先把分块拉下来，真正打开时多半已经在缓存里，不出现空等。
 * 同一个加载 promise 共用；失败后清掉，下次 preload 可以重试（`lazy` 自己缓存的失败交给 ChunkErrorBoundary「刷新重试」）。
 */
export type PreloadableComponent<P> = ComponentType<P> & { preload: () => Promise<unknown> }

export function lazyWithPreload<P>(loader: () => Promise<ComponentType<P>>): PreloadableComponent<P> {
  let pending: Promise<{ default: ComponentType<P> }> | null = null
  const load = () => {
    pending ??= loader().then(
      (component) => ({ default: component }),
      (error: unknown) => {
        pending = null
        throw error
      },
    )
    return pending
  }
  const Component = lazy(load) as unknown as PreloadableComponent<P>
  Component.preload = () => load().catch(() => undefined)
  return Component
}

/**
 * 抽屉类懒组件：第一次打开前不挂载（也就不下载分块）；打开过一次就一直挂着，
 * 关闭时 vaul 的退场动画照常播完，再开也不重新加载。
 */
export function useMountedOnce(open: boolean): boolean {
  const [mounted, setMounted] = useState(open)
  if (open && !mounted) setMounted(true)
  return mounted || open
}
