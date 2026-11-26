/**
 * V1.1-6 创作者能力契约单测（DATA §38）：editPost 限时编辑、recordPostView 浏览数、meetCount、
 * getMyFootprint 组局足迹、六枚成就与 achievement 系统通知、清理联动、本机持久化校验、site 降级与隐私键名守卫。
 * 内存实现专属（站点降级见末尾）。时间一律用 createMemoryStore 的注入时钟，不依赖本机时区。
 * 注：不可见 / 特殊字符一律写成 \uXXXX 转义。
 */
import { describe, expect, it } from 'vitest'

import {
  ACHIEVEMENT_KEYS,
  DataError,
  FOOTPRINT_RECENT_MAX,
  POST_EDIT_MAX,
  POST_EDIT_WINDOW_MS,
  POST_TEXT_MAX,
  POST_TITLE_MAX,
  POST_VIEW_COUNT_MAX,
  POST_VIEW_DEDUPE_MS,
  SLICES,
  STORED_MEETUPS_MAX,
  STORED_POST_VIEWS_MAX,
  createLocalApi,
  createMemoryStore,
  exportLocalFootprint,
  exportLocalNotifications,
  exportLocalPost,
  exportLocalPostViews,
  restoreLocalFootprint,
  restoreLocalNotifications,
  restoreLocalPostViews,
  restoreLocalPosts,
  store as globalStore,
  type AccountView,
  type AchievementKey,
  type DataStore,
  type FootprintView,
  type MemoryStoreAccounts,
  type MemoryStoreFootprint,
  type MemoryStoreNotifications,
  type MemoryStorePostRecord,
  type MemoryStorePostViews,
  type MemoryStorePrune,
  type NotificationView,
  type SliceKey,
  type StoredMeetup,
  type StoredPost,
  type ViewsContainNoCoordinates,
  type ViewsContainNoRawCredentials,
} from '@/data'
import { newId } from '@/lib/id'
import { CITIES } from '@/lib/places'

const T0 = Date.UTC(2026, 10, 25, 8, 0, 0)
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const ORIGIN = { lat: 31.2304, lng: 121.4737 }

type FullStore = DataStore &
  MemoryStorePrune &
  MemoryStoreAccounts &
  MemoryStoreNotifications &
  MemoryStoreFootprint &
  MemoryStorePostRecord &
  MemoryStorePostViews

const _g1: ViewsContainNoCoordinates = true
const _g2: ViewsContainNoRawCredentials = true
void _g1
void _g2

function makeEnv(startMs = T0) {
  let t = startMs
  const store = createMemoryStore({ now: () => t }) as FullStore
  const advance = (ms: number) => {
    t += ms
  }
  const setNow = (ms: number) => {
    t = ms
  }
  const iso = (ms = t) => new Date(ms).toISOString()
  let n = 0
  let phoneSeq = 0
  const mk = (name?: string) => store.ensureVisitor({ id: `cr${++n}-${newId().slice(0, 6)}`, name, ageConfirmedAt: iso() })
  const post = (author: string, text = '周末想去喝咖啡', extra: Record<string, unknown> = {}) =>
    store.createPost(author, { text, ...extra } as Parameters<FullStore['createPost']>[1])
  const notes = (viewer: string, filter: Parameters<FullStore['listNotifications']>[1] = 'all'): NotificationView[] =>
    store.listNotifications(viewer, filter).items
  const achievementNotes = (viewer: string) => notes(viewer).filter((x) => x.kind === 'achievement')
  const ach = (viewer: string, key: AchievementKey) => store.getMyFootprint(viewer).achievements.find((x) => x.key === key)!

  /** a 发信号、b 响应、a 同意、双方各发一条消息 → 房间 met，写入碰面记录 */
  function meet(aId: string, bId: string, opts: { slice?: SliceKey; sourcePostId?: string | null; collapse?: boolean } = {}) {
    const sig = store.emitSignal(aId, {
      slice: opts.slice ?? 'coffee',
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      placeLabel: '楼下咖啡店',
      note: '一起',
      need: 1,
      ttlMinutes: 30,
      sourcePostId: opts.sourcePostId,
    })
    const resp = store.respond(bId, sig.id)
    const room = store.accept(aId, resp.id)
    store.sendMeetMessage(aId, room.id, '到了吗')
    store.sendMeetMessage(bId, room.id, '刚到门口')
    if (opts.collapse !== false) store.collapseSignal(aId, sig.id)
    return { sig, room }
  }

  /** 演示发起人的演示信号：真实 b 响应，演示方同意并双方发消息 */
  let demoSeq = 0
  function demoMeet(bId: string, opts: { slice?: SliceKey; sourcePostId?: string | null } = {}) {
    const demoId = `demo-cr-${++demoSeq}`
    store.seed({
      visitors: [{ id: demoId, name: `演示${demoSeq}`, isDemo: true, ageConfirmedAt: iso() }],
      signals: [
        {
          id: `demo-sig-cr-${demoSeq}`,
          visitorId: demoId,
          slice: opts.slice ?? 'coffee',
          lat: ORIGIN.lat,
          lng: ORIGIN.lng,
          placeLabel: '演示咖啡店',
          note: '演示',
          need: 1,
          ttlMinutes: 120,
          isDemo: true,
          sourcePostId: opts.sourcePostId ?? null,
        },
      ],
    })
    const resp = store.respond(bId, `demo-sig-cr-${demoSeq}`)
    const room = store.accept(demoId, resp.id)
    store.sendMeetMessage(demoId, room.id, '到啦')
    store.sendMeetMessage(bId, room.id, '来了')
    return { demoId, room }
  }

  function makeBuddies(aId: string, bId: string, opts: { slice?: SliceKey } = {}) {
    const { sig, room } = meet(aId, bId, { ...opts, collapse: false })
    store.wishBuddy(aId, room.id)
    expect(store.wishBuddy(bId, room.id).isBuddy).toBe(true)
    store.collapseSignal(aId, sig.id)
    return room
  }

  function formal(name?: string): AccountView {
    const guest = mk(name)
    const phone = `139${String(1000_0000 + ++phoneSeq).slice(-8)}`
    const sent = store.sendAuthCode({ visitorId: guest.id, provider: 'phone', identifier: phone, purpose: 'upgrade' })
    return store.upgradeGuestAccount(guest.id, { provider: 'phone', identifier: phone, code: sent.demoCode!, nickname: name })
  }

  return { store, advance, setNow, now: () => t, iso, mk, post, notes, achievementNotes, ach, meet, demoMeet, makeBuddies, formal }
}

function errOf(fn: () => unknown): DataError {
  try {
    fn()
  } catch (e) {
    expect(e).toBeInstanceOf(DataError)
    return e as DataError
  }
  throw new Error('预期抛出 DataError')
}

function keysDeep(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => keysDeep(v, out))
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { out.add(k); keysDeep(v, out) }
  return out
}
const COORD_KEYS = ['lat', 'lng', 'latitude', 'longitude', 'lon', 'latGrid', 'lngGrid', 'coords', 'coordinate', 'coordinates', 'origin', 'placeLabel']

describe('1. 常量与类型契约（§38.1）', () => {
  it('常量值与成就枚举', () => {
    expect(POST_EDIT_WINDOW_MS).toBe(DAY)
    expect(POST_EDIT_MAX).toBe(5)
    expect(POST_VIEW_DEDUPE_MS).toBe(DAY)
    expect(STORED_POST_VIEWS_MAX).toBe(500)
    expect(FOOTPRINT_RECENT_MAX).toBe(50)
    expect(STORED_MEETUPS_MAX).toBe(200)
    expect(POST_VIEW_COUNT_MAX).toBe(10_000_000)
    expect(ACHIEVEMENT_KEYS).toEqual(['first-meet', 'first-buddy', 'new-slice', 'month-3', 'month-5', 'post-meet'])
  })

  it('createLocalApi 暴露 editPost / recordPostView / getMyFootprint 且可调用', () => {
    const store = createMemoryStore({ now: () => T0 })
    const api = createLocalApi(store) as unknown as Record<string, unknown>
    for (const k of ['editPost', 'recordPostView', 'getMyFootprint']) expect(typeof api[k]).toBe('function')
  })
})

