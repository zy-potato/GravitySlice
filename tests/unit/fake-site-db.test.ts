/**
 * 假站点数据库自测（tests/support/fake-site-db.ts）：白名单、约束、过滤排序分页、并发钩子。
 * 假数据库不对，站点契约测试就不可信，所以单独测。
 */
import { beforeEach, describe, expect, it } from 'vitest'

import { MAX_QUERY_ROWS, createFakeSiteDb, type FakeSiteDb, type Row } from '../support/fake-site-db'

type Db = { from(t: string): any } // eslint-disable-line @typescript-eslint/no-explicit-any

const U1 = '11111111-1111-4111-8111-111111111111'
const U2 = '22222222-2222-4222-8222-222222222222'
const U3 = '33333333-3333-4333-8333-333333333333'

let fake: FakeSiteDb
let db: Db

beforeEach(() => {
  fake = createFakeSiteDb()
  db = fake.client as Db
})

function visitor(id: string, extra: Row = {}): Row {
  return { id, key_hash: 'h', name: `n-${id}`, avatar_seed: 'abcd1234', created_at: '2026-11-10T00:00:00Z', ...extra }
}

function signal(id: string, extra: Row = {}): Row {
  return {
    id, visitor_id: 'v1', slice: 'coffee', note: '', place_label: '楼下', need: 1, ttl_minutes: 30,
    lat_grid: 10, lng_grid: 20, status: 'active',
    created_at: '2026-11-10T00:00:00Z', expires_at: '2026-11-10T00:30:00Z', ...extra,
  }
}

describe('白名单', () => {
  it('客户端与查询上白名单以外的方法一律抛错', () => {
    expect(() => (db as unknown as { rpc: unknown }).rpc).toThrow('白名单')
    expect(() => db.from('visitors').neq).toThrow('白名单')
    expect(() => db.from('visitors').select('*').or).toThrow('白名单')
    expect(() => db.from('visitors').select('*').single).toThrow('白名单')
    expect(() => db.from('visitors').select('*').is).toThrow('白名单')
    expect(() => db.from('visitors').upsert).toThrow('白名单')
  })

  it('.in() 已不在白名单：调用即抛错（Qoder 实测平台不支持）', () => {
    expect(() => db.from('visitors').select('id').in('id', ['a'])).toThrow('白名单')
    expect(() => db.from('visitors').update({ name: 'x' }).in('id', ['a'])).toThrow('白名单')
    expect(() => db.from('visitors').delete().in('id', ['a'])).toThrow('白名单')
  })

  it('白名单内的方法都可链式调用', async () => {
    const r = await db
      .from('app.signals')
      .select('id', { count: 'exact' })
      .eq('status', 'active')
      .gte('lat_grid', 0)
      .lte('lat_grid', 5)
      .lt('lng_grid', 5)
      .order('created_at', { ascending: false })
      .range(0, 9)
      .limit(5)
    expect(r).toEqual({ data: [], error: null, count: 0 })
  })

  it('未指定操作、未知表、无过滤的 update/delete 都不静默通过', async () => {
    await expect((async () => db.from('visitors'))()).rejects.toThrow('没有指定操作')
    const unknown = await db.from('nope').select('*')
    expect(unknown.error?.code).toBe('42P01')
    await expect(db.from('visitors').update({ name: 'x' })).rejects.toThrow('必须带过滤条件')
    await expect(db.from('visitors').delete()).rejects.toThrow('必须带过滤条件')
  })

  it('insert 之后不能再接过滤；order/limit 只能用于 select', () => {
    expect(() => db.from('visitors').insert(visitor('a')).eq('id', 'a')).toThrow()
    expect(() => db.from('visitors').delete().eq('id', 'a').order('id')).toThrow('只能用在 select')
    expect(() => db.from('visitors').select('*').select('*')).toThrow('重复')
  })

  it('过滤值为 null 抛错（白名单没有 is）', () => {
    expect(() => db.from('visitors').select('*').eq('id', null)).toThrow('null')
  })
})

