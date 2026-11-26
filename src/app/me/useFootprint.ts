import { useEffect, useState } from 'react'
import { DataError, data, type FootprintView } from '@/data'
import { demoPostCityOf } from '@/app/plaza/plazaSession'
import { prepareLocalSocialData } from '@/app/profile/profileHelpers'
import { useShell } from '@/app/shell/ShellContext'

export type FootprintState = { status: 'loading' } | { status: 'error'; reason: string } | { status: 'ready'; view: FootprintView }

/** 我的页摘要与足迹页共用：读足迹前先把本机会话、演示访客备好（碰面对象要在内存里才认得出） */
export function useFootprint(): { state: FootprintState; reload: () => void } {
  const { visitorId, location, blockTick, socialTick } = useShell()
  const originPoint = location.origin?.point ?? null
  const demoCityId = originPoint ? demoPostCityOf(originPoint) : null
  const [state, setState] = useState<FootprintState>({ status: 'loading' })
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let alive = true
    prepareLocalSocialData(visitorId, originPoint, demoCityId)
      .then(() => data.getMyFootprint(visitorId))
      .then(
        (view) => {
          if (alive) setState({ status: 'ready', view })
        },
        (error: unknown) => {
          if (alive) setState({ status: 'error', reason: error instanceof DataError ? error.reason : '网络开小差了，请稍后重试' })
        },
      )
    return () => {
      alive = false
    }
  }, [visitorId, originPoint, demoCityId, blockTick, socialTick, tick])

  return { state, reload: () => setTick((n) => n + 1) }
}