describe('2. editPost（§38.2）', () => {
  it('未知访客 unauthorized；帖子不存在 not_found；不是对象的补丁 invalid_input', () => {
    const { store, mk, post } = makeEnv()
    const a = mk(), p = post(a.id)
    expect(errOf(() => store.editPost('ghost', p.id, { text: '改' })).code).toBe('unauthorized')
    expect(errOf(() => store.editPost(a.id, 'nope', { text: '改' }))).toMatchObject({ code: 'not_found', reason: '帖子不存在或已删除' })
    expect(errOf(() => store.editPost(a.id, 12 as unknown as string, { text: '改' })).code).toBe('not_found')
    for (const bad of [null, 'x', 42, [], undefined]) {
      expect(errOf(() => store.editPost(a.id, p.id, bad as never)).code, String(bad)).toBe('invalid_input')
    }
  })

  it('非作者 forbidden；演示帖 forbidden；对不可见者（被举报隐藏 / 被拉黑）是 not_found 不泄露存在', () => {
    const { store, mk, post } = makeEnv()
    const a = mk(), other = mk(), p = post(a.id)
    expect(errOf(() => store.editPost(other.id, p.id, { text: '改' }))).toMatchObject({ code: 'forbidden', reason: '只能编辑自己的帖子' })
    store.seed({ visitors: [{ id: 'demo-cr-author', isDemo: true, ageConfirmedAt: new Date(T0).toISOString() }], posts: [{ id: 'demo-cr-post', visitorId: 'demo-cr-author', text: '演示帖', isDemo: true }] })
    expect(errOf(() => store.editPost(other.id, 'demo-cr-post', { text: '改' })).code).toBe('forbidden')
    expect(errOf(() => store.editPost('demo-cr-author', 'demo-cr-post', { text: '改' })).code).toBe('forbidden')
    // 作者拉黑 other 后，other 看不到帖子 → not_found（与不存在同口径）
    store.block(a.id, other.id)
    expect(errOf(() => store.editPost(other.id, p.id, { text: '改' })).code).toBe('not_found')
    // 作者本人仍可编辑
    expect(store.editPost(a.id, p.id, { text: '改了' }).text).toBe('改了')
  })

  it('冷静期（pending_deletion）作者不能编辑；不会泄露为成功', () => {
    const { store, formal, post, advance } = makeEnv()
    const acc = formal('待注销')
    const p = post(acc.id)
    const sent = store.sendAuthCode({ visitorId: acc.id, provider: 'phone', identityId: acc.identities[0]!.id, purpose: 'delete_account' })
    store.requestAccountDeletion(acc.id, { identityId: acc.identities[0]!.id, code: sent.demoCode! })
    advance(MIN)
    const err = errOf(() => store.editPost(acc.id, p.id, { text: '冷静期改' }))
    expect(err).toMatchObject({ code: 'forbidden', reason: '只能编辑自己的帖子' })
  })

  it('24h 窗口：+24h-1ms 仍可编辑，+24h 起 conflict「发布超过 24 小时，不能再编辑」', () => {
    const { store, mk, post, advance } = makeEnv()
    const a = mk(), p = post(a.id)
    advance(POST_EDIT_WINDOW_MS - 1)
    expect(store.editPost(a.id, p.id, { text: '最后一刻' }).text).toBe('最后一刻')
    advance(1)
    expect(errOf(() => store.editPost(a.id, p.id, { text: '太晚了' }))).toMatchObject({
      code: 'conflict',
      reason: '发布超过 24 小时，不能再编辑',
    })
    // 窗口过了，即便内容没变也先报 conflict（校验顺序：窗口先于补丁）
    expect(errOf(() => store.editPost(a.id, p.id, {})).code).toBe('conflict')
  })

  it('最多编辑 5 次：editsLeft 递减，第 5 次后 editableUntil / editsLeft 变 null，第 6 次 conflict「最多编辑 5 次」', () => {
    const { store, mk, post, advance } = makeEnv()
    const a = mk(), p = post(a.id)
    for (let i = 1; i <= POST_EDIT_MAX; i++) {
      advance(MIN)
      const v = store.editPost(a.id, p.id, { text: `第 ${i} 版` })
      expect(v.text).toBe(`第 ${i} 版`)
      if (i < POST_EDIT_MAX) {
        expect(v.editsLeft).toBe(POST_EDIT_MAX - i)
        expect(v.editableUntil).not.toBeNull()
      } else {
        expect(v.editsLeft).toBeNull()
        expect(v.editableUntil).toBeNull()
      }
    }
    expect(errOf(() => store.editPost(a.id, p.id, { text: '第 6 版' }))).toMatchObject({ code: 'conflict', reason: '最多编辑 5 次' })
    expect(store.getPost(a.id, p.id)!.text).toBe('第 5 版')
  })

  it('无变化（空补丁、三键与现值相同）：直接返回当前视图，不计次、不改 editedAt', () => {
    const { store, mk, post, advance } = makeEnv()
    const a = mk(), p = post(a.id, '原文', { title: '原标题', slice: 'coffee' })
    advance(MIN)
    for (const patch of [{}, { text: '原文' }, { title: '原标题' }, { slice: 'coffee' as const }, { title: '原标题', text: '原文', slice: 'coffee' as const }, { text: undefined }]) {
      const v = store.editPost(a.id, p.id, patch)
      expect(v.editedAt, JSON.stringify(patch)).toBeNull()
      expect(v.editsLeft).toBe(POST_EDIT_MAX)
      expect(v.id).toBe(p.id)
    }
    // 规整后相同（首尾空白）也算无变化
    expect(store.editPost(a.id, p.id, { text: '  原文  ' }).editsLeft).toBe(POST_EDIT_MAX)
  })

  it('成功编辑：写入新值、editedAt = 现在、editsLeft 递减；所有人可见 editedAt，只有作者有 editableUntil / editsLeft', () => {
    const { store, mk, post, advance, iso } = makeEnv()
    const a = mk(), other = mk(), p = post(a.id, '原文', { title: '原标题', slice: 'coffee' })
    expect(p.editedAt).toBeNull()
    expect(p.editableUntil).toBe(iso(T0 + POST_EDIT_WINDOW_MS))
    expect(p.editsLeft).toBe(POST_EDIT_MAX)
    advance(10 * MIN)
    const v = store.editPost(a.id, p.id, { title: '新标题', text: '新正文', slice: 'meal' })
    expect(v).toMatchObject({ title: '新标题', text: '新正文', slice: 'meal', editedAt: iso(T0 + 10 * MIN), editsLeft: POST_EDIT_MAX - 1, editableUntil: iso(T0 + POST_EDIT_WINDOW_MS) })
    const seen = store.getPost(other.id, p.id)!
    expect(seen.editedAt).toBe(iso(T0 + 10 * MIN))
    expect(seen.editableUntil).toBeNull()
    expect(seen.editsLeft).toBeNull()
    expect(seen.viewCount).toBeNull()
    // 列表与个人主页同口径
    const inList = store.listPosts(other.id).items.find((x) => x.id === p.id)!
    expect(inList.editableUntil).toBeNull()
    expect(inList.editsLeft).toBeNull()
    expect(store.listUserPosts(other.id, a.id).items[0]!.editedAt).toBe(iso(T0 + 10 * MIN))
  })

  it('title: null 清空标题；slice: null 清空切片；纯文字帖正文可改空但标题与正文都空且无媒体才拒绝', () => {
    const { store, mk, post } = makeEnv()
    const a = mk(), p = post(a.id, '正文', { title: '标题', slice: 'coffee' })
    const v1 = store.editPost(a.id, p.id, { title: null, slice: null })
    expect(v1.title).toBeNull()
    expect(v1.slice).toBeNull()
    expect(v1.text).toBe('正文')
    // 现在只剩正文：把正文改空 → 标题与正文都空 → 拒绝；先给标题再清正文 → 允许（沿用 createPost 口径）
    expect(errOf(() => store.editPost(a.id, p.id, { text: '' })).code).toBe('invalid_input')
    store.editPost(a.id, p.id, { title: '只有标题' })
    expect(store.editPost(a.id, p.id, { text: '' })).toMatchObject({ title: '只有标题', text: '' })
    expect(errOf(() => store.editPost(a.id, p.id, { title: null })).code).toBe('invalid_input')
  })

  it('补丁结构：三键以外的键、类型不对、切片不在枚举 → invalid_input「编辑内容不正确」，不计次', () => {
    const { store, mk, post } = makeEnv()
    const a = mk(), p = post(a.id)
    const bads: unknown[] = [
      { images: [] }, { video: null }, { placeId: 'x' }, { createdAt: new Date().toISOString() }, { foo: 1 },
      { title: 5 }, { title: {} }, { text: null }, { text: 5 }, { text: ['x'] }, { slice: 'bogus' }, { slice: 3 }, { slice: undefined, extra: 1 },
    ]
    for (const bad of bads) {
      expect(errOf(() => store.editPost(a.id, p.id, bad as never)), JSON.stringify(bad)).toMatchObject({ code: 'invalid_input', reason: '编辑内容不正确' })
    }
    expect(store.getPost(a.id, p.id)!.editsLeft).toBe(POST_EDIT_MAX)
  })

  it('校验与敏感词失败不计次、不改内容；敏感词带 field，且只检查本次改动的字段', () => {
    const { store, mk, post } = makeEnv()
    const a = mk(), p = post(a.id, '正常正文', { title: '正常标题' })
    expect(errOf(() => store.editPost(a.id, p.id, { title: '字'.repeat(POST_TITLE_MAX + 1) })).code).toBe('invalid_input')
    expect(errOf(() => store.editPost(a.id, p.id, { title: '😀'.repeat(POST_TITLE_MAX + 1) })).code).toBe('invalid_input')
    expect(errOf(() => store.editPost(a.id, p.id, { text: '字'.repeat(POST_TEXT_MAX + 1) })).code).toBe('invalid_input')
    expect(errOf(() => store.editPost(a.id, p.id, { text: '赌博' }))).toMatchObject({ code: 'invalid_input', field: 'text' })
    expect(errOf(() => store.editPost(a.id, p.id, { title: '赌博' }))).toMatchObject({ code: 'invalid_input', field: 'title' })
    // 零宽字符拆开敏感词也拦得住（与 createPost 同一规整口径）
    expect(errOf(() => store.editPost(a.id, p.id, { text: '赌​博' })).code).toBe('invalid_input')
    const still = store.getPost(a.id, p.id)!
    expect(still).toMatchObject({ title: '正常标题', text: '正常正文', editedAt: null, editsLeft: POST_EDIT_MAX })
    // 边界值可通过：标题 20 字、正文 1000 字
    const ok = store.editPost(a.id, p.id, { title: '字'.repeat(POST_TITLE_MAX), text: '字'.repeat(POST_TEXT_MAX) })
    expect(ok.editsLeft).toBe(POST_EDIT_MAX - 1)
  })

  it('只改三字段：图片、比例、地点、createdAt、同感 / 收藏 / 评论计数与已发信号不动；不产生任何通知', () => {
    const { store, mk, post, notes, advance } = makeEnv()
    const a = mk(), fan = mk(), liker = mk()
    store.followUser(fan.id, a.id)
    const p = post(a.id, '原文', {
      images: [{ ref: '/demo/plaza/coffee-1.webp', width: 960, height: 1280 }],
      slice: 'coffee',
      cityId: CITIES[0]!.id,
    })
    store.setPostLike(liker.id, p.id, true)
    store.setPostFavorite(liker.id, p.id, true)
    store.createComment(liker.id, { postId: p.id, text: '好帖' })
    const sig = store.emitSignal(mk().id, { slice: 'coffee', lat: ORIGIN.lat, lng: ORIGIN.lng, placeLabel: '楼下', note: '一起', need: 1, ttlMinutes: 30, sourcePostId: p.id })
    const before = store.getPost(a.id, p.id)!
    const notesBefore = [a.id, fan.id, liker.id].map((id) => notes(id).length)
    advance(HOUR)
    const after = store.editPost(a.id, p.id, { text: '新文', title: '新题', slice: 'meal' })
    expect(after).toMatchObject({
      images: before.images, aspect: before.aspect, placeId: before.placeId, cityId: before.cityId, createdAt: before.createdAt,
      likeCount: before.likeCount, commentCount: before.commentCount, signalCount: before.signalCount, video: null,
    })
    expect(before.signalCount).toBe(1)
    expect(store.getSignal(a.id, sig.id)?.slice).toBe('coffee') // 已发出的信号不随帖子切片变
    expect([a.id, fan.id, liker.id].map((id) => notes(id).length)).toEqual(notesBefore)
  })

  it('不占发帖频控：发帖到小时上限后编辑照常成功，且编辑不消耗额度', () => {
    const { store, mk, post } = makeEnv()
    const a = mk()
    const posts = Array.from({ length: 10 }, (_, i) => post(a.id, `帖 ${i}`))
    expect(errOf(() => post(a.id, '第 11 帖')).code).toBeDefined()
    expect(store.editPost(a.id, posts[0]!.id, { text: '改' }).text).toBe('改')
    expect(store.editPost(a.id, posts[1]!.id, { text: '改' }).text).toBe('改')
  })

  it('searchPosts 立即按新内容命中：旧关键词不再命中，新关键词命中', () => {
    const { store, mk, post } = makeEnv()
    const a = mk(), viewer = mk(), p = post(a.id, '想找人喝美式', { title: '咖啡局' })
    expect(store.searchPosts(viewer.id, '美式').items.map((x) => x.id)).toEqual([p.id])
    store.editPost(a.id, p.id, { text: '改成找人打羽毛球', title: null })
    expect(store.searchPosts(viewer.id, '美式').items).toEqual([])
    expect(store.searchPosts(viewer.id, '羽毛球').items.map((x) => x.id)).toEqual([p.id])
    expect(store.searchPosts(viewer.id, '咖啡局').items).toEqual([])
  })

  it('editableUntil / editsLeft：窗口外、次数用尽、他人、演示帖一律 null', () => {
    const { store, mk, post, advance } = makeEnv()
    const a = mk(), other = mk(), p = post(a.id)
    expect(store.getPost(other.id, p.id)).toMatchObject({ editableUntil: null, editsLeft: null })
    store.seed({ visitors: [{ id: 'demo-cr-v', isDemo: true, ageConfirmedAt: new Date(T0).toISOString() }], posts: [{ id: 'demo-cr-p', visitorId: 'demo-cr-v', text: '演示', isDemo: true }] })
    expect(store.getPost(other.id, 'demo-cr-p')).toMatchObject({ editableUntil: null, editsLeft: null, editedAt: null })
    advance(POST_EDIT_WINDOW_MS)
    expect(store.getPost(a.id, p.id)).toMatchObject({ editableUntil: null, editsLeft: null })
  })
})

