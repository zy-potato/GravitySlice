import { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ChevronLeft, CloudOff, Heart, Star, type LucideIcon } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { DataError, data, type PostMarkKind, type PostView } from '@/data'
import { storage } from '@/app/storage'
import { restoreLocalPostsOnce } from '@/app/plaza/localPosts'
import { PostFeed, PostFeedSkeleton } from '@/app/plaza/PostCard'
import { demoPostCityOf, syncDemoPosts } from '@/app/plaza/plazaSession'
import { usePostToggles, type PostPatch } from '@/app/plaza/usePostToggles'
import { useShell } from '@/app/shell/ShellContext'
import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'

type Feed = { status: 'loading' } | { status: 'error'; reason: string } | { status: 'ready'; items: PostView[] }

interface PageCopy {
  title: string
  note: string
  emptyIcon: LucideIcon
  emptyTitle: string
  emptyText: string
  testId: string
}

const COPY: Record<PostMarkKind, PageCopy> = {
  liked: {
    title: '我的同感',
    note: '点过同感的帖子，最近点的在前。别人只看得到同感的数量，看不到是谁点的。',
    emptyIcon: Heart,
    emptyTitle: '还没有点过同感',
    emptyText: '在广场看到有共鸣的帖子，点一下心形，就会收在这里。',
    testId: 'marked-liked',
  },
  favorited: {
    title: '我的收藏',
    note: '收藏夹只有你自己看得到；收藏时作者会在通知里看到是你。',
    emptyIcon: Star,
    emptyTitle: '还没有收藏',
    emptyText: '在帖子里点「收藏」，想再看时来这里找。',
    testId: 'marked-favorited',
  },
}

/** 从「我的」点进来的，返回键回上一页；直接打开链接的回「我的」 */
export interface MarkedRouteState {
  fromMe?: boolean
}

const press = 'transition-transform duration-press ease-soft active:scale-[0.97]'

/**
 * 我的同感 `/me/liked`、我的收藏 `/me/favorites`（DATA §25.3）：广场同一种卡片，点进详情。
 * 每次打开重新取：在详情里取消了同感或收藏，回来那篇就不在了；在本页卡片上取消同感，这次先留在原处（显示为没点过），免得点错了找不回来。
 * 只列此刻对本人可见的帖子（拉黑、举报过、删掉的、演示帖被清掉的都不出现），以数据层为准。
 */
export function MarkedPostsPage({ kind }: { kind: PostMarkKind }) {
  const copy = COPY[kind]
  const { visitorId, location } = useShell()
  const demoCityId = location.origin ? demoPostCityOf(location.origin.point) : null
  const navigate = useNavigate()
  const routeState = useLocation().state as MarkedRouteState | null
  const [feed, setFeed] = useState<Feed>({ status: 'loading' })
  const [reloadTick, setReloadTick] = useState(0)

  useEffect(() => {
    let alive = true
    restoreLocalPostsOnce(visitorId)
      .then(() => {
        // 直接打开这页时演示帖还没生成：按与广场/详情页同一口径补上，收着的演示帖才看得到
        syncDemoPosts(demoCityId, storage.getDemoHidden())
        return data.listMarkedPosts(visitorId, kind)
      })
      .then(
        (items) => {
          if (alive) setFeed({ status: 'ready', items })
        },
        (error: unknown) => {
          if (alive) setFeed({ status: 'error', reason: error instanceof DataError ? error.reason : '网络开小差了，请稍后重试' })
        },
      )
    return () => {
      alive = false
    }
  }, [visitorId, kind, demoCityId, reloadTick])

  const patchPost = useCallback((postId: string, patch: PostPatch) => {
    setFeed((prev) =>
      prev.status === 'ready' ? { ...prev, items: prev.items.map((item) => (item.id === postId ? patch(item) : item)) } : prev,
    )
  }, [])
  const { toggleLike } = usePostToggles(visitorId, patchPost)

  function goBack() {
    if (routeState?.fromMe) navigate(-1)
    else navigate('/me')
  }

  return (
    <div data-testid={copy.testId}>
      <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-line bg-bg pr-4 pl-2">
        <button
          type="button"
          onClick={goBack}
          aria-label="返回我的"
          data-testid="marked-back"
          className={cx(
            'focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text',
            press,
          )}
        >
          <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
        </button>
        <h1 tabIndex={-1} className="min-w-0 truncate text-base font-semibold outline-none">
          {copy.title}
        </h1>
      </header>

      <div className="px-4 pt-3">
        <p className="mb-3 text-xs text-text-secondary text-pretty">{copy.note}</p>
        <p role="status" className="sr-only">
          {feed.status === 'ready' ? (feed.items.length > 0 ? `共 ${feed.items.length} 篇帖子` : '没有帖子') : ''}
        </p>
        <div aria-busy={feed.status === 'loading'}>
          {feed.status === 'loading' ? (
            <PostFeedSkeleton label={`正在加载${copy.title}`} />
          ) : feed.status === 'error' ? (
            <div className="rounded-card bg-surface" data-testid="marked-error">
              <EmptyState
                icon={CloudOff}
                title={`${copy.title}没加载出来`}
                description={feed.reason}
                action={
                  <Button
                    variant="secondary"
                    className="px-6"
                    onClick={() => {
                      setFeed({ status: 'loading' })
                      setReloadTick((tick) => tick + 1)
                    }}
                  >
                    重试
                  </Button>
                }
              />
            </div>
          ) : feed.items.length === 0 ? (
            <div className="rounded-card bg-surface" data-testid="marked-empty">
              <EmptyState
                icon={copy.emptyIcon}
                titleClassName="break-keep"
                title={copy.emptyTitle}
                description={copy.emptyText}
                action={
                  <Button variant="secondary" className="px-6" onClick={() => navigate('/plaza')}>
                    去广场看看
                  </Button>
                }
              />
            </div>
          ) : (
            <PostFeed posts={feed.items} onToggleLike={toggleLike} />
          )}
        </div>
      </div>
    </div>
  )
}
