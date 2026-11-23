/* global Response, URL, TextEncoder, TextDecoder, crypto, console, fetch, setTimeout, clearTimeout, AbortController, URLSearchParams */
// 引力切片站点后端：全部业务逻辑。数据库对象、BackendError、时钟、随机源都经参数传入，
// 本文件不 import src/**、不依赖 npm 包，只用 Web 标准 API（DATA.md §12）。
import {
  BAND_ORDER, ORIGIN_GRID_METERS, SIGNAL_GRID_METERS, boundingBox, distanceBand, gcjToWgs, gridCoord, haversineMeters, latIndexRange,
  parseAmapLocation, snapIndex, validLatLng,
} from './geo.mjs'
import { ImageCheckError, base64ToBytes, bytesToBase64, inspectImage } from './images.mjs'
import {
  LIMITS, RETENTION_MS, blockExceeded, blockOver, buddyExceeded, buddyOver, commentExceeded, commentOver, emitExceeded, emitOver,
  imageExceeded, imageOver, markExceeded, markOver, messageExceeded, messageOver, originCheck, originOver, postExceeded, postOver,
  registerExceeded, registerOver, renameExceeded, renameOver, reportExceeded, reportOver, respondExceeded, respondOver,
} from './limits.mjs'
import { CITIES, PLACES } from './places.mjs'
import { createProbe } from './probe.mjs'
import {
  charLength, containsSensitive, isAvatarSeed, isUuid, isVisitorId, isVisitorKey, newAvatarSeed, newUuid, newVisitorName,
  normalizeCommentText, normalizeLine, normalizePostText, sensitiveText, textProblem,
} from './text.mjs'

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
export const PLACE_CITY_MAX = 20 // PlaceHit.city 与搜到的地点的城市名上限（DATA §29.1）
const BODY_LIMIT = 8192

