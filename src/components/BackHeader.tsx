import type { ReactNode } from 'react'
import { ChevronLeft } from 'lucide-react'
import { clsx as cx } from 'clsx'

const press = 'transition-transform duration-press ease-soft active:scale-[0.97]'

/**
 * 二级页的吸顶标题条（与「我的同感」「帖子详情」同一规格）：56 高、实底 + 底部分隔线，左侧 44 返回键，标题 17 半粗。
 * h1 可接焦点（tabIndex=-1），外壳换页时把焦点交给它。
 */
export function BackHeader({
  title,
  backLabel,
  onBack,
  backTestId,
  children,
}: {
  title: string
  backLabel: string
  onBack: () => void
  backTestId?: string
  /** 右侧可选操作 */
  children?: ReactNode
}) {
  return (
    <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-line bg-bg pr-4 pl-2">
      <button
        type="button"
        onClick={onBack}
        aria-label={backLabel}
        data-testid={backTestId}
        className={cx('focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text', press)}
      >
        <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
      </button>
      <h1 tabIndex={-1} className="min-w-0 flex-1 truncate text-base font-semibold outline-none">
        {title}
      </h1>
      {children}
    </header>
  )
}
