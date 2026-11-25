import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { clsx as cx } from 'clsx'
import type { UserSearchHit } from '@/data'
import { userProfilePath } from '@/app/profile/profilePath'
import { DemoBadge } from '@/components/DemoBadge'
import { RelationBadges } from '@/components/RelationBadges'
import { VisitorAvatar } from '@/components/VisitorAvatar'

/**
 * 用户搜索结果的一行（DATA §36.4、§37.4）：「我的 → 找人」与 `/search` 的用户栏共用。
 * 整行是去主页的链接：40 头像 + 昵称（互关 / 搭子 / 演示徽章）+ 一行引力号或简介 + 右箭头。
 * 放在 `divide-y` 的 `<ul>` 里；末行由调用方传 `roundedBottom`，键盘内描边焦点环的下两角不被卡片圆角切掉。
 */
export function UserHitRow({
  hit,
  testId,
  roundedTop = false,
  roundedBottom = false,
}: {
  hit: UserSearchHit
  testId: string
  roundedTop?: boolean
  roundedBottom?: boolean
}) {
  const subline = hit.user.sliceId
    ? hit.bio
      ? `${hit.user.sliceId} · ${hit.bio}`
      : `引力号：${hit.user.sliceId}`
    : hit.bio || (hit.user.isDemo ? '演示用户' : '游客身份')
  return (
    <li data-testid={testId} data-visitor-id={hit.user.id}>
      <Link
        to={userProfilePath(hit.user)}
        className={cx(
          'focus-ring-inset flex min-h-14 items-center gap-3 px-4 py-3 transition-[background-color,transform] duration-press ease-soft hover:bg-subtle active:scale-[0.99]',
          roundedTop && 'rounded-t-card',
          roundedBottom && 'rounded-b-card',
        )}
      >
        <VisitorAvatar seed={hit.user.avatarSeed} avatarUrl={hit.user.avatarUrl} size={40} />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
            <span className="max-w-full min-w-[3.5em] truncate text-sm font-medium text-text">{hit.user.name}</span>
            <RelationBadges isBuddy={hit.relation.isBuddy} isMutual={hit.relation.isMutual} />
            {hit.user.isDemo ? <DemoBadge quiet /> : null}
          </span>
          <span className={cx('mt-0.5 block truncate text-xs text-text-secondary', hit.user.sliceId && 'tnum')}>
            {subline}
          </span>
        </span>
        <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
      </Link>
    </li>
  )
}
