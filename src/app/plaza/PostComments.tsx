import { memo, useEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { CloudOff, MessageSquare, MoreHorizontal } from 'lucide-react'
import { clsx as cx } from 'clsx'
import type { CommentView } from '@/data'
import {
  COMMENTS_TITLE_ID,
  canExpand,
  commentDomId,
  remainingOf,
  type CommentsController,
  type ThreadState,
} from '@/app/plaza/useComments'
import { Button } from '@/components/Button'
import { DemoBadge, QuietTag } from '@/components/DemoBadge'
import { formatActivityAgo, formatRecordTime } from '@/components/format'
import { useMinuteNow } from '@/components/useNow'
import { VisitorAvatar } from '@/components/VisitorAvatar'


const press = 'transition-transform duration-press ease-soft active:scale-[0.97]'

/** 行内的小字操作（回复、删除）：视觉 13px 字，命中区用伪元素扩到 44 高、左右各多 12 */
const textAction = cx(
  'focus-ring relative cursor-pointer rounded-sm text-xs font-medium text-text-secondary hover:text-text',
  "after:absolute after:-inset-x-3 after:-inset-y-3 after:content-['']",
  press,
)

/** 确认删除那一行的两个按钮：视觉 32 高胶囊（同 InlineButton），命中区上下扩到 44 */
const pill = cx(
  'focus-ring relative inline-flex h-8 min-w-11 cursor-pointer items-center justify-center rounded-full px-4 text-sm font-medium',
  "after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-['']",
  press,
)

export interface CommentHandlers {
  onReply: (comment: CommentView) => void
  onDelete: (comment: CommentView) => Promise<boolean>
  onMore: (comment: CommentView) => void
}

/** 相对时间：分钟级时钟，一屏上百条也只有一个 30 秒的定时器 */
function CommentTime({ iso }: { iso: string }) {
  const now = useMinuteNow()
  return (
    <time dateTime={iso} title={formatRecordTime(iso, now)} className="tnum">
      {formatActivityAgo(iso, now)}
    </time>
  )
}

/**
 * 一条评论（一级或回复，DESIGN §8 评论区）：头像 → 代号（13/500 次级色，长了截断）+「我」或「作者」+「演示」（都是 quiet 小标）→ 正文 15/22（任何长串都折行）→
 * 时间 ·「回复」·「删除」（自己的）或「更多」（别人的）。删除就地二次确认，一级评论有回复时写明会一起删。
 */
function CommentRow({
  comment,
  reply,
  replyCount = 0,
  handlers,
  fresh,
  postAuthorId,
}: {
  comment: CommentView
  reply: boolean
  replyCount?: number
  handlers: CommentHandlers
  /** 帖子作者：他的评论与回复带「作者」小标（前端比较，不改契约） */
  postAuthorId: string
  /** 刚发出的那一条：挂上时淡入（state-in）；加载更多、展开出来的不播，免得一屏一起动 */
  fresh: boolean
}) {
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const deleteRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (confirming) cancelRef.current?.focus({ preventScroll: true })
  }, [confirming])

  async function confirmDelete() {
    if (deleting) return
    setDeleting(true)
    const ok = await handlers.onDelete(comment)
    // 删掉了这一行就不在了；没删掉回到确认前
    if (!ok) setDeleting(false)
  }

  const Row = reply ? 'li' : 'div'
  // 自己的标「我」（自己的帖子下也只标「我」，不再叠「作者」）；帖子作者的标「作者」
  const tag = comment.isMine ? '我' : comment.author.id === postAuthorId ? '作者' : null
  return (
    <Row
      id={commentDomId(comment.id)}
      tabIndex={-1}
      data-testid={reply ? 'comment-reply' : 'comment'}
      data-comment-id={comment.id}
      data-demo={comment.isDemo}
      data-mine={comment.isMine}
      className={cx(
        // 左右各让出 8：键盘焦点的内描边不贴着头像与行尾「更多」，内容位置不变
        'focus-ring-inset -mx-2 flex rounded-card px-2 outline-none',
        fresh && 'state-in',
        // 滚到可见时让开吸顶页头（56）与贴底的输入区
        'scroll-mt-16 scroll-mb-24',
        reply ? 'gap-2 py-2' : 'gap-3 py-3',
      )}
    >
      <VisitorAvatar seed={comment.author.avatarSeed} size={reply ? 20 : 32} />
      <div className="min-w-0 flex-1">
        <p className={cx('flex min-w-0 items-center gap-2 text-xs text-text-secondary', reply && 'min-h-5')}>
          <span className="min-w-0 truncate font-medium">{comment.author.name}</span>
          {tag ? (
            <QuietTag testId={comment.isMine ? 'comment-tag-mine' : 'comment-tag-author'}>
              <span className="sr-only">（</span>
              {tag}
              <span className="sr-only">）</span>
            </QuietTag>
          ) : null}
          {comment.isDemo ? <DemoBadge quiet /> : null}
          <span className="sr-only">：</span>
        </p>
        <p className="mt-0.5 text-sm break-words [overflow-wrap:anywhere]" data-testid="comment-text">
          {comment.replyTo ? (
            <span className="text-text-secondary" data-testid="comment-reply-to">
              回复 <span className="font-medium">{comment.replyTo.name}</span>：
            </span>
          ) : null}
          {comment.text}
        </p>
        {confirming ? (
          <div className="state-in mt-2 rounded-card bg-subtle px-3 py-2" data-testid="comment-delete-confirm-row">
            <p className="text-xs text-text-secondary text-pretty">
              {!reply && replyCount > 0
                ? `删除这条评论？它下面的 ${replyCount} 条回复也会一起删掉。`
                : '删除这条评论？删了找不回来。'}
            </p>
            <div className="mt-1 flex justify-end gap-2">
              <button
                ref={cancelRef}
                type="button"
                className={cx(pill, 'text-text-secondary hover:text-text')}
                onClick={() => {
                  setConfirming(false)
                  requestAnimationFrame(() => deleteRef.current?.focus())
                }}
              >
                先不
              </button>
              <button
                type="button"
                className={cx(pill, 'bg-danger text-on-danger aria-disabled:cursor-default aria-disabled:opacity-40')}
                data-testid="comment-delete-confirm"
                aria-disabled={deleting || undefined}
                onClick={() => void confirmDelete()}
              >
                {deleting ? '正在删除…' : '确定删除'}
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-1 flex min-h-5 items-center gap-6 text-xs text-text-secondary">
            <CommentTime iso={comment.createdAt} />
            <button
              type="button"
              className={textAction}
              aria-label={`回复${comment.author.name}`}
              data-testid="comment-reply-button"
              onClick={() => handlers.onReply(comment)}
            >
              回复
            </button>
            {comment.isMine ? (
              <button
                ref={deleteRef}
                type="button"
                className={textAction}
                aria-label="删除这条评论"
                data-testid="comment-delete"
                onClick={() => setConfirming(true)}
              >
                删除
              </button>
            ) : (
              <button
                type="button"
                aria-label={`更多：${comment.author.name}的评论`}
                aria-haspopup="dialog"
                data-testid="comment-more"
                onClick={() => handlers.onMore(comment)}
                className={cx(
                  'focus-ring relative ml-auto flex size-5 cursor-pointer items-center justify-center rounded-sm text-text-secondary hover:text-text',
                  "after:absolute after:-inset-3 after:content-['']",
                  press,
                )}
              >
                <MoreHorizontal size={18} strokeWidth={1.5} aria-hidden />
              </button>
            )}
          </div>
        )}
      </div>
    </Row>
  )
}

