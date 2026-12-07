import { Suspense, useEffect, useState, useSyncExternalStore } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { CloudOff, FileQuestion, MapPin } from 'lucide-react'
import { DataError, fetchPublicPostPreview, type PublicPostPreview } from '@/data'
import { useDataMode } from '@/app/dataMode'
import { buildLoginUrl } from '@/app/login/loginReturn'
import { MediaViewer } from '@/app/lazySheets'
import { categoryLabel } from '@/app/plaza/categories'
import { PostCarousel } from '@/app/plaza/PostCarousel'
import { PostVideoPlayer } from '@/app/plaza/PostVideoPlayer'
import { TextCover } from '@/app/plaza/TextCover'
import { carouselWidth, firstLine } from '@/app/plaza/postLayout'
import { BrandLockup } from '@/components/BrandMark'
import { Button } from '@/components/Button'
import { DemoBadge } from '@/components/DemoBadge'
import { EmptyState } from '@/components/EmptyState'
import { formatActivityAgo, formatRecordTime } from '@/components/format'
import { GsEmojiText } from '@/components/gsEmojiText'
import { closeMediaViewer, getMediaViewerSnapshot, subscribeMediaViewer } from '@/components/mediaViewerBus'
import { SliceIcon } from '@/components/SliceIcon'
import { sliceMeta } from '@/components/slices'
import { useNow } from '@/components/useNow'
import { VisitorAvatar } from '@/components/VisitorAvatar'
import { DEFAULT_PLACE } from '@/lib/location'
import { storage } from '@/app/storage'

type PreviewState =
  | { status: 'loading' }
  | { status: 'ready'; post: PublicPostPreview }
  | { status: 'missing' }
  | { status: 'error'; reason: string }

function PreviewMediaViewerHost() {
  const snapshot = useSyncExternalStore(subscribeMediaViewer, getMediaViewerSnapshot, () => null)
  useEffect(() => () => closeMediaViewer(), [])
  if (!snapshot) return null
  return (
    <Suspense fallback={null}>
      <MediaViewer key={snapshot.id} payload={snapshot.payload} />
    </Suspense>
  )
}

/**
 * V1.4-5 D1 单帖只读分享落地页（docs/data/v1.4-5-no-guest.md §2）：
 * - 未登录用户通过分享卡 / 链接直达 `/plaza/:postId` 时渲染本页，不挂载 `AppShell` 主导航；
 * - 仅展示图文 / 视频 / 纯文字封面 + 作者头像与昵称 + 分区 / 模糊地标 / 正文；
 * - 严禁渲染评论区、点赞 / 收藏 / 转信号 / 举报等互动入口，作者不可点击进主页；
 * - 顶部「登录 / 注册」与底部吸底「登录查看更多」均跳 `/login?from=/plaza/:postId`，登录后自动回跳完整帖子页。
 */
