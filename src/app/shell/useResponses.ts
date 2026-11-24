import { Fragment, createElement, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  DataError,
  data,
  type MeetRoom,
  type ResponseStatus,
  type ResponseView,
  type SignalView,
  type SliceKey,
} from '@/data'
import { ACTION_TOAST_STYLE } from '@/components/toast-styles'
import { signalsOf, type MySignalsState } from '@/app/shell/useMySignals'
import { sliceMeta } from '@/components/slices'
import { VisitorAvatar } from '@/components/VisitorAvatar'

/** 一条我的信号上「想加入的人」（DATA §14.2，createdAt 升序，含已婉拒） */
export type ResponsesEntry =
  | { status: 'loading' }
  | { status: 'ready'; items: ResponseView[] }
  /** 拉取失败：保留上一次的列表（没有就为空），界面显示原因与「重试」 */
  | { status: 'error'; items: ResponseView[]; reason: string }

export type ResponseAction = 'accept' | 'decline'

const LOAD_FALLBACK = '没加载出来，请稍后重试'

/** 刚举手的人在「想加入的人」里算「新」的时长：这期间挂上的行会高亮一下（含点「去看看」过去时） */
const FRESH_MS = 10_000

function actionErrorText(error: unknown): string {
  if (!(error instanceof DataError)) return '没处理成功，请稍后重试'
  if (error.code === 'not_found') return '这条回应已经不在了'
  return error.reason
}

/** 进行中的信号及其回应数，拼成一个字符串：只有它变了才去拉回应列表 */
function liveKeyOf(state: MySignalsState): string {
  return signalsOf(state)
    .filter((signal) => signal.status === 'active')
    .map((signal) => `${signal.id}:${signal.responseCount}`)
    .join('|')
}

function parseLiveKey(key: string): { id: string; count: number }[] {
  if (!key) return []
  return key.split('|').map((part) => {
    const at = part.lastIndexOf(':')
    return { id: part.slice(0, at), count: Number(part.slice(at + 1)) }
  })
}

/**
 * 发起方：我进行中的信号上「想加入的人」（DATA §14.5）。外壳持有一份，附近页置顶卡片与「我的」页共用。
 * 不另起定时器：跟着「我的信号」的轮询走——某条信号的回应数一变（有人举手、再次举手、被清理），就重拉它的列表。
 * 同意 / 婉拒成功后就地改这一行；失败按 code 轻提示并重拉。轮询发现新举手的人时轻提示一次（页面加载时已有的不提示），
 * 带「去看看」（DATA §16.4，onReveal 打开这条信号的「想加入的人」）；这几个人记作 fresh，行挂上时高亮。
 */
