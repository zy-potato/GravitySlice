import { useCallback, useEffect, useMemo, useState } from 'react'
import { CloudOff } from 'lucide-react'
import { toast } from 'sonner'
import { DataError, type RadiusMeters, type SliceKey } from '@/data'
import { DEFAULT_PLACE } from '@/lib/location'
import { pushRecentPlace } from '@/lib/places'
import { RECENT_PLACES_MAX, storage } from '@/app/storage'
import { Welcome } from '@/app/home/Welcome'
import { originFromPlace, restoreOrigin, useOrigin } from '@/app/nearby/useOrigin'
import { AppShell } from '@/app/shell/AppShell'
import { ComposeDrawer } from '@/app/shell/ComposeDrawer'
import { enterAsNewVisitor, readReturningVisitor, renameVisitor, restoreVisitor, type Me } from '@/app/shell/identity'
import { ShellContext, type ShellValue } from '@/app/shell/ShellContext'
import { useMySignals } from '@/app/shell/useMySignals'
import { AppToaster } from '@/components/AppToaster'
import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { PlacePickerDrawer } from '@/components/PlacePickerDrawer'
import { VisitorAvatar } from '@/components/VisitorAvatar'

type Phase =
  | { kind: 'welcome' }
  /** 回访者：等 ensureVisitor 幂等重建完成再挂外壳（附近查询要求访客已存在） */
  | { kind: 'restoring' }
  | { kind: 'restore-error'; reason: string }
  | { kind: 'entered'; me: Me; fromWelcome: boolean }

function reasonOf(error: unknown, fallback: string): string {
  return error instanceof DataError ? error.reason : fallback
}

/**
 * 应用根：新访客只看到首屏（不显示导航）；进入后才挂外壳（DATA §11.2）。
 * 定位原点、半径、当前切片、我的信号、选位置抽屉与发起抽屉都放在这一层，所有页面与右栏共用。
 */
