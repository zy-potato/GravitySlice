import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Drawer } from 'vaul'
import { SheetRoot } from '@/components/SheetRoot'
import { clsx as cx } from 'clsx'
import type { PostFeedbackReason } from '@/data'
import { Button } from '@/components/Button'
import { DemoBadge } from '@/components/DemoBadge'
import { SHEET_POSITION, SHEET_SURFACE } from '@/components/sheet'
import { useReturnFocus } from '@/components/useReturnFocus'
import { VisitorAvatar } from '@/components/VisitorAvatar'

/** 举报理由：固定几项，不做自由输入（DATA §18.10）。举报信号多一项「虚假信号」，帖子、评论与私信多一项「广告或引流」（§25.3、§26.3、§35.3） */
const REASONS: Record<SafetySubject['kind'], readonly string[]> = {
  signal: ['虚假信号', '骚扰或不友善', '不当内容', '其他'],
  visitor: ['骚扰或不友善', '不当内容', '其他'],
  post: ['不当内容', '骚扰或不友善', '广告或引流', '其他'],
  comment: ['骚扰或不友善', '不当内容', '广告或引流', '其他'],
  dm_message: ['骚扰或不友善', '不当内容', '广告或引流', '其他'],
  meet_message: ['骚扰或不友善', '不当内容', '广告或引流', '其他'],
}

/** 菜单里「举报」一行的说明 */
const REPORT_DETAIL: Record<SafetySubject['kind'], string> = {
  signal: '信号是假的，或者内容不当',
  visitor: '说话不友善，或者发了不当内容',
  post: '内容不当、骚扰，或者是广告',
  comment: '说话不友善、内容不当，或者是广告',
  dm_message: '说话不友善、内容不当，或者是广告',
  meet_message: '说话不友善、内容不当，或者是广告',
}

export interface SafetySubject {
  /**
   * signal：从信号行打开，举报这条信号、拉黑发起人；visitor：从接头房间/个人主页打开，举报与拉黑对方；
   * post：从帖子详情打开，举报这篇帖子、拉黑作者（DATA §25.3）；comment：从评论的「更多」打开，举报这条评论、拉黑评论的人（§26.3）；
   * dm_message：从私信对话打开，举报对方消息、拉黑对方（DATA §35.3）；meet_message：接头房间消息举报（V1.2-6）
   */
  kind: 'signal' | 'visitor' | 'post' | 'comment' | 'dm_message' | 'meet_message'
  /** 对方（信号的发起人 / 房间里的对方 / 帖子的作者 / 私信发送人） */
  name: string
  avatarSeed: string
  avatarUrl?: string | null
  isDemo: boolean
  /** kind = signal 时的切片名，写在菜单第二行 */
  sliceName?: string
  /** kind = visitor 时的菜单第二行副标题（缺省「接头的对方」） */
  subtitle?: string
  /** kind = signal 时信号的那句话、kind = post 时帖子的标题或首行、kind = comment / dm_message 时前几个字：菜单标题用它，认得出是哪一条 */
  message?: string
}

export type SafetyView = 'menu' | 'report' | 'block' | 'delete'

export interface SafetySheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  subject: SafetySubject | null
  /** 打开时默认进入的子视图（缺省为菜单） */
  initialView?: SafetyView
  /** 提交举报：成功返回 true（抽屉随即关闭），失败已由调用方提示 */
  onReport: (reason: string) => Promise<boolean>
  /** 确定拉黑：同上 */
  onBlock: () => Promise<boolean>
  /** 可选：删除对话（仅私信对话「更多」使用），提供时在菜单显示「删除会话」及二次确认 */
  onDeleteConversation?: () => Promise<boolean>
  /** 可选：对帖子标记「不感兴趣 / 减少此类内容」（V1.2-3 P2），提供时在帖子菜单显示 */
  onFeedback?: (reason: PostFeedbackReason) => Promise<boolean>
  /** 可选：1v1 接头房间回应方「退出本次接头」（V1.2-2 S2） */
  onLeaveRoom?: () => Promise<boolean>
  /** 是否支持解除拉黑（local/fallback 为 true，site 模式为 false） */
  canUnblock?: boolean
  /** 删除视图时当前会话是否为陌生人消息请求（影响删除说明文案，design-v1.1-3 L-4） */
  isRequest?: boolean
  /** 关闭时触发按钮已不在页面上（拉黑或删除会话后）：焦点交给这里给的元素，不掉回 body */
  returnFallback?: () => HTMLElement | null
}