export function useResponses(
  visitorId: string | null,
  mySignals: MySignalsState,
  refreshMySignals: () => Promise<void>,
  /** 同意成功、拿到房间（DATA §15.3：用返回的房间 id 立即给「去接头」入口） */
  onRoomOpened: (room: MeetRoom) => void,
  /** 轻提示「去看看」：打开这条信号的「想加入的人」 */
  onReveal: (signalId: string, slice: SliceKey) => void,
) {
  const [entries, setEntries] = useState<ReadonlyMap<string, ResponsesEntry>>(() => new Map())
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set())
  /** 每点一次「去看看」加一：还算「新」的行据此重新高亮一次（滚到时第一次高亮多半已经淡掉） */
  const [revealTick, setRevealTick] = useState(0)
  /** 每条信号的请求序号：只认最新一次；同意 / 婉拒时也领一个，作废在途的旧结果 */
  const seq = useRef(new Map<string, number>())
  /** 每条信号已知的「待处理」回应 id；null = 刚进页面就已有回应、还没拉过（第一次拉到的不算新举手） */
  const known = useRef(new Map<string, Set<string> | null>())

  // 换了访客：渲染期清掉上一位的列表（同 useMySignals）
  const [owner, setOwner] = useState(visitorId)
  if (owner !== visitorId) {
    setOwner(visitorId)
    setEntries(new Map())
    setFresh(new Set())
  }

  const sliceOf = useEffectEvent((signalId: string) => signalsOf(mySignals).find((item) => item.id === signalId)?.slice ?? null)
  // 轻提示按钮在任意时刻被点，读最新的回调
  const revealRef = useRef(onReveal)
  useEffect(() => {
    revealRef.current = onReveal
  }, [onReveal])

  // 「新」的标记过一会儿撤掉；卸载时不再改状态
  const freshTimers = useRef(new Set<ReturnType<typeof setTimeout>>())
  useEffect(() => {
    const timers = freshTimers.current
    return () => {
      timers.forEach(clearTimeout)
      timers.clear()
    }
  }, [])
  const markFresh = useCallback((ids: string[]) => {
    setFresh((prev) => new Set([...prev, ...ids]))
    const timer = setTimeout(() => {
      freshTimers.current.delete(timer)
      setFresh((prev) => new Set([...prev].filter((id) => !ids.includes(id))))
    }, FRESH_MS)
    freshTimers.current.add(timer)
  }, [])

  const announceNew = useCallback(
    (signalId: string, items: ResponseView[], slice: SliceKey | null) => {
      const before = known.current.get(signalId)
      const pending = items.filter((item) => item.status === 'pending')
      known.current.set(signalId, new Set(pending.map((item) => item.id)))
      if (!before || !slice) return
      const arrivals = pending.filter((item) => !before.has(item.id))
      const first = arrivals[0]
      if (!first) return
      markFresh(arrivals.map((item) => item.id))
      // 多人时不带名字，保证一行放得下；长代号仍可能折成两行，所以用卡片圆角而不是胶囊（design 中-2）
      const who = arrivals.length === 1 ? `${first.responder.name}想加入` : `${arrivals.length} 人想加入`
      // 切片名连同引号不拆行：放不下时整个「下楼放风」一起换到第二行
      const message = createElement(
        Fragment,
        null,
        `${who}你的`,
        createElement('span', { className: 'whitespace-nowrap' }, `「${sliceMeta(slice).name}」`),
      )
      toast(message, {
        id: `responders-${signalId}`,
        icon: createElement(VisitorAvatar, {
          seed: first.responder.avatarSeed,
          avatarUrl: first.responder.avatarUrl,
          size: 20,
        }),
        action: {
          label: '去看看',
          onClick: () => {
            setRevealTick((tick) => tick + 1)
            revealRef.current(signalId, slice)
          },
        },
        duration: 2500,
        style: { ...ACTION_TOAST_STYLE, borderRadius: 'var(--radius-card)' },
      })
    },
    [markFresh],
  )

  const load = useCallback(
    async (signalId: string, slice: SliceKey | null) => {
      if (!visitorId) return
      const ticket = (seq.current.get(signalId) ?? 0) + 1
      seq.current.set(signalId, ticket)
      try {
        const items = await data.listResponses(visitorId, signalId)
        if (seq.current.get(signalId) !== ticket) return
        announceNew(signalId, items, slice)
        setEntries((prev) => new Map(prev).set(signalId, { status: 'ready', items }))
      } catch (error) {
        if (seq.current.get(signalId) !== ticket) return
        const reason = error instanceof DataError ? error.reason : LOAD_FALLBACK
        setEntries((prev) => {
          const old = prev.get(signalId)
          const items = old && old.status !== 'loading' ? old.items : []
          return new Map(prev).set(signalId, { status: 'error', items, reason })
        })
      }
    },
    [visitorId, announceNew],
  )

  const liveKey = liveKeyOf(mySignals)
  const counts = useRef(new Map<string, number>())
  useEffect(() => {
    const live = parseLiveKey(liveKey)
    const liveIds = new Set(live.map((item) => item.id))
    for (const { id, count } of live) {
      if (!known.current.has(id)) known.current.set(id, count === 0 ? new Set() : null)
      const changed = counts.current.get(id) !== count
      counts.current.set(id, count)
      if (changed && count > 0) void load(id, sliceOf(id))
    }
    // 不再进行中的信号：丢掉记账（卡片已换成只读行或被移除，entries 里的旧条目没人再读，换访客时整体清空）
    for (const id of [...counts.current.keys()]) {
      if (liveIds.has(id)) continue
      counts.current.delete(id)
      known.current.delete(id)
      seq.current.delete(id)
    }
  }, [liveKey, load])

  const retry = useCallback(
    (signalId: string) => {
      setEntries((prev) => {
        const old = prev.get(signalId)
        // 没有旧列表时回到骨架，让人看到重试在进行；有旧列表就保留
        return old?.status === 'error' && old.items.length === 0 ? new Map(prev).set(signalId, { status: 'loading' }) : prev
      })
      void load(signalId, null)
    },
    [load],
  )

  /** 同意 / 婉拒（DATA §2.1 accept / decline）；返回是否成功，失败已轻提示 */
  const act = useCallback(
    async (kind: ResponseAction, signalId: string, responseId: string): Promise<boolean> => {
      if (!visitorId) return false
      try {
        if (kind === 'accept') onRoomOpened(await data.accept(visitorId, responseId))
        else await data.decline(visitorId, responseId)
      } catch (error) {
        toast.error(actionErrorText(error), { id: 'response-action' })
        void load(signalId, null)
        void refreshMySignals()
        return false
      }
      // 作废在途的旧列表请求，再就地改这一行
      seq.current.set(signalId, (seq.current.get(signalId) ?? 0) + 1)
      known.current.get(signalId)?.delete(responseId)
      const status: ResponseStatus = kind === 'accept' ? 'accepted' : 'declined'
      setEntries((prev) => {
        const old = prev.get(signalId)
        if (!old || old.status === 'loading') return prev
        const items = old.items.map((item) => (item.id === responseId ? { ...item, status } : item))
        return new Map(prev).set(signalId, { status: 'ready', items })
      })
      // 婉拒会让回应数减一、同意会让还缺人数减一：刷新「我的信号」，卡片上的人数跟着变
      void refreshMySignals()
      return true
    },
    [visitorId, load, refreshMySignals, onRoomOpened],
  )

  return useMemo(
    () => ({ responses: entries, retryResponses: retry, actOnResponse: act, freshResponses: fresh, revealTick }),
    [entries, retry, act, fresh, revealTick],
  )
}