export function AppRoot() {
  const [returning] = useState(readReturningVisitor)
  const [phase, setPhase] = useState<Phase>(() => (returning ? { kind: 'restoring' } : { kind: 'welcome' }))
  const [entering, setEntering] = useState(false)
  // 回访者沿用上次原点（无记忆则默认地标），不自动弹定位；新访客等点「进入」再请求定位
  const location = useOrigin(() => (returning ? (restoreOrigin() ?? originFromPlace(DEFAULT_PLACE)) : null))
  const [radius, setRadiusState] = useState<RadiusMeters>(storage.getRadius)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [recentPlaceIds, setRecentPlaceIds] = useState(storage.getRecentPlaces)
  const [composeOpen, setComposeOpen] = useState(false)
  /** 打开发起抽屉的时刻：抽屉按它判断哪些信号还在进行中，不订阅秒级时钟（code D-1） */
  const [composeOpenedAt, setComposeOpenedAt] = useState(0)
  const [slice, setSliceState] = useState<SliceKey>(storage.getSlice)

  // 回访者重建身份；卸载或重试时丢弃过期结果（StrictMode 下第一次的结果被忽略，ensureVisitor 本身幂等）
  useEffect(() => {
    if (phase.kind !== 'restoring' || !returning) return
    let cancelled = false
    restoreVisitor(returning).then(
      (me) => {
        if (!cancelled) setPhase({ kind: 'entered', me, fromWelcome: false })
      },
      (error: unknown) => {
        if (!cancelled) setPhase({ kind: 'restore-error', reason: reasonOf(error, '网络开小差了，请稍后重试') })
      },
    )
    return () => {
      cancelled = true
    }
  }, [phase.kind, returning])

  const setRadius = useCallback((next: RadiusMeters) => {
    setRadiusState(next)
    storage.setRadius(next)
  }, [])
  const setSlice = useCallback((next: SliceKey) => {
    setSliceState(next)
    storage.setSlice(next)
  }, [])
  const openPlacePicker = useCallback(() => setPickerOpen(true), [])

  const me = phase.kind === 'entered' ? phase.me : null
  const visitorId = me?.id ?? null
  const { state: mySignals, refresh: refreshMySignalsAsync, added: addMySignal, end: endMySignal } = useMySignals(visitorId)
  const refreshMySignals = useCallback(() => void refreshMySignalsAsync(), [refreshMySignalsAsync])

  // 打开发起抽屉时顺手刷新一次，第 ① 步标出的「进行中」以数据层为准（到期的已落为 expired）
  // 收起还挂着的轻提示：手机上它浮在底部，会盖住抽屉里的提示与按钮
  const openCompose = useCallback(() => {
    toast.dismiss()
    setComposeOpenedAt(Date.now())
    setComposeOpen(true)
    refreshMySignals()
  }, [refreshMySignals])

  const endSignal = useCallback(
    async (signalId: string) => {
      try {
        await endMySignal(signalId)
        toast.success('这条信号已结束', { id: 'signal-ended' })
        return true
      } catch (error) {
        toast.error(reasonOf(error, '没结束成功，请稍后重试'), { id: 'signal-ended' })
        return false
      }
    },
    [endMySignal],
  )

  const renameMe = useCallback(
    async (name: string) => {
      if (!visitorId) return
      const renamed = await renameVisitor(visitorId, name)
      setPhase((prev) => (prev.kind === 'entered' ? { ...prev, me: renamed } : prev))
    },
    [visitorId],
  )

  const shell = useMemo<ShellValue | null>(
    () =>
      me
        ? {
            visitorId: me.id,
            me,
            location,
            radius,
            setRadius,
            slice,
            setSlice,
            openPlacePicker,
            openCompose,
            mySignals,
            refreshMySignals,
            addMySignal,
            endSignal,
            renameMe,
          }
        : null,
    [me, location, radius, setRadius, slice, setSlice, openPlacePicker, openCompose, mySignals, refreshMySignals, addMySignal, endSignal, renameMe],
  )

  async function handleEnter() {
    if (entering) return
    setEntering(true)
    try {
      const entered = await enterAsNewVisitor()
      setPhase({ kind: 'entered', me: entered, fromWelcome: true })
      void location.locate()
      // 一次性轻提示：告诉新访客系统给了他什么代号和头像（「我的」页与电脑左栏随后一直可见）
      toast(`你的随机代号：${entered.name}`, {
        id: 'welcome-identity',
        icon: <VisitorAvatar seed={entered.avatarSeed} size={20} />,
        duration: 3500,
      })
    } catch (error) {
      toast.error(reasonOf(error, '进入失败，请刷新后重试'))
    } finally {
      setEntering(false)
    }
  }

  const { origin, locating, locate, choosePlace } = location

  return (
    <>
      {shell ? (
        <ShellContext value={shell}>
          <AppShell focusTitleOnMount={phase.kind === 'entered' && phase.fromWelcome} />
          <PlacePickerDrawer
            open={pickerOpen}
            onOpenChange={setPickerOpen}
            currentPlaceId={origin && !locating ? origin.placeId : null}
            currentCityId={origin?.city?.id ?? null}
            recentPlaceIds={recentPlaceIds}
            locating={locating}
            onPick={(place) => {
              choosePlace(place)
              const next = pushRecentPlace(recentPlaceIds, place.id, RECENT_PLACES_MAX)
              setRecentPlaceIds(next)
              storage.setRecentPlaces(next)
              setPickerOpen(false)
            }}
            onLocate={() => {
              setPickerOpen(false)
              void locate()
            }}
          />
          <ComposeDrawer
            open={composeOpen}
            openedAt={composeOpenedAt}
            onOpenChange={setComposeOpen}
            recentPlaceIds={recentPlaceIds}
          />
        </ShellContext>
      ) : phase.kind === 'welcome' ? (
        <Welcome onEnter={() => void handleEnter()} entering={entering} />
      ) : phase.kind === 'restore-error' ? (
        <RestoreError
          reason={phase.reason}
          onRetry={() => setPhase({ kind: 'restoring' })}
          onRestart={() => setPhase({ kind: 'welcome' })}
        />
      ) : null}
      <AppToaster />
    </>
  )
}

/** 回访者身份没能重建（站点模式下多为网络问题）：可重试，或回到首屏重新进入 */
function RestoreError({ reason, onRetry, onRestart }: { reason: string; onRetry: () => void; onRestart: () => void }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[480px] flex-col justify-center px-4">
      <div className="rounded-card bg-surface">
        <EmptyState
          icon={CloudOff}
          title="没能连上"
          description={reason}
          action={
            <div className="flex flex-col items-center gap-2">
              <Button variant="secondary" className="px-6" onClick={onRetry}>
                重试
              </Button>
              <Button variant="text" className="px-6" onClick={onRestart}>
                回到首页
              </Button>
            </div>
          }
        />
      </div>
    </main>
  )
}