export function PublicPostPreviewPage({ postId }: { postId: string }) {
  const dataMode = useDataMode()
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const now = useNow(false)
  const [state, setState] = useState<PreviewState>({ status: 'loading' })
  const [reloadTick, setReloadTick] = useState(0)

  const loginUrl = buildLoginUrl(`${pathname}${search}`)

  useEffect(() => {
    let alive = true
    const load = async () => {
      if (dataMode === 'local') {
        const [{ syncDemoPosts }, { restoreLocalPostsOnce }] = await Promise.all([
          import('@/app/plaza/plazaSession'),
          import('@/app/plaza/localPosts'),
        ])
        syncDemoPosts(DEFAULT_PLACE.cityId, storage.getDemoHidden())
        const localOwner = storage.getVisitorId()
        if (localOwner) {
          await restoreLocalPostsOnce(localOwner).catch(() => undefined)
        }
      }
      return fetchPublicPostPreview(postId, dataMode)
    }

    void load().then(
      (post) => {
        if (!alive) return
        setState(post ? { status: 'ready', post } : { status: 'missing' })
      },
      (error: unknown) => {
        if (!alive) return
        const reason = error instanceof DataError ? error.reason : '网络开小差了，请稍后重试'
        setState({ status: 'error', reason })
      },
    )
    return () => {
      alive = false
    }
  }, [postId, dataMode, reloadTick])

  const post = state.status === 'ready' ? state.post : null
  const sliceInfo = post?.slice ? sliceMeta(post.slice) : null
  const label = post ? (post.title ?? firstLine(post.text) ?? '引力切片广场帖子') : '引力切片广场帖子'

  return (
    <div
      data-testid="public-post-preview"
      className="min-h-dvh w-full bg-bg text-text"
    >
      {/* 极简顶栏：品牌标志 + 登录 / 注册 */}
      <header className="sticky top-0 z-20 border-b border-line bg-bg/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 w-full max-w-[680px] items-center justify-between gap-3 px-4">
          <Link
            to="/login"
            aria-label="前往引力切片登录页"
            className="focus-ring inline-flex min-h-11 items-center rounded-card"
          >
            <BrandLockup size="md" />
          </Link>
          <Link
            to={loginUrl}
            data-testid="public-post-header-login"
            className="focus-ring inline-flex min-h-11 items-center rounded-card px-3 text-sm font-medium text-text transition-opacity duration-micro hover:opacity-75"
          >
            登录 / 注册
          </Link>
        </div>
      </header>

      <main
        id="main-content"
        className={
          post
            ? 'mx-auto w-full max-w-[680px] pb-[calc(env(safe-area-inset-bottom)+108px)] md:pt-4'
            : 'mx-auto w-full max-w-[680px] pb-12 md:pt-4'
        }
      >
        {state.status === 'loading' ? (
          <div role="status" aria-label="正在加载帖子" className="motion-safe:animate-pulse px-4 pt-4">
            <div
              className="mx-auto aspect-[3/4] rounded-card bg-subtle"
              style={{ width: carouselWidth('3:4') }}
            />
            <div className="mt-4 space-y-2.5">
              <div className="h-4 w-4/5 rounded-full bg-subtle" />
              <div className="h-4 w-3/5 rounded-full bg-subtle" />
              <div className="h-3 w-1/3 rounded-full bg-subtle" />
            </div>
          </div>
        ) : state.status === 'missing' ? (
          <div className="px-4 pt-10">
            <div className="rounded-card border border-line bg-surface">
              <EmptyState
                icon={FileQuestion}
                headingAs="h1"
                title="这篇帖子暂不可查看或已删除"
                description="登录后可在引力切片发现更多同城日常与即时线下局。"
                action={
                  <Button
                    type="button"
                    variant="primary"
                    onClick={() => navigate('/login')}
                    className="px-6"
                  >
                    登录探索引力切片
                  </Button>
                }
              />
            </div>
          </div>
        ) : state.status === 'error' ? (
          <div className="px-4 pt-10">
            <div className="rounded-card border border-line bg-surface">
              <EmptyState
                icon={CloudOff}
                headingAs="h1"
                title="暂时没连上"
                description={state.reason}
                action={
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      setState({ status: 'loading' })
                      setReloadTick((t) => t + 1)
                    }}
                    className="px-6"
                  >
                    重试
                  </Button>
                }
              />
            </div>
          </div>
        ) : post ? (
          <article className="md:overflow-hidden md:rounded-card md:border md:border-line md:bg-surface">
            {/* 媒体区：桌面收敛媒体最大宽度让标题与正文留在首屏，纯文字封面补底边距（design-v1.4-5 L-1 / L-4） */}
            <div className="bg-subtle/40 pb-4 md:py-4">
              {post.video ? (
                <div className="mx-auto md:max-w-[460px]">
                  <div className="mx-auto" style={{ maxWidth: carouselWidth(post.aspect) }}>
                    <PostVideoPlayer
                      video={post.video}
                      aspect={post.aspect}
                      label={label}
                      postId={post.id}
                    />
                  </div>
                </div>
              ) : post.images.length > 0 ? (
                <div className="mx-auto md:max-w-[460px]">
                  <PostCarousel
                    images={post.images}
                    aspect={post.aspect}
                    label={label}
                    postId={post.id}
                  />
                </div>
              ) : (
                <div className="mx-auto px-4 pt-4 md:max-w-[460px] md:px-0 md:pt-0">
                  <div className="mx-auto overflow-hidden rounded-card" style={{ maxWidth: carouselWidth('3:4') }}>
                    <TextCover post={post} />
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-4 px-4 py-5 md:px-6">
              {/* 作者信息行：仅纯展示头像与昵称，禁止点击跳转个人主页（D1 约束） */}
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5" data-testid="public-post-author">
                  <VisitorAvatar
                    seed={post.authorAvatarSeed}
                    avatarUrl={post.authorAvatarUrl}
                    size={32}
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-text">{post.authorName}</span>
                      {post.isDemo ? <DemoBadge /> : null}
                    </div>
                    <p className="text-xs text-text-secondary tnum">
                      <time dateTime={post.createdAt} title={formatRecordTime(post.createdAt)}>
                        {formatActivityAgo(post.createdAt, now)}
                      </time>
                      {post.editedAt ? ' · 已编辑' : ''}
                    </p>
                  </div>
                </div>

                <span className="shrink-0 rounded-full bg-subtle px-2.5 py-1 text-xs text-text-secondary">
                  {categoryLabel(post.category)}
                </span>
              </div>

              {/* 标题与正文（无标题帖补充 sr-only h1，保证页面大纲完整，design-v1.4-5 M-2） */}
              {post.title ? (
                <h1 className="text-lg font-semibold leading-snug text-text text-balance">{post.title}</h1>
              ) : (
                <h1 className="sr-only">{label}</h1>
              )}

              {post.text ? (
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-text">
                  <GsEmojiText text={post.text} />
                </p>
              ) : null}

              {/* 切片、模糊地标与只读话题标签（零坐标、零跳转） */}
              {sliceInfo || post.placeLabel || (post.tags && post.tags.length > 0) ? (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {sliceInfo ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-subtle px-2.5 py-1 text-xs text-text-secondary">
                      <SliceIcon slice={sliceInfo.key} size={16} />
                      <span>{sliceInfo.name}</span>
                    </span>
                  ) : null}
                  {post.placeLabel ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-subtle px-2.5 py-1 text-xs text-text-secondary">
                      <MapPin size={13} strokeWidth={1.5} aria-hidden />
                      <span>{post.placeLabel}</span>
                    </span>
                  ) : null}
                  {post.tags?.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center rounded-full bg-subtle px-2.5 py-1 text-xs text-text-secondary"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              ) : null}

              {/* 明确只读边界说明（无评论区、无互动按钮） */}
              <div className="rounded-card border border-line bg-subtle/40 px-4 py-3 text-xs text-text-secondary">
                当前为分享只读预览，登录后可查看评论、同感收藏，或一键转成同城信号约人同行。
              </div>
            </div>
          </article>
        ) : null}
      </main>

      {/* 底部吸底转化条：仅在帖子就绪时渲染，避免 404/异常态出现双主按钮与矛盾文案（design-v1.4-5 M-1） */}
      {post ? (
        <footer className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 backdrop-blur-sm">
          <div className="mx-auto flex w-full max-w-[680px] items-center justify-between gap-3 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)]">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-text">想看评论或一起约个局？</p>
              <p className="truncate text-xs text-text-secondary">登录后自动回到这篇帖子</p>
            </div>
            <Button
              type="button"
              variant="primary"
              data-testid="public-post-login-cta"
              onClick={() => navigate(loginUrl)}
              className="shrink-0 px-5"
            >
              登录查看更多
            </Button>
          </div>
        </footer>
      ) : null}

      <PreviewMediaViewerHost />
    </div>
  )
}
