import { useEffect, useRef } from 'react'
import { Check, MoreHorizontal } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import type { ResponseStatus, VisitorPublic } from '@/data'
import { BuddyBadge } from '@/components/BuddyBadge'
import { DemoBadge } from '@/components/DemoBadge'
import { formatCountdown } from '@/components/format'
import { InlineButton, InlineLink } from '@/components/InlineButton'
import { SliceIcon } from '@/components/SliceIcon'
import { SourcePostLink } from '@/components/SourcePostLink'
import type { SliceMeta } from '@/components/slices'
import { useMoment } from '@/components/useMoment'
import { useNow } from '@/components/useNow'
import { useGsEmoji } from '@/components/useGsEmoji'
import { VisitorAvatar } from '@/components/VisitorAvatar'

export interface SignalCardProps {
  slice: SliceMeta
  message: string
  /** 模糊地标；一句话为空、主句已用地标代替时不传，避免同一地标连着出现两次 */
  landmark?: string
  /** 距离档位文案，如「约 500m」 */
  distance: string
  /** 还缺几人（DATA §16.1 remaining）；0 =「人齐了」，这时还没举手或已被婉拒的人不能再点「想加入」 */
  remaining: number
  /** ISO 到期时刻；倒计时由共享时钟推导，prop 变化即时生效 */
  expiresAt: string
  demo?: boolean
  /** card：独立卡片；row：放进分组列表的一行（无底色与圆角） */
  variant?: 'card' | 'row'
  /** 是否显示切片名；广场已按切片分 tab，行内不再重复 */
  showSlice?: boolean
  className?: string
  /** 信号 id，写到 data-signal-id 上，方便测试定位 */
  signalId?: string
  /** 我对这条信号的回应状态（DATA §14.1）；null 为还没举手 */
  myResponse?: ResponseStatus | null
  /** 「想加入」请求进行中：先按「等对方同意」显示，挡住重复点击 */
  joining?: boolean
  /** 「撤回」请求进行中 */
  withdrawing?: boolean
  /** 点「想加入」/「再举手」；不传且没有回应状态时不渲染回应区 */
  onJoin?: () => void
  /** 点「撤回」取消待同意的加入申请（S2） */
  onWithdraw?: () => void
  /** 对方已同意且找得到接头房间时的房间地址：回应区换成「去接头」（DATA §15.3）；找不到不传，不显示入口 */
  meetHref?: string | null
  /** 发起人是我的搭子（DATA §18.8 initiatorIsBuddy）：一句话上方多一行 20px 头像 + 代号 +「搭子」徽章；不是传 null */
  buddy?: Pick<VisitorPublic, 'name' | 'avatarSeed' | 'avatarUrl'> | null
  /** 信号引用的原帖地址（DATA §27.5 sourcePostId 非空时）：一句话上方多一行「来自一篇帖子」，点了回原帖；null 不显示 */
  sourceHref?: string | null
  /** 首次加载之后新出现的搭子信号：挂上时「时刻高亮」一次（配合轻提示） */
  fresh?: boolean
  /** 「更多」（举报、拉黑，DATA §18.10）：传了才在倒计时右侧放一个省略号按钮；本人的信号不传 */
  onMore?: () => void
}

const URGENT_SECONDS = 5 * 60

export function Countdown({ expiresAt }: { expiresAt: string }) {
  const now = useNow()
  const seconds = Math.max(0, Math.floor((Date.parse(expiresAt) - now) / 1000))
  if (seconds === 0) {
    return <span className="shrink-0 text-xs text-text-secondary">已到期</span>
  }
  return (
    <span
      className={cx(
        'shrink-0 text-xs tnum',
        seconds < URGENT_SECONDS ? 'font-medium text-text' : 'text-text-secondary',
      )}
    >
      还剩 {formatCountdown(seconds)}
    </span>
  )
}

