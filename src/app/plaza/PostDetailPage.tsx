import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal, flushSync } from 'react-dom'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { AtSign, ChevronLeft, CloudOff, FileQuestion, MapPin, QrCode, X } from 'lucide-react'
import { toast } from 'sonner'
import { clsx as cx } from 'clsx'
import { COMMENT_MENTIONS_MAX, DataError, data, type CommentView, type PostView, type SocialRelation, type VisitorPublic } from '@/data'
import { useDataMode } from '@/app/dataMode'
import { storage } from '@/app/storage'
import { CommentComposer, CommentInputOverlay } from '@/app/plaza/CommentComposer'
import {
  persistComments,
  persistPostConversions,
  persistPostMarks,
  removeLocalPost,
  restoreLocalPostsOnce,
  scheduleFootprintPersist,
  scheduleLocalPostRewrite,
} from '@/app/plaza/localPosts'
import { PostActionBar } from '@/app/plaza/PostActions'
import { PostCarousel } from '@/app/plaza/PostCarousel'
import { PostComments, type CommentHandlers } from '@/app/plaza/PostComments'
import {
  carouselWidth,
  firstLine,
  postPath,
  spokenDuration,
  useDesktopLayout,
} from '@/app/plaza/postLayout'
import { demoPostCityOf, invalidateFollowingCache, plazaSession, syncDemoPosts } from '@/app/plaza/plazaSession'
import { dropSearchPost, patchSearchPost } from '@/app/search/searchSession'
import { TextCover } from '@/app/plaza/TextCover'
import { PostVideoPlayer } from '@/app/plaza/PostVideoPlayer'
import { commentDomId, useComments } from '@/app/plaza/useComments'
import { usePostToggles, type PostPatch } from '@/app/plaza/usePostToggles'
import { FollowPillButton } from '@/app/profile/FollowPillButton'
import { userProfilePath } from '@/app/profile/profilePath'
import { useSocialRelations } from '@/app/profile/useSocialRelations'
import { persistLocalFollows } from '@/app/shell/identity'
import { useRailSlot } from '@/app/shell/railSlot'
import type { SafetyTarget } from '@/app/shell/SafetyDrawer'
import { useShell } from '@/app/shell/ShellContext'
import { Button } from '@/components/Button'
import { GsEmojiText } from '@/components/gsEmojiText'
import { DemoBadge } from '@/components/DemoBadge'
import { EmptyState } from '@/components/EmptyState'
import { formatActivityAgo, formatRecordTime } from '@/components/format'
import { RelationBadges } from '@/components/RelationBadges'
import { SliceIcon } from '@/components/SliceIcon'
import { sliceMeta } from '@/components/slices'
import { categoryLabel } from '@/app/plaza/categories'
import { useNow } from '@/components/useNow'
import { VisitorAvatar } from '@/components/VisitorAvatar'
import { scrollBehavior } from '@/components/motionPreference'
import { afterViewportSettles } from '@/components/useVisualViewport'
import { openMediaViewer } from '@/components/mediaViewerBus'
import { OwnPostMoreSheet, PostEditSheet, SafetyDrawer, ShareCardSheet } from '@/app/lazySheets'
import { buildPostShareCard } from '@/lib/shareCard'
import { LazySheet } from '@/components/LazySheet'
import { useIdlePreload } from '@/components/lazyLoad'

type Detail =
  | { status: 'loading' }
  | { status: 'error'; reason: string }
  | { status: 'missing' }
  | { status: 'ready'; post: PostView }

function reasonOf(error: unknown, fallback: string): string {
  return error instanceof DataError ? error.reason : fallback
}

/** 仅开发环境：?simulate=error 用于审查与测试错误态，生产构建恒为 null */
function readSimulate(): string | null {
  if (!import.meta.env.DEV) return null
  return new URLSearchParams(window.location.search).get('simulate')
}

const press = 'transition-transform duration-press ease-soft active:scale-[0.97]'

/** 会话里记着的广场列表：按帖子改（同感、收藏）或去掉（举报、拉黑），回到广场时不闪回旧状态 */
function patchSessionList(change: (items: PostView[]) => PostView[]) {
  if (plazaSession.lastList) plazaSession.lastList = { ...plazaSession.lastList, items: change(plazaSession.lastList.items) }
}

/**
 * 帖子详情（`/plaza/:postId`，DATA §20.5）：普通页面而不是覆盖层，地址能直接打开和分享；
 * 从广场点进来，返回键回到列表原来的位置（plazaSession.returnTo）。
 * 图片轮播（视频帖是自制播放器；都没有时是同尺寸的文字封面）→ 标题 → 正文 → 话题、地点、时间 → 操作条（同感、收藏、分享、更多，DATA §25.3）
 * 自己的帖子在元信息下面、操作条之上有「删除」（原地二次确认）。操作条始终是页面最后一个元素、贴在视口底部：
 * 手机上外壳在这页收起标签栏与「发起」；≥768 也贴底，范围只在中间这一栏，滚到底回到元信息下面。
 */
/** 等虚拟楼层挂上新评论的最多帧数 */
const REVEAL_FRAMES = 10

