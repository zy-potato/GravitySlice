import { Component, type ReactNode } from 'react'
import { CloudOff } from 'lucide-react'
import { Button } from '@/components/Button'

interface ChunkErrorBoundaryProps {
  children: ReactNode
  /**
   * page：页面区（外壳与导航保留），卡片 +「刷新重试」；
   * sheet：按需加载的抽屉，不占位（抽屉本来就盖在页面上），只在页面底部给一条可刷新的提示。
   * inline：页面里的一块按需内容（如附近页置顶卡片），只把这一块换成一行可刷新的提示。
   */
  variant?: 'page' | 'sheet' | 'inline'
  /** 换了这个值就清掉错误（换页时传 pathname），其余情况保持错误态，避免反复抛 */
  resetKey?: string
  /** inline：降级提示里说是哪一块（如「我发起的信号」），缺省「这一块」 */
  label?: string
  /** sheet：抽屉已经关上时不再显示失败提示（失败后再次打开仍会显示提示，刷新才能恢复） */
  active?: boolean
}

interface ChunkErrorBoundaryState {
  failed: boolean
  isChunkError: boolean
  key: string | undefined
}

function isChunkLoadError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  if (error.name === 'ChunkLoadError') return true
  return /dynamically imported module|importing a module script|failed to fetch/i.test(error.message)
}

/**
 * 懒加载分块与页面渲染异常的就近兜底（DATA §40.4）：部署后旧分块已删、网络中断或运行时异常，不让整页白屏。
 * 「刷新重试」整页刷新：React.lazy 会缓存失败结果，只有刷新才能拿到新的入口与分块。
 */
export class ChunkErrorBoundary extends Component<ChunkErrorBoundaryProps, ChunkErrorBoundaryState> {
  state: ChunkErrorBoundaryState = { failed: false, isChunkError: false, key: this.props.resetKey }

  static getDerivedStateFromError(error: unknown): Partial<ChunkErrorBoundaryState> {
    return { failed: true, isChunkError: isChunkLoadError(error) }
  }

  static getDerivedStateFromProps(
    props: ChunkErrorBoundaryProps,
    state: ChunkErrorBoundaryState,
  ): Partial<ChunkErrorBoundaryState> | null {
    if (props.resetKey === state.key) return null
    return { failed: false, isChunkError: false, key: props.resetKey }
  }

  render() {
    if (!this.state.failed) return this.props.children
    if (this.props.variant === 'inline') {
      return (
        <div role="alert" data-testid="chunk-error-inline" className="flex min-h-14 items-center gap-3 rounded-card bg-surface py-2 pr-2 pl-4">
          <CloudOff size={18} strokeWidth={1.5} aria-hidden className="shrink-0 text-text-secondary" />
          <p className="min-w-0 flex-1 text-sm text-pretty">{this.props.label ?? '这一块'}没加载出来</p>
          <Button variant="secondary" className="px-4" onClick={() => window.location.reload()}>
            刷新重试
          </Button>
        </div>
      )
    }
    if (this.props.variant === 'sheet') {
      if (this.props.active === false) return null
      return (
        <div
          role="alert"
          data-testid="chunk-error-sheet"
          className="fixed inset-x-4 bottom-[calc(env(safe-area-inset-bottom)+var(--site-badge-reserve)+16px)] z-50 mx-auto flex max-w-[448px] items-center gap-3 rounded-card border border-line bg-surface py-2 pr-2 pl-4 shadow-float"
        >
          <CloudOff size={18} strokeWidth={1.5} aria-hidden className="shrink-0 text-text-secondary" />
          <p className="min-w-0 flex-1 text-sm text-pretty">没加载出来，刷新后再试</p>
          <Button variant="secondary" className="px-4" onClick={() => window.location.reload()}>
            刷新重试
          </Button>
        </div>
      )
    }
    return (
      <div role="alert" data-testid="chunk-error" className="px-4 pt-6 md:pt-10">
        <div className="flex flex-col items-center rounded-card bg-surface px-6 py-10 text-center">
          <CloudOff size={24} strokeWidth={1.5} aria-hidden className="text-text-secondary" />
          <h1 tabIndex={-1} className="mt-3 text-base font-medium outline-none">
            这一页没加载出来
          </h1>
          <p className="mt-1 text-sm text-text-secondary text-pretty">
            {this.state.isChunkError ? '可能是网络不稳，或应用刚更新过。' : '页面遇到一点小状况，刷新即可恢复。'}
          </p>
          <Button variant="secondary" className="mt-6 px-6" onClick={() => window.location.reload()}>
            刷新重试
          </Button>
        </div>
      </div>
    )
  }
}
