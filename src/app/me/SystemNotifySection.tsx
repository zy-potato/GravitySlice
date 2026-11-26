import { useState, useSyncExternalStore } from 'react'
import { BellRing } from 'lucide-react'
import {
  onSystemNotifyChange,
  requestSystemNotify,
  setSystemNotifyEnabled,
  systemNotifyEnabled,
  systemNotifyPermission,
} from '@/app/notify/systemNotify'
import { useShell } from '@/app/shell/ShellContext'
import { SwitchRow } from '@/components/SwitchRow'

/** 要去浏览器的网站设置里改，不是手机的系统设置（design-v1.1-6 L-7） */
const DENIED = '浏览器未授权通知，可在浏览器的网站设置里打开'
const UNSUPPORTED = '这个浏览器不支持系统通知'

/**
 * 「我的 → 提醒」里的「系统通知横幅」开关（DATA §38.5）：默认关；只在用户点开关的这一下请求浏览器授权，
 * 首次进入绝不自动弹授权框。拒绝或不支持 → 开关回落为关并说明原因。开着且已授权时显示为开；
 * 授权后来在系统里被收回，开关也显示为关，再点一次会重新请求。
 */
export function SystemNotifySection() {
  const { visitorId } = useShell()
  const enabled = useSyncExternalStore(
    onSystemNotifyChange,
    () => systemNotifyEnabled(visitorId) && systemNotifyPermission() === 'granted',
    () => false,
  )
  const [note, setNote] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)

  async function toggle(next: boolean) {
    if (asking) return
    if (!next) {
      setNote(null)
      setSystemNotifyEnabled(visitorId, false)
      return
    }
    const permission = systemNotifyPermission()
    if (permission === 'unsupported') {
      setNote(UNSUPPORTED)
      setSystemNotifyEnabled(visitorId, false)
      return
    }
    setAsking(true)
    // 必须在这次点击的手势里请求（Safari 要求）：前面不能有别的 await
    const granted = await requestSystemNotify()
    setAsking(false)
    setSystemNotifyEnabled(visitorId, granted)
    setNote(granted ? null : DENIED)
  }

  return (
    <section aria-labelledby="me-reminders" className="mt-8">
      <h2 id="me-reminders" className="mb-2 px-4 text-xs text-text-secondary">
        提醒
      </h2>
      <div className="overflow-hidden rounded-card bg-surface">
        <SwitchRow
          label="系统通知横幅"
          icon={BellRing}
          testId="me-system-notify"
          checked={enabled}
          disabled={asking}
          onChange={(next) => void toggle(next)}
          hint={
            note ? (
              <span data-testid="me-system-notify-note" role="status">
                {note}
              </span>
            ) : (
              '解锁成就时，App 在后台也弹一条系统通知；只在这台设备、页面开着时有效'
            )
          }
        />
      </div>
    </section>
  )
}
