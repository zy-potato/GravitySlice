import { useEffect, useRef } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { CircleUser, Images, MessageCircle, Plus, Radar, type LucideIcon } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { useShell } from '@/app/shell/ShellContext'
import { RightRail } from '@/app/shell/RightRail'
import { BrandLockup, BrandMark } from '@/components/BrandMark'

interface NavItem {
  to: string
  label: string
  icon: LucideIcon
}

const NAV: readonly NavItem[] = [
  { to: '/', label: '附近', icon: Radar },
  { to: '/plaza', label: '广场', icon: Images },
  { to: '/messages', label: '消息', icon: MessageCircle },
  { to: '/me', label: '我的', icon: CircleUser },
]

const press = 'transition-[transform,background-color,color] duration-press ease-soft active:scale-[0.97]'

/**
 * 应用外壳：一套导航，三种宽度（DESIGN §4）。
 * - 手机 <768：单列 + 底部标签栏 + 右下「发起」
 * - 平板 768–1023：左侧 80px 图标栏 + 内容列
 * - 电脑 ≥1024：三栏（左 品牌/导航/发起 · 中 页面 · 右 位置卡/我的信号/怎么玩/演示说明）
 * 三套导航按宽度只显示一套（display:none 的不进可访问树）。DOM 顺序：跳转链接 → 侧栏 → 内容 → 右栏 → 底部标签栏，
 * 与各宽度下的视觉顺序一致。
 */
export function AppShell({ focusTitleOnMount }: { focusTitleOnMount: boolean }) {
  const { pathname } = useLocation()
  const prevPath = useRef<string | null>(null)

  // 换页：回到顶部，焦点交给新页面的 h1（读屏会念出页面名）；刚从首屏进入时同样接住焦点。
  // 按「上一次路径」判断而不是「挂载过没有」：StrictMode 下 effect 重跑时路径没变，直接跳过，不会刷新就抢焦点。
  useEffect(() => {
    const prev = prevPath.current
    prevPath.current = pathname
    if (prev === pathname) return
    if (prev === null && (!focusTitleOnMount || document.activeElement !== document.body)) return
    if (prev !== null) window.scrollTo(0, 0)
    document.querySelector<HTMLElement>('#main-content h1')?.focus({ preventScroll: true })
  }, [pathname, focusTitleOnMount])

  return (
    <div className="lg:mx-auto lg:grid lg:max-w-[1024px] lg:grid-cols-[168px_minmax(0,1fr)_312px] lg:gap-x-6 lg:px-4 xl:max-w-[1224px] xl:grid-cols-[240px_600px_320px] xl:gap-x-8 xl:px-0">
      <a
        href="#main-content"
        className="focus-ring fixed top-2 left-2 z-50 -translate-y-24 rounded-card bg-surface px-4 py-3 text-sm font-medium focus:translate-y-0"
      >
        跳到页面内容
      </a>
      <TabletRail />
      <DesktopRail />
      <main
        id="main-content"
        tabIndex={-1}
        className="min-w-0 pb-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+var(--site-badge-reserve)+80px)] outline-none md:pb-[calc(env(safe-area-inset-bottom)+var(--site-badge-reserve)+80px)] md:pl-20 lg:pl-0"
      >
        <div className="mx-auto w-full max-w-[600px]">
          <Outlet />
        </div>
      </main>
      <RightRail />
      <MobileTabBar />
    </div>
  )
}

function ComposeLabel() {
  return (
    <>
      <Plus size={20} strokeWidth={1.5} aria-hidden />
      发起
    </>
  )
}

