/**
 * V1.1-5 搜索契约单测（DATA.md §37）：searchPosts 校验/游标/频控/可见性/匹配排序/分页/无副作用/生命周期/site 降级，
 * 以及 src/lib/searchText.ts 三个文本工具。
 * 注：零宽 / 不可见字符一律写成 \uXXXX 转义。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  ACCOUNT_DELETION_COOLING_MS,
  DataError,
  POST_SEARCH_LIMIT_MAX,
  POST_SEARCH_MINUTE_LIMIT,
  POST_SEARCH_PAGE_SIZE,
  POST_SEARCH_QUERY_MAX,
  POST_SEARCH_TERMS_MAX,
  POST_SEARCH_WINDOW_MS,
  POST_AUTO_HIDE_REPORTS,
  USER_SEARCH_MINUTE_LIMIT,
  createLocalApi,
  createMemoryStore,
  createSiteApi,
  type AccountView,
  type DataStore,
  type MemoryStoreAccounts,
  type MemoryStorePrune,
  type PostSearchOptions,
  type PostSearchPage,
  type SeedPostInput,
  type ViewsContainNoCoordinates,
  type ViewsContainNoRawCredentials,
} from '@/data'
import { newId } from '@/lib/id'
import { PLACES } from '@/lib/places'
import { matchesAllTerms, normalizeSearchQuery, searchTerms } from '@/lib/searchText'
import { application } from '../../sites/functions/routes.mjs'
import { createSiteHarness, handlerFetch, type SiteApplication } from '../support/site-impl'

const T0 = Date.UTC(2026, 10, 25, 12, 0, 0)

type FullStore = DataStore & MemoryStorePrune & MemoryStoreAccounts

const _coordGuard: ViewsContainNoCoordinates = true
const _credGuard: ViewsContainNoRawCredentials = true
void _coordGuard
void _credGuard

afterEach(() => {
  vi.unstubAllGlobals()
})

function errOf(fn: () => unknown): DataError {
  try {
    fn()
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    return err as DataError
  }
  throw new Error('预期抛出 DataError')
}

function keysDeep(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => keysDeep(v, out))
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      out.add(k)
      keysDeep(v, out)
    }
  }
  return out
}

function makeEnv() {
  let t = T0
  const store = createMemoryStore({ now: () => t }) as FullStore
  const advance = (ms: number) => {
    t += ms
  }
  const isoAt = (offsetMs: number) => new Date(T0 + offsetMs).toISOString()
  let guestSeq = 0
  let phoneSeq = 0
  const makeGuest = (name = `访客${guestSeq + 1}`) =>
    store.ensureVisitor({ id: `g${++guestSeq}-${newId().slice(0, 8)}`, name, ageConfirmedAt: new Date(t).toISOString() })
  const makeFormal = (name: string): AccountView => {
    const guest = makeGuest(name)
    const phone = `138${String(1000_0000 + ++phoneSeq).slice(-8)}`
    const sent = store.sendAuthCode({ visitorId: guest.id, provider: 'phone', identifier: phone, purpose: 'upgrade' })
    return store.upgradeGuestAccount(guest.id, { provider: 'phone', identifier: phone, code: sent.demoCode!, nickname: name })
  }
  /** 直接 seed 帖子以精确控制 createdAt 与 id */
  const seedPost = (p: SeedPostInput) => store.seed({ posts: [p] }).posts[0]!
  return { store, advance, isoAt, makeGuest, makeFormal, seedPost, now: () => t }
}

describe('1. §37.1 常量', () => {
  it('常量取值与契约一致', () => {
    expect(POST_SEARCH_QUERY_MAX).toBe(20)
    expect(POST_SEARCH_TERMS_MAX).toBe(5)
    expect(POST_SEARCH_PAGE_SIZE).toBe(20)
    expect(POST_SEARCH_LIMIT_MAX).toBe(50)
    expect(POST_SEARCH_MINUTE_LIMIT).toBe(20)
    expect(POST_SEARCH_WINDOW_MS).toBe(60_000)
  })
})

