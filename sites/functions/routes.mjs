/* global Response, URL, TextEncoder, TextDecoder, crypto, console */
// 引力切片站点后端：全部业务逻辑。数据库对象、BackendError、时钟、随机源都经参数传入，
// 本文件不 import src/**、不依赖 npm 包，只用 Web 标准 API（DATA.md §12）。
import { BAND_ORDER, ORIGIN_GRID_METERS, SIGNAL_GRID_METERS, boundingBox, distanceBand, gridCoord, haversineMeters, latIndexRange, snapIndex, validLatLng } from './geo.mjs'
import { LIMITS, RETENTION_MS, emitExceeded, emitOver, originCheck, originOver, registerExceeded, registerOver, renameExceeded, renameOver } from './limits.mjs'
import { PLACES } from './places.mjs'
import { isAvatarSeed, isUuid, isVisitorId, isVisitorKey, newAvatarSeed, newUuid, newVisitorName, textProblem } from './text.mjs'

// ---------------------------------------------------------------- 常量

/**
 * 平台网关写入、客户端无法覆盖的「真实客户端 IP」请求头名（小写）。
 * 额度用完未能实测，所以默认 null：只算访客键，全站注册上限照常生效（DATA §12.5）。
 * 部署时按手册实测后改这一个常量。候选：'x-forwarded-for'（取最右一个，平台追加的）、'x-real-ip'、'cf-connecting-ip'。
 */
const TRUSTED_IP_HEADER = null

/**
 * 额外允许的 Origin 主机（host[:port]）。Origin 只比主机名加端口、不比协议；
 * 部署后若同源请求仍被拒（网关把 Host 改写成内部地址），把公网域名填在这里即可。
 */
const EXTRA_ALLOWED_HOSTS = ['gravity-slice-45dooydkvu2.qoder.zone']

export const NEARBY_LIMIT = 100
export const MAX_ACTIVE_SIGNALS = 3
const COARSE_LIMIT = 1000 // 包围盒粗筛最多取多少行
const BODY_LIMIT = 8192
const SLICES = [
  ['fresh-air', '下楼放风'], ['coffee', '咖啡'], ['meal', '饭搭子'],
  ['basketball', '篮球'], ['badminton', '羽毛球'], ['gaming', '开黑'],
]
const TTL_MINUTES = [15, 30, 60, 120]
const RADIUS_OPTIONS = [500, 2000, 5000, 50000]

const MSG = {
  internal: '服务开小差了，请稍后重试',
  unauthorized: '身份校验失败，请重新进入',
  origin: '请求来源不被允许',
  badLocation: '定位坐标无效，请重新定位或手动选择地标',
  notImplemented: '这个功能还没开放',
}

class Fail extends Error {
  /** field：只有 POST /api/signals 的拒绝会带（DATA §13.1），取值同 src/data 的 EmitField */
  constructor(status, code, reason, field) {
    super(reason)
    this.status = status
    this.code = code
    this.reason = reason
    this.field = field
  }
}
const bad = (reason, field) => new Fail(400, 'invalid_input', reason, field)
const forbidden = (reason) => new Fail(403, 'forbidden', reason)
const notFound = (reason = '找不到这个内容') => new Fail(404, 'not_found', reason)
const conflict = (reason, field) => new Fail(409, 'conflict', reason, field)
const tooMany = (reason) => new Fail(429, 'rate_limited', reason)
const unauthorized = () => new Fail(401, 'unauthorized', MSG.unauthorized)
const internal = () => new Fail(500, 'internal', MSG.internal)

// ---------------------------------------------------------------- 小工具

const iso = (ms) => new Date(ms).toISOString()
/** 库里取回的时间可能是 `+00:00` 形式，统一成 ISO（Z）；空值返回 null */
const isoOf = (v) => {
  if (v === null || v === undefined) return null
  const ms = Date.parse(v)
  return Number.isNaN(ms) ? null : iso(ms)
}
const msOf = (v) => {
  const ms = Date.parse(v)
  return Number.isNaN(ms) ? 0 : ms
}

const defaultRandomBytes = (n) => crypto.getRandomValues(new Uint8Array(n))
const toHex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('')
const utf8 = (text) => new TextEncoder().encode(text)

async function sha256Hex(text) {
  return toHex(await crypto.subtle.digest('SHA-256', utf8(text)))
}

