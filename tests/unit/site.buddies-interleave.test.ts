/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * M3-5 站点交错脚本（DATA §18.5）：随机调度 + 变异检查。
 * 随机调度：把假数据库客户端包一层，每次查询真正执行前随机跳 0–3 个宏任务、再让出 0–20 个微任务，两个（或三个）请求真并发；
 * 每个场景跑 SEEDS 个种子，断言终态不变量。变异检查：把 sites/functions 复制成若干变体，各去掉一个关键条件，
 * 同一场景应在某个种子上失败。
 * 运行：pnpm exec vitest run tests/unit/site.buddies-interleave.test.ts（GS_SEEDS、GS_MUTANTS=1 见下）
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createFakeSiteDb } from '../support/fake-site-db'
import { createSiteHarness, type Identity, type SiteHarness } from '../support/site-impl'

const REPO_FUNCTIONS = resolve(__dirname, '../../sites/functions')
/** 默认种子数控制总时长；GS_SEEDS 可加大。变异检查耗时长，只在 GS_MUTANTS=1 时跑（报告里记录结果） */
const SEEDS = Number(process.env.GS_SEEDS ?? 150)
/** 变异检查多跑一些种子：窄窗口要更多调度才撞得上 */
const MUTANT_SEEDS = Number(process.env.GS_MUTANT_SEEDS ?? 1500)
const BASE = { lat: 31.2304, lng: 121.4737 }
const body = async (res: Response): Promise<any> => res.json()

function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 包一层客户端：chaos 打开时，每次查询执行前随机让出若干微任务 */
function chaosClient(inner: any, ctl: { on: boolean; rand: () => number }): any {
  const wrap = (q: any): any =>
    new Proxy(q, {
      get(t, prop) {
        const v = t[prop]
        if (prop === 'then') {
          return (res: any, rej: any) => {
            // 读请求体会跨宏任务，只让微任务不够：随机跳 0–3 个宏任务，再随机让 0–20 个微任务
            const hops = ctl.on ? Math.floor(ctl.rand() * 4) : 0
            const ticks = ctl.on ? Math.floor(ctl.rand() * 20) : 0
            let p: Promise<void> = Promise.resolve()
            for (let i = 0; i < hops; i += 1) p = p.then(() => new Promise<void>((r) => setImmediate(r)))
            for (let i = 0; i < ticks; i += 1) p = p.then(() => undefined)
            return p.then(() => t.then(res, rej))
          }
        }
        return typeof v === 'function' ? (...args: any[]) => wrap(v.apply(t, args)) : v
      },
    })
  return { from: (table: string) => wrap(inner.from(table)) }
}

interface World {
  h: SiteHarness
  ctl: { on: boolean; rand: () => number }
}

function world(application: any, seed: number): World {
  const fake = createFakeSiteDb()
  const ctl = { on: false, rand: rng(seed) }
  const h = createSiteHarness({ application, fake, db: chaosClient(fake.client, ctl) })
  return { h, ctl }
}

const emitAs = (h: SiteHarness, id: Identity, need = 1) =>
  h.raw('POST', '/api/signals', { identity: id, body: { slice: 'coffee', lat: BASE.lat, lng: BASE.lng, placeLabel: '楼下', note: '', need, ttlMinutes: 120 } })
const respondAs = (h: SiteHarness, id: Identity, signalId: string) => h.raw('POST', `/api/signals/${signalId}/responses`, { identity: id, body: {} })
const acceptAs = (h: SiteHarness, id: Identity, responseId: string) => h.raw('POST', `/api/responses/${responseId}/accept`, { identity: id, body: {} })
const sendAs = (h: SiteHarness, id: Identity, roomId: string, text: string) => h.raw('POST', `/api/rooms/${roomId}/messages`, { identity: id, body: { text } })
const wishAs = (h: SiteHarness, id: Identity, roomId: string) => h.raw('POST', `/api/rooms/${roomId}/buddy`, { identity: id })
const removeAs = (h: SiteHarness, id: Identity, peerId: string) => h.raw('DELETE', `/api/buddies/${peerId}`, { identity: id })
const blockAs = (h: SiteHarness, id: Identity, targetId: string) => h.raw('POST', '/api/blocks', { identity: id, body: { targetVisitorId: targetId } })
const reportAs = (h: SiteHarness, id: Identity, signalId: string) =>
  h.raw('POST', '/api/reports', { identity: id, body: { targetType: 'signal', targetId: signalId, reason: '测试' } })