describe('主键与 UNIQUE', () => {
  it('主键冲突返回 error，不抛异常，原数据不变', async () => {
    expect((await db.from('visitors').insert(visitor('a'))).error).toBeNull()
    const dup = await db.from('visitors').insert(visitor('a', { name: '另一个' }))
    expect(dup.data).toBeNull()
    expect(dup.error).toMatchObject({ code: '23505', status: 409 })
    expect(fake.dump('visitors')).toHaveLength(1)
    expect(fake.dump('visitors')[0]?.name).toBe('n-a')
  })

  it('主键不能为空', async () => {
    const r = await db.from('visitors').insert({ name: 'x' })
    expect(r.error?.code).toBe('23502')
  })

  it('signal_slots 两个 UNIQUE：(visitor_id, slice) 与 (visitor_id, slot_no)', async () => {
    const slot = (v: string, slice: string, no: number, sid: string) =>
      ({ visitor_id: v, slice, slot_no: no, signal_id: sid, expires_at: '2026-11-10T01:00:00Z' })
    expect((await db.from('signal_slots').insert(slot('v1', 'coffee', 1, U1))).error).toBeNull()
    // 同访客同切片
    expect((await db.from('signal_slots').insert(slot('v1', 'coffee', 2, U2))).error?.code).toBe('23505')
    // 同访客同 slot_no
    expect((await db.from('signal_slots').insert(slot('v1', 'meal', 1, U2))).error?.code).toBe('23505')
    // 别的访客互不影响；同访客换切片换序号可以
    expect((await db.from('signal_slots').insert(slot('v2', 'coffee', 1, U2))).error).toBeNull()
    expect((await db.from('signal_slots').insert(slot('v1', 'meal', 2, U3))).error).toBeNull()
    expect(fake.dump('signal_slots')).toHaveLength(3)
  })

  it('NULL 不参与唯一性', async () => {
    const row = { visitor_id: 'v1', slice: null, slot_no: null, signal_id: U1, expires_at: null }
    expect((await db.from('signal_slots').insert(row)).error).toBeNull()
    expect((await db.from('signal_slots').insert(row)).error).toBeNull()
  })

  it('多行 insert 原子：有一行冲突则全部不写', async () => {
    await db.from('visitors').insert(visitor('a'))
    const r = await db.from('visitors').insert([visitor('b'), visitor('a')])
    expect(r.error?.code).toBe('23505')
    expect(fake.dump('visitors').map((x) => x.id)).toEqual(['a'])
    // 同一批里自相冲突也算
    const self = await db.from('visitors').insert([visitor('c'), visitor('c')])
    expect(self.error?.code).toBe('23505')
  })

  it('update 造成冲突时返回 error 且不改任何行', async () => {
    await db.from('visitors').insert([visitor('a'), visitor('b')])
    const r = await db.from('visitors').update({ id: 'a' }).eq('id', 'b')
    expect(r.error?.code).toBe('23505')
    expect(fake.dump('visitors').map((x) => x.id)).toEqual(['a', 'b'])
  })

  it('settings 主键：并发首次写盐，第二个插入冲突后读到第一个的值', async () => {
    await db.from('settings').insert({ key: 'ip_salt', value: 'first' })
    const second = await db.from('settings').insert({ key: 'ip_salt', value: 'second' })
    expect(second.error).not.toBeNull()
    const read = await db.from('settings').select('value').eq('key', 'ip_salt')
    expect(read.data).toEqual([{ value: 'first' }])
  })
})

