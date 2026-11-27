import Redis from 'ioredis'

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

local unconsumed = redis.call('GET', KEYS[1])
if unconsumed then
  local ts = tonumber(unconsumed)
  if ts and ts > nowMs - cooldownMs and ts <= nowMs then
    return 'RATE_LIMITED'
  end
end

local purposeTs = redis.call('GET', KEYS[2])
if purposeTs then
  local ts = tonumber(purposeTs)
  if ts and ts > nowMs - cooldownMs and ts <= nowMs then
    return 'RATE_LIMITED'
  end
end

redis.call('ZREMRANGEBYSCORE', KEYS[3], '-inf', tostring(nowMs - hourMs))
redis.call('ZREMRANGEBYSCORE', KEYS[3], '(' .. tostring(nowMs), '+inf')
if redis.call('ZCARD', KEYS[3]) >= hourlyLimit then
  return 'RATE_LIMITED'
end

redis.call('SET', KEYS[1], tostring(nowMs), 'PX', cooldownMs)
redis.call('SET', KEYS[2], tostring(nowMs), 'PX', cooldownMs)
redis.call('ZADD', KEYS[3], nowMs, member)
redis.call('PEXPIRE', KEYS[3], hourMs)
redis.call('HSET', KEYS[4], 'codeHash', codeHash, 'expiresAtMs', expiresAtMs, 'attempts', '0', 'visitorId', visitorId)
redis.call('PEXPIRE', KEYS[4], ttlMs)

if trackPwOtp == '1' and visitorId ~= '' then
  redis.call('SADD', KEYS[5], otpKeyName)
  redis.call('PEXPIRE', KEYS[5], ttlMs)
end

return 'OK'
`

const VERIFY_CONSUME_OTP_LUA = `
local nowMs = tonumber(ARGV[1])
local maxAttempts = tonumber(ARGV[2])
local expectedCodeHash = ARGV[3]
local expectedVisitorId = ARGV[4]

if redis.call('EXISTS', KEYS[1]) == 0 then
  return 'MISSING'
end

local vals = redis.call('HMGET', KEYS[1], 'codeHash', 'expiresAtMs', 'attempts', 'visitorId')
local storedCodeHash = vals[1]
local expiresAtMs = tonumber(vals[2] or '0')
local attempts = tonumber(vals[3] or '0')
local storedVisitorId = vals[4] or ''

if not expiresAtMs or nowMs >= expiresAtMs then
  redis.call('DEL', KEYS[1])
  return 'EXPIRED'
end

if attempts >= maxAttempts then
  return 'LOCKED'
end

if expectedVisitorId ~= '' and storedVisitorId ~= '' and storedVisitorId ~= expectedVisitorId then
  redis.call('HINCRBY', KEYS[1], 'attempts', 1)
  return 'MISMATCH'
end

if storedCodeHash ~= expectedCodeHash then
  redis.call('HINCRBY', KEYS[1], 'attempts', 1)
  return 'MISMATCH'
end

redis.call('DEL', KEYS[1])
redis.call('DEL', KEYS[2])
return 'OK'
`

const SLIDING_WINDOW_LUA = `
local nowMs = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local mode = ARGV[4]
local member = ARGV[5]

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
 * 仅当访客键与（非空）IP 键加本次格子后均不超限时才同时写入两键并返回 1；否则零写入返回 0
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

redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', cutoff)
redis.call('ZREMRANGEBYSCORE', KEYS[1], future, '+inf')
local vCount = redis.call('ZCARD', KEYS[1])
local vExists = redis.call('ZSCORE', KEYS[1], cellHash) ~= false
local vNext = vCount + (vExists and 0 or 1)
if vNext > visitorLimit then
  return 0
end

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

redis.call('ZADD', KEYS[1], nowMs, cellHash)
redis.call('PEXPIRE', KEYS[1], windowMs)
if hasIp then
  redis.call('ZADD', KEYS[2], nowMs, cellHash)
  redis.call('PEXPIRE', KEYS[2], windowMs)
end
return 1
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
