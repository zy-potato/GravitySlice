import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type AnimationEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { Button } from '@/components/Button'
import { lockBodyScroll } from '@/components/bodyScrollLock'
import { prefersReducedMotion } from '@/components/motionPreference'

/**
 * 全屏编辑外壳（V1.4-1，docs/DESIGN.md「移动端输入三分法」）：
 * - 手机（<768px）：铺满屏幕的独立表单页，顶栏固定（左取消 / 中标题 / 右主操作），内容正常滚动，底部不放固定按钮，不做键盘高度计算；
 * - 电脑（>=768px）：居中模态对话框，圆角描边 + 唯一一档浮层投影，点击遮罩或按 Esc 走取消流程；
 * - 历史栈联动：打开时推入一条同 URL 历史记录，手机返回键 / 浏览器后退 = 取消（有子步骤先退子步骤，有未保存改动弹确认）；
 * - 进场动画结束后再自动聚焦首字段，避免手机软键盘与入场过渡抢帧。
 */

export interface FormModalPrimaryAction {
  label: string
  /** 绑定 <form id={formId}> 走原生提交；未提供时走 onClick */
  formId?: string
  onClick?: () => void
  disabled?: boolean
  busy?: boolean
  variant?: 'primary' | 'danger'
  testId?: string
}

export interface FormModalDiscardConfirm {
  title?: string
  description?: string
  stayLabel?: string
  discardLabel?: string
}

export interface FormModalProps {
  open: boolean
  onClose: () => void
  title: string
  description?: ReactNode
  descriptionTestId?: string
  cancelLabel?: string
  cancelAsBack?: boolean
  cancelTestId?: string
  /** 顶栏左侧按钮点击覆盖（例如发起信号第 2/3 步「上一步」回退一步，而 Esc / 遮罩仍直接收起保留草稿） */
  onCancelClick?: () => void
  /** 子步骤返回拦截：返回 true 表示已自行回退子步骤（如裁剪→表单、选地点→表单、忘记密码→登录），不触发关闭 */
  onBackStep?: () => boolean
  primaryAction?: FormModalPrimaryAction | null
  dirty?: boolean
  busy?: boolean
  discardConfirm?: FormModalDiscardConfirm
  /** 进场动画结束后自动聚焦的元素；缺省聚焦标题 */
  initialFocusRef?: RefObject<HTMLElement | null>
  /** 可选暴露顶栏标题元素引用，供多步骤表单在切换视图或删除兜底时归还焦点 */
  titleRef?: RefObject<HTMLHeadingElement | null>
  /** 视图切换键：同弹窗内切换子步骤时重新聚焦 */
  focusKey?: string
  /** 关闭时的兜底焦点目标 */
  fallbackFocus?: () => HTMLElement | null
  /** 关闭时是否优先聚焦 fallbackFocus（如注销成功后聚焦冷静期横幅、发出信号后聚焦置顶卡；支持函数以便关闭当下即时读取 ref） */
  preferFallbackFocus?: boolean | (() => boolean)
  /** 内容区布局：scroll（默认，普通滚动表单）或 flex（固定顶搜索条 + 内部滚动列表，如选地点） */
  bodyLayout?: 'scroll' | 'flex'
  /** 可选底部工具条（如发帖快捷插图/表情条、裁剪子视图删除键；主操作按钮永远留在固定顶栏） */
  footer?: ReactNode
  testId?: string
  panelProps?: Record<string, string | undefined>
  children: ReactNode
}

/* ---------- 历史栈协调器：防关闭 history.back() 与立刻重开 pushState 竞态 ---------- */

interface ModalHistoryEntry {
  token: number
  onPop: () => void
}

let nextModalToken = 1
let pendingProgrammaticBacks = 0
let backFallbackTimer: ReturnType<typeof setTimeout> | null = null
let historyListenerBound = false
const activeHistoryStack: ModalHistoryEntry[] = []
const pendingOpenQueue: Array<() => void> = []

function readModalToken(state: unknown): number | null {
  if (!state || typeof state !== 'object') return null
  const val = (state as { __gsFormModal?: unknown }).__gsFormModal
  return typeof val === 'number' ? val : null
}

function pushTokenState(token: number): void {
  const prev = window.history.state
  const next = prev && typeof prev === 'object' ? { ...prev, __gsFormModal: token } : { __gsFormModal: token }
  window.history.pushState(next, '', window.location.href)
}

