/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * 站点函数与 src 的一致性（docs/DATA.md §12.1）：sites/functions/*.mjs 自包含，凡与 src/lib、src/data
 * 重复的逻辑与常量，在这里断言两边结果一致；另含 limits.mjs 纯函数单测与迁移脚本 / 假库表结构的一致性。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { MAX_ACTIVE_SIGNALS, NEARBY_LIMIT, SLICES, normalizeCommentText } from '@/data/store'
import { bandOrder, boundingBox, distanceBand } from '@/lib/distance'
import { snapToGrid } from '@/lib/grid'
import { haversineMeters } from '@/lib/haversine'
import { isAvatarSeed, isVisitorId, isVisitorKey, newAvatarSeed, newId, newVisitorKey } from '@/lib/id'
import { CITIES, PLACES } from '@/lib/places'
import { containsSensitive } from '@/lib/sensitive'

import * as geo from '../../sites/functions/geo.mjs'
import * as limits from '../../sites/functions/limits.mjs'
import { CITIES as SITE_CITIES, PLACES as SITE_PLACES } from '../../sites/functions/places.mjs'
import * as routes from '../../sites/functions/routes.mjs'
import * as text from '../../sites/functions/text.mjs'
import { SITE_SCHEMA } from '../support/fake-site-db'
import { mulberry32 } from '../fixtures/virtual-users'

const ROOT = resolve(__dirname, '../..')
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

describe('常量与词表', () => {
  it('NEARBY_LIMIT、MAX_ACTIVE_SIGNALS 与 src/data 相同', () => {
    expect(routes.NEARBY_LIMIT).toBe(NEARBY_LIMIT)
    expect(routes.MAX_ACTIVE_SIGNALS).toBe(MAX_ACTIVE_SIGNALS)
  })

  it('敏感词表与 src/lib/sensitive.ts 逐词一致（含顺序）', () => {
    const src = read('src/lib/sensitive.ts')
    const block = /= \[([\s\S]*?)\]/.exec(src)![1]!
    const srcWords = [...block.matchAll(/'([^']+)'/g)].map((m) => m[1])
    expect(srcWords.length).toBeGreaterThan(20)
    expect(text.SENSITIVE_WORDS).toEqual(srcWords)
    for (const w of srcWords) {
      expect(text.containsSensitive(`前缀${w}后缀`)).toBe(w)
      expect(containsSensitive(`前缀${w}后缀`)).toBe(w)
    }
    for (const clean of ['', '下楼买杯咖啡', 'hello', '😀']) {
      expect(text.containsSensitive(clean)).toBe(containsSensitive(clean))
    }
  })

  it('textProblem 文案与内存实现一致', () => {
    expect(text.textProblem('字'.repeat(21), 20, '代号')).toBe('代号不能超过 20 字')
    expect(text.textProblem('😀'.repeat(20), 20, '代号')).toBeNull()
    expect(text.textProblem('来赌博吗', 20, '代号')).toBe('代号包含敏感词「赌博」，请修改后重试')
    expect(text.charLength('😀字a')).toBe(3)
  })

  it('normalizeCommentText 与 sensitiveText 与内存实现一致（3b L-1 空格/盲文空白/组合符拆词拦下）', () => {
    for (const sample of ['', '  你好\n\t世界  ', 'a\u200Bb\u202Ec\uFEFFd', '\u200D\uFE0F', '😀😀', '\u2800\u17B4', null, 42]) {
      expect(text.normalizeCommentText(sample), String(sample)).toEqual(normalizeCommentText(sample))
    }
    for (const split of ['赌 博', '赌\n博', '赌\u2800博', '赌\u0301博', '赌\u17B4博', '赌\u200B博']) {
      expect(text.containsSensitive(text.sensitiveText(split)), JSON.stringify(split)).toBe('赌博')
    }
  })

  it('格式校验与 src/lib/id.ts 判定一致；生成的值通过两边校验', () => {
    const samples = [
      newId(), newId().toUpperCase(), 'alice', '', null, 5, '00000000-0000-1000-8000-000000000000',
      newVisitorKey(), `${newVisitorKey()}x`, 'a'.repeat(43), 'a'.repeat(42), `${'a'.repeat(42)}!`,
      newAvatarSeed(), 'ABCDEFGH', 'abcdefg', 'abcdefghi', 'abc def1',
    ]
    for (const v of samples) {
      expect(text.isVisitorId(v), `id ${String(v)}`).toBe(isVisitorId(v))
      expect(text.isVisitorKey(v), `key ${String(v)}`).toBe(isVisitorKey(v))
      expect(text.isAvatarSeed(v), `seed ${String(v)}`).toBe(isAvatarSeed(v))
    }
    const rnd = (n: number) => crypto.getRandomValues(new Uint8Array(n))
    for (let i = 0; i < 50; i += 1) {
      expect(isVisitorId(text.newUuid(rnd))).toBe(true)
      expect(isAvatarSeed(text.newAvatarSeed(rnd))).toBe(true)
    }
  })

  it('服务端生成的代号：任意随机字节都 ≤20 字、不含敏感词、含「的」', () => {
    for (let a = 0; a < 256; a += 1) {
      for (let b = 0; b < 256; b += 4) {
        const name = text.newVisitorName(() => new Uint8Array([a, b]))
        expect([...name].length).toBeLessThanOrEqual(20)
        expect(containsSensitive(name)).toBeNull()
        expect(name).toContain('的')
      }
    }
  })
})

describe('内置地点表', () => {
  it('城市与 68 个地点：id、城市、名称、类型、坐标与 src/lib/places 完全一致', () => {
    expect(SITE_PLACES).toHaveLength(PLACES.length)
    expect(SITE_PLACES).toHaveLength(68)
    expect(SITE_CITIES.map((c: any) => [c.id, c.name, c.lat, c.lng])).toEqual(CITIES.map((c) => [c.id, c.name, c.lat, c.lng]))
    SITE_PLACES.forEach((p: any, i: number) => {
      const s = PLACES[i]!
      expect({ id: p.id, cityId: p.cityId, name: p.name, kind: p.kind, lat: p.lat, lng: p.lng }, p.id).toEqual({
        id: s.id, cityId: s.cityId, name: s.name, kind: s.kind, lat: s.lat, lng: s.lng,
      })
    })
    expect(new Set(SITE_PLACES.map((p: any) => p.id)).size).toBe(68)
  })
})

describe('geo.mjs 与 src/lib 一致', () => {
  const rnd = mulberry32(20261110)
  const points: Array<[number, number]> = [
    [0, 0], [31.2304, 121.4737], [39.9042, 116.4074], [22.5431, 114.0579], [-33.87, 151.21], [89.9, 10], [-89.9, -170],
    [55, 180], [-12.3, -180], [0.0005, 0.0005], [-0.0005, -0.0005],
  ]
  for (let i = 0; i < 300; i += 1) points.push([rnd() * 180 - 90, rnd() * 360 - 180])

  it('snapToGrid：100m 与 200m 网格输出完全相同（含两极附近与日期变更线）', () => {
    for (const [lat, lng] of points) {
      for (const m of [100, 200]) {
        expect(geo.snapToGrid(lat, lng, m), `${lat},${lng}@${m}`).toEqual(snapToGrid(lat, lng, m))
      }
    }
  })

  it('snapIndex → gridCoord 还原等于 snapToGrid；吸附幂等', () => {
    for (const [lat, lng] of points) {
      const idx = geo.snapIndex(lat, lng, 200)
      expect(Number.isInteger(idx.latIdx) && Number.isInteger(idx.lngIdx)).toBe(true)
      const back = geo.gridCoord(idx.latIdx, idx.lngIdx, 200)
      expect(back).toEqual(snapToGrid(lat, lng, 200))
      expect(geo.snapIndex(back.lat, back.lng, 200)).toEqual(idx)
    }
    expect(() => geo.snapIndex(Number.NaN, 0, 200)).toThrow()
    expect(() => geo.snapIndex(0, 0, 0)).toThrow()
  })

  it('distanceBand：边界与随机值一致；档位次序表一致', () => {
    expect(geo.BAND_ORDER).toEqual(bandOrder)
    for (const m of [0, 99.9, 100, 299.9, 300, 749.9, 750, 1499.9, 1500, 1999.9, 2000, 4999.9, 5000, 9999.9, 10000, 50000, 1e7]) {
      expect(geo.distanceBand(m), String(m)).toBe(distanceBand(m))
    }
    for (let i = 0; i < 500; i += 1) {
      const m = rnd() * 20000
      expect(geo.distanceBand(m)).toBe(distanceBand(m))
    }
  })

  it('haversineMeters 与 boundingBox 与 src 相同', () => {
    for (let i = 0; i < 200; i += 1) {
      const [a, b] = [points[i]!, points[i + 50]!]
      expect(geo.haversineMeters(a[0], a[1], b[0], b[1])).toBe(haversineMeters(a[0], a[1], b[0], b[1]))
    }
    for (const [lat, lng] of points.slice(0, 40)) {
      for (const r of [500, 2000, 5000, 50000]) expect(geo.boundingBox(lat, lng, r)).toEqual(boundingBox(lat, lng, r))
    }
  })

  it('latIndexRange 覆盖包围盒内所有 200m 网格的纬度格号', () => {
    for (const [lat, lng] of [[31.2304, 121.4737], [22.5, 114], [55, 37]] as const) {
      const box = geo.boundingBox(lat, lng, 50000)
      const range = geo.latIndexRange(box, 200)
      for (let la = box.minLat; la <= box.maxLat; la += 0.01) {
        const { latIdx } = geo.snapIndex(la, lng, 200)
        expect(latIdx).toBeGreaterThanOrEqual(range.min)
        expect(latIdx).toBeLessThanOrEqual(range.max)
      }
    }
  })

  it('validLatLng 拒绝非数、越界、无穷', () => {
    expect(geo.validLatLng(31, 121)).toBe(true)
    expect(geo.validLatLng(90, 180)).toBe(true)
    for (const [a, b] of [[91, 0], [0, 181], [-91, 0], [Number.NaN, 0], [Infinity, 0], ['1', 2], [null, 1], [undefined, 1]] as const) {
      expect(geo.validLatLng(a, b), `${String(a)},${String(b)}`).toBe(false)
    }
  })
})

describe('limits.mjs 频控纯函数', () => {
  const NOW = 1_000_000_000
  const ev = (bucket: string, key: string, at: number, cell = '') => ({ bucket, key, cell, at })
  const MIN = 60_000
  const HOUR = 60 * MIN

  it('阈值与文案（DATA §11.5）', () => {
    expect(limits.LIMITS.origin).toMatchObject({ windowMs: 10 * MIN, perVisitor: 8, perIp: 40, reason: '换位置太频繁了，稍后再试' })
    expect(limits.LIMITS.emit).toMatchObject({ windowMs: HOUR, perVisitor: 10, perIp: 30, reason: '发得太频繁了，稍后再试' })
    expect(limits.LIMITS.visitor).toMatchObject({ windowMs: HOUR, perIp: 20, global: 300, reason: '进入太频繁了，稍后再试' })
    expect(limits.LIMITS.rename).toMatchObject({ windowMs: 24 * HOUR, perVisitor: 5, reason: '改得太频繁了，明天再试' })
    expect(limits.LIMITS.respond).toMatchObject({ windowMs: 10 * MIN, perVisitor: 30, reason: '回应得太频繁了，稍后再试' })
    expect(limits.LIMITS.message).toMatchObject({ windowMs: MIN, perVisitor: 20, reason: '发得太快了，稍等一下' })
    expect(limits.LIMITS.comment).toMatchObject({ windowMs: HOUR, minuteMs: MIN, perMinute: 5, perHour: 30, reason: '评论得太勤了，过一会儿再说', field: 'comment' })
    expect(limits.RETENTION_MS).toEqual({ origin: HOUR, emit: HOUR, visitor: HOUR, rename: 24 * HOUR, respond: HOUR, message: HOUR, report: HOUR, block: HOUR, buddy: HOUR, post: 24 * HOUR, image: HOUR, mark: HOUR, comment: HOUR })
  })

  it('commentExceeded / commentOver：1 分钟 5 条、1 小时 30 条', () => {
    const inMin = (n: number) => Array.from({ length: n }, (_, i) => ev('comment', 'v:a', NOW - i * 1000))
    expect(limits.commentExceeded(inMin(4), { nowMs: NOW, visitorKey: 'v:a' })).toBe(false)
    expect(limits.commentExceeded(inMin(5), { nowMs: NOW, visitorKey: 'v:a' })).toBe(true)
    expect(limits.commentOver(inMin(5), { nowMs: NOW, visitorKey: 'v:a' })).toBe(false)
    expect(limits.commentOver(inMin(6), { nowMs: NOW, visitorKey: 'v:a' })).toBe(true)
    // 每 90 秒 1 条，共 31 条全落在 1 小时窗内且不触发 1 分钟上限
    const spread = (n: number) => Array.from({ length: n }, (_, i) => ev('comment', 'v:a', NOW - (i + 1) * 90_000))
    expect(limits.commentExceeded(spread(29), { nowMs: NOW, visitorKey: 'v:a' })).toBe(false)
    expect(limits.commentExceeded(spread(30), { nowMs: NOW, visitorKey: 'v:a' })).toBe(true)
    expect(limits.commentOver(spread(30), { nowMs: NOW, visitorKey: 'v:a' })).toBe(false)
    expect(limits.commentOver(spread(31), { nowMs: NOW, visitorKey: 'v:a' })).toBe(true)
  })

  it('inWindow：窗口左开右闭，未来事件不计', () => {
    expect(limits.inWindow(ev('emit', 'k', NOW - HOUR), NOW, HOUR)).toBe(false)
    expect(limits.inWindow(ev('emit', 'k', NOW - HOUR + 1), NOW, HOUR)).toBe(true)
    expect(limits.inWindow(ev('emit', 'k', NOW), NOW, HOUR)).toBe(true)
    expect(limits.inWindow(ev('emit', 'k', NOW + 1), NOW, HOUR)).toBe(false)
  })

  it('emitExceeded：第 10 次放行，第 11 次超限；别人的键与别的桶不计入', () => {
    const own = (n: number) => Array.from({ length: n }, (_, i) => ev('emit', 'v:a', NOW - i * 1000))
    expect(limits.emitExceeded(own(9), { nowMs: NOW, visitorKey: 'v:a', ipKey: null })).toBe(false)
    expect(limits.emitExceeded(own(10), { nowMs: NOW, visitorKey: 'v:a', ipKey: null })).toBe(true)
    expect(limits.emitExceeded([...own(9), ...Array.from({ length: 50 }, () => ev('emit', 'v:b', NOW)), ev('origin', 'v:a', NOW, 'x')],
      { nowMs: NOW, visitorKey: 'v:a', ipKey: null })).toBe(false)
    const ip = Array.from({ length: 30 }, () => ev('emit', 'ip:abc', NOW))
    expect(limits.emitExceeded(ip, { nowMs: NOW, visitorKey: 'v:z', ipKey: 'ip:abc' })).toBe(true)
    expect(limits.emitExceeded(ip, { nowMs: NOW, visitorKey: 'v:z', ipKey: null })).toBe(false)
    // 一小时前的不计
    expect(limits.emitExceeded(Array.from({ length: 10 }, () => ev('emit', 'v:a', NOW - HOUR)), { nowMs: NOW, visitorKey: 'v:a', ipKey: null })).toBe(false)
  })

  it('originCheck：同格不增加；第 9 个不同格超限且不记录；已有格的键不重复写；无 IP 键只算访客键', () => {
    const cells = (n: number, key = 'v:a') => Array.from({ length: n }, (_, i) => ev('origin', key, NOW - i, `c${i}`))
    const c8 = cells(8)
    const same = limits.originCheck(c8, { nowMs: NOW, cell: 'c3', visitorKey: 'v:a', ipKey: null })
    expect(same).toEqual({ exceeded: false, record: [] })
    const fresh = limits.originCheck(cells(7), { nowMs: NOW, cell: 'new', visitorKey: 'v:a', ipKey: null })
    expect(fresh).toEqual({ exceeded: false, record: ['v:a'] })
    const over = limits.originCheck(c8, { nowMs: NOW, cell: 'new', visitorKey: 'v:a', ipKey: null })
    expect(over).toEqual({ exceeded: true, record: [] })
    // IP 键阈值 40；访客键没超时 IP 键独立判定
    const ipEvents = [...cells(5, 'v:a'), ...cells(40, 'ip:x')]
    expect(limits.originCheck(ipEvents, { nowMs: NOW, cell: 'new', visitorKey: 'v:a', ipKey: 'ip:x' }).exceeded).toBe(true)
    expect(limits.originCheck(ipEvents, { nowMs: NOW, cell: 'new', visitorKey: 'v:a', ipKey: null }).exceeded).toBe(false)
    expect(limits.originCheck(cells(39, 'ip:x'), { nowMs: NOW, cell: 'new', visitorKey: 'v:a', ipKey: 'ip:x' })).toEqual({
      exceeded: false, record: ['v:a', 'ip:x'],
    })
    // 十分钟前的格不再占名额
    const old = Array.from({ length: 8 }, (_, i) => ev('origin', 'v:a', NOW - 10 * MIN, `o${i}`))
    expect(limits.originCheck(old, { nowMs: NOW, cell: 'new', visitorKey: 'v:a', ipKey: null }).exceeded).toBe(false)
  })

  it('registerExceeded：全站 300、IP 20；renameExceeded：24 小时 5 次', () => {
    const all = (n: number) => Array.from({ length: n }, () => ev('visitor', 'all', NOW))
    expect(limits.registerExceeded(all(299), { nowMs: NOW, ipKey: null })).toBe(false)
    expect(limits.registerExceeded(all(300), { nowMs: NOW, ipKey: null })).toBe(true)
    const ip = Array.from({ length: 20 }, () => ev('visitor', 'ip:q', NOW))
    expect(limits.registerExceeded(ip, { nowMs: NOW, ipKey: 'ip:q' })).toBe(true)
    expect(limits.registerExceeded(ip, { nowMs: NOW, ipKey: null })).toBe(false)
    const rn = (n: number, age = 0) => Array.from({ length: n }, () => ev('rename', 'v:a', NOW - age))
    expect(limits.renameExceeded(rn(4), { nowMs: NOW, visitorKey: 'v:a' })).toBe(false)
    expect(limits.renameExceeded(rn(5), { nowMs: NOW, visitorKey: 'v:a' })).toBe(true)
    expect(limits.renameExceeded(rn(5, 23 * HOUR), { nowMs: NOW, visitorKey: 'v:a' })).toBe(true)
    expect(limits.renameExceeded(rn(5, 24 * HOUR), { nowMs: NOW, visitorKey: 'v:a' })).toBe(false)
  })

  it('isStale / countIn / countExceeded', () => {
    expect(limits.isStale(ev('emit', 'k', NOW - HOUR), NOW)).toBe(true)
    expect(limits.isStale(ev('emit', 'k', NOW - HOUR + 1), NOW)).toBe(false)
    expect(limits.isStale(ev('rename', 'k', NOW - 23 * HOUR), NOW)).toBe(false)
    expect(limits.isStale(ev('rename', 'k', NOW - 24 * HOUR), NOW)).toBe(true)
    const events = [ev('emit', 'k', NOW), ev('emit', 'k', NOW - 5), ev('emit', 'other', NOW)]
    expect(limits.countIn(events, { bucket: 'emit', key: 'k', nowMs: NOW, windowMs: HOUR })).toBe(2)
    expect(limits.countExceeded(events, { bucket: 'emit', key: 'k', nowMs: NOW, windowMs: HOUR, max: 2 })).toBe(true)
    expect(limits.countExceeded(events, { bucket: 'emit', key: 'k', nowMs: NOW, windowMs: HOUR, max: 3 })).toBe(false)
  })
})

describe('建表脚本与假数据库 / 部署限制', () => {
  const sql = [
    'sites/migrations/001_init.sql',
    'sites/migrations/002_responses_rooms.sql',
    'sites/migrations/003_buddies_blocks.sql',
    'sites/migrations/004_posts.sql',
    'sites/migrations/005_comments_conversions.sql',
  ].map(read).join('\n')
  const noComments = sql.replace(/--.*$/gm, '')

  function parseTables() {
    const out: Record<string, { columns: Record<string, string>; pk: string[]; unique: string[][] }> = {}
    for (const m of noComments.matchAll(/CREATE TABLE app\.(\w+)\s*\(([\s\S]*?)\n\);/g)) {
      const t = { columns: {} as Record<string, string>, pk: [] as string[], unique: [] as string[][] }
      for (const raw of m[2]!.split('\n').map((l) => l.trim().replace(/,$/, '')).filter(Boolean)) {
        const uq = raw.match(/^UNIQUE \(([^)]+)\)$/)
        if (uq) {
          t.unique.push(uq[1]!.split(',').map((c) => c.trim()))
          continue
        }
        const col = raw.match(/^(\w+) (\w+)( PRIMARY KEY)?$/)
        expect(col, `无法解析列定义：${raw}`).not.toBeNull()
        t.columns[col![1]!] = col![2]!
        if (col![3]) t.pk.push(col![1]!)
      }
      out[m[1]!] = t
    }
    // 迁移 002 起用 ALTER TABLE … ADD COLUMN 给旧表加列
    for (const m of noComments.matchAll(/ALTER TABLE app\.(\w+) ADD COLUMN (\w+) (\w+);/g)) {
      const t = out[m[1]!]
      expect(t, `ALTER 的表 ${m[1]} 必须先建`).toBeDefined()
      t!.columns[m[2]!] = m[3]!
    }
    return out
  }

  it('表、列、类型、主键、UNIQUE 与假数据库 SITE_SCHEMA 一致', () => {
    const parsed = parseTables()
    expect(Object.keys(parsed).sort()).toEqual(Object.keys(SITE_SCHEMA).sort())
    for (const [name, def] of Object.entries(SITE_SCHEMA)) {
      const p = parsed[name]!
      expect(p.columns, name).toEqual(def.columns)
      expect(p.pk, name).toEqual(def.primaryKey ?? [])
      expect(p.unique, name).toEqual(def.unique ?? [])
    }
  })

  it('只用站点允许的 DDL 子集：无默认值 / CHECK / 外键 / 触发器 / 函数 / 数组 / numeric / varchar / 部分索引', () => {
    for (const banned of [/\bDEFAULT\b/i, /\bCHECK\b/i, /\bREFERENCES\b/i, /\bFOREIGN\b/i, /\bTRIGGER\b/i, /\bFUNCTION\b/i, /\[\]/, /\bnumeric\b/i, /\bvarchar\b/i, /\bserial\b/i, /\bGENERATED\b/i, /\bWHERE\b/i, /\bNOT NULL\b/i]) {
      expect(noComments, String(banned)).not.toMatch(banned)
    }
    const types = new Set([...noComments.matchAll(/^[ \t]+\w+ (\w+)/gm)].map((m) => m[1]))
    for (const t of types) expect(['text', 'integer', 'bigint', 'uuid', 'timestamptz', 'boolean', 'jsonb', 'UNIQUE']).toContain(t)
    // 索引：普通 CREATE INDEX，且对应 DATA §12.3
    expect([...noComments.matchAll(/CREATE INDEX \w+ ON app\.(\w+) \(([^)]+)\)/g)].map((m) => `${m[1]}(${m[2]})`)).toEqual([
      'signals(slice, status, lat_grid)', 'signals(visitor_id, status)', 'rate_events(bucket, key, at)',
      'responses(visitor_id, created_at)', 'rooms(initiator_id)', 'rooms(responder_id)', 'rooms(signal_id)',
      'room_messages(room_id, created_at)',
      'blocks(blocked_id)', 'reports(target_type, target_id)', 'buddies(b_id)',
      // 004_posts（DATA §29.3 / 报告 §1）
      'posts(created_at)', 'posts(like_count, created_at)', 'posts(city_id, created_at)', 'posts(slice, created_at)', 'posts(author_id, created_at)',
      'post_images(status, created_at)', 'post_images(post_id)', 'post_images(uploader_id, created_at)',
      'post_marks(visitor_id, created_at)', 'post_marks(post_id, kind)',
      // 005_comments_conversions（DATA §30）
      'post_comments(post_id, created_at)', 'post_comments(parent_id, created_at)', 'post_comments(author_id, created_at)',
      'post_conversions(post_id)',
    ])
  })

  it('表里没有任何经纬度小数列、IP 列或密钥明文列', () => {
    for (const [name, def] of Object.entries(SITE_SCHEMA)) {
      for (const [col, type] of Object.entries(def.columns)) {
        expect(col, `${name}.${col}`).not.toMatch(/^(lat|lng|latitude|longitude|ip|key_plain|secret)$/i)
        if (/lat|lng/.test(col)) expect(type, `${name}.${col}`).toBe('integer')
      }
    }
  })
})

describe('源码约束', () => {
  const files = ['routes', 'limits', 'geo', 'text', 'places', 'images'].map((f) => [f, read(`sites/functions/${f}.mjs`)] as const)

  it('sites/functions/*.mjs 自包含：不 import src/**、不依赖 npm 包、只相对引用同目录', () => {
    for (const [name, raw] of files) {
      const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
      for (const m of src.matchAll(/^\s*import[^'"]*['"]([^'"]+)['"]/gm)) {
        expect(m[1], `${name}.mjs`).toMatch(/^\.\/\w+\.mjs$/)
      }
      expect(src, name).not.toMatch(/\brequire\(|from\s+['"]@\/|src\//)
    }
  })

  it('routes.mjs 不使用白名单以外的 db 方法（静态检查）', () => {
    const src = read('sites/functions/routes.mjs')
    const allowed = new Set(['from', 'select', 'eq', 'in', 'gte', 'lte', 'lt', 'order', 'range', 'limit', 'insert', 'update', 'delete'])
    for (const m of src.matchAll(/db\s*\.from\(['"]\w+['"]\)([^;\n]*(?:\n\s+\.[^\n]*)*)/g)) {
      for (const c of m[1]!.matchAll(/\.(\w+)\(/g)) expect(allowed.has(c[1]!), `routes.mjs 用到了 .${c[1]}()`).toBe(true)
    }
    expect([...src.matchAll(/db\s*\.from\(/g)].length).toBeGreaterThan(10)
  })

  it('响应不带 CORS 允许头（源码里没有 access-control）', () => {
    expect(read('sites/functions/routes.mjs').toLowerCase()).not.toContain('access-control')
  })

  it('SLICES 名称与 src/data 一致（经行为验证见 site.specific；此处核对源码里的表）', () => {
    const src = read('sites/functions/routes.mjs')
    for (const s of SLICES) expect(src).toContain(`['${s.key}', '${s.name}']`)
  })
})
