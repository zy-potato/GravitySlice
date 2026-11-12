import type { SignalView } from '@/data'
import { meetPath, useShell } from '@/app/shell/ShellContext'
import { responsesFor } from '@/app/shell/useResponses'
import { ResponderList } from '@/components/ResponderList'

/** 「我发起的」卡片里的「想加入的人」：附近页置顶卡片与「我的」页共用外壳里同一份数据（DATA §14.5） */
export function SignalResponders({
  signal,
}: {
  signal: Pick<SignalView, 'id' | 'responseCount' | 'need' | 'remaining'>
}) {
  const { responses, retryResponses, actOnResponse, findMeetRoom, freshResponses, revealTick } = useShell()
  const entry = responsesFor(responses, signal)
  if (!entry) return null
  const items = entry.status === 'loading' ? [] : entry.items
  // 人齐了（DATA §16.1）：以数据层的 remaining 为准；刚同意、「我的信号」还没刷新到时，按列表里已同意的人数先行判断
  const accepted = items.filter((item) => item.status === 'accepted').length
  const full = signal.remaining === 0 || accepted >= signal.need
  return (
    <ResponderList
      loading={entry.status === 'loading'}
      skeletonRows={signal.responseCount}
      items={items}
      failed={entry.status === 'error'}
      onRetry={() => retryResponses(signal.id)}
      onAct={(kind, responseId) => actOnResponse(kind, signal.id, responseId)}
      meetHrefFor={(item) => {
        const roomId = findMeetRoom(signal.id, item.responder.id)
        return roomId ? meetPath(roomId) : null
      }}
      full={full}
      freshIds={freshResponses}
      replay={revealTick}
    />
  )
}