describe('2. searchText 文本工具', () => {
  it('normalizeSearchQuery：去不可见字符、压空白、去首尾；非字符串给空串', () => {
    expect(normalizeSearchQuery('  ​咖﻿啡 ‮  拿铁\n\t店  ')).toBe('咖啡 拿铁 店')
    expect(normalizeSearchQuery('​⁠‏')).toBe('')
    expect(normalizeSearchQuery('')).toBe('')
    expect(normalizeSearchQuery(null as unknown as string)).toBe('')
    expect(normalizeSearchQuery(123 as unknown as string)).toBe('')
  })

  it('searchTerms：小写、去重保序、最多取前 5 个、空串为空数组', () => {
    expect(searchTerms('Coffee coffee COFFEE 拿铁')).toEqual(['coffee', '拿铁'])
    expect(searchTerms('a b c d e f g')).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(searchTerms('a a b b c c d d e e f')).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(searchTerms('')).toEqual([])
    expect(searchTerms(undefined as unknown as string)).toEqual([])
  })

  it('matchesAllTerms：AND 子串、忽略大小写与不可见字符；空词表恒真', () => {
    expect(matchesAllTerms('周末 Coffee 约起来', ['coffee', '周末'])).toBe(true)
    expect(matchesAllTerms('周末 Coffee 约起来', ['coffee', '篮球'])).toBe(false)
    expect(matchesAllTerms('咖​啡﻿店', ['咖啡'])).toBe(true)
    expect(matchesAllTerms('任何内容', [])).toBe(true)
    expect(matchesAllTerms('', [])).toBe(true)
    expect(matchesAllTerms('', ['x'])).toBe(false)
    expect(matchesAllTerms(undefined as unknown as string, ['x'])).toBe(false)
  })

  it('非中文与 emoji 文本也能命中', () => {
    expect(matchesAllTerms('Café au lait ☕ ひるごはん', searchTerms('CAFÉ ☕ ひる'))).toBe(true)
    expect(matchesAllTerms('مقهى لطيف', searchTerms('مقهى'))).toBe(true)
  })

  it('L-4：EMOJI_GLUE（ZWJ、变体选择符、旗帜标签）在搜索词与被搜文本两侧一致去掉', () => {
    const zwj = '\u{1F468}\u200D\u{1F4BB}' // 程序员 emoji（带 ZWJ）
    expect(matchesAllTerms(`今晚 ${zwj} 开黑`, searchTerms(zwj))).toBe(true)
    expect(matchesAllTerms('今晚 \u{1F468}\u{1F4BB} 开黑', searchTerms(zwj))).toBe(true) // 文本没有 ZWJ、词有
    expect(matchesAllTerms(`今晚 ${zwj} 开黑`, searchTerms('\u{1F468}\u{1F4BB}'))).toBe(true) // 词没有 ZWJ、文本有
    expect(matchesAllTerms('心 \u2764\uFE0F 动', searchTerms('\u2764'))).toBe(true)
    expect(matchesAllTerms('心 \u2764 动', searchTerms('\u2764\uFE0F'))).toBe(true)
    expect(searchTerms('\u200D \uFE0F')).toEqual([]) // 纯粘合符的词丢弃
    expect(searchTerms('\u2764\uFE0F \u2764')).toEqual(['\u2764']) // 去粘合符后重复的词去重
  })
})

