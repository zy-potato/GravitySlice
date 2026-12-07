import { memo, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Award, Check, Text as TextIcon } from 'lucide-react'
import { clsx as cx } from 'clsx'
import {
  COMMENT_TEXT_MAX,
  DataError,
  data,
  type NotificationView,
  type SocialRelation,
  type VisitorPublic,
} from '@/data'
import { ACHIEVEMENT_META } from '@/app/me/achievements'
import { notificationHref } from '@/app/messages/messagesHelpers'
import { persistComments } from '@/app/plaza/localPosts'
import { PostPicture } from '@/app/plaza/PostPicture'
import { userProfilePath } from '@/app/profile/profilePath'
import { FollowPillButton } from '@/app/profile/FollowPillButton'
import { Button } from '@/components/Button'
import { DemoBadge } from '@/components/DemoBadge'
import { formatActivityAgo, formatRecordTime } from '@/components/format'
import { SliceIcon } from '@/components/SliceIcon'
import { sliceMeta } from '@/components/slices'
import { useMinuteNow } from '@/components/useNow'
import { VisitorAvatar } from '@/components/VisitorAvatar'
import { gsEmojiToPlain } from '@/components/gsEmojiText'

const press = 'transition-transform duration-press ease-soft active:scale-[0.97]'

/** 行内小字操作（回复）：视觉 13px，命中区用伪元素扩到 44 高 */
const textAction = cx(
  'focus-ring relative z-10 cursor-pointer rounded-sm text-xs font-medium text-text-secondary hover:text-text',
  "after:absolute after:-inset-x-3 after:-inset-y-3 after:content-['']",
  press,
)

function Name({ children }: { children: ReactNode }) {
  return <span className="font-medium">{children}</span>
}

/** 发起人：1 人「A」；2 人「A、B」；3 人以上「A、B 等 5 人」（DATA §34.7） */
function Actors({ actors, count }: { actors: VisitorPublic[]; count: number }) {
  const [first, second] = actors
  if (!first) return <Name>有人</Name>
  if (count <= 1 || !second) return <Name>{first.name}</Name>
  return (
    <>
      <Name>{first.name}</Name>、<Name>{second.name}</Name>
      {count > 2 ? (
        <>
          {' '}等 <span className="tnum">{count}</span> 人
        </>
      ) : null}
    </>
  )
}

/** 一句话：谁 + 做了什么（读屏念的就是这一句，链接名也是它） */
function Sentence({ item }: { item: NotificationView }) {
  const who = <Actors actors={item.actors} count={item.actorCount} />
  switch (item.kind) {
    case 'follow':
      return <>{who} 关注了你</>
    case 'like':
      return <>{who} 同感了你的帖子</>
    case 'favorite':
      return <>{who} 收藏了你的帖子</>
    case 'comment':
      return <>{who} 评论了你的帖子</>
    case 'reply':
      return <>{who} 回复了你的评论</>
    case 'mention':
      return item.comment ? <>{who} 在评论里提到了你</> : <>{who} 在帖子里提到了你</>
    case 'achievement':
      // 成就（DATA §38.5）：不带人名、帖子与地点
      return (
        <>
          解锁成就「<Name>{item.achievement ? ACHIEVEMENT_META[item.achievement].name : '新成就'}</Name>」
        </>
      )
    case 'system':
      return (
        <>
          <Name>{item.system?.title ?? '系统通知'}</Name>
          {item.system?.body ? `：${item.system.body}` : ''}
        </>
      )
    case 'conversion':
      // 不显示是谁转的（DATA §34 前言 ④）
      return (
        <>
          有人把你的帖子转成了「<Name>{item.signal ? sliceMeta(item.signal.slice).name : '信号'}</Name>」信号
        </>
      )
  }
}

