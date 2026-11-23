import { Component, type ReactNode } from 'react'
import { Button } from '@/components/Button'

interface ErrorBoundaryProps {
  children: ReactNode
}

interface ErrorBoundaryState {
  hasError: boolean
}

/**
 * 顶层渲染异常兜底：避免整页白屏，给出中性卡片与「刷新页面」入口。
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true }
  }

  render() {
    if (!this.state.hasError) return this.props.children

    return (
      <main className="flex min-h-dvh items-center justify-center bg-bg px-4 py-12 text-text">
        <div role="alert" className="w-full max-w-sm rounded-card bg-surface px-6 py-8 text-center">
          <h1 className="text-base font-medium text-balance">页面开小差了</h1>
          <p className="mt-2 text-sm text-text-secondary text-pretty">刷新一下就能恢复，刚才的记录不会丢。</p>
          <Button variant="secondary" className="mt-6 px-6" onClick={() => window.location.reload()}>
            刷新页面
          </Button>
        </div>
      </main>
    )
  }
}
