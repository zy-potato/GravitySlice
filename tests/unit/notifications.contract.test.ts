/**
 * V1.1-2 互动通知契约单测（DATA.md §34）：六类通知的产生与收件人、聚合与终生一次、转信号脱敏、
 * 免打扰只影响未读、未读与列表同口径、已读筛选、写时清理（拉黑/删帖/删评/注销/合并/prune）、
 * getCommentContext、分页游标、本机持久化校验与隐私键名守卫。内存实现专属（站点适配器见末尾 site 降级）。
 */
import { describe, expect, it } from 'vitest'

import {
  DataError,
  NOTIFICATIONS_LIMIT_MAX,
  NOTIFICATIONS_PAGE_SIZE,
  NOTIFICATION_ACTORS_MAX,
  NOTIFICATION_ACTORS_PREVIEW,
  NOTIFICATION_EXCERPT_MAX,
  NOTIFICATION_RETENTION_DAYS,
  POST_AUTO_HIDE_REPORTS,
  COMMENT_AUTO_HIDE_REPORTS,
  STORED_NOTIFICATIONS_MAX,
  COMMENT_REPLIES_PREVIEW,
  createLocalApi,
  createMemoryStore,
  exportLocalNotifications,
  restoreLocalNotifications,
  store as globalStore,
  type DataStore,
  type MemoryStoreAccounts,
  type MemoryStoreNotifications,
  type MemoryStorePrune,
  type NotificationFilter,
  type NotificationView,
  type ViewsContainNoCoordinates,
  type ViewsContainNoRawCredentials,
} from '@/data'
import { newId } from '@/lib/id'

const T0 = Date.UTC(2026, 10, 25, 8, 0, 0)
const MIN = 60_000
const DAY = 24 * 60 * MIN
const ORIGIN = { lat: 31.2304, lng: 121.4737 }

type FullStore = DataStore & MemoryStorePrune & MemoryStoreAccounts & MemoryStoreNotifications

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
  const isoNow = () => new Date(t).toISOString()
  let n = 0
  const mk = (name?: string) => store.ensureVisitor({ id: `v${++n}-${newId().slice(0, 6)}`, name, ageConfirmedAt: isoNow() })
  const post = (author: string, text = '周末想去喝咖啡', extra: Record<string, unknown> = {}) =>
    store.createPost(author, { text, ...extra } as Parameters<FullStore['createPost']>[1])
  const all = (viewer: string, filter: NotificationFilter = 'all') => store.listNotifications(viewer, filter).items
  const signalInput = (sourcePostId?: string | null) => ({
    slice: 'coffee' as const, lat: ORIGIN.lat, lng: ORIGIN.lng, placeLabel: '楼下', note: '一起', need: 1, ttlMinutes: 30 as const, sourcePostId,
  })
  return { store, advance, now: () => t, isoNow, mk, post, all, signalInput }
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
const COORD_KEYS = ['lat', 'lng', 'latGrid', 'lngGrid', 'latitude', 'longitude', 'lon', 'coords', 'coordinate', 'coordinates', 'origin', 'distance', 'distanceBand', 'placeLabel']