/** 左侧头像位（44×44）：点进第一位发起人的主页；聚合通知叠两枚；转信号没有发起人，放切片图标 */
function AvatarSlot({ item }: { item: NotificationView }) {
  if (item.kind === 'achievement' || item.kind === 'system') {
    const Icon = item.kind === 'achievement' && item.achievement ? ACHIEVEMENT_META[item.achievement].icon : Award
    return (
      <span
        aria-hidden
        data-testid={item.kind === 'system' ? 'notification-system-icon' : 'notification-achievement-icon'}
        className="relative z-10 flex size-11 shrink-0 items-center justify-center rounded-full bg-subtle text-text"
      >
        <Icon size={20} strokeWidth={1.5} />
      </span>
    )
  }
  if (item.kind === 'conversion') {
    return (
      <span
        aria-hidden
        className="relative z-10 flex size-11 shrink-0 items-center justify-center rounded-full bg-subtle"
      >
        {item.signal ? <SliceIcon slice={item.signal.slice} size={20} /> : null}
      </span>
    )
  }
  const [first, second] = item.actors
  if (!first) return <span aria-hidden className="size-11 shrink-0 rounded-full bg-subtle" />
  return (
    <Link
      to={userProfilePath(first)}
      aria-label={`${first.name}的主页`}
      data-testid="notification-avatar"
      className={cx('focus-ring relative z-10 block size-11 shrink-0 rounded-full', press)}
    >
      {second && item.actorCount > 1 ? (
        <>
          <VisitorAvatar
            seed={second.avatarSeed}
            avatarUrl={second.avatarUrl}
            size={32}
            className="absolute top-0 right-0 opacity-70"
          />
          <span className="absolute bottom-0 left-0 flex rounded-full ring-2 ring-surface">
            <VisitorAvatar seed={first.avatarSeed} avatarUrl={first.avatarUrl} size={32} />
          </span>
        </>
      ) : (
        <VisitorAvatar seed={first.avatarSeed} avatarUrl={first.avatarUrl} size={40} className="m-0.5" />
      )}
    </Link>
  )
}

/** 右侧帖子缩略图（44×44）：首图 / 视频封面，纯文字帖展示正文前 4 字替代通用图标（design M-1） */
function PostThumb({ item }: { item: NotificationView }) {
  const post = item.post
  if (!post) return null
  const snippet = [...gsEmojiToPlain(post.excerpt).replace(/[[\]]/g, '').trim()].slice(0, 4).join('')
  return (
    <span
      aria-hidden
      data-testid="notification-thumb"
      className={cx(
        'flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-card',
        post.cover ? 'bg-subtle' : snippet ? 'bg-paper text-text' : 'bg-paper text-text-secondary',
      )}
    >
      {post.cover ? (
        <PostPicture image={post.cover} alt="" />
      ) : snippet ? (
        <span className="px-1 text-center text-xs leading-4 font-medium text-text line-clamp-2 break-all">
          {snippet}
        </span>
      ) : (
        <TextIcon size={18} strokeWidth={1.5} />
      )}
    </span>
  )
}

function Time({ iso }: { iso: string }) {
  const now = useMinuteNow()
  return (
    <time dateTime={iso} title={formatRecordTime(iso, now)} className="tnum">
      {formatActivityAgo(iso, now)}
    </time>
  )
}

export interface NotificationRowProps {
  item: NotificationView
  visitorId: string
  /** 进页面时还是未读的：时间前一个 6px 主文字色圆点 +（读屏）「新」 */
  fresh: boolean
  /** 回关成功后把最新关系交回列表 */
  onRelation: (itemId: string, relation: SocialRelation) => void
  /** 回关 */
  onFollow: (item: NotificationView) => Promise<SocialRelation | null>
  /** 这次访问里已经在行内回复过（切筛选回来仍显示「已回复」） */
  replied: boolean
  onReplied: (itemId: string) => void
  /** 点进去（楼层直达等）之前：列表记下位置，返回时恢复（DATA §40.3） */
  onOpen?: (itemId: string) => void
  /** 虚拟列表里的位置（DATA §40.3）：下标、总数（读屏 aria-posinset / aria-setsize）与实测高度的 ref；全量渲染时不传。
   *  拆成基本类型，滚动时没换位置的行 memo 不失效 */
  virtualIndex?: number
  virtualSize?: number
  measureRef?: (node: Element | null) => void
}

/**
 * 一条互动通知（DATA §34.7，DESIGN §8 `NotificationRow`）：整行是一个链接（伸展到整行的 ::after），
 * 头像、回关、「回复」与行内输入框浮在它上面（z-10），各自可点、可 Tab。
 * 头像 44 → 一句话（15/22）→ 摘要（评论原文 15 主文字色；帖子摘要 13 次级色）→ 时间 ·「演示」·「回复」；右侧缩略图或回关。
 */
