import { Suspense, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Smile } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { GsEmojiPicker, preloadGsEmojiPicker } from '@/components/gsEmojiPickerLazy'
import { GsEmojiPickerBoundary } from '@/components/GsEmojiPickerBoundary'
import { gsEmojiShortcode, type GsEmojiCode } from '@/components/gsEmojiText'
import type { GsStickerId } from '@/lib/gsStickers'

export interface GsEmojiPickerOptions {
  /** 要插入的输入框 */
  targetRef: RefObject<HTMLTextAreaElement | HTMLInputElement | null>
  value: string
  onChange: (next: string) => void
  /** 插入后的整段文本是否仍在字数上限内（各输入框自己的计数口径） */
  fits: (next: string) => boolean
  /** 放不下时的提示前半句，如「最多 40 字」 */
  limitText: string
  /** 发送 / 保存中：按钮挡住 */
  disabled?: boolean
  /** V1.2-6：仅 DM/接头房间输入区传入，开启面板内「切片精灵」贴纸标签 */
  onPickSticker?: (id: GsStickerId) => void
}

/**
 * 输入框旁的「表情」按钮 + 懒加载面板（DESIGN §17）。返回按钮与面板两块，由各输入区自己摆位置：
 * 私信 / 评论 / 接头房间按钮在输入框左侧、面板在输入行上方；发帖 / 编辑按钮在正文框下方右侧、面板紧随其后。
 * - 插到光标处（没碰过输入框时接在末尾），插完光标落在表情之后；超出上限不插，面板顶行给出提示。
 * - 点按钮、点格子都不抢输入框焦点（手机键盘不收）；键盘打开时焦点进网格第一格，Esc 关并还焦点给按钮。
 * - 存储即原文：插进去的就是 `[gs:code]` 短码，计数、敏感词、搜索都按原文算。
 */
export function useGsEmojiPicker({ targetRef, value, onChange, fits, limitText, disabled, onPickSticker }: GsEmojiPickerOptions) {
  const [open, setOpen] = useState(false)
  const [keyboard, setKeyboard] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const panelId = useId()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const caret = useRef<number | null>(null)
  /** 输入框是否被聚焦过：没碰过时 selectionStart 在各浏览器不一致（预填正文可能是 0），一律接在末尾 */
  const touched = useRef(false)

  // 挂在 document 上：抽屉里的输入框可能晚于本 hook 挂载（vaul 传送门），直接绑元素会绑空
  useEffect(() => {
    const mark = (event: FocusEvent) => {
      if (event.target === targetRef.current) touched.current = true
    }
    if (document.activeElement && document.activeElement === targetRef.current) touched.current = true
    document.addEventListener('focusin', mark)
    return () => document.removeEventListener('focusin', mark)
  }, [targetRef])

  // 受控输入框换值后浏览器会把光标挪到末尾，这里放回插入点之后
  useLayoutEffect(() => {
    const at = caret.current
    const el = targetRef.current
    if (at === null || !el) return
    caret.current = null
    el.setSelectionRange(at, at)
  }, [value, targetRef])

  function insert(code: GsEmojiCode) {
    const el = targetRef.current
    if (disabled || el?.readOnly) return
    const token = gsEmojiShortcode(code)
    let start = el && touched.current ? (el.selectionStart ?? value.length) : value.length
    let end = el && touched.current ? (el.selectionEnd ?? start) : value.length
    // 光标落在已有短码中间（如 `[gs:co|ffee]`）：挪到那个短码之后，不把它拆坏
    if (start === end) {
      for (const m of value.matchAll(/\[gs:[a-z]{2,10}\]/g)) {
        if (start > m.index && start < m.index + m[0].length) start = end = m.index + m[0].length
      }
    }
    const next = value.slice(0, start) + token + value.slice(end)
    if (!fits(next)) {
      setNote(`放不下了，${limitText}`)
      return
    }
    setNote(null)
    caret.current = start + token.length
    touched.current = true
    onChange(next)
  }

  function close(returnFocus: boolean) {
    setOpen(false)
    setNote(null)
    if (returnFocus) buttonRef.current?.focus({ preventScroll: true })
  }

  const button = (
    <button
      ref={buttonRef}
      type="button"
      aria-label="插入表情"
      aria-expanded={open}
      aria-controls={open ? panelId : undefined}
      aria-disabled={disabled || undefined}
      data-testid="gs-emoji-toggle"
      onMouseDown={(event) => event.preventDefault()}
      onPointerEnter={preloadGsEmojiPicker}
      onFocus={preloadGsEmojiPicker}
      onClick={(event) => {
        if (disabled) return
        // detail === 0：键盘（回车 / 空格）触发的点击
        setKeyboard(event.detail === 0)
        if (open) close(false)
        else setOpen(true)
      }}
      className={cx(
        'focus-ring inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card',
        'transition-[transform,background-color,color] duration-press ease-soft active:scale-[0.97]',
        'aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:active:scale-100',
        open ? 'bg-subtle text-text' : 'text-text-secondary hover:bg-subtle hover:text-text',
      )}
    >
      <Smile size={20} strokeWidth={1.5} aria-hidden />
    </button>
  )

  const panel = open ? (
    <GsEmojiPickerBoundary>
      <Suspense fallback={null}>
        <GsEmojiPicker
          id={panelId}
          autoFocus={keyboard}
          note={note}
          onPick={insert}
          onPickSticker={onPickSticker}
          onClose={() => close(true)}
        />
      </Suspense>
    </GsEmojiPickerBoundary>
  ) : null

  return { button, panel, open, close }
}
