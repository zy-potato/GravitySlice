import { useMemo, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { DataError, MAX_ACTIVE_SIGNALS, data, suggestSignalFromPost, type SliceKey } from '@/data'
import { requestLocation } from '@/lib/geolocation'
import { snapToGrid } from '@/lib/grid'
import { nearestCity } from '@/lib/places'
import { readCsrfCookie, useDataMode } from '@/app/dataMode'
import { persistLocalSession, persistPostConversions } from '@/app/plaza/localPosts'
import { emitPlaceOf, planSignalFromPost, type PostSource } from '@/app/shell/postSignal'
import { PINNED_TITLE_ID, useShell } from '@/app/shell/ShellContext'
import { isLive, signalsOf } from '@/app/shell/useMySignals'
import { EmitDrawer, type EmitDraft, type EmitFailure, type EmitField, type EmitPrefill } from '@/components/EmitDrawer'
import type { EmitPlace } from '@/components/emit-place'
import { SLICES } from '@/components/slices'
import { useNow } from '@/components/useNow'

const GRID_METERS = 200

const EMIT_FIELDS: ReadonlySet<EmitField> = new Set(['slice', 'note', 'placeLabel', 'place', 'need', 'ttl', 'form'])

/** 数据层拒绝 → 抽屉里回到哪一步、聚焦哪个字段：按 DataError.field（DATA §13.1），不匹配文案；非发信号字段一律归到第 ③ 步底部 */
function fieldOf(error: DataError): EmitField {
  const { field } = error
  return field !== undefined && EMIT_FIELDS.has(field as EmitField) ? (field as EmitField) : 'form'
}

/**
 * 「发起」抽屉的数据接线（DATA §11.3）：表单在 src/components/EmitDrawer。
 * 发出成功 → 关抽屉、附近页切到该切片（不在附近页就跳回去）、刷新「我的信号」，置顶卡片随即出现。
 */
export function ComposeDrawer({
  open,
  openedAt,
  onOpenChange,
  recentPlaceIds,
  fromPost,
}: {
  open: boolean
  /** 打开抽屉的时刻（外壳在点「发起」时记下）：作为首帧基准时间，打开期间再随共享时钟实时推进 */
  openedAt: number
  onOpenChange: (open: boolean) => void
  recentPlaceIds: readonly string[]
  /** 「转成信号」时的帖子（DATA §27.5）：按它预填，发出时带 sourcePostId；普通「发起」为 null */
  fromPost: PostSource | null
}) {
  const { visitorId, location, slice, setSlice, mySignals, addMySignal, endSignal } = useShell()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const mode = useDataMode()
  const localOnly = false
  const originCityName = location.origin?.city?.name
  // 「从哪里发出」也能搜索更多地点（v1.2-3）：api 模式传入粗粒度城市名作排序偏置（不传坐标）
  const searchMore = useMemo(
    () =>
      mode === 'api'
        ? (query: string) => data.searchPlaces(visitorId, query, originCityName ? { city: originCityName } : undefined)
        : undefined,
    [mode, visitorId, originCityName],
  )
  /** 发出成功后关抽屉，焦点交给附近页置顶卡片（而不是掉到 body） */
  const focusPinned = useRef(false)

  // 抽屉关闭时不订阅秒级时钟（code D-1）；打开期间订阅共享时钟，旧信号到期后第 ① 步自动解除「进行中」拦截（M2-2 R-1）
  const clockNow = useNow(open)
  const now = open ? Math.max(openedAt, clockNow) : openedAt
  const live = signalsOf(mySignals).filter((signal) => isLive(signal, now))
  const activeSlices = live.map((signal) => signal.slice)
  // 缺省切片已有进行中信号时换成第一个空闲切片，免得一打开就被拦；满 3 条时才在第 ① 步直接说明上限（design D-1）
  const defaultSlice = activeSlices.includes(slice)
    ? (SLICES.find((item) => !activeSlices.includes(item.key))?.key ?? slice)
    : slice

  const { origin } = location
  const defaultPlace: EmitPlace = emitPlaceOf(origin)
  // 预填只在打开那一刻读（EmitDrawer 渲染期调整），这里按帖子与此刻的原点算好
  const prefill = useMemo<EmitPrefill | null>(() => {
    if (!fromPost) return null
    const plan = planSignalFromPost(fromPost, origin)
    return {
      key: plan.sourcePostId,
      sourceLabel: plan.sourceLabel,
      slice: plan.slice,
      note: plan.note,
      placeLabel: plan.placeLabel,
      place: plan.place,
    }
  }, [fromPost, origin])

  async function locate(): Promise<EmitPlace | { error: string }> {
    const result = await requestLocation()
    if (result.status === 'denied') return { error: '没拿到定位权限，从下面选一个地点吧' }
    if (result.status === 'unavailable') return { error: result.message }
    // 精确坐标只在这里停留一瞬，立即吸附到 200m 网格（DATA §9.2）
    const point = snapToGrid(result.lat, result.lng, GRID_METERS)
    const city = nearestCity(point.lat, point.lng)
    return { point, label: '我现在的位置附近', placeId: null, cityId: city?.id ?? null }
  }

  async function submit(draft: EmitDraft): Promise<EmitFailure | null> {
    const point = snapToGrid(draft.place.point.lat, draft.place.point.lng, GRID_METERS)
    try {
      const signal = await data.emitSignal(visitorId, {
        slice: draft.slice,
        lat: point.lat,
        lng: point.lng,
        placeLabel: draft.placeLabel,
        note: draft.note,
        need: draft.need,
        ttlMinutes: draft.ttlMinutes,
        sourcePostId: draft.sourcePostId,
      })
      addMySignal(signal)
      void persistLocalSession(visitorId)
      // 带引用的信号登记了转换记录：本机保留一份，刷新后「已促成 N 个信号」不丢（DATA §27.2）
      if (draft.sourcePostId) void persistPostConversions(visitorId)
      focusPinned.current = true
      onOpenChange(false)
      setSlice(signal.slice)
      if (pathname !== '/') navigate('/')
      else window.scrollTo({ top: 0 })
      toast.success('信号发出去了，附近的人能看到', { id: 'signal-emitted' })
      return null
    } catch (error) {
      if (!(error instanceof DataError)) return { field: 'form', reason: '没发出去，请稍后重试' }
      return { field: fieldOf(error), reason: error.reason }
    }
  }

  async function endSlice(key: SliceKey) {
    const target = live.find((signal) => signal.slice === key)
    return target ? endSignal(target.id) : true
  }

  return (
    <EmitDrawer
      open={open}
      onOpenChange={onOpenChange}
      defaultSlice={defaultSlice}
      defaultPlace={defaultPlace}
      prefill={prefill}
      activeSlices={activeSlices}
      maxActive={MAX_ACTIVE_SIGNALS}
      recentPlaceIds={recentPlaceIds}
      onLocate={locate}
      onSubmit={submit}
      onEndSlice={endSlice}
      closeFocusTarget={() => {
        if (!focusPinned.current) return null
        focusPinned.current = false
        return document.getElementById(PINNED_TITLE_ID)
      }}
      localOnly={localOnly}
      searchMore={searchMore}
      onSuggestAi={
        mode === 'api' && fromPost
          ? () =>
              suggestSignalFromPost(fromPost.id, 'api', {
                visitorId,
                csrfToken: readCsrfCookie(),
              })
          : undefined
      }
      onManageSignals={() => {
        onOpenChange(false)
        navigate('/me')
      }}
    />
  )
}
