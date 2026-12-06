import type { ReactNode, Ref } from 'react'

/**
 * 后台各页统一页头（V1.3-6b 第④批）：h1 手机 22 / 电脑 28、600 字重，下方 13px 次级说明；右侧放区间切换、刷新等页级操作。
 * 传 headingRef 的页面（切模块后把焦点移到标题）h1 带 tabIndex=-1，其余不进入焦点序列。
 */
export function AdminPageHeader({
  title,
  description,
  actions,
  headingRef,
}: {
  title: string
  description?: ReactNode
  actions?: ReactNode
  headingRef?: Ref<HTMLHeadingElement>
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        <h1
          ref={headingRef}
          tabIndex={headingRef ? -1 : undefined}
          className="text-lg font-semibold tracking-tight outline-none lg:text-xl"
        >
          {title}
        </h1>
        {description ? <p className="mt-1 text-xs text-text-secondary">{description}</p> : null}
      </div>
      {actions ? <div className="ml-auto flex shrink-0 items-stretch gap-2">{actions}</div> : null}
    </header>
  )
}

/** 页级刷新键：方形图标按钮，高度跟随同排的区间切换（items-stretch），最小 44 */
export function AdminRefreshButton({
  onClick,
  busy,
  label,
  testId,
  icon,
}: {
  onClick: () => void
  busy: boolean
  label: string
  testId?: string
  icon: ReactNode
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      disabled={busy}
      aria-label={label}
      className="focus-ring inline-flex aspect-square min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-card border border-line bg-surface text-text-secondary transition-colors duration-micro hover:bg-subtle hover:text-text disabled:cursor-default disabled:opacity-50"
    >
      {icon}
    </button>
  )
}
