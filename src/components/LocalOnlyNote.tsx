import { CloudOff } from 'lucide-react'
import { clsx as cx } from 'clsx'

/**
 * 退回本机演示时的常驻说明（DATA §13.4，DESIGN §8）：不可关闭、不带操作，只陈述事实。
 * - strip：<1024 内容列最上方的整宽细条（subtle 底，13px 次级文字，一行），随页面滚走
 * - rail：电脑左栏「发起」按钮下方，无底色两行小字（「本机演示中」500 字重 + 后果），说的正是「发起」的后果
 * 文案「本机演示中，你发的信号别人看不到」两种样式一致（rail 的逗号换成换行）。
 */
export function LocalOnlyNote({ variant, className }: { variant: 'strip' | 'rail'; className?: string }) {
  const strip = variant === 'strip'
  return (
    <p
      role="status"
      data-testid={strip ? 'local-only-note' : 'local-only-note-rail'}
      className={cx(
        'flex gap-2 text-xs text-text-secondary',
        strip ? 'items-center justify-center bg-subtle px-4 py-2' : 'items-start px-3',
        className,
      )}
    >
      <CloudOff size={16} strokeWidth={1.5} className={cx('shrink-0', !strip && 'mt-0.5')} aria-hidden />
      {strip ? (
        <span className="min-w-0">本机演示中，你发的信号别人看不到</span>
      ) : (
        <span className="min-w-0">
          <span className="block font-medium text-text">本机演示中</span>
          <span className="sr-only">，</span>
          <span className="block">你发的信号别人看不到</span>
        </span>
      )}
    </p>
  )
}
