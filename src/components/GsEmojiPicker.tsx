import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { clsx as cx } from 'clsx'
import { GS_EMOJI, type GsEmojiCode } from '@/components/gsEmojiText'

const COLS = 4

/**
 * 表情选择面板（DESIGN §17，懒加载分块，只由 useGsEmojiPicker 挂载）：4×4 网格，每格 44×44。
 * - 一组按钮用漫游 tabindex：Tab 进来落在上次那一格，方向键在格间移动（左右按行接续，上下按列、到边停住），Home / End 到首末格；
 *   Esc 关面板并把焦点还给「表情」按钮。
 * - 鼠标 / 触摸点格子不抢输入框焦点（手机键盘不收），插到光标处；键盘选完焦点留在网格里，可连续插入。
 * - 顶部一行：平时显示悬停 / 聚焦那一格的名字（视觉提示，读屏已从按钮名读到）；放不下时换成上限提示，并播报一次。
 */
export function GsEmojiPicker({
  id,
  autoFocus,
  note,
  onPick,
  onClose,
}: {
  id: string
  /** 用键盘打开：挂上就把焦点放到第一格 */
  autoFocus: boolean
  /** 上限提示（如「最多 40 字，放不下这个表情了」）；null = 无 */
  note: string | null
  onPick: (code: GsEmojiCode) => void
  onClose: () => void
}) {
  const [active, setActive] = useState(0)
  const [hover, setHover] = useState<number | null>(null)
  const cells = useRef<(HTMLButtonElement | null)[]>([])

  const root = useRef<HTMLDivElement>(null)
  // 挂上时整块滚进可视区（抽屉里正文框下方可能在折叠线外）；键盘打开时焦点进第一格
  useEffect(() => {
    // 等入场缩放那一帧过去再量（state-in 从 0.96 起，挂载帧量出来偏短）；scroll-mb-3 再留出底栏下的余量
    requestAnimationFrame(() => root.current?.scrollIntoView({ block: 'nearest' }))
    if (autoFocus) cells.current[0]?.focus({ preventScroll: true })
  }, [autoFocus])

  function focusCell(index: number) {
    setActive(index)
    cells.current[index]?.focus()
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const last = GS_EMOJI.length - 1
    let next: number | null = null
    if (event.key === 'ArrowRight') next = Math.min(last, active + 1)
    else if (event.key === 'ArrowLeft') next = Math.max(0, active - 1)
    else if (event.key === 'ArrowDown') next = active + COLS <= last ? active + COLS : active
    else if (event.key === 'ArrowUp') next = active - COLS >= 0 ? active - COLS : active
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = last
    else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose()
      return
    }
    if (next === null) return
    event.preventDefault()
    focusCell(next)
  }

  return (
    <div
      ref={root}
      id={id}
      role="group"
      aria-label="表情"
      data-testid="gs-emoji-picker"
      onKeyDown={onKeyDown}
      className="state-in w-fit scroll-mb-3 rounded-card border border-line bg-surface p-1.5"
    >
      <p
        aria-hidden
        className={cx('h-6 px-1.5 text-xs leading-6', note ? 'text-danger' : 'text-text-secondary')}
      >
        {note ?? (hover === null ? '轻点插入表情' : GS_EMOJI[hover]?.label)}
      </p>
      <span role="status" className="sr-only">
        {note}
      </span>
      <div className="grid grid-cols-4 gap-1">
        {GS_EMOJI.map((emoji, index) => (
          <button
            key={emoji.code}
            ref={(node) => {
              cells.current[index] = node
            }}
            type="button"
            tabIndex={index === active ? 0 : -1}
            aria-label={emoji.label}
            title={emoji.label}
            data-testid="gs-emoji-option"
            data-code={emoji.code}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setActive(index)
              onPick(emoji.code)
            }}
            onFocus={() => {
              setActive(index)
              setHover(index)
            }}
            onBlur={() => setHover(null)}
            onPointerEnter={() => setHover(index)}
            onPointerLeave={() => setHover(null)}
            className="focus-ring flex size-11 cursor-pointer items-center justify-center rounded-card text-text transition-[transform,background-color] duration-press ease-soft hover:bg-subtle active:scale-[0.97]"
          >
            <svg aria-hidden focusable="false" className="size-6">
              <use href={`/emoji/gs-emoji.svg#gs-${emoji.code}`} />
            </svg>
          </button>
        ))}
      </div>
    </div>
  )
}