function drainPendingOpens(): void {
  while (pendingOpenQueue.length > 0) {
    const task = pendingOpenQueue.shift()
    task?.()
  }
}

function ensurePopStateListener(): void {
  if (historyListenerBound || typeof window === 'undefined') return
  historyListenerBound = true
  window.addEventListener('popstate', () => {
    if (pendingProgrammaticBacks > 0) {
      pendingProgrammaticBacks -= 1
      if (pendingProgrammaticBacks === 0) {
        if (backFallbackTimer) {
          clearTimeout(backFallbackTimer)
          backFallbackTimer = null
        }
        drainPendingOpens()
      }
      return
    }
    const top = activeHistoryStack[activeHistoryStack.length - 1]
    if (!top) return
    if (readModalToken(window.history.state) !== top.token) {
      top.onPop()
    }
  })
}

function scheduleProgrammaticBack(): void {
  pendingProgrammaticBacks += 1
  if (backFallbackTimer) clearTimeout(backFallbackTimer)
  backFallbackTimer = setTimeout(() => {
    pendingProgrammaticBacks = 0
    backFallbackTimer = null
    drainPendingOpens()
  }, 200)
  window.history.back()
}

/* ---------- 焦点循环辅助 ---------- */

const FOCUSABLE_SELECTOR = [
  'a[href]:not([tabindex="-1"])',
  'button:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([type="hidden"]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.closest('[aria-hidden="true"]')) return false
    const style = window.getComputedStyle(el)
    if (style.display === 'none' || style.visibility === 'hidden') return false
    return el.getClientRects().length > 0
  })
}

function trapTabKey(event: ReactKeyboardEvent<HTMLElement>, container: HTMLElement | null): void {
  if (event.key !== 'Tab' || !container) return
  const items = getFocusableElements(container)
  if (items.length === 0) {
    event.preventDefault()
    return
  }
  const first = items[0]!
  const last = items[items.length - 1]!
  const active = document.activeElement as HTMLElement | null
  if (event.shiftKey) {
    if (!active || active === first || !container.contains(active)) {
      event.preventDefault()
      last.focus()
    }
  } else if (!active || active === last || !container.contains(active)) {
    event.preventDefault()
    first.focus()
  }
}

/** 进场动画兜底时长（比 CSS 220ms 略宽，避免 onAnimationEnd 未触发时漏聚焦） */
const ENTER_FALLBACK_MS = 260

