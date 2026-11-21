/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * 站点专属：搭子、举报、拉黑的 HTTP 层行为（docs/DATA.md §18.1、§18.4、§18.6）。
 * 契约（两种实现同一组）在 contract-suite 的「17. 搭子」；交错在 site.buddies-interleave.test.ts。
 */
import { describe, expect, it } from 'vitest'

import { application } from '../../sites/functions/routes.mjs'
import { createSiteHarness, type Identity, type SiteApplication, type SiteHarness } from '../support/site-impl'

const app = application as SiteApplication
const BASE = { lat: 31.2304, lng: 121.4737 }
const MIN = 60_000
const emitBody = (need = 1) => ({ slice: 'coffee', lat: BASE.lat, lng: BASE.lng, placeLabel: '楼下', note: '', need, ttlMinutes: 120 })
const body = async (res: Response): Promise<any> => res.json()
const mk = (opts: Partial<Parameters<typeof createSiteHarness>[0]> = {}): SiteHarness => createSiteHarness({ application: app, ...opts })

/** A 发信号、B 回应、A 同意、双方各说一句：一间 met 的房间 */
async function metRoom(h: SiteHarness) {
  const a = await h.newVisitor()
  const b = await h.newVisitor()
  const signal = await body(await h.raw('POST', '/api/signals', { identity: a.identity, body: emitBody() }))
  const response = await body(await h.raw('POST', `/api/signals/${signal.id}/responses`, { identity: b.identity, body: {} }))
  const room = await body(await h.raw('POST', `/api/responses/${response.id}/accept`, { identity: a.identity, body: {} }))
  await h.raw('POST', `/api/rooms/${room.id}/messages`, { identity: a.identity, body: { text: '我到了' } })
  h.advance(1000)
  await h.raw('POST', `/api/rooms/${room.id}/messages`, { identity: b.identity, body: { text: '马上' } })
  h.advance(1000)
  return { a, b, signal, room }
}
const wish = (h: SiteHarness, who: Identity, roomId: string) => h.raw('POST', `/api/rooms/${roomId}/buddy`, { identity: who })

describe('站点原始响应：单方意愿不暴露（状态码与响应体逐字节相同）', () => {
  it('A 点「下次还约」前后，B 能拿到的全部响应逐字节相同；A 解除（非搭子）同样不改变', async () => {
    const h = mk()
    const { a, b, signal, room } = await metRoom(h)
    const reads: Array<[string, string, unknown?]> = [
      ['GET', `/api/rooms/${room.id}`], ['GET', '/api/rooms'], ['GET', `/api/rooms/${room.id}/messages`],
      ['GET', `/api/signals/${signal.id}`], ['GET', `/api/signals/${signal.id}/room`], ['GET', '/api/buddies'], ['GET', '/api/me/signals'],
      ['POST', '/api/signals/nearby', { slice: 'coffee', lat: BASE.lat, lng: BASE.lng, radius: 500 }],
      ['GET', `/api/visitors/${a.visitor.id}`],
    ]
    const snap = async (who: Identity) => {
      const out: string[] = []
      for (const [m, p, bd] of reads) {
        const res = await h.raw(m, p, { identity: who, body: bd })
        out.push(`${m} ${p} ${res.status} ${await res.text()}`)
      }
      return out
    }
    const before = await snap(b.identity)
    const wished = await wish(h, a.identity, room.id)
    expect([wished.status, await body(wished)]).toEqual([200, { wished: true, isBuddy: false }])
    expect(await snap(b.identity)).toEqual(before)
    await wish(h, a.identity, room.id)
    expect(await snap(b.identity)).toEqual(before)
    // 时间流逝不改变（只有时钟，没有新数据）
    h.advance(MIN)
    expect((await snap(b.identity)).map((l) => l.replace(/"lastActivityAt":"[^"]*"/g, ''))).toEqual(before.map((l) => l.replace(/"lastActivityAt":"[^"]*"/g, '')))
  })

  it('B 的 wishBuddy 在「对方点过 / 没点过」时状态码与响应键一致（200 + {wished,isBuddy}）', async () => {
    const h = mk()
    const one = await metRoom(h)
    const two = await metRoom(h)
    const alone = await wish(h, one.b.identity, one.room.id)
    await wish(h, two.a.identity, two.room.id)
    const second = await wish(h, two.b.identity, two.room.id)
    expect(alone.status).toBe(200)
    expect(second.status).toBe(200)
    expect(Object.keys(await body(alone)).sort()).toEqual(['isBuddy', 'wished'])
    expect(Object.keys(await body(second)).sort()).toEqual(['isBuddy', 'wished'])
  })
})

