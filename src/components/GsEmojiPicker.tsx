import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { clsx as cx } from 'clsx'
import { GS_EMOJI, type GsEmojiCode } from '@/components/gsEmojiText'
import { GS_STICKERS, gsStickerUrl, type GsStickerId } from '@/lib/gsStickers'

const EMOJI_COLS = 4
const STICKER_COLS = 4

type PickerTab = 'emoji' | 'sticker'

/**
 * 表情与贴纸选择面板（DESIGN §17，懒加载分块，只由 useGsEmojiPicker 挂载）：
 * - 小表情：16 枚几何短码（4×4，44×44）；点击后顶行显示「已插入：XXX」1.5s（design-v1.2-5 低 1）。
 * - 切片精灵（传入 onPickSticker 时出现 Tab）：12 枚 256×256 静态透明 WebP 贴纸（4×3），点一下即发送。
 * - 超字数提示加 `w-0 min-w-full truncate`，防止撑宽面板（design-v1.2-5 低 2）。
 */
export function GsEmojiPicker({
  id,
  autoFocus,
  note,
  onPick,
  onPickSticker,
  onClose,
}: {
  id: string
  autoFocus: boolean
  note: string | null
  onPick: (code: GsEmojiCode) => void
  onPickSticker?: (id: GsStickerId) => void
  onClose: () => void
}) {
  const [tab, setTab] = useState<PickerTab>('emoji')
  const [active, setActive] = useState(0)
  const [hover, setHover] = useState<number | null>(null)
  const [pickedLabel, setPickedLabel] = useState<string | null>(null)
  const cells = useRef<(HTMLButtonElement | null)[]>([])
  const pickedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    requestAnimationFrame(() => root.current?.scrollIntoView({ block: 'nearest' }))
    if (autoFocus) cells.current[0]?.focus({ preventScroll: true })
  }, [autoFocus])

  useEffect(() => {
    return () => {
      if (pickedTimer.current) clearTimeout(pickedTimer.current)
    }
  }, [])

  const showPicked = (label: string) => {
    if (pickedTimer.current) clearTimeout(pickedTimer.current)
    setPickedLabel(`已插入：${label}`)
    pickedTimer.current = setTimeout(() => {
      setPickedLabel(null)
    }, 1500)
  }

  function focusCell(index: number) {
    setActive(index)
    cells.current[index]?.focus()
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const count = tab === 'emoji' ? GS_EMOJI.length : GS_STICKERS.length
    const cols = tab === 'emoji' ? EMOJI_COLS : STICKER_COLS
    const last = count - 1
    let next: number | null = null
    if (event.key === 'ArrowRight') next = Math.min(last, active + 1)
    else if (event.key === 'ArrowLeft') next = Math.max(0, active - 1)
    else if (event.key === 'ArrowDown') next = active + cols <= last ? active + cols : active
    else if (event.key === 'ArrowUp') next = active - cols >= 0 ? active - cols : active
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

  const headerText =
    note ??
    pickedLabel ??
    (hover === null
      ? tab === 'emoji'
        ? '轻点插入表情'
        : '轻点发送贴纸'
      : tab === 'emoji'
        ? GS_EMOJI[hover]?.label
        : GS_STICKERS[hover]?.label)

  return (
    <div
      ref={root}
      id={id}
      role="group"
      aria-label="表情与贴纸"
      data-testid="gs-emoji-picker"
      onKeyDown={onKeyDown}
      className="state-in w-fit max-w-full scroll-mb-3 rounded-card border border-line bg-surface p-1.5"
    >
      {onPickSticker ? (
        <div role="tablist" aria-label="表情分类" className="mb-1 flex gap-1 px-1">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'emoji'}
            data-testid="gs-tab-emoji"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setTab('emoji')
              setActive(0)
              setHover(null)
            }}
            className={cx(
              'focus-ring rounded-full px-2.5 py-1 text-xs transition-colors',
              tab === 'emoji' ? 'bg-subtle font-medium text-text' : 'text-text-secondary hover:text-text',
            )}
          >
            小表情
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'sticker'}
            data-testid="gs-tab-sticker"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setTab('sticker')
              setActive(0)
              setHover(null)
              setPickedLabel(null)
            }}
            className={cx(
              'focus-ring rounded-full px-2.5 py-1 text-xs transition-colors',
              tab === 'sticker' ? 'bg-subtle font-medium text-text' : 'text-text-secondary hover:text-text',
            )}
          >
            切片精灵
          </button>
        </div>
      ) : null}

      <p
        aria-hidden
        className={cx('h-6 w-0 min-w-full truncate px-1.5 text-xs leading-6', note ? 'text-danger' : 'text-text-secondary')}
      >
        {headerText}
      </p>
      <span role="status" className="sr-only">
        {note}
      </span>

      {tab === 'emoji' ? (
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
                showPicked(emoji.label)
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
      ) : (
        <div className="grid grid-cols-4 gap-1.5 p-0.5" data-testid="gs-sticker-grid">
          {GS_STICKERS.map((sticker, index) => (
            <button
              key={sticker.id}
              ref={(node) => {
                cells.current[index] = node
              }}
              type="button"
              tabIndex={index === active ? 0 : -1}
              aria-label={`发送贴纸：${sticker.label}`}
              title={sticker.label}
              data-testid="gs-sticker-option"
              data-sticker-id={sticker.id}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setActive(index)
                onPickSticker?.(sticker.id)
                onClose()
              }}
              onFocus={() => {
                setActive(index)
                setHover(index)
              }}
              onBlur={() => setHover(null)}
              onPointerEnter={() => setHover(index)}
              onPointerLeave={() => setHover(null)}
              className="focus-ring flex size-16 cursor-pointer flex-col items-center justify-center rounded-card p-1 transition-[transform,background-color] duration-press ease-soft hover:bg-subtle active:scale-[0.96]"
            >
              <img
                src={gsStickerUrl(sticker.id)}
                alt=""
                width={56}
                height={56}
                loading="lazy"
                draggable={false}
                className="size-14 object-contain select-none"
              />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
