import type { SignalView } from '@/data'
import { useShell } from '@/app/shell/ShellContext'
import { responsesFor } from '@/app/shell/useResponses'
import { ResponderList } from '@/components/ResponderList'

/** 「我发起的」卡片里的「想加入的人」：附近页置顶卡片与「我的」页共用外壳里同一份数据（DATA §14.5） */
export function SignalResponders({ signal }: { signal: Pick<SignalView, 'id' | 'responseCount'> }) {
  const { responses, retryResponses, actOnResponse } = useShell()
  const entry = responsesFor(responses, signal)
  if (!entry) return null
  return (
    <ResponderList
      loading={entry.status === 'loading'}
      skeletonRows={signal.responseCount}
      items={entry.status === 'loading' ? [] : entry.items}
      failed={entry.status === 'error'}
      onRetry={() => retryResponses(signal.id)}
      onAct={(kind, responseId) => actOnResponse(kind, signal.id, responseId)}
    />
  )
}