async function hmacHex(secret, text) {
  const key = await crypto.subtle.importKey('raw', utf8(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return toHex(await crypto.subtle.sign('HMAC', key, utf8(text)))
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
}

function errorResponse(fail) {
  const error = { code: fail.code, reason: fail.reason }
  if (fail.field) error.field = fail.field
  return json({ error }, fail.status)
}

// ---------------------------------------------------------------- 数据库操作（唯一接触 db 的地方）
// 只用 DATA §12.2 白名单。部署时若平台某个操作不支持，只改这一段。

function createStore(db) {
  const ok = (op, result) => {
    if (result.error) {
      console.error('gs-db', op, String(result.error.code ?? ''))
      throw internal()
    }
    return result.data ?? []
  }

  /** insert 报错时不看错误码：用 conflictExists 重读，行已存在视为唯一冲突，否则按 500 抛出 */
  async function tryInsert(table, rows, conflictExists) {
    const result = await db.from(table).insert(rows)
    if (!result.error) return true
    if (await conflictExists()) return false
    console.error('gs-db', `${table}.insert`, String(result.error.code ?? ''))
    throw internal()
  }

  /** 平台不支持 .in()（2026-11-12 Qoder 实测 500）：去重后按 id 逐个 eq 读取，每批 10 个并行 */
  async function eachById(ids, query, op) {
    const unique = [...new Set(ids)]
    const rows = []
    for (let i = 0; i < unique.length; i += 10) {
      const results = await Promise.all(unique.slice(i, i + 10).map((id) => query(id)))
      for (const result of results) rows.push(...ok(op, result))
    }
    return rows
  }

  const store = {
    // visitors
    async visitorById(id) {
      return ok('visitors.select', await db.from('visitors').select('*').eq('id', id).limit(1))[0] ?? null
    },
    async visitorsByIds(ids) {
      return eachById(ids, (id) => db.from('visitors').select('id,name,avatar_seed').eq('id', id).limit(1), 'visitors.select')
    },
    insertVisitor(row) {
      return tryInsert('visitors', row, async () => (await store.visitorById(row.id)) !== null)
    },
    async updateVisitor(id, patch) {
      ok('visitors.update', await db.from('visitors').update(patch).eq('id', id))
    },

    // signals
    async signalById(id) {
      return ok('signals.select', await db.from('signals').select('*').eq('id', id).limit(1))[0] ?? null
    },
    async signalsByIds(ids) {
      return eachById(ids, (id) => db.from('signals').select('*').eq('id', id).limit(1), 'signals.select')
    },
    async signalsOfVisitor(visitorId) {
      return ok('signals.select', await db.from('signals').select('*').eq('visitor_id', visitorId).order('created_at', { ascending: false }).range(0, 199))
    },
    async signalsInBand({ slice, minLatIdx, maxLatIdx }) {
      return ok('signals.select',
        await db.from('signals').select('*').eq('slice', slice).eq('status', 'active')
          .gte('lat_grid', minLatIdx).lte('lat_grid', maxLatIdx)
          .order('created_at', { ascending: false }).limit(COARSE_LIMIT),
      )
    },
    async overdueInSlice(slice, nowIso) {
      return ok('signals.select',
        await db.from('signals').select('id,visitor_id,slice,expires_at').eq('slice', slice).eq('status', 'active')
          .lte('expires_at', nowIso).limit(200),
      )
    },
    async insertSignal(row) {
      ok('signals.insert', await db.from('signals').insert(row))
    },
    /** 仅当当前状态为 from 时更新；返回受影响行数 */
    async updateSignalIf(id, from, patch) {
      return ok('signals.update', await db.from('signals').update(patch).eq('id', id).eq('status', from).select('id')).length
    },

    // signal_slots
    async slotsOfVisitor(visitorId) {
      return ok('signal_slots.select', await db.from('signal_slots').select('*').eq('visitor_id', visitorId).limit(50))
    },
    insertSlot(row) {
      return tryInsert('signal_slots', row, async () =>
        (await store.slotsOfVisitor(row.visitor_id)).some((s) => s.slice === row.slice || s.slot_no === row.slot_no))
    },
    async deleteSlot(visitorId, slice, signalId) {
      ok('signal_slots.delete', await db.from('signal_slots').delete().eq('visitor_id', visitorId).eq('slice', slice).eq('signal_id', signalId))
    },

    // rate_events
    async rateEvents(bucket, key, sinceIso) {
      const rows = ok('rate_events.select', await db.from('rate_events').select('bucket,key,cell,at').eq('bucket', bucket).eq('key', key).gte('at', sinceIso).limit(1000))
      return rows.map((r) => ({ bucket: r.bucket, key: r.key, cell: r.cell, at: msOf(r.at) }))
    },
    async insertRateEvent(row) {
      ok('rate_events.insert', await db.from('rate_events').insert(row))
    },
    /** 按桶清过期行（不限键），保证没人再访问的键也不会留存 */
    async deleteStaleRateEvents(bucket, cutoffIso) {
      ok('rate_events.delete', await db.from('rate_events').delete().eq('bucket', bucket).lt('at', cutoffIso))
    },
    async deleteRateEvent(row) {
      ok('rate_events.delete', await db.from('rate_events').delete().eq('id', row.id))
    },

    // settings
    async setting(key) {
      return ok('settings.select', await db.from('settings').select('value').eq('key', key).limit(1))[0]?.value ?? null
    },
    insertSetting(row) {
      return tryInsert('settings', row, async () => (await store.setting(row.key)) !== null)
    },
  }
  return store
}

// ---------------------------------------------------------------- 视图（严格按 DATA §1.3：无坐标、无密钥、无哈希）

function visitorOut(row) {
  return {
    id: row.id,
    name: row.name,
    avatarSeed: row.avatar_seed,
    ageConfirmedAt: isoOf(row.age_confirmed_at),
    createdAt: isoOf(row.created_at),
  }
}

function visitorPublic(row) {
  return { id: row.id, name: row.name, avatarSeed: row.avatar_seed }
}

/** 读取时按服务端时钟折算过期：库里仍是 active 但已到期的，视图一律按 expired 返回 */
function effective(row, nowMs) {
  if (row.status === 'active' && msOf(row.expires_at) <= nowMs) {
    return { status: 'expired', endedAt: isoOf(row.expires_at) }
  }
  return { status: row.status, endedAt: isoOf(row.ended_at) }
}

function signalView(row, initiator, nowMs) {
  const { status, endedAt } = effective(row, nowMs)
  return {
    id: row.id,
    slice: row.slice,
    initiator: initiator ? visitorPublic(initiator) : { id: row.visitor_id, name: '未知访客', avatarSeed: row.visitor_id },
    placeLabel: row.place_label,
    note: row.note,
    need: Number(row.need),
    ttlMinutes: Number(row.ttl_minutes),
    status,
    isDemo: false,
    responseCount: 0, // M3 起由回应表计数
    expiresAt: isoOf(row.expires_at),
    endedAt,
    createdAt: isoOf(row.created_at),
  }
}

// ---------------------------------------------------------------- 请求读取

async function readJson(request, { optional = false } = {}) {
  const declared = Number.parseInt(request.headers.get('content-length') ?? '0', 10)
  if (declared > BODY_LIMIT) throw new Fail(413, 'payload_too_large', '提交的内容太大了')
  const reader = request.body?.getReader()
  if (!reader) {
    if (optional) return {}
    throw bad('请求内容无效')
  }
  const chunks = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > BODY_LIMIT) {
        await reader.cancel()
        throw new Fail(413, 'payload_too_large', '提交的内容太大了')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  if (size === 0) {
    if (optional) return {}
    throw bad('请求内容无效')
  }
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw bad('请求内容无效')
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  let parsed
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw bad('请求内容无效')
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw bad('请求内容无效')
  return parsed
}

/** 站点主机候选（host[:port]）：网关后 request.url 可能是内部地址，所以也认 Host / X-Forwarded-Host 首项 */
function siteHosts(request) {
  const hosts = new Set([new URL(request.url).host.toLowerCase(), ...EXTRA_ALLOWED_HOSTS.map((h) => h.toLowerCase())])
  const host = request.headers.get('host')
  if (host) hosts.add(host.toLowerCase())
  const forwarded = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
  if (forwarded) hosts.add(forwarded.toLowerCase())
  return hosts
}

function originAllowed(request) {
  const origin = request.headers.get('origin')
  if (origin === null) return request.method === 'GET' || request.method === 'HEAD'
  try {
    return siteHosts(request).has(new URL(origin).host)
  } catch {
    return false // 'null' 或无法解析
  }
}

function checkOrigin(request) {
  if (!originAllowed(request)) throw forbidden(MSG.origin)
}

/** 可信 IP：只认 TRUSTED_IP_HEADER；X-Forwarded-For 取最右一个（平台追加的），绝不取第一个 */
function trustedIp(request) {
  if (!TRUSTED_IP_HEADER) return null
  const value = request.headers.get(TRUSTED_IP_HEADER)
  if (!value) return null
  const parts = value.split(',').map((s) => s.trim()).filter(Boolean)
  return (TRUSTED_IP_HEADER === 'x-forwarded-for' ? parts[parts.length - 1] : parts[0]) ?? null
}

// ---------------------------------------------------------------- 校验

const sliceName = (key) => SLICES.find(([k]) => k === key)?.[1]
const builtinCells = (() => {
  let cells = null
  return () => {
    cells ??= new Set(PLACES.map((p) => {
      const { latIdx, lngIdx } = snapIndex(p.lat, p.lng, ORIGIN_GRID_METERS)
      return `${latIdx},${lngIdx}`
    }))
    return cells
  }
})()

function checkSlice(slice, field) {
  if (typeof slice !== 'string' || !sliceName(slice)) throw bad('未知的话题', field)
}
function checkLatLng(lat, lng, field) {
  if (!validLatLng(lat, lng)) throw bad(MSG.badLocation, field)
}

// ---------------------------------------------------------------- 应用

export function application({ db, BackendError, now = () => Date.now(), randomBytes = defaultRandomBytes, dev = false }) {
  const store = createStore(db)
  let saltCache = null

  // ---- 频控支撑

  async function salt() {
    if (saltCache) return saltCache
    let value = await store.setting('ip_salt')
    if (value === null) {
      const fresh = toHex(randomBytes(32))
      await store.insertSetting({ key: 'ip_salt', value: fresh })
      value = await store.setting('ip_salt') // 并发首次生成时以库里的为准
      if (value === null) throw internal()
    }
    saltCache = value
    return value
  }

  async function ipKeyOf(request) {
    const ip = trustedIp(request)
    if (!ip) return null
    return `ip:${(await hmacHex(await salt(), ip)).slice(0, 16)}`
  }

  const visitorKeyOf = (visitor) => `v:${visitor.id}`

  async function loadEvents(bucket, keys, windowMs, nowMs) {
    const since = iso(nowMs - windowMs)
    const lists = await Promise.all(keys.filter(Boolean).map((key) => store.rateEvents(bucket, key, since)))
    return lists.flat()
  }

  /**
   * 先写后验（并发防绕过）：写入本次事件 → 重读 → over(events) 为真则删掉自己写的行并 429。
   * 返回 release()：调用方后续步骤失败时撤销本次计数。
   */
  async function claim({ bucket, keys, watch = keys, cell, nowMs, over, keepOnOver = false }) {
    const rows = keys.filter(Boolean).map((key) => ({ id: newUuid(randomBytes), bucket, key, cell, at: iso(nowMs) }))
    for (const row of rows) await store.insertRateEvent(row)
    let released = false
    const release = async () => {
      if (released) return
      released = true
      for (const row of rows) {
        try {
          await store.deleteRateEvent(row)
        } catch {
          // 行 1 小时内自动过期
        }
      }
    }
    try {
      await store.deleteStaleRateEvents(bucket, iso(nowMs - (RETENTION_MS[bucket] ?? 3600000)))
    } catch {
      // 清理失败不影响本次请求；过期行不参与判定，下次写入时再清
    }
    try {
      const events = await loadEvents(bucket, watch, LIMITS[bucket].windowMs, nowMs)
      if (over(events)) {
        // origin 桶超限时保留自己的行：否则并发里先看到这行的请求会把它当成「已出现过的格」放行，而库里却无记录
        if (keepOnOver) released = true
        throw tooMany(LIMITS[bucket].reason)
      }
    } catch (error) {
      await release()
      throw error
    }
    return release
  }

  // ---- 身份

  async function authenticate(request) {
    const id = request.headers.get('x-gs-visitor')
    const key = request.headers.get('x-gs-key')
    if (!isVisitorId(id) || !isVisitorKey(key)) throw unauthorized()
    const row = await store.visitorById(id)
    if (!row || !safeEqual(row.key_hash, await sha256Hex(key))) throw unauthorized()
    return row
  }

  // ---- 信号过期落库（尽力而为：视图本身按 effective() 折算，不依赖这里成功）

  async function settleExpired(row) {
    try {
      const changed = await store.updateSignalIf(row.id, 'active', { status: 'expired', ended_at: isoOf(row.expires_at) })
      if (changed > 0) await store.deleteSlot(row.visitor_id, row.slice, row.id)
    } catch {
      // 忽略：下一次读取会再试
    }
  }

  async function expireOverdueInSlice(slice, nowMs) {
    try {
      for (const row of await store.overdueInSlice(slice, iso(nowMs))) await settleExpired(row)
    } catch {
      // 同上
    }
  }

  // ---- 路由处理

  async function health(request) {
    const body = { ok: true }
    if (dev) {
      body.trustedIp = trustedIp(request) !== null
      body.originOk = request.headers.get('origin') === null ? null : originAllowed(request) // 无 Origin 时为 null（无从判断）
    }
    return json(body)
  }

  async function registerVisitor(request) {
    const id = request.headers.get('x-gs-visitor')
    const key = request.headers.get('x-gs-key')
    if (!isVisitorId(id) || !isVisitorKey(key)) throw unauthorized()
    const body = await readJson(request, { optional: true })
    if (body.avatarSeed !== undefined && !isAvatarSeed(body.avatarSeed)) throw bad('头像参数无效')
    if (body.ageConfirmed !== undefined && typeof body.ageConfirmed !== 'boolean') throw bad('请求内容无效')
    const keyHash = await sha256Hex(key)
    const nowMs = now()

    const existing = async () => {
      const row = await store.visitorById(id)
      if (!row) return null
      if (!safeEqual(row.key_hash, keyHash)) throw unauthorized()
      if (body.ageConfirmed === true && !row.age_confirmed_at) {
        const ageConfirmedAt = iso(nowMs)
        await store.updateVisitor(id, { age_confirmed_at: ageConfirmedAt })
        return { ...row, age_confirmed_at: ageConfirmedAt }
      }
      return row
    }

    const found = await existing()
    if (found) return json(visitorOut(found))

    const ipKey = await ipKeyOf(request)
    const events = await loadEvents('visitor', ['all', ipKey], LIMITS.visitor.windowMs, nowMs)
    if (registerExceeded(events, { nowMs, ipKey })) throw tooMany(LIMITS.visitor.reason)

    const release = await claim({
      bucket: 'visitor', keys: ['all', ipKey], cell: '', nowMs, over: (ev) => registerOver(ev, { nowMs, ipKey }),
    })
    const row = {
      id,
      key_hash: keyHash,
      name: newVisitorName(randomBytes),
      avatar_seed: body.avatarSeed ?? newAvatarSeed(randomBytes),
      age_confirmed_at: body.ageConfirmed === true ? iso(nowMs) : null,
      created_at: iso(nowMs),
    }
    let inserted
    try {
      inserted = await store.insertVisitor(row)
    } catch (error) {
      await release()
      throw error
    }
    if (!inserted) {
      await release()
      // 并发注册同一个 id：以库里的为准（密钥对得上就当幂等，对不上 401）
      const raced = await existing()
      if (!raced) throw internal()
      return json(visitorOut(raced))
    }
    return json(visitorOut(row), 201)
  }

  async function getVisitor(me, id) {
    const targetId = id === 'me' ? me.id : id
    if (targetId === me.id) return json(visitorOut(me))
    if (!isVisitorId(targetId)) throw notFound('访客不存在')
    const row = await store.visitorById(targetId)
    if (!row) throw notFound('访客不存在')
    return json(visitorPublic(row))
  }

  async function renameVisitor(me, request) {
    const body = await readJson(request)
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name) throw bad('代号不能为空')
    const problem = textProblem(name, 20, '代号')
    if (problem) throw bad(problem)
    if (name === me.name) return json(visitorOut(me))
    const nowMs = now()
    const key = visitorKeyOf(me)
    const events = await loadEvents('rename', [key], LIMITS.rename.windowMs, nowMs)
    if (renameExceeded(events, { nowMs, visitorKey: key })) throw tooMany(LIMITS.rename.reason)
    const release = await claim({ bucket: 'rename', keys: [key], cell: '', nowMs, over: (ev) => renameOver(ev, { nowMs, visitorKey: key }) })
    try {
      await store.updateVisitor(me.id, { name })
    } catch (error) {
      await release()
      throw error
    }
    return json(visitorOut({ ...me, name }))
  }

  async function nearby(me, request) {
    const body = await readJson(request)
    checkSlice(body.slice)
    checkLatLng(body.lat, body.lng)
    if (!RADIUS_OPTIONS.includes(body.radius)) throw bad('无效的搜索半径')
    const nowMs = now()

    // 原点吸附 100m；内置地点（服务端自己判定）不计频控
    const idx = snapIndex(body.lat, body.lng, ORIGIN_GRID_METERS)
    const cellKey = `${idx.latIdx},${idx.lngIdx}`
    if (!builtinCells().has(cellKey)) {
      const visitorKey = visitorKeyOf(me)
      const ipKey = await ipKeyOf(request)
      const cell = (await hmacHex(await salt(), cellKey)).slice(0, 16)
      const events = await loadEvents('origin', [visitorKey, ipKey], LIMITS.origin.windowMs, nowMs)
      const verdict = originCheck(events, { nowMs, cell, visitorKey, ipKey })
      if (verdict.exceeded) throw tooMany(LIMITS.origin.reason)
      if (verdict.record.length > 0) {
        await claim({
          bucket: 'origin', keys: verdict.record, watch: [visitorKey, ipKey], cell, nowMs,
          over: (ev) => originOver(ev, { nowMs, visitorKey, ipKey }),
          keepOnOver: true,
        })
      }
    }

    await expireOverdueInSlice(body.slice, nowMs)
    const origin = gridCoord(idx.latIdx, idx.lngIdx, ORIGIN_GRID_METERS)
    const range = latIndexRange(boundingBox(origin.lat, origin.lng, body.radius), SIGNAL_GRID_METERS)
    const rows = await store.signalsInBand({ slice: body.slice, minLatIdx: range.min, maxLatIdx: range.max })

    const hits = []
    for (const row of rows) {
      if (row.visitor_id === me.id) continue
      if (msOf(row.expires_at) <= nowMs) continue
      const at = gridCoord(Number(row.lat_grid), Number(row.lng_grid), SIGNAL_GRID_METERS)
      const meters = haversineMeters(origin.lat, origin.lng, at.lat, at.lng)
      if (meters > body.radius) continue
      hits.push({ row, band: distanceBand(meters) })
    }
    hits.sort((a, b) => BAND_ORDER[a.band] - BAND_ORDER[b.band] || isoOf(b.row.created_at).localeCompare(isoOf(a.row.created_at)))
    const top = hits.slice(0, NEARBY_LIMIT)
    const initiators = new Map((await store.visitorsByIds([...new Set(top.map((h) => h.row.visitor_id))])).map((v) => [v.id, v]))
    return json({ items: top.map((h) => ({ ...signalView(h.row, initiators.get(h.row.visitor_id), nowMs), distanceBand: h.band })) })
  }

  /** 清掉本人已结束 / 已到期信号遗留的占位；信号行不存在的占位只在占位到期后清（可能是另一个 emit 正在进行） */
  async function reconcileSlots(me, nowMs) {
    const slots = await store.slotsOfVisitor(me.id)
    if (slots.length === 0) return
    const signals = new Map((await store.signalsByIds(slots.map((s) => s.signal_id))).map((s) => [s.id, s]))
    for (const slot of slots) {
      const signal = signals.get(slot.signal_id)
      if (signal) {
        if (signal.status === 'active' && msOf(signal.expires_at) <= nowMs) await settleExpired(signal)
        if (signal.status !== 'active' || msOf(signal.expires_at) <= nowMs) {
          await store.deleteSlot(slot.visitor_id, slot.slice, slot.signal_id)
        }
      } else if (msOf(slot.expires_at) <= nowMs) {
        await store.deleteSlot(slot.visitor_id, slot.slice, slot.signal_id)
      }
    }
  }

  async function emit(me, request) {
    if (!me.age_confirmed_at) throw forbidden('请先确认年满 18 岁')
    const body = await readJson(request)

    // 校验顺序与 src/data 内存实现一致；每类拒绝带 field（DATA §13.1）
    const placeLabel = typeof body.placeLabel === 'string' ? body.placeLabel.trim() : ''
    if (!placeLabel) throw bad('请填写一个模糊地标', 'placeLabel')
    const labelProblem = textProblem(placeLabel, 30, '地标')
    if (labelProblem) throw bad(labelProblem, 'placeLabel')
    if (body.note !== undefined && typeof body.note !== 'string') throw bad('请求内容无效')
    const note = (body.note ?? '').trim()
    const noteProblem = textProblem(note, 40, '一句话')
    if (noteProblem) throw bad(noteProblem, 'note')
    checkSlice(body.slice, 'slice')
    checkLatLng(body.lat, body.lng, 'place')
    if (!Number.isInteger(body.need) || body.need < 1 || body.need > 9) throw bad('还缺的人数需要是 1–9 的整数', 'need')
    if (!TTL_MINUTES.includes(body.ttlMinutes)) throw bad('有效期只能是 15/30/60/120 分钟', 'ttl')

    const nowMs = now()
    const visitorKey = visitorKeyOf(me)
    const ipKey = await ipKeyOf(request)
    const events = await loadEvents('emit', [visitorKey, ipKey], LIMITS.emit.windowMs, nowMs)
    if (emitExceeded(events, { nowMs, visitorKey, ipKey })) throw tooMany(LIMITS.emit.reason)

    const release = await claim({
      bucket: 'emit', keys: [visitorKey, ipKey], cell: '', nowMs, over: (ev) => emitOver(ev, { nowMs, visitorKey, ipKey }),
    })
    try {
      return await placeSignal(me, body, { note, placeLabel, nowMs })
    } catch (error) {
      await release() // 没发成功就不占发信号额度
      throw error
    }
  }

  async function placeSignal(me, body, { note, placeLabel, nowMs }) {
    await reconcileSlots(me, nowMs)

    const signalId = newUuid(randomBytes)
    const expiresAt = iso(nowMs + body.ttlMinutes * 60_000)
    let slotNo = 0
    for (let n = 1; n <= MAX_ACTIVE_SIGNALS && slotNo === 0; n += 1) {
      const placed = await store.insertSlot({ visitor_id: me.id, slice: body.slice, slot_no: n, signal_id: signalId, expires_at: expiresAt })
      if (placed) {
        slotNo = n
        continue
      }
      // 没占上：同切片已有占位 → 切片冲突；否则是该序号被占，试下一个
      const taken = await store.slotsOfVisitor(me.id)
      if (taken.some((s) => s.slice === body.slice)) {
        throw conflict(`你已有一条进行中的「${sliceName(body.slice)}」信号，结束它后再发`, 'slice')
      }
    }
    if (slotNo === 0) throw conflict(`最多同时进行 ${MAX_ACTIVE_SIGNALS} 条信号，先结束一条再发`, 'slice')

    const grid = snapIndex(body.lat, body.lng, SIGNAL_GRID_METERS)
    const row = {
      id: signalId,
      visitor_id: me.id,
      slice: body.slice,
      note,
      place_label: placeLabel,
      need: body.need,
      ttl_minutes: body.ttlMinutes,
      lat_grid: grid.latIdx,
      lng_grid: grid.lngIdx,
      status: 'active',
      created_at: iso(nowMs),
      expires_at: expiresAt,
      ended_at: null,
    }
    try {
      await store.insertSignal(row)
    } catch (error) {
      try {
        await store.deleteSlot(me.id, body.slice, signalId)
      } catch {
        // 占位到期后自动释放
      }
      throw error
    }
    return json(signalView(row, me, nowMs), 201)
  }

  function requireSignalId(id) {
    if (!isUuid(id)) throw notFound('信号不存在')
    return id
  }

  async function collapse(me, id) {
    const nowMs = now()
    const row = await store.signalById(requireSignalId(id))
    if (!row) throw notFound('信号不存在')
    if (row.visitor_id !== me.id) throw forbidden('只能结束自己发起的信号')
    if (row.status === 'active' && msOf(row.expires_at) <= nowMs) {
      await settleExpired(row)
      throw conflict('该信号已经结束')
    }
    if (row.status !== 'active') throw conflict('该信号已经结束')
    // 先改信号状态、后删占位：中途失败只会多占一会儿，到期后自动释放，不会超发
    const changed = await store.updateSignalIf(row.id, 'active', { status: 'collapsed', ended_at: iso(nowMs) })
    if (changed === 0) throw conflict('该信号已经结束')
    await store.deleteSlot(row.visitor_id, row.slice, row.id)
    return json({ ok: true })
  }

  async function getSignal(me, id) {
    const nowMs = now()
    const row = await store.signalById(requireSignalId(id))
    if (!row) throw notFound('信号不存在')
    if (row.visitor_id !== me.id && row.status === 'removed') throw notFound('信号不存在')
    const initiator = row.visitor_id === me.id ? me : (await store.visitorsByIds([row.visitor_id]))[0]
    return json(signalView(row, initiator, nowMs))
  }

  async function mySignals(me) {
    const nowMs = now()
    const rows = await store.signalsOfVisitor(me.id)
    return json({ items: rows.map((row) => signalView(row, me, nowMs)) })
  }

  // ---- 路由表

  /** M3 接口：占位，先过身份校验，一律 501 */
  function isM3Route(method, parts) {
    const [a, b, c] = parts
    if (a === 'signals' && b && c === 'responses') return method === 'GET' || method === 'POST'
    if (a === 'responses' && b && (c === 'accept' || c === 'decline')) return method === 'POST'
    if (a === 'signals' && b && c === 'room') return method === 'GET'
    if (a === 'rooms' && b && c === 'messages') return method === 'GET' || method === 'POST'
    if ((a === 'reports' || a === 'blocks') && parts.length === 1) return method === 'POST'
    return false
  }

  async function dispatch(request, parts) {
    const method = request.method
    checkOrigin(request)
    const [a, b, c] = parts

    if (a === 'health' && parts.length === 1 && method === 'GET') return health(request)
    if (a === 'visitors' && parts.length === 1 && method === 'POST') return registerVisitor(request)

    // 以下都要求有效身份；先校验身份再判断路由是否存在，未登录者探测不到接口细节
    const known =
      (a === 'visitors' && b && parts.length === 2 && (method === 'GET' || (b === 'me' && method === 'PATCH'))) ||
      (a === 'signals' && b === 'nearby' && parts.length === 2 && method === 'POST') ||
      (a === 'signals' && parts.length === 1 && method === 'POST') ||
      (a === 'signals' && b && b !== 'nearby' && parts.length === 2 && method === 'GET') ||
      (a === 'signals' && b && c === 'collapse' && parts.length === 3 && method === 'POST') ||
      (a === 'me' && b === 'signals' && parts.length === 2 && method === 'GET') ||
      isM3Route(method, parts)
    if (!known) throw notFound('接口不存在')
    const me = await authenticate(request)

    if (a === 'visitors') return method === 'PATCH' ? renameVisitor(me, request) : getVisitor(me, b)
    if (a === 'signals' && b === 'nearby') return nearby(me, request)
    if (a === 'signals' && parts.length === 1) return emit(me, request)
    if (a === 'signals' && c === 'collapse') return collapse(me, b)
    if (a === 'signals' && parts.length === 2) return getSignal(me, b)
    if (a === 'me') return mySignals(me)
    return json({ error: { code: 'not_implemented', reason: MSG.notImplemented } }, 501)
  }

  const routeLabel = (parts) => parts.map((p) => (isUuid(p) || isVisitorId(p) ? ':id' : p)).join('/')

  const PATH = /^(?:(?:\/functions\/v1)?\/(?:app|app-d[0-9a-f]{32}))?\/api(\/.*)?$/

  return async (ctx) => {
    const request = ctx.request
    const match = new URL(request.url).pathname.match(PATH)
    if (!match) {
      throw BackendError ? new BackendError('not_found', 404) : new Fail(404, 'not_found', '接口不存在')
    }
    const parts = (match[1] ?? '').split('/').filter(Boolean)
    try {
      return await dispatch(request, parts)
    } catch (error) {
      if (error instanceof Fail) return errorResponse(error)
      // 不回传 message / 堆栈；日志只记错误类型与代码，不记请求体与坐标
      console.error('gs-internal', `${request.method} /${routeLabel(parts)}`, String(error?.name ?? 'Error'), String(error?.code ?? ''))
      return errorResponse(internal())
    }
  }
}