/** A 发信号、B 回应、A 同意、双方各说一句：一间 met 的房间 */
async function metRoom(h: SiteHarness) {
  const a = await h.newVisitor()
  const b = await h.newVisitor()
  const signal = await body(await emitAs(h, a.identity))
  const response = await body(await respondAs(h, b.identity, signal.id))
  const room = await body(await acceptAs(h, a.identity, response.id))
  await sendAs(h, a.identity, room.id, '我到了')
  await sendAs(h, b.identity, room.id, '马上')
  return { a, b, signal, room }
}

const pairKey = (x: string, y: string) => (x < y ? `${x}|${y}` : `${y}|${x}`)

/** 终态：搭子行 ⇒ 双方意愿都在；有拉黑 ⇒ 无搭子行 */
function buddyInvariant(h: SiteHarness, x: string, y: string): string | null {
  const buddies = h.fake.dump('buddies').filter((r: any) => pairKey(r.a_id, r.b_id) === pairKey(x, y))
  const wishes = h.fake.dump('buddy_wishes')
  const has = (w: string, t: string) => wishes.some((r: any) => r.wisher_id === w && r.target_id === t)
  const blocked = h.fake.dump('blocks').some((r: any) => pairKey(r.blocker_id, r.blocked_id) === pairKey(x, y))
  if (buddies.length > 1) return `搭子行 ${buddies.length} 条`
  if (buddies.length === 1 && blocked) return '拉黑后仍有搭子行'
  if (buddies.length === 1 && !(has(x, y) && has(y, x))) return '有搭子行但意愿不全'
  return null
}

type Scenario = (application: any, seed: number) => Promise<string | null>

