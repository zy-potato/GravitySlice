/**
 * M3.5-3c 转成信号契约（DATA §27）：内存实现与站点适配器（真实 createSiteApi + routes.mjs + 假数据库，帖子走站点）同一组用例。
 * 站点按 §27.4 断言：信号 sourcePostId 一律 null、帖子计数不变、帖子 id 不进任何站点请求。
 * 后半段是内存实现专属（seed 造已结束、到期、演示的转换；prune；恢复入口；signalDraftFromPost 纯函数）。
 */
import { afterEach, describe, expect, it } from 'vitest'

import { application } from '../../sites/functions/routes.mjs'
import { createLocalApi, type DataApi } from '@/data/api'
import { createSiteApi } from '@/data/site'
import {
  POST_AUTO_HIDE_REPORTS,
  SIGNAL_NOTE_MAX,
  SOURCE_POST_ID_MAX,
  createMemoryStore,
  exportLocalPostConversions,
  normalizeSourcePostId,
  restoreLocalPostConversions,
  signalDraftFromPost,
  store as globalStore,
  type DataStore,
  type EmitSignalInput,
  type MemoryStorePostConversions,
  type MemoryStorePostMarks,
  type MemoryStorePrune,
  type SeedSignalInput,
  type StoredPostConversion,
} from '@/data'
import { demoPostSourceFor, generateDemoSignals } from '@/demo'
import { SLICE_PHRASES } from '@/demo/phrases'
import { BASE } from '../support/contract-suite'
import { createSiteHarness, handlerFetch, type SiteApplication, type SiteHarness } from '../support/site-impl'

type Store = DataStore & MemoryStorePrune & MemoryStorePostMarks & MemoryStorePostConversions

const T0 = Date.UTC(2026, 10, 20, 4, 0, 0)
const MIN = 60 * 1000
const BAD_REF = '内容有误，换一个再试'

interface Ctx {
  api: DataApi
  store: Store
  mk: () => Promise<string>
  block: (by: string, target: string) => Promise<void>
  advance: (ms: number) => void
  now: () => number
  /** 站点适配器才有：发往站点的请求（URL、方法、体）与测试线束 */
  calls: Array<{ url: string; method: string; body: string }> | null
  h?: SiteHarness
}

interface Impl {
  name: string
  site: boolean
  create: () => Ctx
}

const memoryImpl: Impl = {
  name: '内存实现',
  site: false,
  create() {
    let t = T0
    const store = createMemoryStore({ now: () => t })
    const api = createLocalApi(store)
    let n = 0
    return {
      api, store, calls: null,
      block: async (by, target) => { store.block(by, target) },
      now: () => t,
      advance: (ms) => { t += ms },
      mk: async () => (await api.ensureVisitor({ id: `v${++n}`, ageConfirmedAt: new Date(t).toISOString() })).id,
    }
  },
}

const siteImpl: Impl = {
  name: '站点适配器（createSiteApi + routes.mjs + 假数据库，帖子与转换走站点）',
  site: true,
  create() {
    const h = createSiteHarness({ application: application as SiteApplication, startMs: T0 })
    const store = createMemoryStore({ now: h.now })
    const calls: NonNullable<Ctx['calls']> = []
    const viaHandler = handlerFetch(h.handler)
    let current: string | null = null
    const api = createSiteApi({
      getKey: (id) => h.identities.get(id)?.key ?? null,
      getVisitorId: () => current,
      demo: createLocalApi(store),
      fetch: ((input: unknown, init?: RequestInit) => {
        calls.push({ url: String(input), method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? init.body : '' })
        return viaHandler(input as RequestInfo, init)
      }) as typeof fetch,
    })
    return {
      api, store, calls, h,
      block: async (by, target) => { await api.block(by, target) },
      now: h.now,
      advance: h.advance,
      mk: async () => {
        const identity = h.newIdentity()
        h.identities.set(identity.id, identity)
        current = identity.id
        return (await api.ensureVisitor({ id: identity.id, ageConfirmedAt: new Date(h.now()).toISOString() })).id
      },
    }
  },
}

const IMPLS = [memoryImpl, siteImpl]

const signalInput = (slice: EmitSignalInput['slice'], sourcePostId?: string | null, extra: Partial<EmitSignalInput> = {}): EmitSignalInput => ({
  slice, lat: BASE.lat, lng: BASE.lng, placeLabel: '楼下', note: '一起坐坐', need: 1, ttlMinutes: 30, sourcePostId, ...extra,
})
const nearby = (api: DataApi, viewer: string, slice: EmitSignalInput['slice'] = 'coffee') =>
  api.getNearbySignals(viewer, { slice, origin: BASE, radiusMeters: 500 })
const countOf = async (api: DataApi, viewer: string, postId: string) => (await api.getPost(viewer, postId))?.signalCount

async function errOf(p: Promise<unknown>) {
  const err = await p.then(() => null, (e: unknown) => e)
  expect(err).toBeInstanceOf(Error)
  return err as Error & { code?: string; field?: string }
}

