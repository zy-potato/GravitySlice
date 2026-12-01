import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { LateLocationResult } from '@/lib/geolocation'
import { snapToGrid } from '@/lib/grid'
import { DEFAULT_PLACE, findPlace, type Place } from '@/lib/location'
import { findCity, nearestCity, placeDisplayName } from '@/lib/places'
import { storage } from '@/app/storage'

/** 已吸附到 200m 网格的点。精确坐标只在 locate() 的局部变量里存在一瞬（DATA §9.2） */
export interface GridPoint {
  lat: number
  lng: number
}

export interface Origin {
  point: GridPoint
  /** 界面展示名：「上海 · 人民广场」或「当前位置附近」，从不显示坐标 */
  label: string
  /** 手动选的地标 id；浏览器定位或搜索到的地点时为 null */
  placeId: string | null
  /** 原点从哪来：内置地点｜浏览器定位（含上次定位）｜搜索到的地点（site 模式，DATA §19.3）。选位置抽屉据此标对勾 */
  source: 'place' | 'located' | 'search'
  /** 同城标签用的城市（DATA §10.3）：内置地点取它的城市；定位取 nearestCity(网格点)，80km 内没有内置城市时为 null */
  city: { id: string; name: string } | null
}

/** waiting：定位超时但浏览器请求仍在等（多半是权限弹窗还没点），迟到结果会自动接上 */
export type LocateNotice =
  | { kind: 'denied' }
  | { kind: 'unavailable'; message: string }
  | { kind: 'waiting' }

const GRID_METERS = 200

export function originFromPlace(place: Place): Origin {
  const city = findCity(place.cityId)
  return {
    point: snapToGrid(place.lat, place.lng, GRID_METERS),
    label: placeDisplayName(place),
    placeId: place.id,
    source: 'place',
    city: city ? { id: city.id, name: city.name } : null,
  }
}

/** 浏览器定位或搜索到的原点：只接收已吸附的网格点，城市按网格点推断 */
function originFromGrid(point: GridPoint, label: string, source: 'located' | 'search'): Origin {
  const city = nearestCity(point.lat, point.lng)
  return { point, label, placeId: null, source, city: city ? { id: city.id, name: city.name } : null }
}

/** 搜索到的地点（DATA §19.1 PlaceHit 的子集）：公开地点的坐标，数据层已吸附 100m */
export interface SearchedPlace {
  name: string
  lat: number
  lng: number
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
  const { label } = stored
  if (point.lat !== stored.lat || point.lng !== stored.lng) {
    storage.setOrigin(label ? { lat: point.lat, lng: point.lng, snapped: true, label } : { lat: point.lat, lng: point.lng, snapped: true })
  }
  // 带 label 的是上次搜索到的地点（§19.3），恢复时显示地点名；旧数据没有 label
  return label ? originFromGrid(point, label, 'search') : originFromGrid(point, '上次定位附近', 'located')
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
    setOrigin(originFromGrid(point, '当前位置附近', 'located'))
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
        toast.success('已切换到你附近', { id: 'late-location' })
      } else {
        setNotice({ kind: 'denied' })
      }
    }

    let requestLocation: typeof import('@/lib/geolocation').requestLocation
    try {
      ;({ requestLocation } = await import('@/lib/geolocation'))
    } catch {
      // geolocation 分块按需加载（V1.2-6 首包瘦身）：弱网或高负载下加载失败不能让
      // locate() 变成未处理拒绝（会被零 console error 断言捕获），这里降级为
      // 「定位不可用」并回落默认地标，用户仍可进入后手动重试。
      if (attempt !== attemptRef.current) return
      setLocating(false)
      setNotice({ kind: 'unavailable', message: '定位模块加载失败，请稍后重试' })
      setOrigin((prev) => prev ?? restoreOrigin() ?? originFromPlace(DEFAULT_PLACE))
      return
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

  /** 搜索到的地点（site 模式，DATA §19.3）：与浏览器定位同等对待，吸附到 200m 网格后作为原点；label 用地点名 */
  const chooseSearched = useCallback((hit: SearchedPlace) => {
    attemptRef.current += 1
    setLocating(false)
    const point = snapToGrid(hit.lat, hit.lng, GRID_METERS)
    storage.setOrigin({ lat: point.lat, lng: point.lng, snapped: true, label: hit.name })
    setOrigin(originFromGrid(point, hit.name, 'search'))
    setNotice(null)
  }, [])

  // 引用稳定：外壳把它放进 context，只有这几项变化时消费方才重渲染
  return useMemo(
    () => ({ origin, locating, notice, locate, choosePlace, chooseSearched }),
    [origin, locating, notice, locate, choosePlace, chooseSearched],
  )
}
