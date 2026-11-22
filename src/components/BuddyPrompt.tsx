import { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { BuddyBadge } from '@/components/BuddyBadge'
import { InlineButton } from '@/components/InlineButton'
import { useMoment } from '@/components/useMoment'

export interface BuddyPromptProps {
  /** 碰过面（DATA §18.1）：为假时不渲染 */
  met: boolean
  /** 本人点过「下次还约」；永远不反映对方 */
  myWish: boolean
  isBuddy: boolean
  peerName: string
  /** 请求进行中：按钮置灰、挡住重复点击（焦点不掉） */
  busy: boolean
  onWish: () => void
}

/**
 * 接头房间底部的「下次还约」（DATA §18.8，DESIGN §8）：碰过面之后出现在输入区（或只读说明）之上，三种状态：
 * 未点 = 一句说明 + 胶囊按钮；已点未成 = 对勾 +「已点下次还约」+ 说明对方不知道；已是搭子 =「搭子」徽章 + 一句话。
 * 碰过面、成为搭子这两个时刻整行「时刻高亮」（§6），页面打开时已是这个状态的不亮。新状态 `state-in` 淡入。
 * 键盘点了按钮、按钮被状态文字替换时，焦点交给状态文字，读屏随即念出说明（这一次由焦点负责朗读，aria-live 暂时关掉，免得念两遍）。
 * 状态文字的外壳不随状态重挂：对方也点了、wished 变 buddy 时焦点留在原处，只有里层内容换掉并淡入。
 */
export function BuddyPrompt({ met, myWish, isBuddy, peerName, busy, onWish }: BuddyPromptProps) {
  const metLit = useMoment(met)
  const buddyLit = useMoment(isBuddy)
  const statusRef = useRef<HTMLDivElement>(null)
  const focusStatus = useRef(false)
  const [quiet, setQuiet] = useState(false)
  const state = isBuddy ? 'buddy' : myWish ? 'wished' : 'idle'

  // 不在请求中且仍停在 idle（含异步失败、同步失败被批处理合并或被重入锁拦截）：直接按状态兜底复位，防止 aria-live 卡死在 off（B-3）
  if (!busy && state === 'idle' && quiet) setQuiet(false)
  useEffect(() => {
    if (!busy && state === 'idle') focusStatus.current = false
  }, [busy, state])

  useEffect(() => {
    if (state === 'idle' || !focusStatus.current) return
    focusStatus.current = false
    statusRef.current?.focus({ preventScroll: true })
  }, [state])

  // 焦点已经交给状态文字：稍后把 aria-live 打开，之后对方点了导致的变化照常播报
  useEffect(() => {
    if (!quiet || state === 'idle') return
    const timer = setTimeout(() => setQuiet(false), 300)
    return () => clearTimeout(timer)
  }, [quiet, state])

  if (!met) return null
  const lit = metLit || buddyLit

  return (
    <div
      data-testid="buddy-prompt"
      data-state={state}
      data-moment={lit || undefined}
      // 状态变了读屏念新内容（挂上时的「未点」不念）；手机上成为搭子不弹轻提示，靠这里播报
      aria-live={quiet ? 'off' : 'polite'}
      className={cx(
        '-mx-4 -mt-3 mb-3 border-b border-line px-4 py-2 transition-[background-color] ease-soft',
        lit ? 'bg-subtle duration-enter' : 'duration-exit',
      )}
    >
      {state === 'idle' ? (
        <div className="flex min-h-11 items-center gap-3">
          {/* 两个分句各自成块：窄屏折行落在问号后面，不断在词中间 */}
          <p className="min-w-0 flex-1 text-xs text-text-secondary [overflow-wrap:anywhere]">
            <span className="inline-block max-w-full">下次还想和{peerName}约？</span>
            <span className="inline-block max-w-full">两个人都点了，就成了搭子</span>
          </p>
          <InlineButton
            busy={busy}
            data-testid="buddy-wish"
            onClick={(event) => {
              if (busy) return
              if (document.activeElement === event.currentTarget) {
                focusStatus.current = true
                setQuiet(true)
              }
              onWish()
            }}
          >
            下次还约
          </InlineButton>
        </div>
      ) : (
        <div ref={statusRef} tabIndex={-1} data-testid="buddy-status" className="flex min-h-11 items-center outline-none">
          <div key={state} className="state-in flex min-w-0 items-center gap-2">
            {state === 'buddy' ? (
              <>
                <BuddyBadge />
                <p className="min-w-0 text-xs text-text-secondary text-pretty [overflow-wrap:anywhere]">
                  你们是搭子了，以后{peerName}发的信号会排在附近前面
                </p>
              </>
            ) : (
              <p className="min-w-0 text-xs text-text-secondary text-pretty">
                <span className="inline-flex items-center gap-1 align-top font-medium text-text">
                  <Check size={14} strokeWidth={2} className="shrink-0" aria-hidden />
                  已点下次还约。
                </span>
                对方也点了才会成为搭子，对方不会知道你点过
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
