import { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { clsx as cx } from 'clsx'
import type { ResponseView } from '@/data'
import { Button } from '@/components/Button'
import { formatRaisedAgo } from '@/components/format'
import { InlineButton, InlineLink } from '@/components/InlineButton'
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
}

/**
 * 发起方：「想加入的人」（DATA §14.5），嵌在「我发起的」卡片正文与底栏之间。
 * 每行 32px 头像 + 代号 + 举手时间；待处理的行右侧「婉拒」「同意」两个胶囊按钮（同意用强调色，是这一步的主操作），
 * 已同意 = 对勾 +「已同意」主文字色，已婉拒 = 整行降为次级色 +「已婉拒」。没有人时不渲染。
 */
export function ResponderList({ loading, skeletonRows = 1, items, failed, onRetry, onAct, meetHrefFor }: ResponderListProps) {
  if (!loading && !failed && items.length === 0) return null
  return (
    <section aria-label="想加入的人" data-testid="responders" className="mt-3 border-t border-line pt-1">
      {loading ? (
        <div role="status" aria-label="正在加载想加入的人">
          {Array.from({ length: Math.min(Math.max(skeletonRows, 1), 3) }, (_, i) => (
            <div key={i} className="flex min-h-14 animate-pulse items-center gap-3 py-2">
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
}

function ResponderRow({ item, onAct, meetHref }: ResponderRowProps) {
  const now = useNow()
  const [busy, setBusy] = useState<ResponderAction | null>(null)
  const statusRef = useRef<HTMLSpanElement>(null)
  const linkRef = useRef<HTMLAnchorElement>(null)
  /** 键盘点了按钮、按钮被状态替换后，焦点交给「去接头」，没有入口时交给状态文字（读屏念出「已同意」/「已婉拒」） */
  const focusStatus = useRef(false)
  const { name, avatarSeed } = item.responder
  const declined = item.status === 'declined'
  const raised = `${formatRaisedAgo(item.createdAt, now)}举手`

  useEffect(() => {
    if (item.status !== 'pending' && focusStatus.current) {
      focusStatus.current = false
      ;(linkRef.current ?? statusRef.current)?.focus({ preventScroll: true })
    }
  }, [item.status])

  async function act(kind: ResponderAction, button: HTMLButtonElement) {
    if (busy) return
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
      className="flex min-h-14 items-center gap-3 py-2"
    >
      <VisitorAvatar seed={avatarSeed} size={32} className={cx('transition-opacity duration-micro', declined && 'opacity-50')} />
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
          </p>
        ) : (
          <p className="text-xs text-text-secondary tnum">{raised}</p>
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
          <InlineButton
            variant="primary"
            busy={busy !== null}
            aria-label={`同意「${name}」加入`}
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