describe('类型与列', () => {
  it('列名、类型不合法返回 error 而不是写入', async () => {
    expect((await db.from('visitors').insert(visitor('a', { nope: 1 }))).error?.code).toBe('42703')
    expect((await db.from('signals').insert(signal(U1, { need: 1.5 }))).error?.code).toBe('22P02')
    expect((await db.from('signals').insert(signal('not-a-uuid'))).error?.code).toBe('22P02')
    expect((await db.from('signals').insert(signal(U1, { created_at: 'yesterday' }))).error?.code).toBe('22P02')
    expect((await db.from('visitors').insert(visitor('a', { name: 5 }))).error?.code).toBe('22P02')
    expect((await db.from('visitors').select('nope')).error?.code).toBe('42703')
    expect((await db.from('visitors').select('*').eq('nope', 'x')).error?.code).toBe('42703')
    expect(fake.dump('signals')).toHaveLength(0)
  })

  it('timestamptz 规范化为 ISO 字符串；缺省列为 null；返回值是拷贝', async () => {
    await db.from('visitors').insert(visitor('a', { created_at: '2026-11-10T08:00:00+08:00' }))
    const r = await db.from('visitors').select('*').eq('id', 'a')
    expect(r.data?.[0]?.created_at).toBe('2026-11-10T00:00:00.000Z')
    expect(r.data?.[0]?.age_confirmed_at).toBeNull()
    ;(r.data?.[0] as Row).name = '被改了'
    expect(fake.dump('visitors')[0]?.name).toBe('n-a')
  })

  it('select 列投影；* 返回全部列', async () => {
    await db.from('visitors').insert(visitor('a'))
    expect((await db.from('visitors').select('id, name')).data).toEqual([{ id: 'a', name: 'n-a' }])
    expect(Object.keys((await db.from('visitors').select('*')).data?.[0] ?? {})).toHaveLength(6)
  })
})

