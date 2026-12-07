import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { AtSign, X } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import { data, type VisitorPublic } from '@/data'
import {
  filterMentionCandidates,
  findActiveMentionQuery,
  stripMentionTrigger,
  type ActiveMentionTrigger,
} from '@/app/plaza/mentionInput'

const press = 'transition-transform duration-press ease-soft active:scale-[0.97]'

export interface UseMentionPickerOptions {
  visitorId: string
  max: number
  value: string
  onChangeText: (next: string) => void
  textareaRef: RefObject<HTMLTextAreaElement | null>
  disabled?: boolean
  isRegistered?: boolean
  onRequireRegistered?: () => void
  testIdPrefix: 'comment-mention' | 'composer-mention' | 'post-edit-mention'
  limitToastId: string
  /** 视觉变体：评论沿用轻量样式，发帖/编辑保持严格中性（DESIGN §1.2 强调色白名单） */
  accentChips?: boolean
  /** 触发图标尺寸（默认 18；发帖工具栏传 20 与同排图标齐平） */
  iconSize?: 18 | 20
}

export interface MentionPickerController {
  selected: VisitorPublic[]
  setSelected: React.Dispatch<React.SetStateAction<VisitorPublic[]>>
  open: boolean
  trigger: ActiveMentionTrigger | null
  candidates: VisitorPublic[] | null
  ensureCandidates: () => Promise<VisitorPublic[]>
  toggleManual: () => Promise<void>
  close: () => void
  clear: () => void
  /** 在 textarea 的 onChange 中调用：检测键入 `@` 自动唤起并按关键词实时筛选 */
  handleTextChange: (nextValue: string, caret: number | null) => void
  triggerButton: ReactNode
  tray: ReactNode
}

/**
 * 统一的 `@` 互关/搭子选择器 Hook（B4 评论键入 `@` 自动联想 + D2 发帖/编辑 `@` 提及共用）：
 * - 点击 `@` 按钮：手动切换候选面板，支持多选切换；
 * - 在正文/评论框键入 `@` 或 `@关键词`：自动加载并按昵称/引力号实时过滤互关与搭子，点选后自动加入 chip 并清掉 `@关键词` 触发串；
 * - 按 Escape 或删掉 `@` 自动收起，不干扰邮箱等含 `@` 的普通文本。
 */