describe('1. 六类通知的产生与收件人', () => {
  it('follow：被关注者收到；重复关注（幂等）不新增；视图含 relation，post/comment 为 null', () => {
    const { store, mk, all } = makeEnv()
    const a = mk('甲'), b = mk('乙')
    store.followUser(a.id, b.id)
    store.followUser(a.id, b.id)
    const list = all(b.id)
    expect(list).toHaveLength(1)
    const n = list[0]!
    expect(n.kind).toBe('follow')
    expect(n.actors.map((x) => x.id)).toEqual([a.id])
    expect(n.actorCount).toBe(1)
    expect(n.post).toBeNull()
    expect(n.comment).toBeNull()
    expect(n.signal).toBeNull()
    expect(n.relation).not.toBeNull()
    expect(n.read).toBe(false)
    expect(n.muted).toBe(false)
    expect(all(a.id)).toHaveLength(0)
  })

  it('like / favorite：帖子作者收到，post 引用含截断摘要与 slice，actors 实名', () => {
    const { store, mk, post, all } = makeEnv()
    const author = mk('作者'), a = mk('甲')
    const p = post(author.id, `${'长'.repeat(60)}`)
    store.setPostLike(a.id, p.id, true)
    store.setPostFavorite(a.id, p.id, true)
    const list = all(author.id)
    expect(list.map((x) => x.kind).sort()).toEqual(['favorite', 'like'])
    for (const n of list) {
      expect(n.post?.id).toBe(p.id)
      expect([...(n.post?.excerpt ?? '')].length).toBeLessThanOrEqual(NOTIFICATION_EXCERPT_MAX)
      expect(n.actors.map((x) => x.id)).toEqual([a.id])
    }
  })

  it('comment：一级评论每条一条、不聚合；reply：被回复评论的作者收到，replyTarget 指向被回复那条', () => {
    const { store, mk, post, all } = makeEnv()
    const author = mk('作者'), a = mk('甲'), b = mk('乙')
    const p = post(author.id)
    const c1 = store.createComment(a.id, { postId: p.id, text: '一级一' })
    const c2 = store.createComment(a.id, { postId: p.id, text: '一级二' })
    const cs = all(author.id, 'comments')
    expect(cs.map((x) => x.kind)).toEqual(['comment', 'comment'])
    expect(new Set(cs.map((x) => x.comment?.id))).toEqual(new Set([c1.id, c2.id]))
    expect(cs.every((x) => x.comment?.parentId === null && x.replyTarget === null)).toBe(true)

    const r = store.createComment(b.id, { postId: p.id, text: '回复甲', replyToId: c1.id })
    const aList = all(a.id)
    expect(aList).toHaveLength(1)
    expect(aList[0]).toMatchObject({ kind: 'reply' })
    expect(aList[0]!.comment).toMatchObject({ id: r.id, parentId: c1.id })
    expect(aList[0]!.replyTarget).toMatchObject({ id: c1.id, parentId: null })
    expect(aList[0]!.actors.map((x) => x.id)).toEqual([b.id])
  })

  it('回复的回复：通知给被回复那条的作者；未传 replyToId 的回复视为回复所属一级评论作者', () => {
    const { store, mk, post, all } = makeEnv()
    const author = mk(), a = mk(), b = mk(), c = mk()
    const p = post(author.id)
    const top = store.createComment(a.id, { postId: p.id, text: '一级' })
    const r1 = store.createComment(b.id, { postId: p.id, text: '回一级', replyToId: top.id })
    store.createComment(c.id, { postId: p.id, text: '回 b', replyToId: r1.id })
    expect(all(b.id).filter((x) => x.kind === 'reply')).toHaveLength(1)
    expect(all(b.id)[0]!.replyTarget?.id).toBe(r1.id)
    expect(all(a.id).filter((x) => x.kind === 'reply')).toHaveLength(1) // 只有 b 回复 a 的那条
  })

  it('他人之间的回复不通知帖子作者', () => {
    const { store, mk, post, all } = makeEnv()
    const author = mk(), a = mk(), b = mk()
    const p = post(author.id)
    const top = store.createComment(a.id, { postId: p.id, text: '一级' })
    const before = all(author.id).length // 一级评论本身会给作者一条 comment
    store.createComment(b.id, { postId: p.id, text: '回复甲', replyToId: top.id })
    expect(all(author.id)).toHaveLength(before)
    expect(all(author.id).some((x) => x.kind === 'reply')).toBe(false)
  })

  it('conversion：带有效 sourcePostId 的信号通知帖子作者；视图 actors=[]、actorCount=0、signal 只有 slice+status', () => {
    const { store, mk, post, all, signalInput, advance } = makeEnv()
    const author = mk('作者'), me = mk('转换者')
    const p = post(author.id, '想喝咖啡', { slice: 'coffee' })
    const sig = store.emitSignal(me.id, signalInput(p.id))
    const list = all(author.id)
    expect(list).toHaveLength(1)
    const n = list[0]!
    expect(n.kind).toBe('conversion')
    expect(n.actors).toEqual([])
    expect(n.actorCount).toBe(0)
    expect(n.signal).toEqual({ slice: 'coffee', status: 'active' })
    expect(n.post?.id).toBe(p.id)
    expect(n.isDemo).toBe(false)
    const json = JSON.stringify(n)
    expect(json).not.toContain(me.id)
    expect(json).not.toContain(sig.id)
    store.collapseSignal(me.id, sig.id)
    expect(all(author.id)[0]!.signal).toEqual({ slice: 'coffee', status: 'ended' })
    advance(31 * MIN)
    expect(all(author.id)).toHaveLength(1) // 结束的信号仍在，通知保留
  })

  it('不产生：发起人=收件人；无引用 / 无效引用的信号', () => {
    const { store, mk, post, all, signalInput } = makeEnv()
    const a = mk(), b = mk()
    const p = post(a.id)
    store.setPostLike(a.id, p.id, true)
    store.setPostFavorite(a.id, p.id, true)
    store.createComment(a.id, { postId: p.id, text: '自评' })
    store.followUser(a.id, b.id)
    store.emitSignal(a.id, signalInput(p.id))
    expect(all(a.id)).toHaveLength(0)
    store.emitSignal(b.id, signalInput(null))
    expect(all(a.id)).toHaveLength(0)
  })

  it('不产生：收件人是演示访客；任一方向拉黑', () => {
    const { store, mk, post, all } = makeEnv()
    const me = mk('我'), a = mk(), b = mk()
    // 演示访客收件：通过 seed 造演示访客与帖子
    store.seed({ visitors: [{ id: 'demo-pv-x-0', isDemo: true } as never] })
    store.followUser(me.id, 'demo-pv-x-0')
    expect(all('demo-pv-x-0')).toHaveLength(0)

    const p = post(a.id)
    store.block(a.id, me.id) // a 拉黑 me
    // 拉黑后 me 已看不到帖子，因此操作可能被拒；无论是否抛错，a 都不应收到通知
    try { store.setPostLike(me.id, p.id, true) } catch { /* 允许拒绝 */ }
    try { store.followUser(me.id, a.id) } catch { /* 允许拒绝 */ }
    expect(all(a.id)).toHaveLength(0)

    const p2 = post(b.id)
    store.block(me.id, b.id) // me 拉黑 b（反向）
    try { store.setPostFavorite(me.id, p2.id, true) } catch { /* */ }
    expect(all(b.id)).toHaveLength(0)
  })
})

