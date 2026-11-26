import { Suspense, type ReactNode } from 'react'
import { ChunkErrorBoundary } from '@/components/ChunkErrorBoundary'
import { useMountedOnce } from '@/components/lazyLoad'

/**
 * 按需加载的抽屉外壳（DATA §40.4、DESIGN §16.1）：第一次 open 之前不挂载、不下载分块；
 * 打开过就一直挂着（关闭动画照常、再开不重新加载）。分块还在路上时不画任何东西（抽屉本来就是后升起的），
 * 加载失败给一条可刷新的底部提示，不白屏、不连累页面。
 * children 里放懒组件元素：只创建元素不会触发下载，挂载时才会。
 */
export function LazySheet({ open, children }: { open: boolean; children: ReactNode }) {
  const mounted = useMountedOnce(open)
  if (!mounted) return null
  return (
    <ChunkErrorBoundary variant="sheet" active={open}>
      <Suspense fallback={null}>{children}</Suspense>
    </ChunkErrorBoundary>
  )
}
