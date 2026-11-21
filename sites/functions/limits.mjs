// 频控判定纯函数（DATA §11.5）：参数是事件列表与当前时间，不碰数据库、不读时钟。
// 事件形状 { bucket, key, cell, at }，at 为毫秒时间戳。
// 「超限」= 加上本次之后超过上限；调用方在未超限时才写入新事件。

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export const LIMITS = {
  origin: { windowMs: 10 * MINUTE, perVisitor: 8, perIp: 40, reason: '换位置太频繁了，稍后再试' },
  emit: { windowMs: HOUR, perVisitor: 10, perIp: 30, reason: '发得太频繁了，稍后再试' },
  visitor: { windowMs: HOUR, perIp: 20, global: 300, reason: '进入太频繁了，稍后再试' },
  rename: { windowMs: DAY, perVisitor: 5, reason: '改得太频繁了，明天再试' },
  respond: { windowMs: 10 * MINUTE, perVisitor: 30, reason: '回应得太频繁了，稍后再试' },
  message: { windowMs: MINUTE, perVisitor: 20, reason: '发得太快了，稍等一下' },
  report: { windowMs: 10 * MINUTE, perVisitor: 10, reason: '举报得太频繁了，稍后再试' },
  block: { windowMs: 10 * MINUTE, perVisitor: 20, reason: '操作太频繁了，稍后再试' },
  buddy: { windowMs: 10 * MINUTE, perVisitor: 30, reason: '操作太频繁了，稍后再试' },
  // 每日发帖（DATA §29.3）：窗口是北京时间自然日，不是滚动 24 小时；读取范围取 24 小时，判定时再按当天零点过滤
  post: { windowMs: DAY, perVisitor: 5, reason: '今天发得够多了，明天再来' },
  // 传图与同感收藏：平台不提供业务级限流，防刷在函数里做（上限按正常使用的几倍定）
  image: { windowMs: HOUR, perVisitor: 60, reason: '传图太频繁了，稍后再试' },
  mark: { windowMs: 10 * MINUTE, perVisitor: 120, reason: '操作太频繁了，稍后再试' },
  // 评论与回复（DATA §26.1）：同一桶里同时查每分钟 5 条、每小时 30 条，拒绝带 field 'comment'
  comment: { windowMs: HOUR, minuteMs: MINUTE, perMinute: 5, perHour: 30, reason: '评论得太勤了，过一会儿再说', field: 'comment' },
}

/** 各桶事件的保留时长：rename、post 保留 24 小时，其余 1 小时 */
export const RETENTION_MS = {
  origin: HOUR, emit: HOUR, visitor: HOUR, rename: DAY, respond: HOUR, message: HOUR, report: HOUR, block: HOUR, buddy: HOUR,
  post: DAY, image: HOUR, mark: HOUR, comment: HOUR,
}

const BEIJING_OFFSET_MS = 8 * HOUR

/** 北京时间当天零点（毫秒时间戳）；北京不实行夏令时 */
export function beijingDayStart(nowMs) {
  return Math.floor((nowMs + BEIJING_OFFSET_MS) / DAY) * DAY - BEIJING_OFFSET_MS
}

export function inWindow(event, nowMs, windowMs) {
  return event.at > nowMs - windowMs && event.at <= nowMs
}

function eventsOf(events, bucket, key, nowMs, windowMs) {
  return events.filter((e) => e.bucket === bucket && e.key === key && inWindow(e, nowMs, windowMs))
}

/** 某桶某键在窗口内的事件数（不含本次） */
export function countIn(events, { bucket, key, nowMs, windowMs }) {
  return eventsOf(events, bucket, key, nowMs, windowMs).length
}

/** 计数类桶：再来一次是否会超过 max */
export function countExceeded(events, { bucket, key, nowMs, windowMs, max }) {
  return countIn(events, { bucket, key, nowMs, windowMs }) + 1 > max
}

/**
 * 附近查询（origin 桶）：窗口内「不同原点格」数加上本次，访客键 > perVisitor 或 IP 键 > perIp → 超限。
 * 同一格重复查询不增加。返回 { exceeded, record }，record 是需要新写一行的键（本格已出现过的键不用再写）。
 * ipKey 为 null（取不到可信 IP）时只算访客键。
 */