const scenarios: Record<string, Scenario> = {
  /** 双方 wishBuddy 交错 → 恰好一条搭子关系，双方看到 isBuddy */
  async bothWish(application, seed) {
    const { h, ctl } = world(application, seed)
    const { a, b, room } = await metRoom(h)
    ctl.on = true
    const [ra, rb] = await Promise.all([wishAs(h, a.identity, room.id), wishAs(h, b.identity, room.id)])
    ctl.on = false
    if (ra.status !== 200 || rb.status !== 200) return `状态 ${ra.status}/${rb.status}`
    if (h.fake.dump('buddies').length !== 1) return `搭子行 ${h.fake.dump('buddies').length} 条`
    const [sa, sb] = [await body(ra), await body(rb)]
    if (!sa.isBuddy && !sb.isBuddy) return '双方都拿到 isBuddy=false'
    const va = await body(await h.raw('GET', `/api/rooms/${room.id}`, { identity: a.identity }))
    const vb = await body(await h.raw('GET', `/api/rooms/${room.id}`, { identity: b.identity }))
    if (!va.room.isBuddy || !vb.room.isBuddy) return '房间视图 isBuddy 不对'
    return buddyInvariant(h, a.visitor.id, b.visitor.id)
  },

  /** A 已点；B 的 wishBuddy 与 A（或 B）的拉黑交错 → 终态无搭子关系 */
  async wishVsBlock(application, seed) {
    const { h, ctl } = world(application, seed)
    const { a, b, room } = await metRoom(h)
    await wishAs(h, a.identity, room.id)
    const blocker = seed % 2 === 0 ? a : b
    const target = blocker === a ? b : a
    ctl.on = true
    await Promise.all([wishAs(h, b.identity, room.id), blockAs(h, blocker.identity, target.visitor.id)])
    ctl.on = false
    if (h.fake.dump('buddies').length !== 0) return '拉黑后仍有搭子行'
    const leftover = h.fake.dump('buddy_wishes').length
    if (leftover !== 0) return `拉黑后仍有意愿 ${leftover} 条`
    return null
  },

  /** A 已点；B 的 wishBuddy 与 A 的 removeBuddy（不是搭子，只删自己意愿）交错 → 终态自洽 */
  async wishVsRemoveNonBuddy(application, seed) {
    const { h, ctl } = world(application, seed)
    const { a, b, room } = await metRoom(h)
    await wishAs(h, a.identity, room.id)
    ctl.on = true
    await Promise.all([wishAs(h, b.identity, room.id), removeAs(h, a.identity, b.visitor.id)])
    ctl.on = false
    return buddyInvariant(h, a.visitor.id, b.visitor.id)
  },

  /** 已是搭子；B 解除，同时 A 再点 → 终态自洽 */
  async removeVsWish(application, seed) {
    const { h, ctl } = world(application, seed)
    const { a, b, room } = await metRoom(h)
    await wishAs(h, a.identity, room.id)
    await wishAs(h, b.identity, room.id)
    ctl.on = true
    await Promise.all([removeAs(h, b.identity, a.visitor.id), wishAs(h, a.identity, room.id)])
    ctl.on = false
    return buddyInvariant(h, a.visitor.id, b.visitor.id)
  },

  /** 已是搭子；B 解除、A 再点、B 再点三方交错 → 终态自洽 */
  async removeVsTwoWishes(application, seed) {
    const { h, ctl } = world(application, seed)
    const { a, b, room } = await metRoom(h)
    await wishAs(h, a.identity, room.id)
    await wishAs(h, b.identity, room.id)
    ctl.on = true
    await Promise.all([removeAs(h, b.identity, a.visitor.id), wishAs(h, a.identity, room.id), wishAs(h, b.identity, room.id)])
    ctl.on = false
    return buddyInvariant(h, a.visitor.id, b.visitor.id)
  },

  /** 定点注入：已是搭子，B 解除；在 B 的第 k 次数据库调用之后插入 A 完整的一次 wishBuddy */
  async injectWishIntoRemove(application, seed) {
    const { h } = world(application, seed)
    const { a, b, room } = await metRoom(h)
    await wishAs(h, a.identity, room.id)
    await wishAs(h, b.identity, room.id)
    let fired = false
    h.fake.afterCall(((seed - 1) % 40) + 1, async () => {
      fired = true
      await wishAs(h, a.identity, room.id)
    })
    await removeAs(h, b.identity, a.visitor.id)
    if (!fired) await wishAs(h, a.identity, room.id)
    return buddyInvariant(h, a.visitor.id, b.visitor.id)
  },

  /** 定点注入：A 已点；B 点；在 B 的第 k 次数据库调用之后插入 A 完整的一次 removeBuddy（不是搭子） */
  async injectRemoveIntoWish(application, seed) {
    const { h } = world(application, seed)
    const { a, b, room } = await metRoom(h)
    await wishAs(h, a.identity, room.id)
    let fired = false
    h.fake.afterCall(((seed - 1) % 40) + 1, async () => {
      fired = true
      await removeAs(h, a.identity, b.visitor.id)
    })
    await wishAs(h, b.identity, room.id)
    if (!fired) await removeAs(h, a.identity, b.visitor.id)
    return buddyInvariant(h, a.visitor.id, b.visitor.id)
  },

  /** need=1：同意与拉黑交错 → 已同意数不超 need，拉黑成立后该回应不占位 */
  async blockVsAccept(application, seed) {
    const { h, ctl } = world(application, seed)
    const owner = await h.newVisitor()
    const guest = await h.newVisitor()
    const signal = await body(await emitAs(h, owner.identity, 1))
    const response = await body(await respondAs(h, guest.identity, signal.id))
    const blocker = seed % 2 === 0 ? owner : guest
    const target = blocker === owner ? guest : owner
    ctl.on = true
    await Promise.all([acceptAs(h, owner.identity, response.id), blockAs(h, blocker.identity, target.visitor.id)])
    ctl.on = false
    const slots = h.fake.dump('accept_slots')
    if (slots.length > 1) return `占位 ${slots.length} 个，超过 need`
    if (slots.some((s: any) => s.response_id === response.id)) return '拉黑后该回应仍占位'
    const view = await body(await h.raw('GET', `/api/signals/${signal.id}`, { identity: owner.identity }))
    if (view.remaining !== 1) return `remaining=${view.remaining}`
    return null
  },

  /** 3 人举报交错 → 信号 removed，发信号占位只释放一次 */
  async threeReports(application, seed) {
    const { h, ctl } = world(application, seed)
    const owner = await h.newVisitor()
    const signal = await body(await emitAs(h, owner.identity))
    const reporters = [await h.newVisitor(), await h.newVisitor(), await h.newVisitor()]
    const before = h.fake.calls.length
    ctl.on = true
    const results = await Promise.all(reporters.map((r) => reportAs(h, r.identity, signal.id)))
    ctl.on = false
    if (results.some((r) => r.status !== 201)) return `举报状态 ${results.map((r) => r.status).join('/')}`
    const row = h.fake.dump('signals').find((s: any) => s.id === signal.id)
    if (row?.status !== 'removed') return `信号状态 ${row?.status}`
    if (h.fake.dump('signal_slots').length !== 0) return '发信号占位未释放'
    const releases = h.fake.calls.slice(before).filter((c) => c.table === 'signal_slots' && c.op === 'delete').length
    if (releases !== 1) return `占位释放 ${releases} 次`
    return null
  },
}