/** 卡片上要显示的状态：有缓存用缓存；没缓存但回应数 >0 时是首次加载中；否则没有可显示的人 */
export function responsesFor(
  responses: ReadonlyMap<string, ResponsesEntry>,
  signal: Pick<SignalView, 'id' | 'responseCount'>,
): ResponsesEntry | null {
  return responses.get(signal.id) ?? (signal.responseCount > 0 ? { status: 'loading' } : null)
}

/**
 * 「我发起的」底栏与右栏的一句摘要（design 中-3）：按列表里每个人的状态写，已同意的不再算「想加入」。
 * 列表还没加载出来（或加载失败且没有旧列表）时退回按回应数写的「n 人想加入」；null = 没有要显示的人。
 */
export function responseSummary(entry: ResponsesEntry | null, responseCount: number): string | null {
  if (!entry || entry.status === 'loading' || (entry.status === 'error' && entry.items.length === 0)) {
    return responseCount > 0 ? `${responseCount} 人想加入` : null
  }
  let pending = 0
  let accepted = 0
  for (const item of entry.items) {
    if (item.status === 'pending') pending += 1
    else if (item.status === 'accepted') accepted += 1
  }
  if (pending > 0 && accepted > 0) return `已同意 ${accepted} 人 · ${pending} 人等你回复`
  if (pending > 0) return `${pending} 人等你回复`
  if (accepted > 0) return `已同意 ${accepted} 人`
  return null
}
