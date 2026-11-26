import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { FootprintStats } from '@/app/me/FootprintPage'
import { useFootprint } from '@/app/me/useFootprint'
import { footprintPath } from '@/app/me/achievements'
import { Button } from '@/components/Button'

/**
 * 「我的」页的组局足迹摘要（DATA §38.5、§39.3）：四个数一行（各自可点，进本月 / 全部 / 切片 / 搭子钻取页）
 * + 「成就与碰面记录」入口（已解锁 k/6）。搭子名单已从「我的」搬进 `/me/footprint/buddies`。
 */
export function FootprintSummary() {
  const { state, reload } = useFootprint()
  const unlocked = state.status === 'ready' ? state.view.achievements.filter((a) => a.unlockedAt !== null).length : null

  return (
    <section aria-labelledby="me-footprint" className="mt-8" data-testid="me-footprint">
      <h2 id="me-footprint" className="mb-2 px-4 text-xs text-text-secondary">
        组局足迹
      </h2>
      <div className="overflow-hidden rounded-card bg-surface">
        {state.status === 'loading' ? (
          <div role="status" aria-label="正在加载组局足迹" className="h-[72px] motion-safe:animate-pulse bg-surface" />
        ) : state.status === 'error' ? (
          <div className="flex items-center gap-3 py-2 pr-2 pl-4">
            <p role="alert" className="min-w-0 flex-1 text-xs text-text-secondary text-pretty">
              没加载出来：{state.reason}
            </p>
            <Button variant="text" onClick={reload}>
              重试
            </Button>
          </div>
        ) : (
          <FootprintStats view={state.view} className="rounded-none" />
        )}
        <Link
          to={footprintPath()}
          state={{ fromApp: true }}
          data-testid="me-footprint-entry"
          className="focus-ring-inset flex min-h-11 w-full items-center gap-3 border-t border-line px-4 py-3 text-sm transition-[transform,background-color] duration-press ease-soft hover:bg-subtle active:scale-[0.99]"
        >
          <span className="flex-1">成就与碰面记录</span>
          {unlocked !== null ? (
            <span className="shrink-0 text-xs text-text-secondary tnum">已解锁 {unlocked} / {state.status === 'ready' ? state.view.achievements.length : 6}</span>
          ) : null}
          <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
        </Link>
      </div>
      <p className="mt-2 px-4 text-xs text-text-secondary text-pretty">搭子和足迹只有你自己看得到。</p>
    </section>
  )
}
