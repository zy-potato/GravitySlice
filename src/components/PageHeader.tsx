import type { ReactNode, Ref } from 'react'

/**
 * 页面标题行：28px 标题 + 右侧可选操作，行高 44px，与电脑左栏品牌行、右栏首块顶边对齐（顶部 24px）。
 * h1 可接焦点（tabIndex=-1）：换页或从首屏进入时外壳把焦点交给它，读屏会念出页面名。
 */
export function PageHeader({
  title,
  titleRef,
  children,
}: {
  title: string
  titleRef?: Ref<HTMLHeadingElement>
  children?: ReactNode
}) {
  return (
    <header className="flex items-center justify-between gap-3 px-4 pt-4 pb-2 md:pt-6">
      <h1 ref={titleRef} tabIndex={-1} className="shrink-0 py-0.5 text-xl font-semibold outline-none">
        {title}
      </h1>
      {children}
    </header>
  )
}