describe('3. recordPostView 与 viewCount（§38.2）', () => {
  it('未知访客 unauthorized；不存在 / 不可见帖子静默返回不抛错', () => {
    const { store, mk, post } = makeEnv()
    const a = mk(), v = mk(), p = post(a.id)
    expect(errOf(() => store.recordPostView('ghost', p.id)).code).toBe('unauthorized')
    expect(() => store.recordPostView(v.id, 'nope')).not.toThrow()
    expect(() => store.recordPostView(v.id, 99 as unknown as string)).not.toThrow()
    store.block(a.id, v.id) // 对 v 不可见
    expect(store.recordPostView(v.id, p.id)).toBeUndefined()
    expect(store.getPost(a.id, p.id)!.viewCount).toBe(0)
  })

  it('作者本人不计；他人计 1 次；同人 24h 内去重，满 24h 再计一次；不同人各计一次', () => {
    const { store, mk, post, advance } = makeEnv()
    const a = mk(), v1 = mk(), v2 = mk(), p = post(a.id)
    store.recordPostView(a.id, p.id)
    expect(store.getPost(a.id, p.id)!.viewCount).toBe(0)
    store.recordPostView(v1.id, p.id)
    store.recordPostView(v1.id, p.id)
    expect(store.getPost(a.id, p.id)!.viewCount).toBe(1)
    advance(POST_VIEW_DEDUPE_MS - 1)
    store.recordPostView(v1.id, p.id)
    expect(store.getPost(a.id, p.id)!.viewCount).toBe(1)
    store.recordPostView(v2.id, p.id)
    expect(store.getPost(a.id, p.id)!.viewCount).toBe(2)
    advance(1)
    store.recordPostView(v1.id, p.id)
    expect(store.getPost(a.id, p.id)!.viewCount).toBe(3)
  })

  it('viewCount 只对作者本人：他人在详情、列表、主页、搜索里都是 null；不产生通知；没有按帖子列出查看者的视图', () => {
    const { store, mk, post, notes } = makeEnv()
    const a = mk(), v = mk(), p = post(a.id, '独特咖啡关键词')
    store.recordPostView(v.id, p.id)
    expect(store.getPost(v.id, p.id)!.viewCount).toBeNull()
    expect(store.listPosts(v.id).items.find((x) => x.id === p.id)!.viewCount).toBeNull()
    expect(store.listUserPosts(v.id, a.id).items[0]!.viewCount).toBeNull()
    expect(store.searchPosts(v.id, '独特咖啡关键词').items[0]!.viewCount).toBeNull()
    expect(store.getPost(a.id, p.id)!.viewCount).toBe(1)
    expect(store.listUserPosts(a.id, a.id).items[0]!.viewCount).toBe(1)
    expect(notes(a.id)).toEqual([])
    // 作者视图里看不到任何查看者 id
    expect(JSON.stringify(store.getPost(a.id, p.id))).not.toContain(v.id)
  })

  it('演示帖：预置浏览数 + 真实浏览（对演示作者视角），真实访客看到 null；meetCount 预置值所有人可见', () => {
    const { store, mk } = makeEnv()
    const v1 = mk(), v2 = mk()
    store.seed({
      visitors: [{ id: 'demo-cr-a', isDemo: true, ageConfirmedAt: new Date(T0).toISOString() }],
      posts: [{ id: 'demo-cr-pv', visitorId: 'demo-cr-a', text: '演示帖', isDemo: true, viewCount: 120, meetCount: 2 }],
    })
    store.recordPostView(v1.id, 'demo-cr-pv')
    store.recordPostView(v2.id, 'demo-cr-pv')
    expect(store.getPost('demo-cr-a', 'demo-cr-pv')!.viewCount).toBe(122)
    expect(store.getPost(v1.id, 'demo-cr-pv')).toMatchObject({ viewCount: null, meetCount: 2 })
  })

  it('浏览数上限 POST_VIEW_COUNT_MAX 不溢出', () => {
    const { store, mk } = makeEnv()
    const v = mk()
    store.seed({
      visitors: [{ id: 'demo-cr-b', isDemo: true, ageConfirmedAt: new Date(T0).toISOString() }],
      posts: [{ id: 'demo-cr-pmax', visitorId: 'demo-cr-b', text: '爆款', isDemo: true, viewCount: POST_VIEW_COUNT_MAX }],
    })
    store.recordPostView(v.id, 'demo-cr-pmax')
    expect(store.getPost('demo-cr-b', 'demo-cr-pmax')!.viewCount).toBe(POST_VIEW_COUNT_MAX)
  })

  it('浏览去重记录超过 STORED_POST_VIEWS_MAX 时淘汰最旧，不无限增长', () => {
    const { store, mk, post, advance } = makeEnv()
    const a = mk(), v = mk()
    const total = STORED_POST_VIEWS_MAX + 5
    // 直接预置帖子避免发帖频控
    store.seed({ posts: Array.from({ length: total }, (_, i) => ({ id: `cr-vp-${i}`, visitorId: a.id, text: `帖 ${i}` })) })
    for (let i = 0; i < total; i++) {
      store.recordPostView(v.id, `cr-vp-${i}`)
      advance(1)
    }
    const kept = store.exportPostViews(v.id)
    expect(kept).toHaveLength(STORED_POST_VIEWS_MAX)
    expect(kept.some((r) => r.postId === 'cr-vp-0')).toBe(false)
    expect(kept.some((r) => r.postId === `cr-vp-${total - 1}`)).toBe(true)
    void post
  })
})

describe('4. meetCount（§38.1）', () => {
  it('只计真实碰面：转出信号被响应但没 met 不计；met 后 +1；同一房间继续聊不重复计；对所有人可见', () => {
    const { store, mk, post } = makeEnv()
    const author = mk(), x = mk(), y = mk(), viewer = mk()
    const p = post(author.id, '想喝咖啡', { slice: 'coffee' })
    expect(store.getPost(viewer.id, p.id)!.meetCount).toBe(0)
    const sig = store.emitSignal(x.id, { slice: 'coffee', lat: ORIGIN.lat, lng: ORIGIN.lng, placeLabel: '楼下', note: '一起', need: 1, ttlMinutes: 30, sourcePostId: p.id })
    const resp = store.respond(y.id, sig.id)
    const room = store.accept(x.id, resp.id)
    store.sendMeetMessage(x.id, room.id, '一条')
    expect(store.getPost(viewer.id, p.id)!.meetCount).toBe(0) // 只有一方发言，还没 met
    store.sendMeetMessage(y.id, room.id, '二条')
    expect(store.getPost(viewer.id, p.id)!.meetCount).toBe(1)
    store.sendMeetMessage(x.id, room.id, '三条')
    store.sendMeetMessage(y.id, room.id, '四条')
    expect(store.getPost(viewer.id, p.id)!.meetCount).toBe(1)
    expect(store.getPost(author.id, p.id)!.meetCount).toBe(1)
    expect(store.listPosts(viewer.id).items.find((i) => i.id === p.id)!.meetCount).toBe(1)
  })

  it('信号结束 / 过期后仍计；不同房间累加', () => {
    const { store, mk, post, meet, advance } = makeEnv()
    const author = mk(), x = mk(), y = mk(), z = mk()
    const p = post(author.id, '想喝咖啡', { slice: 'coffee' })
    meet(x.id, y.id, { sourcePostId: p.id }) // meet 内已 collapse
    advance(3 * HOUR) // 过期
    expect(store.getPost(author.id, p.id)!.meetCount).toBe(1)
    meet(x.id, z.id, { sourcePostId: p.id })
    expect(store.getPost(author.id, p.id)!.meetCount).toBe(2)
  })

  it('演示信号 / 演示访客参与的碰面不计入真实帖子的 meetCount，也不解锁 post-meet', () => {
    const { store, mk, post, demoMeet, ach } = makeEnv()
    const author = mk(), y = mk()
    const p = post(author.id, '想喝咖啡', { slice: 'coffee' })
    demoMeet(y.id, { sourcePostId: p.id })
    expect(store.getPost(author.id, p.id)!.meetCount).toBe(0)
    expect(ach(author.id, 'post-meet').unlockedAt).toBeNull()
  })

  it('演示帖：预置值 + 经该帖转出的真实碰面', () => {
    const { store, mk, meet } = makeEnv()
    const x = mk(), y = mk()
    store.seed({
      visitors: [{ id: 'demo-cr-c', isDemo: true, ageConfirmedAt: new Date(T0).toISOString() }],
      posts: [{ id: 'demo-cr-pm', visitorId: 'demo-cr-c', text: '演示帖', isDemo: true, meetCount: 2, slice: 'coffee' }],
    })
    expect(store.getPost(x.id, 'demo-cr-pm')!.meetCount).toBe(2)
    meet(x.id, y.id, { sourcePostId: 'demo-cr-pm' })
    expect(store.getPost(x.id, 'demo-cr-pm')!.meetCount).toBe(3)
    expect(store.getMyFootprint(x.id).achievements.find((a) => a.key === 'post-meet')!.unlockedAt).toBeNull() // 作者是演示访客
  })

  it('删帖后不再计入任何 meetCount；碰面记录与足迹统计、已解锁成就保留', () => {
    const { store, mk, post, meet, ach } = makeEnv()
    const author = mk(), x = mk(), y = mk()
    const p = post(author.id, '想喝咖啡', { slice: 'coffee' })
    meet(x.id, y.id, { sourcePostId: p.id })
    expect(store.getPost(author.id, p.id)!.meetCount).toBe(1)
    expect(ach(author.id, 'post-meet').unlockedAt).not.toBeNull()
    store.deletePost(author.id, p.id)
    expect(store.getPost(author.id, p.id)).toBeNull()
    expect(store.getMyFootprint(x.id).totalMeets).toBe(1)
    expect(ach(author.id, 'post-meet').unlockedAt).not.toBeNull()
  })
})