export function FormModal({
  open,
  onClose,
  title,
  description,
  descriptionTestId,
  cancelLabel = '取消',
  cancelAsBack = false,
  cancelTestId,
  onCancelClick,
  onBackStep,
  primaryAction,
  dirty = false,
  busy = false,
  discardConfirm,
  initialFocusRef,
  titleRef: externalTitleRef,
  focusKey = 'default',
  fallbackFocus,
  preferFallbackFocus = false,
  bodyLayout = 'scroll',
  footer,
  testId,
  panelProps,
  children,
}: FormModalProps) {
  const titleId = useId()
  const descId = useId()
  const discardTitleId = useId()
  const discardDescId = useId()

  const panelRef = useRef<HTMLDivElement>(null)
  const internalTitleRef = useRef<HTMLHeadingElement>(null)
  const titleRef = externalTitleRef ?? internalTitleRef
  const discardDialogRef = useRef<HTMLDivElement>(null)
  const discardStayRef = useRef<HTMLButtonElement>(null)

  const [confirmingDiscard, setConfirmingDiscard] = useState(false)

  // 最新值同步到 ref，供全局事件监听与卸载清理读取
  const onCloseRef = useRef(onClose)
  const onCancelClickRef = useRef(onCancelClick)
  const onBackStepRef = useRef(onBackStep)
  const dirtyRef = useRef(dirty)
  const busyRef = useRef(busy)
  const confirmingRef = useRef(confirmingDiscard)
  const initialFocusRefHolder = useRef(initialFocusRef)
  const fallbackFocusRef = useRef(fallbackFocus)
  const preferFallbackRef = useRef(preferFallbackFocus)
  useLayoutEffect(() => {
    onCloseRef.current = onClose
    onCancelClickRef.current = onCancelClick
    onBackStepRef.current = onBackStep
    dirtyRef.current = dirty
    busyRef.current = busy
    confirmingRef.current = confirmingDiscard
    initialFocusRefHolder.current = initialFocusRef
    fallbackFocusRef.current = fallbackFocus
    preferFallbackRef.current = preferFallbackFocus
  })

  // 关闭时重置未保存确认状态
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (!open && confirmingDiscard) {
      setConfirmingDiscard(false)
    }
  }

  // 打开前记录触发元素与路径；关闭后延后至 rAF 再解析兜底目标并归还焦点（确保同提交挂载的冷静期横幅等 ref 已就绪，code-v1.4-1 H-1）
  const returnToRef = useRef<HTMLElement | null>(null)
  const openedPathRef = useRef<string | null>(null)
  const restoreRafRef = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (!open) return
    if (restoreRafRef.current !== null) {
      cancelAnimationFrame(restoreRafRef.current)
      restoreRafRef.current = null
    }
    const active = document.activeElement
    returnToRef.current = active instanceof HTMLElement && active !== document.body ? active : null
    openedPathRef.current = window.location.pathname
    return () => {
      const origin = returnToRef.current
      const fromPath = openedPathRef.current
      returnToRef.current = null
      openedPathRef.current = null
      restoreRafRef.current = requestAnimationFrame(() => {
        restoreRafRef.current = null
        const preferRaw = preferFallbackRef.current
        const prefer = typeof preferRaw === 'function' ? preferRaw() : Boolean(preferRaw)
        const backup = prefer ? (fallbackFocusRef.current?.() ?? null) : null
        if (fromPath !== null && window.location.pathname !== fromPath && !(backup && backup.isConnected)) {
          return
        }
        const target = prefer
          ? (backup ?? origin)
          : origin?.isConnected
            ? origin
            : (fallbackFocusRef.current?.() ?? null)
        if (target && target.isConnected) {
          target.focus({ preventScroll: true })
        }
      })
    }
  }, [open])
  useEffect(
    () => () => {
      if (restoreRafRef.current !== null) {
        cancelAnimationFrame(restoreRafRef.current)
        restoreRafRef.current = null
      }
    },
    [],
  )

  // 锁定底层页面滚动
  useEffect(() => {
    if (!open) return
    return lockBodyScroll()
  }, [open])

  // 进场动画结束后聚焦首字段（子步骤切换时强制聚焦新视图首字段）
  const enterFocusedRef = useRef(false)
  const runInitialFocus = useCallback((force = false) => {
    if (enterFocusedRef.current) return
    enterFocusedRef.current = true
    const panel = panelRef.current
    if (!panel) return
    // 首次进场期间如果用户已主动点进弹窗内的某个输入控件，不再抢焦点；子步骤切换时主动把焦点交给新视图首字段
    if (!force) {
      const active = document.activeElement
      if (active instanceof HTMLElement && panel.contains(active) && active !== panel && active !== titleRef.current) {
        return
      }
    }
    const target = initialFocusRefHolder.current?.current ?? titleRef.current
    target?.focus({ preventScroll: true })
  }, [titleRef])

  const prevOpenForFocusRef = useRef(false)
  useEffect(() => {
    if (!open) {
      prevOpenForFocusRef.current = false
      enterFocusedRef.current = false
      return
    }
    const isFreshOpen = !prevOpenForFocusRef.current
    prevOpenForFocusRef.current = true
    enterFocusedRef.current = false

    // 同弹窗内切换子步骤或减弱动效：下一帧直接聚焦；首次打开有动效时等 onAnimationEnd + 兜底定时器
    const delay = !isFreshOpen || prefersReducedMotion() ? 0 : ENTER_FALLBACK_MS
    if (delay === 0) {
      const raf = requestAnimationFrame(() => runInitialFocus(!isFreshOpen))
      return () => cancelAnimationFrame(raf)
    }
    const timer = setTimeout(() => runInitialFocus(false), delay)
    return () => clearTimeout(timer)
  }, [open, focusKey, runInitialFocus])

  function handlePanelAnimationEnd(event: AnimationEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return
    runInitialFocus()
  }

  // 历史栈联动：打开 pushState，手机返回键 / 浏览器后退触发取消，代码关闭自动 pop 保持历史干净
  const poppedByUserRef = useRef(false)
  useEffect(() => {
    if (!open) return
    ensurePopStateListener()
    poppedByUserRef.current = false
    const token = nextModalToken++
    let alive = true
    let pushed = false

    const entry: ModalHistoryEntry = {
      token,
      onPop: () => {
        if (!alive) return
        if (busyRef.current) {
          pushTokenState(token)
          return
        }
        if (confirmingRef.current) {
          pushTokenState(token)
          setConfirmingDiscard(false)
          return
        }
        if (onBackStepRef.current?.()) {
          pushTokenState(token)
          return
        }
        if (dirtyRef.current) {
          pushTokenState(token)
          setConfirmingDiscard(true)
          return
        }
        poppedByUserRef.current = true
        onCloseRef.current()
      },
    }

    activeHistoryStack.push(entry)
    const doPush = () => {
      if (!alive) return
      pushed = true
      pushTokenState(token)
    }
    if (pendingProgrammaticBacks > 0) {
      pendingOpenQueue.push(doPush)
    } else {
      doPush()
    }

    return () => {
      alive = false
      const idx = activeHistoryStack.lastIndexOf(entry)
      if (idx !== -1) activeHistoryStack.splice(idx, 1)
      if (pushed && !poppedByUserRef.current && readModalToken(window.history.state) === token) {
        scheduleProgrammaticBack()
      }
    }
  }, [open])

  // 未保存确认弹窗打开时聚焦「继续编辑」，防止误回车丢弃草稿
  useEffect(() => {
    if (!confirmingDiscard) return
    const raf = requestAnimationFrame(() => discardStayRef.current?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(raf)
  }, [confirmingDiscard])

  const handleCancelAttempt = useCallback(() => {
    if (busyRef.current) return
    if (onBackStepRef.current?.()) return
    if (dirtyRef.current) {
      setConfirmingDiscard(true)
      return
    }
    onCloseRef.current()
  }, [])

  const handleTopLeftClick = useCallback(() => {
    if (busyRef.current) return
    if (onCancelClickRef.current) {
      onCancelClickRef.current()
      return
    }
    handleCancelAttempt()
  }, [handleCancelAttempt])

  // Esc 键关闭（先关未保存确认弹窗，再走取消流程）
  useEffect(() => {
    if (!open) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      if (confirmingRef.current) {
        setConfirmingDiscard(false)
        requestAnimationFrame(() => titleRef.current?.focus({ preventScroll: true }))
        return
      }
      handleCancelAttempt()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, handleCancelAttempt, titleRef])

  if (!open || typeof document === 'undefined') return null

  const confirmTitle = discardConfirm?.title ?? '放弃未保存的修改？'
  const confirmDescription = discardConfirm?.description ?? '离开后当前填写的内容不会保存。'
  const stayLabel = discardConfirm?.stayLabel ?? '继续编辑'
  const discardLabel = discardConfirm?.discardLabel ?? '放弃'

  return createPortal(
    <div className="fixed inset-0 z-50 flex md:items-center md:justify-center md:p-6">
      {/* 电脑端背景遮罩（手机全屏页铺满屏幕，无需遮罩） */}
      <div
        aria-hidden
        data-testid={testId ? `${testId}-backdrop` : undefined}
        onClick={handleCancelAttempt}
        className="form-modal-backdrop fixed inset-0 hidden bg-overlay md:block"
      />

      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        data-testid={testId}
        data-form-modal="true"
        {...panelProps}
        onAnimationEnd={handlePanelAnimationEnd}
        onKeyDown={(event) => {
          if (!confirmingDiscard) trapTabKey(event, panelRef.current)
        }}
        className={cx(
          'form-modal-panel relative z-10 flex h-full w-full flex-col bg-bg pt-[env(safe-area-inset-top)] outline-none',
          bodyLayout === 'flex' ? 'md:h-[min(86dvh,680px)]' : 'md:h-auto md:max-h-[min(86dvh,720px)]',
          'md:w-full md:max-w-[520px] md:overflow-hidden md:rounded-card md:border md:border-line md:pt-0 md:shadow-float',
        )}
      >
        {/* 固定顶栏：左取消 / 中标题 / 右主操作（与正文 px-4 对齐，底部不放固定按钮） */}
        <header className="grid min-h-14 shrink-0 grid-cols-[minmax(64px,1fr)_auto_minmax(64px,1fr)] items-center gap-2 border-b border-line bg-bg px-4">
          <div className="justify-self-start">
            {cancelAsBack ? (
              <button
                type="button"
                aria-label={cancelLabel}
                data-testid={cancelTestId}
                disabled={busy}
                onClick={handleTopLeftClick}
                className="focus-ring -ml-2.5 flex size-11 cursor-pointer items-center justify-center rounded-card text-text transition-transform duration-press ease-soft hover:bg-subtle active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40"
              >
                <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
              </button>
            ) : (
              <button
                type="button"
                data-testid={cancelTestId}
                disabled={busy}
                onClick={handleTopLeftClick}
                className="focus-ring -ml-2.5 inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-card px-2.5 text-sm text-text-secondary transition-[color,background-color,transform] duration-press ease-soft hover:bg-subtle hover:text-text active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40"
              >
                {cancelLabel}
              </button>
            )}
          </div>

          <h2
            id={titleId}
            ref={titleRef}
            tabIndex={-1}
            className="max-w-[46vw] truncate text-center text-base font-semibold text-text outline-none md:max-w-[240px]"
          >
            {title}
          </h2>

          <div className="justify-self-end">
            {primaryAction ? (
              <Button
                type={primaryAction.formId ? 'submit' : 'button'}
                form={primaryAction.formId}
                variant={primaryAction.variant ?? 'primary'}
                data-testid={primaryAction.testId}
                disabled={Boolean(primaryAction.disabled || primaryAction.busy)}
                aria-busy={primaryAction.busy || undefined}
                onClick={primaryAction.formId ? undefined : primaryAction.onClick}
                className="h-11 px-4 text-sm"
              >
                {primaryAction.label}
              </Button>
            ) : (
              <span aria-hidden className="inline-block size-11" />
            )}
          </div>
        </header>

        {/* 内容区：scroll 模式正常文档流滚入可见区；flex 模式供顶置搜索框 + 内部列表使用 */}
        {bodyLayout === 'flex' ? (
          <div data-form-modal-body="" className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {description ? (
              <p
                id={descId}
                data-testid={descriptionTestId}
                className="shrink-0 px-4 pt-3 pb-2 text-xs text-text-secondary text-pretty tnum"
              >
                {description}
              </p>
            ) : null}
            {children}
          </div>
        ) : (
          <div
            data-form-modal-body=""
            data-scroll-root=""
            className={cx(
              'min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-4',
              footer ? 'pb-4' : 'pb-[calc(32px+env(safe-area-inset-bottom))]',
            )}
          >
            {description ? (
              <p
                id={descId}
                data-testid={descriptionTestId}
                className="mb-4 text-xs text-text-secondary text-pretty tnum"
              >
                {description}
              </p>
            ) : null}
            {children}
          </div>
        )}

        {footer ? <div className="shrink-0">{footer}</div> : null}

        {/* 未保存修改二次确认弹窗 */}
        {confirmingDiscard ? (
          <div className="fixed inset-0 z-20 flex items-center justify-center p-4">
            <div
              aria-hidden
              className="fixed inset-0 bg-overlay"
              onClick={() => {
                setConfirmingDiscard(false)
                requestAnimationFrame(() => titleRef.current?.focus({ preventScroll: true }))
              }}
            />
            <div
              ref={discardDialogRef}
              role="alertdialog"
              aria-modal="true"
              aria-labelledby={discardTitleId}
              aria-describedby={discardDescId}
              data-testid="form-discard-dialog"
              onKeyDown={(event) => trapTabKey(event, discardDialogRef.current)}
              className="state-in relative z-10 w-full max-w-sm rounded-card border border-line bg-surface p-5 shadow-float"
            >
              <h3 id={discardTitleId} className="text-base font-semibold text-text">
                {confirmTitle}
              </h3>
              <p id={discardDescId} className="mt-2 text-sm text-text-secondary text-pretty">
                {confirmDescription}
              </p>
              <div className="mt-5 flex items-center justify-end gap-3">
                <Button
                  ref={discardStayRef}
                  type="button"
                  variant="secondary"
                  data-testid="form-discard-stay"
                  onClick={() => {
                    setConfirmingDiscard(false)
                    requestAnimationFrame(() => titleRef.current?.focus({ preventScroll: true }))
                  }}
                >
                  {stayLabel}
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  data-testid="form-discard-confirm"
                  onClick={() => {
                    setConfirmingDiscard(false)
                    onClose()
                  }}
                >
                  {discardLabel}
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  )
}