describe('3. searchPosts 校验与错误文案（§37.2 ①②）', () => {
  it('未知访客 unauthorized', () => {
    const { store } = makeEnv()
    expect(errOf(() => store.searchPosts('ghost', '咖啡')).code).toBe('unauthorized')
  })

  it('空、纯空白、纯不可见字符、纯表情连接符、非字符串都是「请输入关键词」', () => {
    const { store, makeGuest } = makeEnv()
    const v = makeGuest()
    for (const bad of ['', '   ', '​﻿', '‍️', null, undefined, 42, {}]) {
      const err = errOf(() => store.searchPosts(v.id, bad as unknown as string))
      expect(err.code).toBe('invalid_input')
      expect(err.reason).toBe('请输入关键词')
    }
  })

  it('超 20 码点报「搜索词最多 20 字」，恰好 20 码点（含 emoji）通过；不可见字符不计', () => {
    const { store, makeGuest } = makeEnv()
    const v = makeGuest()
    const over = errOf(() => store.searchPosts(v.id, '字'.repeat(21)))
    expect(over.code).toBe('invalid_input')
    expect(over.reason).toBe('搜索词最多 20 字')
    expect(errOf(() => store.searchPosts(v.id, '😀'.repeat(21))).reason).toBe('搜索词最多 20 字')
    expect(() => store.searchPosts(v.id, '😀'.repeat(20))).not.toThrow()
    expect(() => store.searchPosts(v.id, `${'字'.repeat(20)}\u200B\u200B`)).not.toThrow()
  })

  it('非法 slice / sort 报「无效的搜索条件」；null 与缺省 slice 合法', () => {
    const { store, makeGuest } = makeEnv()
    const v = makeGuest()
    const cases: unknown[] = [{ slice: 'dating' }, { slice: 3 }, { slice: '' }, { sort: 'hot' }, { sort: 1 }, { sort: null }]
    for (const options of cases) {
      const err = errOf(() => store.searchPosts(v.id, '咖啡', options as PostSearchOptions))
      expect(err.code).toBe('invalid_input')
      expect(err.reason).toBe('无效的搜索条件')
    }
    expect(() => store.searchPosts(v.id, '咖啡', { slice: null })).not.toThrow()
    expect(() => store.searchPosts(v.id, '咖啡', { slice: 'coffee', sort: 'latest' })).not.toThrow()
  })

  it('options 非对象按 {} 处理；非法 limit 走 pageLimit 报错', () => {
    const { store, makeGuest } = makeEnv()
    const v = makeGuest()
    for (const options of [null, 'x', 5, true]) {
      expect(() => store.searchPosts(v.id, '咖啡', options as unknown as PostSearchOptions)).not.toThrow()
    }
    // 数值型 limit 与其它分页接口一致：夹到 [1, 50]，不报错
    for (const limit of [0, -1, 1.5]) {
      expect(() => store.searchPosts(v.id, '咖啡', { limit })).not.toThrow()
    }
    for (const limit of [Number.NaN, Number.POSITIVE_INFINITY, '5', {}]) {
      expect(errOf(() => store.searchPosts(v.id, '咖啡', { limit: limit as number })).code).toBe('invalid_input')
    }
  })

  it('校验失败（含非法 limit、坏游标）不扣频控次数', () => {
    const { store, makeGuest } = makeEnv()
    const v = makeGuest()
    for (let i = 0; i < 30; i += 1) {
      expect(() => store.searchPosts(v.id, '', {})).toThrow()
      expect(() => store.searchPosts(v.id, '咖啡', { limit: Number.NaN })).toThrow()
      expect(() => store.searchPosts(v.id, '咖啡', { slice: 'x' as never })).toThrow()
      expect(() => store.searchPosts(v.id, '咖啡', { cursor: 'bad' })).toThrow()
    }
    for (let i = 0; i < POST_SEARCH_MINUTE_LIMIT; i += 1) expect(() => store.searchPosts(v.id, '咖啡')).not.toThrow()
    expect(errOf(() => store.searchPosts(v.id, '咖啡')).code).toBe('rate_limited')
  })
})

describe('4. 游标绑定查询键（§37.2 ③）', () => {
  function seedMany(env: ReturnType<typeof makeEnv>, n = 5) {
    const author = env.makeGuest('作者')
    for (let i = 0; i < n; i += 1) {
      env.seedPost({ id: `c-${i}`, visitorId: author.id, text: `咖啡 ${i}`, slice: 'coffee', createdAt: env.isoAt(-i * 1000) })
    }
    return env.makeGuest('搜索者')
  }

  it('游标形如 p1.<16 位十六进制>.<rank>.<ms>.<id>，且不含搜索词原文', () => {
    const env = makeEnv()
    const viewer = seedMany(env)
    const page = env.store.searchPosts(viewer.id, '咖啡', { limit: 2 })
    expect(page.nextCursor).toMatch(/^p1\.[0-9a-f]{16}\.[0-2]\.\d+\.c-\d$/)
    expect(page.nextCursor).not.toContain('咖啡')
    expect(page.nextCursor).not.toContain(encodeURIComponent('咖啡'))
  })

  it('换词 / 换切片 / 换排序后拿旧游标翻页，一律「搜索条件已变化，请重新搜索」', () => {
    const env = makeEnv()
    const viewer = seedMany(env)
    const cursor = env.store.searchPosts(viewer.id, '咖啡', { limit: 2 }).nextCursor!
    for (const [q, opts] of [
      ['咖啡 0', {}],
      ['拿铁', {}],
      ['咖啡', { slice: 'coffee' }],
      ['咖啡', { sort: 'latest' }],
    ] as const) {
      const err = errOf(() => env.store.searchPosts(viewer.id, q, { ...opts, cursor }))
      expect(err.code).toBe('invalid_input')
      expect(err.reason).toBe('搜索条件已变化，请重新搜索')
    }
    // 词序、大小写、空白差异在规范化后同键：游标仍可用
    const same = env.store.searchPosts(viewer.id, '  咖啡  ', { cursor, limit: 2 })
    expect(same.items.length).toBe(2)
  })

  it('篡改与伪造游标一律拒绝（改键、改 rank、超长、非字符串、缺段）', () => {
    const env = makeEnv()
    const viewer = seedMany(env)
    const cursor = env.store.searchPosts(viewer.id, '咖啡', { limit: 2 }).nextCursor!
    const parts = cursor.split('.')
    const forged = [
      cursor.replace(/^p1\.[0-9a-f]{16}/, 'p1.0000000000000000'),
      `p2.${parts.slice(1).join('.')}`,
      [parts[0], parts[1], '3', parts[3], parts[4]].join('.'),
      [parts[0], parts[1], parts[2], 'abc', parts[4]].join('.'),
      `${cursor}${'x'.repeat(200)}`,
      parts.slice(0, 4).join('.'),
      'bad',
      '',
      '   ',
    ]
    for (const bad of forged) {
      const err = errOf(() => env.store.searchPosts(viewer.id, '咖啡', { cursor: bad }))
      expect(err.code, bad).toBe('invalid_input')
    }
    expect(errOf(() => env.store.searchPosts(viewer.id, '咖啡', { cursor: 123 as unknown as string })).code).toBe('invalid_input')
  })
})