describe('2. 聚合与终生一次', () => {
  it('like 未读时并入同一条：actors 最近在前，至多 PREVIEW 个，actorCount 为去重总数', () => {
    const { store, mk, post, advance, all } = makeEnv()
    const author = mk(), p = post(author.id)
    const fans = Array.from({ length: NOTIFICATION_ACTORS_PREVIEW + 2 }, () => mk())
    for (const f of fans) {
      advance(1000)
      store.setPostLike(f.id, p.id, true)
    }
    const list = all(author.id, 'reactions')
    expect(list).toHaveLength(1)
    expect(list[0]!.actorCount).toBe(fans.length)
    expect(list[0]!.actors).toHaveLength(NOTIFICATION_ACTORS_PREVIEW)
    expect(list[0]!.actors[0]!.id).toBe(fans[fans.length - 1]!.id)
    expect(list[0]!.updatedAt >= list[0]!.createdAt).toBe(true)
  })

  it('已读后再有人点赞：新开一条；旧条目保持不变', () => {
    const { store, mk, post, advance, all } = makeEnv()
    const author = mk(), a = mk(), b = mk(), p = post(author.id)
    store.setPostLike(a.id, p.id, true)
    store.markNotificationsRead(author.id, 'all')
    advance(1000)
    store.setPostLike(b.id, p.id, true)
    const list = all(author.id)
    expect(list).toHaveLength(2)
    const fresh = list.find((x) => !x.read)!
    const old = list.find((x) => x.read)!
    expect(fresh.actors.map((x) => x.id)).toEqual([b.id])
    expect(old.actors.map((x) => x.id)).toEqual([a.id])
  })

  it('同人同帖同动作终生一次：取消后再点不新增、不置未读、不刷新；取消本身不动通知', () => {
    const { store, mk, post, advance, all } = makeEnv()
    const author = mk(), a = mk(), p = post(author.id)
    store.setPostLike(a.id, p.id, true)
    store.setPostFavorite(a.id, p.id, true)
    const snap = JSON.stringify(all(author.id))
    store.setPostLike(a.id, p.id, false)
    store.setPostFavorite(a.id, p.id, false)
    expect(JSON.stringify(all(author.id))).toBe(snap) // 取消后通知保留不动
    store.markNotificationsRead(author.id, 'all')
    advance(5000)
    store.setPostLike(a.id, p.id, true)
    store.setPostFavorite(a.id, p.id, true)
    const after = all(author.id)
    expect(after).toHaveLength(2)
    expect(after.every((x) => x.read)).toBe(true)
    expect(after.every((x) => x.actorCount === 1)).toBe(true)
    expect(store.getNotificationUnread(author.id).total).toBe(0)
  })

  it('同人在已读旧条目之后重新点赞同样不重复通知（以收件人所有该帖同类通知的 actorIds 判断）', () => {
    const { store, mk, post, all } = makeEnv()
    const author = mk(), a = mk(), p = post(author.id)
    store.setPostLike(a.id, p.id, true)
    store.markNotificationsRead(author.id, 'all')
    store.setPostLike(a.id, p.id, false)
    store.setPostLike(a.id, p.id, true)
    expect(all(author.id)).toHaveLength(1)
  })

  it('follow 终生一次：取关再关注不新建、不置未读、不改时间', () => {
    const { store, mk, advance, all } = makeEnv()
    const a = mk(), b = mk()
    store.followUser(a.id, b.id)
    store.markNotificationsRead(b.id, 'all')
    const before = all(b.id)[0]!
    store.unfollowUser(a.id, b.id)
    expect(all(b.id)).toHaveLength(1) // 取关不动通知
    advance(60_000)
    store.followUser(a.id, b.id)
    const after = all(b.id)
    expect(after).toHaveLength(1)
    expect(after[0]!.read).toBe(true)
    expect(after[0]!.updatedAt).toBe(before.updatedAt)
    expect(after[0]!.createdAt).toBe(before.createdAt)
  })

  it('一条聚合通知内部最多记 NOTIFICATION_ACTORS_MAX 个发起人；actorCount 不超过上限', () => {
    const { store, mk, post, all } = makeEnv()
    const author = mk(), p = post(author.id)
    for (let i = 0; i < NOTIFICATION_ACTORS_MAX + 5; i++) store.setPostLike(mk().id, p.id, true)
    const list = all(author.id)
    expect(list).toHaveLength(1)
    expect(list[0]!.actorCount).toBeLessThanOrEqual(NOTIFICATION_ACTORS_MAX)
    expect(list[0]!.actors).toHaveLength(NOTIFICATION_ACTORS_PREVIEW)
  })
})

