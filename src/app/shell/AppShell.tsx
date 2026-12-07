import { lazy, Suspense, useEffect, useRef, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react'
import { Link, Outlet, useLocation, useMatch } from 'react-router-dom'
import { Images, MessageCircle, Plus, Radar, type LucideIcon } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { useDataMode } from '@/app/dataMode'
import { NAV_PRELOAD } from '@/app/lazyPages'
import { ComposeActionSheet, ComposeDrawer, MediaViewer } from '@/app/shell/entrySheets'
import { useShell } from '@/app/shell/ShellContext'
import { emitTabReselect, tabKeyForPath } from '@/app/shell/tabReselect'
import { closeMediaViewer, getMediaViewerSnapshot, subscribeMediaViewer } from '@/components/mediaViewerBus'
import { scrollBehavior } from '@/components/motionPreference'

const RightRail = lazy(() => import('@/app/shell/RightRail').then((m) => ({ default: m.RightRail })))
const AnnouncementBanner = lazy(() =>
  import('@/components/AnnouncementBanner').then((m) => ({ default: m.AnnouncementBanner })),
)
import { BrandLockup, BrandMark } from '@/components/BrandMark'
import { ChunkErrorBoundary } from '@/components/ChunkErrorBoundary'
import { LocalOnlyNote } from '@/components/LocalOnlyNote'
import { PageSkeleton } from '@/components/PageSkeleton'
import { UnreadBadge } from '@/components/UnreadBadge'
import { formatUnread } from '@/components/unread'
import { VisitorAvatar } from '@/components/VisitorAvatar'

interface NavItem {
  to: string
  label: string
  /** null =「我的」：图标位放本人头像（DESIGN §5.3），三种宽度一致 */
  icon: LucideIcon | null
  /** 只在路径完全相同时算当前项；「广场」「我的」不是：帖子详情、我的同感与收藏也算在内 */
  end: boolean
  /** 「消息」：显示互动通知未读徽标（DATA §34.6） */
  unread?: boolean
}

const NAV: readonly NavItem[] = [
  { to: '/', label: '附近', icon: Radar, end: true },
  { to: '/plaza', label: '广场', icon: Images, end: false },
  { to: '/messages', label: '消息', icon: MessageCircle, end: true, unread: true },
  // 「我的同感」「我的收藏」（`/me/liked`、`/me/favorites`）也属于「我的」
  { to: '/me', label: '我的', icon: null, end: false },
]

/** 「消息」的未读数（DATA §34.6、§35.5）：互动通知 + 正常私信（requests 绝不计入主导航红点）；其余导航项为 0 */
function useNavUnread(unread: boolean | undefined): number {
  const { notificationUnread, dmUnread } = useShell()
  return unread ? notificationUnread.total + dmUnread.normal : 0
}

/**
 * 导航项是否为当前项：路径匹配；接头房间与私信对话算「消息」（DESIGN §4）；统一搜索 `/search` 从广场进入，算「广场」（V1.1-5 遗留）
 */
function useNavActive(to: string, end: boolean, inRoom: boolean): boolean {
  const matched = useMatch({ path: to, end }) !== null
  const inSearch = useMatch({ path: '/search', end: true }) !== null
  return matched || (inRoom && to === '/messages') || (inSearch && to === '/plaza')
}

/** 悬停 / 按下 / 聚焦导航项时预取那一页的分块（DATA §40.4） */
function preloadProps(to: string) {
  const preload = NAV_PRELOAD[to]
  if (!preload) return {}
  const run = () => void preload()
  return { onPointerEnter: run, onPointerDown: run, onFocus: run }
}

/** 「发起」按钮：按下之前先把双选面板与发起抽屉的分块拉下来（V1.3-3） */
function preloadCompose() {
  void ComposeActionSheet.preload()
  void ComposeDrawer.preload()
}
const composePreload = {
  onPointerEnter: preloadCompose,
  onPointerDown: preloadCompose,
  onFocus: preloadCompose,
}

/** 一级页面（标题行）还是二级页（返回键吸顶条）：只决定懒加载骨架的样子 */
function skeletonVariant(pathname: string): 'top' | 'sub' {
  return pathname === '/plaza' || pathname === '/messages' || pathname === '/me' ? 'top' : 'sub'
}

/** 读屏：链接名后接「，n 条未读」（徽标本身对读屏隐藏） */
function UnreadSr({ count }: { count: number }) {
  return count > 0 ? <span className="sr-only">，{formatUnread(count)} 条未读</span> : null
}

/**
 * 导航图标位：普通项为 20px lucide 图标；「我的」为 20px 头像，选中时外圈 1.5px 主文字色描边（box-shadow，不占布局）。
 * badge > 0：未读徽标叠在图标右上角（手机标签栏、平板图标栏；电脑左栏的徽标放在行尾，不叠）
 */
function NavIcon({ icon: Icon, active, badge = 0 }: { icon: LucideIcon | null; active: boolean; badge?: number }) {
  const { me } = useShell()
  if (Icon)
    return (
      <span className="relative flex">
        <Icon size={20} strokeWidth={1.5} aria-hidden />
        <UnreadBadge count={badge} overlay className="absolute -top-2 left-3" testId="nav-unread-badge" />
      </span>
    )
  return (
    <span
      aria-hidden
      className={cx(
        'flex size-5 rounded-full transition-[box-shadow] duration-micro',
        active ? 'shadow-[0_0_0_1.5px_var(--text)]' : 'shadow-[0_0_0_1.5px_transparent]',
      )}
    >
      <VisitorAvatar seed={me.avatarSeed} avatarUrl={me.avatarUrl} size={20} />
    </span>
  )
}

interface RailLinkProps {
  to: string
  end: boolean
  /** 接头房间里：房间属于「消息」分区，「消息」项算当前项（DESIGN §4） */
  inRoom: boolean
  /** 「消息」：children 第二个参数拿到未读数 */
  unread?: boolean
  className: (active: boolean) => string
  children: (active: boolean, badge: number) => ReactNode
}

/**
 * 侧栏导航项（平板、电脑）。不用 NavLink：它只在路径完全匹配时给 aria-current，
 * 而房间页 `/meet/:id` 要把「消息」标为当前项。
 */
/** 再点当前 Tab：滚远回顶（不触发刷新）；已在顶部则广播刷新（V1.4-3 F5） */
function handleCurrentTabClick(event: MouseEvent<HTMLAnchorElement>, to: string, pathname: string) {
  if (pathname !== to) return
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
  event.preventDefault()
  if (window.scrollY > 12) {
    window.scrollTo({ top: 0, behavior: scrollBehavior() })
    return
  }
  const tabKey = tabKeyForPath(to)
  if (tabKey) emitTabReselect(tabKey)
}

/** 全局懒加载媒体查看器宿主（V1.4-3 F4）：未打开前不下载 MediaViewer 分块，零首包增量 */
function MediaViewerHost({ pathname }: { pathname: string }) {
  const snapshot = useSyncExternalStore(subscribeMediaViewer, getMediaViewerSnapshot, () => null)
  const prevPath = useRef(pathname)
  useEffect(() => {
    if (prevPath.current !== pathname) {
      prevPath.current = pathname
      closeMediaViewer()
    }
  }, [pathname])
  if (!snapshot) return null
  return (
    <Suspense fallback={null}>
      <MediaViewer key={snapshot.id} payload={snapshot.payload} />
    </Suspense>
  )
}

function RailLink({ to, end, inRoom, unread, className, children }: RailLinkProps) {
  const active = useNavActive(to, end, inRoom)
  const badge = useNavUnread(unread)
  const { pathname } = useLocation()
  return (
    <Link
      to={to}
      aria-current={active ? 'page' : undefined}
      onClick={(event) => handleCurrentTabClick(event, to, pathname)}
      className={className(active)}
      {...preloadProps(to)}
    >
      {children(active, badge)}
    </Link>
  )
}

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
  const dataMode = useDataMode()
  const localOnly = false
  const isApiMode = dataMode === 'api'
  const prevPath = useRef<string | null>(null)
  // 接头房间与文字私信对话：手机上收起底部标签栏与「发起」，输入区贴底（DESIGN §8.1、DATA §35.5）；页面自己留安全区
  const inRoom = pathname.startsWith('/meet/')
  const inDm = pathname.startsWith('/dm/')
  const inConversation = inRoom || inDm
  // 帖子详情同样收起（DESIGN §4）：手机上贴底的是帖子操作条，不和标签栏叠成两层
  const inPost = /^\/plaza\/[^/]+/.test(pathname)
  const bare = inConversation || inPost
  // 设置页（含「关于」）是纯设置语境：手机上不浮「发起」，标签栏照常（design-v1.1-6b L-6）；平板、电脑的「发起」在导航栏里，不受影响
  const inSettings = pathname.startsWith('/me/settings')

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
        className="focus-ring fixed top-3 left-3 z-50 -translate-y-24 rounded-card border border-line bg-surface px-4 py-3 text-sm font-medium shadow-float focus:translate-y-0"
      >
        跳到页面内容
      </a>
      <TabletRail inRoom={inConversation} />
      <DesktopRail localOnly={localOnly} inRoom={inConversation} />
      <main
        id="main-content"
        tabIndex={-1}
        className={cx(
          'min-w-0 outline-none md:pl-20 lg:pl-0',
          !bare && 'pb-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+var(--site-badge-reserve)+80px)]',
          // 帖子详情只在手机上收起，平板、电脑照常留底
          !inConversation && 'md:pb-[calc(env(safe-area-inset-bottom)+var(--site-badge-reserve)+80px)]',
        )}
      >
        <div className="mx-auto w-full max-w-[600px]">
          {/* 退回本机演示时的常驻说明：<1024 在内容列最上方，电脑在左栏「发起」下方（DESIGN §8；会话页 h-dvh 不叠防双滚动条，code-v1.4-2 L-2） */}
          {localOnly && !inConversation ? <LocalOnlyNote variant="strip" className="lg:hidden" /> : null}
          {isApiMode && !inConversation ? (
            <Suspense fallback={null}>
              <AnnouncementBanner />
            </Suspense>
          ) : null}
          {/* 懒加载页面（DATA §40.4）：首次直达时显示同结构骨架；站内换页走过渡，旧页留到新页就绪，不闪。
              分块加载失败就地给「刷新重试」，导航照常可用；换页即清掉错误态 */}
          <ChunkErrorBoundary resetKey={pathname}>
            <Suspense fallback={<PageSkeleton variant={skeletonVariant(pathname)} />}>
              <Outlet />
            </Suspense>
          </ChunkErrorBoundary>
        </div>
      </main>
      <Suspense fallback={null}>
        <RightRail />
      </Suspense>
      {bare ? null : <MobileTabBar inRoom={inConversation} showCompose={!inSettings} />}
      <MediaViewerHost pathname={pathname} />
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
function MobileTabBar({ inRoom, showCompose }: { inRoom: boolean; showCompose: boolean }) {
  const { openComposeMenu } = useShell()
  return (
    <div className="md:hidden">
      {showCompose ? (
        <button
          type="button"
          onClick={openComposeMenu}
          {...composePreload}
          aria-haspopup="dialog"
          className={cx(
            'focus-ring fixed right-4 bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+var(--site-badge-reserve)+16px)] z-30',
            'inline-flex h-12 cursor-pointer items-center gap-2 rounded-full bg-accent pr-5 pl-4 text-sm font-medium text-on-accent shadow-float select-none',
            press,
          )}
        >
          <ComposeLabel />
        </button>
      ) : null}
      <nav
        aria-label="主导航"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-bg pb-[calc(env(safe-area-inset-bottom)+var(--site-badge-reserve))]"
      >
        <ul className="flex h-(--tabbar-h)">
          {NAV.map(({ to, label, icon, end, unread }) => (
            <li key={to} className="flex-1">
              <MobileNavLink to={to} label={label} icon={icon} end={end} unread={unread} inRoom={inRoom} />
            </li>
          ))}
        </ul>
      </nav>
    </div>
  )
}

function MobileNavLink({ to, label, icon, end, unread, inRoom }: NavItem & { inRoom: boolean }) {
  const badge = useNavUnread(unread)
  const isActive = useNavActive(to, end, inRoom)
  const { pathname } = useLocation()
  return (
    <Link
      to={to}
      aria-current={isActive ? 'page' : undefined}
      onClick={(event) => handleCurrentTabClick(event, to, pathname)}
      {...preloadProps(to)}
      className={cx(
        'focus-ring flex h-full flex-col items-center justify-center gap-0.5 rounded-card text-xs',
        press,
        isActive ? 'font-medium text-text' : 'text-text-secondary',
      )}
    >
      <NavIcon icon={icon} active={isActive} badge={badge} />
      {label}
      <UnreadSr count={badge} />
    </Link>
  )
}

/** 平板：左侧 80px 图标栏（图标 + 13px 小字），发起为圆形主按钮 */
function TabletRail({ inRoom }: { inRoom: boolean }) {
  const { openComposeMenu } = useShell()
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
          {NAV.map(({ to, label, icon, end, unread }) => (
            <li key={to}>
              <RailLink
                to={to}
                end={end}
                inRoom={inRoom}
                unread={unread}
                className={(active) =>
                  cx(
                    'focus-ring flex w-16 flex-col items-center gap-1 rounded-card py-2 text-xs',
                    press,
                    active ? 'bg-subtle font-medium text-text' : 'text-text-secondary hover:text-text',
                  )
                }
              >
                {(active, badge) => (
                  <>
                    <NavIcon icon={icon} active={active} badge={badge} />
                    {label}
                    <UnreadSr count={badge} />
                  </>
                )}
              </RailLink>
            </li>
          ))}
        </ul>
      </nav>
      <button
        type="button"
        onClick={openComposeMenu}
        {...composePreload}
        aria-haspopup="dialog"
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

/**
 * 电脑：左栏 品牌标识 + 四项导航 + 发起；整栏吸顶，最下面是本人身份条。
 * 身份条底边留 24px +「站点标识预留」，标识若落在左下角，只调 --site-badge-reserve 即可让开。
 */
function DesktopRail({ localOnly, inRoom }: { localOnly: boolean; inRoom: boolean }) {
  const { openComposeMenu, me } = useShell()
  return (
    <div className="sticky top-0 hidden h-dvh flex-col pt-6 pb-[calc(var(--site-badge-reserve)+24px)] lg:flex">
      <Link
        to="/"
        aria-label="引力切片，回到附近"
        className={cx('focus-ring flex h-11 items-center self-start rounded-card px-3', press)}
      >
        <BrandLockup />
      </Link>
      <nav aria-label="主导航" className="mt-6">
        <ul className="flex flex-col gap-1">
          {NAV.map(({ to, label, icon, end, unread }) => (
            <li key={to}>
              <RailLink
                to={to}
                end={end}
                inRoom={inRoom}
                unread={unread}
                className={(active) =>
                  cx(
                    'focus-ring flex h-12 items-center gap-3 rounded-card px-3 text-base transition-[background-color,color] duration-press ease-soft active:bg-line-strong/75',
                    active ? 'bg-subtle font-medium text-text' : 'text-text-secondary hover:bg-subtle hover:text-text',
                  )
                }
              >
                {(active, badge) => (
                  <>
                    <NavIcon icon={icon} active={active} />
                    <span className="min-w-0 flex-1 truncate">{label}</span>
                    <UnreadBadge count={badge} testId="nav-unread-badge" />
                    <UnreadSr count={badge} />
                  </>
                )}
              </RailLink>
            </li>
          ))}
        </ul>
      </nav>
      <button
        type="button"
        onClick={openComposeMenu}
        {...composePreload}
        aria-haspopup="dialog"
        // 「发起」面板在电脑宽度贴着这颗按钮弹出（ComposeActionSheet placeNearAnchor）
        data-compose-anchor=""
        className={cx(
          'focus-ring mt-6 inline-flex h-12 cursor-pointer items-center justify-center gap-2 rounded-card bg-accent px-4 text-base font-medium text-on-accent select-none',
          press,
        )}
      >
        <ComposeLabel />
      </button>
      {localOnly ? <LocalOnlyNote variant="rail" className="mt-3" /> : null}
      <Link
        to="/me"
        aria-label={
          me.sliceId
            ? `我的代号：${me.name}，引力号 ${me.sliceId}，打开「我的」`
            : `我的代号：${me.name}，打开「我的」`
        }
        className={cx(
          'focus-ring mt-auto flex min-h-14 items-center gap-3 rounded-card px-3 py-2 hover:bg-subtle',
          press,
        )}
      >
        <VisitorAvatar seed={me.avatarSeed} avatarUrl={me.avatarUrl} size={32} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{me.name}</span>
          <span className={cx('block truncate text-xs text-text-secondary', me.sliceId && 'tnum')}>
            {me.sliceId ? (
              <>
                <span className="hidden xl:inline">引力号 · </span>
                {me.sliceId}
              </>
            ) : (
              '我的代号'
            )}
          </span>
        </span>
      </Link>
    </div>
  )
}
