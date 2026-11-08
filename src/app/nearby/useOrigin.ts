import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { requestLocation, type LateLocationResult } from '@/lib/geolocation'
import { snapToGrid } from '@/lib/grid'
import { DEFAULT_PLACE, findPlace, type Place } from '@/lib/location'
import { storage } from '@/app/storage'

/** 已吸附到 200m 网格的点。精确坐标只在 locate() 的局部变量里存在一瞬（DATA §9.2） */
export interface GridPoint {
  lat: number
  lng: number
}

export interface Origin {
  point: GridPoint
  /** 界面展示名：地标名或「当前位置附近」，从不显示坐标 */
  label: string
  /** 手动选的地标 id；浏览器定位时为 null */
  placeId: string | null
}

/** waiting：定位超时但浏览器请求仍在等（多半是权限弹窗还没点），迟到结果会自动接上 */
export type LocateNotice =
  | { kind: 'denied' }
  | { kind: 'unavailable'; message: string }
  | { kind: 'waiting' }

const GRID_METERS = 200

export function originFromPlace(place: Place): Origin {
  return { point: snapToGrid(place.lat, place.lng, GRID_METERS), label: place.name, placeId: place.id }
}

/** 回访者的上次原点；无记忆或记忆无效时为 null */
export function restoreOrigin(): Origin | null {
  const stored = storage.getOrigin()
  if (!stored) return null
  if ('placeId' in stored) {
    const place = findPlace(stored.placeId)
    return place ? originFromPlace(place) : null
  }
  // 存的本就是网格值，再吸附一次是幂等的；若被手改成非网格值，吸附后写回，存储里只留网格值（§9.2.3）
  const point = snapToGrid(stored.lat, stored.lng, GRID_METERS)
  if (point.lat !== stored.lat || point.lng !== stored.lng) {
    storage.setOrigin({ lat: point.lat, lng: point.lng, snapped: true })
  }
  return { point, label: '上次定位附近', placeId: null }
}

/**
 * 定位流程（DATA §9.4 第 2 步）：granted 立即吸附；denied/unavailable 给出原因，
 * 并回落到记忆值或默认地标，绝不阻塞附近页。
 */
export function useOrigin(initial: () => Origin | null) {
  const [origin, setOrigin] = useState<Origin | null>(initial)
  const [locating, setLocating] = useState(false)
  const [notice, setNotice] = useState<LocateNotice | null>(null)
  // 每次定位/选地标递增；过期的定位结果直接丢弃（用户在等待中改选了地标，或页面已卸载）
  const attemptRef = useRef(0)

  useEffect(() => {
    const attempts = attemptRef
    return () => {
      attempts.current += 1
    }
  }, [])

  const applyGranted = useCallback((lat: number, lng: number) => {
    const point = snapToGrid(lat, lng, GRID_METERS)
    storage.setOrigin({ lat: point.lat, lng: point.lng, snapped: true })
    setOrigin({ point, label: '当前位置附近', placeId: null })
    setNotice(null)
  }, [])

  const locate = useCallback(async () => {
    const attempt = ++attemptRef.current
    setLocating(true)

    // 超时兜底后浏览器才给出的结果（DATA §9.1「迟到结果」）；期间改选地标、再次定位或页面卸载都会让它作废
    const onLateResult = (late: LateLocationResult) => {
      if (attempt !== attemptRef.current) return
      if (late.status === 'granted') {
        applyGranted(late.lat, late.lng)
        toast.success('已切换到你附近', { id: 'late-location', duration: 2500 })
      } else {
        setNotice({ kind: 'denied' })
      }
    }

    const result = await requestLocation({ onLateResult })
    if (attempt !== attemptRef.current) return
    setLocating(false)

    if (result.status === 'granted') {
      applyGranted(result.lat, result.lng)
      return
    }

    if (result.status === 'denied') setNotice({ kind: 'denied' })
    else if (result.timedOut) setNotice({ kind: 'waiting' })
    else setNotice({ kind: 'unavailable', message: result.message })
    setOrigin((prev) => prev ?? restoreOrigin() ?? originFromPlace(DEFAULT_PLACE))
  }, [applyGranted])

  const choosePlace = useCallback((place: Place) => {
    attemptRef.current += 1
    setLocating(false)
    storage.setOrigin({ placeId: place.id })
    setOrigin(originFromPlace(place))
    setNotice(null)
  }, [])

  // 引用稳定：外壳把它放进 context，只有这五项变化时消费方才重渲染
  return useMemo(() => ({ origin, locating, notice, locate, choosePlace }), [origin, locating, notice, locate, choosePlace])
}
