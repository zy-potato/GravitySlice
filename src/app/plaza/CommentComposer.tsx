import { useEffect, useId, useLayoutEffect, useRef, type FormEvent, type KeyboardEvent, type ReactNode, type Ref, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { COMMENT_TEXT_MAX, normalizeCommentText } from '@/data'
import { Button } from '@/components/Button'
import { lockBodyScroll } from '@/components/bodyScrollLock'
import { trapTabKey } from '@/components/focusTrap'
import { useGsEmojiPicker } from '@/components/useGsEmojiPicker'
import { useVisualViewport } from '@/components/useVisualViewport'

/** 写到这么多字才显示「n / 200」（接近上限才出现，DATA §26.3） */
const COUNT_FROM = COMMENT_TEXT_MAX - 20
/**
 * 输入框长到这么高后在框里滚动：17/26 字 4 行左右（+ 上下 9）。按 5 个 26 的行高放：
 * 连续表情的行实际约 31 高，按 4×26 封顶时第 4 行表情就开始滚，首行上半截被裁
 */
const MAX_HEIGHT = 26 * 5 + 18

export interface CommentComposerProps {
  value: string
  onChange: (value: string, caret?: number | null) => void
  /** 正在回复的人：输入框上方一行「回复 某代号」+ 取消 */
  replyName: string | null
  onCancelReply: () => void
  sending: boolean
  /** 数据层的输入错误（空、超长、敏感词，`field === 'comment'`），显示在输入框下 */
  error: string | null
  onSubmit: () => void
  /** Esc：手机底部输入区收起（先取消回复）；右栏里只取消回复 */
  onEscape: () => void
  textareaRef: RefObject<HTMLTextAreaElement | null>
  /** 'dock'：<1024 换掉操作条贴底；'rail'：电脑右栏底部常驻 */
  variant: 'dock' | 'rail'
  /** 可选行内触发钮（如 `@` 提到），与输入框同行避免增高贴底栏 */
  mentionTrigger?: ReactNode
  /** 仅已选 `@` 或展开候选面板时渲染的上方托盘 */
  mentionTray?: ReactNode
  /** `@` 候选面板是否展开（code-v1.4-2 M-1：按 Escape 时优先于整条评论浮层收起） */
  mentionPickerOpen?: boolean
  /** 收起 `@` 候选面板 */
  onCloseMentionPicker?: () => void
  /**
   * 游客（V1.3-3 §2）：给了就只读——点输入框或在里面按键即拉起登录引导，不让人打了半天字到「发送」才被拦
   * （design-v1.3-3 中 4，≥1024 右栏常驻输入框；手机底部输入区本来就要先点「说点什么」）
   */
  guestGate?: () => void
  ref?: Ref<HTMLDivElement>
}

/**
 * 评论输入区（DATA §26.3，DESIGN §8 评论区）：单行起，随内容长高（封顶 5 个行高，表情行也放得下 4 行）后在框里滚动；
 * 17px 字（iOS 不放大）；接近 200 字才显示计数；回车发送（输入法组字时的回车不算），换行本来就会被并成空格。
 * 「发送」空着或超字数时是中性次级按钮，写了字才亮成强调色；发送中 aria-disabled，焦点不掉；点它不抢输入框焦点（手机键盘不收）。
 * 只管外观与键盘，数据与草稿在详情页。
 */
export function CommentComposer({
  value,
  onChange,
  replyName,
  onCancelReply,
  sending,
  error,
  onSubmit,
  onEscape,
  textareaRef,
  variant,
  mentionTrigger,
  mentionTray,
  mentionPickerOpen = false,
  onCloseMentionPicker,
  guestGate,
  ref,
}: CommentComposerProps) {
  const inputId = useId()
  const countId = useId()
  const errorId = useId()
  const hintId = useId()
  const length = normalizeCommentText(value).length
  const over = length > COMMENT_TEXT_MAX
  const blocked = sending || length === 0 || over
  const showCount = length >= COUNT_FROM
  const emoji = useGsEmojiPicker({
    targetRef: textareaRef,
    value,
    onChange,
    fits: (next) => normalizeCommentText(next).length <= COMMENT_TEXT_MAX,
    limitText: `最多 ${COMMENT_TEXT_MAX} 字`,
  })

  // 随内容长高：先归零再量 scrollHeight，封顶后内部滚动
  useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`
  }, [value, textareaRef])

  function submit(event?: FormEvent) {
    event?.preventDefault()
    if (!blocked) onSubmit()
  }

  /** Escape 逐层收起（code-v1.4-2 M-1）：表情面板 → `@` 面板 → 外层收起/取消回复 */
  function handleLayeredEscape(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    event.stopPropagation()
    if (emoji.open) {
      emoji.close(false)
      textareaRef.current?.focus({ preventScroll: true })
      return
    }
    if (mentionPickerOpen && onCloseMentionPicker) {
      onCloseMentionPicker()
      textareaRef.current?.focus({ preventScroll: true })
      return
    }
    onEscape()
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // 游客只读：Tab 照常移走焦点，其余输入键（含回车）拉起登录引导
    if (guestGate && event.key !== 'Tab' && event.key !== 'Escape' && !event.metaKey && !event.ctrlKey && !event.altKey) {
      if (event.key.length === 1 || event.key === 'Enter' || event.key === 'Backspace') {
        event.preventDefault()
        guestGate()
      }
      return
    }
    if (event.key === 'Escape') {
      handleLayeredEscape(event)
      return
    }
    if (event.key !== 'Enter' || event.shiftKey) return
    // 输入法选字时的回车是确认候选词（Safari 在 compositionend 之后还会补一个 keyCode 229 的 keydown）
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    event.preventDefault()
    submit()
  }

  const describedBy = [replyName ? hintId : null, error ? errorId : null, countId].filter(Boolean).join(' ')

  const field = (
    <textarea
      ref={textareaRef}
      id={inputId}
      name="comment"
      rows={1}
      maxLength={2000}
      value={value}
      onChange={(event) => onChange(event.target.value, event.target.selectionStart)}
      onKeyDown={onKeyDown}
      readOnly={guestGate ? true : undefined}
      onClick={guestGate}
      aria-label={replyName ? `回复${replyName}` : '写评论'}
      aria-describedby={describedBy}
      aria-invalid={Boolean(error) || over || undefined}
      placeholder={guestGate ? '登录后参与评论' : replyName ? '写下你的回复' : '说点什么'}
      enterKeyHint="send"
      autoComplete="off"
      data-testid="comment-input"
      className={cx(
        'focus-ring block min-h-11 min-w-0 resize-none rounded-card bg-subtle px-3 py-[9px] text-base outline-none',
        variant === 'rail' ? 'w-full' : 'flex-1',
        'overflow-y-auto overscroll-contain [overflow-wrap:anywhere] placeholder:text-text-secondary',
        'transition-[box-shadow] duration-micro',
        (error || over) && 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-danger!',
      )}
    />
  )
  const send = (
    <Button
      type="submit"
      variant={blocked && !sending ? 'secondary' : 'primary'}
      aria-disabled={blocked || undefined}
      aria-busy={sending || undefined}
      data-testid="comment-send"
      // 点按钮不抢输入框焦点：手机上键盘不收，失败了可以接着改
      onMouseDown={(event) => event.preventDefault()}
      className={cx(
        'px-4 aria-disabled:cursor-default aria-disabled:active:scale-100',
        sending ? 'opacity-40' : blocked && 'text-text-secondary',
      )}
    >
      发送
    </Button>
  )

  return (
    <div
      ref={ref}
      data-testid="comment-composer"
      data-variant={variant}
      onKeyDown={handleLayeredEscape}
      // 整条全宽的输入区只淡入、不缩放（375 宽从 0.96 放大，两端各收进约 7px，看着像在抖）
      className={cx(variant === 'dock' ? 'px-2' : 'px-4', 'fade-in')}
    >
      {replyName ? (
        <div className="flex h-8 items-center gap-2 text-xs text-text-secondary" data-testid="comment-reply-hint">
          <p id={hintId} className="min-w-0 flex-1 truncate">
            回复 <span className="font-medium text-text">{replyName}</span>
          </p>
          <button
            type="button"
            aria-label={`取消回复${replyName}`}
            data-testid="comment-reply-cancel"
            onMouseDown={(event) => event.preventDefault()}
            onClick={onCancelReply}
            className={cx(
              'focus-ring relative -mr-1 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-text-secondary hover:text-text',
              "after:absolute after:-inset-2.5 after:content-['']",
              'transition-transform duration-press ease-soft active:scale-[0.97]',
            )}
          >
            <X size={18} strokeWidth={1.5} aria-hidden />
          </button>
        </div>
      ) : null}
      {mentionTray}
      {emoji.panel ? <div className="mb-1.5">{emoji.panel}</div> : null}
      {variant === 'rail' ? (
        // 电脑右栏约 320 宽：@ / 表情 / 发送放到输入框下方一行，输入框独占整行（design-v1.2-5 中 2）
        <form onSubmit={submit} className="flex flex-col gap-1.5">
          {field}
          <div className="flex items-center gap-2">
            {mentionTrigger}
            {emoji.button}
            <span className="flex-1" />
            {send}
          </div>
        </form>
      ) : (
        <form onSubmit={submit} className="flex items-end gap-2">
          {mentionTrigger}
          {emoji.button}
          {field}
          {send}
        </form>
      )}
      {/* 错误在左、计数在右；都没有时这一行不占高度 */}
      <div className={cx('flex items-start gap-3 text-xs', (error || showCount) && 'pt-1')}>
        <p id={errorId} role="alert" data-testid="comment-error" className="min-w-0 flex-1 text-danger text-pretty">
          {error}
        </p>
        <p
          id={countId}
          data-testid="comment-count"
          className={cx('shrink-0 tnum', !showCount && 'sr-only', over ? 'text-danger' : 'text-text-secondary')}
        >
          <span aria-hidden>
            {length} / {COMMENT_TEXT_MAX}
          </span>
          <span className="sr-only">
            {over ? `超出 ${length - COMMENT_TEXT_MAX} 字` : `最多 ${COMMENT_TEXT_MAX} 字，已写 ${length} 字`}
          </span>
        </p>
      </div>
    </div>
  )
}

/**
 * 移动端 / 平板帖子评论「遮罩 + 贴键盘输入条」（V1.4-2 三分法，DESIGN §18）：
 * 点击占位条 / 评论钮 / 回复后以独立浮层弹出，半透明遮罩覆盖页面，输入条贴在可视视口底边（键盘上沿）；
 * 页面本体与底部操作条不移动、不跳动；点遮罩、按 Esc 或发送成功立即收起（取消时保留草稿）。
 */
export function CommentInputOverlay({
  open,
  replyName,
  onClose,
  children,
}: {
  open: boolean
  replyName: string | null
  onClose: () => void
  children: ReactNode
}) {
  const vv = useVisualViewport(open)
  const dockRef = useRef<HTMLDivElement>(null)

  // 遮罩打开期间用引用计数锁住底层页面滚动，避免 iOS / WebKit 点击 Portal 按钮时触发页面滚动并吞掉 click
  useEffect(() => {
    if (!open) return
    return lockBodyScroll()
  }, [open])

  if (!open || typeof document === 'undefined') return null

  return createPortal(
    <div data-testid="comment-overlay" className="fixed inset-0 z-40">
      <div
        aria-hidden
        data-testid="comment-overlay-backdrop"
        onClick={onClose}
        className="form-modal-backdrop absolute inset-0 bg-overlay touch-none"
      />
      <div
        ref={dockRef}
        role="dialog"
        aria-modal="true"
        aria-label={replyName ? `回复${replyName}` : '写评论'}
        data-testid="comment-overlay-dock"
        style={{ bottom: `${vv.bottomGap}px` }}
        onKeyDown={(event) => {
          if (event.key === 'Tab') {
            trapTabKey(event, dockRef.current)
            return
          }
          // 子面板（表情 / @）先消费 Escape 时，不关闭整条评论浮层
          if (event.key === 'Escape' && !event.defaultPrevented) {
            event.preventDefault()
            onClose()
          }
        }}
        className={cx(
          'absolute inset-x-0 z-10 border-t border-line bg-bg pt-2 md:pl-20',
          vv.active ? 'pb-2' : 'pb-[calc(8px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]',
        )}
      >
        <div className="mx-auto w-full max-w-[600px]">{children}</div>
      </div>
    </div>,
    document.body,
  )
}