export function originCheck(events, { nowMs, cell, visitorKey, ipKey }) {
  const { windowMs, perVisitor, perIp } = LIMITS.origin
  const cases = [[visitorKey, perVisitor]]
  if (ipKey) cases.push([ipKey, perIp])
  let exceeded = false
  const record = []
  for (const [key, max] of cases) {
    const cells = new Set(eventsOf(events, 'origin', key, nowMs, windowMs).map((e) => e.cell))
    if (cells.size > max) exceeded = true // 窗口内格数已超上限（含并发留下的行）：已出现过的格也拒
    if (cells.has(cell)) continue
    if (cells.size + 1 > max) exceeded = true
    record.push(key)
  }
  return { exceeded, record: exceeded ? [] : record }
}

/** 发信号（emit 桶） */
export function emitExceeded(events, { nowMs, visitorKey, ipKey }) {
  const { windowMs, perVisitor, perIp } = LIMITS.emit
  if (countExceeded(events, { bucket: 'emit', key: visitorKey, nowMs, windowMs, max: perVisitor })) return true
  return Boolean(ipKey) && countExceeded(events, { bucket: 'emit', key: ipKey, nowMs, windowMs, max: perIp })
}

/** 注册新访客（visitor 桶）：IP 键 > perIp 或全站键 'all' > global */
export function registerExceeded(events, { nowMs, ipKey }) {
  const { windowMs, perIp, global } = LIMITS.visitor
  if (countExceeded(events, { bucket: 'visitor', key: 'all', nowMs, windowMs, max: global })) return true
  return Boolean(ipKey) && countExceeded(events, { bucket: 'visitor', key: ipKey, nowMs, windowMs, max: perIp })
}

/** 改代号（rename 桶，访客键） */
export function renameExceeded(events, { nowMs, visitorKey }) {
  const { windowMs, perVisitor } = LIMITS.rename
  return countExceeded(events, { bucket: 'rename', key: visitorKey, nowMs, windowMs, max: perVisitor })
}

/** 回应（respond 桶，访客键，DATA §17.5） */
export function respondExceeded(events, { nowMs, visitorKey }) {
  const { windowMs, perVisitor } = LIMITS.respond
  return countExceeded(events, { bucket: 'respond', key: visitorKey, nowMs, windowMs, max: perVisitor })
}

/** 房间消息（message 桶，访客键，DATA §17.5） */
export function messageExceeded(events, { nowMs, visitorKey }) {
  const { windowMs, perVisitor } = LIMITS.message
  return countExceeded(events, { bucket: 'message', key: visitorKey, nowMs, windowMs, max: perVisitor })
}

/** 访客键计数桶的预判（不含本次）：举报、拉黑、下次还约（DATA §18.6） */
function visitorCountExceeded(bucket, events, { nowMs, visitorKey }) {
  const { windowMs, perVisitor } = LIMITS[bucket]
  return countExceeded(events, { bucket, key: visitorKey, nowMs, windowMs, max: perVisitor })
}

export const reportExceeded = (events, opts) => visitorCountExceeded('report', events, opts)
export const imageExceeded = (events, opts) => visitorCountExceeded('image', events, opts)
export const markExceeded = (events, opts) => visitorCountExceeded('mark', events, opts)

/** 评论频控（DATA §26.1）：每分钟 5 条、每小时 30 条同时生效 */
export function commentExceeded(events, { nowMs, visitorKey }) {
  const { windowMs, minuteMs, perMinute, perHour } = LIMITS.comment
  return (
    countExceeded(events, { bucket: 'comment', key: visitorKey, nowMs, windowMs: minuteMs, max: perMinute }) ||
    countExceeded(events, { bucket: 'comment', key: visitorKey, nowMs, windowMs, max: perHour })
  )
}

/** 今天（北京时间）已有的发帖事件数（不含本次）+ 1 是否超过上限 */
export function postExceeded(events, { nowMs, visitorKey }) {
  return postsToday(events, nowMs, visitorKey) + 1 > LIMITS.post.perVisitor
}

