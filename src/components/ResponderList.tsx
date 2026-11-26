import { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import type { ResponseView } from '@/data'
import { Button } from '@/components/Button'
import { DemoBadge } from '@/components/DemoBadge'
import { formatRaisedAgo } from '@/components/format'
import { InlineButton, InlineLink } from '@/components/InlineButton'
import { useMoment } from '@/components/useMoment'
import { useNow } from '@/components/useNow'
import { VisitorAvatar } from '@/components/VisitorAvatar'

export type ResponderAction = 'accept' | 'decline'

export interface ResponderListProps {
  /** 首次加载中：显示 skeletonRows 行骨架 */
  loading?: boolean
  skeletonRows?: number
  /** createdAt 升序，含已婉拒（DATA §14.2）；按原顺序摆，状态变了也不挪位置 */
  items: ResponseView[]
  /** 拉取失败：显示一行说明 +「重试」；已有列表时保留列表 */
  failed?: boolean
  onRetry?: () => void
  /** 同意 / 婉拒；返回是否成功（失败的轻提示由调用方负责） */
  onAct: (kind: ResponderAction, responseId: string) => Promise<boolean>
  /** 已同意的人对应的接头房间地址（DATA §15.3）；找不到为 null，不显示「去接头」 */
  meetHrefFor?: (item: ResponseView) => string | null
  /** 人齐了（DATA §16.1）：待处理行的「同意」不可点，「婉拒」照旧 */
  full?: boolean
  /** 刚举手、已轻提示过的回应 id：这几行挂上时高亮一下（DESIGN §6「时刻高亮」） */
  freshIds?: ReadonlySet<string>
  /** 值一变，freshIds 里的行重新高亮一次（点「去看看」滚过来时） */
  replay?: unknown
}

/**
 * 发起方：「想加入的人」（DATA §14.5），嵌在「我发起的」卡片正文与底栏之间。
 * 每行 32px 头像 + 代号 + 举手时间；待处理的行右侧「婉拒」「同意」两个胶囊按钮（同意用强调色，是这一步的主操作），
 * 已同意 = 对勾 +「已同意」主文字色，已婉拒 = 整行降为次级色 +「已婉拒」。没有人时不渲染。
 */
export function ResponderList({
  loading,
  skeletonRows = 1,
  items,
  failed,
  onRetry,
  onAct,
  meetHrefFor,
  full = false,
  freshIds,
  replay,
}: ResponderListProps) {
  if (!loading && !failed && items.length === 0) return null
  return (
    // tabIndex=-1：轻提示「去看看」把焦点交给这一块（DATA §16.4）
    <section
      aria-label="想加入的人"
      data-testid="responders"
      tabIndex={-1}
      className="mt-3 border-t border-line pt-1 outline-none"
    >
      {loading ? (
        <div role="status" aria-label="正在加载想加入的人">
          {Array.from({ length: Math.min(Math.max(skeletonRows, 1), 3) }, (_, i) => (
            <div key={i} className="flex min-h-14 motion-safe:animate-pulse items-center gap-3 py-2">
              <span className="size-8 shrink-0 rounded-full bg-subtle" />
              <span className="flex min-w-0 flex-1 flex-col gap-2">
                <span className="h-4 w-1/3 rounded-full bg-subtle" />
                <span className="h-3 w-1/4 rounded-full bg-subtle" />
              </span>
            </div>
          ))}
        </div>
      ) : (
        <ul>
          {items.map((item) => (
            <ResponderRow
              key={item.id}
              item={item}
              onAct={onAct}
              meetHref={item.status === 'accepted' ? (meetHrefFor?.(item) ?? null) : null}
              full={full}
              fresh={freshIds?.has(item.id) ?? false}
              replay={replay}
            />
          ))}
        </ul>
      )}
      {failed ? (
        <div className="flex min-h-11 items-center justify-between gap-3">
          <p role="alert" className="min-w-0 text-xs text-text-secondary text-pretty">
            想加入的人没加载出来
          </p>
          <Button variant="text" className="-mr-4" onClick={onRetry}>
            重试
          </Button>
        </div>
      ) : null}
    </section>
  )
}

interface ResponderRowProps {
  item: ResponseView
  onAct: ResponderListProps['onAct']
  meetHref: string | null
  full: boolean
  fresh: boolean
  replay: unknown
}

function ResponderRow({ item, onAct, meetHref, full, fresh, replay }: ResponderRowProps) {
  const now = useNow()
  const [busy, setBusy] = useState<ResponderAction | null>(null)
  const statusRef = useRef<HTMLSpanElement>(null)
  const linkRef = useRef<HTMLAnchorElement>(null)
  /** 键盘点了按钮、按钮被状态替换后，焦点交给「去接头」，没有入口时交给状态文字（读屏念出「已同意」/「已婉拒」） */
  const focusStatus = useRef(false)
  const { name, avatarSeed, avatarUrl, isDemo } = item.responder
  const declined = item.status === 'declined'
  const raised = `${formatRaisedAgo(item.createdAt, now)}举手`
  // 两个时刻：有人想加入（刚举手的行挂上）、同意（待处理变成已同意）
  const arrived = useMoment(fresh, { atMount: true, replay })
  const agreed = useMoment(item.status === 'accepted')
  const lit = arrived || agreed
  // 「演示」放在第二行末尾：第一行留给代号，窄屏上待处理行右侧还有两个按钮，代号不被挤成省略号
  const demoBadge = isDemo ? <DemoBadge /> : null

  useEffect(() => {
    if (item.status !== 'pending' && focusStatus.current) {
      focusStatus.current = false
      ;(linkRef.current ?? statusRef.current)?.focus({ preventScroll: true })
    }
  }, [item.status])

  async function act(kind: ResponderAction, button: HTMLButtonElement) {
    if (busy) return
    if (kind === 'accept' && full) {
      toast('人已经齐了，无法再同意', { id: 'responder-full' })
      return
    }
    focusStatus.current = document.activeElement === button
    setBusy(kind)
    const ok = await onAct(kind, item.id)
    if (!ok) focusStatus.current = false
    setBusy(null)
  }

  return (
    <li
      data-testid="responder"
      data-response-id={item.id}
      data-status={item.status}
      data-moment={lit || undefined}
      // 高亮是一块内缩的圆角底：左右各伸出 8px（离卡片边 8px），不顶到卡片边，与内缩的分隔线不打架
      className={cx(
        '-mx-2 flex min-h-14 items-center gap-3 rounded-[8px] px-2 py-2 transition-[background-color] ease-soft',
        lit ? 'bg-subtle duration-enter' : 'duration-exit',
      )}
    >
      <VisitorAvatar
        seed={avatarSeed}
        avatarUrl={avatarUrl}
        size={32}
        className={cx('transition-opacity duration-micro', declined && 'opacity-50')}
      />
      <div className="min-w-0 flex-1">
        <p className={cx('truncate text-sm', declined ? 'text-text-secondary' : 'font-medium')}>{name}</p>
        {meetHref ? (
          // 有「去接头」时右侧让给入口，「已同意」挪到举手时间前面
          <p className="flex items-center gap-1 text-xs text-text-secondary tnum">
            <span data-testid="responder-status" className="state-in inline-flex items-center gap-1 font-medium text-text">
              <Check size={14} strokeWidth={2} aria-hidden />
              已同意
            </span>
            <span aria-hidden>·</span>
            <span className="truncate">{raised}</span>
            {isDemo ? <DemoBadge className="ml-1" /> : null}
          </p>
        ) : (
          // 窄屏待处理行右侧有两个按钮：放不下时「演示」折到下一行，不把举手时间截成省略号
          <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-text-secondary tnum">
            <span className="whitespace-nowrap">{raised}</span>
            {demoBadge}
          </p>
        )}
      </div>
      {meetHref ? (
        <InlineLink
          ref={linkRef}
          to={meetHref}
          variant="primary"
          data-testid="meet-entry"
          aria-label={`和「${name}」去接头`}
          className="state-in"
        >
          去接头
        </InlineLink>
      ) : item.status === 'pending' ? (
        <div className="flex shrink-0 items-center gap-2">
          <InlineButton
            busy={busy !== null}
            aria-label={`婉拒「${name}」`}
            onClick={(event) => void act('decline', event.currentTarget)}
          >
            婉拒
          </InlineButton>
          {/* 人齐了：「同意」不可点，换成中性底置灰（不可用的按钮不占强调色） */}
          <InlineButton
            variant={full ? 'secondary' : 'primary'}
            busy={busy !== null}
            aria-disabled={busy !== null || full || undefined}
            aria-label={full ? `同意「${name}」加入，人已经齐了` : `同意「${name}」加入`}
            onClick={(event) => void act('accept', event.currentTarget)}
          >
            同意
          </InlineButton>
        </div>
      ) : (
        <span
          ref={statusRef}
          tabIndex={-1}
          data-testid="responder-status"
          className={cx(
            'state-in inline-flex shrink-0 items-center gap-1 text-xs whitespace-nowrap outline-none',
            declined ? 'text-text-secondary' : 'font-medium text-text',
          )}
        >
          {declined ? (
            '已婉拒'
          ) : (
            <>
              <Check size={14} strokeWidth={2} aria-hidden />
              已同意
            </>
          )}
        </span>
      )}
    </li>
  )
}
