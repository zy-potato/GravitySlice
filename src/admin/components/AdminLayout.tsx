import { useEffect, useRef, type ReactNode } from 'react'
import { clsx as cx } from 'clsx'
import { Activity, Bot, FileCheck2, Flag, Hash, LayoutDashboard, Layers, LogOut, Megaphone, ShieldAlert, Ticket, Users } from 'lucide-react'
import type { AdminStatsView } from '../client'

export type AdminModuleKey =
  | 'overview'
  | 'reports'
  | 'moderation'
  | 'agent'
  | 'users'
  | 'appeals'
  | 'collections'
  | 'ops'
  | 'slice-id'
  | 'announcements'
  | 'invites'

const NAV_ITEMS: ReadonlyArray<{
  key: AdminModuleKey
  label: string
  icon: typeof Flag
}> = [
  { key: 'overview', label: '数据总览', icon: LayoutDashboard },
  { key: 'reports', label: '举报队列', icon: Flag },
  { key: 'moderation', label: '机审队列', icon: ShieldAlert },
  { key: 'agent', label: 'Agent 工作台', icon: Bot },
  { key: 'users', label: '用户管理', icon: Users },
  { key: 'appeals', label: '申诉处理', icon: FileCheck2 },
  { key: 'collections', label: '精选专题', icon: Layers },
  { key: 'ops', label: '运维与漏斗', icon: Activity },
  { key: 'slice-id', label: '靓号指派', icon: Hash },
  { key: 'announcements', label: '公告横幅', icon: Megaphone },
  { key: 'invites', label: '内测邀请码', icon: Ticket },
]

export interface AdminLayoutProps {
  active: AdminModuleKey
  stats: AdminStatsView | null
  onSelect: (key: AdminModuleKey) => void
  onLock: () => void
  children: ReactNode
}

function badgeCountFor(key: AdminModuleKey, stats: AdminStatsView | null): number {
  if (!stats) return 0
  if (key === 'reports') return stats.openTargets
  if (key === 'appeals') return stats.pendingAppeals
  if (key === 'users') return stats.activePenalties
  return 0
}

/**
 * 后台主框架（plan-v1.2-7 §1.2 + DESIGN §4）：
 * ≥1024px 左侧 200px 实底导航栏 + 内容区；<1024px 顶部横向 Tab 栏。
 * 选中态使用 --subtle 底色 + 主文字色（不用强调色），首个可聚焦元素为跳到主要内容链接。
 * V1.3-6b：手机横向导航切换后把当前项滚进可视区（从页面内跳转「查看用户」时当前项可能在屏外）。
 */
export function AdminLayout({ active, stats, onSelect, onLock, children }: AdminLayoutProps) {
  const mobileNavRef = useRef<HTMLElement>(null)

  useEffect(() => {
    const nav = mobileNavRef.current
    const current = nav?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!nav || !current || nav.clientWidth === 0) return
    // 只滚导航条自身，不用 scrollIntoView（会连带滚动整页）；nav 已设 relative，offsetLeft 直接相对 nav（code-v1.3-6b L-2）
    const left = current.offsetLeft
    const right = left + current.offsetWidth
    if (left < nav.scrollLeft + 8) nav.scrollLeft = Math.max(0, left - 8)
    else if (right > nav.scrollLeft + nav.clientWidth - 8) nav.scrollLeft = right - nav.clientWidth + 8
  }, [active])

  return (
    <div className="min-h-dvh bg-bg text-text lg:flex">
      <a
        href="#admin-main"
        className="focus-ring sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-card focus:bg-surface focus:px-4 focus:py-2.5 focus:text-sm focus:font-medium focus:text-text focus:shadow-float"
      >
        跳到主要内容
      </a>

      {/* 电脑端左侧 200px 导航 */}
      <aside className="hidden w-[200px] shrink-0 flex-col border-r border-line bg-bg px-3 py-5 lg:sticky lg:top-0 lg:flex lg:h-dvh">
        <div className="mb-5 px-3">
          <div className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-accent" aria-hidden />
            <span className="text-base font-semibold tracking-tight">引力切片</span>
          </div>
          <p className="mt-0.5 text-xs text-text-secondary">管理后台</p>
        </div>

        <nav aria-label="后台导航" className="flex flex-1 flex-col gap-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon
            const selected = active === item.key
            const badge = badgeCountFor(item.key, stats)
            return (
              <button
                key={item.key}
                type="button"
                data-testid={`admin-nav-${item.key}`}
                aria-current={selected ? 'page' : undefined}
                onClick={() => onSelect(item.key)}
                className={cx(
                  'focus-ring flex min-h-11 w-full cursor-pointer items-center justify-between rounded-card px-3 text-sm transition-colors duration-micro',
                  selected ? 'bg-subtle font-medium text-text' : 'text-text-secondary hover:bg-subtle hover:text-text',
                )}
              >
                <span className="flex items-center gap-2.5">
                  <Icon size={18} strokeWidth={1.5} aria-hidden />
                  <span>{item.label}</span>
                </span>
                {badge > 0 ? (
                  <span className="rounded-full border border-line-strong bg-surface px-2 py-0.5 text-xs font-medium text-text tnum">
                    {badge}
                  </span>
                ) : null}
              </button>
            )
          })}
        </nav>

        <div className="mt-auto border-t border-line pt-3">
          <button
            type="button"
            data-testid="admin-lock-btn"
            onClick={onLock}
            className="focus-ring flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-card px-3 text-sm text-text-secondary hover:bg-subtle hover:text-text"
          >
            <LogOut size={18} strokeWidth={1.5} aria-hidden />
            <span>锁定退出</span>
          </button>
        </div>
      </aside>

      {/* <1024px 顶部紧凑标题 + 横向导航 */}
      <header className="border-b border-line bg-bg lg:hidden">
        <div className="flex h-12 items-center justify-between px-4">
          <div className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full bg-accent" aria-hidden />
            <span className="text-sm font-semibold">引力切片 · 后台</span>
          </div>
          <button
            type="button"
            data-testid="admin-lock-btn-mobile"
            onClick={onLock}
            className="focus-ring inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-card px-3 text-xs text-text-secondary hover:bg-subtle hover:text-text"
          >
            <LogOut size={18} strokeWidth={1.5} aria-hidden />
            <span>退出</span>
          </button>
        </div>
        <nav
          ref={mobileNavRef}
          aria-label="后台导航（移动端）"
          className="relative flex gap-1 overflow-x-auto px-2 pb-2 [scrollbar-width:none]"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon
            const selected = active === item.key
            const badge = badgeCountFor(item.key, stats)
            return (
              <button
                key={item.key}
                type="button"
                data-testid={`admin-mobile-nav-${item.key}`}
                aria-current={selected ? 'page' : undefined}
                onClick={() => onSelect(item.key)}
                className={cx(
                  'focus-ring-inset inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-card px-3 text-xs transition-colors duration-micro',
                  selected ? 'bg-subtle font-medium text-text' : 'text-text-secondary hover:text-text',
                )}
              >
                <Icon size={18} strokeWidth={1.5} aria-hidden />
                <span>{item.label}</span>
                {badge > 0 ? (
                  <span className="rounded-full border border-line-strong bg-surface px-1.5 text-xs leading-5 font-medium text-text tnum">
                    {badge}
                  </span>
                ) : null}
              </button>
            )
          })}
        </nav>
      </header>

      <main id="admin-main" className="min-w-0 flex-1">
        {children}
      </main>
    </div>
  )
}