describe('5. getMyFootprint（§38.2）', () => {
  it('未知访客 unauthorized；新访客：全 0、空列表、6 枚成就按 ACHIEVEMENT_KEYS 顺序且都未解锁', () => {
    const { store, mk } = makeEnv()
    expect(errOf(() => store.getMyFootprint('ghost')).code).toBe('unauthorized')
    const a = mk()
    const f = store.getMyFootprint(a.id)
    expect(f).toMatchObject({ totalMeets: 0, monthMeets: 0, slices: [], buddyCount: 0, recent: [] })
    expect(f.achievements.map((x) => x.key)).toEqual([...ACHIEVEMENT_KEYS])
    expect(f.achievements.every((x) => x.unlockedAt === null && x.isDemo === false)).toBe(true)
    expect(Object.keys(f).sort()).toEqual(['achievements', 'buddyCount', 'monthMeets', 'recent', 'slices', 'totalMeets'])
  })

  it('统计：累计、本月、切片按 SLICE 预设顺序去重、搭子数；对方视角对称', () => {
    const { store, mk, meet, makeBuddies } = makeEnv()
    const me = mk('我'), b = mk('乙'), c = mk('丙'), d = mk('丁')
    meet(me.id, b.id, { slice: 'meal' })
    meet(me.id, c.id, { slice: 'fresh-air' })
    makeBuddies(me.id, d.id, { slice: 'meal' })
    const f = store.getMyFootprint(me.id)
    expect(f.totalMeets).toBe(3)
    expect(f.monthMeets).toBe(3)
    expect(f.slices).toEqual(['fresh-air', 'meal']) // 预设顺序：fresh-air 在 meal 前，与碰面先后无关
    expect(f.slices).toEqual(SLICES.map((s) => s.key).filter((k) => f.slices.includes(k)))
    expect(f.buddyCount).toBe(1)
    expect(store.getMyFootprint(b.id)).toMatchObject({ totalMeets: 1, slices: ['meal'], buddyCount: 0 })
    expect(store.getMyFootprint(d.id)).toMatchObject({ totalMeets: 1, buddyCount: 1 })
  })

  it('recent：metAt DESC、同刻 id ASC；FootprintItem 只有 6 键；peer 为 VisitorPublic；isBuddy 与 listBuddies 一致', () => {
    const { store, mk, meet, advance, makeBuddies } = makeEnv()
    const me = mk('我'), b = mk('乙'), c = mk('丙'), d = mk('丁')
    const r1 = meet(me.id, b.id).room
    advance(MIN)
    const r2 = makeBuddies(me.id, c.id)
    advance(MIN)
    // 同一毫秒两次
    const r3 = meet(me.id, d.id).room
    const r4 = meet(d.id, me.id, { slice: 'meal' }).room
    const recent = store.getMyFootprint(me.id).recent
    expect(recent).toHaveLength(4)
    for (let i = 1; i < recent.length; i++) {
      const p = recent[i - 1]!, q = recent[i]!
      expect(p.metAt > q.metAt || (p.metAt === q.metAt && p.id < q.id), `${p.id} ${q.id}`).toBe(true)
    }
    expect(recent.map((x) => x.id).sort()).toEqual([r1.id, r2.id, r3.id, r4.id].sort())
    for (const item of recent) expect(Object.keys(item).sort()).toEqual(['id', 'isBuddy', 'isDemo', 'metAt', 'peer', 'slice'])
    const withC = recent.find((x) => x.id === r2.id)!
    expect(withC.peer).toMatchObject({ id: c.id, name: '丙', isDemo: false })
    expect(withC.isBuddy).toBe(true)
    expect(recent.find((x) => x.id === r1.id)!.isBuddy).toBe(false)
    expect(withC.metAt).toBe(new Date(T0 + MIN).toISOString())
  })

  it('recent 最多 FOOTPRINT_RECENT_MAX 条，但统计覆盖全部', () => {
    const { store, mk, iso } = makeEnv()
    const me = mk(), peer = mk()
    const total = FOOTPRINT_RECENT_MAX + 7
    const meetups: StoredMeetup[] = Array.from({ length: total }, (_, i) => ({
      id: `cr-room-${String(i).padStart(3, '0')}`, signalId: `cr-sig-${i}`, slice: 'coffee', initiatorId: me.id, responderId: peer.id,
      sourcePostId: null, metAt: iso(T0 - i * MIN),
    }))
    expect(store.importFootprint(me.id, { meetups, achievements: [] })).toBe(total)
    const f = store.getMyFootprint(me.id)
    expect(f.recent).toHaveLength(FOOTPRINT_RECENT_MAX)
    expect(f.totalMeets).toBe(total)
    expect(f.recent[0]!.id).toBe('cr-room-000')
    expect(f.recent[FOOTPRINT_RECENT_MAX - 1]!.id).toBe(`cr-room-${String(FOOTPRINT_RECENT_MAX - 1).padStart(3, '0')}`)
  })

  it('UTC+8 自然月边界：北京时间 12 月 1 日 00:00 起是新月（UTC 11-30 16:00），monthMeets 按 UTC+8 算', () => {
    const { store, mk, meet, setNow } = makeEnv()
    const me = mk(), b = mk()
    setNow(Date.UTC(2026, 10, 30, 15, 59, 59)) // 北京 11-30 23:59:59
    meet(me.id, b.id)
    expect(store.getMyFootprint(me.id).monthMeets).toBe(1)
    setNow(Date.UTC(2026, 10, 30, 16, 0, 0)) // 北京 12-01 00:00:00
    const f = store.getMyFootprint(me.id)
    expect(f.monthMeets).toBe(0)
    expect(f.totalMeets).toBe(1)
    meet(me.id, b.id)
    expect(store.getMyFootprint(me.id).monthMeets).toBe(1)
    // 同样的边界在 UTC+8 年末：12-31 16:00Z → 次年 1-1 北京 00:00
    setNow(Date.UTC(2026, 11, 31, 15, 59, 59))
    expect(store.getMyFootprint(me.id).monthMeets).toBe(1) // 仍是 12 月：那次碰面在 12-01 00:00 北京
    setNow(Date.UTC(2026, 11, 31, 16, 0, 0))
    expect(store.getMyFootprint(me.id).monthMeets).toBe(0)
  })

  it('peer 在对方冷静期（pending_deletion）为 null，统计仍在；对方恢复后 peer 回来', () => {
    const { store, mk, formal, setNow, advance } = makeEnv()
    const me = mk(), peerAcc = formal('对方')
    // 对方是正式账号：用 meet 前先让 me 先发信号
    const sig = store.emitSignal(me.id, { slice: 'coffee', lat: ORIGIN.lat, lng: ORIGIN.lng, placeLabel: '楼下', note: '一起', need: 1, ttlMinutes: 30 })
    const resp = store.respond(peerAcc.id, sig.id)
    const room = store.accept(me.id, resp.id)
    store.sendMeetMessage(me.id, room.id, '到了')
    store.sendMeetMessage(peerAcc.id, room.id, '来了')
    expect(store.getMyFootprint(me.id).recent[0]!.peer?.id).toBe(peerAcc.id)
    advance(MIN)
    const sent = store.sendAuthCode({ visitorId: peerAcc.id, provider: 'phone', identityId: peerAcc.identities[0]!.id, purpose: 'delete_account' })
    store.requestAccountDeletion(peerAcc.id, { identityId: peerAcc.identities[0]!.id, code: sent.demoCode! })
    const f = store.getMyFootprint(me.id)
    expect(f.recent[0]!.peer).toBeNull()
    expect(f.totalMeets).toBe(1)
    void setNow
  })

  it('本人只能看自己：参数是本人 id，别人的碰面不会出现在我的足迹里', () => {
    const { store, mk, meet } = makeEnv()
    const a = mk(), b = mk(), c = mk()
    meet(a.id, b.id)
    expect(store.getMyFootprint(c.id)).toMatchObject({ totalMeets: 0, recent: [] })
    expect(store.getMyFootprint.length).toBe(1)
  })
})