describe('5. 频控（§37.2 ④）', () => {
  it('首页扣次、翻页不扣；第 21 次首页 rate_limited；60 秒后恢复', () => {
    const env = makeEnv()
    const { store, makeGuest, seedPost, advance } = env
    const author = makeGuest('作者')
    for (let i = 0; i < 3; i += 1) seedPost({ id: `r-${i}`, visitorId: author.id, text: `咖啡${i}`, createdAt: env.isoAt(-i * 1000) })
    const viewer = makeGuest('搜索者')
    const first = store.searchPosts(viewer.id, '咖啡', { limit: 1 })
    // 翻页 50 次也不扣
    let cursor = first.nextCursor
    for (let i = 0; i < 50; i += 1) {
      const page = store.searchPosts(viewer.id, '咖啡', { limit: 1, cursor: cursor ?? undefined })
      cursor = page.nextCursor ?? first.nextCursor
    }
    for (let i = 1; i < POST_SEARCH_MINUTE_LIMIT; i += 1) store.searchPosts(viewer.id, '咖啡')
    const err = errOf(() => store.searchPosts(viewer.id, '咖啡'))
    expect(err.code).toBe('rate_limited')
    expect(err.reason).toBe('搜索太频繁了，稍后再试')
    // 被限后翻页仍可用（保留已有结果）
    expect(() => store.searchPosts(viewer.id, '咖啡', { limit: 1, cursor: first.nextCursor! })).not.toThrow()
    advance(POST_SEARCH_WINDOW_MS + 1)
    expect(() => store.searchPosts(viewer.id, '咖啡')).not.toThrow()
  })

  it('与 searchUsers 分桶，互不占用；别的访客不受影响', () => {
    const { store, makeGuest } = makeEnv()
    const a = makeGuest('甲')
    const b = makeGuest('乙')
    for (let i = 0; i < POST_SEARCH_MINUTE_LIMIT; i += 1) store.searchPosts(a.id, '咖啡')
    expect(errOf(() => store.searchPosts(a.id, '咖啡')).code).toBe('rate_limited')
    expect(() => store.searchUsers(a.id, '乙')).not.toThrow()
    for (let i = 0; i < USER_SEARCH_MINUTE_LIMIT; i += 1) store.searchUsers(b.id, '甲')
    expect(errOf(() => store.searchUsers(b.id, '甲')).code).toBe('rate_limited')
    expect(() => store.searchPosts(b.id, '咖啡')).not.toThrow()
  })
})