describe('3. 免打扰、未读与列表同口径、markNotificationsRead', () => {
  function seeded() {
    const env = makeEnv()
    const { store, mk, post } = env
    const me = mk('我'), a = mk('甲'), b = mk('乙')
    const p = post(me.id)
    store.followUser(a.id, me.id)
    store.setPostLike(a.id, p.id, true)
    store.setPostFavorite(b.id, p.id, true)
    store.createComment(b.id, { postId: p.id, text: '好帖' })
    return { ...env, me, a, b, p }
  }

  it('未读分组计数；total 为五组之和；默认设置全 false', () => {
    const { store, me } = seeded()
    expect(store.getNotificationSettings(me.id)).toEqual({ comments: false, reactions: false, follows: false, conversions: false, system: false })
    const u = store.getNotificationUnread(me.id)
    expect(u).toEqual({ total: 4, comments: 1, reactions: 2, follows: 1, conversions: 0, system: 0 })
    expect(u.total).toBe(u.comments + u.reactions + u.follows + u.conversions + u.system)
  })

  it('免打扰：只让该分组未读为 0，列表照常出现、muted=true；取消免打扰后恢复计数', () => {
    const { store, me, all } = seeded()
    const s = store.setNotificationSettings(me.id, { reactions: true })
    expect(s).toEqual({ comments: false, reactions: true, follows: false, conversions: false, system: false })
    expect(store.getNotificationUnread(me.id)).toEqual({ total: 2, comments: 1, reactions: 0, follows: 1, conversions: 0, system: 0 })
    const reacts = all(me.id, 'reactions')
    expect(reacts).toHaveLength(2)
    expect(reacts.every((x) => x.muted && !x.read)).toBe(true)
    // 免打扰期间新产生的通知照常记录
    expect(all(me.id)).toHaveLength(4)
    store.setNotificationSettings(me.id, { reactions: false })
    expect(store.getNotificationUnread(me.id).reactions).toBe(2)
  })

  it('setNotificationSettings 非法键或非布尔值 → invalid_input；部分更新保留其余', () => {
    const { store, me } = seeded()
    expect(errOf(() => store.setNotificationSettings(me.id, { foo: true } as never)).code).toBe('invalid_input')
    expect(errOf(() => store.setNotificationSettings(me.id, { comments: 'yes' } as never)).code).toBe('invalid_input')
    expect(store.getNotificationSettings(me.id).comments).toBe(false)
    store.setNotificationSettings(me.id, { comments: true })
    expect(store.setNotificationSettings(me.id, { follows: true })).toEqual({ comments: true, reactions: false, follows: true, conversions: false, system: false })
  })

  it('markNotificationsRead 按筛选；all 全部；幂等；返回最新未读；不被免打扰影响读状态', () => {
    const { store, me, all } = seeded()
    const u1 = store.markNotificationsRead(me.id, 'reactions')
    expect(u1).toEqual({ total: 2, comments: 1, reactions: 0, follows: 1, conversions: 0, system: 0 })
    expect(all(me.id, 'reactions').every((x) => x.read)).toBe(true)
    expect(all(me.id, 'comments').every((x) => !x.read)).toBe(true)
    expect(store.markNotificationsRead(me.id, 'reactions')).toEqual(u1)
    const u2 = store.markNotificationsRead(me.id, 'all')
    expect(u2.total).toBe(0)
    expect(all(me.id).every((x) => x.read)).toBe(true)
  })

  it('markNotificationsRead 支持可选 upTo 截至时间戳：不误标更晚到达的新未读通知', () => {
    const { store, me, mk, post, advance } = seeded()
    const first = store.listNotifications(me.id, 'all').items[0]!
    const upTo = first.updatedAt
    advance(5_000)
    const pNew = post(me.id, '新帖', { slice: 'coffee' })
    store.setPostLike(mk().id, pNew.id, true)
    const after = store.markNotificationsRead(me.id, 'all', upTo)
    expect(after.total).toBe(1)
    expect(after.reactions).toBe(1)
  })

  it('listNotifications 不改变已读状态；筛选键：comments = comment+reply，reactions = like+favorite，follows，all 含 conversion', () => {
    const { store, me, all, mk, signalInput, post } = seeded()
    const p2 = post(me.id, '转', { slice: 'coffee' })
    store.emitSignal(mk().id, signalInput(p2.id))
    expect(all(me.id, 'all').map((x) => x.kind).sort()).toEqual(['comment', 'conversion', 'favorite', 'follow', 'like'])
    expect(all(me.id, 'comments').map((x) => x.kind)).toEqual(['comment'])
    expect(all(me.id, 'reactions').map((x) => x.kind).sort()).toEqual(['favorite', 'like'])
    expect(all(me.id, 'follows').map((x) => x.kind)).toEqual(['follow'])
    expect(store.getNotificationUnread(me.id).total).toBe(5)
    // 免打扰转信号分组不影响 all 列表
    store.setNotificationSettings(me.id, { conversions: true })
    expect(all(me.id, 'all')).toHaveLength(5)
    expect(store.getNotificationUnread(me.id).conversions).toBe(0)
  })

  it('非法筛选 / 非法身份 / 非法分页', () => {
    const { store, me } = seeded()
    expect(errOf(() => store.listNotifications(me.id, 'bogus' as never))).toMatchObject({ code: 'invalid_input', reason: '无效的通知类型' })
    expect(errOf(() => store.markNotificationsRead(me.id, 'bogus' as never)).code).toBe('invalid_input')
    expect(errOf(() => store.listNotifications('nobody', 'all')).code).toBe('unauthorized')
    expect(errOf(() => store.getNotificationUnread('nobody')).code).toBe('unauthorized')
    expect(errOf(() => store.markNotificationsRead('nobody', 'all')).code).toBe('unauthorized')
    expect(errOf(() => store.getNotificationSettings('nobody')).code).toBe('unauthorized')
    expect(errOf(() => store.listNotifications(me.id, 'all', { limit: 0 })).code).toBe('invalid_input')
    expect(errOf(() => store.listNotifications(me.id, 'all', { cursor: '!!bad' })).code).toBe('invalid_input')
  })

  it('未读与列表同口径：拉黑发起人后两者同时减少；帖子被举报隐藏后作者通知保留（作者仍能看到自己的帖子）', () => {
    const { store, me, a, p, mk, all } = seeded()
    const unreadVisible = () => all(me.id).filter((x) => !x.read).length
    expect(unreadVisible()).toBe(store.getNotificationUnread(me.id).total)
    store.block(me.id, a.id) // 清掉 a 的 follow + like
    expect(unreadVisible()).toBe(store.getNotificationUnread(me.id).total)
    expect(all(me.id).flatMap((x) => x.actors).some((x) => x.id === a.id)).toBe(false)
    const before = all(me.id).length
    const unread = store.getNotificationUnread(me.id).total
    for (let i = 0; i < POST_AUTO_HIDE_REPORTS; i++) store.report(mk().id, { targetType: 'post', targetId: p.id, reason: '广告' })
    expect(store.getPost(me.id, p.id)).not.toBeNull()
    expect(all(me.id)).toHaveLength(before)
    expect(store.getNotificationUnread(me.id).total).toBe(unread)
    expect(unreadVisible()).toBe(store.getNotificationUnread(me.id).total)
  })

  it('被举报隐藏的评论不再出现在 comment / reply 通知，未读同步减少', () => {
    const { store, mk, post, all } = makeEnv()
    const author = mk(), a = mk(), p = post(author.id)
    const c = store.createComment(a.id, { postId: p.id, text: '违规评论' })
    expect(store.getNotificationUnread(author.id).comments).toBe(1)
    for (let i = 0; i < COMMENT_AUTO_HIDE_REPORTS; i++) store.report(mk().id, { targetType: 'comment', targetId: c.id, reason: '广告' })
    expect(all(author.id, 'comments')).toHaveLength(0)
    expect(store.getNotificationUnread(author.id).comments).toBe(0)
  })
})