describe('6. 六枚成就（§38.2）', () => {
  it('first-meet：首次 met 解锁，双方都解锁；只有一方发言不解锁；只解锁一次', () => {
    const { store, mk, ach, meet, advance, iso } = makeEnv()
    const a = mk(), b = mk(), c = mk()
    const sig = store.emitSignal(a.id, { slice: 'coffee', lat: ORIGIN.lat, lng: ORIGIN.lng, placeLabel: '楼下', note: '一起', need: 1, ttlMinutes: 30 })
    const room = store.accept(a.id, store.respond(b.id, sig.id).id)
    store.sendMeetMessage(a.id, room.id, '一条')
    expect(ach(a.id, 'first-meet').unlockedAt).toBeNull()
    store.sendMeetMessage(b.id, room.id, '二条')
    expect(ach(a.id, 'first-meet')).toEqual({ key: 'first-meet', unlockedAt: iso(T0), isDemo: false })
    expect(ach(b.id, 'first-meet').unlockedAt).toBe(iso(T0))
    store.collapseSignal(a.id, sig.id)
    advance(HOUR)
    meet(a.id, c.id)
    expect(ach(a.id, 'first-meet').unlockedAt).toBe(iso(T0)) // 不被刷新
  })

  it('first-buddy：搭子成立解锁；单方许愿不解锁', () => {
    const { store, mk, meet, ach } = makeEnv()
    const a = mk(), b = mk(), c = mk()
    const { room } = meet(a.id, b.id)
    store.wishBuddy(a.id, room.id)
    expect(ach(a.id, 'first-buddy').unlockedAt).toBeNull()
    store.wishBuddy(b.id, room.id)
    expect(ach(a.id, 'first-buddy').unlockedAt).not.toBeNull()
    expect(ach(b.id, 'first-buddy').unlockedAt).not.toBeNull()
    expect(ach(a.id, 'first-buddy').isDemo).toBe(false)
    void c
  })

  it('new-slice：碰面过的不同切片数首次到 2 才解锁（同切片多次不解锁）', () => {
    const { store, mk, meet, ach } = makeEnv()
    const a = mk(), b = mk(), c = mk()
    meet(a.id, b.id, { slice: 'coffee' })
    meet(a.id, c.id, { slice: 'coffee' })
    expect(ach(a.id, 'new-slice').unlockedAt).toBeNull()
    meet(a.id, b.id, { slice: 'gaming' })
    expect(ach(a.id, 'new-slice').unlockedAt).not.toBeNull()
    expect(store.getMyFootprint(a.id).slices).toEqual(['coffee', 'gaming'])
    expect(ach(c.id, 'new-slice').unlockedAt).toBeNull()
  })

  it('month-3 / month-5：单个 UTC+8 自然月内第 3 / 第 5 次组局解锁；跨月不累计（UTC 与 UTC+8 的差异在边界处体现）', () => {
    const { mk, meet, ach, setNow, advance } = makeEnv()
    const me = mk(), b = mk()
    // 11 月：只有 2 次（含 UTC+8 11-30 23:59），12 月 1 日北京 00:00（UTC 11-30 16:00）第 3 次不应算 11 月
    setNow(Date.UTC(2026, 10, 30, 15, 0, 0))
    meet(me.id, b.id)
    setNow(Date.UTC(2026, 10, 30, 15, 59, 0))
    meet(me.id, b.id)
    setNow(Date.UTC(2026, 10, 30, 16, 0, 0)) // 北京 12-01：新月
    meet(me.id, b.id)
    expect(ach(me.id, 'month-3').unlockedAt).toBeNull()
    advance(HOUR)
    meet(me.id, b.id)
    expect(ach(me.id, 'month-3').unlockedAt).toBeNull() // 12 月才 2 次
    advance(HOUR)
    meet(me.id, b.id)
    expect(ach(me.id, 'month-3').unlockedAt).toBe(new Date(Date.UTC(2026, 10, 30, 18, 0, 0)).toISOString())
    expect(ach(me.id, 'month-5').unlockedAt).toBeNull()
    advance(HOUR)
    meet(me.id, b.id)
    expect(ach(me.id, 'month-5').unlockedAt).toBeNull()
    advance(HOUR)
    meet(me.id, b.id)
    expect(ach(me.id, 'month-5').unlockedAt).not.toBeNull()
  })

  it('month-3 的 UTC+8 起点：UTC 10-31 16:00 已是北京 11 月 1 日，与 11 月的两次合计 3 次', () => {
    const { mk, meet, ach, setNow } = makeEnv()
    const me = mk(), b = mk()
    setNow(Date.UTC(2026, 9, 31, 15, 59, 0)) // 北京 10-31 23:59：10 月
    meet(me.id, b.id)
    setNow(Date.UTC(2026, 9, 31, 16, 0, 0)) // 北京 11-01 00:00
    meet(me.id, b.id)
    setNow(Date.UTC(2026, 10, 10, 0, 0, 0))
    meet(me.id, b.id)
    expect(ach(me.id, 'month-3').unlockedAt).toBeNull() // 11 月只有 2 次
    setNow(Date.UTC(2026, 10, 20, 0, 0, 0))
    meet(me.id, b.id)
    expect(ach(me.id, 'month-3').unlockedAt).not.toBeNull()
  })

  it('post-meet：我的帖子经他人转出的信号促成真实碰面时解锁（作者不在房间也解锁）；作者是碰面一方同样解锁', () => {
    const { store, mk, post, meet, ach } = makeEnv()
    const author = mk(), x = mk(), y = mk(), z = mk()
    const p = post(author.id, '想喝咖啡', { slice: 'coffee' })
    meet(x.id, y.id, { sourcePostId: p.id })
    expect(ach(author.id, 'post-meet').unlockedAt).not.toBeNull()
    expect(ach(x.id, 'post-meet').unlockedAt).toBeNull()
    const p2 = post(z.id, '又一帖', { slice: 'coffee' })
    meet(z.id, y.id, { sourcePostId: p2.id })
    expect(ach(z.id, 'post-meet').unlockedAt).not.toBeNull()
    void store
  })

  it('真实成就一经解锁永不撤销：拉黑 / 解除搭子 / 删帖之后仍在，足迹统计则按现存碰面记录下降', () => {
    const { store, mk, post, meet, makeBuddies, ach } = makeEnv()
    const author = mk(), a = mk(), b = mk()
    const p = post(author.id, '想喝咖啡', { slice: 'coffee' })
    makeBuddies(a.id, b.id)
    meet(a.id, b.id, { slice: 'meal', sourcePostId: p.id })
    for (const k of ['first-meet', 'first-buddy', 'new-slice'] as const) expect(ach(a.id, k).unlockedAt, k).not.toBeNull()
    const snapshot = store.getMyFootprint(a.id).achievements
    store.removeBuddy(a.id, b.id)
    store.deletePost(author.id, p.id)
    store.block(a.id, b.id)
    expect(store.getMyFootprint(a.id).achievements).toEqual(snapshot)
    expect(store.getMyFootprint(b.id).achievements.filter((x) => x.unlockedAt !== null).length).toBeGreaterThan(0)
    expect(store.getMyFootprint(a.id)).toMatchObject({ totalMeets: 0, slices: [], buddyCount: 0, recent: [] })
    expect(ach(author.id, 'post-meet').unlockedAt).not.toBeNull()
  })

  it('演示碰面：计入足迹与统计，解锁带 isDemo 的演示成就；不解锁 post-meet；演示成就不进导出', () => {
    const { store, mk, demoMeet, ach, iso } = makeEnv()
    const a = mk()
    demoMeet(a.id)
    const f = store.getMyFootprint(a.id)
    expect(f.totalMeets).toBe(1)
    expect(f.recent[0]).toMatchObject({ isDemo: true, slice: 'coffee' })
    expect(f.recent[0]!.peer).toMatchObject({ isDemo: true })
    expect(ach(a.id, 'first-meet')).toEqual({ key: 'first-meet', unlockedAt: iso(T0), isDemo: true })
    expect(store.exportFootprint(a.id)).toEqual({ meetups: [], achievements: [] })
    expect(store.exportNotifications(a.id).items.filter((x) => x.kind === 'achievement')).toEqual([])
  })

  it('演示成就被真实成就取代：同 key 通知只留一条真实的，isDemo 变 false；真实成就不会被后来的演示降级', () => {
    const { store, mk, demoMeet, meet, ach, achievementNotes, advance } = makeEnv()
    const a = mk(), b = mk()
    demoMeet(a.id)
    expect(achievementNotes(a.id).filter((x) => x.achievement === 'first-meet')).toHaveLength(1)
    expect(achievementNotes(a.id).find((x) => x.achievement === 'first-meet')!.isDemo).toBe(true)
    advance(HOUR)
    meet(a.id, b.id)
    expect(ach(a.id, 'first-meet')).toMatchObject({ isDemo: false })
    const notes = achievementNotes(a.id).filter((x) => x.achievement === 'first-meet')
    expect(notes).toHaveLength(1)
    expect(notes[0]!.isDemo).toBe(false)
    expect(store.exportNotifications(a.id).items.filter((x) => x.kind === 'achievement' && x.achievement === 'first-meet')).toHaveLength(1)
    advance(HOUR)
    demoMeet(a.id)
    expect(ach(a.id, 'first-meet').isDemo).toBe(false)
    expect(achievementNotes(a.id).filter((x) => x.achievement === 'first-meet')).toHaveLength(1)
  })

  it('演示搭子：只解锁演示的 first-buddy；演示访客自己不收成就通知也不被评估', () => {
    const { store, mk, demoMeet, ach, notes } = makeEnv()
    const a = mk()
    const { demoId, room } = demoMeet(a.id)
    store.wishBuddy(a.id, room.id)
    store.wishBuddy(demoId, room.id)
    expect(ach(a.id, 'first-buddy')).toMatchObject({ isDemo: true })
    expect(store.getMyFootprint(a.id).buddyCount).toBe(1)
    expect(notes(demoId)).toEqual([])
  })
})