export function useMentionPicker({
  visitorId,
  max,
  value,
  onChangeText,
  textareaRef,
  disabled = false,
  isRegistered = true,
  onRequireRegistered,
  testIdPrefix,
  limitToastId,
  accentChips = false,
  iconSize = 18,
}: UseMentionPickerOptions): MentionPickerController {
  const [selected, setSelected] = useState<VisitorPublic[]>([])
  const [open, setOpen] = useState(false)
  const [candidates, setCandidates] = useState<VisitorPublic[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [trigger, setTrigger] = useState<ActiveMentionTrigger | null>(null)
  const candidatesRef = useRef<VisitorPublic[] | null>(null)
  const inFlightRef = useRef<Promise<VisitorPublic[]> | null>(null)
  const loadedForRef = useRef<string | null>(null)
  const valueRef = useRef(value)
  useLayoutEffect(() => {
    valueRef.current = value
  })

  const ensureCandidates = useCallback(async (): Promise<VisitorPublic[]> => {
    if (!visitorId) return []
    if (candidatesRef.current !== null && loadedForRef.current === visitorId) {
      return candidatesRef.current
    }
    // code-v1.4-6b M-3：并发调用复用同一在途 Promise，不早退返回空数组
    if (inFlightRef.current && loadedForRef.current === visitorId) {
      return inFlightRef.current
    }
    const targetVisitor = visitorId
    loadedForRef.current = targetVisitor
    setLoading(true)
    let task: Promise<VisitorPublic[]> | null = null
    task = (async (): Promise<VisitorPublic[]> => {
      try {
        const [mutualPage, buddies] = await Promise.all([
          data.listFollows(targetVisitor, targetVisitor, 'mutual', { limit: 50 }),
          data.listBuddies(targetVisitor),
        ])
        const map = new Map<string, VisitorPublic>()
        for (const item of mutualPage.items) {
          if (item.user.id !== targetVisitor) map.set(item.user.id, item.user)
        }
        for (const buddy of buddies) {
          if (buddy.peer.id !== targetVisitor && !map.has(buddy.peer.id)) {
            map.set(buddy.peer.id, buddy.peer)
          }
        }
        const list = [...map.values()]
        candidatesRef.current = list
        setCandidates(list)
        return list
      } catch {
        // code-v1.4-6b M-3：网络抖动失败不永久缓存空数组，保留下次唤起重试机会
        candidatesRef.current = null
        if (loadedForRef.current === targetVisitor) loadedForRef.current = null
        setCandidates([])
        return []
      } finally {
        if (inFlightRef.current === task) inFlightRef.current = null
        setLoading(false)
      }
    })()
    inFlightRef.current = task
    return task
  }, [visitorId])

  const close = useCallback(() => {
    setOpen(false)
    setTrigger(null)
  }, [])

  const clear = useCallback(() => {
    setSelected([])
    setOpen(false)
    setTrigger(null)
  }, [])

  const toggleManual = useCallback(async () => {
    if (disabled) return
    if (!isRegistered) {
      onRequireRegistered?.()
      return
    }
    setTrigger(null)
    const nextOpen = !open
    setOpen(nextOpen)
    if (nextOpen) await ensureCandidates()
  }, [disabled, isRegistered, onRequireRegistered, open, ensureCandidates])

  const handleTextChange = useCallback(
    (nextValue: string, caret: number | null) => {
      onChangeText(nextValue)
      if (disabled || !isRegistered) return
      const active = findActiveMentionQuery(nextValue, caret ?? nextValue.length)
      if (active) {
        setTrigger(active)
        setOpen(true)
        void ensureCandidates()
      } else if (trigger !== null) {
        setTrigger(null)
        setOpen(false)
      }
    },
    [onChangeText, disabled, isRegistered, ensureCandidates, trigger],
  )

  const handleSelectCandidate = useCallback(
    (candidate: VisitorPublic) => {
      if (disabled) return
      if (trigger !== null) {
        setSelected((prev) => {
          if (prev.some((m) => m.id === candidate.id)) return prev
          if (prev.length >= max) {
            toast.info(`最多只能 @ ${max} 位互关或搭子`, { id: limitToastId })
            return prev
          }
          return [...prev, candidate]
        })
        const { nextText, nextCaret } = stripMentionTrigger(valueRef.current, trigger)
        onChangeText(nextText)
        setTrigger(null)
        setOpen(false)
        requestAnimationFrame(() => {
          const el = textareaRef.current
          if (!el) return
          el.focus({ preventScroll: true })
          el.setSelectionRange(nextCaret, nextCaret)
        })
        return
      }
      setSelected((prev) => {
        if (prev.some((m) => m.id === candidate.id)) {
          return prev.filter((m) => m.id !== candidate.id)
        }
        if (prev.length >= max) {
          toast.info(`最多只能 @ ${max} 位互关或搭子`, { id: limitToastId })
          return prev
        }
        return [...prev, candidate]
      })
    },
    [disabled, trigger, max, limitToastId, onChangeText, textareaRef],
  )

  const removeSelected = useCallback(
    (candidate: VisitorPublic) => {
      if (disabled) return
      setSelected((prev) => prev.filter((m) => m.id !== candidate.id))
    },
    [disabled],
  )

  const filteredCandidates = useMemo(() => {
    if (!candidates) return null
    return trigger ? filterMentionCandidates(candidates, trigger.query) : candidates
  }, [candidates, trigger])

  const triggerButton = (
    <button
      type="button"
      data-testid={`${testIdPrefix}-trigger`}
      aria-label="提到互关或搭子"
      aria-expanded={open}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => void toggleManual()}
      className={cx(
        'focus-ring inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card disabled:pointer-events-none disabled:opacity-40',
        open || selected.length > 0
          ? accentChips
            ? 'bg-subtle text-accent'
            : 'bg-subtle text-text'
          : 'text-text-secondary hover:bg-subtle hover:text-text',
        press,
      )}
    >
      <AtSign size={iconSize} strokeWidth={1.5} aria-hidden />
    </button>
  )

  const tray =
    selected.length > 0 || open ? (
      <div
        className="mb-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-2 text-xs"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && open) {
            event.preventDefault()
            event.stopPropagation()
            close()
            textareaRef.current?.focus({ preventScroll: true })
          }
        }}
      >
        {selected.map((u) => (
          <button
            key={u.id}
            type="button"
            data-testid={`${testIdPrefix}-chip`}
            disabled={disabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => removeSelected(u)}
            aria-label={`移除 @${u.name}`}
            className={cx(
              'focus-ring relative inline-flex h-8 cursor-pointer items-center gap-1 rounded-full px-2.5 font-medium disabled:opacity-50',
              "after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-['']",
              accentChips
                ? 'bg-accent/10 text-accent hover:bg-accent/15'
                : 'border border-line-strong bg-subtle text-text hover:bg-line',
            )}
          >
            <span>@{u.name}</span>
            <X size={12} strokeWidth={1.5} aria-hidden />
          </button>
        ))}
        {open ? (
          <div
            data-testid={`${testIdPrefix}-picker`}
            className="flex w-full flex-col gap-1.5 rounded-card border border-line bg-bg p-2"
          >
            {trigger && trigger.query ? (
              <span className="text-xs text-text-secondary" data-testid={`${testIdPrefix}-query`}>
                筛选：@{trigger.query}
              </span>
            ) : null}
            {loading ? (
              <span role="status" className="text-text-secondary">
                加载互关与搭子中…
              </span>
            ) : filteredCandidates && filteredCandidates.length > 0 ? (
              <div
                role="listbox"
                aria-multiselectable="true"
                aria-label="可提到的互关或搭子"
                className="flex flex-wrap items-center gap-x-1.5 gap-y-2"
              >
                {filteredCandidates.map((u) => {
                  const isSelected = selected.some((m) => m.id === u.id)
                  return (
                    <button
                      key={u.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      data-testid={`${testIdPrefix}-option`}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => handleSelectCandidate(u)}
                      className={cx(
                        'focus-ring relative inline-flex h-8 cursor-pointer items-center rounded-full px-2.5 transition-colors',
                        "after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-['']",
                        isSelected
                          ? accentChips
                            ? 'bg-accent text-on-accent'
                            : 'bg-text text-bg'
                          : 'bg-subtle text-text hover:bg-line',
                      )}
                    >
                      @{u.name}
                    </button>
                  )
                })}
              </div>
            ) : trigger && trigger.query ? (
              <span role="status" className="text-text-secondary" data-testid={`${testIdPrefix}-empty`}>
                没找到匹配「{trigger.query}」的互关或搭子
              </span>
            ) : (
              <span role="status" className="text-text-secondary" data-testid={`${testIdPrefix}-empty`}>
                暂无可 @ 的互关或搭子
              </span>
            )}
          </div>
        ) : null}
      </div>
    ) : null

  return {
    selected,
    setSelected,
    open,
    trigger,
    candidates,
    ensureCandidates,
    toggleManual,
    close,
    clear,
    handleTextChange,
    triggerButton,
    tray,
  }
}