describe('4. 写时清理', () => {
  it('block：聚合通知移除该 actor，移空删整条；非聚合直接删；双向', () => {
    const { store, mk, post, all } = makeEnv()
    const me = mk(), a = mk(), b = mk(), p = post(me.id)
    store.setPostLike(a.id, p.id, true)
    store.setPostLike(b.id, p.id, true)
    store.followUser(a.id, me.id)
    store.createComment(a.id, { postId: p.id, text: '评' })
    store.block(me.id, a.id)
    const left = all(me.id)
    expect(left).toHaveLength(1)
    expect(left[0]).toMatchObject({ kind: 'like', actorCount: 1 })
    expect(left[0]!.actors.map((x) => x.id)).toEqual([b.id])
    store.block(me.id, b.id)
    expect(all(me.id)).toHaveLength(0)

    // 反向：a 作为收件人，me 为 actor
    const q = post(a.id)
    const c = mk()
    store.setPostLike(c.id, q.id, true)
    store.block(c.id, a.id)
    expect(all(a.id)).toHaveLength(0)
  })

  it('deletePost：删除该帖全部相关通知', () => {
    const { store, mk, post, all } = makeEnv()
    const me = mk(), a = mk(), p = post(me.id), keep = post(me.id, '另一篇')
    store.setPostLike(a.id, p.id, true)
    store.createComment(a.id, { postId: p.id, text: '评' })
    store.setPostLike(a.id, keep.id, true)
    store.deletePost(me.id, p.id)
    const list = all(me.id)
    expect(list).toHaveLength(1)
    expect(list[0]!.post?.id).toBe(keep.id)
  })

  it('deleteComment：删评论清掉 comment / reply 通知；删一级评论连带其下回复引用的通知', () => {
    const { store, mk, post, all } = makeEnv()
    const author = mk(), a = mk(), b = mk(), c = mk(), p = post(author.id)
    const top = store.createComment(a.id, { postId: p.id, text: '一级' })
    const r1 = store.createComment(b.id, { postId: p.id, text: '回 a', replyToId: top.id })
    store.createComment(c.id, { postId: p.id, text: '回 b', replyToId: r1.id })
    expect(all(b.id).filter((x) => x.kind === 'reply')).toHaveLength(1)
    // 删回复 r1：b 收到的 reply（replyTarget = r1）与 a 收到的 reply（comment = r1）都消失
    store.deleteComment(b.id, r1.id)
    expect(all(a.id)).toHaveLength(0)
    expect(all(b.id).filter((x) => x.kind === 'reply')).toHaveLength(0)

    const top2 = store.createComment(a.id, { postId: p.id, text: '另一串' })
    store.createComment(b.id, { postId: p.id, text: '回', replyToId: top2.id })
    store.createComment(c.id, { postId: p.id, text: '又回', replyToId: top2.id })
    expect(all(a.id).filter((x) => x.kind === 'reply')).toHaveLength(2)
    store.deleteComment(a.id, top2.id)
    expect(all(a.id)).toHaveLength(0)
    expect(all(author.id).some((x) => x.comment?.id === top2.id)).toBe(false)
  })

  it('prune：删除只含演示 actor 的通知，聚合通知移除演示 actor', () => {
    const { store, mk, post, all } = makeEnv()
    const me = mk(), real = mk(), p = post(me.id)
    store.seed({ visitors: [{ id: 'demo-pv-t-1', isDemo: true } as never, { id: 'demo-pv-t-2', isDemo: true } as never] })
    store.setPostLike('demo-pv-t-1', p.id, true)
    store.setPostLike(real.id, p.id, true)
    store.followUser('demo-pv-t-2', me.id)
    expect(all(me.id).some((x) => x.isDemo)).toBe(true)
    store.prune({ visitorIds: ['demo-pv-t-1', 'demo-pv-t-2'] })
    const list = all(me.id)
    expect(list.flatMap((x) => x.actors).some((x) => x.id.startsWith('demo-'))).toBe(false)
    expect(list.filter((x) => x.kind === 'follow')).toHaveLength(0)
    const like = list.find((x) => x.kind === 'like')!
    expect(like.actors.map((x) => x.id)).toEqual([real.id])
    expect(like.actorCount).toBe(1)
  })

  it('注销期满永久清理：收件人全部通知消失；他人通知里的该账号被移除', () => {
    const { store, mk, post, all, advance } = makeEnv()
    const doomed = mk(), peer = mk(), p = post(peer.id)
    store.setPostLike(doomed.id, p.id, true)
    store.followUser(peer.id, doomed.id)
    expect(all(doomed.id)).toHaveLength(1)
    // 升级为正式账号后申请注销
    const sent = store.sendAuthCode({ visitorId: doomed.id, provider: 'phone', identifier: '13800138111', purpose: 'upgrade' })
    const acc = store.upgradeGuestAccount(doomed.id, { provider: 'phone', identifier: '13800138111', code: sent.demoCode! })
    const del = store.sendAuthCode({ visitorId: acc.id, provider: 'phone', identityId: acc.identities[0]!.id, purpose: 'delete_account' })
    store.requestAccountDeletion(acc.id, { identityId: acc.identities[0]!.id, code: del.demoCode! })
    advance(8 * DAY)
    expect(store.getUserProfile(peer.id, doomed.id)).toBeNull() // 触发惰性结算
    expect(all(peer.id).flatMap((x) => x.actors).some((x) => x.id === doomed.id)).toBe(false)
    expect(all(peer.id)).toHaveLength(0)
    expect(store.exportNotifications(doomed.id).items).toEqual([])
  })

  it('游客合并：通知迁到目标账号，同键去重保留较早 createdAt 且 read 取与；发起人=收件人的丢弃', () => {
    const { store, mk, post, all, advance } = makeEnv()
    const phone = '13800138112'
    const guest0 = mk()
    const s0 = store.sendAuthCode({ visitorId: guest0.id, provider: 'phone', identifier: phone, purpose: 'upgrade' })
    const existing = store.upgradeGuestAccount(guest0.id, { provider: 'phone', identifier: phone, code: s0.demoCode! })
    const fan = mk()
    store.followUser(fan.id, existing.id) // 已有账号收到 fan 的 follow（先）
    store.markNotificationsRead(existing.id, 'all')
    advance(10_000)
    const guest = mk()
    const gp = post(guest.id)
    store.followUser(fan.id, guest.id) // 同键（fan→收件人）
    store.setPostLike(fan.id, gp.id, true)
    store.followUser(existing.id, guest.id) // 账号自己关注游客：合并后发起人=收件人，应丢弃
    const login = store.sendAuthCode({ provider: 'phone', identifier: phone, purpose: 'login_or_register' })
    store.authenticateWithCode({ guestVisitorId: guest.id, mergeGuestData: true, provider: 'phone', identifier: phone, code: login.demoCode! })
    const list = all(existing.id)
    const follows = list.filter((x) => x.kind === 'follow')
    expect(follows).toHaveLength(1)
    expect(follows[0]!.actors.map((x) => x.id)).toEqual([fan.id])
    expect(follows[0]!.read).toBe(false) // 契约：read 取与（已有账号侧已读、游客侧未读 → 未读）
    expect(follows[0]!.createdAt).toBe(new Date(T0).toISOString())
    expect(list.some((x) => x.actors.some((a) => a.id === existing.id))).toBe(false)
    expect(list.some((x) => x.kind === 'like')).toBe(true)
    expect(errOf(() => store.listNotifications(guest.id, 'all')).code).toBe('unauthorized')
  })

  it('conversion 通知在收件人拉黑转换人后仍保留（防推断，§34.3）', () => {
    const { store, mk, post, all, signalInput } = makeEnv()
    const author = mk(), conv = mk(), p = post(author.id, '想喝咖啡', { slice: 'coffee' })
    store.emitSignal(conv.id, signalInput(p.id))
    expect(all(author.id)).toHaveLength(1)
    store.block(author.id, conv.id)
    const list = all(author.id)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ kind: 'conversion', actors: [], actorCount: 0 })
    expect(store.getNotificationUnread(author.id).conversions).toBe(1)
    expect(JSON.stringify(list)).not.toContain(conv.id)
  })

  it('游客合并 M-1 回归：conversion 通知替换 guestId 并丢弃合并后变成自转的条目', () => {
    const { store, mk, post, all, advance } = makeEnv()
    const phone = '13800138113'
    const guest0 = mk()
    const s0 = store.sendAuthCode({ visitorId: guest0.id, provider: 'phone', identifier: phone, purpose: 'upgrade' })
    const existing = store.upgradeGuestAccount(guest0.id, { provider: 'phone', identifier: phone, code: s0.demoCode! })
    const third = mk()
    const guest = mk()

    const gp = post(guest.id, '游客发的咖啡帖', { slice: 'coffee' })
    const tp = post(existing.id, '账号发的咖啡帖', { slice: 'coffee' })
    const pp = post(third.id, '第三方发的放风帖', { slice: 'fresh-air' })

    // 账号转游客帖（游客收件箱）、游客转账号帖（账号收件箱）、游客转第三方帖（第三方收件箱）
    store.emitSignal(existing.id, {
      slice: 'coffee', lat: ORIGIN.lat, lng: ORIGIN.lng, placeLabel: '楼下', note: '一杯', need: 1, ttlMinutes: 30, sourcePostId: gp.id,
    })
    store.emitSignal(guest.id, {
      slice: 'coffee', lat: ORIGIN.lat, lng: ORIGIN.lng, placeLabel: '楼下', note: '一杯', need: 1, ttlMinutes: 30, sourcePostId: tp.id,
    })
    advance(1000)
    store.emitSignal(guest.id, {
      slice: 'fresh-air', lat: ORIGIN.lat, lng: ORIGIN.lng, placeLabel: '公园', note: '走走', need: 1, ttlMinutes: 30, sourcePostId: pp.id,
    })

    const login = store.sendAuthCode({ provider: 'phone', identifier: phone, purpose: 'login_or_register' })
    store.authenticateWithCode({ guestVisitorId: guest.id, mergeGuestData: true, provider: 'phone', identifier: phone, code: login.demoCode! })

    // 两条合并后形成自转的 conversion 通知均被丢弃，导出与列表一致
    expect(all(existing.id).filter((x) => x.kind === 'conversion')).toHaveLength(0)
    expect(store.exportNotifications(existing.id).items.filter((x) => x.kind === 'conversion')).toHaveLength(0)

    // 第三方收件箱中的 conversion 保留，且内部 actorIds 中的 guestId 已替换为 targetId
    expect(all(third.id).filter((x) => x.kind === 'conversion')).toHaveLength(1)
    const exportedThird = store.exportNotifications(third.id).items.filter((x) => x.kind === 'conversion')
    expect(exportedThird).toHaveLength(1)
    expect(exportedThird[0]!.actorIds).toEqual([existing.id])
  })

  it('游客合并 L-5 回归：他人收件箱同帖同 like / favorite 去重合并，actor 仅保留在最新条', () => {
    const { store, mk, post, all, advance } = makeEnv()
    const phone = '13800138114'
    const guest0 = mk()
    const s0 = store.sendAuthCode({ visitorId: guest0.id, provider: 'phone', identifier: phone, purpose: 'upgrade' })
    const existing = store.upgradeGuestAccount(guest0.id, { provider: 'phone', identifier: phone, code: s0.demoCode! })
    const author = mk(), other = mk(), guest = mk()
    const p = post(author.id, '同帖去重测试')

    // existing 与 other 先在旧条目中点同感、existing 点收藏，随后作者标已读
    store.setPostLike(existing.id, p.id, true)
    store.setPostLike(other.id, p.id, true)
    store.setPostFavorite(existing.id, p.id, true)
    store.markNotificationsRead(author.id, 'all')

    // 之后 guest 对同一帖子点同感与收藏，产生新的未读条目
    advance(10_000)
    store.setPostLike(guest.id, p.id, true)
    store.setPostFavorite(guest.id, p.id, true)

    const login = store.sendAuthCode({ provider: 'phone', identifier: phone, purpose: 'login_or_register' })
    store.authenticateWithCode({ guestVisitorId: guest.id, mergeGuestData: true, provider: 'phone', identifier: phone, code: login.demoCode! })

    // favorite：旧条只含 existing，去重后移空被删，仅保留最新未读条 [existing]
    const favs = all(author.id).filter((x) => x.kind === 'favorite')
    expect(favs).toHaveLength(1)
    expect(favs[0]!.read).toBe(false)
    expect(favs[0]!.actorCount).toBe(1)
    expect(favs[0]!.actors.map((x) => x.id)).toEqual([existing.id])

    // like：最新未读条保留 [existing]，旧已读条移除 existing 后仅留 [other]
    const likes = all(author.id).filter((x) => x.kind === 'like')
    expect(likes).toHaveLength(2)
    const freshLike = likes.find((x) => !x.read)!
    const oldLike = likes.find((x) => x.read)!
    expect(freshLike.actors.map((x) => x.id)).toEqual([existing.id])
    expect(freshLike.actorCount).toBe(1)
    expect(oldLike.actors.map((x) => x.id)).toEqual([other.id])
    expect(oldLike.actorCount).toBe(1)
    expect(store.getNotificationUnread(author.id).reactions).toBe(2)
  })
})

