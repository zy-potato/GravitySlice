import { LocateFixed, LocateOff } from 'lucide-react'
import { Button } from '@/components/Button'

export interface LocateNoticeBarProps {
  /**
   * pending：权限弹窗还挂着、尚无原点（点「进入」后的前几秒）；
   * waiting：超时但还在等授权，迟到结果会自动接上；
   * denied：拒绝了定位；unavailable：不支持 / 拿不到位置。
   */
  kind: 'pending' | 'waiting' | 'denied' | 'unavailable'
  /** 当前（或即将）回落到的位置名 */
  fallbackLabel: string
  onPickPlace: () => void
  onRetry?: () => void
}

/**
 * 定位内联提示：与 DemoBanner 同规格的一行条（13px 次级文字 + 右侧操作），不弹窗、不阻塞列表。
 * 不重复「可以手动选地标」之类与按钮同义的话；地标名整体不断行。
 */
export function LocateNoticeBar({ kind, fallbackLabel, onPickPlace, onRetry }: LocateNoticeBarProps) {
  // 「当前位置附近」「上次定位附近」这类标签自带「附近」，不再叠一个
  // N-2：「附近」与地标名并进同一个不断行的块，窄屏下不会只把「附近」甩到下一行
  const where = (
    <span className="whitespace-nowrap">
      {fallbackLabel.endsWith('附近') ? fallbackLabel : `「${fallbackLabel}」附近`}
    </span>
  )
  const text =
    kind === 'pending' ? (
      <>浏览器在问能不能用你的位置。不理它也行，几秒后先看{where}。</>
    ) : kind === 'waiting' ? (
      <>还在等定位授权，先看{where}，授权后自动切换。</>
    ) : kind === 'denied' ? (
      <>没拿到定位权限，先看{where}。</>
    ) : (
      <>定位失败，先看{where}。</>
    )
  const Icon = kind === 'pending' || kind === 'waiting' ? LocateFixed : LocateOff

  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-1 gap-y-0.5 rounded-card border border-line bg-surface py-1 pr-1 pl-4"
    >
      <div className="flex min-w-[12rem] flex-1 items-center">
        <Icon size={18} strokeWidth={1.5} className="mr-3 shrink-0 text-text-secondary" aria-hidden />
        <p className="min-w-0 flex-1 py-2 text-xs text-text-secondary text-pretty">{text}</p>
      </div>
      <div className="ml-auto flex shrink-0 items-center">
        {onRetry ? (
          <Button variant="text" className="shrink-0 px-3 whitespace-nowrap" onClick={onRetry}>
            重试
          </Button>
        ) : null}
        <Button variant="plain" className="shrink-0 px-3 whitespace-nowrap" onClick={onPickPlace}>
          换个地方
        </Button>
      </div>
    </div>
  )
}