describe('6. 候选集可见性（§37.2 ⑤）', () => {
  it('拉黑任一方向、本人举报、自动隐藏均排除；本人帖恒可见', () => {
    const env = makeEnv()
    const { store, makeFormal, seedPost, isoAt } = env
    const viewer = makeFormal('搜索者')
    const blockedByMe = makeFormal('我拉黑的')
    const blocksMe = makeFormal('拉黑我的')
    const normal = makeFormal('正常作者')
    seedPost({ id: 'v-ok', visitorId: normal.id, text: '露营 正常', createdAt: isoAt(-1000) })
    seedPost({ id: 'v-b1', visitorId: blockedByMe.id, text: '露营 我拉黑', createdAt: isoAt(-2000) })
    seedPost({ id: 'v-b2', visitorId: blocksMe.id, text: '露营 拉黑我', createdAt: isoAt(-3000) })
    seedPost({ id: 'v-rep', visitorId: normal.id, text: '露营 被我举报', createdAt: isoAt(-4000) })
    seedPost({ id: 'v-auto', visitorId: normal.id, text: '露营 自动隐藏', createdAt: isoAt(-5000) })
    seedPost({ id: 'v-mine', visitorId: viewer.id, text: '露营 我自己', createdAt: isoAt(-6000) })
    store.block(viewer.id, blockedByMe.id)
    store.block(blocksMe.id, viewer.id)
    store.report(viewer.id, { targetType: 'post', targetId: 'v-rep', reason: '不喜欢' })
    for (let i = 0; i < POST_AUTO_HIDE_REPORTS; i += 1) {
      const reporter = makeFormal(`举报者${i}`)
      store.report(reporter.id, { targetType: 'post', targetId: 'v-auto', reason: '广告' })
    }
    const ids = store.searchPosts(viewer.id, '露营').items.map((p) => p.id)
    expect(ids).toEqual(['v-ok', 'v-mine'])
    // 自动隐藏对作者本人仍可见
    expect(store.searchPosts(normal.id, '露营').items.map((p) => p.id)).toContain('v-auto')
  })

  it('作者处于注销冷静期的帖子排除，作者本人搜自己的帖仍可见；演示访客帖（无账号）视为可见', () => {
    const env = makeEnv()
    const { store, makeFormal, makeGuest, seedPost, isoAt } = env
    const viewer = makeFormal('搜索者')
    const doomed = makeFormal('注销者')
    seedPost({ id: 'd-1', visitorId: doomed.id, text: '徒步 注销者的帖', createdAt: isoAt(-1000) })
    const demoAuthor = store.seed({ visitors: [{ id: 'demo-author-1', name: '演示作者', ageConfirmedAt: isoAt(0), isDemo: true }] }).visitors[0]!
    seedPost({ id: 'd-demo', visitorId: demoAuthor.id, text: '徒步 演示帖', isDemo: true, createdAt: isoAt(-2000) })
    const guestAuthor = makeGuest('游客作者')
    seedPost({ id: 'd-guest', visitorId: guestAuthor.id, text: '徒步 游客帖', createdAt: isoAt(-3000) })
    expect(store.searchPosts(viewer.id, '徒步').items.map((p) => p.id)).toEqual(['d-1', 'd-demo', 'd-guest'])

    const identity = doomed.identities[0]!
    const sent = store.sendAuthCode({ visitorId: doomed.id, provider: identity.provider, identityId: identity.id, purpose: 'delete_account' })
    store.requestAccountDeletion(doomed.id, { identityId: identity.id, code: sent.demoCode! })
    const afterIds = store.searchPosts(viewer.id, '徒步').items
    expect(afterIds.map((p) => p.id)).toEqual(['d-demo', 'd-guest'])
    expect(afterIds.find((p) => p.id === 'd-demo')!.isDemo).toBe(true)
    // 作者本人（冷静期内）仍能搜到自己的帖
    expect(store.searchPosts(doomed.id, '徒步').items.map((p) => p.id)).toContain('d-1')
    // 冷静期结束清除后，帖子不再出现
    env.advance(ACCOUNT_DELETION_COOLING_MS)
    expect(store.searchPosts(viewer.id, '徒步').items.map((p) => p.id)).toEqual(['d-demo', 'd-guest'])
  })
})