describe('状态码与路由（§18.6、§18.9）', () => {
  it('未 met 409；不可见 404；DELETE 恒 204（含不是搭子、对象不存在）；无 Origin 的 DELETE 403；无身份 401', async () => {
    const h = mk()
    const a = await h.newVisitor()
    const b = await h.newVisitor()
    const signal = await body(await h.raw('POST', '/api/signals', { identity: a.identity, body: emitBody() }))
    const resp = await body(await h.raw('POST', `/api/signals/${signal.id}/responses`, { identity: b.identity, body: {} }))
    const room = await body(await h.raw('POST', `/api/responses/${resp.id}/accept`, { identity: a.identity, body: {} }))
    const early = await wish(h, a.identity, room.id)
    expect([early.status, (await body(early)).error.code]).toEqual([409, 'conflict'])
    const stranger = await h.newVisitor()
    expect((await wish(h, stranger.identity, room.id)).status).toBe(404)
    expect((await wish(h, a.identity, '00000000-0000-4000-8000-000000000000')).status).toBe(404)
    expect((await wish(h, a.identity, 'not-a-uuid')).status).toBe(404)
    const del = await h.raw('DELETE', `/api/buddies/${b.visitor.id}`, { identity: a.identity })
    expect([del.status, await del.text()]).toEqual([204, ''])
    expect((await h.raw('DELETE', `/api/buddies/${stranger.visitor.id}`, { identity: a.identity })).status).toBe(204)
    expect((await h.raw('DELETE', '/api/buddies/ghost', { identity: a.identity })).status).toBe(204)
    expect((await h.raw('DELETE', `/api/buddies/${b.visitor.id}`, { identity: a.identity, origin: null })).status).toBe(403)
    expect((await h.raw('DELETE', `/api/buddies/${b.visitor.id}`)).status).toBe(401)
    expect((await h.raw('GET', '/api/buddies')).status).toBe(401)
    expect((await h.raw('POST', '/api/rooms/x/buddy')).status).toBe(401)
  })

  it('举报与拉黑：201 新建 / 200 已有；目标不存在 404；非法类型与超长理由 400；举报自己 403', async () => {
    const h = mk()
    const a = await h.newVisitor()
    const b = await h.newVisitor()
    const s = await body(await h.raw('POST', '/api/signals', { identity: b.identity, body: emitBody() }))
    const rep = (who: Identity, payload: unknown) => h.raw('POST', '/api/reports', { identity: who, body: payload })
    const r1 = await rep(a.identity, { targetType: 'signal', targetId: s.id, reason: '广告' })
    const r2 = await rep(a.identity, { targetType: 'signal', targetId: s.id, reason: '换个理由' })
    expect([r1.status, r2.status]).toEqual([201, 200])
    expect((await body(r2)).id).toBe((await body(r1)).id)
    expect(h.fake.dump('reports')).toHaveLength(1)
    expect((await rep(a.identity, { targetType: 'signal', targetId: '00000000-0000-4000-8000-000000000000', reason: 'x' })).status).toBe(404)
    expect((await rep(a.identity, { targetType: 'unknown', targetId: s.id, reason: 'x' })).status).toBe(400)
    expect((await rep(a.identity, { targetType: 'signal', targetId: s.id, reason: '长'.repeat(201) })).status).toBe(400)
    expect((await rep(b.identity, { targetType: 'signal', targetId: s.id, reason: 'x' })).status).toBe(403)
    expect((await rep(a.identity, { targetType: 'visitor', targetId: a.visitor.id, reason: 'x' })).status).toBe(403)
    const blk = (who: Identity, target: string) => h.raw('POST', '/api/blocks', { identity: who, body: { targetVisitorId: target } })
    expect([(await blk(a.identity, b.visitor.id)).status, (await blk(a.identity, b.visitor.id)).status]).toEqual([201, 200])
    expect(h.fake.dump('blocks')).toHaveLength(1)
    expect((await blk(a.identity, crypto.randomUUID())).status).toBe(404)
    expect((await blk(a.identity, a.visitor.id)).status).toBe(403)
    expect((await h.raw('POST', '/api/blocks', { body: { targetVisitorId: b.visitor.id } })).status).toBe(401)
  })

  it('3 人举报自动下架；第 4 人起、已下架后再举报不再释放占位；发信号名额释放', async () => {
    const h = mk()
    const owner = await h.newVisitor()
    const s = await body(await h.raw('POST', '/api/signals', { identity: owner.identity, body: emitBody() }))
    expect(h.fake.dump('signal_slots')).toHaveLength(1)
    const reporters = [await h.newVisitor(), await h.newVisitor(), await h.newVisitor(), await h.newVisitor()]
    for (const r of reporters.slice(0, 2)) await h.raw('POST', '/api/reports', { identity: r.identity, body: { targetType: 'signal', targetId: s.id, reason: 'x' } })
    expect(h.fake.dump('signals')[0]!.status).toBe('active')
    await h.raw('POST', '/api/reports', { identity: reporters[2]!.identity, body: { targetType: 'signal', targetId: s.id, reason: 'x' } })
    expect(h.fake.dump('signals')[0]).toMatchObject({ status: 'removed' })
    expect(h.fake.dump('signals')[0]!.ended_at).not.toBeNull()
    expect(h.fake.dump('signal_slots')).toHaveLength(0)
    // 占位已释放：再发一条同切片不被占位挡住
    expect((await h.raw('POST', '/api/signals', { identity: owner.identity, body: emitBody() })).status).toBe(201)
    const before = h.fake.calls.length
    await h.raw('POST', '/api/reports', { identity: reporters[3]!.identity, body: { targetType: 'signal', targetId: s.id, reason: 'x' } })
    const deletedSlots = h.fake.calls.slice(before).filter((c) => c.table === 'signal_slots' && c.op === 'delete')
    expect(deletedSlots.length).toBeLessThanOrEqual(1)
    expect(h.fake.dump('signal_slots')).toHaveLength(1) // 新信号的占位没被误删
  })
})

