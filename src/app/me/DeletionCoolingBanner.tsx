import { useState, type RefObject } from 'react'
import { AlertCircle } from 'lucide-react'
import { toast } from 'sonner'
import { DataError, data, type AccountView } from '@/data'
import { Button } from '@/components/Button'

function formatScheduledDeletion(iso: string | null): string {
  if (!iso) return '7 天后'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '7 天后'
  const month = date.getMonth() + 1
  const day = date.getDate()
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${month}月${day}日 ${hh}:${mm}`
}

/**
 * 注销冷静期横幅（DATA §32.4）：「我的」与「设置」两页顶部都放一份。
 * 可接焦点（tabIndex=-1）：注销申请提交成功、抽屉收起后焦点交给它，读屏念出「账号处于注销冷静期」。
 */
export function DeletionCoolingBanner({
  bannerRef,
  account,
  visitorId,
  onCancelled,
}: {
  bannerRef?: RefObject<HTMLDivElement | null>
  account: AccountView
  visitorId: string
  onCancelled: (account: AccountView) => void
}) {
  const [cancelling, setCancelling] = useState(false)

  async function handleCancel() {
    if (cancelling) return
    setCancelling(true)
    try {
      const updated = await data.cancelAccountDeletion(visitorId)
      onCancelled(updated)
      toast.success('已撤销注销申请，账号恢复正常', { id: 'deletion-cancelled' })
    } catch (err) {
      toast.error(err instanceof DataError ? err.reason : '撤销未成功，请稍后重试', {
        id: 'deletion-cancelled',
      })
    } finally {
      setCancelling(false)
    }
  }

  return (
    <div
      ref={bannerRef}
      tabIndex={-1}
      data-testid="me-deletion-banner"
      role="status"
      className="focus-ring mb-3 rounded-card border border-line-strong bg-surface px-4 py-3 outline-none"
    >
      <div className="flex items-start gap-2.5">
        <AlertCircle size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-text" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">账号处于注销冷静期</p>
          <p className="mt-0.5 text-xs text-text-secondary text-pretty tnum">
            预计于 {formatScheduledDeletion(account.deletionScheduledAt)} 永久注销并作废引力号。在此之前可随时撤销。
          </p>
          <div className="mt-2.5">
            <Button
              type="button"
              variant="secondary"
              data-testid="me-cancel-deletion"
              disabled={cancelling}
              onClick={() => void handleCancel()}
              className="px-4"
            >
              {cancelling ? '正在撤销…' : '撤销注销申请'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