describe('5. 保留期与上限裁剪', () => {
  it('超过 NOTIFICATION_RETENTION_DAYS 的通知在下一次写入时被丢弃', () => {
    const { store, mk, advance, all } = makeEnv()
    const me = mk(), a = mk(), b = mk()
    store.followUser(a.id, me.id)
    advance((NOTIFICATION_RETENTION_DAYS + 1) * DAY)
    store.followUser(b.id, me.id)
    const list = all(me.id)
    expect(list).toHaveLength(1)
    expect(list[0]!.actors[0]!.id).toBe(b.id)
  })

  it('超过 STORED_NOTIFICATIONS_MAX 时丢弃 updatedAt 最旧的', () => {
    const { store, mk, advance, post } = makeEnv()
    const me = mk(), p = post(me.id)
    // 每个评论者只发 1 条，避开评论频控
    for (let i = 0; i < STORED_NOTIFICATIONS_MAX + 20; i++) {
      advance(1000)
      store.createComment(mk().id, { postId: p.id, text: `评${i}` })
    }
    const stored = store.exportNotifications(me.id).items
    expect(stored.length).toBeLessThanOrEqual(STORED_NOTIFICATIONS_MAX)
    const newest = stored.map((x) => x.updatedAt).sort().at(-1)!
    expect(new Date(newest).getTime()).toBeGreaterThan(T0 + (STORED_NOTIFICATIONS_MAX + 10) * 1000 - 1)
  }, 30_000)
})