describe('频控三桶（§18.6）：幂等返回不计，超限 429 且文案固定', () => {
  it('block：10 分钟内第 21 次新拉黑 429「操作太频繁了，稍后再试」；重复拉黑不计；窗口过后恢复', async () => {
    const h = mk()
    const a = await h.newVisitor()
    const targets: string[] = []
    for (let i = 0; i < 21; i += 1) targets.push((await h.newVisitor()).visitor.id)
    const blk = (t: string) => h.raw('POST', '/api/blocks', { identity: a.identity, body: { targetVisitorId: t } })
    for (let i = 0; i < 20; i += 1) expect((await blk(targets[i]!)).status).toBe(201)
    expect((await blk(targets[0]!)).status).toBe(200) // 已有：幂等，不计
    const over = await blk(targets[20]!)
    expect([over.status, (await body(over)).error.reason]).toEqual([429, '操作太频繁了，稍后再试'])
    h.advance(10 * MIN + 1)
    expect((await blk(targets[20]!)).status).toBe(201)
  })

  it('report：10 分钟内第 11 次新举报 429「举报得太频繁了，稍后再试」；重复举报不计', async () => {
    const h = mk()
    const a = await h.newVisitor()
    const sigs: string[] = []
    for (let i = 0; i < 11; i += 1) {
      const t = await h.newVisitor()
      sigs.push((await body(await h.raw('POST', '/api/signals', { identity: t.identity, body: emitBody() }))).id)
    }
    const rep = (id: string) => h.raw('POST', '/api/reports', { identity: a.identity, body: { targetType: 'signal', targetId: id, reason: 'x' } })
    for (let i = 0; i < 10; i += 1) expect((await rep(sigs[i]!)).status).toBe(201)
    expect((await rep(sigs[0]!)).status).toBe(200)
    const over = await rep(sigs[10]!)
    expect([over.status, (await body(over)).error.reason]).toEqual([429, '举报得太频繁了，稍后再试'])
    h.advance(10 * MIN + 1)
    expect((await rep(sigs[10]!)).status).toBe(201)
  })

  it('buddy：只在真正写入意愿时计数，10 分钟内第 31 次写入 429「操作太频繁了，稍后再试」；重复点不计', async () => {
    const h = mk()
    const { a, b, room } = await metRoom(h)
    const peerId = b.visitor.id
    // 重复点：只有第一次写入
    for (let i = 0; i < 5; i += 1) expect((await wish(h, a.identity, room.id)).status).toBe(200)
    // 解除再点：每轮一次真正写入。已写 1 次，再写 29 次到 30
    for (let i = 0; i < 29; i += 1) {
      await h.raw('DELETE', `/api/buddies/${peerId}`, { identity: a.identity })
      expect((await wish(h, a.identity, room.id)).status).toBe(200)
    }
    await h.raw('DELETE', `/api/buddies/${peerId}`, { identity: a.identity })
    const over = await wish(h, a.identity, room.id)
    expect([over.status, (await body(over)).error.reason]).toEqual([429, '操作太频繁了，稍后再试'])
  })
})