export function PostDetailPage() {
  useIdlePreload(SafetyDrawer.preload)
  const { postId = '' } = useParams()
  /** 楼层直达（DATA §34.7）：从通知点进来时带着目标评论 id */
  const focusCommentId = useSearchParams()[0].get('comment')
  const { visitorId, location } = useShell()
  /** 演示帖按哪个城市建：与附近页同一套规则，从信号点进来的演示原帖不会被这里重建掉（code 审查 S-2） */
  const demoCityId = location.origin ? demoPostCityOf(location.origin.point) : null
  const navigate = useNavigate()
  const routeState = useLocation().state as { fromPlaza?: boolean } | null
  const [detail, setDetail] = useState<Detail>(() =>
    readSimulate() === 'error' ? { status: 'error', reason: '网络开小差了，请稍后重试' } : { status: 'loading' },
  )
  const [reloadTick, setReloadTick] = useState(0)
  const [shareCardOpen, setShareCardOpen] = useState(false)

  // 刚发完就点进自己的帖子：收起「帖子发好了」，不盖住轮播右上角的页码
  useEffect(() => {
    toast.dismiss('post-published')
  }, [])

  useEffect(() => {
    let alive = true
    const load =
      readSimulate() === 'error'
        ? Promise.reject(new DataError('网络开小差了，请稍后重试'))
        : restoreLocalPostsOnce(visitorId).then(() => {
            syncDemoPosts(demoCityId, storage.getDemoHidden())
            return data.getPost(visitorId, postId)
          })
    load.then(
      (post) => {
        if (alive) setDetail(post ? { status: 'ready', post } : { status: 'missing' })
      },
      (error: unknown) => {
        if (alive) setDetail({ status: 'error', reason: reasonOf(error, '网络开小差了，请稍后重试') })
      },
    )
    return () => {
      alive = false
    }
  }, [visitorId, postId, demoCityId, reloadTick])

  function goBack() {
    // 站内点进来的回上一页（列表还在原处）；直接打开链接的回广场
    if (routeState?.fromPlaza) navigate(-1)
    else navigate('/plaza')
  }

  /** 举报或拉黑之后：这篇对本人已不可见，退回来的地方（广场或「我的」列表），直接打开链接的回广场 */
  function leave() {
    if (routeState?.fromPlaza) navigate(-1)
    else navigate('/plaza', { replace: true })
  }

  const patchPost = useCallback((id: string, patch: PostPatch) => {
    setDetail((prev) => (prev.status === 'ready' && prev.post.id === id ? { ...prev, post: patch(prev.post) } : prev))
    patchSessionList((items) => items.map((item) => (item.id === id ? patch(item) : item)))
    // 搜索页的会话缓存同步（编辑后返回 /search 不再是旧内容）
    patchSearchPost(id, patch)
  }, [])

  const post = detail.status === 'ready' ? detail.post : null

  return (
    <article
      data-testid="post-detail"
      data-post-id={postId}
      aria-busy={detail.status === 'loading'}
      // 手机上这页没有标签栏与「发起」，贴底的是操作条（自带安全区）：整页至少一屏高，内容短时操作条也落在底部。
      // 加载、出错时没有操作条，底部留一点空
      className={cx(
        'flex min-h-dvh flex-col md:block md:min-h-0',
        detail.status !== 'ready' && 'pb-[calc(24px+env(safe-area-inset-bottom)+var(--site-badge-reserve))] md:pb-0',
      )}
    >
      <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-line bg-bg pr-4 pl-2">
        <button
          type="button"
          onClick={goBack}
          aria-label="返回广场"
          data-testid="post-back"
          className={cx(
            'focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text',
            press,
          )}
        >
          <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
        </button>
        {post ? (
          <h1 tabIndex={-1} className="min-w-0 outline-none">
            <Link
              to={userProfilePath(post.author)}
              data-testid="post-author-link"
              className="focus-ring inline-flex h-11 max-w-full min-w-0 items-center gap-2 rounded-card px-1 transition-transform duration-press ease-soft active:scale-[0.98]"
            >
              <VisitorAvatar seed={post.author.avatarSeed} avatarUrl={post.author.avatarUrl} size={32} />
              <span className="min-w-0 truncate text-base font-semibold">
                {post.author.name}
                <span className="sr-only">的帖子</span>
              </span>
            </Link>
          </h1>
        ) : (
          <h1 tabIndex={-1} className="min-w-0 truncate text-base font-semibold outline-none">
            帖子
          </h1>
        )}
        {post?.isDemo ? <DemoBadge /> : null}
        {post ? (
          <button
            type="button"
            onClick={() => setShareCardOpen(true)}
            onPointerEnter={() => void ShareCardSheet.preload()}
            aria-label="分享二维码卡片"
            aria-haspopup="dialog"
            data-testid="post-share-card-btn"
            className={cx(
              'focus-ring ml-auto flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-card text-text-secondary hover:text-text',
              press,
            )}
          >
            <QrCode size={19} strokeWidth={1.5} aria-hidden />
          </button>
        ) : null}
        {post ? <ConvertAction post={post} /> : null}
      </header>

      {detail.status === 'loading' ? (
        <DetailSkeleton />
      ) : detail.status === 'error' ? (
        <div className="px-4 pt-4">
          <div className="rounded-card bg-surface">
            <EmptyState
              icon={CloudOff}
              title="帖子没打开"
              description={detail.reason}
              action={
                <Button
                  variant="secondary"
                  className="px-6"
                  onClick={() => {
                    setDetail({ status: 'loading' })
                    setReloadTick((tick) => tick + 1)
                  }}
                >
                  重试
                </Button>
              }
            />
          </div>
        </div>
      ) : detail.status === 'missing' ? (
        <div className="px-4 pt-4" data-testid="post-missing">
          <div className="rounded-card bg-surface">
            <EmptyState
              icon={FileQuestion}
              titleClassName="break-keep"
              title="这篇帖子不在了"
              description="可能已经被删除，或者它只存在发帖人自己的设备上。"
              action={
                <Button variant="secondary" className="px-6" onClick={() => navigate('/plaza', { replace: true })}>
                  回到广场
                </Button>
              }
            />
          </div>
        </div>
      ) : (
        <PostBody
          // 换帖子（或同一篇换了要直达的楼层）时整段重挂：评论列表、草稿、回复对象都从头来
          key={`${detail.post.id}\n${focusCommentId ?? ''}`}
          post={detail.post}
          focusCommentId={focusCommentId}
          onPatch={patchPost}
          onDeleted={() => navigate('/plaza', { replace: true })}
          onGone={leave}
        />
      )}

      <LazySheet open={shareCardOpen}>
        <ShareCardSheet
          open={shareCardOpen}
          onOpenChange={setShareCardOpen}
          payload={
            post
              ? buildPostShareCard({
                  origin: window.location.origin,
                  path: postPath(post.id),
                  title: post.title,
                  text: post.text,
                  authorName: post.author.name,
                  authorSliceId: post.author.sliceId ?? null,
                  categoryLabel: categoryLabel(post.category),
                  coverRef: post.images[0]?.ref ?? post.video?.posterRef ?? null,
                })
              : null
          }
        />
      </LazySheet>
    </article>
  )
}

/** 发帖时间：「刚刚 / n 分钟前 / n 小时前 / 11月8日」，悬停看完整时刻；只有这一小块跟着共享时钟刷新 */
function PostTime({ iso }: { iso: string }) {
  const now = useNow()
  return (
    <time dateTime={iso} title={formatRecordTime(iso, now)} className="tnum">
      {formatActivityAgo(iso, now)}
    </time>
  )
}

