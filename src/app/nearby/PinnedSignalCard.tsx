import type { SignalView } from '@/data'
import { useShell } from '@/app/shell/ShellContext'
import { SignalResponders } from '@/app/shell/SignalResponders'
import { responseSummary, responsesFor } from '@/app/shell/useResponses'
import { MySignalCard } from '@/components/MySignalCard'

const postPath = (id: string) => `/plaza/${encodeURIComponent(id)}`

/**
 * 附近页置顶的「我发起的」卡片本体（含想加入的人列表）。
 * 首包腾挪（契约 v1.3-4 §7.4）：只有自己有进行中信号时才用得到，独立成懒块；附近页空闲时预取，
 * 与「我的」页共用 MySignalCard / ResponderList 分块。
 */
export function PinnedSignalCard({ item }: { item: SignalView }) {
  const { endSignal, extendSignal, responses } = useShell()
  return (
    <MySignalCard
      slice={item.slice}
      note={item.note}
      placeLabel={item.placeLabel}
      remaining={item.remaining}
      expiresAt={item.expiresAt}
      responseCount={item.responseCount}
      statusText={responseSummary(responsesFor(responses, item), item.responseCount)}
      showSlice={false}
      signalId={item.id}
      sourceHref={item.sourcePostId ? postPath(item.sourcePostId) : null}
      extended={Boolean(item.extended)}
      onExtend={() => extendSignal(item.id)}
      onEnd={() => endSignal(item.id)}
    >
      <SignalResponders signal={item} />
    </MySignalCard>
  )
}