describe('过滤、排序、分页、计数', () => {
  beforeEach(async () => {
    await db.from('signals').insert([
      signal(U1, { lat_grid: 1, created_at: '2026-11-10T00:01:00Z', expires_at: '2026-11-10T00:31:00Z' }),
      signal(U2, { lat_grid: 2, slice: 'meal', created_at: '2026-11-10T00:02:00Z', expires_at: '2026-11-10T00:10:00Z' }),
      signal(U3, { lat_grid: 3, created_at: '2026-11-10T00:03:00Z', expires_at: null, status: 'expired' }),
    ])
  })
  const ids = (r: { data: Row[] | null }) => (r.data ?? []).map((x) => String(x.id).slice(0, 1))

  it('eq / gte / lte / lt，多个条件取交集', async () => {
    expect(ids(await db.from('signals').select('id').eq('slice', 'coffee'))).toEqual(['1', '3'])
    expect(ids(await db.from('signals').select('id').eq('slice', 'meal'))).toEqual(['2'])
    expect(ids(await db.from('signals').select('id').gte('lat_grid', 2))).toEqual(['2', '3'])
    expect(ids(await db.from('signals').select('id').lte('lat_grid', 2))).toEqual(['1', '2'])
    expect(ids(await db.from('signals').select('id').lt('lat_grid', 2))).toEqual(['1'])
    expect(ids(await db.from('signals').select('id').eq('slice', 'coffee').gte('lat_grid', 2))).toEqual(['3'])
  })

  it('时间列按 ISO 比较；与 NULL 比较不成立', async () => {
    const r = await db.from('signals').select('id').lte('expires_at', '2026-11-10T00:30:00Z')
    expect(ids(r)).toEqual(['2'])
    // 过滤值给带时区偏移的写法也要按时刻比较
    const r2 = await db.from('signals').select('id').lte('expires_at', '2026-11-10T08:30:00+08:00')
    expect(ids(r2)).toEqual(['2'])
  })

  it('order 升降序，NULL 升序在后、降序在前；多列排序', async () => {
    expect(ids(await db.from('signals').select('id').order('created_at', { ascending: false }))).toEqual(['3', '2', '1'])
    expect(ids(await db.from('signals').select('id').order('expires_at'))).toEqual(['2', '1', '3'])
    expect(ids(await db.from('signals').select('id').order('expires_at', { ascending: false }))).toEqual(['3', '1', '2'])
    expect(ids(await db.from('signals').select('id').order('slice').order('lat_grid', { ascending: false }))).toEqual(['3', '1', '2'])
  })

  it('range 闭区间、limit、二者并用；count 为过滤后总数而非页大小', async () => {
    const r = await db.from('signals').select('id', { count: 'exact' }).order('lat_grid').range(1, 2)
    expect(ids(r)).toEqual(['2', '3'])
    expect(r.count).toBe(3)
    const l = await db.from('signals').select('id', { count: 'exact' }).eq('slice', 'coffee').limit(1)
    expect(ids(l)).toEqual(['1'])
    expect(l.count).toBe(2)
    expect((await db.from('signals').select('id').order('lat_grid').range(1, 5).limit(1)).data).toHaveLength(1)
    expect((await db.from('signals').select('id')).count).toBeNull()
  })

  it('未显式分页时最多返回 maxRows 行', async () => {
    const small = createFakeSiteDb({ maxRows: 2 })
    const sdb = small.client as Db
    await sdb.from('settings').insert([{ key: 'a', value: '1' }, { key: 'b', value: '2' }, { key: 'c', value: '3' }])
    expect((await sdb.from('settings').select('key')).data).toHaveLength(2)
    expect((await sdb.from('settings').select('key').limit(3)).data).toHaveLength(3)
    expect((await sdb.from('settings').select('key', { count: 'exact' })).count).toBe(3)
  })

  it('平台单次查询行数上限守卫（MAX_QUERY_ROWS = 1000）：超限返回 PGRST_LIMIT 错误', async () => {
    expect(MAX_QUERY_ROWS).toBe(1000)
    expect((await db.from('signals').select('id').limit(1000)).error).toBeNull()
    expect((await db.from('signals').select('id').range(0, 999)).error).toBeNull()
    expect((await db.from('signals').select('id').range(1000, 1999)).error).toBeNull()

    const overLimit = await db.from('signals').select('id').limit(1001)
    expect(overLimit).toEqual({
      data: null,
      error: { code: 'PGRST_LIMIT', status: 500, message: 'limit/range exceeds 1000 rows' },
      count: null,
    })

    const overRange = await db.from('signals').select('id').range(0, 1000)
    expect(overRange).toEqual({
      data: null,
      error: { code: 'PGRST_LIMIT', status: 500, message: 'limit/range exceeds 1000 rows' },
      count: null,
    })

    const overRangeOffset = await db.from('signals').select('id').range(500, 1500)
    expect(overRangeOffset.data).toBeNull()
    expect(overRangeOffset.error?.code).toBe('PGRST_LIMIT')
  })
})

describe('update / delete', () => {
  beforeEach(async () => {
    await db.from('visitors').insert([visitor('a'), visitor('b'), visitor('c')])
  })

  it('update 返回受影响行（接 .select()）；不接则 data 为 null', async () => {
    const withRows = await db.from('visitors').update({ name: '新' }).eq('id', 'a').select('id,name')
    expect(withRows).toEqual({ data: [{ id: 'a', name: '新' }], error: null, count: null })
    const without = await db.from('visitors').update({ name: '又新' }).eq('id', 'a')
    expect(without.data).toBeNull()
    expect(fake.dump('visitors').map((x) => x.name)).toEqual(['又新', expect.any(String), 'n-c'])
  })

  it('更新没有匹配行：成功且受影响为空数组', async () => {
    const r = await db.from('visitors').update({ name: 'x' }).eq('id', 'zzz').select('id')
    expect(r).toEqual({ data: [], error: null, count: null })
  })

  it('delete 返回被删行；只删匹配的', async () => {
    const r = await db.from('visitors').delete().eq('id', 'a').select('id')
    expect(r.data).toEqual([{ id: 'a' }])
    expect(fake.dump('visitors').map((x) => x.id)).toEqual(['b', 'c'])
  })

  it('惰性过期写法：update status where status=active and expires_at<=now', async () => {
    await db.from('signals').insert([
      signal(U1, { expires_at: '2026-11-10T00:10:00Z' }),
      signal(U2, { expires_at: '2026-11-10T02:00:00Z' }),
    ])
    const r = await db.from('signals').update({ status: 'expired', ended_at: '2026-11-10T00:10:00Z' })
      .eq('status', 'active').lte('expires_at', '2026-11-10T01:00:00Z').select('id')
    expect(r.data).toEqual([{ id: U1 }])
    expect(fake.dump('signals').map((x) => x.status)).toEqual(['expired', 'active'])
  })
})