function postsToday(events, nowMs, visitorKey) {
  const start = beijingDayStart(nowMs)
  return events.filter((e) => e.bucket === 'post' && e.key === visitorKey && e.at >= start && e.at <= nowMs).length
}
export const blockExceeded = (events, opts) => visitorCountExceeded('block', events, opts)
export const buddyExceeded = (events, opts) => visitorCountExceeded('buddy', events, opts)

/** 清理用：早于保留期的事件 */
export function isStale(event, nowMs) {
  return nowMs - event.at >= (RETENTION_MS[event.bucket] ?? HOUR)
}

// ---- 写后复核（并发防绕过）：先写入本次事件，再重读，events 已包含本次。
// 第 k 个并发写入者至少能看到 k 个事件，所以最多放行 max 个；并发时可能多拒，偏严可接受。

/** origin 桶：任一键窗口内不同原点格数（已含本次）> 上限 → 超限 */
export function originOver(events, { nowMs, visitorKey, ipKey }) {
  const { windowMs, perVisitor, perIp } = LIMITS.origin
  const cases = [[visitorKey, perVisitor]]
  if (ipKey) cases.push([ipKey, perIp])
  return cases.some(([key, max]) => new Set(eventsOf(events, 'origin', key, nowMs, windowMs).map((e) => e.cell)).size > max)
}

/** 计数类桶：窗口内事件数（已含本次）> 上限 → 超限 */
export function countOver(events, { bucket, key, nowMs, windowMs, max }) {
  return countIn(events, { bucket, key, nowMs, windowMs }) > max
}

export function emitOver(events, { nowMs, visitorKey, ipKey }) {
  const { windowMs, perVisitor, perIp } = LIMITS.emit
  if (countOver(events, { bucket: 'emit', key: visitorKey, nowMs, windowMs, max: perVisitor })) return true
  return Boolean(ipKey) && countOver(events, { bucket: 'emit', key: ipKey, nowMs, windowMs, max: perIp })
}

export function registerOver(events, { nowMs, ipKey }) {
  const { windowMs, perIp, global } = LIMITS.visitor
  if (countOver(events, { bucket: 'visitor', key: 'all', nowMs, windowMs, max: global })) return true
  return Boolean(ipKey) && countOver(events, { bucket: 'visitor', key: ipKey, nowMs, windowMs, max: perIp })
}

export function renameOver(events, { nowMs, visitorKey }) {
  const { windowMs, perVisitor } = LIMITS.rename
  return countOver(events, { bucket: 'rename', key: visitorKey, nowMs, windowMs, max: perVisitor })
}

export function respondOver(events, { nowMs, visitorKey }) {
  const { windowMs, perVisitor } = LIMITS.respond
  return countOver(events, { bucket: 'respond', key: visitorKey, nowMs, windowMs, max: perVisitor })
}

export function messageOver(events, { nowMs, visitorKey }) {
  const { windowMs, perVisitor } = LIMITS.message
  return countOver(events, { bucket: 'message', key: visitorKey, nowMs, windowMs, max: perVisitor })
}

/** 访客键计数桶的写后复核（已含本次） */
function visitorCountOver(bucket, events, { nowMs, visitorKey }) {
  const { windowMs, perVisitor } = LIMITS[bucket]
  return countOver(events, { bucket, key: visitorKey, nowMs, windowMs, max: perVisitor })
}

export const reportOver = (events, opts) => visitorCountOver('report', events, opts)
export const imageOver = (events, opts) => visitorCountOver('image', events, opts)
export const markOver = (events, opts) => visitorCountOver('mark', events, opts)

export function commentOver(events, { nowMs, visitorKey }) {
  const { windowMs, minuteMs, perMinute, perHour } = LIMITS.comment
  return (
    countOver(events, { bucket: 'comment', key: visitorKey, nowMs, windowMs: minuteMs, max: perMinute }) ||
    countOver(events, { bucket: 'comment', key: visitorKey, nowMs, windowMs, max: perHour })
  )
}

/** 每日发帖的写后复核（已含本次） */
export function postOver(events, { nowMs, visitorKey }) {
  return postsToday(events, nowMs, visitorKey) > LIMITS.post.perVisitor
}
export const blockOver = (events, opts) => visitorCountOver('block', events, opts)
export const buddyOver = (events, opts) => visitorCountOver('buddy', events, opts)
