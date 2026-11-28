import { useEffect, useRef, useState, type ReactNode } from 'react'
import { clsx as cx } from 'clsx'
import type { SliceKey } from '@/data'
import { Button } from '@/components/Button'
import { useGsEmoji } from '@/components/useGsEmoji'
import { Countdown } from '@/components/SignalCard'
import { SourcePostLink } from '@/components/SourcePostLink'
import { SliceIcon } from '@/components/SliceIcon'
import { sliceMeta } from '@/components/slices'

export interface MySignalCardProps {
  slice: SliceKey
  /** 一句话；为空时主句用地标 */
  note: string
  placeLabel: string
  /** 还缺几人（DATA §16.1 remaining）；0 =「人齐了」 */
  remaining: number
  expiresAt: string
  responseCount: number
  /**
   * 底栏状态文案，按「想加入的人」列表写的摘要（如「已同意 1 人 · 1 人等你回复」）；null = 没有要显示的人。
   * 不传（列表还没加载出来）时退回按回应数写的「n 人想加入」
   */
  statusText?: string | null
  /** card：附近页置顶的独立卡片；row：放进「我的」页分组列表 */
  variant?: 'card' | 'row'
  /** 附近页已按切片分 tab，置顶卡片不再重复切片名 */
  showSlice?: boolean
  /** 是否显示「我发起的」标签；「我的」页的分组标题已经是「我发起的」，行内不再重复 */
  showBadge?: boolean
  /** 结束这条信号；返回是否成功（轻提示由调用方负责） */
  onEnd: () => Promise<boolean>
  /** S3 是否已续过时（限 1 次） */
  extended?: boolean
  /** S3 续时 +30 分钟；传入时在底栏显示「续时 +30 分」按钮（已续时显示「已续时」） */
  onExtend?: () => Promise<boolean>
  /** 信号 id，写到 data-signal-id 上，方便测试定位 */
  signalId?: string
  /** 正文与底栏之间的内容：「想加入的人」（ResponderList） */
  children?: ReactNode
  /** 信号引用的原帖地址（DATA §27.5）：一句话上方多一行「来自一篇帖子」；null 不显示 */
  sourceHref?: string | null
}

/** 「我发起的」小标签：与「演示」同规格的中性描边胶囊 */
export function MineBadge({ className }: { className?: string }) {
  return (
    <span
      className={cx(
        'inline-flex h-5 shrink-0 items-center rounded-full border border-line-strong px-2 text-xs leading-none text-text-secondary',
        className,
      )}
    >
      我发起的
    </span>
  )
}

/**
 * 我发起的、进行中的信号（DATA §11.3）：标「我发起的」，不显示距离档位（距离是看的人与信号之间的，对自己没有意义），
 * 底部「结束」要再确认一次（结束后不能恢复），确认按钮用危险色。
 */
export function MySignalCard({
  slice,
  note,
  placeLabel,
  remaining,
  expiresAt,
  responseCount,
  statusText,
  variant = 'card',
  showSlice = true,
  showBadge = true,
  onEnd,
  extended = false,
  onExtend,
  signalId,
  children,
  sourceHref = null,
}: MySignalCardProps) {
  const meta = sliceMeta(slice)
  const status =
    statusText === undefined ? (responseCount > 0 ? `${responseCount} 人想加入` : '等附近的人回应') : (statusText ?? '等附近的人回应')
  const gs = useGsEmoji(note)
  const [confirming, setConfirming] = useState(false)
  const [ending, setEnding] = useState(false)
  const [extending, setExtending] = useState(false)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const endRef = useRef<HTMLButtonElement>(null)
  const focusNext = useRef<'cancel' | 'end' | null>(null)

  useEffect(() => {
    const target = focusNext.current
    if (!target) return
    focusNext.current = null
    ;(target === 'cancel' ? cancelRef : endRef).current?.focus()
  }, [confirming])

  async function confirmEnd() {
    if (ending) return
    setEnding(true)
    const ok = await onEnd()
    // 成功后这张卡片会被移除；失败时回到初始状态
    if (!ok) {
      setEnding(false)
      setConfirming(false)
    }
  }

  async function handleExtend() {
    if (!onExtend || extending || extended) return
    setExtending(true)
    try {
      await onExtend()
    } finally {
      setExtending(false)
    }
  }

  return (
    <article
      data-signal-id={signalId}
      data-testid="my-signal"
      className={cx('px-4 py-3', variant === 'card' && 'rounded-card bg-surface py-4')}
    >
      <div className="mb-1 flex items-center gap-1.5">
        {showSlice ? (
          <>
            <SliceIcon slice={slice} size={16} />
            <span className="text-xs text-text-secondary">{meta.name}</span>
          </>
        ) : null}
        {showBadge ? <MineBadge className={showSlice ? 'ml-1' : undefined} /> : null}
        <span className="flex-1" />
        <Countdown expiresAt={expiresAt} />
      </div>

      {sourceHref ? <SourcePostLink href={sourceHref} /> : null}

      <p className="text-base [overflow-wrap:anywhere]">
        {gs ? gs.GsEmojiText({ text: note || placeLabel }) : note || placeLabel}
      </p>

      <p className="-ml-4 mt-1 flex flex-wrap text-xs text-text-secondary tnum [clip-path:inset(0_0_0_16px)]">
        {note ? (
          <>
            <span className="meta-item">{placeLabel}</span>
            <span className="sr-only">，</span>
          </>
        ) : null}
        <span className="meta-item whitespace-nowrap" data-testid="remaining" data-remaining={remaining}>
          {remaining === 0 ? '人齐了' : `还缺 ${remaining} 人`}
        </span>
      </p>

      {children}

      <div className="mt-3 flex min-h-11 items-center justify-between gap-2 border-t border-line pt-3">
        <p className="min-w-0 flex-1 text-xs text-text-secondary text-pretty tnum" aria-live="polite" data-testid="my-signal-status">
          {confirming ? '结束后附近的人就看不到了' : status}
        </p>
        {confirming ? (
          <div className="flex shrink-0 gap-2">
            <Button
              ref={cancelRef}
              variant="text"
              disabled={ending}
              onClick={() => {
                focusNext.current = 'end'
                setConfirming(false)
              }}
            >
              先不
            </Button>
            <Button variant="danger" disabled={ending} onClick={() => void confirmEnd()}>
              {ending ? '正在结束…' : '确定结束'}
            </Button>
          </div>
        ) : (
          <div className="flex shrink-0 items-center gap-2">
            {onExtend ? (
              <Button
                variant="secondary"
                className="px-3.5"
                data-testid="my-signal-extend"
                disabled={extended || extending}
                aria-label={extended ? '已续时' : `为这条「${meta.name}」信号续时 30 分钟`}
                onClick={() => void handleExtend()}
              >
                {extended ? '已续时' : extending ? '续时中…' : '续时 +30分'}
              </Button>
            ) : null}
            <Button
              ref={endRef}
              variant="secondary"
              className="px-5"
              aria-label={`结束这条「${meta.name}」信号`}
              onClick={() => {
                focusNext.current = 'cancel'
                setConfirming(true)
              }}
            >
              结束
            </Button>
          </div>
        )}
      </div>
    </article>
  )
}