type View = SafetyView

/**
 * 举报与拉黑（DATA §18.10，DESIGN §8 `SafetySheet`）：低频的安全功能，只用中性色，危险色只在「拉黑」字样与「确定拉黑」上。
 * 一个底部抽屉三屏：菜单（举报 / 拉黑）→ 举报理由（点一项即提交）→ 拉黑确认（写清后果）。
 * 换屏时焦点交给新一屏的标题；每次打开都从菜单开始。
 */
export function SafetySheet({
  open,
  onOpenChange,
  subject,
  initialView = 'menu',
  onReport,
  onBlock,
  onDeleteConversation,
  onFeedback,
  onLeaveRoom,
  canUnblock = true,
  isRequest = false,
  returnFallback,
}: SafetySheetProps) {
  const returnFocus = useReturnFocus(open, returnFallback)
  // 拉黑或删除会话成功：触发按钮所在的那一行或页面已不在，关闭时焦点直接交给兜底目标
  const goneAfterClose = useRef(false)
  const [view, setView] = useState<View>(initialView)
  const [busy, setBusy] = useState<string | null>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const moved = useRef(false)
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setView(initialView)
      setBusy(null)
    }
  }
  useEffect(() => {
    if (open) goneAfterClose.current = false
  }, [open])

  useEffect(() => {
    if (!moved.current) return
    moved.current = false
    titleRef.current?.focus({ preventScroll: true })
  }, [view])

  function go(next: View) {
    moved.current = true
    setView(next)
  }

  async function run(key: string, action: () => Promise<boolean>) {
    if (busy) return
    setBusy(key)
    const ok = await action()
    setBusy(null)
    if (!ok) return
    if (key === 'block' || key === 'delete' || key === 'leave') goneAfterClose.current = true
    onOpenChange(false)
  }

  const name = subject?.name ?? ''
  const kind = subject?.kind ?? 'visitor'
  const isSignal = kind === 'signal'
  const isPost = kind === 'post'
  const isComment = kind === 'comment'
  const isDmMessage = kind === 'dm_message'
  const isMeetMessage = kind === 'meet_message'
  const quoted = subject?.message ? `「${subject.message}」` : null
  const title =
    view === 'menu'
      ? isSignal
        ? `「${subject?.message ?? ''}」`
        : isPost
          ? (quoted ?? `${name}的帖子`)
          : isComment
            ? (quoted ?? `${name}的评论`)
            : isDmMessage
              ? (quoted ?? `${name}的私信`)
              : isMeetMessage
                ? (quoted ?? `${name}的消息`)
                : name
      : view === 'report'
        ? isSignal
          ? '举报这条信号'
          : isPost
            ? '举报这篇帖子'
            : isComment
              ? '举报这条评论'
              : isDmMessage
                ? '举报这条私信'
                : isMeetMessage
                  ? '举报这条消息'
                  : `举报${name}`
        : view === 'delete'
          ? `删除与${name}的私信？`
          : `拉黑${name}？`

  const backFromSubView = () => {
    if (initialView !== 'menu' && view === initialView) {
      onOpenChange(false)
      return
    }
    go('menu')
  }

  return (
    <SheetRoot open={open} onOpenChange={onOpenChange} shouldScaleBackground={false} autoFocus>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Drawer.Content
          onCloseAutoFocus={(event) => returnFocus(event, { preferFallback: goneAfterClose.current })}
          data-testid="safety-sheet"
          data-view={view}
          className={cx(SHEET_POSITION, SHEET_SURFACE)}
        >
          <div aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />
          <header className="flex shrink-0 items-start gap-2 px-4 pt-3 pb-3">
            {view === 'menu' || (initialView !== 'menu' && view === initialView) ? null : (
              <button
                type="button"
                aria-label="返回"
                disabled={busy !== null}
                onClick={backFromSubView}
                className="focus-ring -ml-2 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card transition-[transform] duration-press ease-soft active:scale-[0.97] disabled:opacity-40"
              >
                <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
              </button>
            )}
            <div className={cx('min-w-0 flex-1', view !== 'menu' && initialView === 'menu' && 'pt-2.5')}>
              <Drawer.Title asChild>
                <h2 ref={titleRef} tabIndex={-1} className="text-base font-semibold break-words outline-none">
                  {title}
                </h2>
              </Drawer.Title>
              <Drawer.Description className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-text-secondary">
                {view === 'menu' && subject ? (
                  <>
                    <VisitorAvatar seed={subject.avatarSeed} avatarUrl={subject.avatarUrl} size={20} />
                    <span className="min-w-0 truncate">
                      {isSignal
                        ? `发起人 ${name}`
                        : isPost
                          ? `作者 ${name}`
                          : isComment
                            ? `评论的人 ${name}`
                            : isDmMessage
                              ? `发送人 ${name}`
                              : (subject.subtitle ?? '接头的对方')}
                    </span>
                    {isSignal && subject.sliceName ? (
                      <span className="shrink-0">
                        <span aria-hidden>· </span>
                        {subject.sliceName}
                      </span>
                    ) : null}
                    {subject.isDemo ? <DemoBadge /> : null}
                  </>
                ) : view === 'report' ? (
                  <span className="text-pretty">选一个原因，点一下就提交。对方不会知道是谁举报的。</span>
                ) : view === 'delete' ? (
                  <span className="text-pretty">
                    {isRequest
                      ? '只清空你这边的记录，对方不会收到通知，且仍无法继续发送第二条消息请求。'
                      : '只清空你这边的私信记录，对方那边不变。若对方再发消息，对话会重新出现。'}
                  </span>
                ) : (
                  <span className="text-pretty">拉黑之后：</span>
                )}
              </Drawer.Description>
            </div>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(16px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]">
            {view === 'menu' ? (
              <>
                <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
                  {onFeedback && isPost ? (
                    <>
                      <li>
                        <MenuRow
                          testId="post-feedback-not-interested"
                          label="不感兴趣"
                          detail="减少推荐这类内容，并从广场隐藏"
                          onClick={() => void run('feedback', () => onFeedback('not_interested'))}
                        />
                      </li>
                      <li>
                        <MenuRow
                          testId="post-feedback-less-like-this"
                          label="减少此类内容"
                          detail="以后少推同类地点或话题的内容"
                          onClick={() => void run('feedback', () => onFeedback('less_like_this'))}
                        />
                      </li>
                    </>
                  ) : null}
                  {onLeaveRoom ? (
                    <li>
                      <MenuRow
                        testId="safety-leave-room"
                        label="退出本次接头"
                        detail="退出后名额会空出来，信号还在时可再加入"
                        danger
                        onClick={() => void run('leave', onLeaveRoom)}
                      />
                    </li>
                  ) : null}
                  <li>
                    <MenuRow
                      testId="safety-report"
                      label="举报"
                      detail={REPORT_DETAIL[kind]}
                      onClick={() => go('report')}
                    />
                  </li>
                  {onDeleteConversation ? (
                    <li>
                      <MenuRow
                        testId="safety-delete-conversation"
                        label="删除会话"
                        detail="清空你这边的历史记录，对方不会收到通知"
                        onClick={() => go('delete')}
                      />
                    </li>
                  ) : null}
                  <li>
                    <MenuRow
                      testId="safety-block"
                      label={isPost ? '拉黑作者' : isComment || isDmMessage ? `拉黑${name}` : '拉黑'}
                      danger
                      detail={canUnblock ? '互相看不到对方，后续可在隐私与安全中解除' : '互相看不到对方，目前不能撤销'}
                      onClick={() => go('block')}
                    />
                  </li>
                </ul>
                <Button variant="secondary" className="mt-3 w-full" onClick={() => onOpenChange(false)}>
                  取消
                </Button>
              </>
            ) : view === 'report' ? (
              <>
                <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface" aria-label="举报原因">
                  {REASONS[kind].map((reason) => (
                    <li key={reason}>
                      <button
                        type="button"
                        data-testid="safety-reason"
                        aria-disabled={busy !== null || undefined}
                        onClick={() => void run(reason, () => onReport(reason))}
                        className="focus-ring-inset flex min-h-12 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left text-sm transition-[transform] duration-press ease-soft active:scale-[0.99] aria-disabled:cursor-default aria-disabled:active:scale-100"
                      >
                        <span className={cx('flex-1', busy !== null && busy !== reason && 'text-text-secondary')}>{reason}</span>
                        {busy === reason ? <span className="shrink-0 text-xs text-text-secondary">正在提交…</span> : null}
                      </button>
                    </li>
                  ))}
                </ul>
                {initialView !== 'menu' ? (
                  <Button variant="secondary" className="mt-3 w-full" disabled={busy !== null} onClick={() => onOpenChange(false)}>
                    取消
                  </Button>
                ) : null}
              </>
            ) : view === 'delete' && onDeleteConversation ? (
              <div className="flex justify-end gap-2 pt-1">
                <Button variant="text" disabled={busy !== null} onClick={backFromSubView}>
                  先不
                </Button>
                <Button
                  variant="danger"
                  className="px-6"
                  disabled={busy !== null}
                  data-testid="safety-delete-confirm"
                  onClick={() => void run('delete', onDeleteConversation)}
                >
                  {busy === 'delete' ? '正在删除…' : '确定删除'}
                </Button>
              </div>
            ) : (
              <>
                <ul className="flex flex-col gap-2 rounded-card bg-surface px-4 py-3 text-sm" data-testid="safety-block-effects">
                  <li>你们互相看不到对方的信号、帖子和接头房间</li>
                  <li>如果你们是搭子，会自动解除</li>
                  {isDmMessage || onDeleteConversation ? <li>你们之间的私信记录会立即清除</li> : null}
                  <li className="font-medium">
                    {canUnblock
                      ? '后续可在「我的 → 隐私与安全」中解除；已清空的关注、搭子和私信不会恢复'
                      : '目前不能撤销'}
                  </li>
                </ul>
                <div className="mt-3 flex justify-end gap-2">
                  <Button variant="text" disabled={busy !== null} onClick={backFromSubView}>
                    先不
                  </Button>
                  <Button
                    variant="danger"
                    className="px-6"
                    disabled={busy !== null}
                    data-testid="safety-block-confirm"
                    onClick={() => void run('block', onBlock)}
                  >
                    {busy === 'block' ? '正在拉黑…' : '确定拉黑'}
                  </Button>
                </div>
              </>
            )}
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </SheetRoot>
  )
}

function MenuRow({
  label,
  detail,
  danger = false,
  testId,
  onClick,
}: {
  label: string
  detail: string
  danger?: boolean
  testId: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      className="focus-ring-inset flex min-h-12 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left transition-[transform] duration-press ease-soft active:scale-[0.99]"
    >
      <span className="min-w-0 flex-1">
        <span className={cx('block text-sm font-medium', danger && 'text-danger')}>{label}</span>
        <span className="block text-xs text-text-secondary text-pretty">{detail}</span>
      </span>
      <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
    </button>
  )
}