/** 手机：底部标签栏（实底 + 顶部 1px 分隔线，不用毛玻璃）+ 右下角发起按钮 */
function MobileTabBar() {
  const { openCompose } = useShell()
  return (
    <div className="md:hidden">
      <button
        type="button"
        onClick={openCompose}
        className={cx(
          'focus-ring fixed right-4 bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+var(--site-badge-reserve)+16px)] z-30',
          'inline-flex h-12 cursor-pointer items-center gap-2 rounded-full bg-accent pr-5 pl-4 text-sm font-medium text-on-accent shadow-float select-none',
          press,
        )}
      >
        <ComposeLabel />
      </button>
      <nav
        aria-label="主导航"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-bg pb-[calc(env(safe-area-inset-bottom)+var(--site-badge-reserve))]"
      >
        <ul className="flex h-(--tabbar-h)">
          {NAV.map(({ to, label, icon: Icon }) => (
            <li key={to} className="flex-1">
              <NavLink
                to={to}
                end
                className={({ isActive }) =>
                  cx(
                    'focus-ring flex h-full flex-col items-center justify-center gap-0.5 rounded-card text-xs',
                    press,
                    isActive ? 'font-medium text-text' : 'text-text-secondary',
                  )
                }
              >
                <Icon size={20} strokeWidth={1.5} aria-hidden />
                {label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  )
}

/** 平板：左侧 80px 图标栏（图标 + 13px 小字），发起为圆形主按钮 */
function TabletRail() {
  const { openCompose } = useShell()
  return (
    <div className="fixed inset-y-0 left-0 z-30 hidden w-20 flex-col items-center border-r border-line bg-bg pt-6 md:flex lg:hidden">
      {/* 品牌链接用 Link 而不是 NavLink：同一页只让导航项带 aria-current */}
      <Link
        to="/"
        aria-label="引力切片，回到附近"
        className={cx('focus-ring flex size-11 items-center justify-center rounded-card text-text', press)}
      >
        <BrandMark size={28} />
      </Link>
      <nav aria-label="主导航" className="mt-6">
        <ul className="flex flex-col gap-1">
          {NAV.map(({ to, label, icon: Icon }) => (
            <li key={to}>
              <NavLink
                to={to}
                end
                className={({ isActive }) =>
                  cx(
                    'focus-ring flex w-16 flex-col items-center gap-1 rounded-card py-2 text-xs',
                    press,
                    isActive ? 'bg-subtle font-medium text-text' : 'text-text-secondary hover:text-text',
                  )
                }
              >
                <Icon size={20} strokeWidth={1.5} aria-hidden />
                {label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <button
        type="button"
        onClick={openCompose}
        aria-label="发起"
        title="发起"
        className={cx(
          'focus-ring mt-4 flex size-12 cursor-pointer items-center justify-center rounded-full bg-accent text-on-accent',
          press,
        )}
      >
        <Plus size={20} strokeWidth={1.5} aria-hidden />
      </button>
    </div>
  )
}

/** 电脑：左栏 品牌标识 + 四项导航 + 发起；整栏吸顶，底部留空给站点标识 */
function DesktopRail() {
  const { openCompose } = useShell()
  return (
    <div className="sticky top-0 hidden h-dvh flex-col pt-6 lg:flex">
      <Link
        to="/"
        aria-label="引力切片，回到附近"
        className={cx('focus-ring flex h-11 items-center self-start rounded-card px-3', press)}
      >
        <BrandLockup />
      </Link>
      <nav aria-label="主导航" className="mt-6">
        <ul className="flex flex-col gap-1">
          {NAV.map(({ to, label, icon: Icon }) => (
            <li key={to}>
              <NavLink
                to={to}
                end
                className={({ isActive }) =>
                  cx(
                    'focus-ring flex h-12 items-center gap-3 rounded-card px-3 text-base',
                    press,
                    isActive
                      ? 'bg-subtle font-medium text-text'
                      : 'text-text-secondary hover:bg-subtle hover:text-text',
                  )
                }
              >
                <Icon size={20} strokeWidth={1.5} aria-hidden />
                {label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <button
        type="button"
        onClick={openCompose}
        className={cx(
          'focus-ring mt-6 inline-flex h-12 cursor-pointer items-center justify-center gap-2 rounded-card bg-accent px-4 text-base font-medium text-on-accent select-none',
          press,
        )}
      >
        <ComposeLabel />
      </button>
    </div>
  )
}