describe('6. getCommentContext', () => {
  function threadEnv() {
    const env = makeEnv()
    const { store, mk, post } = env
    const author = mk(), a = mk(), b = mk(), c = mk(), p = post(author.id)
    const top = store.createComment(a.id, { postId: p.id, text: '一级' })
    const replies = [] as ReturnType<FullStore['createComment']>[]
    for (let i = 0; i < COMMENT_REPLIES_PREVIEW + 3; i++) {
      env.advance(1000)
      replies.push(store.createComment(i % 2 ? b.id : c.id, { postId: p.id, text: `回复${i}`, replyToId: top.id }))
    }
    return { ...env, author, a, b, c, p, top, replies }
  }

  it('一级评论：thread.comment 为该评论，replies 为最早 PREVIEW 条，replyCount 与 listComments 一致', () => {
    const { store, author, p, top } = threadEnv()
    const ctx = store.getCommentContext(author.id, top.id)!
    expect(ctx).toMatchObject({ postId: p.id, targetId: top.id })
    expect(ctx.thread.comment.id).toBe(top.id)
    expect(ctx.thread.replies).toHaveLength(COMMENT_REPLIES_PREVIEW)
    const listed = store.listComments(author.id, p.id).threads.find((t) => t.comment.id === top.id)!
    expect(ctx.thread.replyCount).toBe(listed.replyCount)
    expect(ctx.thread.replies.map((r) => r.id)).toEqual(listed.replies.map((r) => r.id))
  })

  it('预览内的回复：不额外插入，总数 = PREVIEW', () => {
    const { store, author, top, replies } = threadEnv()
    const ctx = store.getCommentContext(author.id, replies[1]!.id)!
    expect(ctx.targetId).toBe(replies[1]!.id)
    expect(ctx.thread.comment.id).toBe(top.id)
    expect(ctx.thread.replies).toHaveLength(COMMENT_REPLIES_PREVIEW)
  })

  it('预览外的回复：按时间顺序插入，总数 PREVIEW + 1', () => {
    const { store, author, replies } = threadEnv()
    const target = replies[replies.length - 1]!
    const ctx = store.getCommentContext(author.id, target.id)!
    expect(ctx.thread.replies).toHaveLength(COMMENT_REPLIES_PREVIEW + 1)
    const ids = ctx.thread.replies.map((r) => r.id)
    expect(ids.at(-1)).toBe(target.id)
    const times = ctx.thread.replies.map((r) => r.createdAt)
    expect([...times].sort()).toEqual(times)
  })

  it('不存在 / 帖子不可见 / 拉黑 / 被举报隐藏 → null，不抛错；非法身份 unauthorized', () => {
    const { store, mk, author, a, p, top, replies } = threadEnv()
    expect(store.getCommentContext(author.id, 'nope')).toBeNull()
    expect(errOf(() => store.getCommentContext('ghost', top.id)).code).toBe('unauthorized')
    const viewer = mk()
    expect(store.getCommentContext(viewer.id, top.id)).not.toBeNull()
    store.block(viewer.id, a.id)
    expect(store.getCommentContext(viewer.id, top.id)).toBeNull()
    for (let i = 0; i < COMMENT_AUTO_HIDE_REPORTS; i++) store.report(mk().id, { targetType: 'comment', targetId: replies[0]!.id, reason: '广告' })
    expect(store.getCommentContext(author.id, replies[0]!.id)).toBeNull()
    for (let i = 0; i < POST_AUTO_HIDE_REPORTS; i++) store.report(mk().id, { targetType: 'post', targetId: p.id, reason: '广告' })
    expect(store.getCommentContext(mk().id, top.id)).toBeNull()
  })
})

describe('7. 分页游标', () => {
  it('默认 NOTIFICATIONS_PAGE_SIZE、上限 NOTIFICATIONS_LIMIT_MAX；updatedAt DESC, id ASC；翻页无重复无遗漏', () => {
    const { store, mk, advance } = makeEnv()
    const me = mk()
    const total = NOTIFICATIONS_PAGE_SIZE * 2 + 5
    for (let i = 0; i < total; i++) {
      if (i % 3 === 0) advance(1000) // 制造同毫秒并列
      store.followUser(mk().id, me.id)
    }
    const first = store.listNotifications(me.id, 'all')
    expect(first.items).toHaveLength(NOTIFICATIONS_PAGE_SIZE)
    expect(first.nextCursor).not.toBeNull()
    const seen: NotificationView[] = [...first.items]
    let cursor = first.nextCursor
    while (cursor) {
      const page = store.listNotifications(me.id, 'all', { cursor })
      seen.push(...page.items)
      cursor = page.nextCursor
    }
    expect(seen).toHaveLength(total)
    expect(new Set(seen.map((x) => x.id)).size).toBe(total)
    for (let i = 1; i < seen.length; i++) {
      const p = seen[i - 1]!, q = seen[i]!
      expect(p.updatedAt > q.updatedAt || (p.updatedAt === q.updatedAt && p.id < q.id)).toBe(true)
    }
    expect(store.listNotifications(me.id, 'all', { limit: NOTIFICATIONS_LIMIT_MAX + 50 }).items.length).toBeLessThanOrEqual(NOTIFICATIONS_LIMIT_MAX)
    // 读取不改变已读状态
    expect(store.getNotificationUnread(me.id).follows).toBe(total)
  })
})

