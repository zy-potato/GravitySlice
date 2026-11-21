/* global Response, URL, TextEncoder, TextDecoder, crypto, console, fetch, setTimeout, clearTimeout, AbortController, URLSearchParams */
// 引力切片站点后端：全部业务逻辑。数据库对象、BackendError、时钟、随机源都经参数传入，
// 本文件不 import src/**、不依赖 npm 包，只用 Web 标准 API（DATA.md §12）。
import {
  BAND_ORDER, ORIGIN_GRID_METERS, SIGNAL_GRID_METERS, boundingBox, distanceBand, gcjToWgs, gridCoord, haversineMeters, latIndexRange,
  parseAmapLocation, snapIndex, validLatLng,
} from './geo.mjs'
import {
  LIMITS, RETENTION_MS, blockExceeded, blockOver, buddyExceeded, buddyOver, emitExceeded, emitOver, messageExceeded, messageOver,
  originCheck, originOver, registerExceeded, registerOver, renameExceeded, renameOver, reportExceeded, reportOver,
  respondExceeded, respondOver,
} from './limits.mjs'
import { PLACES } from './places.mjs'
import { createProbe } from './probe.mjs'
import { charLength, isAvatarSeed, isUuid, isVisitorId, isVisitorKey, newAvatarSeed, newUuid, newVisitorName, textProblem } from './text.mjs'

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
export const MY_ROOMS_LIMIT = 50 // 「我的房间」最多返回多少间（DATA §17.5）
export const ROOM_MESSAGES_LIMIT = 200 // 房间消息最多返回最近多少条
const RESPONSES_LIMIT = 500 // 一条信号最多读多少条回应
const MY_RESPONSES_LIMIT = 500 // 附近查询时最多读本人最近多少条回应（填 myResponse）
const ROOMS_SCAN_LIMIT = 200 // 「我的房间」按发起人、回应者各最多读多少间再合并
const ROOM_READONLY_MS = 2 * 60 * 60 * 1000 // 信号结束起满 2 小时只读（DATA §4）
export const BUDDIES_LIMIT = 100 // 搭子列表最多返回多少位（DATA §18.2）
const BUDDIES_SCAN_LIMIT = 500 // 按 a_id、b_id 各最多读多少条搭子关系
const BLOCKS_SCAN_LIMIT = 1000 // 按 blocker_id、blocked_id 各最多读多少条拉黑
const WISHES_SCAN_LIMIT = 500 // 本人最多读多少条「下次还约」意愿
const REPORTERS_SCAN_LIMIT = 50 // 数一条信号的不同举报人时最多读多少条
export const AUTO_REMOVE_REPORTS = 3 // 同一信号被 3 个不同人举报自动下架（DATA §2.1）
export const REPORT_REASON_MAX = 200 // 举报理由上限（DATA §18.4）
const AMAP_PROBE_URL = 'https://restapi.amap.com/v3/ip'
const AMAP_PROBE_TIMEOUT_MS = 3000
// 搜索任意地点（DATA §19.2）：关键字搜索无结果时再走地理编码；每次上游请求 3 秒超时
const AMAP_TEXT_URL = 'https://restapi.amap.com/v3/place/text'
const AMAP_GEO_URL = 'https://restapi.amap.com/v3/geocode/geo'
const AMAP_SEARCH_TIMEOUT_MS = 3000
export const PLACE_QUERY_MAX = 40 // 搜索词上限（去首尾空白后，按码点计）
export const PLACE_HITS_MAX = 10
const PLACE_NAME_MAX = 40
const PLACE_DETAIL_MAX = 60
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
  roomNotFound: '接头房间不存在',
  responseNotFound: '回应记录不存在',
  visitorNotFound: '访客不存在',
  blockedAccept: '双方存在拉黑关系，无法同意加入',
  placeQueryEmpty: '输入要搜索的地点',
  placeQueryLong: '搜索词太长了',
  placesUnavailable: '搜索暂时用不了，先从下面的地点里选',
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
/** 地点搜索的上游失败一律如此（DATA §19.2）：不透出上游内容，也不带 URL（URL 里有 Key） */
const unavailable = () => new Fail(503, 'unavailable', MSG.placesUnavailable)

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

