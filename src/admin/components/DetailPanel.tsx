import { useEffect, type ReactNode } from 'react'
import { X } from 'lucide-react'

export interface DetailPanelProps {
  open: boolean
  title: string
  testId?: string
  onClose: () => void
  children: ReactNode
}

/**
 * 响应式详情面板（plan-v1.2-7 §1.2）：
 * ≥1024px 右侧固定 480px <aside>；<1024px 底部实底抽屉（20px 顶圆角 + overlay 遮罩，零毛玻璃）。
 */
export function DetailPanel({ open, title, testId, onClose, children }: DetailPanelProps) {
  useEffect(() => {
    if (!open) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open) return null

  return (
    <>
      <div
        aria-hidden
        className="fixed inset-0 z-30 bg-overlay lg:hidden"
        onClick={onClose}
      />
      <aside
        aria-label={title}
        data-testid={testId}
        className="fixed inset-x-0 bottom-0 z-40 flex max-h-[88dvh] flex-col rounded-t-sheet border-t border-line bg-surface lg:sticky lg:top-0 lg:z-auto lg:h-dvh lg:max-h-none lg:w-[480px] lg:shrink-0 lg:rounded-none lg:border-t-0 lg:border-l"
      >
        <div aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong lg:hidden" />
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-line px-4">
          <h2 className="truncate text-base font-semibold text-text">{title}</h2>
          <button
            type="button"
            aria-label="关闭详情面板"
            data-testid="detail-panel-close"
            onClick={onClose}
            className="focus-ring inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text-secondary hover:bg-subtle hover:text-text"
          >
            <X size={20} strokeWidth={1.5} aria-hidden />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
      </aside>
    </>
  )
}