export const NotificationRow = memo(function NotificationRow({
  item,
  visitorId,
  fresh,
  onRelation,
  onFollow,
  replied,
  onReplied,
  onOpen,
  virtualIndex,
  virtualSize,
  measureRef,
}: NotificationRowProps) {
  const href = notificationHref(item)
  const replyable = (item.kind === 'comment' || item.kind === 'reply' || item.kind === 'mention') && item.comment !== null && item.post !== null
  const [replying, setReplying] = useState(false)
  const [followBusy, setFollowBusy] = useState(false)
  const replyButtonRef = useRef<HTMLButtonElement>(null)

  const replyTargetName = item.actors[0]?.name ?? ''
  const postExcerpt = gsEmojiToPlain(item.post?.excerpt ?? '')

  async function follow() {
    if (followBusy) return
    setFollowBusy(true)
    const relation = await onFollow(item)
    setFollowBusy(false)
    if (relation) onRelation(item.id, relation)
  }

  const relation = item.relation
  const following = relation?.isFollowing ?? false

  return (
    <li
      ref={measureRef}
      data-index={virtualIndex}
      aria-setsize={virtualSize}
      aria-posinset={virtualIndex === undefined ? undefined : virtualIndex + 1}
      data-testid="notification-row"
      data-kind={item.kind}
      data-notification-id={item.id}
      data-demo={item.isDemo}
      data-fresh={fresh || undefined}
      className="group/row relative flex gap-3 px-4 py-3"
    >
      <AvatarSlot item={item} />
      <div className="min-w-0 flex-1">
        <p className="text-sm break-words [overflow-wrap:anywhere]">
          {href ? (
            <Link
              to={href}
              state={item.kind === 'follow' || item.kind === 'achievement' ? undefined : { fromPlaza: true }}
              data-testid="notification-link"
              onClick={() => onOpen?.(item.id)}
              className={cx(
                'outline-none',
                // 整行可点：::after 铺满整行；按下时铺一层 subtle（半透明，压在字上也看得清）
                "after:absolute after:inset-0 after:content-[''] after:transition-[background-color] after:duration-press",
                'group-first/row:after:rounded-t-card group-last/row:after:rounded-b-card',
                'active:after:bg-subtle',
                'focus-visible:after:ring-2 focus-visible:after:ring-focus-ring focus-visible:after:ring-inset',
              )}
            >
              <Sentence item={item} />
            </Link>
          ) : (
            <Sentence item={item} />
          )}
        </p>

        {item.kind === 'comment' || item.kind === 'reply' || item.kind === 'mention' ? (
          <>
            {item.comment?.excerpt ? (
              <p
                data-testid="notification-excerpt"
                className="mt-0.5 line-clamp-2 text-sm break-words text-text [overflow-wrap:anywhere]"
              >
                {gsEmojiToPlain(item.comment.excerpt)}
              </p>
            ) : null}
            {item.kind === 'reply' && item.replyTarget?.excerpt ? (
              <p
                data-testid="notification-reply-target"
                className="mt-1.5 border-l-2 border-line-strong pl-2 text-xs break-words text-text-secondary line-clamp-1 [overflow-wrap:anywhere]"
              >
                <span className="sr-only">你的评论：</span>
                {gsEmojiToPlain(item.replyTarget.excerpt)}
              </p>
            ) : null}
          </>
        ) : item.kind !== 'follow' && postExcerpt ? (
          <p
            data-testid="notification-post-excerpt"
            className="mt-0.5 truncate text-xs text-text-secondary"
          >
            <span className="sr-only">帖子：</span>「{postExcerpt}」
          </p>
        ) : null}

        <div className="mt-1 flex min-h-5 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-secondary">
          {fresh ? (
            <span className="inline-flex items-center" data-testid="notification-fresh">
              <span aria-hidden className="size-1.5 rounded-full bg-text" />
              <span className="sr-only">新</span>
            </span>
          ) : null}
          <Time iso={item.updatedAt} />
          {item.kind === 'conversion' && item.signal ? (
            <span data-testid="notification-signal-status">
              {item.signal.status === 'active' ? '进行中' : '已结束'}
            </span>
          ) : null}
          {item.isDemo ? <DemoBadge quiet /> : null}
          {replyable && !replying && !replied ? (
            <button
              ref={replyButtonRef}
              type="button"
              data-testid="notification-reply"
              aria-label={`回复${replyTargetName}`}
              onClick={() => setReplying(true)}
              className={cx(textAction, 'ml-4')}
            >
              回复
            </button>
          ) : null}
          {replied ? (
            <span className="state-in ml-2 inline-flex items-center gap-1 text-text" data-testid="notification-replied">
              <Check size={14} strokeWidth={1.5} aria-hidden />
              已回复
            </span>
          ) : null}
        </div>

        {replyable && replying ? (
          <QuickReply
            visitorId={visitorId}
            postId={item.post!.id}
            replyToId={item.comment!.id}
            targetName={replyTargetName}
            onCancel={() => {
              setReplying(false)
              requestAnimationFrame(() => replyButtonRef.current?.focus())
            }}
            onSent={() => {
              setReplying(false)
              onReplied(item.id)
            }}
          />
        ) : null}
      </div>

      {item.kind === 'follow' ? (
        item.actors[0] ? (
          following ? (
            <span
              data-testid="notification-followed"
              className="relative z-10 inline-flex h-8 shrink-0 items-center self-center rounded-full bg-subtle px-4 text-sm font-medium text-text-secondary"
            >
              {relation?.isMutual ? '已互关' : '已关注'}
            </span>
          ) : (
            <FollowPillButton
              testId="notification-follow-back"
              relation={relation}
              busy={followBusy}
              targetName={item.actors[0].name}
              className="z-10 self-center"
              onClick={() => void follow()}
            />
          )
        ) : null
      ) : (
        <PostThumb item={item} />
      )}
    </li>
  )
})