describe('7. achievement 系统通知（§38.3）', () => {
  it('解锁即写一条未读 achievement 通知：actors 空、actorCount 0、post 与其余引用 null、achievement 为 key；同 key 终生一条', () => {
    const { store, mk, meet, achievementNotes, ach } = makeEnv()
    const a = mk(), b = mk(), c = mk()
    expect(store.getNotificationUnread(a.id).system).toBe(0)
    meet(a.id, b.id)
    meet(a.id, c.id)
    const list = achievementNotes(a.id)
    expect(list.map((x) => x.achievement)).toEqual(['first-meet'])
    const n = list[0]!
    expect(n).toMatchObject({ kind: 'achievement', actors: [], actorCount: 0, post: null, comment: null, replyTarget: null, signal: null, relation: null, isDemo: false, read: false, muted: false })
    expect(ach(a.id, 'first-meet').unlockedAt).not.toBeNull()
    expect(store.getNotificationUnread(a.id).system).toBe(1)
  })

  it('post-meet 通知也不带帖子；通知行文字段里没有促成者的 id', () => {
    const { store, mk, post, meet, achievementNotes } = makeEnv()
    const author = mk(), x = mk(), y = mk()
    const p = post(author.id, '想喝咖啡', { slice: 'coffee' })
    meet(x.id, y.id, { sourcePostId: p.id })
    const n = achievementNotes(author.id).find((i) => i.achievement === 'post-meet')!
    expect(n.post).toBeNull()
    expect(n.actors).toEqual([])
    const json = JSON.stringify(n)
    expect(json).not.toContain(x.id)
    expect(json).not.toContain(y.id)
    expect(store.getNotificationUnread(author.id).system).toBe(1)
  })

  it('system 筛选只含成就；「全部」也含成就；未读分组 system 计数且 total 为五组之和；markNotificationsRead system 只清系统', () => {
    const { store, mk, meet, post, notes } = makeEnv()
    const me = mk(), b = mk(), fan = mk()
    store.followUser(fan.id, me.id)
    post(me.id)
    meet(me.id, b.id)
    expect(notes(me.id, 'system').map((x) => x.kind)).toEqual(['achievement'])
    expect(notes(me.id, 'all').map((x) => x.kind).sort()).toEqual(['achievement', 'follow'])
    expect(notes(me.id, 'follows').map((x) => x.kind)).toEqual(['follow'])
    const u = store.getNotificationUnread(me.id)
    expect(u).toEqual({ total: 2, comments: 0, reactions: 0, follows: 1, conversions: 0, system: 1 })
    expect(u.total).toBe(u.comments + u.reactions + u.follows + u.conversions + u.system)
    const after = store.markNotificationsRead(me.id, 'system')
    expect(after).toEqual({ total: 1, comments: 0, reactions: 0, follows: 1, conversions: 0, system: 0 })
    expect(notes(me.id, 'follows')[0]!.read).toBe(false)
  })

  it('免打扰 system：未读为 0 但列表照常出现且 muted=true；默认 system=false；setNotificationSettings 接受 system', () => {
    const { store, mk, meet, notes } = makeEnv()
    const me = mk(), b = mk()
    expect(store.getNotificationSettings(me.id)).toEqual({ comments: false, reactions: false, follows: false, conversions: false, system: false })
    meet(me.id, b.id)
    expect(store.setNotificationSettings(me.id, { system: true }).system).toBe(true)
    expect(store.getNotificationUnread(me.id)).toMatchObject({ system: 0, total: 0 })
    const list = notes(me.id, 'system')
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ muted: true, read: false })
    store.setNotificationSettings(me.id, { system: false })
    expect(store.getNotificationUnread(me.id).system).toBe(1)
    expect(errOf(() => store.setNotificationSettings(me.id, { system: 'yes' } as never)).code).toBe('invalid_input')
  })

  it('成就通知恒可见：不依赖任何帖子、人、信号（对方拉黑、帖子删除、信号结束后仍在）', () => {
    const { store, mk, post, meet, achievementNotes } = makeEnv()
    const author = mk(), x = mk(), y = mk()
    const p = post(author.id, '想喝咖啡', { slice: 'coffee' })
    meet(x.id, y.id, { sourcePostId: p.id })
    store.deletePost(author.id, p.id)
    store.block(x.id, y.id)
    store.block(author.id, x.id)
    expect(achievementNotes(author.id).map((n) => n.achievement)).toEqual(['post-meet'])
    expect(achievementNotes(x.id).map((n) => n.achievement)).toEqual(['first-meet'])
  })

  it('演示成就通知：演示访客不收；演示通知不导出；prune 后消失', () => {
    const { store, mk, demoMeet, achievementNotes } = makeEnv()
    const a = mk()
    const { demoId } = demoMeet(a.id)
    expect(achievementNotes(a.id)).toHaveLength(1)
    expect(achievementNotes(a.id)[0]!.isDemo).toBe(true)
    expect(store.exportNotifications(a.id).items).toEqual([])
    store.prune({ visitorIds: [demoId], signalIds: ['demo-sig-cr-1'] })
    expect(achievementNotes(a.id)).toEqual([])
    expect(store.getMyFootprint(a.id)).toMatchObject({ totalMeets: 0, recent: [] })
    expect(store.getMyFootprint(a.id).achievements.every((x) => x.unlockedAt === null)).toBe(true)
  })

  it('prune 只清演示成就：真实成就、真实碰面保留（即使同 key 另有演示）', () => {
    const { store, mk, meet, demoMeet, ach, achievementNotes, advance } = makeEnv()
    const a = mk(), b = mk()
    meet(a.id, b.id)
    advance(MIN)
    const { demoId } = demoMeet(a.id, { slice: 'gaming' }) // 演示碰面：只会给 new-slice 解锁演示成就
    expect(ach(a.id, 'new-slice').isDemo).toBe(true)
    store.prune({ visitorIds: [demoId], signalIds: ['demo-sig-cr-1'] })
    expect(ach(a.id, 'new-slice').unlockedAt).toBeNull()
    expect(ach(a.id, 'first-meet')).toMatchObject({ isDemo: false })
    expect(store.getMyFootprint(a.id).totalMeets).toBe(1)
    expect(achievementNotes(a.id).map((n) => n.achievement)).toEqual(['first-meet'])
  })

  it('本机持久化：exportLocalNotifications 带 achievement key；旧 settings 缺 system 键补 false；非法 key / 非空 actorIds 的成就通知丢弃', () => {
    const rid = globalStore.ensureVisitor({ id: `cr-n-${newId()}`, ageConfirmedAt: new Date().toISOString() }).id
    const now = new Date().toISOString()
    const base = { actorIds: [], postId: null, commentId: null, replyTargetId: null, signalId: null, read: false, createdAt: now, updatedAt: now }
    const good = { id: newId(), kind: 'achievement', achievement: 'first-meet', ...base }
    const raw = {
      items: [
        good,
        { id: newId(), kind: 'achievement', achievement: 'bogus', ...base },
        { id: newId(), kind: 'achievement', achievement: null, ...base },
        { id: newId(), kind: 'achievement', ...base },
        { id: newId(), kind: 'achievement', achievement: 'month-3', ...base, actorIds: ['someone'] },
        { id: newId(), kind: 'achievement', achievement: 'month-3', ...base, postId: 'p1' },
        { id: newId(), kind: 'follow', achievement: 'first-meet', ...base, actorIds: ['someone'] },
      ],
      settings: { comments: true, reactions: false, follows: false, conversions: false }, // 旧版缺 system
    }
    expect(restoreLocalNotifications(rid, raw)).toBe(true)
    const out = exportLocalNotifications(rid)
    expect(out.items.map((x) => x.id)).toEqual([good.id])
    expect(out.items[0]).toMatchObject({ kind: 'achievement', achievement: 'first-meet', actorIds: [] })
    expect(out.settings).toEqual({ comments: true, reactions: false, follows: false, conversions: false, system: false })
    expect(globalStore.getNotificationUnread(rid).system).toBe(1)
    // 旧记录没有 achievement 字段的普通通知视图里 achievement 为 null
    const oldFollow = { id: newId(), kind: 'follow', actorIds: [rid.replace('cr-n', 'cr-m')], postId: null, commentId: null, replyTargetId: null, signalId: null, read: false, createdAt: now, updatedAt: now }
    const rid2 = globalStore.ensureVisitor({ id: `cr-n2-${newId()}`, ageConfirmedAt: now }).id
    restoreLocalNotifications(rid2, { items: [{ ...oldFollow, actorIds: [rid] }], settings: {} })
    const view = globalStore.listNotifications(rid2, 'all').items
    expect(view.every((x) => x.achievement === null)).toBe(true)
  })

  it('成就通知导出后再导入：同 key 幂等，不重复（真实通知终生一条）', () => {
    const { store, mk, meet } = makeEnv()
    const a = mk(), b = mk()
    meet(a.id, b.id)
    const exported = store.exportNotifications(a.id)
    expect(exported.items.filter((x) => x.kind === 'achievement')).toHaveLength(1)
    store.importNotifications(a.id, exported)
    store.importNotifications(a.id, exported)
    expect(store.listNotifications(a.id, 'system').items).toHaveLength(1)
  })
})

describe('8. 清理联动（§38.2）', () => {
  it('block 双向删除两人之间的全部碰面记录（真实与演示）；与第三方的记录不受影响；成就不撤', () => {
    const { store, mk, meet, ach } = makeEnv()
    const a = mk(), b = mk(), c = mk()
    meet(a.id, b.id)
    meet(b.id, a.id, { slice: 'meal' })
    meet(a.id, c.id)
    expect(store.getMyFootprint(a.id).totalMeets).toBe(3)
    store.block(a.id, b.id)
    expect(store.getMyFootprint(a.id)).toMatchObject({ totalMeets: 1, slices: ['coffee'] })
    expect(store.getMyFootprint(b.id)).toMatchObject({ totalMeets: 0, recent: [] })
    expect(store.getMyFootprint(c.id).totalMeets).toBe(1)
    expect(ach(a.id, 'new-slice').unlockedAt).not.toBeNull()
    expect(store.exportFootprint(a.id).meetups).toHaveLength(1)
    expect(store.exportFootprint(b.id).meetups).toHaveLength(0)
    // 被拉黑方（对方先拉黑）同样双向清理
    const d = mk()
    meet(a.id, d.id)
    store.block(d.id, a.id)
    expect(store.getMyFootprint(d.id).totalMeets).toBe(0)
    expect(store.getMyFootprint(a.id).totalMeets).toBe(1)
  })

  it('demo 碰面也被 block 清理', () => {
    const { store, mk, demoMeet } = makeEnv()
    const a = mk()
    const { demoId } = demoMeet(a.id)
    expect(store.getMyFootprint(a.id).totalMeets).toBe(1)
    store.block(a.id, demoId)
    expect(store.getMyFootprint(a.id).totalMeets).toBe(0)
  })

  it('purgeDeletedAccount：注销期满后对方的碰面记录与本人成就、浏览去重记录清掉，对方的成就保留', () => {
    const { store, mk, formal, post, advance, ach } = makeEnv()
    const peer = mk('对方'), doomed = formal('注销者'), other = mk()
    const sig = store.emitSignal(peer.id, { slice: 'coffee', lat: ORIGIN.lat, lng: ORIGIN.lng, placeLabel: '楼下', note: '一起', need: 1, ttlMinutes: 30 })
    const room = store.accept(peer.id, store.respond(doomed.id, sig.id).id)
    store.sendMeetMessage(peer.id, room.id, '到了')
    store.sendMeetMessage(doomed.id, room.id, '来了')
    store.collapseSignal(peer.id, sig.id)
    const otherPost = post(other.id)
    store.recordPostView(doomed.id, otherPost.id)
    expect(store.exportPostViews(doomed.id)).toHaveLength(1)
    expect(store.getMyFootprint(peer.id).totalMeets).toBe(1)
    const code = store.sendAuthCode({ visitorId: doomed.id, provider: 'phone', identityId: doomed.identities[0]!.id, purpose: 'delete_account' })
    store.requestAccountDeletion(doomed.id, { identityId: doomed.identities[0]!.id, code: code.demoCode! })
    advance(8 * DAY)
    expect(store.getUserProfile(peer.id, doomed.id)).toBeNull() // 触发惰性结算
    expect(store.getMyFootprint(peer.id)).toMatchObject({ totalMeets: 0, recent: [] })
    expect(ach(peer.id, 'first-meet').unlockedAt).not.toBeNull()
    expect(store.exportFootprint(doomed.id)).toEqual({ meetups: [], achievements: [] })
    expect(store.exportPostViews(doomed.id)).toEqual([])
    expect(store.exportNotifications(doomed.id).items).toEqual([])
    expect(errOf(() => store.getMyFootprint(doomed.id)).code).toBe('unauthorized')
  })

  it('mergeGuestIntoAccount：游客的碰面记录、成就、浏览去重迁到账号；自己对自己与已拉黑的丢弃；同 key 成就取较早', () => {
    const { store, mk, formal, meet, post, advance, ach, setNow, iso } = makeEnv()
    // 账号 E 的手机号要再用于登录合并，先升级再取其 identifier
    const phone = '13900139777'
    const g0 = mk('旧游客')
    const s0 = store.sendAuthCode({ visitorId: g0.id, provider: 'phone', identifier: phone, purpose: 'upgrade' })
    const e = store.upgradeGuestAccount(g0.id, { provider: 'phone', identifier: phone, code: s0.demoCode!, nickname: '账号' })
    const guest = mk('新游客')
    const p1 = mk(), p2 = mk(), z = mk(), author = mk()
    // 游客先碰面（更早）：first-meet 更早；与 e 碰面（合并后自己对自己）；与 z 碰面（e 拉黑 z）
    meet(guest.id, p1.id)
    const guestFirst = ach(guest.id, 'first-meet').unlockedAt!
    advance(HOUR)
    meet(guest.id, e.id)
    meet(guest.id, z.id)
    advance(HOUR)
    // 账号后碰面（更晚）
    meet(e.id, p2.id, { slice: 'meal' })
    expect(ach(e.id, 'first-meet').unlockedAt).toBe(iso(T0 + HOUR)) // 与游客那次同时解锁，比游客的 T0 晚
    store.block(e.id, z.id) // 会删掉已有记录；游客与 z 的记录是 guest-z，不受影响
    expect(store.getMyFootprint(guest.id).totalMeets).toBe(3)
    // 浏览去重：游客看过 e 自己的帖子与别人的帖子
    const ownPost = post(e.id, '账号的帖')
    const otherPost = post(author.id, '别人的帖')
    store.recordPostView(guest.id, ownPost.id)
    store.recordPostView(guest.id, otherPost.id)
    expect(store.getPost(author.id, otherPost.id)!.viewCount).toBe(1)
    const login = store.sendAuthCode({ provider: 'phone', identifier: phone, purpose: 'login_or_register' })
    store.authenticateWithCode({ guestVisitorId: guest.id, mergeGuestData: true, provider: 'phone', identifier: phone, code: login.demoCode! })
    const f = store.getMyFootprint(e.id)
    // e 原有 1 条（与 p2）+ 游客与 p1 的 1 条；游客与 e 自己的丢弃；游客与 z 的因 e 拉黑 z 丢弃
    expect(f.totalMeets).toBe(2)
    expect(f.recent.map((x) => x.peer?.id).sort()).toEqual([p1.id, p2.id].sort())
    expect(f.slices).toEqual(['coffee', 'meal'])
    expect(ach(e.id, 'first-meet').unlockedAt).toBe(guestFirst) // 同 key 取较早
    expect(ach(e.id, 'new-slice').unlockedAt).not.toBeNull()
    expect(errOf(() => store.getMyFootprint(guest.id)).code).toBe('unauthorized')
    // 浏览去重：对自己帖子的记录丢弃，对别人帖子的保留 → 再看别人的帖子不重复计数
    const views = store.exportPostViews(e.id)
    expect(views.map((v) => v.postId)).toEqual([otherPost.id])
    store.recordPostView(e.id, otherPost.id)
    expect(store.getPost(author.id, otherPost.id)!.viewCount).toBe(1)
    // 合并后通知：成就通知同 key 只有一条
    const kinds = store.listNotifications(e.id, 'system').items.map((x) => x.achievement)
    expect(new Set(kinds).size).toBe(kinds.length)
    void formal
    void setNow
  })

  it('prune：删除演示碰面记录与演示成就（及通知），真实记录保留', () => {
    const { store, mk, meet, demoMeet } = makeEnv()
    const a = mk(), b = mk()
    meet(a.id, b.id)
    const { demoId } = demoMeet(a.id, { slice: 'meal' })
    expect(store.getMyFootprint(a.id).totalMeets).toBe(2)
    store.prune({ visitorIds: [demoId], signalIds: ['demo-sig-cr-1'] })
    expect(store.getMyFootprint(a.id)).toMatchObject({ totalMeets: 1, slices: ['coffee'] })
  })
})

