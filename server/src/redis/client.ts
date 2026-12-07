import Redis from 'ioredis'

/**
 * 原子签发验证码 Lua 脚本：
 * 将「全局 60s 冷却 + 分用途 60s 冷却 + 1 小时 ZSet 滑窗上限 + 写入 Hash/TTL」收进 Redis 单次执行，
 * 避免多请求并发穿透（TOCTOU）导致多发短信/邮件。
 */
const ISSUE_OTP_LUA = `
local nowMs = tonumber(ARGV[1])
local cooldownMs = tonumber(ARGV[2])
local hourMs = tonumber(ARGV[3])
local hourlyLimit = tonumber(ARGV[4])
local ttlMs = tonumber(ARGV[5])
local expiresAtMs = ARGV[6]
local codeHash = ARGV[7]
local visitorId = ARGV[8]
local member = ARGV[9]
local trackPwOtp = ARGV[10]
local otpKeyName = ARGV[11]

-- 1. 同一接收目标尚有未消费的活跃验证码冷却期内，禁止重复发码
local unconsumed = redis.call('GET', KEYS[1])
if unconsumed then
  local ts = tonumber(unconsumed)
  if ts and ts > nowMs - cooldownMs and ts <= nowMs then
    return 'RATE_LIMITED'
  end
end

-- 2. 同一用途（登录/换绑/改密）冷却期兜底
local purposeTs = redis.call('GET', KEYS[2])
if purposeTs then
  local ts = tonumber(purposeTs)
  if ts and ts > nowMs - cooldownMs and ts <= nowMs then
    return 'RATE_LIMITED'
  end
end

-- 3. ZSet 滑动窗口限制每小时发码次数，顺带清理窗口外与异常未来时间戳记录
redis.call('ZREMRANGEBYSCORE', KEYS[3], '-inf', tostring(nowMs - hourMs))
redis.call('ZREMRANGEBYSCORE', KEYS[3], '(' .. tostring(nowMs), '+inf')
if redis.call('ZCARD', KEYS[3]) >= hourlyLimit then
  return 'RATE_LIMITED'
end

-- 4. 校验全过后再原子写入冷却键、滑窗集合与验证码 Hash（含 TTL）
redis.call('SET', KEYS[1], tostring(nowMs), 'PX', cooldownMs)
redis.call('SET', KEYS[2], tostring(nowMs), 'PX', cooldownMs)
redis.call('ZADD', KEYS[3], nowMs, member)
redis.call('PEXPIRE', KEYS[3], hourMs)
redis.call('HSET', KEYS[4], 'codeHash', codeHash, 'expiresAtMs', expiresAtMs, 'attempts', '0', 'visitorId', visitorId)
redis.call('PEXPIRE', KEYS[4], ttlMs)

-- 5. 密码重置类验证码额外登记索引 Set，便于改密成功或锁定后批量作废未消费码
if trackPwOtp == '1' and visitorId ~= '' then
  redis.call('SADD', KEYS[5], otpKeyName)
  redis.call('PEXPIRE', KEYS[5], ttlMs)
end

return 'OK'
`

/**
 * 原子校验并消费验证码 Lua 脚本：
 * 在 Redis 单线程内完成过期判定、错误次数锁定、visitorId 绑定检查与哈希比对，
 * 验证通过立即同步 DEL 验证码与未消费冷却键，彻底杜绝并发重放/双花消费。
 */
const VERIFY_CONSUME_OTP_LUA = `
local nowMs = tonumber(ARGV[1])
local maxAttempts = tonumber(ARGV[2])
local expectedCodeHash = ARGV[3]
local expectedVisitorId = ARGV[4]
-- V1.3-4（收口 code-v1.3-3 M-1）：ARGV[5] = 'peek' 时只比对不消费。比对失败照常累计 attempts（防暴力枚举），
-- 比对成功保留 Hash，供调用方先完成「只有持码人才能看到」的业务校验后再以普通模式原子消费
local peekOnly = ARGV[5] == 'peek'

if redis.call('EXISTS', KEYS[1]) == 0 then
  return 'MISSING'
end

local vals = redis.call('HMGET', KEYS[1], 'codeHash', 'expiresAtMs', 'attempts', 'visitorId')
local storedCodeHash = vals[1]
local expiresAtMs = tonumber(vals[2] or '0')
local attempts = tonumber(vals[3] or '0')
local storedVisitorId = vals[4] or ''

-- 时钟过期直接清理 key
if not expiresAtMs or nowMs >= expiresAtMs then
  redis.call('DEL', KEYS[1])
  return 'EXPIRED'
end

-- 累计输错达上限即锁定本次验证码（不删 Hash，直到过期或重置）
if attempts >= maxAttempts then
  return 'LOCKED'
end

-- 若绑定了具体访客（如换绑/改密），必须由同一访客消费
if expectedVisitorId ~= '' and storedVisitorId ~= '' and storedVisitorId ~= expectedVisitorId then
  redis.call('HINCRBY', KEYS[1], 'attempts', 1)
  return 'MISMATCH'
end

if storedCodeHash ~= expectedCodeHash then
  redis.call('HINCRBY', KEYS[1], 'attempts', 1)
  return 'MISMATCH'
end

if peekOnly then
  return 'OK'
end

-- 验证成功：一次性消费，同时解除「未消费冷却锁定」
redis.call('DEL', KEYS[1])
redis.call('DEL', KEYS[2])
return 'OK'
`