export function SignalCard({
  slice,
  message,
  landmark,
  distance,
  remaining,
  expiresAt,
  demo,
  variant = 'card',
  showSlice = true,
  className,
  signalId,
  myResponse = null,
  joining = false,
  withdrawing = false,
  onJoin,
  onWithdraw,
  meetHref = null,
  buddy = null,
  sourceHref = null,
  fresh = false,
  onMore,
}: SignalCardProps) {
  const showResponse = onJoin !== undefined || myResponse !== null
  const accepted = myResponse === 'accepted' && !joining
  const entry = accepted ? meetHref : null
  const full = remaining === 0
  /** 被同意、搭子发了新信号这两个时刻：整行铺一层 subtle 底，停留后淡出（DESIGN §6「时刻高亮」） */
  const acceptedLit = useMoment(accepted)
  const freshLit = useMoment(fresh)
  const lit = acceptedLit || freshLit
  /** 元信息行末尾的状态：婉拒 =「这次没约上」；同意且有房间 =「对方已同意」（回应区那一格让给「去接头」） */
  const stateNote = joining ? null : myResponse === 'declined' ? '这次没约上' : entry ? '对方已同意' : null
  /** 读屏标签里的一句话：短码换成「[咖啡]」 */
  const gs = useGsEmoji(message)
  const plain = gs ? gs.gsEmojiToPlain(message) : message
  return (
    <article
      data-signal-id={signalId}
      data-moment={lit || undefined}
      className={cx(
        'px-4 py-3 transition-[background-color] ease-soft',
        variant === 'card' && 'rounded-card py-4',
        lit ? 'bg-subtle duration-enter' : cx('duration-exit', variant === 'card' && 'bg-surface'),
        className,
      )}
    >
      {buddy ? (
        <p className="mb-1 flex min-w-0 items-center gap-1.5" data-testid="buddy-mark">
          <VisitorAvatar seed={buddy.avatarSeed} avatarUrl={buddy.avatarUrl} size={20} />
          <span className="min-w-0 truncate text-xs text-text-secondary">{buddy.name}</span>
          <span className="sr-only">，</span>
          <BuddyBadge />
        </p>
      ) : null}

      {showSlice ? (
        <div className="mb-1 flex items-center gap-1.5">
          <SliceIcon slice={slice.key} size={16} />
          <span className="text-xs text-text-secondary">{slice.name}</span>
          {demo ? <DemoBadge className="ml-1" /> : null}
          <span className="flex-1" />
          <Countdown expiresAt={expiresAt} />
          {onMore ? <MoreButton message={plain} onClick={onMore} /> : null}
        </div>
      ) : null}

      {sourceHref ? <SourcePostLink href={sourceHref} /> : null}

      <div className="flex items-baseline gap-3">
        <p className="min-w-0 flex-1 text-base [overflow-wrap:anywhere]">
          {gs ? gs.GsEmojiText({ text: message }) : message}
        </p>
        {showSlice ? null : <Countdown expiresAt={expiresAt} />}
        {!showSlice && onMore ? <MoreButton message={plain} onClick={onMore} /> : null}
      </div>

      <div className="mt-1 flex items-center gap-3">
        {/* 每项自带前导「·」（.meta-item，见 index.css，不进可访问树）；整行左移一个分隔宽度并用 clip-path 裁掉这 16px，
            换行后位于行首的分隔符不可见。sr-only 的逗号给读屏一个停顿，绝对定位不参与排版 */}
        <p className="-ml-4 flex min-w-0 flex-1 flex-wrap text-xs text-text-secondary tnum [clip-path:inset(0_0_0_16px)]">
          {/* 平时四项各自折行，地标最多一行（放不下才截断）。婉拒态多出「这次没约上」：这时分成两组、每组一行以内
              （地标 + 距离，地标让出位置；还缺 n 人 + 这次没约上），多出来的一项不会把窄屏的行再挤高一行（design 中-1）。
              平时两组是 display: contents，不改变原来的折行 */}
          <span className={stateNote ? 'flex max-w-full min-w-0' : 'contents'}>
            {landmark ? (
              <>
                <span className="meta-item max-w-full truncate">{landmark}</span>
                <span className="sr-only">，</span>
              </>
            ) : null}
            <span className="meta-item shrink-0 whitespace-nowrap">{distance}</span>
          </span>
          <span className="sr-only">，</span>
          <span className={stateNote ? 'flex max-w-full min-w-0 flex-wrap' : 'contents'}>
            <span className="meta-item whitespace-nowrap" data-testid="remaining" data-remaining={remaining}>
              {full ? '人齐了' : `还缺 ${remaining} 人`}
            </span>
            {stateNote ? (
              <>
                <span className="sr-only">，</span>
                <span
                  className="meta-item state-in whitespace-nowrap"
                  data-testid="my-response"
                  data-status={myResponse ?? undefined}
                >
                  {stateNote}
                </span>
              </>
            ) : null}
          </span>
        </p>
        {demo && !showSlice ? <DemoBadge /> : null}
        {showResponse ? (
          <JoinSlot
            message={plain}
            state={joining ? 'pending' : myResponse}
            busy={joining}
            withdrawing={withdrawing}
            full={full}
            onJoin={onJoin}
            onWithdraw={onWithdraw}
            meetHref={entry}
          />
        ) : null}
      </div>
    </article>
  )
}

/**
 * 「更多」：视觉 24×24 的省略号（次级色，不抢倒计时与「想加入」），命中区用伪元素四周扩到 44×44；
 * 负外边距抵掉多出来的宽度，倒计时只往左让 24 + 4。
 */
function MoreButton({ message, onClick }: { message: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`更多：「${message}」`}
      aria-haspopup="dialog"
      data-testid="signal-more"
      className={cx(
        'relative -mr-1 flex size-6 shrink-0 cursor-pointer items-center justify-center self-center rounded-full text-text-secondary',
        "after:absolute after:-inset-2.5 after:content-['']",
        'transition-[transform] duration-press ease-soft active:scale-[0.97] focus-ring',
      )}
    >
      <MoreHorizontal size={18} strokeWidth={1.5} aria-hidden />
    </button>
  )
}

