import { signalDraftFromPost, type PostView, type SignalView, type SliceKey } from '@/data'
import { haversineMeters } from '@/lib/haversine'
import { DEFAULT_PLACE } from '@/lib/location'
import { PLACES, findPlace, type Place } from '@/lib/places'
import type { Origin } from '@/app/nearby/useOrigin'
import { isLive } from '@/app/shell/useMySignals'
import { EMIT_PHRASES } from '@/components/emit-phrases'
import { placeToEmitPlace, type EmitPlace } from '@/components/emit-place'
import { sliceMeta } from '@/components/slices'

/** 「转成信号」需要的帖子字段（DATA §27.1 signalDraftFromPost 的入参 + id） */
export type PostSource = Pick<PostView, 'id' | 'title' | 'text' | 'slice' | 'placeId'>

/** 地标上限与发起抽屉一致（DATA §5） */
const PLACE_LABEL_MAX = 30
/** 定位来的原点：这么近的内置地点才拿来当地标（「人民广场附近」），再远就只写城市 */
const LANDMARK_NEAR_METERS = 2000
/** 抽屉里「来自帖子「…」」最多显示几个字 */
const SOURCE_LABEL_MAX = 16

/**
 * 按帖子发信号的预填（DATA §27.5）：切片、一句话来自 signalDraftFromPost；发出位置是帖子附的内置地点，
 * 没有（或找不到）就用转换者当前的发出位置；有效期 30 分钟、缺 1 人由抽屉缺省给。
 * 地标（「约在哪」，必填）数据层没给，界面按发出位置取一个看得懂的地名，见 landmarkOf。
 */
export interface PostSignalPlan {
  sourcePostId: string
  /** 抽屉里「来自帖子「…」」用的短名：标题或首行，截到 16 字；都没有时为空串 */
  sourceLabel: string
  /** null = 帖子没关联切片，抽屉停在第 ① 步 */
  slice: SliceKey | null
  /** signalDraftFromPost 的一句话；'' = 用所选切片的第一条快捷短语（noteOf） */
  note: string
  placeLabel: string
  place: EmitPlace
}

/** 附近页当前原点 → 发起抽屉的缺省发出位置（原点还没定时用默认地标） */
export function emitPlaceOf(origin: Origin | null): EmitPlace {
  return origin
    ? {
        point: origin.point,
        label: origin.label,
        placeId: origin.placeId,
        cityId: origin.city?.id ?? null,
        searched: origin.source === 'search',
      }
    : placeToEmitPlace(DEFAULT_PLACE)
}

function clip(text: string, max: number): string {
  const chars = [...text]
  return chars.length > max ? chars.slice(0, max).join('') : text
}

/** 离网格点最近、且在 LANDMARK_NEAR_METERS 内的内置地点 */
function nearPlace(point: { lat: number; lng: number }): Place | null {
  let best: Place | null = null
  let bestM = LANDMARK_NEAR_METERS
  for (const place of PLACES) {
    const m = haversineMeters(point.lat, point.lng, place.lat, place.lng)
    if (m <= bestM) {
      best = place
      bestM = m
    }
  }
  return best
}

/**
 * 「约在哪」的预填（必填，1–30 字）：帖子附的内置地点 → 它的名字；
 * 否则看发出位置：内置地点 → 名字；搜索到的地点 → 地点名；定位来的 → 2km 内最近的内置地点「xx附近」，再没有就写城市「上海附近」，
 * 都没有写「附近」。只写公开地名，不写门牌，也不写「当前位置」（别人读到会以为是他自己的位置）。
 */
function landmarkOf(postPlace: Place | undefined, origin: Origin | null): string {
  if (postPlace) return clip(postPlace.name, PLACE_LABEL_MAX)
  if (!origin) return clip(DEFAULT_PLACE.name, PLACE_LABEL_MAX)
  if (origin.placeId) {
    const place = findPlace(origin.placeId)
    if (place) return clip(place.name, PLACE_LABEL_MAX)
  }
  if (origin.source === 'search') return clip(origin.label, PLACE_LABEL_MAX)
  const near = nearPlace(origin.point)
  if (near) return clip(`${near.name}附近`, PLACE_LABEL_MAX)
  return origin.city ? `${origin.city.name}附近` : '附近'
}

/** 帖子的短名：标题，没有就正文第一个非空行；去掉连续空白 */
function sourceLabelOf(post: PostSource): string {
  const line = (post.title ?? '').trim() || (post.text.split(/\r\n|\r|\n/).find((item) => item.trim() !== '') ?? '')
  const flat = line.replace(/\s+/g, ' ').trim()
  const chars = [...flat]
  return chars.length > SOURCE_LABEL_MAX ? `${chars.slice(0, SOURCE_LABEL_MAX).join('')}…` : flat
}

export function planSignalFromPost(post: PostSource, origin: Origin | null): PostSignalPlan {
  const draft = signalDraftFromPost(post)
  const postPlace = draft.placeId ? findPlace(draft.placeId) : undefined
  return {
    sourcePostId: post.id,
    sourceLabel: sourceLabelOf(post),
    slice: draft.slice,
    note: draft.note,
    placeLabel: landmarkOf(postPlace, origin),
    place: postPlace ? placeToEmitPlace(postPlace) : emitPlaceOf(origin),
  }
}

/** 一句话：帖子给的，空时用该切片的第一条快捷短语（DATA §27.5） */
export function noteOf(note: string, slice: SliceKey): string {
  return note || (EMIT_PHRASES[slice][0] ?? '')
}

/**
 * 这个切片此刻能不能再发（按「我的信号」现有数据，与发起抽屉第 ① 步同一口径）：能发返回 null，否则返回说明。
 * 只用于提前说明；真正的拦截以数据层为准。
 */
export function sliceGateOf(
  slice: SliceKey,
  mySignals: readonly SignalView[],
  now: number,
  maxActive: number,
): string | null {
  const live = mySignals.filter((signal) => isLive(signal, now))
  if (live.some((signal) => signal.slice === slice))
    return `你已有一条进行中的「${sliceMeta(slice).name}」信号，结束它后再发`
  if (live.length >= maxActive) return `最多同时进行 ${maxActive} 条信号，先结束一条再发`
  return null
}
