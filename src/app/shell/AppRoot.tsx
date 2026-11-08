import { useCallback, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { DataError, store, type RadiusMeters } from '@/data'
import { DEFAULT_PLACE } from '@/lib/location'
import { pushRecentPlace } from '@/lib/places'
import { RECENT_PLACES_MAX, storage } from '@/app/storage'
import { Welcome } from '@/app/home/Welcome'
import { originFromPlace, restoreOrigin, useOrigin } from '@/app/nearby/useOrigin'
import { AppShell } from '@/app/shell/AppShell'
import { ComposeInfoDrawer } from '@/app/shell/ComposeInfoDrawer'
import { ShellContext, type ShellValue } from '@/app/shell/ShellContext'
import { AppToaster } from '@/components/AppToaster'
import { PlacePickerDrawer } from '@/components/PlacePickerDrawer'

/**
 * 回访者：本机有合法的 gs.visitorId 就直接进入（内存数据刷新即清空，用同一 id 幂等重建访客）。
 * 存着不合法的值（非 UUID，如演示访客的 demo- id）时重新生成并写回，仍按回访者直接进入。
 */
function restoreVisitorId(): string | null {
  try {
    const id = storage.getVisitorId()
    if (id) return store.ensureVisitor({ id }).id
    if (!storage.hasVisitorId()) return null
    const visitor = store.ensureVisitor()
    storage.setVisitorId(visitor.id)
    return visitor.id
  } catch {
    return null
  }
}

/**
 * 应用根：新访客只看到首屏（不显示导航）；进入后才挂外壳。
 * 定位原点、半径、选位置抽屉与发起说明抽屉都放在这一层，所有页面与右栏共用。
 */
export function AppRoot() {
  const [visitorId, setVisitorId] = useState(restoreVisitorId)
  const [enteredFromWelcome, setEnteredFromWelcome] = useState(false)
  // 回访者沿用上次原点（无记忆则默认地标），不自动弹定位；新访客等点「进入」再请求定位
  const location = useOrigin(() => (visitorId ? (restoreOrigin() ?? originFromPlace(DEFAULT_PLACE)) : null))
  const [radius, setRadiusState] = useState<RadiusMeters>(storage.getRadius)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [recentPlaceIds, setRecentPlaceIds] = useState(storage.getRecentPlaces)
  const [composeOpen, setComposeOpen] = useState(false)

  const setRadius = useCallback((next: RadiusMeters) => {
    setRadiusState(next)
    storage.setRadius(next)
  }, [])
  const openPlacePicker = useCallback(() => setPickerOpen(true), [])
  const openCompose = useCallback(() => setComposeOpen(true), [])

  const shell = useMemo<ShellValue | null>(
    () => (visitorId ? { visitorId, location, radius, setRadius, openPlacePicker, openCompose } : null),
    [visitorId, location, radius, setRadius, openPlacePicker, openCompose],
  )

  function handleEnter() {
    try {
      const visitor = store.ensureVisitor()
      storage.setVisitorId(visitor.id)
      setVisitorId(visitor.id)
      setEnteredFromWelcome(true)
      void location.locate()
    } catch (error) {
      toast.error(error instanceof DataError ? error.reason : '进入失败，请刷新后重试')
    }
  }

  const { origin, locating, locate, choosePlace } = location

  return (
    <>
      {shell ? (
        <ShellContext value={shell}>
          <AppShell focusTitleOnMount={enteredFromWelcome} />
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
          <ComposeInfoDrawer open={composeOpen} onOpenChange={setComposeOpen} />
        </ShellContext>
      ) : (
        <Welcome onEnter={handleEnter} />
      )}
      <AppToaster />
    </>
  )
}