/**
 * 行内快捷回复（DATA §34.7）：单行输入 + 发送，直接调 createComment（带 replyToId），沿用评论的全部校验、敏感词与频控。
 * 打开即聚焦；Esc 收起、焦点回「回复」；回车发送（输入法组字时不算）。发出后本人评论落盘（§26.2），行内显示「已回复」。
 */
function QuickReply({
  visitorId,
  postId,
  replyToId,
  targetName,
  onCancel,
  onSent,
}: {
  visitorId: string
  postId: string
  replyToId: string
  targetName: string
  onCancel: () => void
  onSent: () => void
}) {
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const errorId = useId()
  const blocked = sending || text.trim().length === 0

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true })
  }, [])

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (blocked) return
    setSending(true)
    setError(null)
    try {
      await data.createComment(visitorId, { postId, text, replyToId })
      void persistComments(visitorId)
      onSent()
    } catch (err) {
      if (err instanceof DataError && err.code === 'not_found') setError('这条评论已经看不到了，回复不了')
      else setError(err instanceof DataError ? err.reason : '没发出去，请稍后重试')
      setSending(false)
      inputRef.current?.focus({ preventScroll: true })
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape') {
      event.preventDefault()
      onCancel()
    }
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="fade-in relative z-10 mt-2"
      data-testid="notification-reply-form"
    >
      <div className="flex items-center gap-2">
        <input
          ref={inputRef}
          type="text"
          value={text}
          maxLength={COMMENT_TEXT_MAX}
          enterKeyHint="send"
          autoComplete="off"
          onChange={(event) => {
            setText(event.target.value)
            if (error) setError(null)
          }}
          onKeyDown={onKeyDown}
          aria-label={`回复${targetName}`}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          placeholder={`回复 ${targetName}`}
          data-testid="notification-reply-input"
          className={cx(
            'focus-ring h-11 min-w-0 flex-1 rounded-card bg-subtle px-3 text-base outline-none placeholder:text-text-secondary',
            'transition-[box-shadow] duration-micro',
            error && 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-text-secondary!',
          )}
        />
        <Button
          type="submit"
          variant={blocked && !sending ? 'secondary' : 'primary'}
          aria-disabled={blocked || undefined}
          aria-busy={sending || undefined}
          data-testid="notification-reply-send"
          onMouseDown={(event) => event.preventDefault()}
          className={cx(
            'px-4 aria-disabled:cursor-default aria-disabled:active:scale-100',
            sending ? 'opacity-40' : blocked && 'text-text-secondary',
          )}
        >
          发送
        </Button>
      </div>
      <div className="mt-1 flex items-start justify-between gap-3">
        <p id={errorId} role="alert" className="min-w-0 flex-1 text-xs text-danger text-pretty" data-testid="notification-reply-error">
          {error}
        </p>
        <button
          type="button"
          onClick={onCancel}
          className={cx(textAction, 'shrink-0')}
          data-testid="notification-reply-cancel"
        >
          收起
        </button>
      </div>
    </form>
  )
}