describe('8. 本机持久化 restoreLocalNotifications / exportLocalNotifications', () => {
  const uid = () => `rn-${newId()}`
  const stored = (over: Record<string, unknown> = {}) => ({
    id: newId(), kind: 'follow', actorIds: [], postId: null, commentId: null, replyTargetId: null, signalId: null,
    read: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...over,
  })

  function recipient() {
    const v = globalStore.ensureVisitor({ id: uid(), ageConfirmedAt: new Date().toISOString() })
    return v.id
  }

  it('非数组 / 非对象入参不抛错', () => {
    const r = recipient()
    expect(() => restoreLocalNotifications(r, null)).not.toThrow()
    expect(() => restoreLocalNotifications(r, 'x')).not.toThrow()
    expect(() => restoreLocalNotifications(r, [])).not.toThrow()
    expect(exportLocalNotifications(r).items).toEqual([])
  })

  it('非法条目逐条丢弃，合法的保留；settings 只取五个布尔键', () => {
    const r = recipient()
    const a = recipient()
    const good = stored({ actorIds: [a] })
    const raw = {
      items: [
        good,
        stored({ kind: 'bogus' }),
        stored({ id: '' }),
        stored({ id: 'bad id with space!' }),
        stored({ createdAt: 'yesterday' }),
        stored({ updatedAt: '2026-13-45T00:00:00Z' }),
        stored({ actorIds: [a, a] }),
        stored({ actorIds: Array.from({ length: NOTIFICATION_ACTORS_MAX + 1 }, () => recipient()) }),
        stored({ updatedAt: new Date(Date.now() + 2 * DAY).toISOString() }),
        stored({ createdAt: new Date(Date.now() - (NOTIFICATION_RETENTION_DAYS + 1) * DAY).toISOString(), updatedAt: new Date(Date.now() - (NOTIFICATION_RETENTION_DAYS + 1) * DAY).toISOString() }),
        42,
        null,
        [],
      ],
      settings: { comments: true, reactions: 'yes', follows: false, junk: true, conversions: true },
    }
    restoreLocalNotifications(r, raw)
    const out = exportLocalNotifications(r)
    expect(out.items.map((x) => x.id)).toEqual([good.id])
    expect(out.settings).toEqual({ comments: true, reactions: false, follows: false, conversions: true, system: false })
    expect(Object.keys(out.settings).sort()).toEqual(['comments', 'conversions', 'follows', 'reactions', 'system'])
  })

  it('条目上限 STORED_NOTIFICATIONS_MAX；重复 id 不重复导入', () => {
    const r = recipient()
    const dup = stored()
    const items = [dup, dup, ...Array.from({ length: STORED_NOTIFICATIONS_MAX + 30 }, () => stored())]
    restoreLocalNotifications(r, { items, settings: {} })
    const out = exportLocalNotifications(r).items
    expect(out.length).toBeLessThanOrEqual(STORED_NOTIFICATIONS_MAX)
    expect(new Set(out.map((x) => x.id)).size).toBe(out.length)
  })

  it('导出的记录不含坐标键与凭证、文本快照字段（且确实导出了非空数据）', () => {
    const r = recipient()
    const a = recipient()
    restoreLocalNotifications(r, { items: [stored({ actorIds: [a] })], settings: {} })
    expect(exportLocalNotifications(r).items).toHaveLength(1)
    const keys = keysDeep(exportLocalNotifications(r))
    for (const k of [...COORD_KEYS, 'excerpt', 'text', 'phone', 'email', 'token', 'code']) expect(keys.has(k), k).toBe(false)
  })
})

describe('9. 隐私守卫：视图 JSON 不含坐标键与高精度经纬度', () => {
  it('六类通知、分页、未读、上下文的全部键中无坐标字段，字符串中无高精度数字', () => {
    const { store, mk, post, signalInput, all } = makeEnv()
    const me = mk('我'), a = mk('甲'), b = mk('乙')
    const p = post(me.id, '想喝咖啡', { slice: 'coffee' })
    store.followUser(a.id, me.id)
    store.setPostLike(a.id, p.id, true)
    store.setPostFavorite(a.id, p.id, true)
    const top = store.createComment(a.id, { postId: p.id, text: '一级' })
    store.createComment(b.id, { postId: p.id, text: '回复', replyToId: top.id })
    store.createComment(me.id, { postId: p.id, text: '我也说', replyToId: top.id })
    store.emitSignal(b.id, signalInput(p.id))
    const payload = { page: store.listNotifications(me.id, 'all'), a: all(a.id), unread: store.getNotificationUnread(me.id), ctx: store.getCommentContext(me.id, top.id) }
    const keys = keysDeep(payload)
    for (const k of COORD_KEYS) expect(keys.has(k), `键 ${k}`).toBe(false)
    expect(JSON.stringify(payload)).not.toMatch(/-?\d{1,3}\.\d{4,}/)
    expect(payload.page.items.map((x) => x.kind).sort()).toEqual(['comment', 'conversion', 'favorite', 'follow', 'like'])
  })
})

describe('10. 站点适配器降级（DATA §34.4 site.ts）', () => {
  it('listNotifications 空页、未读全 0、markNotificationsRead 全 0、设置默认全 false、getCommentContext 为 null', async () => {
    const { createSiteApi } = await import('@/data/site')
    const { store } = makeEnv()
    const v = store.ensureVisitor({ id: 'site-v1', ageConfirmedAt: new Date(T0).toISOString() })
    const api = createSiteApi({ getKey: () => 'k', getVisitorId: () => v.id, demo: createLocalApi(store), fetch: (async () => new Response('{}', { status: 500 })) as typeof fetch })
    expect(await api.listNotifications(v.id, 'all')).toEqual({ items: [], nextCursor: null })
    const zero = { total: 0, comments: 0, reactions: 0, follows: 0, conversions: 0, system: 0 }
    expect(await api.getNotificationUnread(v.id)).toEqual(zero)
    expect(await api.markNotificationsRead(v.id, 'all')).toEqual(zero)
    const off = { comments: false, reactions: false, follows: false, conversions: false, system: false }
    expect(await api.getNotificationSettings(v.id)).toEqual(off)
    expect(await api.setNotificationSettings(v.id, { comments: true })).toEqual(off)
    expect(await api.getCommentContext(v.id, 'any')).toBeNull()
  })
})