describe('7. 匹配与排序（§37.2 ⑥⑦）与切片筛选', () => {
  function build() {
    const env = makeEnv()
    const author = env.makeGuest('作者')
    const viewer = env.makeGuest('搜索者')
    const seed = (id: string, ms: number, title: string | null, text: string, slice?: 'coffee' | 'basketball') =>
      env.seedPost({ id, visitorId: author.id, title, text, slice: slice ?? null, createdAt: env.isoAt(ms) })
    return { ...env, author, viewer, seed }
  }

  it('AND 匹配：每个词都要命中（标题+正文拼起来），大小写与不可见字符不影响', () => {
    const e = build()
    e.seed('m1', -1000, '周末咖啡', '想喝拿铁')
    e.seed('m2', -2000, null, '周末 COFFEE 约')
    e.seed('m3', -3000, null, '只有咖啡没有别的')
    expect(e.store.searchPosts(e.viewer.id, '周末 咖啡').items.map((p) => p.id)).toEqual(['m1'])
    expect(e.store.searchPosts(e.viewer.id, 'coffee 周末').items.map((p) => p.id)).toEqual(['m2'])
    expect(e.store.searchPosts(e.viewer.id, '咖​啡').items.map((p) => p.id)).toEqual(['m1', 'm3'])
    expect(e.store.searchPosts(e.viewer.id, '周末 咖啡 篮球').items).toEqual([])
  })

  it('超过 5 个词只取前 5 个（第 6 个起忽略）', () => {
    const e = build()
    e.seed('t1', -1000, null, 'a b c d e')
    expect(e.store.searchPosts(e.viewer.id, 'a b c d e zzz').items.map((p) => p.id)).toEqual(['t1'])
  })

  it('relevance 三档：全词在标题 → 部分词在标题 → 仅正文；同档新的在前；latest 纯按时间', () => {
    const e = build()
    e.seed('rk2-old', -9000, null, '周末 咖啡 在正文') // 档 2
    e.seed('rk1', -8000, '周末', '咖啡 在正文') // 档 1
    e.seed('rk0-old', -7000, '周末 咖啡', '正文') // 档 0
    e.seed('rk0-new', -1000, '咖啡 周末', '正文') // 档 0
    e.seed('rk2-new', -500, null, '咖啡 周末') // 档 2（最新）
    const rel = e.store.searchPosts(e.viewer.id, '周末 咖啡').items.map((p) => p.id)
    expect(rel).toEqual(['rk0-new', 'rk0-old', 'rk1', 'rk2-new', 'rk2-old'])
    const latest = e.store.searchPosts(e.viewer.id, '周末 咖啡', { sort: 'latest' }).items.map((p) => p.id)
    expect(latest).toEqual(['rk2-new', 'rk0-new', 'rk0-old', 'rk1', 'rk2-old'])
    // 缺省 sort 等同 relevance
    expect(e.store.searchPosts(e.viewer.id, '周末 咖啡', {}).items.map((p) => p.id)).toEqual(rel)
  })

  it('createdAt 相同按 id 升序（稳定）', () => {
    const e = build()
    e.seed('z-2', -1000, null, '平局')
    e.seed('z-1', -1000, null, '平局')
    e.seed('z-3', -1000, null, '平局')
    expect(e.store.searchPosts(e.viewer.id, '平局').items.map((p) => p.id)).toEqual(['z-1', 'z-2', 'z-3'])
  })

  it('slice 筛选只留同切片，null 为全部；非该切片的命中帖被排除', () => {
    const e = build()
    e.seed('s1', -1000, null, '一起 打球', 'basketball')
    e.seed('s2', -2000, null, '一起 打球', 'coffee')
    e.seed('s3', -3000, null, '一起 打球')
    expect(e.store.searchPosts(e.viewer.id, '打球', { slice: 'basketball' }).items.map((p) => p.id)).toEqual(['s1'])
    expect(e.store.searchPosts(e.viewer.id, '打球', { slice: 'coffee' }).items.map((p) => p.id)).toEqual(['s2'])
    expect(e.store.searchPosts(e.viewer.id, '打球', { slice: null }).items.map((p) => p.id)).toEqual(['s1', 's2', 's3'])
    expect(e.store.searchPosts(e.viewer.id, '打球', { slice: 'fresh-air' }).items).toEqual([])
  })

  it('非中文与长文本：Latin 大小写、日文、emoji 都能命中；返回视图带 isDemo 标记', () => {
    const e = build()
    e.seed('i1', -1000, 'Café Night', 'Latte ☕ ひるごはん')
    expect(e.store.searchPosts(e.viewer.id, 'CAFÉ ☕').items.map((p) => p.id)).toEqual(['i1'])
    expect(e.store.searchPosts(e.viewer.id, 'ひる').items.map((p) => p.id)).toEqual(['i1'])
    expect(e.store.searchPosts(e.viewer.id, 'Café').items[0]!.isDemo).toBe(false)
  })
})

describe('8. 分页（§37.2 ⑧）', () => {
  it('默认 20 条、limit 上限 50；逐页翻完不重不漏且顺序与一次取完一致', () => {
    const env = makeEnv()
    const author = env.makeGuest('作者')
    const viewer = env.makeGuest('搜索者')
    const posts: SeedPostInput[] = []
    for (let i = 0; i < 53; i += 1) {
      posts.push({ id: `pg-${String(i).padStart(2, '0')}`, visitorId: author.id, title: i % 3 === 0 ? '批量' : null, text: '批量内容', createdAt: env.isoAt(-Math.floor(i / 2) * 1000) })
    }
    env.store.seed({ posts })
    const first = env.store.searchPosts(viewer.id, '批量')
    expect(first.items).toHaveLength(POST_SEARCH_PAGE_SIZE)
    expect(first.nextCursor).not.toBeNull()
    const capped = env.store.searchPosts(viewer.id, '批量', { limit: 999 })
    expect(capped.items).toHaveLength(POST_SEARCH_LIMIT_MAX)
    const all = env.store.searchPosts(viewer.id, '批量', { limit: 50 })
    const tail = env.store.searchPosts(viewer.id, '批量', { limit: 50, cursor: all.nextCursor! })
    expect(tail.items).toHaveLength(3)
    expect(tail.nextCursor).toBeNull()
    const fullOrder = [...all.items, ...tail.items].map((p) => p.id)
    expect(new Set(fullOrder).size).toBe(53)

    const walked: string[] = []
    let cursor: string | null = null
    let guard = 0
    do {
      const page: PostSearchPage = env.store.searchPosts(viewer.id, '批量', { limit: 7, ...(cursor ? { cursor } : {}) })
      walked.push(...page.items.map((p) => p.id))
      cursor = page.nextCursor
      guard += 1
    } while (cursor && guard < 20)
    expect(walked).toEqual(fullOrder)
  })

  it('翻页途中新增帖子不会让已见项重复出现', () => {
    const env = makeEnv()
    const author = env.makeGuest('作者')
    const viewer = env.makeGuest('搜索者')
    for (let i = 0; i < 6; i += 1) env.seedPost({ id: `n-${i}`, visitorId: author.id, text: '增量', createdAt: env.isoAt(-i * 1000) })
    const p1 = env.store.searchPosts(viewer.id, '增量', { limit: 3 })
    env.seedPost({ id: 'n-new', visitorId: author.id, text: '增量', createdAt: env.isoAt(1000) })
    const p2 = env.store.searchPosts(viewer.id, '增量', { limit: 3, cursor: p1.nextCursor! })
    const seen = [...p1.items, ...p2.items].map((p) => p.id)
    expect(new Set(seen).size).toBe(seen.length)
    expect(seen).toEqual(['n-0', 'n-1', 'n-2', 'n-3', 'n-4', 'n-5'])
  })
})

