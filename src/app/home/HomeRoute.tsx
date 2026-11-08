import { useState } from 'react'
import { toast } from 'sonner'
import { DataError, store } from '@/data'
import { DEFAULT_PLACE } from '@/lib/location'
import { storage } from '@/app/storage'
import { Welcome } from '@/app/home/Welcome'
import { PlazaPage } from '@/app/plaza/PlazaPage'
import { originFromPlace, restoreOrigin, useOrigin } from '@/app/plaza/useOrigin'
import { AppToaster } from '@/components/AppToaster'

/**
 * 回访者：本机有合法的 gs.visitorId 就直接进广场（内存数据刷新即清空，用同一 id 幂等重建访客）。
 * 存着不合法的值（非 UUID，如演示访客的 demo- id）时重新生成并写回，仍按回访者直接进广场。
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

export function HomeRoute() {
  const [visitorId, setVisitorId] = useState(restoreVisitorId)
  const [enteredFromWelcome, setEnteredFromWelcome] = useState(false)
  // 回访者沿用上次原点（无记忆则默认地标），不自动弹定位；新访客等点「进入」再请求定位
  const location = useOrigin(() => (visitorId ? (restoreOrigin() ?? originFromPlace(DEFAULT_PLACE)) : null))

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

  return (
    <>
      {visitorId ? <PlazaPage visitorId={visitorId} location={location} focusTitleOnMount={enteredFromWelcome} /> : <Welcome onEnter={handleEnter} />}
      <AppToaster />
    </>
  )
}