describe('隐私：新表与响应无坐标、无哈希、无 IP', () => {
  it('blocks/reports/buddy_wishes/buddies 的行与全部新接口响应不含坐标、key_hash、IP', async () => {
    const h = mk()
    const { a, b, signal, room } = await metRoom(h)
    const c = await h.newVisitor()
    await wish(h, a.identity, room.id)
    await wish(h, b.identity, room.id)
    await h.raw('POST', '/api/reports', { identity: c.identity, body: { targetType: 'signal', targetId: signal.id, reason: '广告' } })
    await h.raw('POST', '/api/blocks', { identity: c.identity, body: { targetVisitorId: a.visitor.id } })
    const rows = ['blocks', 'reports', 'buddy_wishes', 'buddies'].map((t) => h.fake.dump(t))
    expect(rows.every((r) => r.length > 0)).toBe(true)
    const responses = [
      await (await h.raw('GET', '/api/buddies', { identity: a.identity })).text(),
      await (await h.raw('GET', `/api/rooms/${room.id}`, { identity: b.identity })).text(),
      await (await wish(h, a.identity, room.id)).text(),
      await (await h.raw('POST', '/api/reports', { identity: c.identity, body: { targetType: 'signal', targetId: signal.id, reason: 'x' } })).text(),
      await (await h.raw('POST', '/api/blocks', { identity: c.identity, body: { targetVisitorId: b.visitor.id } })).text(),
    ]
    for (const [label, text] of [['rows', JSON.stringify(rows)], ...responses.map((r, i) => [`resp${i}`, r] as const)] as Array<[string, string]>) {
      expect(text, label).not.toMatch(/"(lat|lng|latGrid|lngGrid|lat_grid|lng_grid|latitude|longitude|key_hash|ip|ip_hash|key)"/)
      expect(text, label).not.toMatch(/\d+\.\d{4,}/)
      expect(text, label).not.toContain(a.identity.key)
    }
    for (const t of ['blocks', 'reports', 'buddy_wishes', 'buddies']) {
      for (const row of h.fake.dump(t)) {
        for (const col of Object.keys(row)) expect(col).not.toMatch(/lat|lng|^ip|hash|key/i)
      }
    }
    // buddies 行按字符串排序
    for (const r of h.fake.dump('buddies')) expect((r.a_id as string) < (r.b_id as string)).toBe(true)
  })
})

describe('/api/health 的高德探测（dev=true 才有）', () => {
  it('dev=true：不带 Key 请求 /v3/ip 一次；任何 HTTP 响应都算可达；抛错为 reachable:false', async () => {
    const seen: string[] = []
    const okFetch = (async (url: string) => { seen.push(url); return new Response('x', { status: 403 }) }) as unknown as typeof fetch
    const dev = mk({ dev: true, fetch: okFetch })
    const res = await body(await dev.raw('GET', '/api/health'))
    expect(res.amap).toEqual({ reachable: true, status: 403, ms: expect.any(Number), keyConfigured: false })
    expect(seen).toEqual(['https://restapi.amap.com/v3/ip'])
    expect(seen[0]).not.toMatch(/key=/i)
    const down = mk({ dev: true, fetch: (async () => { throw new Error('boom') }) as unknown as typeof fetch })
    expect((await body(await down.raw('GET', '/api/health'))).amap).toEqual({ reachable: false, status: null, ms: expect.any(Number), keyConfigured: false })
  })

  it('dev=false：不发探测请求、响应里没有 amap 字段', async () => {
    const seen: string[] = []
    const spy = (async (url: string) => { seen.push(url); return new Response('x') }) as unknown as typeof fetch
    const prod = mk({ dev: false, fetch: spy })
    expect(await body(await prod.raw('GET', '/api/health'))).toEqual({ ok: true })
    expect(seen).toEqual([])
  })

  it('线束缺省的 fetch 是假的：dev 的 health 不触网', async () => {
    const h = mk({ dev: true })
    expect((await body(await h.raw('GET', '/api/health'))).amap.reachable).toBe(true)
  })
})

describe('迁移前旧房间（spoke 列为 null）：读到消息后以消息为准并补列（§18.4）', () => {
  it('两列置 null：列表 met 为 false（已知并接受）；GET 单间读到消息后 met:true 并补上两列', async () => {
    const h = mk()
    const { a, room } = await metRoom(h)
    await (h.fake.client as any).from('rooms').update({ initiator_spoke: null, responder_spoke: null }).eq('id', room.id)
    expect(h.fake.dump('rooms')[0]).toMatchObject({ initiator_spoke: null, responder_spoke: null })
    const list = await body(await h.raw('GET', '/api/rooms', { identity: a.identity }))
    expect(list.items[0].met).toBe(false)
    const view = await body(await h.raw('GET', `/api/rooms/${room.id}`, { identity: a.identity }))
    expect(view.room.met).toBe(true)
    expect(h.fake.dump('rooms')[0]).toMatchObject({ initiator_spoke: true, responder_spoke: true })
    expect((await body(await h.raw('GET', '/api/rooms', { identity: a.identity }))).items[0].met).toBe(true)
  })
})