describe('9. 无副作用与红线（§37.2 ⑨ / §37.1）', () => {
  it('搜索不发通知、不改帖子、不改导出数据；不 console 打印搜索词', () => {
    const env = makeEnv()
    const author = env.makeFormal('作者')
    const viewer = env.makeFormal('搜索者')
    env.seedPost({ id: 'e-1', visitorId: author.id, text: '隐秘关键词xyz', createdAt: env.isoAt(-1000) })
    const logSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}))
    const beforeNotif = JSON.stringify(env.store.listNotifications(author.id, 'all'))
    const beforeAuthorPosts = JSON.stringify(env.store.listUserPosts(viewer.id, author.id))
    const beforeAccounts = JSON.stringify(env.store.exportAccounts())
    for (let i = 0; i < 5; i += 1) env.store.searchPosts(viewer.id, '隐秘关键词xyz')
    expect(JSON.stringify(env.store.listNotifications(author.id, 'all'))).toBe(beforeNotif)
    expect(JSON.stringify(env.store.listUserPosts(viewer.id, author.id))).toBe(beforeAuthorPosts)
    expect(JSON.stringify(env.store.exportAccounts())).toBe(beforeAccounts)
    for (const spy of logSpies) expect(spy).not.toHaveBeenCalled()
    logSpies.forEach((s) => s.mockRestore())
  })

  it('返回视图不含坐标字段与高精度经纬度，也不含搜索词游标明文', () => {
    const env = makeEnv()
    const author = env.makeGuest('作者')
    const viewer = env.makeGuest('搜索者')
    env.store.seed({
      posts: Array.from({ length: 4 }, (_, i) => ({ id: `k-${i}`, visitorId: author.id, text: '坐标检查', placeId: PLACES[0]!.id, createdAt: env.isoAt(-i * 1000) })),
    })
    const page = env.store.searchPosts(viewer.id, '坐标检查', { limit: 2 })
    const keys = keysDeep(page)
    for (const k of ['lat', 'lng', 'latitude', 'longitude', 'lon', 'coords', 'latGrid', 'lngGrid', 'origin']) {
      expect(keys.has(k), `禁止字段 ${k}`).toBe(false)
    }
    // 游标是不透明串（形如 rank.毫秒时间戳），单独校验；其余视图不得出现高精度小数
    expect(page.nextCursor).toMatch(/^p1\.[0-9a-f]{16}\.[0-2]\.\d+\.k-\d$/)
    expect(JSON.stringify(page.items)).not.toMatch(/-?\d{1,3}\.\d{4,}/)
  })
})