interface JoinSlotProps {
  message: string
  state: ResponseStatus | null
  busy: boolean
  withdrawing: boolean
  /** 人齐了：「想加入」「再举手」不可点（aria-disabled，焦点不掉），已在等待或已同意的照旧 */
  full: boolean
  onJoin: (() => void) | undefined
  onWithdraw: (() => void) | undefined
  meetHref: string | null
}

/**
 * 回应区（DATA §14.5，回应方）：还没举手 →「想加入」；等待中 →「等对方同意」；同意 →「对方已同意」，
 * 找得到接头房间时换成「去接头」（DATA §15.3，「对方已同意」挪到元信息行末尾）；
 * 婉拒 →「再举手」（「这次没约上」写在元信息行末尾，不占这一格）。人齐了（DATA §16.1）时「想加入」「再举手」置灰不可点。固定 32 高、88 宽，各状态同宽，
 * 切换时元信息不重新折行、行高不跳；新状态 200ms 淡入（state-in）。
 * 焦点：键盘点了按钮、按钮被状态文字替换时，焦点交给状态文字（读屏随即念出「等对方同意」）；
 * 请求失败退回按钮、或之后被婉拒时，焦点还给按钮；状态文字换成「去接头」时焦点交给它。
 * 等待与同意共用同一个状态元素，轮询换字焦点不丢。
 */
function JoinSlot({ message, state, busy, withdrawing, full, onJoin, onWithdraw, meetHref }: JoinSlotProps) {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const statusRef = useRef<HTMLSpanElement>(null)
  const linkRef = useRef<HTMLAnchorElement>(null)
  /** 'status'：刚点了按钮，等状态元素出现后接焦点；'held'：焦点在状态元素上 */
  const focusPlan = useRef<'status' | 'held' | null>(null)
  const showEntry = state === 'accepted' && meetHref !== null
  const waiting = !showEntry && (state === 'pending' || state === 'accepted')

  useEffect(() => {
    if (!showEntry || focusPlan.current !== 'held') return
    focusPlan.current = null
    const active = document.activeElement
    if (!active || active === document.body) linkRef.current?.focus({ preventScroll: true })
  }, [showEntry])

  useEffect(() => {
    if (waiting && focusPlan.current === 'status') {
      statusRef.current?.focus({ preventScroll: true })
      focusPlan.current = 'held'
    } else if (!waiting && focusPlan.current === 'held') {
      focusPlan.current = null
      const active = document.activeElement
      if (!active || active === document.body) buttonRef.current?.focus({ preventScroll: true })
    }
  }, [waiting])

  function handleClick() {
    if (busy || !onJoin) return
    if (full) {
      toast('人齐了，这条信号不再接受新的回应', { id: 'signal-full' })
      return
    }
    if (document.activeElement === buttonRef.current) focusPlan.current = 'status'
    onJoin()
  }

  return (
    <div className="flex h-8 w-[5.5rem] shrink-0 items-center justify-end" data-testid="join-slot">
      {showEntry ? (
        <InlineLink
          key="entry"
          ref={linkRef}
          to={meetHref}
          variant="primary"
          data-testid="meet-entry"
          aria-label={`去接头「${message}」`}
          className="state-in"
        >
          去接头
        </InlineLink>
      ) : waiting ? (
        <div
          className={cx(
            'flex items-end justify-center',
            state === 'pending' && onWithdraw ? 'flex-col gap-0.5' : 'flex-row',
          )}
        >
          <span
            key="status"
            ref={statusRef}
            tabIndex={-1}
            data-testid="my-response"
            data-status={state}
            aria-busy={busy || undefined}
            className={cx(
              'state-in inline-flex items-center gap-1 whitespace-nowrap outline-none',
              state === 'accepted'
                ? 'text-xs font-medium text-text'
                : onWithdraw
                  ? 'text-[11px] leading-none text-text-secondary'
                  : 'text-xs text-text-secondary',
            )}
          >
            {state === 'accepted' ? (
              <>
                <Check size={14} strokeWidth={2} aria-hidden />
                对方已同意
              </>
            ) : (
              <span className="motion-safe:waiting-pulse">等对方同意</span>
            )}
          </span>
          {state === 'pending' && !busy && onWithdraw ? (
            <button
              type="button"
              data-testid="withdraw-join"
              aria-label={`撤回「${message}」的加入申请`}
              disabled={withdrawing || busy}
              onClick={onWithdraw}
              className="focus-ring relative cursor-pointer text-[11px] leading-none font-medium text-text-secondary underline underline-offset-2 transition-colors duration-press hover:text-text after:absolute after:-inset-x-2 after:-inset-y-1.5 after:content-[''] disabled:pointer-events-none disabled:opacity-50"
            >
              {withdrawing ? '撤回中' : '撤回'}
            </button>
          ) : null}
        </div>
      ) : onJoin ? (
        <InlineButton
          ref={buttonRef}
          data-testid="join-button"
          aria-disabled={full || undefined}
          aria-label={`${state === 'declined' ? '再举手' : '想加入'}「${message}」${full ? '，人齐了' : ''}`}
          onClick={handleClick}
        >
          {state === 'declined' ? '再举手' : '想加入'}
        </InlineButton>
      ) : null}
    </div>
  )
}
