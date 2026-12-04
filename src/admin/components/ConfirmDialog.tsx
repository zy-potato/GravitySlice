import { useEffect, useId, useRef, type ReactNode } from 'react'
import { Button } from '@/components/Button'

export interface ConfirmDialogProps {
  open: boolean
  title: string
  description: ReactNode
  confirmLabel: string
  cancelLabel?: string
  danger?: boolean
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/**
 * 破坏性/管理写操作二次确认弹窗（DESIGN §1.3 / plan-v1.2-7 §1.1）：
 * 实底表面 + overlay 遮罩（禁用 backdrop-blur），初始焦点落在「取消」避免回车误触，支持 Esc 关闭。
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = '取消',
  danger = true,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const titleId = useId()
  const descId = useId()
  const cancelRef = useRef<HTMLButtonElement>(null)

  const onCancelRef = useRef(onCancel)
  const busyRef = useRef(busy)
  useEffect(() => {
    onCancelRef.current = onCancel
    busyRef.current = busy
  })

  // 打开时把焦点放到「取消」，关闭后还给打开前的元素；只跟 open 走——调用方每次渲染都传新的 onCancel，
  // 放进依赖会在父组件重渲染时把焦点反复拽回「取消」（V1.3-6b）
  useEffect(() => {
    if (!open) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    cancelRef.current?.focus()
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !busyRef.current) {
        event.preventDefault()
        onCancelRef.current()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      // 页面若已自行移动焦点（如处置后聚焦标题）就不抢；焦点随弹窗卸载掉回 body 时才还给触发按钮
      const lost = document.activeElement === null || document.activeElement === document.body
      if (lost && previous?.isConnected) previous.focus()
    }
  }, [open])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" data-testid="admin-confirm-dialog">
      <div
        aria-hidden
        className="fixed inset-0 bg-overlay"
        onClick={() => {
          if (!busy) onCancel()
        }}
      />
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className="relative z-10 w-full max-w-md rounded-card border border-line bg-surface p-5 state-in"
      >
        <h2 id={titleId} className="text-base font-semibold text-text">
          {title}
        </h2>
        <div id={descId} className="mt-2 space-y-1.5 text-sm text-text-secondary">
          {description}
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
          <Button
            ref={cancelRef}
            type="button"
            variant="secondary"
            disabled={busy}
            data-testid="admin-confirm-cancel"
            onClick={onCancel}
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={danger ? 'danger' : 'primary'}
            disabled={busy}
            aria-busy={busy || undefined}
            data-testid="admin-confirm-submit"
            onClick={onConfirm}
          >
            {busy ? '处理中…' : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}
