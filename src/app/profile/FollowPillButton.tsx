import { clsx as cx } from 'clsx'
import type { SocialRelation } from '@/data'

const press = 'transition-[transform,opacity,background-color,color] duration-press ease-soft active:scale-[0.97]'

/**
 * 列表与作者条中的中性关注胶囊按钮（DESIGN §11）：
 * - 未关注：高对比中性实底（bg-text text-bg），不铺满屏强调色，避免稀释全局主按钮；
 * - 已关注：次级填充（bg-subtle text-text-secondary），hover 转主文字色；
 * - 视觉 32 高，伪元素上下扩 6px 至 44px 触控热区；请求中置 aria-disabled/aria-busy，保持焦点。
 */
export function FollowPillButton({
  relation,
  busy = false,
  targetName,
  testId,
  className,
  onClick,
}: {
  relation: Pick<SocialRelation, 'isFollowing' | 'isFollower' | 'isMutual'> | null | undefined
  busy?: boolean
  targetName: string
  testId?: string
  className?: string
  onClick: () => void
}) {
  const isFollowing = relation?.isFollowing ?? false
  const isFollower = relation?.isFollower ?? false
  const isMutual = relation?.isMutual ?? false

  const label = isFollowing ? (isMutual ? '互相关注' : '已关注') : isFollower ? '回关' : '关注'
  const ariaLabel = isFollowing ? `取消关注${targetName}（当前${label}）` : `${label}${targetName}`

  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={isFollowing}
      aria-label={ariaLabel}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      onClick={() => {
        if (!busy) onClick()
      }}
      className={cx(
        'focus-ring relative inline-flex h-8 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-full px-4',
        'text-sm font-medium whitespace-nowrap select-none',
        "after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-['']",
        'aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:active:scale-100',
        press,
        isFollowing ? 'bg-subtle text-text-secondary hover:text-text' : 'bg-text text-bg',
        className,
      )}
    >
      {label}
    </button>
  )
}