// 广场帖子（DATA §20、§25、§29）：常量与 src/data/store.ts 一致
export const POSTS_PAGE_SIZE = 60
export const POST_TEXT_MAX = 1000
export const POST_TITLE_MAX = 20
export const POST_IMAGES_MAX = 9
const POST_REF_MAX = 200
export const POST_AUTO_HIDE_REPORTS = 3
const POST_ASPECTS = ['3:4', '1:1', '4:3']
const SEARCHED_NAME_MAX = 40
const POST_SCAN_BATCH = 100 // 列表每次从库里取多少行
const POST_SCAN_QUERIES = 16 // 一次列表请求最多查几次库（被过滤得多时宁可少返回几条，带游标让客户端接着翻）
const POST_TIES_LIMIT = 1000 // 同一毫秒、同一同感数的帖子最多读多少条
const DB_MAX_ROWS = 1000 // 平台单次查询行数上限（limit / range 跨度一律不得超过此值）
const COUNT_FALLBACK_PAGES = 50 // 未返回 count 时分页累计的页数上限
const VIEWER_MARKS_LIMIT = 2000 // 列表时读本人最近多少条同感、收藏（更早的在列表里显示为没点过，详情页准确）
const MARKED_SCAN_LIMIT = 500 // 「我的同感 / 收藏」最多翻本人多少条标记
const POST_REPORTS_SCAN_LIMIT = 1000 // 本人最多读多少条帖子举报（列表里隐藏它们）
const LIKE_SETTLE_ROUNDS = 4
// 评论与转信号（DATA §26、§27、§30）：常量与 src/data/store.ts 一致
export const COMMENT_TEXT_MAX = 200
export const COMMENTS_PAGE_SIZE = 20
export const COMMENT_REPLIES_PREVIEW = 3
export const REPLIES_PAGE_SIZE = 20
export const COMMENTS_LIMIT_MAX = 50
export const COMMENT_AUTO_HIDE_REPORTS = 3
export const SOURCE_POST_ID_MAX = 64
const POST_COMMENTS_SCAN_LIMIT = 5000 // 单帖最多扫描多少条评论
const COMMENT_PAGE_STEP = DB_MAX_ROWS // 平台单次 range 最多 1000 行
// 图片（DATA §29.3）：上传体上限、每块原始字节数（探针 ⑧ 定最终值）、全站软上限
export const POST_IMAGE_MAX_BYTES = 400 * 1024
export const IMAGE_CHUNK_BYTES = 128 * 1024
export const IMAGE_TOTAL_LIMIT = 200 * 1024 * 1024
const IMAGE_PENDING_MS = 60 * 60 * 1000 // 上传后 1 小时还没被帖子认领就清掉
const IMAGE_CLAIM_STALE_MS = 10 * 60 * 1000 // 认领到一半（claimed）超过 10 分钟：帖子在就补成 attached，不在就清掉
const IMAGE_SWEEP_LIMIT = 20 // 每次顺手清理最多处理几张
const IMAGE_SCAN_PAGE = DB_MAX_ROWS - 1 // 数全站图片字节时每页行数（+1 预读合计 1000 <= DB_MAX_ROWS）
const IMAGE_SCAN_PAGES = 50 // 最多翻几页；翻不完按已满处理（宁可拒收）
const POST_IMAGE_PATH = '/api/post-images/'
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
  postInvalid: '内容有误，换一个再试',
  postNotFound: '帖子不存在',
  postVideo: '视频暂时只能留在本机，先发图片或文字吧',
  imageType: '图片格式不支持，换一张再试',
  imageUnreadable: '图片读不出来，换一张再试',
  imageMeta: '图片里带有位置等信息，换一张再试',
  imageTooLarge: '图片太大了，换一张再试',
  imageSpaceFull: '图片空间已满，先发纯文字吧',
  imageNotFound: '图片不存在',
  imageExpired: '图片已过期，请重新添加',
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
const tooMany = (reason, field) => new Fail(429, 'rate_limited', reason, field)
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

  /** 平台未返回 count 时的兜底：按 DB_MAX_ROWS（1000）分页累计，单次 range 跨度永不超过上限 */
  async function countRows(op, makeQuery) {
    let total = 0
    for (let page = 0; page < COUNT_FALLBACK_PAGES; page += 1) {
      const from = page * DB_MAX_ROWS
      const batch = ok(op, await makeQuery().range(from, from + DB_MAX_ROWS - 1))
      total += batch.length
      if (batch.length < DB_MAX_ROWS) break
    }
    return total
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

    async reportsOfVisitorOn(reporterId, targetType) {
      return ok('reports.select',
        await db.from('reports').select('target_id').eq('reporter_id', reporterId).eq('target_type', targetType)
          .order('created_at', { ascending: false }).limit(POST_REPORTS_SCAN_LIMIT))
    },
    async deleteReportsOn(targetType, targetId) {
      ok('reports.delete', await db.from('reports').delete().eq('target_type', targetType).eq('target_id', targetId))
    },

    // posts（DATA §29）
    async postById(id) {
      return ok('posts.select', await db.from('posts').select('*').eq('id', id).limit(1))[0] ?? null
    },
    async postsByIds(ids) {
      return eachById(ids, (id) => db.from('posts').select('*').eq('id', id).limit(1), 'posts.select')
    },
    /**
     * 列表扫描用的一次查询：f 里的 cityId、slice、likeEq、likeLte、createdEq、createdLte 都是可选的等值或上界；
     * byLikes 为真时先按 like_count 降序，再一律按 created_at 降序（同毫秒的先后由调用方按 id 排）
     */
    async postsWhere(f, { byLikes = false, limit }) {
      let q = db.from('posts').select('*')
      if (f.cityId) q = q.eq('city_id', f.cityId)
      if (f.slice) q = q.eq('slice', f.slice)
      if (f.likeEq !== undefined) q = q.eq('like_count', f.likeEq)
      if (f.likeLte !== undefined) q = q.lte('like_count', f.likeLte)
      if (f.createdEq !== undefined) q = q.eq('created_at', f.createdEq)
      if (f.createdLte !== undefined) q = q.lte('created_at', f.createdLte)
      if (byLikes) q = q.order('like_count', { ascending: false })
      return ok('posts.select', await q.order('created_at', { ascending: false }).limit(limit))
    },
    async insertPost(row) {
      ok('posts.insert', await db.from('posts').insert(row))
    },
    async updatePost(id, patch) {
      ok('posts.update', await db.from('posts').update(patch).eq('id', id))
    },
    async deletePostRow(id) {
      ok('posts.delete', await db.from('posts').delete().eq('id', id))
    },

    // post_marks
    async markOf(postId, visitorId, kind) {
      return ok('post_marks.select',
        await db.from('post_marks').select('*').eq('post_id', postId).eq('visitor_id', visitorId).eq('kind', kind).limit(1))[0] ?? null
    },
    insertMark(row) {
      return tryInsert('post_marks', row, async () => (await store.markOf(row.post_id, row.visitor_id, row.kind)) !== null)
    },
    async deleteMark(postId, visitorId, kind) {
      ok('post_marks.delete', await db.from('post_marks').delete().eq('post_id', postId).eq('visitor_id', visitorId).eq('kind', kind))
    },
    /** 本人最近的同感与收藏（新的在前）；按 DB_MAX_ROWS 分页拉取，普通用户 <1000 条只查 1 次 */
    async marksOfVisitor(visitorId, limit = VIEWER_MARKS_LIMIT) {
      const rows = []
      for (let from = 0; from < limit; from += DB_MAX_ROWS) {
        const to = Math.min(from + DB_MAX_ROWS, limit) - 1
        const step = to - from + 1
        const batch = ok('post_marks.select',
          await db.from('post_marks').select('post_id,kind,created_at').eq('visitor_id', visitorId)
            .order('created_at', { ascending: false }).range(from, to))
        rows.push(...batch)
        if (batch.length < step) break
      }
      return rows
    },
    async marksOfVisitorKind(visitorId, kind) {
      return ok('post_marks.select',
        await db.from('post_marks').select('post_id,created_at').eq('visitor_id', visitorId).eq('kind', kind)
          .order('created_at', { ascending: false }).limit(MARKED_SCAN_LIMIT))
    },
    /** 同感人数（权威值）：用 count: 'exact'；平台没给 count 时退回按页数行 */
    async likeCount(postId) {
      const result = await db.from('post_marks').select('visitor_id', { count: 'exact' }).eq('post_id', postId).eq('kind', 'liked').limit(1)
      ok('post_marks.select', result)
      if (typeof result.count === 'number') return result.count
      return countRows('post_marks.select', () => db.from('post_marks').select('visitor_id').eq('post_id', postId).eq('kind', 'liked'))
    },
    async deleteMarksOfPost(postId) {
      ok('post_marks.delete', await db.from('post_marks').delete().eq('post_id', postId))
    },

    // post_images 与 post_image_chunks
    async imageById(id) {
      return ok('post_images.select', await db.from('post_images').select('*').eq('id', id).limit(1))[0] ?? null
    },
    async insertImage(row) {
      ok('post_images.insert', await db.from('post_images').insert(row))
    },
    /** 带条件改一张图：where 是额外的等值条件（status、uploader_id、post_id）；返回受影响行数 */
    async updateImageWhere(id, where, patch) {
      let q = db.from('post_images').update(patch).eq('id', id)
      for (const [col, value] of Object.entries(where)) q = q.eq(col, value)
      return ok('post_images.update', await q.select('id')).length
    },
    async imagesOfPost(postId) {
      return ok('post_images.select', await db.from('post_images').select('*').eq('post_id', postId).limit(POST_IMAGES_MAX * 4))
    },
    async markImagesOfPost(postId, patch) {
      ok('post_images.update', await db.from('post_images').update(patch).eq('post_id', postId))
    },
    async imagesStale(status, beforeIso, column = 'created_at') {
      return ok('post_images.select',
        await db.from('post_images').select('*').eq('status', status).lte(column, beforeIso).limit(IMAGE_SWEEP_LIMIT))
    },
    async imagesWithStatus(status, limit) {
      return ok('post_images.select', await db.from('post_images').select('*').eq('status', status).limit(limit))
    },
    /** 全站图片字节：按 id 升序翻页读 (id, bytes)；翻不完返回 null */
    async imageByteRows() {
      const rows = []
      let after = null
      for (let page = 0; page < IMAGE_SCAN_PAGES; page += 1) {
        let q = db.from('post_images').select('id,bytes')
        if (after) q = q.gte('id', after)
        const got = ok('post_images.select', await q.order('id', { ascending: true }).limit(IMAGE_SCAN_PAGE + 1))
        const fresh = after ? got.filter((r) => r.id !== after) : got
        rows.push(...fresh.slice(0, IMAGE_SCAN_PAGE))
        if (got.length <= IMAGE_SCAN_PAGE) return rows
        after = fresh[IMAGE_SCAN_PAGE - 1]?.id ?? null
        if (!after) return rows
      }
      return null
    },
    async insertChunk(row) {
      ok('post_image_chunks.insert', await db.from('post_image_chunks').insert(row))
    },
    async chunksOf(imageId, count) {
      return ok('post_image_chunks.select',
        await db.from('post_image_chunks').select('seq,data').eq('image_id', imageId).order('seq', { ascending: true }).limit(count + 1))
    },
    async deleteChunks(imageId) {
      ok('post_image_chunks.delete', await db.from('post_image_chunks').delete().eq('image_id', imageId))
    },
    async deleteImageRow(id) {
      ok('post_images.delete', await db.from('post_images').delete().eq('id', id))
    },

    // post_comments（DATA §30）
    async commentById(id) {
      return ok('post_comments.select', await db.from('post_comments').select('*').eq('id', id).limit(1))[0] ?? null
    },
    async commentsOfPost(postId) {
      const rows = []
      for (let from = 0; from < POST_COMMENTS_SCAN_LIMIT; from += COMMENT_PAGE_STEP) {
        const batch = ok('post_comments.select',
          await db.from('post_comments').select('*').eq('post_id', postId).order('created_at', { ascending: true }).range(from, from + COMMENT_PAGE_STEP - 1))
        rows.push(...batch)
        if (batch.length < COMMENT_PAGE_STEP) break
      }
      return rows
    },
    async repliesOfComment(parentId) {
      const rows = []
      for (let from = 0; from < POST_COMMENTS_SCAN_LIMIT; from += COMMENT_PAGE_STEP) {
        const batch = ok('post_comments.select',
          await db.from('post_comments').select('*').eq('parent_id', parentId).order('created_at', { ascending: true }).range(from, from + COMMENT_PAGE_STEP - 1))
        rows.push(...batch)
        if (batch.length < COMMENT_PAGE_STEP) break
      }
      return rows
    },
    async insertComment(row) {
      ok('post_comments.insert', await db.from('post_comments').insert(row))
    },
    async updateComment(id, patch) {
      ok('post_comments.update', await db.from('post_comments').update(patch).eq('id', id))
    },
    async deleteCommentRow(id) {
      ok('post_comments.delete', await db.from('post_comments').delete().eq('id', id))
    },
    async deleteRepliesOf(parentId) {
      ok('post_comments.delete', await db.from('post_comments').delete().eq('parent_id', parentId))
    },
    async deleteCommentsOfPost(postId) {
      ok('post_comments.delete', await db.from('post_comments').delete().eq('post_id', postId))
    },
    async commentRawCount(postId) {
      const result = await db.from('post_comments').select('id', { count: 'exact' }).eq('post_id', postId).limit(1)
      ok('post_comments.select', result)
      if (typeof result.count === 'number') return result.count
      return (await store.commentsOfPost(postId)).length
    },

    // post_conversions（DATA §30）
    insertConversion(row) {
      return tryInsert('post_conversions', row, async () => {
        const rows = ok('post_conversions.select', await db.from('post_conversions').select('signal_id').eq('signal_id', row.signal_id).limit(1))
        return rows.length > 0
      })
    },
    async conversionCount(postId) {
      const result = await db.from('post_conversions').select('signal_id', { count: 'exact' }).eq('post_id', postId).limit(1)
      ok('post_conversions.select', result)
      if (typeof result.count === 'number') return result.count
      return countRows('post_conversions.select', () => db.from('post_conversions').select('signal_id').eq('post_id', postId))
    },
    async deleteConversionsOfPost(postId) {
      ok('post_conversions.delete', await db.from('post_conversions').delete().eq('post_id', postId))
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
    sourcePostId: stats.sourcePostId ?? null,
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

const PLACE_CITY_PATTERN = /^[\p{L} ·-]+$/u

function hasControlChar(text) {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

/** 可选粗粒度城市偏置（DATA §19.2）：只收合法城市名，拒收控制字符与数字/逗号/经纬度串；不合法降级为 '' */
function placeCity(value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed || hasControlChar(trimmed)) return ''
  const normalized = clip(normalizeLine(trimmed), PLACE_CITY_MAX)
  if (!normalized || !PLACE_CITY_PATTERN.test(normalized) || !/\p{L}/u.test(normalized)) return ''
  return normalized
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
      // 城市名（DATA §29.1）：cityname，直辖市的 cityname 就是市名；没有时退回省名
      city: amapText(poi.cityname) || amapText(poi.pname),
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
    return { name, detail: full, city: amapText(geo.city) || amapText(geo.province), location: geo.location }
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
    const city = clip(candidate.city ?? '', PLACE_CITY_MAX)
    items.push({ id: `p${items.length + 1}`, name, detail: clip(candidate.detail, PLACE_DETAIL_MAX), city, lat, lng })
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

// ---------------------------------------------------------------- 广场帖子：校验、视图与列表顺序（DATA §20、§25、§29）

/** 图片引用白名单：站点图片（服务端发的同源路径）与内置演示图；本机图 idb: 只在本机有意义，站点不收 */
const SITE_IMAGE_REF = /^\/api\/post-images\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/
const DEMO_IMAGE_REF = /^\/demo\/plaza\/[a-z0-9-]+\.(webp|svg)$/
const postBad = () => bad(MSG.postInvalid)
const imageExpired = () => bad(MSG.imageExpired, 'images')
const imageSideOk = (n) => Number.isInteger(n) && n >= 1 && n <= 4096
const ASPECT_RATIO = { '3:4': 3 / 4, '1:1': 1, '4:3': 4 / 3 }

/** 与 src/data closestPostAspect 相同：取对数距离最近的比例，相等取靠前的 */
function closestAspect(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return POST_ASPECTS[0]
  const target = Math.log(width / height)
  let best = POST_ASPECTS[0]
  let bestDiff = Infinity
  for (const aspect of POST_ASPECTS) {
    const diff = Math.abs(target - Math.log(ASPECT_RATIO[aspect]))
    if (diff < bestDiff - 1e-12) {
      best = aspect
      bestDiff = diff
    }
  }
  return best
}

/** 搜到的地点的城市名去掉末尾「市」后与内置城市同名 → 该城市 id（DATA §29.1） */
function cityIdByName(name) {
  const key = name.replace(/市$/, '')
  if (!key) return null
  return CITIES.find((city) => city.name.replace(/市$/, '') === key)?.id ?? null
}

/** 搜到的地点：只取 name、city 两个字段（多出的一律丢弃，不收坐标）；规整同标题；name 1–40 字，city 0–20 字 */
function searchedPlaceOf(raw) {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'object' || Array.isArray(raw)) throw postBad()
  if (typeof raw.name !== 'string') throw postBad()
  if (raw.city !== undefined && raw.city !== null && typeof raw.city !== 'string') throw postBad()
  const name = normalizeLine(raw.name)
  const city = normalizeLine(raw.city ?? '')
  const nameLength = charLength(name)
  if (nameLength < 1 || nameLength > SEARCHED_NAME_MAX || charLength(city) > PLACE_CITY_MAX) throw postBad()
  return { name, city }
}

/**
 * 发帖的结构校验（与 src/data normalizePost 同口径与同文案）；返回规整后的字段。
 * images 里上传的图带 uploadId，宽高稍后换成服务端读出的值
 */
function postFields(body) {
  const rawTitle = body.title ?? null
  if (rawTitle !== null && typeof rawTitle !== 'string') throw postBad()
  const rawText = body.text ?? ''
  if (typeof rawText !== 'string') throw postBad()
  const { title, text, titleLength, textLength } = normalizePostText({ title: rawTitle, text: rawText })
  if (titleLength > POST_TITLE_MAX) throw bad(`标题最多 ${POST_TITLE_MAX} 字`)
  if (textLength > POST_TEXT_MAX) throw bad(`最多 ${POST_TEXT_MAX} 字`)
  const rawImages = body.images ?? []
  if (!Array.isArray(rawImages)) throw postBad()
  if (rawImages.length > POST_IMAGES_MAX) throw bad(`最多 ${POST_IMAGES_MAX} 张图`)
  // 视频在站点模式不上传（用户 2026-11-21 定）
  if ((body.video ?? null) !== null) throw bad(MSG.postVideo)
  if (title === '' && text === '' && rawImages.length === 0) throw bad('写点什么，或者加一张图、一段视频')
  const images = rawImages.map((image) => {
    const ref = image?.ref
    if (typeof ref !== 'string' || ref.length > POST_REF_MAX || !imageSideOk(image.width) || !imageSideOk(image.height)) throw postBad()
    const uploaded = SITE_IMAGE_REF.exec(ref)
    if (!uploaded && !DEMO_IMAGE_REF.test(ref)) throw postBad()
    return { ref, width: image.width, height: image.height, uploadId: uploaded ? uploaded[1] : null }
  })
  const slice = body.slice ?? null
  if (slice !== null && !sliceName(slice)) throw postBad()
  let cityId = body.cityId ?? null
  const placeId = body.placeId ?? null
  if (cityId !== null && !CITIES.some((city) => city.id === cityId)) throw postBad()
  const searched = searchedPlaceOf(body.searchedPlace)
  if (placeId !== null) {
    if (searched) throw postBad()
    const place = PLACES.find((item) => item.id === placeId)
    if (!place) throw postBad()
    cityId = place.cityId // 两者矛盾按 placeId 为准
  }
  if (searched) cityId = cityIdByName(searched.city)
  if (body.aspect !== undefined && !POST_ASPECTS.includes(body.aspect)) throw postBad()
  return { title: title === '' ? null : title, text, images, slice, cityId, placeId, searched, aspect: body.aspect }
}

/** 敏感词（DATA §25.1、§29.1；code 3b L-1/L-3a）：标题、正文、地点依次检查，命中带对应 field */
function checkPostSensitive(fields) {
  const titleHit = fields.title === null ? null : containsSensitive(sensitiveText(fields.title))
  if (titleHit) throw bad(`标题包含敏感词「${titleHit}」，请修改后重试`, 'title')
  const textHit = containsSensitive(sensitiveText(fields.text))
  if (textHit) throw bad(`正文包含敏感词「${textHit}」，请修改后重试`, 'text')
  if (fields.searched) {
    const placeHit = containsSensitive(sensitiveText(fields.searched.name)) ?? containsSensitive(sensitiveText(fields.searched.city))
    if (placeHit) throw bad(`地点包含敏感词「${placeHit}」，请换一个`, 'place')
  }
}

/** 展示用地点：搜到的地点对上内置城市时用内置城市名（「北京 · 三里屯太古里」），对不上用高德的城市名（DATA §29.1） */
function placeLabelOf(row) {
  const city = row.city_id ? CITIES.find((item) => item.id === row.city_id) : undefined
  if (row.place_name) {
    const cityName = city?.name ?? row.place_city
    return cityName ? `${cityName} · ${row.place_name}` : row.place_name
  }
  if (!city) return null
  const place = row.place_id ? PLACES.find((item) => item.id === row.place_id) : undefined
  return place ? `${city.name} · ${place.name}` : city.name
}

function imagesOut(value) {
  if (!Array.isArray(value)) return []
  return value
    .filter((image) => image && typeof image.ref === 'string')
    .map((image) => ({ ref: image.ref, width: Number(image.width), height: Number(image.height) }))
}

/**
 * 帖子视图（与 src/data PostView 同形，author 不带 isDemo，由适配器补）。红线：无坐标；
 * liked、favorited 只反映查看者本人；不返回举报数、是否被隐藏、谁点过。评论与转信号计数在 M3.5-4c，本轮恒 0
 */
function postView(row, author, viewerId, mine) {
  return {
    id: row.id,
    author: visitorPublicOr(author, row.author_id),
    title: row.title ?? null,
    text: row.text ?? '',
    images: imagesOut(row.images),
    video: null,
    slice: row.slice ?? null,
    cityId: row.city_id ?? null,
    placeId: row.place_id ?? null,
    placeLabel: placeLabelOf(row),
    likeCount: countOf(row.like_count),
    liked: mine.liked,
    favorited: mine.favorited,
    isDemo: false,
    isMine: row.author_id === viewerId,
    createdAt: isoOf(row.created_at),
    aspect: POST_ASPECTS.includes(row.aspect) ? row.aspect : POST_ASPECTS[0],
    commentCount: mine.commentCount ?? countOf(row.comment_count),
    signalCount: mine.signalCount ?? countOf(row.signal_count),
  }
}

// 评论游标与排序（与 src/data/store.ts §26.1 一致）
const COMMENT_PAGE_INVALID = '分页参数不正确'
const encodeCommentCursor = (row) => `${createdMsOf(row)}.${row.id}`
function decodeCommentCursor(cursor) {
  if (cursor === undefined || cursor === null) return null
  if (typeof cursor !== 'string' || cursor.length > 100) throw bad(COMMENT_PAGE_INVALID)
  const match = /^(\d{1,15})\.([\s\S]{1,64})$/.exec(cursor)
  if (!match) throw bad(COMMENT_PAGE_INVALID)
  return { ms: Number(match[1]), id: match[2] }
}
function commentPageLimit(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback
  const n = Number(raw)
  if (!Number.isFinite(n)) throw bad(COMMENT_PAGE_INVALID)
  return Math.min(COMMENTS_LIMIT_MAX, Math.max(1, Math.floor(n)))
}
const compareTopComment = (a, b) => createdMsOf(b) - createdMsOf(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const compareReplyComment = (a, b) => createdMsOf(a) - createdMsOf(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
function pageAfterComments(sorted, cursor, limit, compare) {
  const start = cursor ? sorted.findIndex((row) => compare(row, { created_at: iso(cursor.ms), id: cursor.id }) > 0) : 0
  if (start < 0) return { items: [], nextCursor: null }
  const slice = sorted.slice(start, start + limit)
  const nextCursor = start + limit < sorted.length && slice.length > 0 ? encodeCommentCursor(slice[slice.length - 1]) : null
  return { items: slice, nextCursor }
}

// 列表顺序（与内存实现一致）：最新 = createdAt 降序、同刻按 id 升序；最热 = likeCount 降序，再按最新
const createdMsOf = (row) => msOf(row.created_at)
const likesOf = (row) => countOf(row.like_count)
const byLatestRow = (a, b) => createdMsOf(b) - createdMsOf(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const byHotRow = (a, b) => likesOf(b) - likesOf(a) || byLatestRow(a, b)

/** 游标：最新 `l.<毫秒>.<id>`，最热 `h.<同感数>.<毫秒>.<id>`；都是上一页最后一条（或扫到的最后一行）的位置 */
function postCursorOf(row, sort) {
  return sort === 'hot' ? `h.${likesOf(row)}.${createdMsOf(row)}.${row.id}` : `l.${createdMsOf(row)}.${row.id}`
}

function parsePostCursor(cursor, sort) {
  if (cursor === undefined || cursor === null) return null
  const invalid = () => bad('分页参数不正确')
  if (typeof cursor !== 'string' || cursor.length > 100) throw invalid()
  const uuid = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})'
  const match = sort === 'hot' ? new RegExp(`^h\\.(\\d{1,9})\\.(\\d{1,15})\\.${uuid}$`).exec(cursor) : new RegExp(`^l\\.(\\d{1,15})\\.${uuid}$`).exec(cursor)
  if (!match) throw invalid()
  return sort === 'hot' ? { likes: Number(match[1]), ms: Number(match[2]), id: match[3] } : { ms: Number(match[1]), id: match[2] }
}

/** 一次列表请求的查库次数用完 */
class ScanBudget extends Error {}

/**
 * 按「最新」顺序把 created_at ≤ 上界的帖子逐条交给 emit（emit 返回 false = 够了）；返回 true 表示已经扫完。
 * 只用 eq 与 lte（平台没确认 lt）：毫秒时间戳减 1 当「严格小于」。一批满了的话，最后那一毫秒可能没取全，
 * 那一毫秒单独用 eq 整组再取，组内按 id 排。start 给出时从 (ms, id) 之后接着走
 */
async function walkLatest(query, f, start, emit) {
  let upper
  if (start) {
    const ties = (await query({ ...f, createdEq: iso(start.ms) }, { limit: POST_TIES_LIMIT })).sort(byLatestRow)
    for (const row of ties) if (row.id > start.id && !emit(row)) return false
    upper = start.ms - 1
  }
  for (;;) {
    const rows = await query(upper === undefined ? f : { ...f, createdLte: iso(upper) }, { limit: POST_SCAN_BATCH })
    if (rows.length < POST_SCAN_BATCH) {
      for (const row of rows.sort(byLatestRow)) if (!emit(row)) return false
      return true
    }
    const edge = Math.min(...rows.map(createdMsOf))
    for (const row of rows.filter((r) => createdMsOf(r) > edge).sort(byLatestRow)) if (!emit(row)) return false
    const group = (await query({ ...f, createdEq: iso(edge) }, { limit: POST_TIES_LIMIT })).sort(byLatestRow)
    for (const row of group) if (!emit(row)) return false
    upper = edge - 1
  }
}

/** 按「最热」顺序走：同感数相同的一组用 walkLatest 按时间走完，再到下一个更小的同感数（整数，减 1 当严格小于） */
async function walkHot(query, start, emit) {
  let upper
  if (start) {
    if (!(await walkLatest(query, { likeEq: start.likes }, { ms: start.ms, id: start.id }, emit))) return false
    upper = start.likes - 1
    if (upper < 0) return true
  }
  for (;;) {
    const rows = await query(upper === undefined ? {} : { likeLte: upper }, { byLikes: true, limit: POST_SCAN_BATCH })
    if (rows.length < POST_SCAN_BATCH) {
      for (const row of rows.sort(byHotRow)) if (!emit(row)) return false
      return true
    }
    const edge = Math.min(...rows.map(likesOf))
    for (const row of rows.filter((r) => likesOf(r) > edge).sort(byHotRow)) if (!emit(row)) return false
    if (!(await walkLatest(query, { likeEq: edge }, null, emit))) return false
    upper = edge - 1
    if (upper < 0) return true
  }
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
  // 图片分块与全站上限（DATA §29.3）：部署用缺省值；测试可调小，便于测上限与多块
  imageChunkBytes = IMAGE_CHUNK_BYTES,
  imageTotalLimit = IMAGE_TOTAL_LIMIT,
}) {
  const store = createStore(db)
  // 存储探针只在 dev 时创建；dev=false 时 /_probe/* 走下面的未知路由（DATA §28.1、§29.4）
  const probe = dev
    ? createProbe({ db, platform, randomBytes, now, fetch: fetchImpl, images: { store, imageBytes, dropImage, inspectImage, ImageCheckError } })
    : null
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
  async function claim({ bucket, keys, watch = keys, cell, nowMs, over, keepOnOver = false, field = LIMITS[bucket].field }) {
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
        throw tooMany(LIMITS[bucket].reason, field)
      }
    } catch (error) {
      // M2-3：keepOnOver（origin 桶）在复核读库本身抛错时也不撤销刚写入的行，防并发漏放
      if (keepOnOver) released = true
      else await release()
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
    // M3-6 复-低-1：lenient 兜底只认 status === '0' 且带 5 位数字 infocode 且非服务类失败；缺字段异常 JSON 一律 503
    const infocode =
      typeof body.infocode === 'string' || typeof body.infocode === 'number' ? String(body.infocode).trim() : ''
    if (lenient && String(body.status) === '0' && /^\d{5}$/.test(infocode) && !amapServiceFailure(infocode)) {
      return null
    }
    throw unavailable()
  }

  async function searchPlaces(request) {
    const body = await readJson(request)
    const q = placeQuery(body.q)
    const city = placeCity(body.city)
    if (!amapKeyValue) throw unavailable()
    const textParams = { keywords: q, offset: String(PLACE_HITS_MAX), page: '1', extensions: 'base' }
    if (city) {
      textParams.city = city
      textParams.citylimit = 'false'
    }
    const text = await amapGet(AMAP_TEXT_URL, textParams)
    let items = placeHits(poiCandidates(text))
    if (items.length === 0) {
      // 关键字搜索没有可用结果（含门牌地址）：再试一次地理编码
      // 高德对无意义地址（如「zxqvjk」）回 status 0 + 20000/30000 段 infocode：按没结果处理（DATA §19.2）
      const geoParams = { address: q }
      if (city) geoParams.city = city
      const geo = await amapGet(AMAP_GEO_URL, geoParams, { lenient: true })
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
    // 计数用信号上的缓存列；本人的回应一次按 visitor_id 查出再对照，不逐条查（DATA §17.5）；原帖引用按查看者可见性折算（DATA §30）
    const [initiatorRows, myResponses, visibleSources] = await Promise.all([
      store.visitorsByIds([...new Set(top.map((h) => h.row.visitor_id))]),
      top.length > 0 ? store.responsesOfVisitor(me.id) : [],
      resolveSourcePostIds(me, top.map((h) => h.row), blocked),
    ])
    const initiators = new Map(initiatorRows.map((v) => [v.id, v]))
    const mine = new Map(myResponses.map((r) => [r.signal_id, r.status]))
    return json({
      items: top.map((h) => ({
        ...signalView(h.row, initiators.get(h.row.visitor_id), nowMs, {
          myResponse: mine.get(h.row.id) ?? null,
          initiatorIsBuddy: h.buddy,
          sourcePostId: h.row.source_post_id && visibleSources.has(h.row.source_post_id) ? h.row.source_post_id : null,
        }),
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
    // 原帖引用结构校验（DATA §27.1、§30）：不带 field；缺省/null/空串 → null；超长或非字符串 → 400
    let sourcePostId = null
    if (body.sourcePostId !== undefined && body.sourcePostId !== null) {
      if (typeof body.sourcePostId !== 'string' || body.sourcePostId.length > SOURCE_POST_ID_MAX) throw postBad()
      sourcePostId = body.sourcePostId === '' ? null : body.sourcePostId
    }

    const nowMs = now()
    const visitorKey = visitorKeyOf(me)
    const ipKey = await ipKeyOf(request)
    const events = await loadEvents('emit', [visitorKey, ipKey], LIMITS.emit.windowMs, nowMs)
    if (emitExceeded(events, { nowMs, visitorKey, ipKey })) throw tooMany(LIMITS.emit.reason)

    const release = await claim({
      bucket: 'emit', keys: [visitorKey, ipKey], cell: '', nowMs, over: (ev) => emitOver(ev, { nowMs, visitorKey, ipKey }),
    })
    try {
      return await placeSignal(me, body, { note, placeLabel, sourcePostId, nowMs })
    } catch (error) {
      await release() // 没发成功就不占发信号额度
      throw error
    }
  }

  async function placeSignal(me, body, { note, placeLabel, sourcePostId, nowMs }) {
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

    // 解析原帖可见性（DATA §27.1）：帖子不存在或对发起人不可见时照发、sourcePostId 为 null、不登记转换
    let resolvedSourcePostId = null
    if (sourcePostId && isUuid(sourcePostId)) {
      const sourcePost = await visiblePostRow(me, sourcePostId)
      if (sourcePost) resolvedSourcePostId = sourcePost.id
    }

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
      source_post_id: resolvedSourcePostId,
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
    if (resolvedSourcePostId) {
      await store.insertConversion({ signal_id: row.id, post_id: resolvedSourcePostId, visitor_id: me.id, created_at: row.created_at })
      await settleSignalCount(resolvedSourcePostId)
    }
    return json(signalView(row, me, nowMs, { sourcePostId: resolvedSourcePostId }), 201)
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
    const [initiator, stats, buddy, visibleSources] = await Promise.all([
      mine ? me : store.visitorsByIds([row.visitor_id]).then((rows) => rows[0]),
      liveStats(row, mine ? null : me.id),
      mine ? null : store.buddyOf(me.id, row.visitor_id),
      resolveSourcePostIds(me, [row]),
    ])
    await syncCounts(row, stats)
    return json(signalView(row, initiator, nowMs, {
      ...stats,
      initiatorIsBuddy: buddy !== null,
      sourcePostId: row.source_post_id && visibleSources.has(row.source_post_id) ? row.source_post_id : null,
    }))
  }

  async function mySignals(me) {
    const nowMs = now()
    const rows = await store.signalsOfVisitor(me.id)
    const visibleSources = await resolveSourcePostIds(me, rows)
    return json({
      items: rows.map((row) => signalView(row, me, nowMs, {
        sourcePostId: row.source_post_id && visibleSources.has(row.source_post_id) ? row.source_post_id : null,
      })),
    })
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

  /** GET /api/rooms/:id：先确认双方身份，再并行检查拉黑并读信号、对方、消息与搭子状态（DATA §17.1、M3-5） */
  async function roomSnapshot(me, id) {
    const nowMs = now()
    const room = await visibleRoom(me, id)
    const peerId = peerIdOf(room, me.id)
    const [blocked, signal, peers, messages, wish, buddy] = await Promise.all([
      isBlockedPair(me.id, peerId),
      store.signalById(room.signal_id),
      store.visitorsByIds([peerId]),
      store.messagesOfRoom(room.id),
      store.wishOf(me.id, peerId),
      store.buddyOf(me.id, peerId),
    ])
    if (blocked || !signal) throw notFound(MSG.roomNotFound)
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
    const [blocked, signal] = await Promise.all([
      isBlockedPair(room.initiator_id, room.responder_id),
      store.signalById(room.signal_id),
    ])
    if (blocked) throw forbidden('双方已拉黑，无法继续发消息')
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
  async function claimVisitorBucket(bucket, exceeded, over, me, nowMs, field = LIMITS[bucket].field) {
    const visitorKey = visitorKeyOf(me)
    const events = await loadEvents(bucket, [visitorKey], LIMITS[bucket].windowMs, nowMs)
    if (exceeded(events, { nowMs, visitorKey })) throw tooMany(LIMITS[bucket].reason, field)
    return claim({ bucket, keys: [visitorKey], cell: '', nowMs, field, over: (ev) => over(ev, { nowMs, visitorKey }) })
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
    if (targetType !== 'signal' && targetType !== 'visitor' && targetType !== 'post' && targetType !== 'comment') throw bad('未知的举报目标类型')
    if (typeof targetId !== 'string' || typeof reason !== 'string') throw bad('请求内容无效')
    if ([...reason].length > REPORT_REASON_MAX) throw bad(`举报理由不能超过 ${REPORT_REASON_MAX} 字`)
    if (targetType === 'post') return reportPost(me, targetId, reason)
    if (targetType === 'comment') return reportComment(me, targetId, reason)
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

  // ---- 广场帖子（DATA §29）

  /** 查看者的可见性上下文：与谁有拉黑、本人举报过哪些帖子、本人最近的同感与收藏 */
  async function postViewer(me) {
    const [blocked, reported, marks] = await Promise.all([
      blockedPeers(me.id),
      store.reportsOfVisitorOn(me.id, 'post'),
      store.marksOfVisitor(me.id),
    ])
    const liked = new Set()
    const favorited = new Set()
    for (const mark of marks) (mark.kind === 'liked' ? liked : favorited).add(mark.post_id)
    return { me, blocked, hidden: new Set(reported.map((r) => r.target_id)), liked, favorited }
  }

  /** 帖子对查看者是否可见（DATA §25.1）：作者本人恒可见；否则任一方向拉黑、本人举报过、被 3 人举报后隐藏都不可见 */
  function canSeePostRow(row, ctx) {
    if (row.author_id === ctx.me.id) return true
    if (ctx.blocked.has(row.author_id) || ctx.hidden.has(row.id)) return false
    return row.auto_hidden !== true
  }

  /** 单条：可见才返回行；不存在与不可见不区分 */
  async function visiblePostRow(me, id) {
    if (!isUuid(id)) return null
    const row = await store.postById(id)
    if (!row) return null
    if (row.author_id === me.id) return row
    if (row.auto_hidden === true) return null
    const [blockedPair, reported] = await Promise.all([isBlockedPair(me.id, row.author_id), store.reportOf(me.id, 'post', row.id)])
    return blockedPair || reported ? null : row
  }

  /**
   * 信号的原帖引用按查看者可见性折算（DATA §27.1、§30；code 3c L-4）：
   * 批次里没有任何带引用的信号时 0 次查库；有引用时批量读原帖，只对非本人且未自动隐藏、未拉黑的原帖查本人举报记录。
   */
  async function resolveSourcePostIds(me, signalRows, existingBlocked) {
    const ids = [...new Set(signalRows.map((r) => r.source_post_id).filter((id) => typeof id === 'string' && isUuid(id)))]
    if (ids.length === 0) return new Set()
    const [posts, blocked] = await Promise.all([
      store.postsByIds(ids),
      existingBlocked ? Promise.resolve(existingBlocked) : blockedPeers(me.id),
    ])
    const candidates = []
    const visible = new Set()
    for (const post of posts) {
      if (post.author_id === me.id) {
        visible.add(post.id)
      } else if (post.auto_hidden !== true && !blocked.has(post.author_id)) {
        candidates.push(post)
      }
    }
    if (candidates.length > 0) {
      const checks = await Promise.all(candidates.map((p) => store.reportOf(me.id, 'post', p.id)))
      candidates.forEach((p, i) => {
        if (!checks[i]) visible.add(p.id)
      })
    }
    return visible
  }

  /** 查看者的评论可见性上下文（拉黑 + 本人举报过的评论 id） */
  async function commentViewer(me, existingBlocked) {
    const [blocked, reported] = await Promise.all([
      existingBlocked ? Promise.resolve(existingBlocked) : blockedPeers(me.id),
      store.reportsOfVisitorOn(me.id, 'comment'),
    ])
    return { me, blocked, hidden: new Set(reported.map((r) => r.target_id)) }
  }

  /** 帖子已确认对查看者可见时，过滤该帖对查看者可见的全部评论（与 src/data/store.ts §26.1 同口径） */
  function visibleCommentsOnPost(rows, ctx) {
    const byId = new Map(rows.map((r) => [r.id, r]))
    const ownVisible = (row) => {
      if (row.author_id === ctx.me.id) return true
      if (ctx.blocked.has(row.author_id) || ctx.hidden.has(row.id)) return false
      return row.auto_hidden !== true
    }
    const visible = []
    for (const row of rows) {
      if (row.parent_id !== null) {
        const parent = byId.get(row.parent_id)
        if (!parent || parent.post_id !== row.post_id || parent.parent_id !== null) continue
        if (!ownVisible(parent)) continue
      }
      if (ownVisible(row)) visible.push(row)
    }
    return visible
  }

  /** 按查看者可见性计算一批帖子的评论数：comment_count 为 0 的帖子 0 次查库，其余按批读评论后按查看者过滤 */
  async function commentCountsForPosts(me, rows, existingBlocked) {
    const active = rows.filter((r) => countOf(r.comment_count) > 0)
    const counts = new Map()
    if (active.length === 0) return counts
    const ctx = await commentViewer(me, existingBlocked)
    for (let i = 0; i < active.length; i += 10) {
      const batch = active.slice(i, i + 10)
      const lists = await Promise.all(batch.map((p) => store.commentsOfPost(p.id)))
      batch.forEach((p, idx) => {
        counts.set(p.id, visibleCommentsOnPost(lists[idx], ctx).length)
      })
    }
    return counts
  }

  /** 单条视图：本人的同感与收藏按 (帖子, 本人, 类) 单查；likeCount/commentCount/signalCount 给出时用权威值 */
  async function singlePostView(me, row, stats = {}) {
    const [author, liked, favorited, commentCount] = await Promise.all([
      row.author_id === me.id ? me : store.visitorsByIds([row.author_id]).then((rows) => rows[0]),
      store.markOf(row.id, me.id, 'liked'),
      store.markOf(row.id, me.id, 'favorited'),
      stats.commentCount !== undefined
        ? Promise.resolve(stats.commentCount)
        : countOf(row.comment_count) > 0
          ? Promise.all([store.commentsOfPost(row.id), commentViewer(me)]).then(([rows, ctx]) => visibleCommentsOnPost(rows, ctx).length)
          : Promise.resolve(0),
    ])
    const counted = stats.likeCount === undefined ? row : { ...row, like_count: stats.likeCount }
    return postView(counted, author, me.id, {
      liked: liked !== null,
      favorited: favorited !== null,
      commentCount,
      signalCount: stats.signalCount,
    })
  }

  /** 一页帖子的视图：作者整批读，同感与收藏用 postViewer 里本人的最近记录，评论数按查看者可见性算 */
  async function postViews(me, rows, ctx) {
    const [authorRows, commentCounts] = await Promise.all([
      store.visitorsByIds(rows.map((r) => r.author_id).filter((id) => id !== me.id)),
      commentCountsForPosts(me, rows, ctx.blocked),
    ])
    const authors = new Map(authorRows.map((v) => [v.id, v]))
    authors.set(me.id, me)
    return rows.map((row) =>
      postView(row, authors.get(row.author_id), me.id, {
        liked: ctx.liked.has(row.id),
        favorited: ctx.favorited.has(row.id),
        commentCount: commentCounts.get(row.id) ?? 0,
      }),
    )
  }

  /**
   * 同感数缓存（DATA §29.6 计数做法）：重数 → 写 → 再数，两次一致才停（最多 LIKE_SETTLE_ROUNDS 轮）。
   * 无事务时并发的写可能互相覆盖：每个写入者写完都会再数一遍，不一致就再写，所以最后一次写之后总有一次核对；
   * 轮数用完仍不一致的，由下一次 getPost 的读时纠正兜底。返回最后数到的权威值
   */
  async function settleLikeCount(postId) {
    let count = await store.likeCount(postId)
    for (let round = 0; round < LIKE_SETTLE_ROUNDS; round += 1) {
      await store.updatePost(postId, { like_count: count })
      const again = await store.likeCount(postId)
      if (again === count) return count
      count = again
    }
    return count
  }

  /** 帖子评论总数缓存（未删行数，用于列表跳过 0 评论帖的查库；读详情与评论列表始终走权威行） */
  async function settleCommentCount(postId) {
    let count = await store.commentRawCount(postId)
    for (let round = 0; round < LIKE_SETTLE_ROUNDS; round += 1) {
      await store.updatePost(postId, { comment_count: count })
      const again = await store.commentRawCount(postId)
      if (again === count) return count
      count = again
    }
    return count
  }

  /** 转信号计数缓存（权威值是 post_conversions 行数，DATA §30） */
  async function settleSignalCount(postId) {
    let count = await store.conversionCount(postId)
    for (let round = 0; round < LIKE_SETTLE_ROUNDS; round += 1) {
      await store.updatePost(postId, { signal_count: count })
      const again = await store.conversionCount(postId)
      if (again === count) return count
      count = again
    }
    return count
  }

  async function getPost(me, id) {
    const row = await visiblePostRow(me, id)
    if (!row) throw notFound(MSG.postNotFound)
    const [likeCount, signalCount, allComments, cCtx] = await Promise.all([
      store.likeCount(row.id),
      store.conversionCount(row.id),
      store.commentsOfPost(row.id),
      commentViewer(me),
    ])
    const patch = {}
    if (likeCount !== likesOf(row)) patch.like_count = likeCount
    if (signalCount !== countOf(row.signal_count)) patch.signal_count = signalCount
    if (allComments.length !== countOf(row.comment_count)) patch.comment_count = allComments.length
    if (Object.keys(patch).length > 0) {
      try {
        await store.updatePost(row.id, patch)
      } catch {
        // 只是缓存，下次再纠正
      }
    }
    const commentCount = visibleCommentsOnPost(allComments, cCtx).length
    return json(await singlePostView(me, row, { likeCount, commentCount, signalCount }))
  }

  async function listPosts(me, request) {
    const body = await readJson(request, { optional: true })
    const cityId = body.cityId ?? null
    const slice = body.slice ?? null
    const sort = body.sort ?? 'latest'
    if ((cityId !== null && typeof cityId !== 'string') || (slice !== null && typeof slice !== 'string')) throw postBad()
    if (sort !== 'latest' && sort !== 'hot') throw postBad()
    const start = parsePostCursor(body.cursor, sort)
    const ctx = await postViewer(me)

    const want = POSTS_PAGE_SIZE + 1
    const items = []
    let last = null
    let queries = 0
    const emit = (row) => {
      last = row
      if (canSeePostRow(row, ctx)) items.push(row)
      return items.length < want
    }
    const query = (f, opts) => {
      queries += 1
      if (queries > POST_SCAN_QUERIES) throw new ScanBudget()
      return store.postsWhere({ cityId, slice, ...f }, opts)
    }
    let exhausted = false
    try {
      exhausted = sort === 'hot' ? await walkHot(query, start, emit) : await walkLatest(query, {}, start, emit)
    } catch (error) {
      if (!(error instanceof ScanBudget)) throw error
    }
    let page = items
    let nextCursor = null
    if (items.length > POSTS_PAGE_SIZE) {
      page = items.slice(0, POSTS_PAGE_SIZE)
      nextCursor = postCursorOf(page[page.length - 1], sort)
    } else if (!exhausted && last) {
      nextCursor = postCursorOf(last, sort) // 查库次数用完：从扫到的最后一行接着翻（这一页可能不满）
    }
    return json({ items: await postViews(me, page, ctx), nextCursor })
  }

  async function createPost(me, request) {
    const body = await readJson(request)
    // 校验顺序（DATA §25.1）：访客 → 结构 → 敏感词 → 频控；图片归属在频控之前读一遍，认领在频控之后
    const fields = postFields(body)
    checkPostSensitive(fields)
    const nowMs = now()
    await sweepImages(nowMs)
    const uploads = fields.images.filter((image) => image.uploadId)
    if (new Set(uploads.map((u) => u.uploadId)).size !== uploads.length) throw postBad()
    const metas = await Promise.all(uploads.map((u) => store.imageById(u.uploadId)))
    uploads.forEach((upload, i) => {
      const meta = metas[i]
      // 只认上传者本人、已写完、没被别的帖子用过的图（DATA §29.3）；宽高以服务端读出的为准。
      // 不存在（含超过 1 小时被清掉）、不是本人、已被用过一律报图片过期，带 field 让界面重传（code C-2）
      if (!meta || meta.uploader_id !== me.id || meta.status !== 'ready' || meta.post_id) throw imageExpired()
      upload.width = Number(meta.width)
      upload.height = Number(meta.height)
    })
    const images = fields.images.map(({ ref, width, height }) => ({ ref, width, height }))
    const first = images[0]
    const aspect = fields.aspect ?? (first ? closestAspect(first.width, first.height) : POST_ASPECTS[0])

    const release = await claimVisitorBucket('post', postExceeded, postOver, me, nowMs)
    const row = {
      id: newUuid(randomBytes),
      author_id: me.id,
      title: fields.title,
      text: fields.text,
      images,
      slice: fields.slice,
      city_id: fields.cityId,
      place_id: fields.placeId,
      place_name: fields.searched?.name ?? null,
      place_city: fields.searched?.city ?? null,
      aspect,
      like_count: 0,
      comment_count: 0,
      signal_count: 0,
      auto_hidden: false,
      created_at: iso(nowMs),
    }
    const claimed = []
    try {
      // 认领：带条件把 ready 改成 claimed，并发的两次发帖只有一次改得到
      for (const upload of uploads) {
        const changed = await store.updateImageWhere(
          upload.uploadId, { status: 'ready', uploader_id: me.id }, { status: 'claimed', post_id: row.id, claimed_at: iso(nowMs) },
        )
        if (changed === 0) throw imageExpired() // 预检之后被清理或被并发的另一次发帖认领
        claimed.push(upload.uploadId)
      }
      await store.insertPost(row)
    } catch (error) {
      for (const id of claimed) {
        try {
          await store.updateImageWhere(id, { status: 'claimed', post_id: row.id }, { status: 'ready', post_id: null, claimed_at: null })
        } catch {
          // 认领超过 10 分钟仍无帖子的图由顺手清理删掉
        }
      }
      await release() // 没发成功不占当天额度
      throw error
    }
    if (claimed.length > 0) {
      try {
        await store.markImagesOfPost(row.id, { status: 'attached' })
      } catch {
        // 帖子已在；claimed 的图由顺手清理补成 attached
      }
    }
    return json(postView(row, me, me.id, { liked: false, favorited: false, commentCount: 0, signalCount: 0 }), 201)
  }

  /** 分批删评论举报（每批 10 条），避免热门帖删帖/删楼时并发打爆连接池 */
  async function deleteCommentReports(commentIds) {
    for (let i = 0; i < commentIds.length; i += 10) {
      await Promise.all(commentIds.slice(i, i + 10).map((id) => store.deleteReportsOn('comment', id)))
    }
  }

  /** 删帖（DATA §29.3、§30）：先让图片读不到，再删帖子行，最后删图片、同感收藏、评论与举报、转信号记录 */
  async function deletePost(me, id) {
    const row = isUuid(id) ? await store.postById(id) : null
    if (!row || row.author_id !== me.id) throw notFound(MSG.postNotFound)
    await store.markImagesOfPost(row.id, { status: 'deleting' })
    const postComments = await store.commentsOfPost(row.id)
    await store.deletePostRow(row.id)
    for (const image of await store.imagesOfPost(row.id)) await dropImage(image.id)
    await Promise.all([
      store.deleteMarksOfPost(row.id),
      store.deleteReportsOn('post', row.id),
      store.deleteCommentsOfPost(row.id),
      store.deleteConversionsOfPost(row.id),
    ])
    if (postComments.length > 0) await deleteCommentReports(postComments.map((c) => c.id))
    return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
  }

  /** POST /api/posts/:id/like、/favorite（DATA §25.1）：幂等；只有状态真的变了才计频控 */
  async function setPostMark(me, id, request, kind) {
    const body = await readJson(request)
    if (typeof body.on !== 'boolean') throw postBad()
    const row = await visiblePostRow(me, id)
    if (!row) throw notFound(MSG.postNotFound)
    const nowMs = now()
    const existing = await store.markOf(row.id, me.id, kind)
    if (body.on !== (existing !== null)) {
      const release = await claimVisitorBucket('mark', markExceeded, markOver, me, nowMs)
      try {
        if (body.on) {
          if (!(await store.insertMark({ post_id: row.id, visitor_id: me.id, kind, created_at: iso(nowMs) }))) await release()
        } else {
          await store.deleteMark(row.id, me.id, kind)
        }
      } catch (error) {
        await release()
        throw error
      }
    }
    const likeCount = kind === 'liked' ? await settleLikeCount(row.id) : undefined
    return json(await singlePostView(me, row, { likeCount }))
  }

  /** GET /api/me/marks/:kind：本人点过的帖子，按点的时刻降序，只含此刻可见的；带上 at 供适配器与本机演示帖合并 */
  async function listMarked(me, kind) {
    const [marks, ctx] = await Promise.all([store.marksOfVisitorKind(me.id, kind), postViewer(me)])
    const picked = []
    for (let i = 0; i < marks.length && picked.length < POSTS_PAGE_SIZE; i += 20) {
      const batch = marks.slice(i, i + 20)
      const rows = new Map((await store.postsByIds(batch.map((m) => m.post_id))).map((r) => [r.id, r]))
      for (const mark of batch) {
        const row = rows.get(mark.post_id)
        if (row && canSeePostRow(row, ctx) && picked.length < POSTS_PAGE_SIZE) picked.push({ row, at: isoOf(mark.created_at) })
      }
    }
    const views = await postViews(me, picked.map((p) => p.row), ctx)
    return json({ items: picked.map((p, i) => ({ at: p.at, post: views[i] })) })
  }

  /** 不同举报人达到 3 个 → 置 auto_hidden（单向，并发时多写几次也一样） */
  async function autoHidePost(row) {
    if (row.auto_hidden === true) return
    const reporters = new Set((await store.reportersOf('post', row.id)).map((r) => r.reporter_id))
    if (reporters.size >= POST_AUTO_HIDE_REPORTS) await store.updatePost(row.id, { auto_hidden: true })
  }

  /** 举报帖子（DATA §25.1、§25.4 的顺序）：不存在 → 已举报过返回原记录 → 不可见 → 自己的帖子 */
  async function reportPost(me, targetId, reason) {
    const row = isUuid(targetId) ? await store.postById(targetId) : null
    if (!row) throw notFound('举报目标不存在')
    const existing = await store.reportOf(me.id, 'post', row.id)
    if (existing) {
      await autoHidePost(row) // 上次请求可能在这一步中断
      return json(reportOut(existing))
    }
    if (row.author_id !== me.id && (row.auto_hidden === true || (await isBlockedPair(me.id, row.author_id)))) {
      throw notFound('举报目标不存在')
    }
    if (row.author_id === me.id) throw forbidden('不能举报自己的帖子')
    const nowMs = now()
    const release = await claimVisitorBucket('report', reportExceeded, reportOver, me, nowMs)
    const report = { id: newUuid(randomBytes), reporter_id: me.id, target_type: 'post', target_id: row.id, reason, created_at: iso(nowMs) }
    let inserted
    try {
      inserted = await store.insertReport(report)
    } catch (error) {
      await release()
      throw error
    }
    let out = report
    if (!inserted) {
      await release()
      out = (await store.reportOf(me.id, 'post', row.id)) ?? report
    }
    await autoHidePost(row)
    return json(reportOut(out), inserted ? 201 : 200)
  }

  // ---- 站点评论与回复（DATA §26、§30）

  function commentViewOut(row, authors, replyToMap, viewerId) {
    const replyToAuthorId = replyToMap.get(row.id) ?? null
    return {
      id: row.id,
      postId: row.post_id,
      parentId: row.parent_id ?? null,
      replyTo: replyToAuthorId ? visitorPublicOr(authors.get(replyToAuthorId), replyToAuthorId) : null,
      author: visitorPublicOr(authors.get(row.author_id), row.author_id),
      text: row.text,
      isDemo: false,
      isMine: row.author_id === viewerId,
      createdAt: isoOf(row.created_at),
    }
  }

  /** 计算可见评论集合里每条回复的 replyTo 作者 id：目标须是同组可见回复，否则 null（不透出看不到的人） */
  function buildReplyToMap(visibleRows) {
    const byId = new Map(visibleRows.map((r) => [r.id, r]))
    const out = new Map()
    for (const row of visibleRows) {
      if (row.parent_id === null || !row.reply_to_id) continue
      const target = byId.get(row.reply_to_id)
      if (target && target.parent_id === row.parent_id && target.post_id === row.post_id) {
        out.set(row.id, target.author_id)
      }
    }
    return out
  }

  /** 判断单条评论对查看者是否可见（需同时满足帖子可见、父评论可见与本条可见） */
  async function isCommentVisibleTo(row, me) {
    const post = await visiblePostRow(me, row.post_id)
    if (!post) return false
    const ctx = await commentViewer(me)
    const ownVisible = (c) =>
      c.author_id === me.id || (!ctx.blocked.has(c.author_id) && !ctx.hidden.has(c.id) && c.auto_hidden !== true)
    if (row.parent_id !== null) {
      const parent = await store.commentById(row.parent_id)
      if (!parent || parent.post_id !== row.post_id || parent.parent_id !== null || !ownVisible(parent)) return false
    }
    return ownVisible(row)
  }

  async function autoHideComment(row) {
    if (row.auto_hidden === true) return
    const reporters = new Set((await store.reportersOf('comment', row.id)).map((r) => r.reporter_id))
    if (reporters.size >= COMMENT_AUTO_HIDE_REPORTS) await store.updateComment(row.id, { auto_hidden: true })
  }

  /** 举报评论（DATA §26.1）：不存在 → 已举报返回原记录 → 不可见 → 自己的评论 */
  async function reportComment(me, targetId, reason) {
    const row = isUuid(targetId) ? await store.commentById(targetId) : null
    if (!row) throw notFound('举报目标不存在')
    const existing = await store.reportOf(me.id, 'comment', row.id)
    if (existing) {
      await autoHideComment(row)
      return json(reportOut(existing))
    }
    if (!(await isCommentVisibleTo(row, me))) throw notFound('举报目标不存在')
    if (row.author_id === me.id) throw forbidden('不能举报自己的评论')
    const nowMs = now()
    const release = await claimVisitorBucket('report', reportExceeded, reportOver, me, nowMs)
    const report = { id: newUuid(randomBytes), reporter_id: me.id, target_type: 'comment', target_id: row.id, reason, created_at: iso(nowMs) }
    let inserted
    try {
      inserted = await store.insertReport(report)
    } catch (error) {
      await release()
      throw error
    }
    let out = report
    if (!inserted) {
      await release()
      out = (await store.reportOf(me.id, 'comment', row.id)) ?? report
    }
    await autoHideComment(row)
    return json(reportOut(out), inserted ? 201 : 200)
  }

  /** POST /api/posts/:id/comments（DATA §26.1、§30） */
  async function createComment(me, postId, request) {
    const body = await readJson(request)
    const post = await visiblePostRow(me, postId)
    if (!post) throw notFound(MSG.postNotFound)
    let parentId = null
    let replyToId = null
    let replyToAuthor = null
    if (body.replyToId !== undefined && body.replyToId !== null) {
      const target = typeof body.replyToId === 'string' && isUuid(body.replyToId) ? await store.commentById(body.replyToId) : null
      if (!target || target.post_id !== post.id || !(await isCommentVisibleTo(target, me))) throw notFound('评论不存在')
      parentId = target.parent_id ?? target.id
      replyToId = target.id
      // 只有回复某条回复时才返回 replyTo（DATA §26.1）
      if (target.parent_id !== null) {
        replyToAuthor = target.author_id === me.id ? me : (await store.visitorsByIds([target.author_id]))[0] ?? null
      }
    }
    const { text, length } = normalizeCommentText(body.text)
    if (length === 0) throw bad('评论不能为空', 'comment')
    if (length > COMMENT_TEXT_MAX) throw bad(`最多 ${COMMENT_TEXT_MAX} 字`, 'comment')
    const hit = containsSensitive(sensitiveText(text))
    if (hit) throw bad(`评论包含敏感词「${hit}」，请修改后重试`, 'comment')

    const nowMs = now()
    const release = await claimVisitorBucket('comment', commentExceeded, commentOver, me, nowMs, 'comment')
    const row = {
      id: newUuid(randomBytes),
      post_id: post.id,
      author_id: me.id,
      parent_id: parentId,
      reply_to_id: replyToId,
      text,
      auto_hidden: false,
      created_at: iso(nowMs),
    }
    try {
      await store.insertComment(row)
    } catch (error) {
      await release()
      throw error
    }
    // 并发保护：写入期间原帖或父评论已被删时立刻清理，不留孤儿行也不占频控名额
    if (!(await store.postById(post.id))) {
      await store.deleteCommentRow(row.id)
      await release()
      throw notFound(MSG.postNotFound)
    }
    if (parentId !== null && !(await store.commentById(parentId))) {
      await store.deleteCommentRow(row.id)
      await release()
      throw notFound('评论不存在')
    }
    await settleCommentCount(post.id)
    const authors = new Map([[me.id, me]])
    const replyToMap = new Map()
    if (replyToAuthor) {
      authors.set(replyToAuthor.id, replyToAuthor)
      replyToMap.set(row.id, replyToAuthor.id)
    } else if (parentId !== null && replyToId && replyToId !== parentId) {
      // 目标作者查不到时用占位
      const target = await store.commentById(replyToId)
      if (target) replyToMap.set(row.id, target.author_id)
    }
    return json(commentViewOut(row, authors, replyToMap, me.id), 201)
  }

  /** DELETE /api/comments/:id（DATA §26.1、§30）：只能删自己的，删一级评论连带删其下全部回复与举报 */
  async function deleteComment(me, id) {
    const row = isUuid(id) ? await store.commentById(id) : null
    if (!row || (row.author_id !== me.id && !(await isCommentVisibleTo(row, me)))) {
      throw notFound('评论不存在')
    }
    if (row.author_id !== me.id) throw forbidden('只能删除自己的评论')
    const replies = row.parent_id === null ? await store.repliesOfComment(row.id) : []
    await store.deleteCommentRow(row.id)
    await Promise.all([
      store.deleteReportsOn('comment', row.id),
      ...(row.parent_id === null ? [store.deleteRepliesOf(row.id)] : []),
    ])
    if (replies.length > 0) await deleteCommentReports(replies.map((r) => r.id))
    await settleCommentCount(row.post_id)
    return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
  }

  /** GET /api/posts/:id/comments（DATA §26.1、§30） */
  async function listComments(me, postId, request) {
    const post = await visiblePostRow(me, postId)
    if (!post) throw notFound(MSG.postNotFound)
    const params = new URL(request.url).searchParams
    const cursor = decodeCommentCursor(params.get('cursor'))
    const limit = commentPageLimit(params.get('limit'), COMMENTS_PAGE_SIZE)
    const [allRows, ctx] = await Promise.all([store.commentsOfPost(post.id), commentViewer(me)])
    if (allRows.length !== countOf(post.comment_count)) {
      try {
        await store.updatePost(post.id, { comment_count: allRows.length })
      } catch {
        // 缓存纠正失败不影响返回
      }
    }
    const visible = visibleCommentsOnPost(allRows, ctx)
    const replyToMap = buildReplyToMap(visible)
    const tops = []
    const repliesByParent = new Map()
    for (const row of visible) {
      if (row.parent_id === null) {
        tops.push(row)
        continue
      }
      const list = repliesByParent.get(row.parent_id)
      if (list) list.push(row)
      else repliesByParent.set(row.parent_id, [row])
    }
    tops.sort(compareTopComment)
    const page = pageAfterComments(tops, cursor, limit, compareTopComment)
    const neededVisitors = new Set()
    const previews = page.items.map((top) => {
      neededVisitors.add(top.author_id)
      const replies = (repliesByParent.get(top.id) ?? []).sort(compareReplyComment)
      const preview = replies.slice(0, COMMENT_REPLIES_PREVIEW)
      for (const r of preview) {
        neededVisitors.add(r.author_id)
        const targetAuthor = replyToMap.get(r.id)
        if (targetAuthor) neededVisitors.add(targetAuthor)
      }
      return { top, preview, replyCount: replies.length }
    })
    neededVisitors.delete(me.id)
    const authors = new Map((await store.visitorsByIds([...neededVisitors])).map((v) => [v.id, v]))
    authors.set(me.id, me)
    const threads = previews.map(({ top, preview, replyCount }) => ({
      comment: commentViewOut(top, authors, replyToMap, me.id),
      replies: preview.map((r) => commentViewOut(r, authors, replyToMap, me.id)),
      replyCount,
    }))
    return json({ threads, nextCursor: page.nextCursor, total: visible.length })
  }

  /** GET /api/comments/:id/replies（DATA §26.1、§30） */
  async function listReplies(me, commentId, request) {
    const top = isUuid(commentId) ? await store.commentById(commentId) : null
    if (!top || top.parent_id !== null || !(await isCommentVisibleTo(top, me))) throw notFound('评论不存在')
    const params = new URL(request.url).searchParams
    const cursor = decodeCommentCursor(params.get('cursor'))
    const limit = commentPageLimit(params.get('limit'), REPLIES_PAGE_SIZE)
    const [rawReplies, ctx] = await Promise.all([store.repliesOfComment(top.id), commentViewer(me)])
    const visibleAll = visibleCommentsOnPost([top, ...rawReplies], ctx).filter((r) => r.parent_id === top.id)
    const replyToMap = buildReplyToMap(visibleAll)
    visibleAll.sort(compareReplyComment)
    const page = pageAfterComments(visibleAll, cursor, limit, compareReplyComment)
    const neededVisitors = new Set()
    for (const r of page.items) {
      neededVisitors.add(r.author_id)
      const targetAuthor = replyToMap.get(r.id)
      if (targetAuthor) neededVisitors.add(targetAuthor)
    }
    neededVisitors.delete(me.id)
    const authors = new Map((await store.visitorsByIds([...neededVisitors])).map((v) => [v.id, v]))
    authors.set(me.id, me)
    return json({
      replies: page.items.map((r) => commentViewOut(r, authors, replyToMap, me.id)),
      nextCursor: page.nextCursor,
    })
  }

  // ---- 帖子图片（DATA §29.3）

  /** 读原始字节体，超过 limit 即 413 */
  async function readRaw(request, limit) {
    const tooLarge = () => new Fail(413, 'payload_too_large', MSG.imageTooLarge)
    const declared = Number.parseInt(request.headers.get('content-length') ?? '0', 10)
    if (declared > limit) throw tooLarge()
    const reader = request.body?.getReader()
    if (!reader) throw bad(MSG.imageUnreadable)
    const chunks = []
    let size = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.length
        if (size > limit) {
          await reader.cancel()
          throw tooLarge()
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock()
    }
    if (size === 0) throw bad(MSG.imageUnreadable)
    const bytes = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.length
    }
    return bytes
  }

  /** 删一张图：先删分块、后删元数据（中途失败留下的元数据仍计入总量，下次清理再删） */
  async function dropImage(id) {
    await store.deleteChunks(id)
    await store.deleteImageRow(id)
  }

  /** 带条件转成 deleting 再删：清理与认领并发时，只有一方改得到状态 */
  async function dropImageIf(image, from, column = 'status') {
    if ((await store.updateImageWhere(image.id, { [column]: from }, { status: 'deleting' })) > 0) await dropImage(image.id)
  }

  /**
   * 顺手清理（不靠定时任务）：上传后 1 小时没被认领的（pending、ready）删掉；认领超过 10 分钟的 claimed，
   * 帖子在就补成 attached、不在就删；deleting 的直接删。每类最多 IMAGE_SWEEP_LIMIT 张；失败不影响本次请求
   */
  async function sweepImages(nowMs) {
    try {
      const before = iso(nowMs - IMAGE_PENDING_MS)
      for (const status of ['pending', 'ready']) {
        for (const image of await store.imagesStale(status, before)) await dropImageIf(image, status)
      }
      for (const image of await store.imagesStale('claimed', iso(nowMs - IMAGE_CLAIM_STALE_MS), 'claimed_at')) {
        const post = image.post_id ? await store.postById(image.post_id) : null
        if (post) await store.updateImageWhere(image.id, { status: 'claimed' }, { status: 'attached' })
        else await dropImageIf(image, 'claimed')
      }
      for (const image of await store.imagesWithStatus('deleting', IMAGE_SWEEP_LIMIT)) await dropImage(image.id)
    } catch {
      // 下次再清
    }
  }

  /** 读回一张图的全部字节；分块缺失、序号不连续、长度对不上返回 null */
  async function imageBytes(meta) {
    const count = Number(meta.chunk_count)
    const total = Number(meta.bytes)
    if (!Number.isInteger(count) || count < 1 || count >= DB_MAX_ROWS || !Number.isInteger(total) || total < 1) return null
    const chunks = await store.chunksOf(meta.id, count)
    if (chunks.length !== count) return null
    const out = new Uint8Array(total)
    let offset = 0
    for (let i = 0; i < count; i += 1) {
      const part = Number(chunks[i].seq) === i ? base64ToBytes(chunks[i].data) : null
      if (!part || offset + part.length > total) return null
      out.set(part, offset)
      offset += part.length
    }
    return offset === total ? out : null
  }

  /** POST /api/post-images：原始字节体（DATA §29.3） */
  async function uploadImage(me, request) {
    const bytes = await readRaw(request, POST_IMAGE_MAX_BYTES)
    const declared = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
    if (declared !== 'image/webp' && declared !== 'image/jpeg') throw bad(MSG.imageType)
    let info
    try {
      info = inspectImage(bytes, declared)
    } catch (error) {
      if (!(error instanceof ImageCheckError)) throw error
      throw bad(error.kind === 'meta' ? MSG.imageMeta : error.kind === 'type' ? MSG.imageType : MSG.imageUnreadable)
    }
    const nowMs = now()
    const release = await claimVisitorBucket('image', imageExceeded, imageOver, me, nowMs)
    const chunkBytes = imageChunkBytes
    const row = {
      id: newUuid(randomBytes),
      uploader_id: me.id,
      content_type: info.type,
      width: info.width,
      height: info.height,
      bytes: bytes.length,
      chunk_bytes: chunkBytes,
      chunk_count: Math.ceil(bytes.length / chunkBytes),
      status: 'pending',
      post_id: null,
      created_at: iso(nowMs),
      claimed_at: null,
    }
    try {
      await sweepImages(nowMs)
      await store.insertImage(row)
    } catch (error) {
      await release()
      throw error
    }
    try {
      // 全站软上限：先写本行、再数其他行。最后一个数的上传者能看到所有已写的行，所以放行后的总量最多超出一张图；
      // 被拒的行在删掉之前也可能被别人数到，只会让别人多拒，偏严可接受。翻不完按已满处理
      const rows = await store.imageByteRows()
      const others = rows === null ? Infinity : rows.reduce((sum, r) => (r.id === row.id ? sum : sum + countOf(r.bytes)), 0)
      if (others >= imageTotalLimit) throw new Fail(503, 'unavailable', MSG.imageSpaceFull)
      for (let seq = 0; seq < row.chunk_count; seq += 1) {
        const part = bytes.subarray(seq * chunkBytes, (seq + 1) * chunkBytes)
        await store.insertChunk({ image_id: row.id, seq, data: bytesToBase64(part) })
      }
      if ((await store.updateImageWhere(row.id, { status: 'pending' }, { status: 'ready' })) === 0) throw internal()
    } catch (error) {
      try {
        await dropImage(row.id)
      } catch {
        // 留下的 pending 行 1 小时后由顺手清理删掉
      }
      await release()
      throw error
    }
    return json({ ref: `${POST_IMAGE_PATH}${row.id}`, width: info.width, height: info.height }, 201)
  }

  /** GET /api/post-images/:id：不要身份头；只给已挂到现存帖子上的图，其余一律 404（不区分原因） */
  async function readImage(id) {
    if (!isUuid(id)) throw notFound(MSG.imageNotFound)
    const meta = await store.imageById(id)
    if (!meta || meta.status !== 'attached' || !meta.post_id || !(await store.postById(meta.post_id))) throw notFound(MSG.imageNotFound)
    const bytes = await imageBytes(meta)
    if (!bytes) throw notFound(MSG.imageNotFound)
    return new Response(bytes, {
      status: 200,
      headers: {
        'content-type': meta.content_type === 'image/jpeg' ? 'image/jpeg' : 'image/webp',
        'content-length': String(bytes.length),
        'cache-control': 'public, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
      },
    })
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

  /** 广场帖子、同感收藏、图片上传、评论与回复（M3.5-4b、4c）；GET /post-images/:id 不要身份，在 dispatch 里单独分派 */
  function isPostRoute(method, parts) {
    const [a, b, c] = parts
    const n = parts.length
    if (a === 'posts' && n === 1) return method === 'POST'
    if (a === 'posts' && b === 'list' && n === 2) return method === 'POST'
    if (a === 'posts' && b && b !== 'list' && n === 2) return method === 'GET' || method === 'DELETE'
    if (a === 'posts' && b && (c === 'like' || c === 'favorite') && n === 3) return method === 'POST'
    if (a === 'posts' && b && c === 'comments' && n === 3) return method === 'GET' || method === 'POST'
    if (a === 'comments' && b && n === 2) return method === 'DELETE'
    if (a === 'comments' && b && c === 'replies' && n === 3) return method === 'GET'
    if (a === 'me' && b === 'marks' && (c === 'liked' || c === 'favorited') && n === 3) return method === 'GET'
    if (a === 'post-images' && n === 1) return method === 'POST'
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
    if (a === 'post-images' && b && parts.length === 2 && method === 'GET') return readImage(b)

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
      isRelationRoute(method, parts) ||
      isPostRoute(method, parts)
    if (!known) throw notFound('接口不存在')
    const me = await authenticate(request)

    if (a === 'visitors') return method === 'PATCH' ? renameVisitor(me, request) : getVisitor(me, b)
    if (a === 'signals' && b === 'nearby') return nearby(me, request)
    if (a === 'signals' && parts.length === 1) return emit(me, request)
    if (a === 'signals' && c === 'collapse') return collapse(me, b)
    if (a === 'signals' && parts.length === 2) return getSignal(me, b)
    if (a === 'posts') {
      if (parts.length === 1) return createPost(me, request)
      if (b === 'list') return listPosts(me, request)
      if (c === 'like') return setPostMark(me, b, request, 'liked')
      if (c === 'favorite') return setPostMark(me, b, request, 'favorited')
      if (c === 'comments') return method === 'POST' ? createComment(me, b, request) : listComments(me, b, request)
      return method === 'DELETE' ? deletePost(me, b) : getPost(me, b)
    }
    if (a === 'comments') {
      if (c === 'replies') return listReplies(me, b, request)
      return deleteComment(me, b)
    }
    if (a === 'me' && b === 'marks') return listMarked(me, c)
    if (a === 'post-images') return uploadImage(me, request)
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