describe('9. 内存 export / import 与隐私键名', () => {
  it('exportFootprint 只导出真实碰面与真实成就，StoredMeetup 恰 7 键且不含地点 / 坐标 / 消息文本', () => {
    const { store, mk, meet, demoMeet } = makeEnv()
    const a = mk(), b = mk()
    meet(a.id, b.id)
    demoMeet(a.id, { slice: 'meal' })
    const out = store.exportFootprint(a.id)
    expect(out.meetups).toHaveLength(1)
    expect(Object.keys(out.meetups[0]!).sort()).toEqual(['id', 'initiatorId', 'metAt', 'responderId', 'signalId', 'slice', 'sourcePostId'])
    expect(out.achievements.map((x) => x.key)).toEqual(['first-meet'])
    const json = JSON.stringify(out)
    for (const k of COORD_KEYS) expect(keysDeep(out).has(k), k).toBe(false)
    expect(json).not.toContain('楼下咖啡店')
    expect(json).not.toContain('到了吗')
    expect(JSON.stringify(out).match(/-?\d+\.\d{4,}/g)).toBeNull()
    expect(store.exportFootprint('ghost')).toEqual({ meetups: [], achievements: [] })
  })

  it('exportFootprint 最多 STORED_MEETUPS_MAX 条（最新优先）；importFootprint 幂等，往返后足迹一致', () => {
    const { store, mk, iso } = makeEnv()
    const a = mk(), b = mk()
    const meetups: StoredMeetup[] = Array.from({ length: STORED_MEETUPS_MAX + 20 }, (_, i) => ({
      id: `cr-r-${String(i).padStart(3, '0')}`, signalId: `s${i}`, slice: 'meal', initiatorId: a.id, responderId: b.id, sourcePostId: null, metAt: iso(T0 - i * MIN),
    }))
    expect(store.importFootprint(a.id, { meetups, achievements: [] })).toBe(STORED_MEETUPS_MAX)
    const out = store.exportFootprint(a.id)
    expect(out.meetups).toHaveLength(STORED_MEETUPS_MAX)
    expect(out.meetups[0]!.id).toBe('cr-r-000')
    expect(store.importFootprint(a.id, out)).toBe(0) // 幂等
    const fresh = makeEnv()
    const a2 = fresh.mk(), b2 = fresh.mk()
    const mapped = out.meetups.map((m) => ({ ...m, initiatorId: a2.id, responderId: b2.id }))
    fresh.store.importFootprint(a2.id, { meetups: mapped, achievements: [{ key: 'first-meet', unlockedAt: iso() }] })
    expect(fresh.store.getMyFootprint(a2.id).totalMeets).toBe(STORED_MEETUPS_MAX)
    expect(fresh.store.getMyFootprint(a2.id).achievements.find((x) => x.key === 'first-meet')).toMatchObject({ unlockedAt: iso(), isDemo: false })
  })

  it('所有新视图递归不含坐标类键名，也没有高精度小数（FootprintView / FootprintItem / StoredMeetup / 成就通知 / PostView）', () => {
    const { store, mk, post, meet, makeBuddies, demoMeet } = makeEnv()
    const a = mk('甲'), b = mk('乙'), c = mk('丙')
    const p = post(a.id, '想喝咖啡', { slice: 'coffee' })
    meet(b.id, c.id, { sourcePostId: p.id })
    makeBuddies(a.id, b.id, { slice: 'meal' })
    demoMeet(a.id)
    store.recordPostView(b.id, p.id)
    store.editPost(a.id, p.id, { text: '改了' })
    const values: unknown[] = [
      store.getMyFootprint(a.id), store.getMyFootprint(b.id), store.exportFootprint(a.id), store.exportPostViews(b.id),
      store.listNotifications(a.id, 'all'), store.exportNotifications(a.id), store.getPost(a.id, p.id), store.getPost(b.id, p.id),
    ]
    // PostView 自带地点名 placeLabel（既有契约，不是坐标）；其余新视图一律不许出现
    const postViews = new Set<unknown>([values[6], values[7]])
    for (const v of values) {
      const keys = keysDeep(v)
      for (const k of COORD_KEYS) if (!(k === 'placeLabel' && postViews.has(v))) expect(keys.has(k), k).toBe(false)
      // 去掉 ISO 时间串（带 .000Z）后不应再有 3 位以上小数
      const stripped = JSON.stringify(v).replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, '')
      expect(stripped.match(/-?\d+\.\d{3,}/g), JSON.stringify(v).slice(0, 80)).toBeNull()
    }
  })

  it('exportStoredPost：完整可持久化字段含 editCount / viewCount / editedAt；演示帖 / 已删 / 不存在为 null；PostView 的 5 个新字段不入存储', () => {
    const { store, mk, post, advance } = makeEnv()
    const a = mk(), v = mk(), p = post(a.id, '原文', { title: '题' })
    store.recordPostView(v.id, p.id)
    advance(MIN)
    store.editPost(a.id, p.id, { text: '新文' })
    const out = store.exportStoredPost(p.id)!
    expect(out).toMatchObject({ id: p.id, text: '新文', title: '题', editCount: 1, viewCount: 1, editedAt: new Date(T0 + MIN).toISOString() })
    for (const k of ['editableUntil', 'editsLeft', 'meetCount', 'likeCount', 'author', 'isMine']) expect(k in out, k).toBe(false)
    store.seed({ visitors: [{ id: 'demo-cr-e', isDemo: true, ageConfirmedAt: new Date(T0).toISOString() }], posts: [{ id: 'demo-cr-ep', visitorId: 'demo-cr-e', text: '演示', isDemo: true }] })
    expect(store.exportStoredPost('demo-cr-ep')).toBeNull()
    expect(store.exportStoredPost('nope')).toBeNull()
    store.deletePost(a.id, p.id)
    expect(store.exportStoredPost(p.id)).toBeNull()
  })

  it('全局 store 上的 exportLocalPost 与 restoreLocalPosts 往返：新字段保留', () => {
    const vid = globalStore.ensureVisitor({ id: `cr-p-${newId()}`, ageConfirmedAt: new Date().toISOString() }).id
    const p = globalStore.createPost(vid, { text: '全局帖', title: '题' })
    globalStore.editPost(vid, p.id, { text: '全局帖改' })
    const out = exportLocalPost(p.id)!
    expect(out).toMatchObject({ id: p.id, text: '全局帖改', editCount: 1 })
    expect(exportLocalPost('nope')).toBeNull()
    expect(exportLocalPost(3 as unknown as string)).toBeNull()
  })
})