for (const impl of IMPLS) {
  describe(`${impl.name}：转成信号（DATA §27）`, () => {
    it('带引用发信号：按可见性读回 id（nearby、getSignal、listMySignals、emit 返回一致）', async () => {
      const { api, mk } = impl.create()
      const author = await mk()
      const owner = await mk()
      const viewer = await mk()
      const post = await api.createPost(author, { text: '周末想去喝咖啡', slice: 'coffee' })
      const emitted = await api.emitSignal(owner, signalInput('coffee', post.id))
      expect(emitted.sourcePostId).toBe(post.id)
      expect((await api.getSignal(viewer, emitted.id))?.sourcePostId).toBe(post.id)
      expect((await api.listMySignals(owner))[0]?.sourcePostId).toBe(post.id)
      const list = await nearby(api, viewer)
      expect(list).toHaveLength(1)
      expect(list[0]?.sourcePostId).toBe(post.id)
    })

    it('没有引用的信号 sourcePostId 为 null（缺省、null、空串都一样）', async () => {
      const { api, mk } = impl.create()
      const owner = await mk()
      const a = await api.emitSignal(owner, signalInput('coffee'))
      const b = await api.emitSignal(owner, signalInput('fresh-air', null))
      const c = await api.emitSignal(owner, signalInput('meal', ''))
      expect([a, b, c].map((s) => s.sourcePostId)).toEqual([null, null, null])
    })

    it('帖子不存在、被举报隐藏、与作者拉黑（两个方向）：照发不带引用，不报错，计数不变', async () => {
      const { api, store, block, mk } = impl.create()
      const author = await mk()
      const me = await mk()
      const missing = await api.emitSignal(me, signalInput('coffee', 'no-such-post'))
      expect(missing.sourcePostId).toBeNull()

      const hidden = await api.createPost(author, { text: '会被隐藏' })
      for (let i = 0; i < POST_AUTO_HIDE_REPORTS; i++) {
        await api.report(await mk(), { targetType: 'post', targetId: hidden.id, reason: '广告' })
      }
      const second = await api.emitSignal(me, signalInput('fresh-air', hidden.id))
      expect(second.sourcePostId).toBeNull()
      await api.collapseSignal(me, missing.id) // 腾出名额（合计上限 3 条）
      await api.collapseSignal(me, second.id)

      const mine = await api.createPost(author, { text: '我拉黑了作者' })
      await block(me, author)
      expect((await api.emitSignal(me, signalInput('meal', mine.id))).sourcePostId).toBeNull()
      if (!impl.site) store.prune({ visitorIds: [] })
      // 对方拉黑我（反方向）
      const other = await mk()
      const post2 = await api.createPost(other, { text: '被对方拉黑' })
      await block(other, me)
      expect((await api.emitSignal(me, signalInput('basketball', post2.id))).sourcePostId).toBeNull()
      // 不可见帖子不登记转换：计数都是 0（用作者自己看，作者没拉黑自己）
      expect(await countOf(api, author, mine.id)).toBe(0)
      expect(await countOf(api, other, post2.id)).toBe(0)
    })

    it('引用不放宽任何限制：每切片 1 条、合计上限、敏感词照旧拒绝', async () => {
      const { api, mk } = impl.create()
      const author = await mk()
      const me = await mk()
      const post = await api.createPost(author, { text: 'x', slice: 'coffee' })
      await api.emitSignal(me, signalInput('coffee', post.id))
      expect(await errOf(api.emitSignal(me, signalInput('coffee', post.id)))).toMatchObject({ code: 'conflict' })
      await api.emitSignal(me, signalInput('fresh-air', post.id))
      await api.emitSignal(me, signalInput('meal', post.id))
      expect(await errOf(api.emitSignal(me, signalInput('basketball', post.id)))).toMatchObject({ code: 'conflict' })
      // 被拒的发出不登记转换
      expect(await countOf(api, author, post.id)).toBe(3)
    })

    it(`引用结构不合法（超过 ${SOURCE_POST_ID_MAX} 位、非字符串）：invalid_input「${BAD_REF}」，不带 field；恰好 ${SOURCE_POST_ID_MAX} 位照发`, async () => {
      const { api, mk } = impl.create()
      const me = await mk()
      for (const bad of ['x'.repeat(SOURCE_POST_ID_MAX + 1), 123, {}, ['a'], true]) {
        const err = await errOf(api.emitSignal(me, signalInput('coffee', bad as never)))
        expect(err).toMatchObject({ code: 'invalid_input', message: BAD_REF })
        expect(err.field).toBeUndefined()
      }
      // 失败不占名额
      expect(await api.listMySignals(me)).toHaveLength(0)
      const ok = await api.emitSignal(me, signalInput('coffee', 'x'.repeat(SOURCE_POST_ID_MAX)))
      expect(ok.sourcePostId).toBeNull() // 帖子不存在
    })

    it('计数：转出后加 1，多个访客各算一次；收起或到期后仍计入', async () => {
      const ctx = impl.create()
      const { api, mk } = ctx
      const author = await mk()
      const a = await mk()
      const b = await mk()
      const post = await api.createPost(author, { text: '热帖', slice: 'coffee' })
      expect(post.signalCount).toBe(0)
      const first = await api.emitSignal(a, signalInput('coffee', post.id))
      expect(await countOf(api, b, post.id)).toBe(1)
      await api.emitSignal(b, signalInput('coffee', post.id))
      expect(await countOf(api, author, post.id)).toBe(2)
      // 同一个人换一个切片再转，是另一条信号，累计
      await api.emitSignal(a, signalInput('fresh-air', post.id))
      expect(await countOf(api, author, post.id)).toBe(3)
      // 收起、到期都不减
      await api.collapseSignal(a, first.id)
      ctx.advance(31 * MIN)
      expect(await countOf(api, author, post.id)).toBe(3)
      // 列表视图里的计数一致
      const listed = (await api.listPosts(author, { sort: 'latest' })).items.find((p) => p.id === post.id)
      expect(listed?.signalCount).toBe(3)
    })

    it('拉黑转出者不影响计数（总数口径，不暴露是谁）', async () => {
      const { api, block, mk } = impl.create()
      const author = await mk()
      const a = await mk()
      const viewer = await mk()
      const post = await api.createPost(author, { text: 'x', slice: 'coffee' })
      await api.emitSignal(a, signalInput('coffee', post.id))
      await block(author, a)
      await block(viewer, a)
      expect(await countOf(api, viewer, post.id)).toBe(1)
    })

    it('原帖被举报隐藏或拉黑后，信号读成 null、信号照在；删帖后读成 null 且信号不受影响、计数随帖子消失', async () => {
      const { api, block, mk } = impl.create()
      const author = await mk()
      const owner = await mk()
      const viewer = await mk()
      const post = await api.createPost(author, { text: '原帖', slice: 'coffee' })
      const sig = await api.emitSignal(owner, signalInput('coffee', post.id))
      expect((await api.getSignal(viewer, sig.id))?.sourcePostId).toBe(post.id)

      // 查看者拉黑作者：对他读成 null，对别人仍可见
      await block(viewer, author)
      expect((await api.getSignal(viewer, sig.id))?.sourcePostId).toBeNull()
      const bystander = await mk()
      expect((await api.getSignal(bystander, sig.id))?.sourcePostId).toBe(post.id)

      // 举报隐藏（3 人）：所有人读成 null
      for (let i = 0; i < POST_AUTO_HIDE_REPORTS; i++) await api.report(await mk(), { targetType: 'post', targetId: post.id, reason: 'x' })
      expect((await api.getSignal(bystander, sig.id))?.sourcePostId).toBeNull()
      expect((await nearby(api, bystander))[0]?.sourcePostId).toBeNull()
      expect((await api.listMySignals(owner))[0]?.sourcePostId).toBeNull()

      // 另一篇：删帖
      const second = await api.createPost(author, { text: '另一篇' })
      const sig2 = await api.emitSignal(owner, signalInput('fresh-air', second.id))
      await api.deletePost(author, second.id)
      expect((await api.getSignal(bystander, sig2.id))?.sourcePostId).toBeNull()
      expect((await api.getSignal(owner, sig2.id))?.status).toBe('active')
      expect(await api.getPost(bystander, second.id)).toBeNull()
    })

    it('本人举报的帖子对本人读成 null，别人不受影响', async () => {
      const { api, mk } = impl.create()
      const author = await mk()
      const owner = await mk()
      const reporter = await mk()
      const post = await api.createPost(author, { text: 'x', slice: 'coffee' })
      const sig = await api.emitSignal(owner, signalInput('coffee', post.id))
      await api.report(reporter, { targetType: 'post', targetId: post.id, reason: 'x' })
      expect((await api.getSignal(reporter, sig.id))?.sourcePostId).toBeNull()
      expect((await api.getSignal(owner, sig.id))?.sourcePostId).toBe(post.id)
    })

    it('视图里没有坐标字段、没有谁转的字段（SignalView、PostView 递归键名）', async () => {
      const { api, mk } = impl.create()
      const author = await mk()
      const owner = await mk()
      const post = await api.createPost(author, { text: 'x', slice: 'coffee' })
      await api.emitSignal(owner, signalInput('coffee', post.id))
      const views = [await nearby(api, author), await api.listMySignals(owner), await api.getPost(author, post.id)]
      const walk = (v: unknown, out: string[] = []): string[] => {
        if (Array.isArray(v)) v.forEach((x) => walk(x, out))
        else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); walk(x, out) }
        return out
      }
      const FORBIDDEN = /^(lat|lng|latitude|longitude|lon|coords|location|position|geo|x|y|cellLat|cellLng)$|converter|convertedBy|conversions|signalIds/i
      for (const view of views) for (const key of walk(view)) expect(key, `出现字段 ${key}`).not.toMatch(FORBIDDEN)
    })
  })
}

