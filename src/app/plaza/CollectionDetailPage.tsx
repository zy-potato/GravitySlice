import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Layers } from 'lucide-react'
import { fetchPlazaCollectionDetail, type PlazaCollectionDetailView } from '@/data'
import { useDataMode } from '@/app/dataMode'
import { useShell } from '@/app/shell/ShellContext'
import { PostCard } from '@/app/plaza/PostCard'
import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { PageHeader } from '@/components/PageHeader'

/**
 * V1.3-2 P7：广场官方精选专题详情页（懒加载路由 `/plaza/collections/:slug`，不进主站首包）。
 */
export function CollectionDetailPage() {
  const { slug = '' } = useParams<{ slug: string }>()
  const navigate = useNavigate()
  const mode = useDataMode()
  const { visitorId } = useShell()
  const [state, setState] = useState<
    | { status: 'loading' }
    | { status: 'not_found' }
    | { status: 'error'; reason: string }
    | { status: 'ready'; data: PlazaCollectionDetailView }
  >({ status: 'loading' })

  useEffect(() => {
    let alive = true
    fetchPlazaCollectionDetail(slug, mode, visitorId)
      .then((detail) => {
        if (!alive) return
        if (!detail) setState({ status: 'not_found' })
        else setState({ status: 'ready', data: detail })
      })
      .catch(() => {
        if (!alive) return
        setState({ status: 'error', reason: '专题加载失败，请稍后重试' })
      })
    return () => {
      alive = false
    }
  }, [slug, mode, visitorId])

  return (
    <div className="px-4 pb-8" data-testid="plaza-collection-detail">
      <div className="flex items-center gap-1">
        <Link
          to="/plaza"
          aria-label="返回广场"
          className="focus-ring inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-card text-text-secondary hover:bg-subtle hover:text-text"
        >
          <ArrowLeft size={20} strokeWidth={1.5} />
        </Link>
        <div className="min-w-0 flex-1">
          <PageHeader title={state.status === 'ready' ? state.data.title : '精选专题'} />
        </div>
      </div>

      {state.status === 'loading' ? (
        <div className="mt-4 space-y-3">
          <div className="h-20 animate-pulse rounded-card bg-subtle" />
          <div className="h-44 animate-pulse rounded-card bg-subtle" />
        </div>
      ) : null}

      {state.status === 'not_found' ? (
        <EmptyState
          icon={Layers}
          title="专题不存在或已下线"
          description="回到广场看看其他同城动态吧。"
          action={
            <Button variant="secondary" onClick={() => navigate('/plaza')}>
              返回广场
            </Button>
          }
        />
      ) : null}

      {state.status === 'error' ? (
        <EmptyState
          icon={Layers}
          title="暂时没加载出来"
          description={state.reason}
          action={
            <Button variant="secondary" onClick={() => navigate('/plaza')}>
              返回广场
            </Button>
          }
        />
      ) : null}

      {state.status === 'ready' ? (
        <div className="mt-2 space-y-4">
          {state.data.subtitle ? (
            <div className="rounded-card border border-line bg-surface px-4 py-3 text-sm text-text-secondary">
              {state.data.subtitle}
            </div>
          ) : null}

          {state.data.items.length === 0 ? (
            <EmptyState icon={Layers} title="专题里暂时还没有帖子" description="稍后再来看看官方策展更新。" />
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {state.data.items.map((post) => (
                <PostCard
                  key={post.id}
                  post={post}
                  layout="grid"
                  onOpen={(postId) => navigate(`/plaza/${postId}`)}
                />
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}