describe('10. 生命周期（§37.2）', () => {
  it('mergeGuestIntoAccount 清掉游客的帖子搜索频控；合并不影响目标账号自己的次数', () => {
    const env = makeEnv()
    const { store, makeGuest } = env
    const target = makeGuest('目标')
    const phone = '13900007777'
    const s1 = store.sendAuthCode({ visitorId: target.id, provider: 'phone', identifier: phone, purpose: 'upgrade' })
    const registered = store.upgradeGuestAccount(target.id, { provider: 'phone', identifier: phone, code: s1.demoCode! })
    const guest = makeGuest('待合并')
    for (let i = 0; i < POST_SEARCH_MINUTE_LIMIT; i += 1) store.searchPosts(guest.id, '咖啡')
    expect(errOf(() => store.searchPosts(guest.id, '咖啡')).code).toBe('rate_limited')
    const s2 = store.sendAuthCode({ provider: 'phone', identifier: phone, purpose: 'login_or_register' })
    store.authenticateWithCode({ provider: 'phone', identifier: phone, code: s2.demoCode!, guestVisitorId: guest.id, mergeGuestData: true })
    expect(() => store.searchPosts(registered.id, '咖啡')).not.toThrow()
    expect(store.getVisitor(guest.id)).toBeNull()
    store.ensureVisitor({ id: guest.id, name: '同ID重建', ageConfirmedAt: new Date(env.now()).toISOString() })
    expect(() => store.searchPosts(guest.id, '咖啡')).not.toThrow()
  })

  it('purgeDeletedAccount 与 prune 都清掉帖子搜索频控', () => {
    const env = makeEnv()
    const { store, makeFormal, makeGuest, advance } = env
    const doomed = makeFormal('注销者')
    for (let i = 0; i < POST_SEARCH_MINUTE_LIMIT; i += 1) store.searchPosts(doomed.id, '咖啡')
    const identity = doomed.identities[0]!
    const sent = store.sendAuthCode({ visitorId: doomed.id, provider: identity.provider, identityId: identity.id, purpose: 'delete_account' })
    store.requestAccountDeletion(doomed.id, { identityId: identity.id, code: sent.demoCode! })
    advance(ACCOUNT_DELETION_COOLING_MS)
    expect(store.getVisitor(doomed.id)).toBeNull()
    store.ensureVisitor({ id: doomed.id, name: '注销后同ID', ageConfirmedAt: new Date(env.now()).toISOString() })
    expect(() => store.searchPosts(doomed.id, '咖啡')).not.toThrow()

    const pruned = makeGuest('被清理')
    for (let i = 0; i < POST_SEARCH_MINUTE_LIMIT; i += 1) store.searchPosts(pruned.id, '咖啡')
    store.prune({ visitorIds: [pruned.id] })
    store.ensureVisitor({ id: pruned.id, name: '清理后同ID', ageConfirmedAt: new Date(env.now()).toISOString() })
    expect(() => store.searchPosts(pruned.id, '咖啡')).not.toThrow()
  })

  it('频控只在内存：不写入任何 localStorage', () => {
    const writes: string[] = []
    const fake = {
      getItem: () => null,
      setItem: (k: string) => writes.push(k),
      removeItem: () => {},
    }
    vi.stubGlobal('localStorage', fake)
    vi.stubGlobal('window', { localStorage: fake })
    const env = makeEnv()
    const v = env.makeGuest()
    writes.length = 0
    env.store.searchPosts(v.id, '咖啡')
    expect(writes.filter((k) => /search/i.test(k))).toEqual([])
  })
})

describe('11. createLocalApi 透传与 site 降级（§37.2）', () => {
  it('createLocalApi 与 store 同结果（异步包装）', async () => {
    const env = makeEnv()
    const author = env.makeGuest('作者')
    const viewer = env.makeGuest('搜索者')
    env.seedPost({ id: 'api-1', visitorId: author.id, text: '透传', createdAt: env.isoAt(-1000) })
    const api = createLocalApi(env.store)
    const page = await api.searchPosts(viewer.id, '透传')
    expect(page.items.map((p) => p.id)).toEqual(['api-1'])
  })

  it('createSiteApi.searchPosts 返回空结果、零网络请求、零 localStorage 访问', async () => {
    const h = createSiteHarness({ application: application as SiteApplication })
    const alice = await h.newVisitor()
    let storageCalls = 0
    const tracked = {
      getItem: () => { storageCalls += 1; throw new Error('site 模式禁止读 localStorage') },
      setItem: () => { storageCalls += 1; throw new Error('site 模式禁止写 localStorage') },
      removeItem: () => { storageCalls += 1; throw new Error('site 模式禁止删 localStorage') },
    }
    vi.stubGlobal('localStorage', tracked)
    vi.stubGlobal('window', { localStorage: tracked })
    let fetchCalls = 0
    const inner = handlerFetch(h.handler)
    const siteApi = createSiteApi({
      getKey: (id) => h.identities.get(id)?.key ?? null,
      getVisitorId: () => alice.visitor.id,
      demo: createLocalApi(createMemoryStore({ now: h.now })),
      fetch: (async (input, init) => { fetchCalls += 1; return inner(input, init) }) as typeof fetch,
    })
    expect(await siteApi.searchPosts(alice.visitor.id, '咖啡')).toEqual({ items: [], nextCursor: null })
    expect(await siteApi.searchPosts(alice.visitor.id, '', { slice: 'x' as never })).toEqual({ items: [], nextCursor: null })
    expect(fetchCalls).toBe(0)
    expect(storageCalls).toBe(0)
  })
})