describe('站点适配器：站点帖与演示帖转信号分流、零额外查库（DATA §30、3c L-4）', () => {
  it('站点帖转成信号：带 sourcePostId 发往站点并计入 post_conversions；演示帖 id 不进任何站点请求', async () => {
    const { api, mk, calls, h } = siteImpl.create()
    const author = await mk()
    const me = await mk()
    const post = await api.createPost(author, { text: '一篇帖子', slice: 'coffee' })
    calls!.length = 0
    const sig = await api.emitSignal(me, signalInput('coffee', post.id))
    expect(sig.sourcePostId).toBe(post.id)
    expect((await api.getPost(author, post.id))?.signalCount).toBe(1)
    expect(h!.fake.dump('post_conversions')).toHaveLength(1)
    const emit = calls!.find((c) => c.method === 'POST' && /\/signals$/.test(c.url))
    expect(emit).toBeDefined()
    expect(JSON.parse(emit!.body)).toMatchObject({ sourcePostId: post.id })

    // 演示帖转成信号：demo-* 不进任何站点请求，站点信号 sourcePostId 为 null
    calls!.length = 0
    const demoSig = await api.emitSignal(me, signalInput('fresh-air', 'demo-p-sh-0'))
    expect(demoSig.sourcePostId).toBeNull()
    const emitDemo = calls!.find((c) => c.method === 'POST' && /\/signals$/.test(c.url))
    expect(emitDemo).toBeDefined()
    expect(JSON.parse(emitDemo!.body)).not.toHaveProperty('sourcePostId')
    for (const c of calls!) {
      expect(c.url, c.url).not.toContain('demo-p-sh-0')
      expect(c.body, c.url).not.toContain('demo-p-sh-0')
    }
  })

  it('无引用信号读取（nearby、getSignal、listMySignals）：对 posts 表零查询（3c L-4）', async () => {
    const { api, mk, h } = siteImpl.create()
    const owner = await mk()
    const viewer = await mk()
    const sig = await api.emitSignal(owner, signalInput('coffee'))
    const client = h!.fake.client as { from: (t: string) => unknown }
    const origFrom = client.from.bind(client)
    const touched: string[] = []
    client.from = (table: string) => {
      touched.push(table)
      return origFrom(table)
    }
    try {
      await nearby(api, viewer)
      await api.getSignal(viewer, sig.id)
      await api.listMySignals(owner)
    } finally {
      client.from = origFrom
    }
    expect(touched.filter((t) => t === 'posts')).toEqual([])
  })

  it('坏引用在站点适配器里同样 invalid_input，且不发出任何信号请求', async () => {
    const { api, mk, calls } = siteImpl.create()
    const me = await mk()
    calls!.length = 0
    const err = await errOf(api.emitSignal(me, signalInput('coffee', 'x'.repeat(SOURCE_POST_ID_MAX + 1))))
    expect(err).toMatchObject({ code: 'invalid_input', message: BAD_REF })
    expect(calls!.filter((c) => /\/signals$/.test(c.url) && c.method === 'POST')).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// 内存实现专属：seed 造转换、prune、导出
// ---------------------------------------------------------------------------------------------------------------------

function makeStore() {
  let t = T0
  const store = createMemoryStore({ now: () => t })
  const api = createLocalApi(store)
  const ok = new Date(T0).toISOString()
  store.seed({
    visitors: [
      { id: 'author', ageConfirmedAt: ok },
      { id: 'real1', ageConfirmedAt: ok },
      { id: 'real2', ageConfirmedAt: ok },
      { id: 'demo1', isDemo: true, ageConfirmedAt: ok },
    ],
    posts: [{ id: 'p1', visitorId: 'author', text: '原帖', slice: 'coffee', signalCount: 5 }],
  })
  return { store, api, advance: (ms: number) => { t += ms } }
}

const seedSig = (id: string, visitorId: string, extra: Record<string, unknown> = {}) => ({
  id, visitorId, slice: 'coffee' as const, lat: BASE.lat, lng: BASE.lng, placeLabel: '楼下', note: '一起', need: 1, ttlMinutes: 30 as const,
  sourcePostId: 'p1', createdAt: new Date(T0).toISOString(), ...extra,
})

describe('内存实现：公开入参 isDemo 的引用不计入（code review S-1）', () => {
  it('真实访客 emitSignal({ isDemo: true, sourcePostId })：signalCount 不变，导出里没有这条信号', async () => {
    const { store, api } = makeStore()
    const before = (await countOf(api, 'real2', 'p1')) ?? 0
    const sig = await api.emitSignal('real1', signalInput('coffee', 'p1', { isDemo: true }))
    expect(sig.isDemo).toBe(true)
    expect(await countOf(api, 'real2', 'p1')).toBe(before)
    expect(store.exportPostConversions('real1').map((r) => r.signalId)).not.toContain(sig.id)
    expect(store.exportPostConversions('real1')).toEqual([])
    // 对照：同一访客的非演示信号照常计入
    const real = await api.emitSignal('real1', signalInput('meal', 'p1'))
    expect(await countOf(api, 'real2', 'p1')).toBe(before + 1)
    expect(store.exportPostConversions('real1').map((r) => r.signalId)).toEqual([real.id])
  })
})

describe('内存实现：计数口径（seed）', () => {
  it('预置值 + 真实访客转换，含已结束与已到期；演示信号与演示访客的引用不计入', async () => {
    const { store, api } = makeStore()
    store.seed({
      signals: [
        seedSig('s-active', 'real1'),
        seedSig('s-ended', 'real2', { createdAt: new Date(T0 - 3600_000).toISOString(), expiresAt: new Date(T0 - 1800_000).toISOString() }),
        seedSig('s-demo-flag', 'real1', { isDemo: true, slice: 'fresh-air' }),
        seedSig('s-demo-visitor', 'demo1', { slice: 'meal' }),
      ],
    })
    // 5 预置 + 2 条真实（含到期那条）；两条演示不计
    expect(await countOf(api, 'real1', 'p1')).toBe(7)
    expect(store.exportPostConversions('real1').map((r) => r.signalId)).toEqual(['s-active'])
    expect(store.exportPostConversions('real2').map((r) => r.signalId)).toEqual(['s-ended'])
    expect(store.exportPostConversions('demo1')).toEqual([])
  })

  it('同 signalId 去重：重复 seed 不重复计数；导入两次也只算一次', async () => {
    const { store, api } = makeStore()
    store.seed({ signals: [seedSig('dup', 'real1')] })
    store.seed({ signals: [seedSig('dup', 'real1')] })
    expect(await countOf(api, 'author', 'p1')).toBe(6)
    const rec: StoredPostConversion = { postId: 'p1', signalId: 'dup', at: new Date(T0).toISOString() }
    store.importPostConversions('real1', [rec, rec])
    expect(await countOf(api, 'author', 'p1')).toBe(6)
  })

  it('seed 引用只做结构校验、原样记下：帖子不存在读成 null，同 id 帖子出现后读回', async () => {
    const { store, api } = makeStore()
    store.seed({ signals: [seedSig('late', 'real1', { sourcePostId: 'p-later' })] })
    expect((await api.getSignal('real2', 'late'))?.sourcePostId).toBeNull()
    store.seed({ posts: [{ id: 'p-later', visitorId: 'author', text: '后来才有' }] })
    expect((await api.getSignal('real2', 'late'))?.sourcePostId).toBe('p-later')
    expect(() => store.seed({ signals: [seedSig('bad', 'real1', { sourcePostId: 'x'.repeat(65) })] })).toThrow()
  })

  it('删帖连带删转换记录；同 id 帖子重建后计数从预置值重新起算', async () => {
    const { store, api } = makeStore()
    store.seed({ signals: [seedSig('s1', 'real1')] })
    expect(store.exportPostConversions('real1')).toHaveLength(1)
    await api.deletePost('author', 'p1')
    expect(store.exportPostConversions('real1')).toEqual([])
    store.seed({ posts: [{ id: 'p1', visitorId: 'author', text: '重建', signalCount: 0 }] })
    expect(await countOf(api, 'real2', 'p1')).toBe(0)
    expect((await api.getSignal('real2', 's1'))?.sourcePostId).toBe('p1') // 信号还在，引用随同 id 帖子恢复
  })

  it('prune：真实访客的转换记录保留（清帖子或清信号后），演示访客的清掉；清访客连带清其记录', async () => {
    const { store, api } = makeStore()
    store.seed({ signals: [seedSig('s1', 'real1'), seedSig('s2', 'real2', { slice: 'fresh-air' })] })
    store.importPostConversions('demo1', [{ postId: 'p1', signalId: 'sd', at: new Date(T0).toISOString() }])
    expect(store.exportPostConversions('demo1')).toHaveLength(1)

    store.prune({ postIds: ['p1'] })
    expect(store.exportPostConversions('real1')).toHaveLength(1)
    expect(store.exportPostConversions('real2')).toHaveLength(1)
    expect(store.exportPostConversions('demo1')).toEqual([])

    store.prune({ signalIds: ['s1'] })
    expect(store.exportPostConversions('real1')).toHaveLength(1) // 信号被清，真实访客的记录仍保留（计数累计）

    store.prune({ visitorIds: ['real2'] })
    expect(store.exportPostConversions('real2')).toEqual([])
    // 帖子清掉后重建：保留的真实记录继续计入
    store.seed({ posts: [{ id: 'p1', visitorId: 'author', text: '重建', signalCount: 0 }] })
    expect(await countOf(api, 'author', 'p1')).toBe(1)
  })

  it('导出只含本人记录，按 at 降序、同刻按 signalId；记录里没有坐标字段', () => {
    const { store } = makeStore()
    const iso = (min: number) => new Date(T0 - min * MIN).toISOString()
    store.importPostConversions('real1', [
      { postId: 'p1', signalId: 'b', at: iso(5) },
      { postId: 'p1', signalId: 'a', at: iso(5) },
      { postId: 'p1', signalId: 'c', at: iso(1) },
    ])
    store.importPostConversions('real2', [{ postId: 'p1', signalId: 'z', at: iso(0) }])
    const out = store.exportPostConversions('real1')
    expect(out.map((r) => r.signalId)).toEqual(['c', 'a', 'b'])
    for (const r of out) expect(Object.keys(r).sort()).toEqual(['at', 'postId', 'signalId'])
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// restoreLocalPostConversions / exportLocalPostConversions（默认单例 store）
// ---------------------------------------------------------------------------------------------------------------------

describe('restoreLocalPostConversions / exportLocalPostConversions（DATA §27.2）', () => {
  const api = createLocalApi(globalStore)
  const visitors: string[] = []
  const postIds: string[] = []
  let seq = 0
  const uid = (k: string) => `conv-${k}-${Date.now().toString(36)}-${++seq}`
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
  const newVisitor = async () => {
    const id = uid('v')
    visitors.push(id)
    await api.ensureVisitor({ id, ageConfirmedAt: new Date().toISOString() })
    return id
  }
  const rec = (postId: string, signalId = uid('s'), at = ago(5000)): StoredPostConversion => ({ postId, signalId, at })

  afterEach(() => {
    globalStore.prune({ visitorIds: visitors.splice(0), postIds: postIds.splice(0) })
  })

  it('恢复后计数含这些记录；帖子此刻不存在的也收下，帖子稍后出现时计入', async () => {
    const author = await newVisitor()
    const me = await newVisitor()
    const pid = uid('p')
    postIds.push(pid)
    restoreLocalPostConversions(me, [rec(pid), rec(pid)])
    expect(exportLocalPostConversions(me)).toHaveLength(2)
    globalStore.seed({ posts: [{ id: pid, visitorId: author, text: '稍后才有', signalCount: 3 }] })
    expect(await countOf(api, author, pid)).toBe(5)
  })

  it('幂等：恢复两次与一次相同；同 signalId 已有的保持原样（不被新时间覆盖）', async () => {
    const me = await newVisitor()
    const pid = uid('p')
    const r = rec(pid, uid('s'), ago(9000))
    restoreLocalPostConversions(me, [r])
    const once = exportLocalPostConversions(me)
    restoreLocalPostConversions(me, [r])
    restoreLocalPostConversions(me, [{ ...r, postId: 'other-post', at: ago(1000) }])
    expect(exportLocalPostConversions(me)).toEqual(once)
    // 同一批里同 signalId 只收第一条
    const sid = uid('s')
    restoreLocalPostConversions(me, [rec(pid, sid, ago(100)), rec('other', sid, ago(50))])
    expect(exportLocalPostConversions(me).filter((x) => x.signalId === sid)).toEqual([{ postId: pid, signalId: sid, at: expect.any(String) }])
    expect(exportLocalPostConversions(me).find((x) => x.signalId === sid)?.postId).toBe(pid)
  })

  it('坏记录只丢那条：空 id、超 64 位、非字符串、非 ISO、未来超过 24 小时、非对象、缺字段', async () => {
    const me = await newVisitor()
    const pid = uid('p')
    const good = rec(pid)
    const good64 = rec('p'.repeat(64), 's'.repeat(64))
    const near = rec(pid, uid('s'), new Date(Date.now() + 3600_000).toISOString()) // 未来 1 小时在容差内
    restoreLocalPostConversions(me, [
      { postId: '', signalId: uid('s'), at: ago(1000) },
      { postId: pid, signalId: '', at: ago(1000) },
      { postId: 'x'.repeat(65), signalId: uid('s'), at: ago(1000) },
      { postId: pid, signalId: 'y'.repeat(65), at: ago(1000) },
      { postId: 123 as never, signalId: uid('s'), at: ago(1000) },
      { postId: pid, signalId: uid('s'), at: '2026-11-15' },
      { postId: pid, signalId: uid('s'), at: 'yesterday' },
      { postId: pid, signalId: uid('s'), at: new Date(Date.now() + 48 * 3600_000).toISOString() },
      { postId: pid, signalId: uid('s') } as never,
      null as never,
      'str' as never,
      42 as never,
      good, good64, near,
    ])
    const ids = exportLocalPostConversions(me).map((x) => x.signalId).sort()
    expect(ids).toEqual([good.signalId, good64.signalId, near.signalId].sort())
  })

  it('入参不是数组：忽略；先截到 500 条再校验', async () => {
    const me = await newVisitor()
    const pid = uid('p')
    for (const bad of [null, undefined, 'x', 7, {}, { length: 3 }]) restoreLocalPostConversions(me, bad as never)
    expect(exportLocalPostConversions(me)).toEqual([])
    // 前 500 条里有 10 条坏的，后面还有 5 条好的：好的不会因为前面的坏记录被「顶」进来
    const records: StoredPostConversion[] = []
    for (let i = 0; i < 10; i++) records.push({ postId: '', signalId: uid('s'), at: ago(1000) })
    for (let i = 0; i < 490; i++) records.push(rec(pid, `c500-${seq}-${i}`))
    for (let i = 0; i < 5; i++) records.push(rec(pid, `beyond-${seq}-${i}`))
    restoreLocalPostConversions(me, records)
    const out = exportLocalPostConversions(me)
    expect(out).toHaveLength(490)
    expect(out.some((x) => x.signalId.startsWith('beyond-'))).toBe(false)
  })

  it('只导出、只恢复本人；访客在本机不存在时什么都不做', async () => {
    const a = await newVisitor()
    const b = await newVisitor()
    const pid = uid('p')
    restoreLocalPostConversions(a, [rec(pid)])
    expect(exportLocalPostConversions(a)).toHaveLength(1)
    expect(exportLocalPostConversions(b)).toEqual([])
    const ghost = uid('ghost')
    restoreLocalPostConversions(ghost, [rec(pid)])
    expect(exportLocalPostConversions(ghost)).toEqual([])
    // 幽灵访客的记录没有悄悄进入计数
    const author = await newVisitor()
    globalStore.seed({ posts: [{ id: pid, visitorId: author, text: 'x' }] })
    postIds.push(pid)
    expect(await countOf(api, author, pid)).toBe(1)
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// 纯函数
// ---------------------------------------------------------------------------------------------------------------------

describe('signalDraftFromPost（DATA §27.1）', () => {
  const post = (over: Partial<Parameters<typeof signalDraftFromPost>[0]> = {}) =>
    ({ title: null, text: '', slice: null, placeId: null, ...over }) as Parameters<typeof signalDraftFromPost>[0]
  const len = (s: string) => [...s].length

  it('固定字段：need 1、ttl 30；slice 与 placeId 取自帖子', () => {
    expect(signalDraftFromPost(post({ title: '标题', slice: 'coffee', placeId: 'sh-people-square' }))).toEqual({
      slice: 'coffee', note: '标题', placeId: 'sh-people-square', need: 1, ttlMinutes: 30,
    })
    expect(signalDraftFromPost(post({ title: '标题' }))).toMatchObject({ slice: null, placeId: null })
  })

  it('标题优先；没有标题用正文第一个非空行', () => {
    expect(signalDraftFromPost(post({ title: '  下班喝一杯  ', text: '正文第一行' })).note).toBe('下班喝一杯')
    expect(signalDraftFromPost(post({ title: null, text: '\n\n  \n第一行内容\n第二行' })).note).toBe('第一行内容')
    expect(signalDraftFromPost(post({ title: '', text: '正文' })).note).toBe('正文')
    expect(signalDraftFromPost(post({ title: '   ', text: '正文' })).note).toBe('正文')
    // 各种换行符都算换行
    for (const nl of ['\r\n', '\r', '\u2028', '\u2029', '\u0085']) {
      expect(signalDraftFromPost(post({ text: `甲${nl}乙` })).note).toBe('甲')
    }
  })

  it('空白与换行并成一个空格，去首尾空白；看不见的字符与 C0/C1 控制字符先去掉（3c L-1）', () => {
    expect(signalDraftFromPost(post({ title: '  下班\t\t喝  一杯 ' })).note).toBe('下班 喝 一杯')
    expect(signalDraftFromPost(post({ title: '\u200b\u202e隐\u200d形\ufeff' })).note).not.toMatch(/[\u200b\u202e\ufeff]/)
    expect(signalDraftFromPost(post({ title: '\u200b\u200b', text: '\u200b' })).note).toBe('')
    expect(signalDraftFromPost(post({ title: '下\u0000班\u0007喝\u001b杯\u007f咖\u009b啡' })).note).toBe('下班喝杯咖啡')
    expect(signalDraftFromPost(post({ title: '\u0000\u0007\u001b', text: '正文正常' })).note).toBe('正文正常')
  })

  it('全空、只有空白与零宽字符、非字符串：note 为空串，不抛', () => {
    expect(signalDraftFromPost(post({ title: null, text: '' })).note).toBe('')
    expect(signalDraftFromPost(post({ title: '   ', text: ' \n \t ' })).note).toBe('')
    expect(signalDraftFromPost(post({ title: 5 as never, text: undefined as never })).note).toBe('')
    expect(signalDraftFromPost(null as never)).toEqual({ slice: null, note: '', placeId: null, need: 1, ttlMinutes: 30 })
    expect(signalDraftFromPost(undefined as never).note).toBe('')
  })

  it('标题只有表情修饰符时不当作标题，退回正文第一行', () => {
    expect(signalDraftFromPost(post({ title: '️', text: '正文来了' })).note).toBe('正文来了')
  })

  it('slice 不在 SLICES 里按 null；placeId 空串按 null', () => {
    expect(signalDraftFromPost(post({ title: 'a', slice: 'nope' as never })).slice).toBeNull()
    expect(signalDraftFromPost(post({ title: 'a', placeId: '' })).placeId).toBeNull()
  })

  it(`超过 ${SIGNAL_NOTE_MAX} 字截断，恰好 ${SIGNAL_NOTE_MAX} 字不动；按码点计数`, () => {
    const exact = '字'.repeat(SIGNAL_NOTE_MAX)
    expect(signalDraftFromPost(post({ title: exact })).note).toBe(exact)
    expect(signalDraftFromPost(post({ title: exact + '多' })).note).toBe(exact)
    expect(len(signalDraftFromPost(post({ text: 'a'.repeat(500) })).note)).toBe(SIGNAL_NOTE_MAX)
    // 非中文字符与带音标的字母
    const latin = 'Québec café — meet at the lobby tomorrow morning please'
    expect(len(signalDraftFromPost(post({ title: latin })).note)).toBeLessThanOrEqual(SIGNAL_NOTE_MAX)
  })

  it('截断不切开表情：代理对、肤色、国旗、零宽连接符家庭、keycap；宁可少一个字', () => {
    const cases = ['😀', '👍🏽', '🇨🇳', '👨\u200d👩\u200d👧\u200d👦', '1️⃣', '❤️', '🧑🏽\u200d💻']
    for (const emoji of cases) {
      const pad = SIGNAL_NOTE_MAX - 1
      const note = signalDraftFromPost(post({ title: '字'.repeat(pad) + emoji + '尾' })).note
      expect(len(note), emoji).toBeLessThanOrEqual(SIGNAL_NOTE_MAX)
      // 要么整个表情在里面，要么完全不在，不留半个
      const withEmoji = '字'.repeat(pad) + emoji
      expect([withEmoji, '字'.repeat(pad)], emoji).toContain(note)
      // 孤立的代理项、孤立的零宽连接符、孤立的变体选择符都不应出现
      expect(note, emoji).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/)
      expect(note.endsWith('\u200d'), emoji).toBe(false)
    }
    // 截完尾部空白被去掉
    const note = signalDraftFromPost(post({ title: '字'.repeat(SIGNAL_NOTE_MAX - 1) + ' 后面还有' })).note
    expect(note).toBe('字'.repeat(SIGNAL_NOTE_MAX - 1))
  })

  it('截短时去掉结尾的半截标点：截到「，」「、」「「」「（」「—」「空格」都被去掉', () => {
    const pad = '字'.repeat(SIGNAL_NOTE_MAX - 1)
    for (const tail of ['，', '、', '；', '：', '「', '（', '《', '—', ',', '(']) {
      expect(signalDraftFromPost(post({ title: `${pad}${tail}后面还有` })).note, tail).toBe(pad)
    }
    // 去掉之后前面又是半截标点：一并去掉
    expect(signalDraftFromPost(post({ title: `${'字'.repeat(SIGNAL_NOTE_MAX - 3)}，「 ${'后面'.repeat(5)}` })).note).toBe('字'.repeat(SIGNAL_NOTE_MAX - 3))
    // 收尾的句号、问号、叹号、闭引号、闭括号、省略号保留
    for (const tail of ['。', '？', '！', '」', '）', '…']) {
      expect(signalDraftFromPost(post({ title: `${pad}${tail}后面还有` })).note, tail).toBe(`${pad}${tail}`)
    }
  })

  it('没有截短时结尾的「，」「「」原样保留（那是作者自己写的）', () => {
    expect(signalDraftFromPost(post({ title: '下班后一起，' })).note).toBe('下班后一起，')
    expect(signalDraftFromPost(post({ title: '一起去「' })).note).toBe('一起去「')
    // 恰好 40 字、结尾是逗号：没截短，保留
    const exact = '字'.repeat(SIGNAL_NOTE_MAX - 1) + '，'
    expect(signalDraftFromPost(post({ title: exact })).note).toBe(exact)
  })

  it('不过敏感词：只做整形（敏感词由 emitSignal 自己查）', () => {
    expect(signalDraftFromPost(post({ title: '加我微信 123' })).note).toBe('加我微信 123')
  })
})

describe('normalizeSourcePostId 与常量', () => {
  it('缺省、null、空串 → null；合法原样；超长或非字符串抛 invalid_input', () => {
    expect(normalizeSourcePostId(undefined)).toBeNull()
    expect(normalizeSourcePostId(null)).toBeNull()
    expect(normalizeSourcePostId('')).toBeNull()
    expect(normalizeSourcePostId('demo-p-sh-0')).toBe('demo-p-sh-0')
    expect(normalizeSourcePostId('x'.repeat(SOURCE_POST_ID_MAX))).toHaveLength(SOURCE_POST_ID_MAX)
    for (const bad of ['x'.repeat(SOURCE_POST_ID_MAX + 1), 0, 1, {}, [], false]) {
      expect(() => normalizeSourcePostId(bad)).toThrowError(BAD_REF)
    }
    expect(SIGNAL_NOTE_MAX).toBe(40)
    expect(SOURCE_POST_ID_MAX).toBe(64)
  })
})

describe('引用演示帖的演示信号（DATA §27.3）', () => {
  it('一句话用该切片的演示短语，不等于演示帖标题；切片与引用的帖子一致', () => {
    const seeded: SeedSignalInput[] = []
    const store = createMemoryStore({ now: () => T0 })
    const original = store.seed.bind(store)
    store.seed = (input) => {
      seeded.push(...(input.signals ?? []))
      return original(input)
    }
    generateDemoSignals({ origin: BASE, store, farCount: 0 })
    const cited = seeded.filter((x) => x.sourcePostId)
    expect(cited.length).toBeGreaterThanOrEqual(2)
    expect(cited.length).toBeLessThanOrEqual(3)
    for (const sig of cited) {
      expect(sig.isDemo).toBe(true)
      const source = demoPostSourceFor('sh', sig.slice)
      expect(sig.sourcePostId).toBe(source?.postId)
      expect(sig.note).not.toBe(source?.title)
      expect(SLICE_PHRASES[sig.slice].notes).toContain(sig.note)
    }
  })
})

describe('demoPostSourceFor（DATA §27.3）', () => {
  it('放风、咖啡、饭搭子各指向本城演示帖；未知城市按缺省城市；其他切片为 null', () => {
    const walk = demoPostSourceFor('sh', 'fresh-air')
    const coffee = demoPostSourceFor('sh', 'coffee')
    const meal = demoPostSourceFor('sh', 'meal')
    expect(walk).toMatchObject({ postId: 'demo-p-sh-16', slice: 'fresh-air' })
    expect(coffee).toMatchObject({ postId: 'demo-p-sh-0', slice: 'coffee' })
    expect(meal).toMatchObject({ postId: 'demo-p-sh-2', slice: 'meal' })
    for (const s of [walk, coffee, meal]) {
      expect(s!.title !== null || s!.text.length > 0).toBe(true)
      // 一句话从该帖得出，不超过上限
      const draft = signalDraftFromPost({ title: s!.title, text: s!.text, slice: s!.slice, placeId: null })
      expect(draft.note.length).toBeGreaterThan(0)
      expect([...draft.note].length).toBeLessThanOrEqual(SIGNAL_NOTE_MAX)
    }
    expect(demoPostSourceFor(null, 'coffee')?.postId).toBe('demo-p-sh-0')
    expect(demoPostSourceFor('not-a-city', 'coffee')?.postId).toBe('demo-p-sh-0')
    expect(demoPostSourceFor('sh', 'badminton')).toBeNull()
  })
})