/** 变体：每个去掉一个关键条件；value 是会暴露它的场景 */
const MUTANTS: Record<string, { patch: [string, string] | Array<[string, string]>; catches: string[] }> = {
  'settle 不复核意愿': {
    patch: ['if ((await bothWished(x, y)) === both) return both', 'return both'],
    catches: ['injectRemoveIntoWish', 'wishVsRemoveNonBuddy', 'removeVsTwoWishes'],
  },
  '解除先删搭子行后删意愿': {
    patch: [
      'await Promise.all([store.deleteWish(x, y), store.deleteWish(y, x)])\n    await store.deleteBuddy(x, y)',
      'await store.deleteBuddy(x, y)\n    await Promise.all([store.deleteWish(x, y), store.deleteWish(y, x)])',
    ],
    catches: ['injectWishIntoRemove', 'removeVsWish', 'removeVsTwoWishes'],
  },
  'wishBuddy 不再查拉黑': {
    patch: ['    if (await isBlockedPair(me.id, peerId)) {\n      await dropBuddyPair(me.id, peerId)\n      throw notFound(MSG.roomNotFound)\n    }\n    return json({ wished: true, isBuddy })', '    return json({ wished: true, isBuddy })'],
    catches: ['wishVsBlock'],
  },
  'accept 占位后不再查拉黑': {
    patch: ['    if (await isBlockedPair(me.id, response.visitor_id)) {\n      await store.deleteAcceptSlotOfRaise(response.id, response.raise_id)', '    if (false) {\n      await store.deleteAcceptSlotOfRaise(response.id, response.raise_id)'],
    catches: ['blockVsAccept'],
  },
  '拉黑不释放占位': {
    patch: ['if (pairResponses.has(slot.response_id)) await', 'if (false) await'],
    catches: ['blockVsAccept'],
  },
  '两层都去掉（不复核 + 先删搭子行）': {
    patch: [
      ['if ((await bothWished(x, y)) === both) return both', 'return both'],
      [
        'await Promise.all([store.deleteWish(x, y), store.deleteWish(y, x)])\n    await store.deleteBuddy(x, y)',
        'await store.deleteBuddy(x, y)\n    await Promise.all([store.deleteWish(x, y), store.deleteWish(y, x)])',
      ],
    ],
    catches: ['removeVsWish', 'removeVsTwoWishes', 'wishVsRemoveNonBuddy'],
  },
  '自动下架不带条件': {
    patch: ['const changed = await store.updateSignalIf(row.id, row.status, {', 'const changed = 1; await store.updateSignalCounts(row.id, {'],
    catches: ['threeReports'],
  },
}

async function loadApplication(dir: string): Promise<any> {
  return (await import(join(dir, 'routes.mjs'))).application
}

async function sweep(application: any, name: string, seeds = SEEDS): Promise<{ seed: number; problem: string } | null> {
  for (let seed = 1; seed <= seeds; seed += 1) {
    const problem = await scenarios[name]!(application, seed)
    if (problem) return { seed, problem }
  }
  return null
}

describe('M3-5 站点交错（随机调度）', () => {
  for (const name of Object.keys(scenarios)) {
    it(`${name}：${SEEDS} 个种子全部满足不变量`, async () => {
      const application = await loadApplication(REPO_FUNCTIONS)
      expect(await sweep(application, name)).toBeNull()
    }, 120_000)
  }
})

const MUTANT_ROOT = mkdtempSync(join(tmpdir(), 'gs-mutants-'))

describe.skipIf(process.env.GS_MUTANTS !== '1')('变异检查：去掉关键条件，脚本应失败', () => {
  for (const [label, mutant] of Object.entries(MUTANTS)) {
    it(label, async () => {
      const dir = join(MUTANT_ROOT, label.replace(/\s+/g, '-'))
      mkdirSync(dir, { recursive: true })
      cpSync(REPO_FUNCTIONS, dir, { recursive: true })
      const file = join(dir, 'routes.mjs')
      let src = readFileSync(file, 'utf8')
      const patches = typeof mutant.patch[0] === 'string' ? [mutant.patch as [string, string]] : (mutant.patch as Array<[string, string]>)
      for (const [from, to] of patches) {
        expect(src.includes(from), `变体补丁对不上：${label}`).toBe(true)
        src = src.replace(from, to)
      }
      writeFileSync(file, src)
      const application = await loadApplication(dir)
      const caught: string[] = []
      for (const name of mutant.catches) {
        const failed = await sweep(application, name, MUTANT_SEEDS)
        if (failed) caught.push(`${name}@seed${failed.seed}: ${failed.problem}`)
      }
      console.log(`[变异] ${label} →`, caught.length > 0 ? caught.join('；') : '未被发现')
      expect(caught.length).toBeGreaterThan(0)
    }, 300_000)
  }
})