function PostBody({
  post,
  focusCommentId,
  onPatch,
  onDeleted,
  onGone,
}: {
  post: PostView
  /** 楼层直达的目标评论（?comment=） */
  focusCommentId: string | null
  onPatch: (postId: string, patch: PostPatch) => void
  onDeleted: () => void
  /** 举报或拉黑成功：这篇对本人不再可见 */
  onGone: () => void
}) {
  /** 自己的帖子只在本机（local / fallback）；site 与 api 模式帖子在服务端，别人打得开（DATA §29.2） */
  const mode = useDataMode()
  const onDevice = mode === 'local'
  const { visitorId, blockTick, socialTick, notifySocialChanged, isRegistered, requireRegistered } = useShell()
  const { toggleLike, toggleFavorite } = usePostToggles(visitorId, onPatch)
  const [safetyOpen, setSafetyOpen] = useState(false)
  /** 作者自己的「更多」→「编辑」（DATA §38.5）：仅 editableUntil 不为 null 时有入口 */
  const [ownMoreOpen, setOwnMoreOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  /** 编辑被拒（过了 24 小时、次数用完）：就地写在元信息下面 */
  const [editNotice, setEditNotice] = useState<string | null>(null)
  const [followBusy, setFollowBusy] = useState(false)
  const [followOverride, setFollowOverride] = useState<{ tick: number; relation: SocialRelation } | null>(null)
  /** 剪贴板用不了时给出的地址，可手动复制 */
  const [manualUrl, setManualUrl] = useState<string | null>(null)
  const shareRef = useRef<HTMLButtonElement>(null)
  const moreRef = useRef<HTMLButtonElement>(null)
  /** 编辑抽屉关上后的焦点兜底：「更多」还在就回它，conflict 后「更多」消失则回「分享」（design-v1.1-6 M-1） */
  const editFocusFallback = useCallback(
    () => (moreRef.current?.isConnected ? moreRef.current : shareRef.current),
    [],
  )
  const caption = post.title ?? firstLine(post.text)
  const target: SafetyTarget = {
    kind: 'post',
    name: post.author.name,
    avatarSeed: post.author.avatarSeed,
    avatarUrl: post.author.avatarUrl,
    isDemo: post.isDemo,
    message: caption ? [...caption].slice(0, 24).join('') : undefined,
    visitorId: post.author.id,
    postId: post.id,
  }

  // —— 评论区（DATA §26.3）——————————————————————————————————————————————
  // <1024：评论区在正文之后，输入区写评论时换掉底部操作条；≥1024：整个评论区 portal 进右栏，输入区常驻右栏底部
  const desktop = useDesktopLayout()
  const railSlot = useRailSlot()
  const inRail = desktop && railSlot !== null
  const postKey = post.id
  const onCount = useCallback(
    (count: number) => onPatch(postKey, (p) => (p.commentCount === count ? p : { ...p, commentCount: count })),
    [onPatch, postKey],
  )
  const comments = useComments(visitorId, post.id, onCount, focusCommentId)

  // 浏览上报（DATA §38.5）：详情首次渲染出帖子后报一次（列表卡片、搜索结果不计）；失败静默。
  // 本机去重记录与作者是本机账号时的帖子记录随后去抖落盘
  const viewedPostId = post.id
  useEffect(() => {
    data.recordPostView(visitorId, viewedPostId).then(
      () => {
        scheduleFootprintPersist(visitorId)
        scheduleLocalPostRewrite(viewedPostId)
      },
      () => undefined,
    )
  }, [visitorId, viewedPostId])

  /** 编辑成功：就地换成新内容，本机帖子记录去抖重写（editCount / editedAt 随记录落盘） */
  const applyEdited = useCallback(
    (updated: PostView) => {
      setEditNotice(null)
      onPatch(updated.id, () => updated)
      scheduleLocalPostRewrite(updated.id)
    },
    [onPatch],
  )

  /** 编辑被拒（conflict）：写在元信息下面，并重取一次，让「更多」里的编辑入口跟着消失 */
  const onEditConflict = useCallback(
    (reason: string) => {
      setEditNotice(reason)
      data.getPost(visitorId, viewedPostId).then(
        (fresh) => {
          if (fresh) onPatch(fresh.id, () => fresh)
        },
        () => undefined,
      )
    },
    [visitorId, viewedPostId, onPatch],
  )
  const { focus } = comments
  // 楼层直达（DATA §34.7）：找到 → 那组已置顶，滚到目标楼层并交焦点（高亮在行里，约 2 秒后淡出）；
  // 看不到了 → 轻提示一次，评论区照常显示
  useEffect(() => {
    if (focus.status === 'missing') {
      toast('这条评论已经看不到了', { id: 'comment-focus-missing' })
      return
    }
    if (focus.status !== 'found') return
    const frame = requestAnimationFrame(() => {
      const el = document.getElementById(commentDomId(focus.targetId))
      if (!el) return
      el.scrollIntoView({ block: 'center', behavior: smoothScroll() })
      el.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [focus])
  const pinned = focus.status === 'found' ? { threadId: focus.threadId, targetId: focus.targetId } : null
  const relationTargetIds = useMemo(() => {
    const ids = [post.author.id]
    for (const thread of comments.threads) {
      ids.push(thread.comment.author.id)
      for (const reply of thread.replies) ids.push(reply.author.id)
      for (const added of thread.added) ids.push(added.author.id)
    }
    return ids
  }, [post.author.id, comments.threads])
  const socialRelations = useSocialRelations(visitorId, relationTargetIds, socialTick + blockTick)
  const authorRelation =
    followOverride && followOverride.tick === socialTick + blockTick
      ? followOverride.relation
      : socialRelations.get(post.author.id)

  function toggleFollowAuthor() {
    if (!isRegistered) {
      requireRegistered(() => void toggleFollowAuthorNow(), '登录后就能关注作者。')
      return
    }
    void toggleFollowAuthorNow()
  }

  async function toggleFollowAuthorNow() {
    if (followBusy || post.isMine) return
    setFollowBusy(true)
    try {
      const currentFollowing = authorRelation?.isFollowing ?? false
      const result = currentFollowing
        ? await data.unfollowUser(visitorId, post.author.id)
        : await data.followUser(visitorId, post.author.id)
      persistLocalFollows()
      invalidateFollowingCache()
      setFollowOverride({ tick: socialTick + blockTick + 1, relation: result.relation })
      notifySocialChanged()
    } catch (error) {
      toast.error(reasonOf(error, '操作未成功，请稍后重试'), { id: 'post-author-follow' })
    } finally {
      setFollowBusy(false)
    }
  }
  const [draft, setDraft] = useState('')
  const [replyTo, setReplyTo] = useState<CommentView | null>(null)
  const [selectedMentions, setSelectedMentions] = useState<VisitorPublic[]>([])
  const [mentionPickerOpen, setMentionPickerOpen] = useState(false)
  const [mentionCandidates, setMentionCandidates] = useState<VisitorPublic[] | null>(null)
  const [mentionLoading, setMentionLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [inputError, setInputError] = useState<string | null>(null)
  /** <1024：底部是输入区（true）还是操作条 */
  const [composing, setComposing] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const [freshId, setFreshId] = useState<string | null>(null)
  const [commentSafety, setCommentSafety] = useState<CommentView | null>(null)
  const [commentSafetyOpen, setCommentSafetyOpen] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  /** 打开输入区的那个按钮：Esc / 遮罩收起时焦点还给它。'entry' = 区头下的入口，'bar' = 底部操作条「评论」 */
  const openerRef = useRef<HTMLElement | 'entry' | 'bar' | null>(null)
  const sendingRef = useRef(false)
  /** 一条评论被删掉或举报后，焦点交给它的下一条（没有就上一条，再没有给区头） */
  const fallbackRef = useRef<HTMLElement | null>(null)

  /** 同一句话连着播两次也要念：交替补一个零宽字符 */
  function announce(message: string) {
    setAnnouncement((prev) => (prev === message ? `${message}\u200b` : message))
  }

  /**
   * 打开输入浮层并聚焦。手机上 iOS 只在用户点按的同一调用栈里 focus() 才弹键盘：
   * 所以先 flushSync 挂载遮罩 + 贴键盘输入条，再同步聚焦。reveal：键盘弹起（可视视口变小）后把它滚进可见区。
   */
  function openComposerNow(
    reply: CommentView | null | undefined,
    opener: HTMLElement | 'entry' | 'bar' | null,
    reveal: { el: HTMLElement; block: ScrollLogicalPosition } | null,
  ) {
    openerRef.current = opener
    if (inRail) {
      if (reply !== undefined) setReplyTo(reply)
      textareaRef.current?.focus()
      return
    }
    flushSync(() => {
      if (reply !== undefined) setReplyTo(reply)
      setComposing(true)
    })
    textareaRef.current?.focus({ preventScroll: true })
    if (reveal) afterViewportSettles(() => reveal.el.scrollIntoView({ block: reveal.block, behavior: smoothScroll() }))
  }

  // 游客（V1.3-3 §2）：评论与回复都要正式账号。续接只调 openComposerNow（不再判 isRegistered）：
  // 回调闭包里的 isRegistered 还是升级前的 false，再判一次会二次弹登录（design-v1.3-3 H-1）
  function openComposer(
    reply: CommentView | null | undefined,
    opener: HTMLElement | 'entry' | 'bar' | null,
    reveal: { el: HTMLElement; block: ScrollLogicalPosition } | null,
  ) {
    if (!isRegistered) {
      requireRegistered(() => openComposerNow(reply, opener, reveal), '登录后就能评论和回复。')
      return
    }
    openComposerNow(reply, opener, reveal)
  }

  function onCommentButton() {
    const section = document.getElementById('post-comments')
    // 评论区区头滚到页头下面（scroll-mt），区头、入口与最新的几条都在键盘上方
    openComposer(undefined, 'bar', section ? { el: section, block: 'start' } : null)
  }

  function closeDock() {
    setComposing(false)
    setMentionPickerOpen(false)
    const opener = openerRef.current
    requestAnimationFrame(() => {
      const back =
        opener === 'entry'
          ? document.querySelector<HTMLElement>('[data-testid="comment-entry"]')
          : opener === 'bar'
            ? document.querySelector<HTMLElement>('[data-testid="post-comment"]')
            : opener
      ;(back?.isConnected ? back : headingRef.current)?.focus({ preventScroll: true })
    })
  }

  /**
   * 回复对象没了（被举报、拉黑、删掉，或发送时它已不在）：取消回复。草稿还在时说一声——
   * 否则入口上的「回复 xx：」悄悄消失，再点发送就成了一条一级评论，原意被改
   */
  function dropReplyTarget() {
    setReplyTo(null)
    if (draft.trim())
      toast('你回复的那条已经不在了', {
        id: 'comment-reply-gone',
        description: '草稿还在，发出去会是一条新评论',
        // 两行时用卡片圆角（同分享的两行提示）
        style: { borderRadius: 'var(--radius-card)' },
        classNames: { description: 'text-xs! text-text-secondary!' },
      })
  }

  /** 被删掉 / 举报的那一条之后的焦点去处：同一区里下一条（不在被移除的整组里），否则上一条，否则区头 */
  function neighborOf(comment: CommentView): HTMLElement | null {
    const el = document.getElementById(commentDomId(comment.id))
    if (!el) return headingRef.current
    const removed = comment.parentId === null ? (el.closest('[data-testid="comment-thread"]') ?? el) : el
    const rows = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="comment"], [data-testid="comment-reply"]'),
    ).filter((row) => row === el || !removed.contains(row))
    const at = rows.indexOf(el)
    return rows[at + 1] ?? rows[at - 1] ?? headingRef.current
  }

  /**
   * 新发的评论挂上后再滚动 / 交焦点。长楼层是虚拟的（DATA §40.3）：新的一级评论插在第 0 位，
   * 读者若已滚到很下面，它此刻不在 DOM 里——先把列表顶部带回可见区，再等几帧它挂上。
   */
  function revealComment(id: string, topLevel: boolean, then: (el: HTMLElement) => void) {
    let tries = 0
    const attempt = () => {
      const el = document.getElementById(commentDomId(id))
      if (el) {
        then(el)
        return
      }
      if (tries === 0 && topLevel) {
        if (inRail && listRef.current) listRef.current.scrollTop = 0
        else headingRef.current?.scrollIntoView({ block: 'start' })
      }
      if (++tries < REVEAL_FRAMES) requestAnimationFrame(attempt)
    }
    requestAnimationFrame(attempt)
  }

  function submitComment() {
    if (!isRegistered) {
      requireRegistered(() => void submitCommentNow(), '登录后就能发出评论。')
      return
    }
    void submitCommentNow()
  }

  async function submitCommentNow() {
    if (sendingRef.current) return
    sendingRef.current = true
    setSending(true)
    setInputError(null)
    try {
      const mentionIds = selectedMentions.map((m) => m.id)
      const created = await comments.create(draft, replyTo, mentionIds.length > 0 ? mentionIds : undefined)
      setDraft('')
      setReplyTo(null)
      setSelectedMentions([])
      setMentionPickerOpen(false)
      setFreshId(created.id)
      announce(created.parentId ? '回复已发出' : '评论已发出')
      // 手机：与清空草稿同一批次收起输入浮层（不能挂在 rAF 的 getElementById 之后，WebKit 高负载下 rAF 可能先于新评论 DOM 提交触发导致浮层不收）
      if (!inRail) {
        setComposing(false)
      }
      revealComment(created.id, created.parentId === null, (el) => {
        const behavior = smoothScroll()
        if (inRail) {
          // 右栏：焦点留在输入框里，可以接着写；新评论滚进右栏可见区
          el.scrollIntoView({ block: 'nearest', behavior })
          return
        }
        // 手机：焦点交给新评论，滚到屏幕中间
        el.focus({ preventScroll: true })
        el.scrollIntoView({ block: 'center', behavior })
      })
    } catch (error) {
      if (error instanceof DataError && error.code === 'rate_limited') {
        toast.error(error.reason, { id: 'comment-failed' })
      } else if (error instanceof DataError && error.field === 'comment') {
        setInputError(error.reason)
      } else if (error instanceof DataError && error.code === 'not_found') {
        // 帖子或回复的那条已经不在了：重取列表，草稿留着。在回复时由 dropReplyTarget 说明（只提示一次），否则照常报错
        if (replyTo) dropReplyTarget()
        else toast.error(error.reason, { id: 'comment-failed' })
        comments.reload()
      } else {
        toast.error(reasonOf(error, '没发出去，请稍后重试'), { id: 'comment-failed' })
      }
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  const handlerImpl: CommentHandlers = {
    onReply: (comment) => {
      const row = document.getElementById(commentDomId(comment.id))
      openComposer(
        comment,
        row?.querySelector<HTMLElement>('[data-testid="comment-reply-button"]') ?? null,
        row ? { el: row, block: 'nearest' } : null,
      )
    },
    onDelete: async (comment) => {
      const next = neighborOf(comment)
      const result = await comments.remove(comment)
      if (result !== true) {
        toast.error(result, { id: 'comment-delete' })
        return false
      }
      if (replyTo?.id === comment.id || replyTo?.parentId === comment.id) dropReplyTarget()
      announce('评论已删除')
      requestAnimationFrame(() => (next?.isConnected ? next : headingRef.current)?.focus({ preventScroll: true }))
      return true
    },
    onMore: (comment) => {
      requireRegistered(() => {
        setCommentSafety(comment)
        setCommentSafetyOpen(true)
      }, '登录后就能举报或拉黑。')
    },
    onToggleLike: (comment) => {
      requireRegistered(() => {
        void comments.toggleLike(comment).catch((error) => {
          toast.error(reasonOf(error, '操作失败，请稍后重试'), { id: 'comment-like' })
        })
      }, '登录后就能给评论点赞。')
    },
  }
  // 每条评论拿到的是同一组稳定的回调（memo 的行在打字时不重渲染），真正的处理读最新的闭包
  const handlerRef = useRef(handlerImpl)
  useLayoutEffect(() => {
    handlerRef.current = handlerImpl
  })
  const handlers = useMemo<CommentHandlers>(
    () => ({
      onReply: (comment) => handlerRef.current.onReply(comment),
      onDelete: (comment) => handlerRef.current.onDelete(comment),
      onMore: (comment) => handlerRef.current.onMore(comment),
      onToggleLike: (comment) => handlerRef.current.onToggleLike?.(comment),
    }),
    [],
  )
  const { expandReplies } = comments
  const onExpand = useCallback(
    (topId: string) => {
      void expandReplies(topId).then((id) => {
        // 展开后焦点交给第一条新出现的回复（它就在按钮原来的位置上，不跳）
        if (id) document.getElementById(commentDomId(id))?.focus({ preventScroll: true })
      })
    },
    [expandReplies],
  )

  const commentTarget: SafetyTarget | null = commentSafety
    ? {
        kind: 'comment',
        name: commentSafety.author.name,
        avatarSeed: commentSafety.author.avatarSeed,
        avatarUrl: commentSafety.author.avatarUrl,
        isDemo: commentSafety.isDemo,
        message: [...commentSafety.text].slice(0, 24).join('') + ([...commentSafety.text].length > 24 ? '…' : ''),
        visitorId: commentSafety.author.id,
        commentId: commentSafety.id,
      }
    : null

  async function toggleMentionPicker() {
    if (!isRegistered) {
      // 游客：@ 候选要读互关 / 搭子，先登录（design-v1.3-3 中 4）
      requireRegistered(() => textareaRef.current?.focus({ preventScroll: true }), '登录后就能评论和回复。')
      return
    }
    const nextOpen = !mentionPickerOpen
    setMentionPickerOpen(nextOpen)
    if (!nextOpen || mentionCandidates !== null || mentionLoading) return
    setMentionLoading(true)
    try {
      const [mutualPage, buddies] = await Promise.all([
        data.listFollows(visitorId, visitorId, 'mutual', { limit: 20 }),
        data.listBuddies(visitorId),
      ])
      const map = new Map<string, VisitorPublic>()
      for (const item of mutualPage.items) {
        if (item.user.id !== visitorId) map.set(item.user.id, item.user)
      }
      for (const buddy of buddies) {
        if (buddy.peer.id !== visitorId && !map.has(buddy.peer.id)) {
          map.set(buddy.peer.id, buddy.peer)
        }
      }
      setMentionCandidates([...map.values()])
    } catch {
      setMentionCandidates([])
    } finally {
      setMentionLoading(false)
    }
  }

  function toggleMentionCandidate(candidate: VisitorPublic) {
    setSelectedMentions((prev) => {
      if (prev.some((m) => m.id === candidate.id)) {
        return prev.filter((m) => m.id !== candidate.id)
      }
      if (prev.length >= COMMENT_MENTIONS_MAX) {
        toast.info(`最多只能 @ ${COMMENT_MENTIONS_MAX} 位互关或搭子`, { id: 'comment-mention-limit' })
        return prev
      }
      return [...prev, candidate]
    })
  }

  const mentionTrigger = (
    <button
      type="button"
      data-testid="comment-mention-trigger"
      aria-label="提到互关或搭子"
      aria-expanded={mentionPickerOpen}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => void toggleMentionPicker()}
      className={cx(
        'focus-ring inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card',
        mentionPickerOpen || selectedMentions.length > 0
          ? 'bg-subtle text-accent'
          : 'text-text-secondary hover:bg-subtle hover:text-text',
        press,
      )}
    >
      <AtSign size={18} strokeWidth={1.6} aria-hidden />
    </button>
  )

  const mentionTray =
    selectedMentions.length > 0 || mentionPickerOpen ? (
      <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-xs">
        {selectedMentions.map((u) => (
          <button
            key={u.id}
            type="button"
            data-testid="comment-mention-chip"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => toggleMentionCandidate(u)}
            aria-label={`移除 @${u.name}`}
            className="focus-ring inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-accent/10 px-2.5 font-medium text-accent hover:bg-accent/15"
          >
            <span>@{u.name}</span>
            <X size={12} strokeWidth={1.75} aria-hidden />
          </button>
        ))}
        {mentionPickerOpen ? (
          <div
            data-testid="comment-mention-picker"
            className="flex w-full flex-wrap gap-1.5 rounded-card border border-line bg-bg p-2"
          >
            {mentionLoading ? (
              <span className="text-text-secondary">加载互关与搭子中…</span>
            ) : mentionCandidates && mentionCandidates.length > 0 ? (
              mentionCandidates.map((u) => {
                const selected = selectedMentions.some((m) => m.id === u.id)
                return (
                  <button
                    key={u.id}
                    type="button"
                    data-testid="comment-mention-option"
                    aria-pressed={selected}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => toggleMentionCandidate(u)}
                    className={cx(
                      'focus-ring inline-flex h-7 cursor-pointer items-center rounded-full px-2.5 transition-colors',
                      selected ? 'bg-accent text-on-accent' : 'bg-subtle text-text hover:bg-subtle-hover',
                    )}
                  >
                    @{u.name}
                  </button>
                )
              })
            ) : (
              <span className="text-text-secondary">暂无可 @ 的互关或搭子</span>
            )}
          </div>
        ) : null}
      </div>
    ) : null

  const composer = (
    <CommentComposer
      variant={inRail ? 'rail' : 'dock'}
      value={draft}
      onChange={(value) => {
        setDraft(value)
        if (inputError) setInputError(null)
      }}
      replyName={replyTo?.author.name ?? null}
      onCancelReply={() => {
        setReplyTo(null)
        textareaRef.current?.focus({ preventScroll: true })
      }}
      sending={sending}
      error={inputError}
      onSubmit={() => void submitComment()}
      onEscape={() => {
        if (inRail) setReplyTo(null)
        else closeDock()
      }}
      textareaRef={textareaRef}
      mentionTrigger={mentionTrigger}
      mentionTray={mentionTray}
      mentionPickerOpen={mentionPickerOpen}
      onCloseMentionPicker={() => setMentionPickerOpen(false)}
      guestGate={
        inRail && !isRegistered
          ? () => requireRegistered(() => textareaRef.current?.focus({ preventScroll: true }), '登录后就能评论和回复。')
          : undefined
      }
    />
  )

  const commentsSection = (
    <PostComments
      layout={inRail ? 'rail' : 'inline'}
      count={post.commentCount}
      comments={comments}
      handlers={handlers}
      onExpand={onExpand}
      onLoadMore={() => {
        void comments.loadMore().then((id) => {
          if (id) document.getElementById(commentDomId(id))?.focus({ preventScroll: true })
        })
      }}
      announcement={announcement}
      freshId={freshId}
      headingRef={headingRef}
      listRef={listRef}
      postAuthorId={post.author.id}
      relations={socialRelations}
      pinned={pinned}
      onSkipToComposer={inRail ? () => textareaRef.current?.focus() : undefined}
      composer={inRail ? composer : undefined}
      entry={
        inRail ? undefined : composing ? (
          // 底部输入区开着：入口换成一行不可交互的说明，不再像第二个输入框（同 44 高，切换不跳；没有填充，字与区头、头像左对齐）
          <p
            className="flex h-11 min-w-0 items-center text-sm text-text-secondary"
            data-testid="comment-entry-composing"
          >
            {replyTo ? (
              <>
                <span className="shrink-0">正在回复&nbsp;</span>
                <span className="min-w-0 truncate font-medium text-text">{replyTo.author.name}</span>
                <span className="shrink-0">，在下方输入</span>
              </>
            ) : (
              '正在写评论，在下方输入'
            )}
          </p>
        ) : (
          <button
            type="button"
            data-testid="comment-entry"
            aria-label={draft ? `接着写评论：${draft}` : '写评论'}
            onClick={() => openComposer(undefined, 'entry', null)}
            className={cx(
              'focus-ring flex h-11 w-full cursor-pointer items-center rounded-card bg-subtle px-3 text-left text-sm',
              'transition-transform duration-press ease-soft active:scale-[0.99]',
            )}
          >
            {draft ? (
              <span className="min-w-0 truncate">
                {replyTo ? <span className="text-text-secondary">回复 {replyTo.author.name}：</span> : null}
                {draft}
              </span>
            ) : (
              <span className="text-text-secondary">说点什么</span>
            )}
          </button>
        )
      }
    />
  )

  async function share() {
    const url = `${window.location.origin}${postPath(post.id)}`
    try {
      // 有 navigator.share 也不调，统一复制（DATA §25.3）；不安全的上下文里 clipboard 不存在，同样走下面的手动复制
      await navigator.clipboard.writeText(url)
      setManualUrl(null)
      toast.success('链接已复制', {
        id: 'post-share',
        // 自己发的帖子只在本机：别人打开是「这篇帖子不在了」，先说清楚
        description: post.isMine && onDevice ? '这条帖子只存在这台设备上，别人暂时打不开' : undefined,
        style: post.isMine && onDevice ? { borderRadius: 'var(--radius-card)' } : undefined,
        classNames: { description: 'text-xs! text-text-secondary!' },
      })
    } catch {
      setManualUrl(url)
    }
  }

  // 地址带 ?media=<index> 直达（V1.4-3 F4）：首帧自动拉起全屏查看器，关闭时 replaceState 清掉参数而不离开详情页
  const urlMediaOpenedRef = useRef(false)
  useEffect(() => {
    if (urlMediaOpenedRef.current) return
    const raw = new URLSearchParams(window.location.search).get('media')
    if (raw === null) return
    urlMediaOpenedRef.current = true
    if (post.video) {
      openMediaViewer({
        kind: 'video',
        video: post.video,
        postId: post.id,
        label: `${post.author.name}的视频，时长 ${spokenDuration(post.video.durationMs)}`,
        fromUrl: true,
      })
    } else if (post.images.length > 0) {
      const parsed = Number.parseInt(raw, 10)
      const initialIndex = Number.isFinite(parsed) && parsed >= 0 && parsed < post.images.length ? parsed : 0
      openMediaViewer({
        kind: 'images',
        images: post.images,
        initialIndex,
        postId: post.id,
        label: `${post.author.name}的图片，共 ${post.images.length} 张`,
        fromUrl: true,
      })
    }
  }, [post])

  return (
    <>
      <div className="md:px-4 md:pt-4">
        {post.video ? (
          <PostVideoPlayer
            key={post.id}
            video={post.video}
            aspect={post.aspect}
            postId={post.id}
            label={`${post.author.name}的视频，时长 ${spokenDuration(post.video.durationMs)}`}
          />
        ) : post.images.length > 0 ? (
          <PostCarousel
            images={post.images}
            aspect={post.aspect}
            postId={post.id}
            label={`${post.author.name}的图片，共 ${post.images.length} 张`}
          />
        ) : (
          // 文字帖：同尺寸的文字封面，宽度规则与 3:4 轮播一致；字在下面的标题与正文里都有，封面不进读屏
          <TextCover post={post} className="mx-auto md:rounded-card" style={{ width: carouselWidth('3:4') }} />
        )}
      </div>

      <div className="px-4 pt-4">
        {!post.isMine ? (
          <div
            data-testid="post-author-bar"
            className="mb-3 flex min-h-11 items-center gap-2.5 border-b border-line pb-3"
          >
            <Link
              to={userProfilePath(post.author)}
              className="focus-ring flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-card py-1 transition-transform duration-press ease-soft active:scale-[0.98]"
            >
              <VisitorAvatar seed={post.author.avatarSeed} avatarUrl={post.author.avatarUrl} size={32} />
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="min-w-0 truncate text-sm font-medium text-text">{post.author.name}</span>
                  {authorRelation && (authorRelation.isBuddy || authorRelation.isMutual) ? (
                    <RelationBadges isBuddy={authorRelation.isBuddy} isMutual={authorRelation.isMutual} />
                  ) : null}
                  {post.isDemo ? <DemoBadge quiet /> : null}
                </span>
                {post.author.sliceId ? (
                  <span className="block truncate text-xs text-text-secondary tnum">
                    引力号：{post.author.sliceId}
                  </span>
                ) : null}
              </span>
            </Link>
            <FollowPillButton
              testId="post-author-follow"
              relation={authorRelation}
              busy={followBusy}
              targetName={post.author.name}
              onClick={() => void toggleFollowAuthor()}
            />
          </div>
        ) : null}
        {post.title ? (
          <h2 data-testid="post-title" className="text-lg font-semibold break-words text-pretty">
            <GsEmojiText text={post.title} />
          </h2>
        ) : null}
        {post.text ? (
          <p data-testid="post-text" className={cx('text-base break-words whitespace-pre-wrap', post.title && 'mt-2')}>
            <GsEmojiText text={post.text} />
          </p>
        ) : null}
        {post.tags && post.tags.length > 0 ? (
          <div className="mt-2.5 flex flex-wrap gap-1.5" data-testid="post-tags">
            {post.tags.map((tag) => (
              <Link
                key={tag}
                to={`/search?q=${encodeURIComponent(tag)}&tag=${encodeURIComponent(tag)}&tab=posts`}
                data-testid="post-tag"
                className="focus-ring inline-flex h-6 items-center rounded-full bg-subtle px-2.5 text-xs text-text-secondary hover:text-text"
              >
                #{tag}
              </Link>
            ))}
          </div>
        ) : null}

        <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary" data-testid="post-meta">
          {post.slice ? (
            <span className="inline-flex items-center gap-1">
              <SliceIcon slice={post.slice} size={16} />
              {sliceMeta(post.slice).name}
            </span>
          ) : null}
          {post.placeLabel ? (
            <span className="inline-flex min-w-0 items-center gap-1">
              <MapPin size={16} strokeWidth={1.5} className="shrink-0" aria-hidden />
              <span className="min-w-0 break-words">{post.placeLabel}</span>
            </span>
          ) : null}
          <PostTime iso={post.createdAt} />
          {/* 已编辑（DATA §38.5）：时间旁一个低调的词，不加图标；所有人可见 */}
          {post.editedAt ? (
            <span data-testid="post-edited" title={`最后编辑于 ${formatRecordTime(post.editedAt)}`}>
              已编辑
            </span>
          ) : null}
          {post.signalCount > 0 ? <SignalCount post={post} /> : null}
          {post.meetCount > 0 ? (
            <span className="tnum" data-testid="post-meet-count" data-count={post.meetCount}>
              促成 {post.meetCount} 次线下局
            </span>
          ) : null}
        </p>
        {editNotice ? (
          <p role="status" data-testid="post-edit-notice" className="state-in mt-2 text-xs text-text-secondary text-pretty">
            {editNotice}
          </p>
        ) : null}
        {post.isMine ? <DeleteSection post={post} onDeleted={onDeleted} /> : null}
      </div>

      {inRail && railSlot ? createPortal(commentsSection, railSlot) : commentsSection}

      {/* 手机：内容短时把操作条推到底 */}
      <div aria-hidden className="flex-1 md:hidden" />

      <PostActionBar
        liked={post.liked}
        likeCount={post.likeCount}
        favorited={post.favorited}
        onLike={() => void toggleLike(post)}
        onFavorite={() => void toggleFavorite(post)}
        onShare={() => void share()}
        commentCount={post.commentCount}
        onComment={onCommentButton}
        onMore={
          post.isMine
            ? post.editableUntil !== null
              ? () => setOwnMoreOpen(true)
              : undefined
            : () => requireRegistered(() => setSafetyOpen(true), '登录后就能举报、拉黑或减少此类推荐。')
        }
        shareRef={shareRef}
        moreRef={moreRef}
        className={cx(
          // 贴底一条，实底 + 顶部分隔线，底部让出安全区与站点标识，第一个图标与正文左边对齐（手机 8 + 8，≥640 4 + 12）。
          // V1.4-2：评论输入改为独立「遮罩 + 贴键盘输入条」，操作条本身始终停留在页底，不再被替换或随键盘跳动
          'sticky bottom-0 z-20 mt-4 border-t border-line bg-bg px-2 pt-1 pb-[calc(4px+env(safe-area-inset-bottom)+var(--site-badge-reserve))] sm:px-1',
          'md:pb-[calc(4px+var(--site-badge-reserve))]',
        )}
      >
        {manualUrl ? (
          <ManualCopy
            url={manualUrl}
            isMine={post.isMine && onDevice}
            onClose={() => {
              setManualUrl(null)
              requestAnimationFrame(() => shareRef.current?.focus())
            }}
          />
        ) : null}
      </PostActionBar>

      <CommentInputOverlay
        open={composing && !inRail}
        replyName={replyTo?.author.name ?? null}
        onClose={closeDock}
      >
        {composer}
      </CommentInputOverlay>

      <LazySheet open={commentSafetyOpen}>
        <SafetyDrawer
          open={commentSafetyOpen}
          onOpenChange={setCommentSafetyOpen}
          target={commentTarget}
          returnFallback={() => fallbackRef.current ?? headingRef.current}
          onReported={() => {
            if (!commentSafety) return
            fallbackRef.current = neighborOf(commentSafety)
            comments.drop(commentSafety)
            if (replyTo?.id === commentSafety.id || replyTo?.parentId === commentSafety.id) dropReplyTarget()
          }}
          onBlocked={() => {
            if (!commentSafety) return
            fallbackRef.current = headingRef.current
            patchSessionList((items) => items.filter((item) => item.author.id !== commentSafety.author.id))
            // 拉黑的是帖子作者：这篇对本人也不可见了，按帖子的逻辑退回
            if (commentSafety.author.id === post.author.id) onGone()
            else {
              if (replyTo && replyTo.author.id === commentSafety.author.id) dropReplyTarget()
              comments.reload()
            }
          }}
        />
      </LazySheet>

      {post.isMine ? (
        <>
          <LazySheet open={ownMoreOpen}>
            <OwnPostMoreSheet
              open={ownMoreOpen}
              onOpenChange={setOwnMoreOpen}
              post={post}
              onEdit={() => setEditOpen(true)}
            />
          </LazySheet>
          <LazySheet open={editOpen}>
            <PostEditSheet
              open={editOpen}
              onOpenChange={setEditOpen}
              post={post}
              visitorId={visitorId}
              onSaved={applyEdited}
              onConflict={onEditConflict}
              fallbackFocus={editFocusFallback}
            />
          </LazySheet>
        </>
      ) : null}

      <LazySheet open={safetyOpen}>
        <SafetyDrawer
          open={safetyOpen}
          onOpenChange={setSafetyOpen}
          target={target}
          onFeedback={
            !post.isMine
              ? async (reason) => {
                  try {
                    await data.submitPostFeedback(visitorId, post.id, reason)
                    patchSessionList((items) => items.filter((item) => item.id !== post.id))
                    dropSearchPost(post.id)
                    toast.success('已减少此类内容推荐', { id: 'post-feedback' })
                    onGone()
                    return true
                  } catch (error) {
                    toast.error(error instanceof DataError ? error.reason : '操作失败，请稍后重试', {
                      id: 'post-feedback',
                      position: 'top-center',
                    })
                    return false
                  }
                }
              : undefined
          }
          onReported={() => {
            patchSessionList((items) => items.filter((item) => item.id !== post.id))
            dropSearchPost(post.id)
            onGone()
          }}
          onBlocked={() => {
            patchSessionList((items) => items.filter((item) => item.author.id !== post.author.id))
            onGone()
          }}
        />
      </LazySheet>
    </>
  )
}

function smoothScroll(): ScrollBehavior {
  return scrollBehavior()
}

/** 剪贴板用不了（不安全的上下文、浏览器拒绝）：把地址放进只读输入框，聚焦即全选，手动复制 */
function ManualCopy({ url, isMine, onClose }: { url: string; isMine: boolean; onClose: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [url])
  return (
    <div className="state-in px-3 pt-2 pb-1" data-testid="post-share-manual">
      <label htmlFor="post-share-url" className="block text-xs text-text-secondary text-pretty">
        没能自动复制，长按或全选下面的地址复制
      </label>
      {isMine ? (
        <p className="mt-1 text-xs text-text-secondary text-pretty" data-testid="post-share-local-note">
          这条帖子只存在这台设备上，别人暂时打不开
        </p>
      ) : null}
      <div className="mt-1 flex items-center gap-2">
        <input
          ref={inputRef}
          id="post-share-url"
          readOnly
          value={url}
          onFocus={(event) => event.currentTarget.select()}
          className="focus-ring h-11 min-w-0 flex-1 rounded-card bg-subtle px-3 text-base outline-none"
        />
        <Button variant="text" onClick={onClose}>
          好了
        </Button>
      </div>
    </div>
  )
}

/** 「已促成 N 个信号」的 id：「转成信号」按钮用 aria-describedby 指向它（一页只有一篇帖子） */
const SIGNAL_COUNT_ID = 'post-signal-count'
/** 0 个时按钮的说明，只给读屏（看得见的说明在广场副标题） */
const CONVERT_HINT_ID = 'post-convert-desc'

/**
 * 「转成信号」（DATA §27.5）：这页的主按钮，任何人的帖子都有（自己的、演示帖也有）。点了打开按这篇预填的发起抽屉：
 * 有切片直达第 ③ 步，两步发出；没有切片停在第 ① 步。
 * 三种宽度都挂在吸顶页头最右（手机左右 16，≥768 左右 20）：3:4 媒体在手机上占满第一屏，放在正文后面要往下滚才看得到
 * （design 审查 A-1）。shrink-0：页头挤的时候先截断名字，按钮不变形。
 * ≥768 按钮左侧再放一份「已促成 N 个信号」：转完回到帖子，第一屏就看得到数字加 1（元信息行那份在第一屏外，A-6）；
 * 这份只是视觉副本，不进读屏，id 与 data-testid 只在元信息行那份
 */
function ConvertAction({ post }: { post: PostView }) {
  const { composeFromPost } = useShell()
  const counted = post.signalCount > 0
  return (
    <div className="ml-auto flex shrink-0 items-center gap-3">
      {counted ? (
        <span aria-hidden className="tnum hidden text-xs text-text-secondary md:inline">
          已促成 {post.signalCount} 个信号
        </span>
      ) : (
        <span id={CONVERT_HINT_ID} className="sr-only">
          {post.slice ? '按这篇发一条信号，附近的人能看到' : '选个切片，按这篇发一条信号'}
        </span>
      )}
      <Button
        className="px-4 md:px-5"
        data-testid="post-to-signal"
        aria-haspopup="dialog"
        aria-describedby={counted ? SIGNAL_COUNT_ID : CONVERT_HINT_ID}
        onClick={() => composeFromPost(post)}
      >
        转成信号
      </Button>
    </div>
  )
}

/** 「已促成 N 个信号」：元信息行末尾，三种宽度都在；0 不显示（DATA §27.5） */
function SignalCount({ post }: { post: PostView }) {
  return (
    <span id={SIGNAL_COUNT_ID} className="tnum" data-testid="post-signal-count" data-count={post.signalCount}>
      已促成 {post.signalCount} 个信号
    </span>
  )
}

/**
 * 自己的帖子：点「删除」原地展开二次确认（同「结束」信号的样式），焦点移到「先不」。
 * 这一段在贴底的操作条正上方：展开后变高的部分会落到操作条后面，所以展开时把整段滚到操作条之上（scroll-mb 让出操作条的高度）
 */
function DeleteSection({ post, onDeleted }: { post: PostView; onDeleted: () => void }) {
  const mode = useDataMode()
  const onDevice = mode === 'local'
  const { visitorId } = useShell()
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const deleteRef = useRef<HTMLButtonElement>(null)
  const sectionRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!confirming) return
    cancelRef.current?.focus({ preventScroll: true })
    sectionRef.current?.scrollIntoView({ block: 'nearest' })
  }, [confirming])

  async function confirmDelete() {
    if (deleting) return
    setDeleting(true)
    try {
      await data.deletePost(visitorId, post.id)
      // 数据层连带删了这篇的同感、收藏记录（DATA §25.1）：本机保留的那份跟着更新
      void persistPostMarks(visitorId)
      void persistComments(visitorId)
      // 转换记录也连带删了（DATA §27.1）
      void persistPostConversions(visitorId)
      const cleared = await removeLocalPost(post)
      if (plazaSession.lastList) {
        plazaSession.lastList = {
          ...plazaSession.lastList,
          items: plazaSession.lastList.items.filter((item) => item.id !== post.id),
        }
      }
      plazaSession.returnTo = null
      toast(cleared ? '帖子已删除' : '帖子已删除，但这台设备上的副本没清掉，刷新后可能还会出现', { id: 'post-deleted' })
      onDeleted()
    } catch (error) {
      toast.error(reasonOf(error, '没删掉，请稍后重试'), { id: 'post-deleted' })
      setDeleting(false)
    }
  }

  return (
    <section
      ref={sectionRef}
      aria-label="我的帖子"
      // 操作条 53 + 安全区 + 站点标识，再留 16
      className="mt-3 scroll-mb-[calc(69px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]"
      data-testid="post-owner"
    >
      {confirming ? (
        <div className="state-in">
          <p className="text-xs text-text-secondary text-pretty">
            {onDevice
              ? `删除这篇帖子？${post.video ? '视频也会从这台设备上删掉，' : post.images.length > 0 ? '图片也会从这台设备上删掉，' : ''}删了找不回来。`
              : `删除这篇帖子？${post.video ? '视频也会一起删掉，' : post.images.length > 0 ? '图片也会一起删掉，' : ''}删了找不回来。`}
          </p>
          <div className="mt-2 flex justify-end gap-2">
            <Button
              ref={cancelRef}
              variant="text"
              onClick={() => {
                setConfirming(false)
                requestAnimationFrame(() => deleteRef.current?.focus())
              }}
            >
              先不
            </Button>
            <Button
              variant="danger"
              className="px-6"
              data-testid="post-delete-confirm"
              aria-disabled={deleting || undefined}
              onClick={() => void confirmDelete()}
            >
              {deleting ? '正在删除…' : '确定删除'}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 text-xs text-text-secondary text-pretty">
            {/* 浏览数只给作者（DATA §38.5）：viewCount 不为 null 才显示 */}
            {/* 0 次时不抬到主文字层级：和说明同级的次级色小字（design-v1.1-6 L-3） */}
            {post.viewCount !== null ? (
              <span
                className={cx('mb-0.5 block tnum', post.viewCount > 0 ? 'text-sm text-text' : 'text-xs text-text-secondary')}
                data-testid="post-view-count"
                data-count={post.viewCount}
              >
                {post.viewCount} 次浏览
              </span>
            ) : null}
            {onDevice ? '这篇是你发的，只存在这台设备上。' : '这篇是你发的。'}
            {post.viewCount !== null ? '浏览数只有你看得到。' : ''}
          </p>
          <Button
            ref={deleteRef}
            variant="text"
            className="text-danger!"
            data-testid="post-delete"
            onClick={() => setConfirming(true)}
          >
            删除
          </Button>
        </div>
      )}
    </section>
  )
}

function DetailSkeleton() {
  return (
    <div role="status" aria-label="正在打开帖子" className="motion-safe:animate-pulse">
      <div className="md:px-4 md:pt-4">
        <div className="mx-auto aspect-[3/4] bg-subtle md:rounded-card" style={{ width: carouselWidth('3:4') }} />
      </div>
      <div className="flex flex-col gap-2 px-4 pt-4">
        <span className="h-4 w-4/5 rounded-full bg-subtle" />
        <span className="h-4 w-3/5 rounded-full bg-subtle" />
        <span className="mt-2 h-3 w-1/3 rounded-full bg-subtle" />
      </div>
    </div>
  )
}