/** 搭子一对人按字符串排序（DATA §18.4） */
const orderedPair = (x, y) => (x < y ? [x, y] : [y, x])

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
    /** 列表缓存 response_count / accepted_count（DATA §17.3） */
    async updateSignalCounts(id, patch) {
      ok('signals.update', await db.from('signals').update(patch).eq('id', id))
    },

    // responses
    async responseById(id) {
      return ok('responses.select', await db.from('responses').select('*').eq('id', id).limit(1))[0] ?? null
    },
    async responseOf(signalId, visitorId) {
      return ok('responses.select', await db.from('responses').select('*').eq('signal_id', signalId).eq('visitor_id', visitorId).limit(1))[0] ?? null
    },
    async responsesOfSignal(signalId) {
      return ok('responses.select',
        await db.from('responses').select('*').eq('signal_id', signalId).order('created_at', { ascending: true }).limit(RESPONSES_LIMIT))
    },
    async responsesOfVisitor(visitorId) {
      return ok('responses.select',
        await db.from('responses').select('signal_id,status').eq('visitor_id', visitorId).order('created_at', { ascending: false }).limit(MY_RESPONSES_LIMIT))
    },
    /** 拉黑联动用：本人的回应整行（含 id、raise_id） */
    async responseRowsOfVisitor(visitorId) {
      return ok('responses.select',
        await db.from('responses').select('*').eq('visitor_id', visitorId).order('created_at', { ascending: false }).limit(MY_RESPONSES_LIMIT))
    },
    insertResponse(row) {
      return tryInsert('responses', row, async () => (await store.responseOf(row.signal_id, row.visitor_id)) !== null)
    },
    /**
     * 仅当状态仍为 from、且仍是读到的那一轮举手（raise_id）时更新；返回受影响行数。
     * 带上 raise_id 是为了挡住「婉拒 → 重新举手」之后状态又回到 pending 的旧请求（DATA §17.4）
     */
    async updateResponseIf(row, from, patch) {
      return ok('responses.update',
        await db.from('responses').update(patch).eq('id', row.id).eq('status', from).eq('raise_id', row.raise_id).select('id')).length
    },

    // accept_slots
    async acceptSlotsOfSignal(signalId) {
      return ok('accept_slots.select', await db.from('accept_slots').select('*').eq('signal_id', signalId).limit(50))
    },
    /**
     * 没写进去一律返回 false，不在这里区分唯一冲突与别的错误：冲突的那一行可能转眼就被对方回滚删掉，
     * 重读看不到它并不代表出了故障。调用方重读占位表后再试，次数用完才按 500 处理
     */
    async insertAcceptSlot(row) {
      const result = await db.from('accept_slots').insert(row)
      if (result.error) console.error('gs-db', 'accept_slots.insert', String(result.error.code ?? ''))
      return !result.error
    },
    /** 只删某一轮举手留下的占位：之后合法同意的占位属于新一轮，raise_id 不同，删不到 */
    async deleteAcceptSlotOfRaise(responseId, raiseId) {
      ok('accept_slots.delete', await db.from('accept_slots').delete().eq('response_id', responseId).eq('raise_id', raiseId))
    },

    // rooms
    async roomById(id) {
      return ok('rooms.select', await db.from('rooms').select('*').eq('id', id).limit(1))[0] ?? null
    },
    async roomOfResponse(responseId) {
      return ok('rooms.select', await db.from('rooms').select('*').eq('response_id', responseId).limit(1))[0] ?? null
    },
    async roomsOfSignal(signalId) {
      return ok('rooms.select', await db.from('rooms').select('*').eq('signal_id', signalId).order('created_at', { ascending: false }).limit(50))
    },
    async roomsAs(column, visitorId) {
      return ok('rooms.select',
        await db.from('rooms').select('*').eq(column, visitorId).order('created_at', { ascending: false }).limit(ROOMS_SCAN_LIMIT))
    },
    insertRoom(row) {
      return tryInsert('rooms', row, async () => (await store.roomOfResponse(row.response_id)) !== null)
    },
    async updateRoom(id, patch) {
      ok('rooms.update', await db.from('rooms').update(patch).eq('id', id))
    },

    // room_messages：取最近 ROOM_MESSAGES_LIMIT 条，按 created_at 升序返回。
    // 先按升序多取一条：不超过上限（常见情形）就直接用；超过才改按降序取最近的再翻转
    async messagesOfRoom(roomId) {
      const query = (ascending, n) =>
        db.from('room_messages').select('*').eq('room_id', roomId).order('created_at', { ascending }).limit(n)
      const first = ok('room_messages.select', await query(true, ROOM_MESSAGES_LIMIT + 1))
      if (first.length <= ROOM_MESSAGES_LIMIT) return first
      return ok('room_messages.select', await query(false, ROOM_MESSAGES_LIMIT)).reverse()
    },
    async insertMessage(row) {
      ok('room_messages.insert', await db.from('room_messages').insert(row))
    },
    /** 某人在这间房里有没有发过消息（判定 met 的兜底：旧房间两列为 null，或置列失败） */
    async hasMessageFrom(roomId, senderId) {
      return ok('room_messages.select', await db.from('room_messages').select('id').eq('room_id', roomId).eq('sender_id', senderId).limit(1)).length > 0
    },

    // blocks（DATA §18.4）：单向记录，过滤时双向生效
    async blockRow(blockerId, blockedId) {
      return ok('blocks.select', await db.from('blocks').select('*').eq('blocker_id', blockerId).eq('blocked_id', blockedId).limit(1))[0] ?? null
    },
    async blocksBy(column, visitorId) {
      return ok('blocks.select', await db.from('blocks').select('blocker_id,blocked_id').eq(column, visitorId).limit(BLOCKS_SCAN_LIMIT))
    },
    insertBlock(row) {
      return tryInsert('blocks', row, async () => (await store.blockRow(row.blocker_id, row.blocked_id)) !== null)
    },

    // reports
    async reportOf(reporterId, targetType, targetId) {
      return ok('reports.select',
        await db.from('reports').select('*').eq('reporter_id', reporterId).eq('target_type', targetType).eq('target_id', targetId).limit(1))[0] ?? null
    },
    async reportersOf(targetType, targetId) {
      return ok('reports.select',
        await db.from('reports').select('reporter_id').eq('target_type', targetType).eq('target_id', targetId).limit(REPORTERS_SCAN_LIMIT))
    },
    insertReport(row) {
      return tryInsert('reports', row, async () => (await store.reportOf(row.reporter_id, row.target_type, row.target_id)) !== null)
    },

    // buddy_wishes：按「谁 → 对谁」一条
    async wishOf(wisherId, targetId) {
      return ok('buddy_wishes.select', await db.from('buddy_wishes').select('*').eq('wisher_id', wisherId).eq('target_id', targetId).limit(1))[0] ?? null
    },
    async wishesBy(wisherId) {
      return ok('buddy_wishes.select', await db.from('buddy_wishes').select('target_id').eq('wisher_id', wisherId).limit(WISHES_SCAN_LIMIT))
    },
    insertWish(row) {
      return tryInsert('buddy_wishes', row, async () => (await store.wishOf(row.wisher_id, row.target_id)) !== null)
    },
    async deleteWish(wisherId, targetId) {
      ok('buddy_wishes.delete', await db.from('buddy_wishes').delete().eq('wisher_id', wisherId).eq('target_id', targetId))
    },

    // buddies：无序的一对人一条，a_id < b_id
    async buddyOf(x, y) {
      const [a, b] = orderedPair(x, y)
      return ok('buddies.select', await db.from('buddies').select('*').eq('a_id', a).eq('b_id', b).limit(1))[0] ?? null
    },
    async buddiesAs(column, visitorId) {
      return ok('buddies.select',
        await db.from('buddies').select('*').eq(column, visitorId).order('created_at', { ascending: false }).limit(BUDDIES_SCAN_LIMIT))
    },
    insertBuddy(row) {
      return tryInsert('buddies', row, async () => (await store.buddyOf(row.a_id, row.b_id)) !== null)
    },
    async deleteBuddy(x, y) {
      const [a, b] = orderedPair(x, y)
      ok('buddies.delete', await db.from('buddies').delete().eq('a_id', a).eq('b_id', b))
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

/** 查不到的访客（不应发生）给个占位，不让整个列表失败 */
function visitorPublicOr(row, id) {
  return row ? visitorPublic(row) : { id, name: '未知访客', avatarSeed: id }
}

/** 读取时按服务端时钟折算过期：库里仍是 active 但已到期的，视图一律按 expired 返回 */
function effective(row, nowMs) {
  if (row.status === 'active' && msOf(row.expires_at) <= nowMs) {
    return { status: 'expired', endedAt: isoOf(row.expires_at) }
  }
  return { status: row.status, endedAt: isoOf(row.ended_at) }
}

/** 缓存列可空，null 当 0 */
const countOf = (v) => (v === null || v === undefined ? 0 : Number(v))

/**
 * stats 缺省时用 signals 上的缓存列（附近、我的信号）；getSignal 传入回应表与占位表的权威值（DATA §17.3）。
 * myResponse 只反映查看者本人（DATA §14.1）；initiatorIsBuddy 是查看者与发起人互为搭子（DATA §18.2），缺省 false。
 */
function signalView(row, initiator, nowMs, stats = {}) {
  const { status, endedAt } = effective(row, nowMs)
  const need = Number(row.need)
  return {
    id: row.id,
    slice: row.slice,
    initiator: visitorPublicOr(initiator, row.visitor_id),
    placeLabel: row.place_label,
    note: row.note,
    need,
    remaining: Math.max(0, need - (stats.acceptedCount ?? countOf(row.accepted_count))),
    ttlMinutes: Number(row.ttl_minutes),
    status,
    isDemo: false,
    responseCount: stats.responseCount ?? countOf(row.response_count),
    myResponse: stats.myResponse ?? null,
    initiatorIsBuddy: stats.initiatorIsBuddy ?? false,
    expiresAt: isoOf(row.expires_at),
    endedAt,
    createdAt: isoOf(row.created_at),
  }
}

function responseOut(row) {
  return {
    id: row.id,
    signalId: row.signal_id,
    responderId: row.visitor_id,
    status: row.status,
    createdAt: isoOf(row.created_at),
  }
}

function roomOut(row) {
  return {
    id: row.id,
    signalId: row.signal_id,
    initiatorId: row.initiator_id,
    responderId: row.responder_id,
    createdAt: isoOf(row.created_at),
  }
}

function messageOut(row) {
  return { id: row.id, roomId: row.room_id, senderId: row.sender_id, text: row.text, createdAt: isoOf(row.created_at) }
}

/** rooms 上冗余的最后一条消息（DATA §17.3） */
function lastMessageOf(row) {
  return row.last_at ? { senderId: row.last_sender_id, text: row.last_text, createdAt: isoOf(row.last_at) } : null
}

const isRoomParty = (row, visitorId) => row.initiator_id === visitorId || row.responder_id === visitorId
const peerIdOf = (row, viewerId) => (row.initiator_id === viewerId ? row.responder_id : row.initiator_id)

/** 双方都说过话（DATA §18.1）：以 rooms 上的两列为准；旧房间两列为 null 时按 false，快照与 wishBuddy 读消息补齐 */
const metOf = (row) => row.initiator_spoke === true && row.responder_spoke === true

/**
 * 房间视图（DATA §15.1、§18.2），查看者视角；last 缺省用 rooms 上的冗余列。
 * rel：{ met?, myWish, isBuddy }。myWish 只来自查看者本人的意愿行，对方点没点不影响任何字段（单方意愿不暴露）
 */
function roomView(row, viewerId, signal, peer, nowMs, rel, last = lastMessageOf(row)) {
  const { status, endedAt } = effective(signal, nowMs)
  const readOnlyAtMs = endedAt ? msOf(endedAt) + ROOM_READONLY_MS : null
  const createdAt = isoOf(row.created_at)
  return {
    id: row.id,
    signalId: row.signal_id,
    role: row.initiator_id === viewerId ? 'initiator' : 'responder',
    peer: visitorPublicOr(peer, peerIdOf(row, viewerId)),
    slice: row.slice,
    placeLabel: row.place_label,
    isDemo: false,
    signalStatus: status,
    readOnly: readOnlyAtMs !== null && nowMs > readOnlyAtMs,
    readOnlyAt: readOnlyAtMs === null ? null : iso(readOnlyAtMs),
    lastMessage: last,
    lastActivityAt: last?.createdAt ?? createdAt,
    createdAt,
    met: rel.met ?? metOf(row),
    myWish: rel.myWish,
    isBuddy: rel.isBuddy,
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

// ---------------------------------------------------------------- 地点搜索（DATA §19）

/** 搜索词：去首尾空白后 1–PLACE_QUERY_MAX 字；不过敏感词 */
function placeQuery(value) {
  const q = typeof value === 'string' ? value.trim() : ''
  if (q === '') throw bad(MSG.placeQueryEmpty)
  if (charLength(q) > PLACE_QUERY_MAX) throw bad(MSG.placeQueryLong)
  return q
}

/** 高德的字段有值时是字符串，没有值时是空数组 []（官方文档原话），统一成字符串 */
const amapText = (value) => (typeof value === 'string' ? value.trim() : '')

const clip = (text, max) => (charLength(text) > max ? [...text].slice(0, max).join('') : text)

/**
 * 省、市、区、地址拼成一行（code 审查 M3-6 低-3）：
 * - 与已拼的某一项完全相同 → 跳过（直辖市省市同名）；
 * - 以已拼部分的某个后缀开头（如地址自带「上海市黄浦区」或「黄浦区」前缀）→ 去掉这段前缀再接上，取最长的后缀；
 * - 其余原样接上（「南山区」之后的「南山」不会被吞掉）
 */
function joinPlaceParts(parts) {
  const kept = []
  for (const part of parts) {
    if (!part || kept.includes(part)) continue
    let rest = part
    for (let i = 0; i < kept.length; i += 1) {
      const suffix = kept.slice(i).join('')
      if (rest.startsWith(suffix)) {
        rest = rest.slice(suffix.length)
        break
      }
    }
    if (rest) kept.push(rest)
  }
  return kept.join('')
}

/** 关键字搜索的 pois → 原始条目（GCJ-02） */
function poiCandidates(body) {
  const pois = Array.isArray(body.pois) ? body.pois : []
  return pois.map((poi) => {
    if (poi === null || typeof poi !== 'object') return null
    return {
      name: amapText(poi.name),
      detail: joinPlaceParts([amapText(poi.pname), amapText(poi.cityname), amapText(poi.adname), amapText(poi.address)]),
      location: poi.location,
    }
  })
}

/** 地理编码的 geocodes → 原始条目：名称取去掉省市区前缀后的门牌部分，detail 为完整地址 */
function geocodeCandidates(body) {
  const geocodes = Array.isArray(body.geocodes) ? body.geocodes : []
  return geocodes.map((geo) => {
    if (geo === null || typeof geo !== 'object') return null
    const region = joinPlaceParts([amapText(geo.province), amapText(geo.city), amapText(geo.district)])
    const full = amapText(geo.formatted_address) || joinPlaceParts([region, amapText(geo.street), amapText(geo.number)])
    const name = region && full.startsWith(region) && full.length > region.length ? full.slice(region.length) : full
    return { name, detail: full, location: geo.location }
  })
}

/** GCJ-02 → WGS-84 → 吸附 100m；丢弃名称为空、坐标缺失或不合法的条目；名称与吸附后坐标都相同的去重；最多 10 条 */
function placeHits(candidates) {
  const seen = new Set()
  const items = []
  for (const candidate of candidates) {
    if (items.length >= PLACE_HITS_MAX) break
    if (!candidate || !candidate.name) continue
    const gcj = parseAmapLocation(candidate.location)
    if (!gcj) continue
    const wgs = gcjToWgs(gcj.lat, gcj.lng)
    if (!validLatLng(wgs.lat, wgs.lng)) continue
    const { latIdx, lngIdx } = snapIndex(wgs.lat, wgs.lng, ORIGIN_GRID_METERS)
    const name = clip(candidate.name, PLACE_NAME_MAX)
    const dedupeKey = `${name}|${latIdx},${lngIdx}`
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    const { lat, lng } = gridCoord(latIdx, lngIdx, ORIGIN_GRID_METERS)
    items.push({ id: `p${items.length + 1}`, name, detail: clip(candidate.detail, PLACE_DETAIL_MAX), lat, lng })
  }
  return items
}

/**
 * 高德 infocode 是否属于 Key、配额、权限、服务状态类失败（这类要报 503，不能当成「没结果」）。
 * 错误码表（lbs.amap.com/api/webservice/guide/tools/info，2026-11-14 核对）：10001–10045 为 Key/权限/配额/QPS/服务状态；
 * 40000–40003 为余额用完、服务到期（负责人口径只列了 1 开头，40000 段同属配额/服务类，一并算失败）；
 * 20000 段为请求参数/内容类、300xx 为引擎类，不在此列。infocode 缺失或格式不认识 → 不算服务类
 */
function amapServiceFailure(infocode) {
  const code = typeof infocode === 'number' ? String(infocode) : typeof infocode === 'string' ? infocode.trim() : ''
  return /^[14]\d{4}$/.test(code)
}

// ---------------------------------------------------------------- 应用

export function application({
  db, BackendError, now = () => Date.now(), randomBytes = defaultRandomBytes, dev = false,
  // 高德连通探测（DATA §18.6）与地点搜索（DATA §19.2）用；测试注入假实现，不触达网络
  fetch: fetchImpl = (input, init) => fetch(input, init),
  // 高德 Web 服务 Key（站点密钥 AMAP_KEY，由 index.ts 读取后传入）；不进响应、日志与错误信息
  amapKey = '',
  // 平台模块命名空间（index.ts 的 `import * as qoder`），只给 dev 探针看平台能力用（DATA §28.1）；本地测试不传
  platform = null,
}) {
  const store = createStore(db)
  // 存储探针只在 dev 时创建；dev=false 时 /_probe/* 走下面的未知路由（DATA §28.1）
  const probe = dev ? createProbe({ db, platform, randomBytes, now, fetch: fetchImpl }) : null
  const amapKeyValue = typeof amapKey === 'string' ? amapKey.trim() : ''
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

  // ---- 拉黑、搭子、意愿：每个请求按访客整批查，不逐条查（平台不支持 .in()，DATA §18.5）

  /** 与 visitorId 有拉黑关系（任一方向）的人：按 blocker_id、blocked_id 各查一次 */
  async function blockedPeers(visitorId) {
    const [mine, theirs] = await Promise.all([store.blocksBy('blocker_id', visitorId), store.blocksBy('blocked_id', visitorId)])
    return new Set([...mine.map((r) => r.blocked_id), ...theirs.map((r) => r.blocker_id)])
  }

  /** 两人之间是否有拉黑关系（任一方向） */
  async function isBlockedPair(x, y) {
    const [a, b] = await Promise.all([store.blockRow(x, y), store.blockRow(y, x)])
    return a !== null || b !== null
  }

  /** visitorId 的搭子关系行（按 a_id、b_id 各查一次），附带对方 id */
  async function buddyRowsOf(visitorId) {
    const [asA, asB] = await Promise.all([store.buddiesAs('a_id', visitorId), store.buddiesAs('b_id', visitorId)])
    return [...asA.map((row) => ({ row, peerId: row.b_id })), ...asB.map((row) => ({ row, peerId: row.a_id }))]
  }

  /** 两人都对对方有意愿 */
  async function bothWished(x, y) {
    const [a, b] = await Promise.all([store.wishOf(x, y), store.wishOf(y, x)])
    return a !== null && b !== null
  }

  /**
   * 让这对人的搭子行与双方意愿一致：都在 → 有搭子行；缺一 → 没有（DATA §18.5）。
   * 每次写完再读一遍意愿，与写之前的判断不符（期间有人点、解除或拉黑）就再来一轮；
   * 解除与拉黑都是先删意愿、后删搭子行，所以它们最后一步总能把并发插进来的搭子行删掉
   */
  async function settleBuddy(x, y, roomId, nowMs) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const both = await bothWished(x, y)
      if (both) {
        const [a, b] = orderedPair(x, y)
        await store.insertBuddy({ a_id: a, b_id: b, room_id: roomId, created_at: iso(nowMs) })
      } else {
        await store.deleteBuddy(x, y)
      }
      if ((await bothWished(x, y)) === both) return both
    }
    return (await store.buddyOf(x, y)) !== null
  }

  /** 删掉双方互相的意愿，再删搭子行（removeBuddy、block 共用；顺序见 settleBuddy） */
  async function dropBuddyPair(x, y) {
    await Promise.all([store.deleteWish(x, y), store.deleteWish(y, x)])
    await store.deleteBuddy(x, y)
  }

  /** 双方都说过话：两列都为 true 直接成立；否则按消息兜底判定，并把缺的列补上（尽力而为） */
  async function roomMet(room) {
    if (metOf(room)) return true
    const [initiatorSpoke, responderSpoke] = await Promise.all([
      room.initiator_spoke === true || store.hasMessageFrom(room.id, room.initiator_id),
      room.responder_spoke === true || store.hasMessageFrom(room.id, room.responder_id),
    ])
    await backfillSpoke(room, initiatorSpoke, responderSpoke)
    return initiatorSpoke && responderSpoke
  }

  async function backfillSpoke(room, initiatorSpoke, responderSpoke) {
    const patch = {}
    if (initiatorSpoke && room.initiator_spoke !== true) patch.initiator_spoke = true
    if (responderSpoke && room.responder_spoke !== true) patch.responder_spoke = true
    if (Object.keys(patch).length === 0) return
    try {
      await store.updateRoom(room.id, patch)
    } catch {
      // 下次读取再补
    }
  }

  // ---- 路由处理

  /** 不带 Key 请求一次高德，任何 HTTP 响应都算可达（DATA §18.6；为 M3-6 探路） */
  async function probeAmap() {
    const started = now()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), AMAP_PROBE_TIMEOUT_MS)
    try {
      const res = await fetchImpl(AMAP_PROBE_URL, { method: 'GET', signal: controller.signal })
      try {
        await res.body?.cancel()
      } catch {
        // 只看状态码
      }
      return { reachable: true, status: res.status, ms: Math.max(0, now() - started) }
    } catch {
      return { reachable: false, status: null, ms: Math.max(0, now() - started) }
    } finally {
      clearTimeout(timer)
    }
  }

  async function health(request) {
    const body = { ok: true }
    if (dev) {
      body.trustedIp = trustedIp(request) !== null
      body.originOk = request.headers.get('origin') === null ? null : originAllowed(request) // 无 Origin 时为 null（无从判断）
      body.amap = { ...(await probeAmap()), keyConfigured: amapKeyValue !== '' }
    }
    return json(body)
  }

  /**
   * 请求一次高德（DATA §19.2）：只发搜索参数与 Key，不转发任何请求头、访客 id、坐标、IP。
   * 超时、网络错误、HTTP 非 200、响应不是 JSON 对象 → 503 unavailable；捕获后不保留原始错误（其中可能带 URL，URL 里有 Key）。
   * status 不是 '1'：默认 503；lenient（只给地理编码兜底用）时，除 Key/配额/服务类失败（amapServiceFailure）外按没结果返回 null
   */
  async function amapGet(base, params, { lenient = false } = {}) {
    const query = new URLSearchParams({ ...params, output: 'JSON', key: amapKeyValue })
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), AMAP_SEARCH_TIMEOUT_MS)
    let body
    try {
      const res = await fetchImpl(`${base}?${query}`, { method: 'GET', signal: controller.signal })
      if (res.status !== 200) {
        try {
          await res.body?.cancel()
        } catch {
          // 只看状态码
        }
        throw unavailable()
      }
      body = await res.json()
    } catch {
      throw unavailable()
    } finally {
      clearTimeout(timer)
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw unavailable()
    if (String(body.status) === '1') return body
    if (lenient && !amapServiceFailure(body.infocode)) return null
    throw unavailable()
  }

  async function searchPlaces(request) {
    const body = await readJson(request)
    const q = placeQuery(body.q)
    if (!amapKeyValue) throw unavailable()
    const text = await amapGet(AMAP_TEXT_URL, { keywords: q, offset: String(PLACE_HITS_MAX), page: '1', extensions: 'base' })
    let items = placeHits(poiCandidates(text))
    if (items.length === 0) {
      // 关键字搜索没有可用结果（含门牌地址）：再试一次地理编码
      // 高德对无意义地址（如「zxqvjk」）回 status 0 + 20000/30000 段 infocode：按没结果处理（DATA §19.2）
      const geo = await amapGet(AMAP_GEO_URL, { address: q }, { lenient: true })
      items = geo ? placeHits(geocodeCandidates(geo)) : []
    }
    return json({ items })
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
    const [rows, blocked, buddyRows] = await Promise.all([
      store.signalsInBand({ slice: body.slice, minLatIdx: range.min, maxLatIdx: range.max }),
      blockedPeers(me.id),
      buddyRowsOf(me.id),
    ])
    const buddies = new Set(buddyRows.map((b) => b.peerId).filter((id) => !blocked.has(id)))

    const hits = []
    for (const row of rows) {
      if (row.visitor_id === me.id) continue
      if (blocked.has(row.visitor_id)) continue
      if (msOf(row.expires_at) <= nowMs) continue
      const at = gridCoord(Number(row.lat_grid), Number(row.lng_grid), SIGNAL_GRID_METERS)
      const meters = haversineMeters(origin.lat, origin.lng, at.lat, at.lng)
      if (meters > body.radius) continue
      hits.push({ row, band: distanceBand(meters), buddy: buddies.has(row.visitor_id) })
    }
    // 档位 → 搭子在前 → createdAt 降序（站点信号都是真实信号，DATA §18.2）
    hits.sort(
      (a, b) =>
        BAND_ORDER[a.band] - BAND_ORDER[b.band] ||
        Number(b.buddy) - Number(a.buddy) ||
        isoOf(b.row.created_at).localeCompare(isoOf(a.row.created_at)),
    )
    const top = hits.slice(0, NEARBY_LIMIT)
    // 计数用信号上的缓存列；本人的回应一次按 visitor_id 查出再对照，不逐条查（DATA §17.5）
    const [initiatorRows, myResponses] = await Promise.all([
      store.visitorsByIds([...new Set(top.map((h) => h.row.visitor_id))]),
      top.length > 0 ? store.responsesOfVisitor(me.id) : [],
    ])
    const initiators = new Map(initiatorRows.map((v) => [v.id, v]))
    const mine = new Map(myResponses.map((r) => [r.signal_id, r.status]))
    return json({
      items: top.map((h) => ({
        ...signalView(h.row, initiators.get(h.row.visitor_id), nowMs, { myResponse: mine.get(h.row.id) ?? null, initiatorIsBuddy: h.buddy }),
        distanceBand: h.band,
      })),
    })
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
    const mine = row.visitor_id === me.id
    if (!mine && row.status === 'removed') throw notFound('信号不存在')
    // 非本人且双方有拉黑关系：与不存在不可区分（DATA §2.1）
    if (!mine && (await isBlockedPair(me.id, row.visitor_id))) throw notFound('信号不存在')
    const [initiator, stats, buddy] = await Promise.all([
      mine ? me : store.visitorsByIds([row.visitor_id]).then((rows) => rows[0]),
      liveStats(row, mine ? null : me.id),
      mine ? null : store.buddyOf(me.id, row.visitor_id),
    ])
    await syncCounts(row, stats)
    return json(signalView(row, initiator, nowMs, { ...stats, initiatorIsBuddy: buddy !== null }))
  }

  async function mySignals(me) {
    const nowMs = now()
    const rows = await store.signalsOfVisitor(me.id)
    return json({ items: rows.map((row) => signalView(row, me, nowMs)) })
  }

  // ---- 回应计数（DATA §17.3：缓存列只给列表用，权威值是回应表与占位表）

  /**
   * 权威计数：回应表（不计 declined、不计与发起人有拉黑关系的人）与占位表行数（拉黑时已释放，DATA §18.5）；
   * viewerId 给出时按 (signal_id, visitor_id) 单查本人的 myResponse
   */
  async function liveStats(signal, viewerId) {
    const [responses, slots, mine, blocked] = await Promise.all([
      store.responsesOfSignal(signal.id),
      store.acceptSlotsOfSignal(signal.id),
      viewerId ? store.responseOf(signal.id, viewerId) : null,
      blockedPeers(signal.visitor_id),
    ])
    return {
      responseCount: responses.filter((r) => r.status !== 'declined' && !blocked.has(r.visitor_id)).length,
      acceptedCount: slots.length,
      myResponse: mine?.status ?? null,
    }
  }

  /** 缓存与权威值不一致时顺手纠正（尽力而为） */
  async function syncCounts(row, stats) {
    if (countOf(row.response_count) === stats.responseCount && countOf(row.accepted_count) === stats.acceptedCount) return
    try {
      await store.updateSignalCounts(row.id, { response_count: stats.responseCount, accepted_count: stats.acceptedCount })
    } catch {
      // 下一次 getSignal 或回应流转会再写
    }
  }

  /** 回应、同意、婉拒成功后重数再写（不做加减；并发时后写覆盖，下次重数纠正） */
  async function refreshCounts(signal) {
    try {
      const stats = await liveStats(signal, null)
      await store.updateSignalCounts(signal.id, { response_count: stats.responseCount, accepted_count: stats.acceptedCount })
    } catch {
      // 同上：只是缓存
    }
  }

  // ---- 回应流转（DATA §17.4：无事务，只靠 UNIQUE 与带条件的 update）

  function requireResponseId(id) {
    if (!isUuid(id)) throw notFound(MSG.responseNotFound)
    return id
  }

  /** 信号已到期或已结束：到期的顺手落库 */
  async function isEnded(signal, nowMs) {
    if (effective(signal, nowMs).status === 'active') return false
    if (signal.status === 'active') await settleExpired(signal)
    return true
  }

  async function respond(me, id) {
    if (!me.age_confirmed_at) throw forbidden('请先确认年满 18 岁')
    const nowMs = now()
    const signal = await store.signalById(requireSignalId(id))
    if (!signal) throw notFound('信号不存在')
    if (signal.visitor_id === me.id) throw forbidden('不能回应自己发起的信号')
    if (await isBlockedPair(me.id, signal.visitor_id)) throw forbidden('双方存在拉黑关系，无法回应')
    if (signal.status === 'removed') throw notFound('该信号不可用')
    if (await isEnded(signal, nowMs)) throw conflict('该信号已经结束')
    const existing = await store.responseOf(signal.id, me.id)
    // 幂等：pending/accepted 原样返回（人齐后也一样），之后才判人满（DATA §16.5）
    if (existing && existing.status !== 'declined') return json(responseOut(existing))
    if ((await store.acceptSlotsOfSignal(signal.id)).length >= Number(signal.need)) {
      throw conflict('人齐了，这条信号不再接受新的回应')
    }

    const visitorKey = visitorKeyOf(me)
    const events = await loadEvents('respond', [visitorKey], LIMITS.respond.windowMs, nowMs)
    if (respondExceeded(events, { nowMs, visitorKey })) throw tooMany(LIMITS.respond.reason)
    const release = await claim({
      bucket: 'respond', keys: [visitorKey], cell: '', nowMs, over: (ev) => respondOver(ev, { nowMs, visitorKey }),
    })
    let placed
    try {
      placed = await placeResponse(me, signal, existing, nowMs)
    } catch (error) {
      await release()
      throw error
    }
    if (!placed.wrote) await release() // 并发里另一个请求已写好，这次没有写入，不占额度
    await refreshCounts(signal)
    return json(responseOut(placed.row), placed.created ? 201 : 200)
  }

  /**
   * 新建回应，或把 declined 重新置为 pending（createdAt 更新为再次举手的时间，DATA §14.2）。
   * 每一轮举手换一个新的 raise_id：同意、婉拒、占位都认这一轮，旧一轮的请求不会作用到新一轮上
   */
  async function placeResponse(me, signal, existing, nowMs) {
    const at = iso(nowMs)
    const raiseId = newUuid(randomBytes)
    let current = existing
    if (!current) {
      const row = { id: newUuid(randomBytes), signal_id: signal.id, visitor_id: me.id, status: 'pending', raise_id: raiseId, created_at: at, updated_at: at }
      if (await store.insertResponse(row)) return { row, created: true, wrote: true }
      // 同一访客并发举手：UNIQUE (signal_id, visitor_id) 只放进一条，以库里那条为准
      current = await store.responseOf(signal.id, me.id)
      if (!current) throw internal()
      if (current.status !== 'declined') return { row: current, created: false, wrote: false }
    }
    const patch = { status: 'pending', raise_id: raiseId, created_at: at, updated_at: at }
    const changed = await store.updateResponseIf(current, 'declined', patch)
    if (changed > 0) return { row: { ...current, ...patch }, created: false, wrote: true }
    const latest = await store.responseById(current.id)
    if (!latest) throw internal()
    return { row: latest, created: false, wrote: false }
  }

  async function listResponses(me, id) {
    const signal = await store.signalById(requireSignalId(id))
    if (!signal) throw notFound('信号不存在')
    if (signal.visitor_id !== me.id) throw forbidden('只有发起人能查看回应列表')
    const [all, blocked] = await Promise.all([store.responsesOfSignal(signal.id), blockedPeers(me.id)])
    const rows = all.filter((r) => !blocked.has(r.visitor_id))
    const responders = new Map((await store.visitorsByIds(rows.map((r) => r.visitor_id))).map((v) => [v.id, v]))
    return json({
      items: rows.map((r) => ({ ...responseOut(r), responder: visitorPublicOr(responders.get(r.visitor_id), r.visitor_id) })),
    })
  }

  /**
   * 给这一轮举手占一个同意位（slot_no = 1..need）。已有本轮的占位 → 直接返回；全部被占：required 时 409，否则放过
   * （已 accepted 的回应补位时不因满员失败；占位行数受 UNIQUE (signal_id, slot_no) 限制，补位本身不会超员）。
   * 本回应名下若留着别的轮次的占位：重读回应，确认那一轮已作废才删掉再占；
   * 若那正是回应的当前轮次，说明本请求读到的回应已过时，不动它，交给后面带 raise_id 条件的 update 判定。
   */
  async function takeAcceptSlot(signal, response, required) {
    const need = Number(signal.need)
    // 每一轮要么返回，要么是别人刚占了一个位或清掉了一个作废占位；次数用完说明插入一直失败却看不到冲突行，按 500 处理
    for (let attempt = 0; ; attempt += 1) {
      if (attempt >= need + 6) throw internal()
      const slots = await store.acceptSlotsOfSignal(signal.id)
      const own = slots.find((s) => s.response_id === response.id)
      if (own) {
        if (own.raise_id === response.raise_id) return
        const fresh = await store.responseById(response.id)
        if (!fresh || fresh.raise_id === own.raise_id) return
        await store.deleteAcceptSlotOfRaise(response.id, own.raise_id)
        continue
      }
      let free = 0
      for (let n = 1; n <= need && free === 0; n += 1) {
        if (!slots.some((s) => s.slot_no === n)) free = n
      }
      if (free === 0) {
        if (required) throw conflict('人已经齐了，无法再同意')
        return
      }
      // 没占上：该序号被别人抢先，或同一回应的另一个 accept 已占位；重读后继续
      if (await store.insertAcceptSlot({ signal_id: signal.id, slot_no: free, response_id: response.id, raise_id: response.raise_id })) return
    }
  }

  /** 一条已同意的回应对应一间房；UNIQUE (response_id) 冲突即读已有的 */
  async function ensureRoom(signal, response, nowMs) {
    const found = await store.roomOfResponse(response.id)
    if (found) return found
    const row = {
      id: newUuid(randomBytes),
      signal_id: signal.id,
      response_id: response.id,
      initiator_id: signal.visitor_id,
      responder_id: response.visitor_id,
      slice: signal.slice,
      place_label: signal.place_label,
      created_at: iso(nowMs),
    }
    if (await store.insertRoom(row)) return row
    const raced = await store.roomOfResponse(response.id)
    if (!raced) throw internal()
    return raced
  }

  async function accept(me, id) {
    const nowMs = now()
    const response = await store.responseById(requireResponseId(id))
    if (!response) throw notFound(MSG.responseNotFound)
    const signal = await store.signalById(response.signal_id)
    if (!signal) throw notFound('信号不存在')
    if (signal.visitor_id !== me.id) throw forbidden('只有发起人能处理回应')
    // 幂等自愈分支遇到拉黑也一律拒绝，不补占位（DATA §18.5）
    if (await isBlockedPair(me.id, response.visitor_id)) throw forbidden(MSG.blockedAccept)
    if (await isEnded(signal, nowMs)) throw conflict('信号已结束，无法再同意加入')
    if (response.status === 'declined') throw conflict('该回应已被婉拒，无法再同意')

    // 先占位、再改状态、最后建房：中途失败只会留下「占了位、未建房」，重试即补齐，不会超员
    await takeAcceptSlot(signal, response, response.status !== 'accepted')
    if (response.status !== 'accepted') {
      const changed = await store.updateResponseIf(response, 'pending', { status: 'accepted', updated_at: iso(nowMs) })
      if (changed === 0 && (await store.responseById(response.id))?.status !== 'accepted') {
        // 被并发婉拒：这一轮举手已作废，只退还这一轮的占位（之后重新举手再被同意的占位属于新一轮，不受影响）
        await store.deleteAcceptSlotOfRaise(response.id, response.raise_id)
        await refreshCounts(signal)
        throw conflict('回应状态已变化，请刷新后再试')
      }
    }
    // 占位之后再查一次拉黑：开头检查之后才生效的拉黑可能没看到这个占位，由这里退还（拉黑那边也会按回应删占位）
    if (await isBlockedPair(me.id, response.visitor_id)) {
      await store.deleteAcceptSlotOfRaise(response.id, response.raise_id)
      await refreshCounts(signal)
      throw forbidden(MSG.blockedAccept)
    }
    const room = await ensureRoom(signal, response, nowMs)
    await refreshCounts(signal)
    return json(roomOut(room))
  }

  async function decline(me, id) {
    const nowMs = now()
    const response = await store.responseById(requireResponseId(id))
    if (!response) throw notFound(MSG.responseNotFound)
    const signal = await store.signalById(response.signal_id)
    if (!signal) throw notFound('信号不存在')
    if (signal.visitor_id !== me.id) throw forbidden('只有发起人能处理回应')
    if (response.status === 'accepted') throw conflict('该回应已被同意，无法再婉拒')
    let row = response
    if (response.status === 'pending') {
      const at = iso(nowMs)
      const changed = await store.updateResponseIf(response, 'pending', { status: 'declined', updated_at: at })
      if (changed > 0) row = { ...response, status: 'declined', updated_at: at }
      else {
        row = await store.responseById(response.id)
        if (!row) throw notFound(MSG.responseNotFound)
        if (row.status === 'accepted') throw conflict('该回应已被同意，无法再婉拒')
      }
    }
    // 中途失败的同意可能留下「占了位、回应仍 pending」的占位：婉拒后一并释放，免得永久少一个名额。
    // 走到这里，开头读到的那一轮举手必然已被婉拒（本次或并发的另一次），只删那一轮的占位
    await store.deleteAcceptSlotOfRaise(response.id, response.raise_id)
    await refreshCounts(signal)
    return json(responseOut(row))
  }

  // ---- 接头房间（DATA §15、§17.2：非双方一律 404，与房间不存在不可区分）

  async function visibleRoom(me, id) {
    if (!isUuid(id)) throw notFound(MSG.roomNotFound)
    const room = await store.roomById(id)
    if (!room || !isRoomParty(room, me.id)) throw notFound(MSG.roomNotFound)
    return room
  }

  async function signalRoom(me, id) {
    const [rooms, blocked] = await Promise.all([store.roomsOfSignal(requireSignalId(id)), blockedPeers(me.id)])
    // 发起人可能有多间（同意了多人），取最新一间未拉黑的；回应者只有自己那间
    const room = rooms.filter((r) => isRoomParty(r, me.id) && !blocked.has(peerIdOf(r, me.id))).sort((a, b) => isoOf(b.created_at).localeCompare(isoOf(a.created_at)))[0]
    if (!room) throw notFound(MSG.roomNotFound)
    return json(roomOut(room))
  }

  async function myRooms(me) {
    const nowMs = now()
    const [asInitiator, asResponder, blocked, wishes, buddyRows] = await Promise.all([
      store.roomsAs('initiator_id', me.id),
      store.roomsAs('responder_id', me.id),
      blockedPeers(me.id),
      store.wishesBy(me.id),
      buddyRowsOf(me.id),
    ])
    const wished = new Set(wishes.map((w) => w.target_id))
    const buddies = new Set(buddyRows.map((b) => b.peerId))
    // 先排除拉黑的房间，再按冗余列算出 lastActivityAt 排序截断，只为留下的房间读信号与对方
    const activity = (row) => (row.last_at ? isoOf(row.last_at) : isoOf(row.created_at))
    const rows = [...asInitiator, ...asResponder]
      .filter((row) => !blocked.has(peerIdOf(row, me.id)))
      .sort((a, b) => activity(b).localeCompare(activity(a)) || isoOf(b.created_at).localeCompare(isoOf(a.created_at)))
      .slice(0, MY_ROOMS_LIMIT)
    const [signalRows, peerRows] = await Promise.all([
      store.signalsByIds(rows.map((r) => r.signal_id)),
      store.visitorsByIds(rows.map((r) => peerIdOf(r, me.id))),
    ])
    const signals = new Map(signalRows.map((r) => [r.id, r]))
    const peers = new Map(peerRows.map((v) => [v.id, v]))
    const items = []
    for (const row of rows) {
      const signal = signals.get(row.signal_id)
      const peerId = peerIdOf(row, me.id)
      if (signal) items.push(roomView(row, me.id, signal, peers.get(peerId), nowMs, { myWish: wished.has(peerId), isBuddy: buddies.has(peerId) }))
    }
    return json({ items })
  }

  /** 双方之一且双方无拉黑关系；拉黑与不存在不可区分（DATA §2.1 getMeetRoomById） */
  async function unblockedRoom(me, id) {
    const room = await visibleRoom(me, id)
    if (await isBlockedPair(me.id, peerIdOf(room, me.id))) throw notFound(MSG.roomNotFound)
    return room
  }

  /** GET /api/rooms/:id：先确认可见（含拉黑），再读消息（DATA §17.1）；lastMessage 与 met 以读到的消息为准 */
  async function roomSnapshot(me, id) {
    const nowMs = now()
    const room = await unblockedRoom(me, id)
    const peerId = peerIdOf(room, me.id)
    const [signal, peers, messages, wish, buddy] = await Promise.all([
      store.signalById(room.signal_id),
      store.visitorsByIds([peerId]),
      store.messagesOfRoom(room.id),
      store.wishOf(me.id, peerId),
      store.buddyOf(me.id, peerId),
    ])
    if (!signal) throw notFound(MSG.roomNotFound)
    const last = messages.at(-1)
    const lastMessage = last ? { senderId: last.sender_id, text: last.text, createdAt: isoOf(last.created_at) } : lastMessageOf(room)
    // 旧房间两列为 null：以消息为准，并顺手补上（DATA §18.4）
    const initiatorSpoke = room.initiator_spoke === true || messages.some((m) => m.sender_id === room.initiator_id)
    const responderSpoke = room.responder_spoke === true || messages.some((m) => m.sender_id === room.responder_id)
    await backfillSpoke(room, initiatorSpoke, responderSpoke)
    const rel = { met: initiatorSpoke && responderSpoke, myWish: wish !== null, isBuddy: buddy !== null }
    return json({ room: roomView(room, me.id, signal, peers[0], nowMs, rel, lastMessage), messages: messages.map(messageOut) })
  }

  async function roomMessages(me, id) {
    const room = await visibleRoom(me, id)
    if (await isBlockedPair(room.initiator_id, room.responder_id)) throw forbidden('双方已拉黑，无法查看消息')
    return json({ items: (await store.messagesOfRoom(room.id)).map(messageOut) })
  }

  async function sendMessage(me, id, request) {
    const body = await readJson(request)
    const nowMs = now()
    const room = await visibleRoom(me, id)
    if (await isBlockedPair(room.initiator_id, room.responder_id)) throw forbidden('双方已拉黑，无法继续发消息')
    const signal = await store.signalById(room.signal_id)
    if (!signal) throw notFound(MSG.roomNotFound)
    const { endedAt } = effective(signal, nowMs)
    if (endedAt && nowMs > msOf(endedAt) + ROOM_READONLY_MS) throw conflict('信号结束已超过 2 小时，接头房间已转为只读')
    if (typeof body.text !== 'string') throw bad('请求内容无效')
    const text = body.text.trim()
    if (!text) throw bad('消息不能为空')
    const problem = textProblem(text, 40, '消息')
    if (problem) throw bad(problem)

    const visitorKey = visitorKeyOf(me)
    const events = await loadEvents('message', [visitorKey], LIMITS.message.windowMs, nowMs)
    if (messageExceeded(events, { nowMs, visitorKey })) throw tooMany(LIMITS.message.reason)
    const release = await claim({
      bucket: 'message', keys: [visitorKey], cell: '', nowMs, over: (ev) => messageOver(ev, { nowMs, visitorKey }),
    })
    const row = { id: newUuid(randomBytes), room_id: room.id, sender_id: me.id, text, created_at: iso(nowMs) }
    try {
      await store.insertMessage(row)
    } catch (error) {
      await release()
      throw error
    }
    try {
      // 冗余的最后一条消息；并发时后写覆盖，可接受（DATA §17.3）。顺带把发送方「说过话」置 true（DATA §18.4）
      const spoke = room.initiator_id === me.id ? 'initiator_spoke' : 'responder_spoke'
      await store.updateRoom(room.id, { last_sender_id: me.id, last_text: text, last_at: row.created_at, [spoke]: true })
    } catch {
      // 消息已存；房间列表的最后一条可能暂时落后，met 由 wishBuddy 与快照按消息兜底
    }
    return json(messageOut(row), 201)
  }

  // ---- 举报与拉黑（DATA §2.1、§18.5、§18.6）

  /** 访客键计数桶：预判 → 先写后验；返回 release() */
  async function claimVisitorBucket(bucket, exceeded, over, me, nowMs) {
    const visitorKey = visitorKeyOf(me)
    const events = await loadEvents(bucket, [visitorKey], LIMITS[bucket].windowMs, nowMs)
    if (exceeded(events, { nowMs, visitorKey })) throw tooMany(LIMITS[bucket].reason)
    return claim({ bucket, keys: [visitorKey], cell: '', nowMs, over: (ev) => over(ev, { nowMs, visitorKey }) })
  }

  function reportOut(row) {
    return {
      id: row.id,
      reporterId: row.reporter_id,
      targetType: row.target_type,
      targetId: row.target_id,
      reason: row.reason,
      createdAt: isoOf(row.created_at),
    }
  }

  function blockOut(row) {
    return { blockerId: row.blocker_id, blockedId: row.blocked_id, createdAt: isoOf(row.created_at) }
  }

  /** 不同举报人 ≥ AUTO_REMOVE_REPORTS → 带条件置 removed；只有改成功的那个请求释放发信号占位（并发时只释放一次） */
  async function autoRemove(signalId, nowMs) {
    const reporters = new Set((await store.reportersOf('signal', signalId)).map((r) => r.reporter_id))
    if (reporters.size < AUTO_REMOVE_REPORTS) return
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const row = await store.signalById(signalId)
      if (!row || row.status === 'removed') return
      // 与内存实现一致：已结束的信号也置 removed，ended_at 记下架时刻
      const changed = await store.updateSignalIf(row.id, row.status, { status: 'removed', ended_at: iso(nowMs) })
      if (changed > 0) {
        if (row.status === 'active') await store.deleteSlot(row.visitor_id, row.slice, row.id)
        return
      }
    }
  }

  async function report(me, request) {
    const body = await readJson(request)
    const { targetType, targetId, reason } = body
    if (targetType !== 'signal' && targetType !== 'visitor') throw bad('未知的举报目标类型')
    if (typeof targetId !== 'string' || typeof reason !== 'string') throw bad('请求内容无效')
    if ([...reason].length > REPORT_REASON_MAX) throw bad(`举报理由不能超过 ${REPORT_REASON_MAX} 字`)
    const target =
      targetType === 'signal'
        ? isUuid(targetId) ? await store.signalById(targetId) : null
        : isVisitorId(targetId) ? await store.visitorById(targetId) : null
    if (!target) throw notFound('举报目标不存在')
    if (targetType === 'visitor' && targetId === me.id) throw forbidden('不能举报自己')
    if (targetType === 'signal' && target.visitor_id === me.id) throw forbidden('不能举报自己发起的信号')
    const nowMs = now()

    const existing = await store.reportOf(me.id, targetType, target.id)
    if (existing) {
      // 幂等返回不计频控；顺手补一次自动下架（上次请求可能在那一步中断）
      if (targetType === 'signal') await autoRemove(target.id, nowMs)
      return json(reportOut(existing))
    }
    const release = await claimVisitorBucket('report', reportExceeded, reportOver, me, nowMs)
    const row = { id: newUuid(randomBytes), reporter_id: me.id, target_type: targetType, target_id: target.id, reason, created_at: iso(nowMs) }
    let inserted
    try {
      inserted = await store.insertReport(row)
    } catch (error) {
      await release()
      throw error
    }
    let out = row
    if (!inserted) {
      await release() // 并发重复举报：以库里那条为准，不占额度
      out = (await store.reportOf(me.id, targetType, target.id)) ?? row
    }
    if (targetType === 'signal') await autoRemove(target.id, nowMs)
    return json(reportOut(out), inserted ? 201 : 200)
  }

  /**
   * 拉黑生效后的联动（幂等，重复拉黑也再跑一遍以补齐中断）：
   * 删这对人的搭子与双方意愿 → 释放这对人之间回应的同意占位（任一方是发起人）→ 重数受影响信号的缓存
   */
  async function afterBlock(x, y) {
    await dropBuddyPair(x, y)
    const [xSignals, ySignals, xResponses, yResponses] = await Promise.all([
      store.signalsOfVisitor(x), store.signalsOfVisitor(y), store.responseRowsOfVisitor(x), store.responseRowsOfVisitor(y),
    ])
    const signals = new Map()
    const pairResponses = new Set()
    const collect = (responses, ownerSignals) => {
      const owned = new Map(ownerSignals.map((sig) => [sig.id, sig]))
      for (const r of responses) {
        const sig = owned.get(r.signal_id)
        if (!sig) continue
        signals.set(sig.id, sig)
        pairResponses.add(r.id)
      }
    }
    collect(yResponses, xSignals)
    collect(xResponses, ySignals)
    for (const sig of signals.values()) {
      // 按 (response_id, 占位自己的 raise_id) 删：这对人之间的任何一轮都不该再占位（DATA §18.5）
      for (const slot of await store.acceptSlotsOfSignal(sig.id)) {
        if (pairResponses.has(slot.response_id)) await store.deleteAcceptSlotOfRaise(slot.response_id, slot.raise_id)
      }
      await refreshCounts(sig)
    }
  }

  async function block(me, request) {
    const body = await readJson(request)
    const targetId = body.targetVisitorId
    if (typeof targetId !== 'string') throw bad('请求内容无效')
    if (!isVisitorId(targetId) || !(await store.visitorById(targetId))) throw notFound(MSG.visitorNotFound)
    if (targetId === me.id) throw forbidden('不能拉黑自己')
    const nowMs = now()

    const existing = await store.blockRow(me.id, targetId)
    if (existing) {
      await afterBlock(me.id, targetId)
      return json(blockOut(existing))
    }
    const release = await claimVisitorBucket('block', blockExceeded, blockOver, me, nowMs)
    const row = { blocker_id: me.id, blocked_id: targetId, created_at: iso(nowMs) }
    let inserted
    try {
      inserted = await store.insertBlock(row)
    } catch (error) {
      await release()
      throw error
    }
    let out = row
    if (!inserted) {
      await release()
      out = (await store.blockRow(me.id, targetId)) ?? row
    }
    await afterBlock(me.id, targetId)
    return json(blockOut(out), inserted ? 201 : 200)
  }

  // ---- 搭子（DATA §18.1、§18.5）。红线：单方意愿不暴露——对方的任何响应都不因本人的意愿而变（搭子成立除外）

  /** POST /api/rooms/:id/buddy：恒 200 { wished, isBuddy }，形状与对方点没点无关 */
  async function wishBuddy(me, id) {
    const nowMs = now()
    const room = await unblockedRoom(me, id)
    const peerId = peerIdOf(room, me.id)
    // 搭子行且双方意愿都在才直接返回；只有行没有意愿（解除进行到一半、或写行后被中途终止留下的孤儿行）
    // 继续走记意愿 + settleBuddy，由 settle 补齐或删掉，不误报「成了搭子」（code 审查 M3-5 低-4）
    if ((await store.buddyOf(me.id, peerId)) !== null && (await bothWished(me.id, peerId))) {
      return json({ wished: true, isBuddy: true })
    }
    if (!(await roomMet(room))) throw conflict('双方都说过话后才能约下次')

    // 频控只看本人的计数；已有本人意愿（幂等）不计
    if ((await store.wishOf(me.id, peerId)) === null) {
      const release = await claimVisitorBucket('buddy', buddyExceeded, buddyOver, me, nowMs)
      let inserted
      try {
        inserted = await store.insertWish({ wisher_id: me.id, target_id: peerId, room_id: room.id, created_at: iso(nowMs) })
      } catch (error) {
        await release()
        throw error
      }
      if (!inserted) await release()
    }
    const isBuddy = await settleBuddy(me.id, peerId, room.id, nowMs)
    // 再查一次拉黑：开头之后才生效的拉黑可能没看到刚写的意愿与搭子行，由这里删掉，并按房间不可见返回
    if (await isBlockedPair(me.id, peerId)) {
      await dropBuddyPair(me.id, peerId)
      throw notFound(MSG.roomNotFound)
    }
    return json({ wished: true, isBuddy })
  }

  async function listBuddies(me) {
    const [rows, blocked] = await Promise.all([buddyRowsOf(me.id), blockedPeers(me.id)])
    const items = rows
      .filter((b) => !blocked.has(b.peerId))
      .sort((a, b) => isoOf(b.row.created_at).localeCompare(isoOf(a.row.created_at)))
      .slice(0, BUDDIES_LIMIT)
    const peers = new Map((await store.visitorsByIds(items.map((b) => b.peerId))).map((v) => [v.id, v]))
    // isDemo 由适配器补 false（DATA §18.6）
    return json({ items: items.map((b) => ({ peer: visitorPublicOr(peers.get(b.peerId), b.peerId), since: isoOf(b.row.created_at) })) })
  }

  /** DELETE /api/buddies/:peerId：幂等 204。是搭子 → 删关系与双方意愿；不是 → 只删本人的意愿，不动对方的 */
  async function removeBuddy(me, peerId) {
    if (isVisitorId(peerId) && peerId !== me.id) {
      if ((await store.buddyOf(me.id, peerId)) !== null) await dropBuddyPair(me.id, peerId)
      else {
        await store.deleteWish(me.id, peerId)
        // 读到「不是搭子」之后对方可能刚凑成一对：本人意愿已删，这条关系不再成立
        await store.deleteBuddy(me.id, peerId)
      }
    }
    return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
  }

  // ---- 路由表

  /** 回应与房间路由（M3-4） */
  function isRoomRoute(method, parts) {
    const [a, b, c] = parts
    const n = parts.length
    if (a === 'signals' && b && b !== 'nearby' && c === 'responses' && n === 3) return method === 'GET' || method === 'POST'
    if (a === 'signals' && b && b !== 'nearby' && c === 'room' && n === 3) return method === 'GET'
    if (a === 'responses' && b && (c === 'accept' || c === 'decline') && n === 3) return method === 'POST'
    if (a === 'rooms' && n === 1) return method === 'GET'
    if (a === 'rooms' && b && n === 2) return method === 'GET'
    if (a === 'rooms' && b && c === 'messages' && n === 3) return method === 'GET' || method === 'POST'
    if (a === 'rooms' && b && c === 'buddy' && n === 3) return method === 'POST'
    return false
  }

  /** 举报、拉黑、搭子（M3-5） */
  function isRelationRoute(method, parts) {
    const [a, b] = parts
    const n = parts.length
    if ((a === 'reports' || a === 'blocks') && n === 1) return method === 'POST'
    if (a === 'buddies' && n === 1) return method === 'GET'
    if (a === 'buddies' && b && n === 2) return method === 'DELETE'
    return false
  }

  async function dispatch(request, parts) {
    const method = request.method
    checkOrigin(request)
    const [a, b, c] = parts

    if (a === 'health' && parts.length === 1 && method === 'GET') return health(request)
    if (probe && a === '_probe') {
      const response = await probe(request, parts.slice(1))
      if (response) return response
      throw notFound('接口不存在')
    }
    if (a === 'visitors' && parts.length === 1 && method === 'POST') return registerVisitor(request)

    // 以下都要求有效身份；先校验身份再判断路由是否存在，未登录者探测不到接口细节
    const known =
      (a === 'visitors' && b && parts.length === 2 && (method === 'GET' || (b === 'me' && method === 'PATCH'))) ||
      (a === 'signals' && b === 'nearby' && parts.length === 2 && method === 'POST') ||
      (a === 'signals' && parts.length === 1 && method === 'POST') ||
      (a === 'signals' && b && b !== 'nearby' && parts.length === 2 && method === 'GET') ||
      (a === 'signals' && b && c === 'collapse' && parts.length === 3 && method === 'POST') ||
      (a === 'me' && b === 'signals' && parts.length === 2 && method === 'GET') ||
      (a === 'places' && b === 'search' && parts.length === 2 && method === 'POST') ||
      isRoomRoute(method, parts) ||
      isRelationRoute(method, parts)
    if (!known) throw notFound('接口不存在')
    const me = await authenticate(request)

    if (a === 'visitors') return method === 'PATCH' ? renameVisitor(me, request) : getVisitor(me, b)
    if (a === 'signals' && b === 'nearby') return nearby(me, request)
    if (a === 'signals' && parts.length === 1) return emit(me, request)
    if (a === 'signals' && c === 'collapse') return collapse(me, b)
    if (a === 'signals' && parts.length === 2) return getSignal(me, b)
    if (a === 'me') return mySignals(me)
    if (a === 'signals' && c === 'responses') return method === 'POST' ? respond(me, b) : listResponses(me, b)
    if (a === 'signals' && c === 'room') return signalRoom(me, b)
    if (a === 'responses') return c === 'accept' ? accept(me, b) : decline(me, b)
    if (a === 'rooms' && parts.length === 1) return myRooms(me)
    if (a === 'rooms' && parts.length === 2) return roomSnapshot(me, b)
    if (a === 'rooms' && c === 'buddy') return wishBuddy(me, b)
    if (a === 'rooms') return method === 'POST' ? sendMessage(me, b, request) : roomMessages(me, b)
    if (a === 'reports') return report(me, request)
    if (a === 'blocks') return block(me, request)
    if (a === 'buddies') return parts.length === 1 ? listBuddies(me) : removeBuddy(me, b)
    if (a === 'places') return searchPlaces(request)
    throw notFound('接口不存在')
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
