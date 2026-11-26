import { useState, type MouseEvent, type ReactNode, type Ref } from 'react'
import { Heart, MessageSquare, MoreHorizontal, Share, Star, type LucideIcon } from 'lucide-react'
import { clsx as cx } from 'clsx'

/**
 * 点亮时播一次的心形 / 星形（DESIGN §8 帖子操作条）：亮 = 实心主文字色，暗 = 描边次级色。
 * 只有从暗变亮那一下播 like-pop（0.8 → 1.12 → 1，260ms）；取消、首次渲染不播；减弱动效下不播（motion-safe）。
 * 换 key 让 span 重新挂上，动画从头再播一次。
 */
export function MarkIcon({ icon: Icon, lit, size }: { icon: LucideIcon; lit: boolean; size: 16 | 20 }) {
  const [prev, setPrev] = useState(lit)
  const [pops, setPops] = useState(0)
  if (prev !== lit) {
    setPrev(lit)
    if (lit) setPops((n) => n + 1)
  }
  return (
    <span key={pops} aria-hidden className={cx('inline-flex shrink-0', pops > 0 && lit && 'motion-safe:like-pop')}>
      <Icon size={size} strokeWidth={1.5} fill={lit ? 'currentColor' : 'none'} />
    </span>
  )
}

const press = 'transition-[transform,color] duration-press ease-soft active:scale-[0.97]'

/** 同感的读屏名：「同感」或「同感，12 人」；是否点过由 aria-pressed 表达 */
function likeName(count: number) {
  return count > 0 ? `同感，${count} 人` : '同感'
}

/**
 * 卡片上的同感（DATA §25.3）：盖在卡片底行右端的独立按钮（卡片本身是链接，按钮不能嵌在里面）。
 * 视觉只有 16px 心形 + 数量，命中区 44 高、向左多留 8px，没有数量时也至少 44 宽（内容靠右，心形不挪）；位置与卡片底行对齐，由 PostCard 定。
 */
export function CardLikeButton({
  liked,
  count,
  onToggle,
  className,
}: {
  liked: boolean
  count: number
  onToggle: () => void
  className?: string
}) {
  return (
    <button
      type="button"
      aria-pressed={liked}
      aria-label={likeName(count)}
      data-testid="post-card-like"
      onClick={onToggle}
      className={cx(
        'focus-ring flex h-11 min-w-11 cursor-pointer items-center justify-end gap-1 rounded-card pr-3 pl-2 text-xs',
        liked ? 'text-text' : 'text-text-secondary',
        press,
        className,
      )}
    >
      <MarkIcon icon={Heart} lit={liked} size={16} />
      {count > 0 ? (
        <span aria-hidden className="tnum" data-testid="post-likes">
          {count}
        </span>
      ) : null}
    </button>
  )
}

function ActionButton({
  icon,
  lit,
  pressed,
  label,
  visible,
  testId,
  onClick,
  buttonRef,
}: {
  icon: LucideIcon
  lit: boolean
  pressed?: boolean
  /** 读屏名 */
  label: string
  /** 看得见的字 */
  visible: ReactNode
  testId: string
  onClick: (event: MouseEvent<HTMLButtonElement>) => void
  buttonRef?: Ref<HTMLButtonElement>
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={label}
      data-testid={testId}
      onClick={onClick}
      ref={buttonRef}
      className={cx(
        // 手机 5 个按钮放一行：左右 8（容器也是 8，第一个图标仍与正文对齐 16）；≥640 左右 12
        'focus-ring flex h-11 min-w-11 cursor-pointer items-center justify-center gap-1.5 rounded-card px-2 text-sm sm:px-3',
        // 点亮只换颜色不换字重：字宽不变，按钮不跳
        lit ? 'text-text' : 'text-text-secondary hover:text-text',
        press,
      )}
    >
      <MarkIcon icon={icon} lit={lit} size={20} />
      <span aria-hidden>{visible}</span>
    </button>
  )
}

export interface PostActionBarProps {
  liked: boolean
  likeCount: number
  favorited: boolean
  onLike: () => void
  onFavorite: () => void
  onShare: () => void
  /** 评论数（DATA §26.1 commentCount）与「评论」按钮：点了去评论区并聚焦输入框（DATA §26.3） */
  commentCount: number
  /** 拿到按钮本身：Esc 收起输入区时焦点还给它 */
  onComment: (event: MouseEvent<HTMLButtonElement>) => void
  /** 不传 = 没有「更多」（自己的帖子：举报、拉黑都不适用，删除在元信息下方） */
  onMore?: () => void
  /** 分享按钮：手动复制框关掉后把焦点还给它 */
  shareRef?: Ref<HTMLButtonElement>
  /** 「更多」按钮：编辑抽屉关上后焦点兜底用 */
  moreRef?: Ref<HTMLButtonElement>
  className?: string
  /** 放在按钮行上方的内容（复制不了时给出的地址） */
  children?: ReactNode
  /** 有值时换掉按钮行（<1024 写评论时，输入区占操作条的位置，DESIGN §8 评论区） */
  composer?: ReactNode
}

/**
 * 帖子操作条（DATA §25.3、§26.3，DESIGN §8）：同感（带数量）· 收藏 · 评论（带数量）· 分享，「更多」靠右。
 * 全部中性色：点过的是实心图形 + 主文字色，没点过是描边 + 次级色；不用强调色、不用红心。
 * 只管外观，数据接线在 PostDetailPage；/design 页也直接用它。
 */
export function PostActionBar({
  liked,
  likeCount,
  favorited,
  onLike,
  onFavorite,
  onShare,
  commentCount,
  onComment,
  onMore,
  shareRef,
  moreRef,
  className,
  children,
  composer,
}: PostActionBarProps) {
  return (
    <div className={className} data-testid="post-actions" data-composing={composer ? true : undefined}>
      {children}
      {composer ?? (
      <div role="group" aria-label="帖子操作" className="flex items-center">
        <ActionButton
          icon={Heart}
          lit={liked}
          pressed={liked}
          label={likeName(likeCount)}
          // 至少两个字宽：0 →「同感」、1 →「1」来回切时，后面的收藏、分享不跟着挪
          visible={<span className="inline-block min-w-[2em] text-left tnum">{likeCount > 0 ? likeCount : '同感'}</span>}
          testId="post-like"
          onClick={onLike}
        />
        <ActionButton
          icon={Star}
          lit={favorited}
          pressed={favorited}
          label="收藏"
          visible="收藏"
          testId="post-favorite"
          onClick={onFavorite}
        />
        <ActionButton
          icon={MessageSquare}
          lit={false}
          label={commentCount > 0 ? `评论，${commentCount} 条` : '评论'}
          // 同同感：至少两个字宽，「评论」↔ 数字来回切时后面的按钮不挪
          visible={<span className="inline-block min-w-[2em] text-left tnum">{commentCount > 0 ? commentCount : '评论'}</span>}
          testId="post-comment"
          onClick={onComment}
        />
        <ActionButton icon={Share} lit={false} label="分享" visible="分享" testId="post-share" onClick={onShare} buttonRef={shareRef} />
        {onMore ? (
          <button
            ref={moreRef}
            type="button"
            aria-label="更多"
            aria-haspopup="dialog"
            data-testid="post-more"
            onClick={onMore}
            className={cx(
              'focus-ring ml-auto flex size-11 cursor-pointer items-center justify-center rounded-card text-text-secondary hover:text-text',
              press,
            )}
          >
            <MoreHorizontal size={20} strokeWidth={1.5} aria-hidden />
          </button>
        ) : null}
      </div>
      )}
    </div>
  )
}