describe('10. 本机持久化校验：footprint / postViews / posts 新字段（§38.2）', () => {
  const uid = () => `cr-${newId()}`
  const vis = () => globalStore.ensureVisitor({ id: uid(), ageConfirmedAt: new Date().toISOString() }).id
  const meetup = (visitorId: string, over: Record<string, unknown> = {}) => ({
    id: uid(), signalId: uid(), slice: 'coffee', initiatorId: visitorId, responderId: uid(), sourcePostId: null, metAt: new Date().toISOString(), ...over,
  })

  it('访客不在本机返回 false；非对象 / 非数组入参返回 true 且不抛错', () => {
    expect(restoreLocalFootprint('ghost-nobody', { meetups: [], achievements: [] })).toBe(false)
    expect(restoreLocalPostViews('ghost-nobody', [])).toBe(false)
    expect(restoreLocalFootprint(3 as unknown as string, {})).toBe(false)
    const v = vis()
    for (const bad of [null, 'x', 42, [], undefined]) expect(restoreLocalFootprint(v, bad)).toBe(true)
    for (const bad of [null, 'x', 42, {}, undefined]) expect(restoreLocalPostViews(v, bad)).toBe(true)
    expect(exportLocalFootprint(v)).toEqual({ meetups: [], achievements: [] })
    expect(exportLocalFootprint(3 as unknown as string)).toEqual({ meetups: [], achievements: [] })
    expect(exportLocalPostViews(3 as unknown as string)).toEqual([])
  })

  it('footprint：合法保留，非法逐条丢弃（id / 切片 / 时间 / 双方 / 重复 / 演示 id / 未来 > 24h）；成就 key 枚举且去重', () => {
    const v = vis()
    const good = meetup(v)
    const future23 = meetup(v, { metAt: new Date(Date.now() + 23 * HOUR).toISOString() })
    const asResponder = meetup(uid(), { responderId: v })
    const raw = {
      meetups: [
        good, future23, asResponder,
        { ...good }, // 重复 id
        meetup(v, { id: '' }), meetup(v, { id: 'demo-fake' }), meetup(v, { id: 'x'.repeat(200) }), meetup(v, { id: 42 }),
        meetup(v, { slice: 'bogus' }), meetup(v, { slice: 'dating' }), meetup(v, { slice: null }),
        meetup(v, { metAt: 'yesterday' }), meetup(v, { metAt: '2026-13-45T00:00:00.000Z' }), meetup(v, { metAt: '2026-11-25' }),
        meetup(v, { metAt: new Date(Date.now() + 25 * HOUR).toISOString() }),
        meetup(v, { initiatorId: uid(), responderId: uid() }), // 双方都不是我
        meetup(v, { responderId: v }), // 自己对自己
        meetup(v, { responderId: 'demo-x' }),
        meetup(v, { signalId: 5 }), meetup(v, { sourcePostId: 5 }),
        null, 42, 'x', [],
      ],
      achievements: [
        { key: 'first-meet', unlockedAt: new Date().toISOString() },
        { key: 'first-meet', unlockedAt: new Date().toISOString() }, // 重复
        { key: 'bogus', unlockedAt: new Date().toISOString() },
        { key: 'month-3', unlockedAt: 'x' },
        { key: 'month-5', unlockedAt: new Date(Date.now() + 30 * HOUR).toISOString() },
        { key: 3, unlockedAt: new Date().toISOString() },
        null,
      ],
    }
    expect(restoreLocalFootprint(v, raw)).toBe(true)
    const out = exportLocalFootprint(v)
    expect(out.meetups.map((m) => m.id).sort()).toEqual([good.id, future23.id, asResponder.id].sort())
    expect(out.achievements.map((a) => a.key)).toEqual(['first-meet'])
    expect(globalStore.getMyFootprint(v).totalMeets).toBe(3)
    expect(globalStore.getMyFootprint(v).achievements.find((a) => a.key === 'first-meet')).toMatchObject({ isDemo: false })
    expect(restoreLocalFootprint(v, raw)).toBe(true) // 幂等
    expect(exportLocalFootprint(v).meetups).toHaveLength(3)
  })

  it('footprint 截断：只扫前 2000 条（之后的合法条目被忽略）；最多留 STORED_MEETUPS_MAX 条', () => {
    const v = vis()
    const junk = Array.from({ length: 2000 }, () => 'junk')
    restoreLocalFootprint(v, { meetups: [...junk, meetup(v)], achievements: [] })
    expect(exportLocalFootprint(v).meetups).toEqual([])
    const many = Array.from({ length: 2000 }, (_, i) => meetup(v, { metAt: new Date(Date.now() - i * MIN).toISOString() }))
    restoreLocalFootprint(v, { meetups: many, achievements: [] })
    expect(exportLocalFootprint(v).meetups).toHaveLength(STORED_MEETUPS_MAX)
    // 超长成就数组也不抛错
    expect(restoreLocalFootprint(v, { meetups: [], achievements: Array.from({ length: 5000 }, () => ({ key: 'month-3', unlockedAt: new Date().toISOString() })) })).toBe(true)
  })

  it('footprint 多个本机账号各存一份同一房间时只留一条（按 id 幂等）', () => {
    const a = vis(), b = vis()
    const shared = meetup(a, { responderId: b })
    restoreLocalFootprint(a, { meetups: [shared], achievements: [] })
    restoreLocalFootprint(b, { meetups: [shared], achievements: [] })
    expect(exportLocalFootprint(a).meetups).toHaveLength(1)
    expect(exportLocalFootprint(b).meetups).toHaveLength(1)
    expect(globalStore.getMyFootprint(a).totalMeets).toBe(1)
    expect(globalStore.getMyFootprint(b).totalMeets).toBe(1)
  })

  it('footprint 恢复不绕过拉黑：双方已拉黑的碰面记录不进足迹', () => {
    const a = vis(), b = vis()
    globalStore.block(a, b)
    restoreLocalFootprint(a, { meetups: [meetup(a, { responderId: b })], achievements: [] })
    expect(exportLocalFootprint(a).meetups).toEqual([])
  })

  it('postViews：合法保留（含未来 1h），非法逐条丢弃（id、非 ISO、超过 24h、未来 > 24h、重复）；最多 STORED_POST_VIEWS_MAX 条；截断 2000', () => {
    const v = vis()
    const rec = (postId: unknown, at: unknown) => ({ postId, at })
    const raw = [
      rec('p-good-1', new Date(Date.now() - HOUR).toISOString()),
      rec('p-good-2', new Date(Date.now() + HOUR).toISOString()),
      rec('p-good-1', new Date(Date.now() - 2 * HOUR).toISOString()), // 同帖重复
      rec('', new Date().toISOString()), rec(7, new Date().toISOString()), rec('p-x'.repeat(100), new Date().toISOString()),
      rec('p-bad-at', 'yesterday'), rec('p-bad-at2', 12345), rec('p-old', new Date(Date.now() - 25 * HOUR).toISOString()),
      rec('p-future', new Date(Date.now() + 30 * HOUR).toISOString()),
      null, 'x', 42, [],
    ]
    expect(restoreLocalPostViews(v, raw)).toBe(true)
    expect(exportLocalPostViews(v).map((r) => r.postId).sort()).toEqual(['p-good-1', 'p-good-2'])
    const v2 = vis()
    restoreLocalPostViews(v2, Array.from({ length: STORED_POST_VIEWS_MAX + 100 }, (_, i) => rec(`pv-${i}`, new Date(Date.now() - i * 1000).toISOString())))
    expect(exportLocalPostViews(v2)).toHaveLength(STORED_POST_VIEWS_MAX)
    const v3 = vis()
    restoreLocalPostViews(v3, [...Array.from({ length: 2000 }, () => 'junk'), rec('after-cut', new Date().toISOString())])
    expect(exportLocalPostViews(v3)).toEqual([])
  })

  it('postViews 恢复后去重生效：恢复过的 24h 内记录不再重复计数', () => {
    const author = vis(), viewer = vis()
    const p = globalStore.createPost(author, { text: '待浏览' })
    restoreLocalPostViews(viewer, [{ postId: p.id, at: new Date(Date.now() - HOUR).toISOString() }])
    globalStore.recordPostView(viewer, p.id)
    expect(globalStore.getPost(author, p.id)!.viewCount).toBe(0)
  })

  it('restoreLocalPosts 新字段：合法保留；非法值取缺省不丢整条帖子；旧记录无字段为缺省', () => {
    const vid = vis()
    const base = (over: Record<string, unknown>): StoredPost =>
      ({ id: uid(), text: '帖', images: [], slice: 'coffee', cityId: null, placeId: null, createdAt: new Date().toISOString(), ...over }) as StoredPost
    const ok = base({ editedAt: new Date(Date.now() - HOUR).toISOString(), editCount: 3, viewCount: 42 })
    const legacy = base({})
    const bads = [
      base({ editedAt: 'yesterday', editCount: 9, viewCount: -1 }),
      base({ editedAt: new Date(Date.now() + 48 * HOUR).toISOString(), editCount: 1.5, viewCount: 1.5 }),
      base({ editedAt: 5, editCount: '3', viewCount: '5' }),
      base({ editCount: -1, viewCount: POST_VIEW_COUNT_MAX + 1 }),
      base({ editCount: POST_EDIT_MAX + 1, viewCount: Number.NaN }),
    ]
    const restored = restoreLocalPosts(vid, [ok, legacy, ...bads])
    expect(restored).toHaveLength(2 + bads.length) // 不丢整条
    expect(exportLocalPost(ok.id)).toMatchObject({ editedAt: ok.editedAt, editCount: 3, viewCount: 42 })
    expect(exportLocalPost(legacy.id)).toMatchObject({ editedAt: null, editCount: 0, viewCount: 0 })
    for (const b of bads) expect(exportLocalPost(b.id), b.id).toMatchObject({ editedAt: null, editCount: 0, viewCount: 0 })
    // 恢复后 editsLeft 按已编辑次数算
    expect(globalStore.getPost(vid, ok.id)!.viewCount).toBe(42)
    expect(globalStore.getPost(vid, ok.id)!.editsLeft).toBe(POST_EDIT_MAX - 3)
  })
})

describe('11. 站点适配器降级（§38.2 site.ts）', () => {
  it('editPost → not_implemented；recordPostView 静默；getMyFootprint 全 0 + 6 项未解锁；不读写 localStorage', async () => {
    const { createSiteApi } = await import('@/data/site')
    const store = createMemoryStore({ now: () => T0 })
    const v = store.ensureVisitor({ id: 'cr-site-v1', ageConfirmedAt: new Date(T0).toISOString() })
    const api = createSiteApi({ getKey: () => 'k', getVisitorId: () => v.id, demo: createLocalApi(store), fetch: (async () => new Response('{}', { status: 500 })) as typeof fetch })
    await expect(api.editPost(v.id, 'any', { text: '改' })).rejects.toMatchObject({ code: 'not_implemented' })
    await expect(api.recordPostView(v.id, 'any')).resolves.toBeUndefined()
    const f: FootprintView = await api.getMyFootprint(v.id)
    expect(f).toMatchObject({ totalMeets: 0, monthMeets: 0, slices: [], buddyCount: 0, recent: [] })
    expect(f.achievements).toEqual(ACHIEVEMENT_KEYS.map((key) => ({ key, unlockedAt: null, isDemo: false })))
    expect(await api.getNotificationUnread(v.id)).toEqual({ total: 0, comments: 0, reactions: 0, follows: 0, conversions: 0, system: 0 })
    expect(await api.getNotificationSettings(v.id)).toEqual({ comments: false, reactions: false, follows: false, conversions: false, system: false })
    expect(typeof globalThis.localStorage).toBe('undefined')
  })
})
