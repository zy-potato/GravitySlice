import { useCallback, useEffect, useRef, useSyncExternalStore, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { ImagePlus, Radio, type LucideIcon } from 'lucide-react'
import { Drawer } from 'vaul'
import { SheetRoot } from '@/components/SheetRoot'
import { clsx as cx } from 'clsx'
import { Button } from '@/components/Button'
import { prefersReducedMotion } from '@/components/motionPreference'
import { SHEET_POSITION, SHEET_SURFACE } from '@/components/sheet'
import { useReturnFocus } from '@/components/useReturnFocus'

/** 等这张面板的退场动画走完再打开下一层抽屉，两个 vaul 不抢焦点（与 OwnPostMoreSheet 同一时长） */
const SHEET_OUT_MS = 240

/** 电脑三栏（与外壳左栏同一断点 lg） */
const DESKTOP_QUERY = '(min-width: 1024px)'
/** 弹出面板与触发按钮的间距、与视口上下边的最小留白 */
const ANCHOR_GAP = 8
const VIEWPORT_MARGIN = 16

function subscribeDesktop(onChange: () => void) {
  const mq = window.matchMedia(DESKTOP_QUERY)
  mq.addEventListener('change', onChange)
  return () => mq.removeEventListener('change', onChange)
}
function useDesktop(): boolean {
  return useSyncExternalStore(subscribeDesktop, () => window.matchMedia(DESKTOP_QUERY).matches, () => false)
}

/**
 * 电脑宽度把面板贴到左栏「发起」按钮旁（V1.3-6b，design-v1.3-6a L-4）：默认在按钮正下方、左边对齐；
 * 下方放不下就翻到按钮上方，两边都放不下就贴视口底。锚点是外壳左栏按钮上的 data-compose-anchor。
 */
function placeNearAnchor(node: HTMLElement): void {
  if (!window.matchMedia(DESKTOP_QUERY).matches) return
  const anchor = Array.from(document.querySelectorAll<HTMLElement>('[data-compose-anchor]')).find(
    (el) => el.getClientRects().length > 0,
  )
  if (!anchor) return
  const r = anchor.getBoundingClientRect()
  const h = node.offsetHeight
  const below = r.bottom + ANCHOR_GAP
  const above = r.top - ANCHOR_GAP - h
  let top = below
  let origin = 'top left'
  if (below + h > window.innerHeight - VIEWPORT_MARGIN) {
    if (above >= VIEWPORT_MARGIN) {
      top = above
      origin = 'bottom left'
    } else {
      top = Math.max(VIEWPORT_MARGIN, window.innerHeight - VIEWPORT_MARGIN - h)
    }
  }
  node.style.setProperty('--compose-left', `${Math.round(r.left)}px`)
  node.style.setProperty('--compose-top', `${Math.round(top)}px`)
  node.style.setProperty('--compose-width', `${Math.round(Math.max(r.width, 360))}px`)
  node.style.setProperty('--compose-origin', origin)
}

/**
 * 全局「发起」双选面板（V1.3-3，docs/data/v1.3-3-auth-guest-slices.md §4.2）：经 lazySheets + LazySheet 按需加载，不进首包。
 * - 手机 / 平板（<1024px）：底部模态抽屉（SheetRoot）；
 * - 电脑（>=1024px）：贴在左栏「发起」按钮旁的非模态弹出菜单（design-v1.3-6b 低 2/3）：去卡片套卡片、不挂全屏遮罩，
 *   点击左栏导航可直接一次切页，按 Esc 关闭并把焦点还给「发起」按钮。
 */
export function ComposeActionSheet({
  open,
  onOpenChange,
  onSignal,
  onPost,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSignal: () => void
  onPost: () => void
}) {
  const returnFocus = useReturnFocus(open)
  const desktop = useDesktop()
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const firstActionRef = useRef<HTMLButtonElement | null>(null)

  const detachAnchorRef = useRef<(() => void) | null>(null)
  const anchorRef = useCallback((node: HTMLDivElement | null) => {
    popoverRef.current = node
    detachAnchorRef.current?.()
    detachAnchorRef.current = null
    if (!node) return
    const place = () => placeNearAnchor(node)
    place()
    window.addEventListener('resize', place)
    detachAnchorRef.current = () => window.removeEventListener('resize', place)
  }, [])
  useEffect(
    () => () => {
      detachAnchorRef.current?.()
      detachAnchorRef.current = null
    },
    [],
  )

  /** 防连点：退场等待期间再点不重复排队；卸载时清掉计时器（design-v1.3-3 低 1） */
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    },
    [],
  )

  // 电脑非模态弹出菜单：打开时聚焦第一项；Esc 关闭并把焦点还给「发起」；点面板外关闭且不拦左栏导航点击
  useEffect(() => {
    if (!desktop || !open) return
    const raf = requestAnimationFrame(() => firstActionRef.current?.focus({ preventScroll: true }))
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      onOpenChange(false)
      const anchor = Array.from(document.querySelectorAll<HTMLElement>('[data-compose-anchor]')).find(
        (el) => el.getClientRects().length > 0,
      )
      requestAnimationFrame(() => anchor?.focus({ preventScroll: true }))
    }
    let swallowAnchorClick: (() => void) | null = null
    function clearSwallow() {
      swallowAnchorClick?.()
      swallowAnchorClick = null
    }
    function onPointerDown(event: PointerEvent) {
      const target = event.target
      if (!(target instanceof Node)) return
      if (popoverRef.current?.contains(target)) return
      if (target instanceof Element && target.closest('[data-compose-anchor]')) {
        // 再次点击左栏「发起」按钮：拦截随后派发的 click，收起菜单而非立刻重开（code-v1.4-1 H-2）
        const swallow = (clickEvent: MouseEvent) => {
          if (clickEvent.target instanceof Element && clickEvent.target.closest('[data-compose-anchor]')) {
            clickEvent.preventDefault()
            clickEvent.stopPropagation()
          }
          clearSwallow()
        }
        const timer = setTimeout(clearSwallow, 400)
        document.addEventListener('click', swallow, true)
        swallowAnchorClick = () => {
          clearTimeout(timer)
          document.removeEventListener('click', swallow, true)
        }
      }
      onOpenChange(false)
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [desktop, open, onOpenChange])

  function pick(next: () => void) {
    if (timerRef.current) return
    onOpenChange(false)
    if (desktop || prefersReducedMotion()) {
      next()
      return
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      next()
    }, SHEET_OUT_MS)
  }

  /** 两项之间 ↑↓ 移动焦点（Home / End 到首尾），键盘用户不必 Tab 过一遍；Tab 顺序不变 */
  function onListKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End']
    if (!keys.includes(event.key)) return
    const rows = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button'))
    const at = rows.indexOf(document.activeElement as HTMLButtonElement)
    const last = rows.length - 1
    const next =
      event.key === 'Home' ? 0 : event.key === 'End' ? last : event.key === 'ArrowDown' ? Math.min(at + 1, last) : Math.max(at - 1, 0)
    event.preventDefault()
    rows[next]?.focus()
  }

  const listItems = (
    <ul className="overflow-hidden rounded-card bg-surface lg:rounded-none lg:bg-transparent" onKeyDown={onListKeyDown}>
      <ActionRow
        buttonRef={firstActionRef}
        testId="compose-action-signal"
        icon={Radio}
        accent
        title="发起信号"
        subtitle="此刻下楼约个局 · 最长 2 小时自动消失"
        onClick={() => pick(onSignal)}
      />
      <ActionRow
        testId="compose-action-post"
        icon={ImagePlus}
        title="发广场帖子"
        subtitle="图文 / 短视频 / 学习与生活分享"
        onClick={() => pick(onPost)}
        divided
      />
    </ul>
  )

  if (desktop) {
    if (!open || typeof document === 'undefined') return null
    return createPortal(
      <div
        ref={anchorRef}
        role="dialog"
        aria-label="发起"
        data-testid="compose-action-sheet"
        className="compose-popover-desktop fixed z-50 overflow-hidden rounded-card border border-line-strong bg-bg shadow-float outline-none"
      >
        {listItems}
      </div>,
      document.body,
    )
  }

  return (
    <SheetRoot open={open} onOpenChange={onOpenChange} shouldScaleBackground={false} autoFocus>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Drawer.Content
          data-testid="compose-action-sheet"
          onCloseAutoFocus={returnFocus}
          className={cx(SHEET_POSITION, SHEET_SURFACE)}
        >
          <div aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />
          <header className="shrink-0 px-4 pt-3 pb-3">
            <Drawer.Title className="text-base font-semibold">发起</Drawer.Title>
            <Drawer.Description className="sr-only">选择发起一条引力信号，或在广场发一篇帖子</Drawer.Description>
          </header>
          <div className="px-4 pb-[calc(16px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]">
            {listItems}
            <Button variant="secondary" className="mt-3 w-full" onClick={() => onOpenChange(false)}>
              取消
            </Button>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </SheetRoot>
  )
}

function ActionRow({
  buttonRef,
  testId,
  icon: Icon,
  title,
  subtitle,
  onClick,
  accent = false,
  divided = false,
}: {
  buttonRef?: React.Ref<HTMLButtonElement>
  testId: string
  icon: LucideIcon
  title: string
  subtitle: string
  onClick: () => void
  accent?: boolean
  divided?: boolean
}) {
  return (
    <li className={cx(divided && 'border-t border-line')}>
      <button
        ref={buttonRef}
        type="button"
        data-testid={testId}
        onClick={onClick}
        className="focus-ring-inset flex min-h-16 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left transition-[transform,background-color] duration-press ease-soft hover:bg-subtle active:scale-[0.99] active:bg-subtle"
      >
        <span
          aria-hidden
          className={cx(
            'flex size-10 shrink-0 items-center justify-center rounded-full',
            accent ? 'bg-accent text-on-accent' : 'bg-subtle text-text',
          )}
        >
          <Icon size={20} strokeWidth={1.5} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{title}</span>
          <span className="mt-0.5 block text-xs text-text-secondary text-pretty">{subtitle}</span>
        </span>
      </button>
    </li>
  )
}
