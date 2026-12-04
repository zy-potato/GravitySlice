import { useEffect, useRef, type KeyboardEvent } from 'react'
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

/**
 * 全局「发起」双选面板（V1.3-3，docs/data/v1.3-3-auth-guest-slices.md §4.2）：经 lazySheets + LazySheet 按需加载，不进首包。
 * 两项：发起信号（信号橙图标，主路径）/ 发广场帖子（中性图标）。选中后先收起本面板，退场后再交给外壳
 * 打开对应抽屉（游客由外壳 requireRegistered 拦到登录抽屉，登录后自动续接）。Esc / 点遮罩 / 取消关闭，焦点回到「发起」按钮。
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
  /** 防连点：退场等待期间再点不重复排队；卸载时清掉计时器（design-v1.3-3 低 1） */
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    },
    [],
  )

  function pick(next: () => void) {
    if (timerRef.current) return
    onOpenChange(false)
    // 减弱动效下面板瞬间收起，不必再等退场
    timerRef.current = setTimeout(
      () => {
        timerRef.current = null
        next()
      },
      prefersReducedMotion() ? 0 : SHEET_OUT_MS,
    )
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
            <ul className="overflow-hidden rounded-card bg-surface" onKeyDown={onListKeyDown}>
              <ActionRow
                testId="compose-action-signal"
                icon={Radio}
                accent
                title="发起信号"
                // 有效期只有 15 / 30 / 60 / 120 分钟（DATA TTL_MINUTES），原「1–3 小时」与实际不符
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
  testId,
  icon: Icon,
  title,
  subtitle,
  onClick,
  accent = false,
  divided = false,
}: {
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