describe('调用记录与测试钩子', () => {
  it('callCount / calls 记录表与操作', async () => {
    await db.from('visitors').insert(visitor('a'))
    await db.from('app.visitors').select('id')
    expect(fake.callCount).toBe(2)
    expect(fake.calls.map((c) => `${c.table}:${c.op}`)).toEqual(['visitors:insert', 'visitors:select'])
  })

  it('afterCall：第 N 次调用完成后、结果交付前先执行回调，用来插入另一请求', async () => {
    const order: string[] = []
    // 请求 A：先读后写（经典 check-then-act）；在 A 的读之后让 B 抢先写
    fake.afterCall(1, async () => {
      order.push('B 开始')
      await db.from('signal_slots').insert({
        visitor_id: 'v1', slice: 'coffee', slot_no: 1, signal_id: U2, expires_at: '2026-11-10T01:00:00Z',
      })
      order.push('B 写完')
    })
    const read = await db.from('signal_slots').select('slot_no').eq('visitor_id', 'v1')
    order.push('A 读到 ' + JSON.stringify(read.data))
    const write = await db.from('signal_slots').insert({
      visitor_id: 'v1', slice: 'coffee', slot_no: 1, signal_id: U1, expires_at: '2026-11-10T01:00:00Z',
    })
    order.push('A 写 ' + (write.error?.code ?? 'ok'))
    expect(order).toEqual(['B 开始', 'B 写完', 'A 读到 []', 'A 写 23505'])
  })

  it('afterCall 一次性；n 从注册时刻起算；回调里的调用不占用当前 n', async () => {
    await db.from('visitors').insert(visitor('a'))
    let fired = 0
    fake.afterCall(2, async () => {
      fired += 1
      await db.from('visitors').select('id')
    })
    await db.from('visitors').select('id') // 第 1 次
    expect(fired).toBe(0)
    await db.from('visitors').select('id') // 第 2 次触发
    expect(fired).toBe(1)
    await db.from('visitors').select('id')
    await db.from('visitors').select('id')
    expect(fired).toBe(1)
  })

  it('两个并发请求在 await 之间交错（微任务让出）', async () => {
    const log: string[] = []
    const run = async (name: string) => {
      await db.from('settings').select('key')
      log.push(`${name}1`)
      await db.from('settings').select('key')
      log.push(`${name}2`)
    }
    await Promise.all([run('a'), run('b')])
    expect(log).toEqual(['a1', 'b1', 'a2', 'b2'])
  })

  it('failWhen：匹配的调用返回 error，次数用尽后恢复', async () => {
    fake.failWhen({ table: 'signals', op: 'insert' }, { code: 'XX001', status: 500 })
    const failed = await db.from('signals').insert(signal(U1))
    expect(failed).toEqual({ data: null, error: { code: 'XX001', status: 500, message: 'injected failure' }, count: null })
    expect(fake.dump('signals')).toHaveLength(0)
    expect((await db.from('signals').insert(signal(U1))).error).toBeNull()
    // 不匹配的表 / 操作不受影响
    fake.failWhen({ table: 'visitors' }, undefined, 2)
    expect((await db.from('signals').select('id')).error).toBeNull()
    expect((await db.from('app.visitors').select('id')).error?.status).toBe(500)
  })

  it('reset 清空所有表', async () => {
    await db.from('visitors').insert(visitor('a'))
    fake.reset()
    expect(fake.dump('visitors')).toEqual([])
  })
})