/**
 * 精确滑动窗口限流 Lua 脚本（ZSet）：
 * 相比固定窗口计数器可消除窗口边界 2 倍突发流量；
 * score 存毫秒时间戳，member 唯一，支持 check（只读）/ consume（达上限拒写）/ record（只记次）。
 */
const SLIDING_WINDOW_LUA = `
local nowMs = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local mode = ARGV[4]
local member = ARGV[5]

-- 先淘汰窗口边界之前及未来异常时间戳成员，保持 ZCARD 反映真实窗口内计数
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', tostring(nowMs - windowMs))
redis.call('ZREMRANGEBYSCORE', KEYS[1], '(' .. tostring(nowMs), '+inf')
local count = redis.call('ZCARD', KEYS[1])

if mode == 'check' then
  return count
end

if mode == 'consume' then
  if count >= limit then
    return -1
  end
  redis.call('ZADD', KEYS[1], nowMs, member)
  redis.call('PEXPIRE', KEYS[1], windowMs)
  return count + 1
end

redis.call('ZADD', KEYS[1], nowMs, member)
redis.call('PEXPIRE', KEYS[1], windowMs)
return count + 1
`

/**
 * 防三角定位双键去重滑动窗口（docs/data/v1.2-2-signals.md §4）：
 * - 以 HMAC 盲化后的 100m 格子（cellHash）作为 ZSet member，实现同一格反复刷新不重复扣次（去重）、换格探查才计入不同格数；
 * - 必须同时试算「访客键」与「IP 键」加入本次格子后均不超限，才原子双写两键并返回 1；否则零写入返回 0，避免单边失败污染另一边额度。
 */
const ORIGIN_SLIDING_WINDOW_LUA = `
local nowMs = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local visitorLimit = tonumber(ARGV[3])
local ipLimit = tonumber(ARGV[4])
local cellHash = ARGV[5]
local hasIp = ARGV[6] == '1'

local cutoff = tostring(nowMs - windowMs)
local future = '(' .. tostring(nowMs)

-- 1. 试算访客维度的窗口内不同格子数
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', cutoff)
redis.call('ZREMRANGEBYSCORE', KEYS[1], future, '+inf')
local vCount = redis.call('ZCARD', KEYS[1])
local vExists = redis.call('ZSCORE', KEYS[1], cellHash) ~= false
local vNext = vCount + (vExists and 0 or 1)
if vNext > visitorLimit then
  return 0
end

-- 2. 若有客户端 IP，再试算 IP 维度的窗口内不同格子数（防止切号绕过）
if hasIp then
  redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', cutoff)
  redis.call('ZREMRANGEBYSCORE', KEYS[2], future, '+inf')
  local ipCount = redis.call('ZCARD', KEYS[2])
  local ipExists = redis.call('ZSCORE', KEYS[2], cellHash) ~= false
  local ipNext = ipCount + (ipExists and 0 or 1)
  if ipNext > ipLimit then
    return 0
  end
end

-- 3. 两个维度均通过后，原子刷新时间戳并重置窗口 TTL
redis.call('ZADD', KEYS[1], nowMs, cellHash)
redis.call('PEXPIRE', KEYS[1], windowMs)
if hasIp then
  redis.call('ZADD', KEYS[2], nowMs, cellHash)
  redis.call('PEXPIRE', KEYS[2], windowMs)
end
return 1
`

/**
 * R2 推荐曝光去重读取 Lua 脚本（V1.2-4b）：
 * 在读出 24h 已曝光集合前先原子清掉过期及未来异常时间戳成员，保持窗口精确。
 */
const REC_READ_SEEN_LUA = `
local nowMs = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])

redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', tostring(nowMs - windowMs))
redis.call('ZREMRANGEBYSCORE', KEYS[1], '(' .. tostring(nowMs), '+inf')
return redis.call('ZRANGE', KEYS[1], 0, -1, 'WITHSCORES')
`

/**
 * R2 推荐曝光写入 Lua 脚本（V1.2-4b）：
 * 将本页展示的 postId 原子写入 ZSet（score=当前毫秒时间），裁切至最近 maxKeep(500) 条并刷新 24h TTL，
 * 避免单个重度用户 ZSet 无限膨胀。
 */
