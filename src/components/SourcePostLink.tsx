import { ChevronRight, Images } from 'lucide-react'
import { Link } from 'react-router-dom'
import { clsx as cx } from 'clsx'

/**
 * 信号卡片上的「来自一篇帖子」（DATA §27.5，DESIGN §8）：信号带引用、原帖此刻对查看者可见时才出现，点了回原帖。
 * 一句话上方的一行上下文（同搭子标识那一行的位置与字号）：16px 广场图标 + 13px 次级色 + 14px chevron，hover 主文字色。
 * 只是卡片里一个独立的链接，卡片本身不可点、「想加入」等按钮不受影响；视觉 20 高，命中区用伪元素扩到 44 高、左右各多 8。
 * state.fromPlaza：详情页的返回键回到上一页（附近页），不跳到广场。
 */
export function SourcePostLink({ href, className }: { href: string; className?: string }) {
  return (
    <p className={cx('mb-1 flex', className)}>
      <Link
        to={href}
        state={{ fromPlaza: true }}
        data-testid="signal-source"
        aria-label="来自一篇帖子，去看原帖"
        className={cx(
          'focus-ring relative inline-flex min-w-0 items-center gap-1 rounded-[6px] text-xs text-text-secondary',
          "after:absolute after:-inset-x-2 after:-inset-y-3 after:content-['']",
          'transition-[color,transform] duration-press ease-soft hover:text-text active:scale-[0.97]',
        )}
      >
        <Images size={16} strokeWidth={1.5} className="shrink-0" aria-hidden />
        <span className="truncate">来自一篇帖子</span>
        <ChevronRight size={14} strokeWidth={1.5} className="-ml-0.5 shrink-0" aria-hidden />
      </Link>
    </p>
  )
}