/** 一组：一级评论 + 回复（缩进到正文那一列）+「展开其余 N 条回复」。memo：输入框打字时一百多组不跟着重渲染 */
const ThreadItem = memo(function ThreadItem({
  thread,
  handlers,
  onExpand,
  freshId,
  postAuthorId,
}: {
  thread: ThreadState
  handlers: CommentHandlers
  onExpand: (topId: string) => void
  freshId: string | null
  postAuthorId: string
}) {
  const replies = [...thread.replies, ...thread.added]
  const remaining = remainingOf(thread)
  const expandable = canExpand(thread)
  return (
    <li data-testid="comment-thread" data-comment-id={thread.comment.id} data-reply-count={thread.replyCount}>
      <CommentRow
        comment={thread.comment}
        reply={false}
        replyCount={thread.replyCount}
        handlers={handlers}
        fresh={thread.comment.id === freshId}
        postAuthorId={postAuthorId}
      />
      {replies.length > 0 || expandable ? (
        <div className="pl-11">
          {replies.length > 0 ? (
            <ul aria-label={`${thread.comment.author.name}的评论下的回复`} data-testid="comment-replies">
              {replies.map((reply) => (
                <CommentRow
                  key={reply.id}
                  comment={reply}
                  reply
                  handlers={handlers}
                  fresh={reply.id === freshId}
                  postAuthorId={postAuthorId}
                />
              ))}
            </ul>
          ) : null}
          {expandable ? (
            <button
              type="button"
              data-testid="comment-expand"
              aria-busy={thread.repliesState === 'loading' || undefined}
              aria-disabled={thread.repliesState === 'loading' || undefined}
              onClick={() => onExpand(thread.comment.id)}
              className={cx(
                'focus-ring -ml-1 flex h-11 cursor-pointer items-center gap-2 rounded-card px-1 text-xs font-medium',
                thread.repliesState === 'error' ? 'text-text' : 'text-text-secondary hover:text-text',
                'aria-disabled:cursor-default',
                press,
              )}
            >
              <span aria-hidden className="h-px w-6 bg-line-strong" />
              <span className="tnum">
                {thread.repliesState === 'loading'
                  ? '正在展开…'
                  : thread.repliesState === 'error'
                    ? '回复没展开，点这里重试'
                    : `展开其余 ${remaining} 条回复`}
              </span>
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  )
})

function CommentsSkeleton() {
  return (
    <div role="status" aria-label="正在加载评论" className="animate-pulse" data-testid="comments-skeleton">
      {[0.8, 0.55, 0.7].map((width, i) => (
        <div key={i} className="flex gap-3 py-3">
          <span className="size-8 shrink-0 rounded-full bg-subtle" />
          <div className="flex flex-1 flex-col gap-2 pt-1">
            <span className="h-3 w-16 rounded-full bg-subtle" />
            <span className="h-3.5 rounded-full bg-subtle" style={{ width: `${width * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  )
}

export interface PostCommentsProps {
  layout: 'inline' | 'rail'
  count: number
  comments: CommentsController
  handlers: CommentHandlers
  onExpand: (topId: string) => void
  onLoadMore: () => void
  /** 读屏播报：新发出、删掉、出错 */
  announcement: string
  /** 刚发出的那一条的 id（只有它播入场） */
  freshId: string | null
  /** inline：区头下一行「说点什么」入口（点了在底部打开输入区）；rail：不用 */
  entry?: ReactNode
  /** rail：右栏底部常驻的输入区 */
  composer?: ReactNode
  /** 区头：「评论」按钮、删除与举报之后焦点交给它 */
  headingRef?: Ref<HTMLHeadingElement>
  /** rail：列表滚动容器（新发的评论滚进可见区用） */
  listRef?: Ref<HTMLDivElement>
  /** 帖子作者的访客 id：评论里标「作者」 */
  postAuthorId: string
  /** rail：区头右侧只对键盘可见的「写评论」，直接跳到底部输入框（不用 Tab 过整个列表） */
  onSkipToComposer?: () => void
}

/**
 * 帖子评论区（DATA §26.3，DESIGN §8 评论区）。
 * inline（<1024）：正文与元信息之后，区头「评论 N」→ 入口 → 列表 → 加载更多；输入区在底部操作条的位置（由详情页换上）。
 * rail（≥1024）：整个右栏，区头与中栏页头同高（56，下 1px 线对齐），列表单独滚动，输入区贴在右栏底部，与中栏操作条同高。
 */
export function PostComments({
  layout,
  count,
  comments,
  handlers,
  onExpand,
  onLoadMore,
  announcement,
  freshId,
  entry,
  composer,
  headingRef,
  listRef,
  postAuthorId,
  onSkipToComposer,
}: PostCommentsProps) {
  const rail = layout === 'rail'
  const { status, threads } = comments

  const heading = (
    <h2
      ref={headingRef}
      id={COMMENTS_TITLE_ID}
      tabIndex={-1}
      data-testid="comments-title"
      className="flex items-baseline gap-2 text-base font-semibold outline-none"
    >
      评论
      <span className="text-sm font-normal text-text-secondary tnum" data-testid="comments-total">
        {count > 0 ? count : ''}
        <span className="sr-only">{count > 0 ? ' 条' : '，还没有'}</span>
      </span>
    </h2>
  )

  const body =
    status === 'loading' ? (
      <CommentsSkeleton />
    ) : status === 'error' ? (
      <div className="flex flex-col items-center gap-1 py-8 text-center" data-testid="comments-error">
        <CloudOff size={20} strokeWidth={1.5} className="text-text-secondary" aria-hidden />
        <p className="mt-1 text-sm font-medium">评论没加载出来</p>
        <p className="text-xs text-text-secondary text-pretty">{comments.errorReason}</p>
        <Button variant="secondary" className="mt-2 px-6" onClick={comments.reload}>
          重试
        </Button>
      </div>
    ) : threads.length === 0 ? (
      <div
        className={cx('flex flex-col items-center gap-1 text-center', rail ? 'pt-24' : 'py-8')}
        data-testid="comments-empty"
      >
        {/* 手机上区头下已有「说点什么」入口，空状态只留两行字；右栏一整栏空着，留图标压住视觉 */}
        {rail ? (
          <span className="mb-2 flex size-10 items-center justify-center rounded-full bg-subtle text-text-secondary">
            <MessageSquare size={20} strokeWidth={1.5} aria-hidden />
          </span>
        ) : null}
        <p className="text-sm font-medium">还没有评论</p>
        <p className="text-xs text-text-secondary text-pretty">
          {rail ? '在下面说一句，第一条会出现在这里。' : '说一句，第一条会出现在这里。'}
        </p>
      </div>
    ) : (
      <>
        <ul aria-labelledby={COMMENTS_TITLE_ID} data-testid="comment-list">
          {threads.map((thread) => (
            <ThreadItem
              key={thread.comment.id}
              thread={thread}
              handlers={handlers}
              onExpand={onExpand}
              postAuthorId={postAuthorId}
              // 只把与这一组有关的 id 传下去：别的组 memo 不失效
              freshId={freshId && (thread.comment.id === freshId || [...thread.replies, ...thread.added].some((r) => r.id === freshId)) ? freshId : null}
            />
          ))}
        </ul>
        {comments.nextCursor ? (
          <div className="pt-2 pb-4">
            {comments.moreState === 'error' ? (
              <p className="mb-2 text-center text-xs text-text-secondary text-pretty" data-testid="comments-more-error">
                更多评论没加载出来：{comments.moreReason}
              </p>
            ) : null}
            <Button
              variant="secondary"
              className="w-full aria-disabled:cursor-default aria-disabled:active:scale-100"
              data-testid="comments-more"
              aria-busy={comments.moreState === 'loading' || undefined}
              aria-disabled={comments.moreState === 'loading' || undefined}
              onClick={onLoadMore}
            >
              {comments.moreState === 'loading' ? '正在加载…' : comments.moreState === 'error' ? '重试' : '加载更多评论'}
            </Button>
          </div>
        ) : threads.length > 0 ? (
          <p className="py-4 text-center text-xs text-text-secondary" data-testid="comments-end">
            没有更多了
          </p>
        ) : null}
      </>
    )

  const status_ = (
    <p role="status" className="sr-only" data-testid="comments-announce">
      {announcement}
    </p>
  )

  if (rail) {
    return (
      <section aria-labelledby={COMMENTS_TITLE_ID} data-testid="post-comments" data-layout="rail" className="flex h-full min-h-0 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line px-4">
          {heading}
          {onSkipToComposer ? (
            <button
              type="button"
              data-testid="comments-skip-to-input"
              onClick={onSkipToComposer}
              className={cx(
                'focus-ring sr-only cursor-pointer rounded-card text-sm font-medium text-text-secondary hover:text-text',
                'focus-visible:not-sr-only focus-visible:flex focus-visible:h-11 focus-visible:items-center focus-visible:px-3',
              )}
            >
              写评论
            </button>
          ) : null}
        </header>
        <div
          ref={listRef}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 [scrollbar-gutter:stable]"
          data-testid="comments-scroll"
        >
          {body}
        </div>
        <div className="shrink-0 border-t border-line pt-1 pb-[calc(4px+var(--site-badge-reserve))]">{composer}</div>
        {status_}
      </section>
    )
  }

  return (
    <section
      aria-labelledby={COMMENTS_TITLE_ID}
      id="post-comments"
      data-testid="post-comments"
      data-layout="inline"
      className="mx-4 mt-6 scroll-mt-16 border-t border-line pt-4"
    >
      {heading}
      {entry ? <div className="mt-3">{entry}</div> : null}
      <div className="mt-1">{body}</div>
      {status_}
    </section>
  )
}

/** 站点帖评论还没开放时的一句话（DATA §29，4c 才上站点；演示帖照旧可评） */
export const COMMENTS_CLOSED = '评论稍后开放'

/**
 * site 模式下站点帖的评论区（M3.5-4c 之前）：只留区头「评论」和一行「评论稍后开放」，不放输入框与入口。
 * 两种布局与 PostComments 同一外壳（手机在正文之后、电脑右栏），换回开放版时版面不跳。
 */
export function PostCommentsClosed({ layout, headingRef }: { layout: 'rail' | 'inline'; headingRef?: Ref<HTMLHeadingElement> }) {
  const heading = (
    <h2
      ref={headingRef}
      id={COMMENTS_TITLE_ID}
      tabIndex={-1}
      data-testid="comments-title"
      className="text-base font-semibold outline-none"
    >
      评论
    </h2>
  )
  const note = (
    <p className="text-sm text-text-secondary" data-testid="comments-closed">
      {COMMENTS_CLOSED}
    </p>
  )
  if (layout === 'rail') {
    return (
      <section aria-labelledby={COMMENTS_TITLE_ID} data-testid="post-comments" data-layout="rail" data-closed="" className="flex h-full min-h-0 flex-col">
        <header className="flex h-14 shrink-0 items-center border-b border-line px-4">{heading}</header>
        <div className="px-4 py-4">{note}</div>
      </section>
    )
  }
  return (
    <section
      aria-labelledby={COMMENTS_TITLE_ID}
      id="post-comments"
      data-testid="post-comments"
      data-layout="inline"
      data-closed=""
      className="mx-4 mt-6 scroll-mt-16 border-t border-line pt-4"
    >
      {heading}
      <div className="mt-2">{note}</div>
    </section>
  )
}