const REC_MARK_SEEN_LUA = `
local nowMs = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local maxKeep = tonumber(ARGV[3])

redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', tostring(nowMs - windowMs))
redis.call('ZREMRANGEBYSCORE', KEYS[1], '(' .. tostring(nowMs), '+inf')

for i = 4, #ARGV do
  redis.call('ZADD', KEYS[1], nowMs, ARGV[i])
end

local total = redis.call('ZCARD', KEYS[1])
if total > maxKeep then
  redis.call('ZREMRANGEBYRANK', KEYS[1], 0, total - maxKeep - 1)
end

redis.call('PEXPIRE', KEYS[1], windowMs)
return redis.call('ZCARD', KEYS[1])
`

/**
 * 分布式锁原子释放 Lua 脚本（收口 code-v1.4-5 M-2 / code-v1.3-4a L-2）：
 * 仅当 Redis 中当前锁值严格等于本人 CSPRNG 令牌（ARGV[1]）时才执行 DEL，
 * 在单线程内消除「GET 与 DEL 之间因锁超时被另一实例抢占而误删他人新锁」的 TOCTOU 竞态。
 */
const RELEASE_LOCK_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`

export type RedisClient = Redis & {
  gsIssueOtp: (
    unconsumedKey: string,
    purposeCooldownKey: string,
    hourlyZsetKey: string,
    otpHashKey: string,
    pwOtpIdxKey: string,
    nowMs: string,
    cooldownMs: string,
    hourMs: string,
    hourlyLimit: string,
    ttlMs: string,
    expiresAtMs: string,
    codeHash: string,
    visitorId: string,
    member: string,
    trackPwOtp: string,
    otpKeyName: string,
  ) => Promise<string>
  gsVerifyConsumeOtp: (
    otpHashKey: string,
    unconsumedKey: string,
    nowMs: string,
    maxAttempts: string,
    expectedCodeHash: string,
    expectedVisitorId: string,
    mode?: '' | 'peek',
  ) => Promise<string>
  gsSlidingWindow: (
    zsetKey: string,
    nowMs: string,
    windowMs: string,
    limit: string,
    mode: 'check' | 'record' | 'consume',
    member: string,
  ) => Promise<number>
  gsOriginSlidingWindow: (
    visitorZsetKey: string,
    ipZsetKey: string,
    nowMs: string,
    windowMs: string,
    visitorLimit: string,
    ipLimit: string,
    cellHash: string,
    hasIp: '0' | '1',
  ) => Promise<number>
  gsRecReadSeen: (
    seenZsetKey: string,
    nowMs: string,
    windowMs: string,
  ) => Promise<string[]>
  gsRecMarkSeen: (
    seenZsetKey: string,
    nowMs: string,
    windowMs: string,
    maxKeep: string,
    ...postIds: string[]
  ) => Promise<number>
  gsReleaseLock: (lockKey: string, token: string) => Promise<number>
}

export function attachRedisScripts(client: Redis): RedisClient {
  const extended = client as RedisClient
  if (typeof extended.gsIssueOtp !== 'function') {
    extended.defineCommand('gsIssueOtp', {
      numberOfKeys: 5,
      lua: ISSUE_OTP_LUA,
    })
  }
  if (typeof extended.gsVerifyConsumeOtp !== 'function') {
    extended.defineCommand('gsVerifyConsumeOtp', {
      numberOfKeys: 2,
      lua: VERIFY_CONSUME_OTP_LUA,
    })
  }
  if (typeof extended.gsSlidingWindow !== 'function') {
    extended.defineCommand('gsSlidingWindow', {
      numberOfKeys: 1,
      lua: SLIDING_WINDOW_LUA,
    })
  }
  if (typeof extended.gsOriginSlidingWindow !== 'function') {
    extended.defineCommand('gsOriginSlidingWindow', {
      numberOfKeys: 2,
      lua: ORIGIN_SLIDING_WINDOW_LUA,
    })
  }
  if (typeof extended.gsRecReadSeen !== 'function') {
    extended.defineCommand('gsRecReadSeen', {
      numberOfKeys: 1,
      lua: REC_READ_SEEN_LUA,
    })
  }
  if (typeof extended.gsRecMarkSeen !== 'function') {
    extended.defineCommand('gsRecMarkSeen', {
      numberOfKeys: 1,
      lua: REC_MARK_SEEN_LUA,
    })
  }
  if (typeof extended.gsReleaseLock !== 'function') {
    extended.defineCommand('gsReleaseLock', {
      numberOfKeys: 1,
      lua: RELEASE_LOCK_LUA,
    })
  }
  return extended
}

export function createRedisClient(redisUrl: string): RedisClient {
  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
    lazyConnect: false,
  })
  return attachRedisScripts(client)
}
