import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Drawer } from 'vaul'
import { SheetRoot } from '@/components/SheetRoot'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import {
  DataError,
  NOTIFICATION_GROUPS,
  data,
  type NotificationGroup,
  type NotificationSettings,
} from '@/data'
import { Button } from '@/components/Button'
import { SHEET_POSITION, SHEET_SURFACE } from '@/components/sheet'
import { SwitchRow } from '@/components/SwitchRow'
import { useReturnFocus } from '@/components/useReturnFocus'

const GROUP_LABEL: Record<NotificationGroup, string> = {
  comments: '评论与回复',
  reactions: '同感与收藏',
  follows: '新增关注',
  conversions: '转成信号',
  system: '系统通知',
}

const GROUP_HINT: Partial<Record<NotificationGroup, string>> = {
  system: '成就解锁等，开了不提醒、不弹横幅',
}

/**
 * 免打扰（DATA §34.7、§38.5）：五个开关（含「系统通知」），开 = 这一类照常收到、照常出现在列表里，只是不计入未读、不亮红点。
 * 拨一下就保存（先改界面，失败回滚并轻提示）；保存成功后外壳立即重拉未读数。
 * 抽屉规格同站内其他抽屉：实底、对齐中栏、autoFocus、关闭后焦点回到「免打扰」。
 */
export function NotificationSettingsSheet({
  open,
  onOpenChange,
  visitorId,
  settings,
  onSettings,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  visitorId: string
  settings: NotificationSettings | null
  onSettings: (settings: NotificationSettings) => void
  /** 保存成功：外壳重拉未读数、去抖落盘 */
  onSaved: () => void
}) {
  const returnFocus = useReturnFocus(open)
  const [savingGroups, setSavingGroups] = useState<ReadonlySet<NotificationGroup>>(() => new Set())
  const savingRef = useRef<Set<NotificationGroup>>(new Set())
  const settingsRef = useRef(settings)
  useLayoutEffect(() => {
    settingsRef.current = settings
  }, [settings])

  useEffect(() => {
    if (open) toast.dismiss()
  }, [open])

  async function toggle(group: NotificationGroup, next: boolean) {
    if (!settingsRef.current || savingRef.current.has(group)) return
    const prevValue = settingsRef.current[group]
    const optimistic = { ...settingsRef.current, [group]: next }
    settingsRef.current = optimistic
    onSettings(optimistic)
    savingRef.current.add(group)
    setSavingGroups(new Set(savingRef.current))
    try {
      const saved = await data.setNotificationSettings(visitorId, { [group]: next })
      const merged = { ...(settingsRef.current ?? saved), [group]: saved[group] }
      settingsRef.current = merged
      onSettings(merged)
      onSaved()
    } catch (error) {
      if (settingsRef.current) {
        const rolledBack = { ...settingsRef.current, [group]: prevValue }
        settingsRef.current = rolledBack
        onSettings(rolledBack)
      }
      toast.error(error instanceof DataError ? error.reason : '没保存上，请稍后重试', { id: 'notification-settings' })
    } finally {
      savingRef.current.delete(group)
      setSavingGroups(new Set(savingRef.current))
    }
  }

  return (
    <SheetRoot open={open} onOpenChange={onOpenChange} shouldScaleBackground={false} autoFocus>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Drawer.Content
          onCloseAutoFocus={returnFocus}
          data-testid="notification-settings-sheet"
          className={cx(SHEET_POSITION, SHEET_SURFACE)}
        >
          <div aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />
          <header className="shrink-0 px-4 pt-3 pb-3">
            <Drawer.Title asChild>
              <h2 className="text-base font-semibold outline-none">免打扰</h2>
            </Drawer.Title>
            <Drawer.Description className="mt-1 text-xs text-text-secondary text-pretty">
              开了免打扰的那一类仍会收到，也照常出现在通知列表里，只是不提醒、不算进红点。
            </Drawer.Description>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(16px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]">
            {settings ? (
              <div className="divide-y divide-line overflow-hidden rounded-card bg-surface">
                {NOTIFICATION_GROUPS.map((group) => (
                  <SwitchRow
                    key={group}
                    label={GROUP_LABEL[group]}
                    hint={GROUP_HINT[group] ?? '开了不提醒、不算红点'}
                    checked={settings[group]}
                    disabled={savingGroups.has(group)}
                    onChange={(next) => void toggle(group, next)}
                    testId={`notification-mute-${group}`}
                  />
                ))}
              </div>
            ) : (
              <div role="status" aria-label="正在读取免打扰设置" className="h-[310px] motion-safe:animate-pulse rounded-card bg-surface" />
            )}
            <Button variant="secondary" className="mt-4 w-full" onClick={() => onOpenChange(false)}>
              好了
            </Button>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </SheetRoot>
  )
}
