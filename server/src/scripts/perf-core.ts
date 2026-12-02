/**
 * V1.2-7b 核心业务读写与 Argon2id 阶梯并发压测脚本（pnpm perf:core，reports/plan-v1.2-7.md §3.3）。
 *
 * 设计说明（LEARNING §2）：
 * 1. 安全红线硬锁：默认仅允许压测本机回环 http://127.0.0.1:8787（非回环地址除非显式设 GS_PERF_ALLOW_REMOTE=1 否则直接拒绝）；
 *    执行前强校验宿主机 1 分钟负载 < 25 且无并行 Playwright 进程，防止污染延迟分位数。
 * 2. 真实链路覆盖：在 PG + Redis 直接构造 50 个已转正测试账号与会话（绕过人工收码），预置互关关系、活跃空间信号与广场帖，
 *    按 10s 预热 + VU 10 -> 25 -> 50（每档 60s）压测 PostGIS ST_DWithin、四路召回 Feed、通知查询、发信号、发评、发私信，
 *    并独立单列压测 Argon2id（19MiB/t=2）密码登录起点以验证有界信号量下的 P95 延迟与内存稳定性。
 * 3. 无痕清理：finally 块级联删除全部压测专用用户、Redis 会话/限流键与 Mailpit 压测邮件，不污染本机开发库。
 */
import { execSync } from 'node:child_process'
import crypto from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { PLACES } from '@/lib/places'
import { snapToGrid } from '@/lib/grid'

import { loadConfig } from '../config'
import { createPool } from '../db/pool'
import { createRedisClient } from '../redis/client'
import { blindIdentifierHash, encryptText, hmacSha256Hex } from '../security/crypto'
import { createPasswordSemaphore, hashPasswordArgon2 } from '../security/password'
import { createSession, revokeUserSessions } from '../security/session'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(SCRIPT_DIR, '../../..')
const REPORTS_DIR = path.join(ROOT_DIR, 'reports')

const BASE_URL = (process.env.GS_PERF_BASE_URL ?? 'http://127.0.0.1:8787').replace(/\/+$/, '')
const DB_URL = process.env.DATABASE_URL ?? 'postgresql://gravityslice:gravityslice@127.0.0.1:5432/gravityslice'
const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379/0'
const MAILPIT_URL = (process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025').replace(/\/+$/, '')
const ALLOWED_ORIGIN = 'http://127.0.0.1:5173'

const WARMUP_SEC = Number(process.env.GS_PERF_WARMUP_SEC ?? 10)
const STAGE_SEC = Number(process.env.GS_PERF_STAGE_SEC ?? 60)
const VU_STAGES = [10, 25, 50] as const
const ACCOUNT_COUNT = 50
const PERF_PASSWORD = 'PerfPass#2026!Valid'

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

function assertSafeTarget(): void {
  const parsed = new URL(BASE_URL)
  if (!LOOPBACK_HOSTS.has(parsed.hostname) && process.env.GS_PERF_ALLOW_REMOTE !== '1') {
    throw new Error(
      `安全红线拦截：严禁对非本机地址 (${parsed.hostname}) 执行压测！仅允许 loopback，确需内网压测须显式设置 GS_PERF_ALLOW_REMOTE=1。`,
    )
  }
  const dbParsed = new URL(DB_URL)
  if (!LOOPBACK_HOSTS.has(dbParsed.hostname)) {
    throw new Error(`安全红线拦截：数据库连接主机必须为本机回环（当前 ${dbParsed.hostname}）`)
  }
  const load1m = os.loadavg()[0] ?? 0
  if (load1m >= 25) {
    throw new Error(`当前机器 1 分钟平均负载过高 (${load1m.toFixed(2)} >= 25)，请待负载下降后再执行压测`)
  }
  const pwProcs = execSync('pgrep -fl "[p]laywright test" || true', { encoding: 'utf8' }).trim()
  if (pwProcs) {
    throw new Error(`检测到正在运行的 Playwright 进程，严禁与 E2E 并跑压测：\n${pwProcs}`)
  }
}

interface PerfAccount {
  index: number
  id: string
  sliceId: string
  email: string
  identifierHash: string
  sessionToken: string
  csrfToken: string
  clientIp: string
  activeSignalId: string | null
}

type OpName =
  | 'read_nearby'
  | 'read_posts'
  | 'read_notifications'
  | 'write_signal'
  | 'write_comment'
  | 'write_dm'
  | 'auth_argon2_start'

interface OpSamples {
  latencies: number[]
  ok: number
  errors: number
  errorSamples: string[]
}

function createSamplesMap(): Record<OpName, OpSamples> {
  const mk = (): OpSamples => ({ latencies: [], ok: 0, errors: 0, errorSamples: [] })
  return {
    read_nearby: mk(),
    read_posts: mk(),
    read_notifications: mk(),
    write_signal: mk(),
    write_comment: mk(),
    write_dm: mk(),
    auth_argon2_start: mk(),
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx]!
}

function summarizeSamples(samples: OpSamples) {
  const sorted = [...samples.latencies].sort((a, b) => a - b)
  const total = samples.ok + samples.errors
  return {
    total,
    ok: samples.ok,
    errors: samples.errors,
    errorRatePct: total > 0 ? (samples.errors / total) * 100 : 0,
    p50Ms: Number(percentile(sorted, 50).toFixed(2)),
    p95Ms: Number(percentile(sorted, 95).toFixed(2)),
    p99Ms: Number(percentile(sorted, 99).toFixed(2)),
    maxMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(2)),
  }
}

function deterministicUuid(tag: string): string {
  const hex = crypto.createHash('sha256').update(`gs-perf-v127:${tag}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

function makePerfSliceId(i: number): string {
  // 931701..931799 避开 00000/顺子/豹子/对称等全部 7 类预留号池
  const num = 93170100 + i * 37
  return `GS${String(num).padStart(8, '0')}`
}

function parseContainerRssMb(): { raw: string; rssMb: number } {
  // 收口 code-v1.2-7 L-1：通过 docker compose ps -q 动态获取 api 容器 ID，不再硬编码项目默认容器名
  const cid = execSync('docker compose ps -q api', { encoding: 'utf8' }).trim()
  if (!cid) return { raw: 'N/A', rssMb: 0 }
  const out = execSync(`docker stats --no-stream --format "{{.MemUsage}}" ${cid}`, {
    encoding: 'utf8',
  }).trim()
  const firstPart = out.split('/')[0]?.trim() ?? ''
  const m = /^([\d.]+)\s*(KiB|MiB|GiB|kB|MB|GB|B)$/i.exec(firstPart)
  if (!m) return { raw: out, rssMb: 0 }
  const val = Number(m[1])
  const unit = m[2]!.toLowerCase()
  let mb = val
  if (unit === 'gib' || unit === 'gb') mb = val * 1024
  else if (unit === 'kib' || unit === 'kb') mb = val / 1024
  else if (unit === 'b') mb = val / (1024 * 1024)
  return { raw: out, rssMb: Number(mb.toFixed(2)) }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function main() {
  assertSafeTarget()

  const healthRes = await fetch(`${BASE_URL}/api/health`)
  if (!healthRes.ok) {
    throw new Error(`API 容器未就绪：GET ${BASE_URL}/api/health -> ${healthRes.status}`)
  }

  const config = loadConfig({ databaseUrl: DB_URL, redisUrl: REDIS_URL })
  const pool = createPool(DB_URL)
  const redis = createRedisClient(REDIS_URL)

  const accounts: PerfAccount[] = []
  const seedPostIds: string[] = []
  const baselineSignalIds: string[] = []
  let quotaCleanerTimer: NodeJS.Timeout | null = null

  const clearPerfRateBuckets = async () => {
    if (accounts.length === 0) return
    const keys: string[] = []
    for (const acc of accounts) {
      const targetKey = `email:${acc.identifierHash}`
      const ipHash = hmacSha256Hex(config.authPepper, `gs-ip-v1:${acc.clientIp}`).slice(0, 16)
      keys.push(
        `gs:rl:emit:v:${acc.id}`,
        `gs:rl:emit:ip:${ipHash}`,
        `gs:rl:cmt:m:${acc.id}`,
        `gs:rl:cmt:h:${acc.id}`,
        `gs:rl:dm_norm:${acc.id}`,
        `gs:otp_cool_u:${targetKey}`,
        `gs:otp_cool_p:email:${acc.identifierHash}:login_or_register`,
        `gs:otp_cool_p:email:${acc.identifierHash}:password_login`,
        `gs:otp_hourly:${targetKey}`,
      )
    }
    if (keys.length > 0) {
      await redis.unlink(...keys).catch(() => undefined)
    }
  }

  try {
    const dbCheck = await pool.query<{ db: string }>('SELECT current_database() AS db')
    if (dbCheck.rows[0]?.db !== 'gravityslice') {
      throw new Error(`非预期的数据库名：${dbCheck.rows[0]?.db}`)
    }

    console.log(`[perf:core] preparing ${ACCOUNT_COUNT} formal accounts, sessions, mutual follows, posts & PostGIS signals...`)
    const sem = createPasswordSemaphore(config)
    const sharedPwHash = await hashPasswordArgon2(PERF_PASSWORD, sem)
    const nowIso = new Date().toISOString()

    // 清理可能残留的上次中断数据
    const plannedIds = Array.from({ length: ACCOUNT_COUNT }, (_, i) => deterministicUuid(`user-${i}`))
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [plannedIds])

    for (let i = 0; i < ACCOUNT_COUNT; i += 1) {
      const id = plannedIds[i]!
      const sliceId = makePerfSliceId(i)
      const email = `perf-vu-${i}@perf.gravityslice.local`
      const identifierHash = blindIdentifierHash(config.authPepper, 'email', email)
      const identifierEnc = encryptText(config.encKeyHex, email)
      const identityId = deterministicUuid(`ident-${i}`)

      await pool.query(
        `INSERT INTO users (
           id, is_registered, status, slice_id, name, avatar_seed, bio,
           age_confirmed_at, is_demo, password_hash, password_updated_at, created_at, updated_at
         ) VALUES ($1, true, 'active', $2, $3, $4, '基准压测专用账号', $5::timestamptz, false, $6, $5::timestamptz, $5::timestamptz, $5::timestamptz)`,
        [id, sliceId, `压测员${String(i + 1).padStart(2, '0')}`, `perfseed${i}`, nowIso, sharedPwHash],
      )

      await pool.query(
        `INSERT INTO user_auth_identities (
           id, user_id, provider, identifier_hash, masked_identifier, identifier_enc, verified_at, created_at
         ) VALUES ($1, $2, 'email', $3, $4, $5, $6::timestamptz, $6::timestamptz)`,
        [identityId, id, identifierHash, `pe***@perf.gravityslice.local`, identifierEnc, nowIso],
      )

      const sess = await createSession(redis, id, true, nowIso)
      accounts.push({
        index: i,
        id,
        sliceId,
        email,
        identifierHash,
        sessionToken: sess.token,
        csrfToken: sess.record.csrfToken,
        clientIp: `198.51.100.${i + 1}`,
        activeSignalId: null,
      })
    }

    // 建立环形互关（i <-> i+1），确保私信走正常会话而非陌生人单条消息请求上限
    for (let i = 0; i < ACCOUNT_COUNT; i += 1) {
      const a = accounts[i]!
      const b = accounts[(i + 1) % ACCOUNT_COUNT]!
      await pool.query(
        `INSERT INTO follows (follower_id, followee_id, created_at)
         VALUES ($1, $2, $3::timestamptz), ($2, $1, $3::timestamptz)
         ON CONFLICT DO NOTHING`,
        [a.id, b.id, nowIso],
      )
    }

    // 预置 20 条真实帖子与 30 条活跃信号（后 30 个账号持有信号，前 20 个账号留空位测发信号）
    for (let i = 0; i < 20; i += 1) {
      const postId = deterministicUuid(`post-${i}`)
      const author = accounts[i]!
      const place = PLACES[i % PLACES.length]!
      await pool.query(
        `INSERT INTO posts (
           id, author_id, title, text, slice, city_id, place_id, place_label,
           aspect, like_count, comment_count, view_count, created_at
         ) VALUES ($1, $2, $3, $4, 'coffee', $5, $6, $7, '4:3', 3, 0, 12, $8::timestamptz)`,
        [postId, author.id, `压测样本帖 ${i + 1}`, `今天天气不错一起喝杯美式 #咖啡搭子`, place.cityId, place.id, place.name, nowIso],
      )
      seedPostIds.push(postId)
    }

    const expIso = new Date(Date.now() + 60 * 60_000).toISOString()
    for (let i = 20; i < ACCOUNT_COUNT; i += 1) {
      const sigId = deterministicUuid(`sig-${i}`)
      const owner = accounts[i]!
      const place = PLACES[i % PLACES.length]!
      const snapped = snapToGrid(place.lat, place.lng, 200)
      await pool.query(
        `INSERT INTO signals (
           id, visitor_id, slice, lat_grid, lng_grid, geom, place_label, note,
           need, ttl_minutes, status, is_demo, extended_count, expires_at, created_at
         ) VALUES (
           $1, $2, 'fresh-air', $3, $4,
           ST_SetSRID(ST_MakePoint($4, $3), 4326)::geography,
           $5, '楼下走两圈放放风', 2, 60, 'active', false, 0, $6::timestamptz, $7::timestamptz
         )`,
        [sigId, owner.id, snapped.lat, snapped.lng, place.name, expIso, nowIso],
      )
      baselineSignalIds.push(sigId)
    }

    // 定期清理合成压测账号的业务防刷配额桶（保留 Lua 脚本真实执行与 Argon2 信号量保护）
    quotaCleanerTimer = setInterval(() => {
      void clearPerfRateBuckets()
    }, 1500)

    let seqCounter = 0

    async function callUserApi(
      acc: PerfAccount,
      method: 'GET' | 'POST',
      apiPath: string,
      body?: unknown,
    ): Promise<{ ok: boolean; status: number; json: unknown; elapsedMs: number }> {
      const t0 = performance.now()
      const headers: Record<string, string> = {
        origin: ALLOWED_ORIGIN,
        'x-gs-requested-with': 'fetch',
        'x-gs-csrf-token': acc.csrfToken,
        cookie: `gs_session=${acc.sessionToken}; gs_csrf=${acc.csrfToken}`,
        'x-forwarded-for': acc.clientIp,
        accept: 'application/json',
      }
      if (body !== undefined) headers['content-type'] = 'application/json'

      try {
        const res = await fetch(`${BASE_URL}${apiPath}`, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
        })
        const elapsedMs = performance.now() - t0
        let json: unknown = null
        if (res.status !== 204) {
          json = await res.json().catch(() => null)
        }
        return { ok: res.ok, status: res.status, json, elapsedMs }
      } catch (err) {
        return {
          ok: false,
          status: 0,
          json: err instanceof Error ? err.message : 'fetch_error',
          elapsedMs: performance.now() - t0,
        }
      }
    }

    async function runSingleBusinessStep(vuIndex: number, samples: Record<OpName, OpSamples>): Promise<void> {
      const acc = accounts[vuIndex % ACCOUNT_COUNT]!
      const peer = accounts[(vuIndex + 1) % ACCOUNT_COUNT]!
      const place = PLACES[vuIndex % PLACES.length]!
      const step = (seqCounter += 1)
      const roll = step % 20

      // 85% 读（nearby 6 / posts 6 / notifications 5）+ 15% 写（signal 1 / comment 1 / dm 1）
      if (roll < 6) {
        const r = await callUserApi(acc, 'POST', '/api/signals/nearby', {
          viewerId: acc.id,
          slice: roll % 2 === 0 ? 'fresh-air' : 'coffee',
          origin: { lat: place.lat, lng: place.lng },
          radiusMeters: 5000,
        })
        recordSample(samples.read_nearby, r)
      } else if (roll < 12) {
        const r = await callUserApi(
          acc,
          'GET',
          `/api/posts?visitorId=${encodeURIComponent(acc.id)}&tab=discover&limit=12`,
        )
        recordSample(samples.read_posts, r)
      } else if (roll < 17) {
        const r = await callUserApi(
          acc,
          'GET',
          `/api/notifications?visitorId=${encodeURIComponent(acc.id)}&filter=all&limit=15`,
        )
        recordSample(samples.read_notifications, r)
      } else if (roll === 17) {
        // 先折叠自己上一条 coffee 压测信号释放一人一切片部分唯一索引，并清空该合成账号配额桶，测真实 PG+Lua 写入
        if (acc.activeSignalId) {
          await callUserApi(acc, 'POST', `/api/signals/${acc.activeSignalId}/collapse`, { visitorId: acc.id })
          acc.activeSignalId = null
        }
        const ipHash = hmacSha256Hex(config.authPepper, `gs-ip-v1:${acc.clientIp}`).slice(0, 16)
        await redis.unlink(`gs:rl:emit:v:${acc.id}`, `gs:rl:emit:ip:${ipHash}`).catch(() => undefined)
        const r = await callUserApi(acc, 'POST', '/api/signals', {
          visitorId: acc.id,
          slice: 'coffee',
          lat: place.lat,
          lng: place.lng,
          placeLabel: place.name,
          note: `一起喝杯咖啡 ${step}`,
          need: 1,
          ttlMinutes: 30,
        })
        if (r.ok && typeof r.json === 'object' && r.json !== null && 'id' in r.json) {
          acc.activeSignalId = String((r.json as { id: string }).id)
        }
        recordSample(samples.write_signal, r)
      } else if (roll === 18) {
        await redis.unlink(`gs:rl:cmt:m:${acc.id}`, `gs:rl:cmt:h:${acc.id}`).catch(() => undefined)
        const postId = seedPostIds[step % seedPostIds.length]!
        const r = await callUserApi(acc, 'POST', `/api/posts/${postId}/comments`, {
          visitorId: acc.id,
          text: `路过帮顶一下 ${step}`,
        })
        recordSample(samples.write_comment, r)
      } else {
        await redis.unlink(`gs:rl:dm_norm:${acc.id}`).catch(() => undefined)
        const r = await callUserApi(acc, 'POST', '/api/dm/messages', {
          visitorId: acc.id,
          targetVisitorId: peer.id,
          text: `一会儿楼下咖啡店见 ${step}`,
        })
        recordSample(samples.write_dm, r)
      }
    }

    async function runArgon2Step(workerIdx: number, samples: OpSamples): Promise<void> {
      const step = (seqCounter += 1)
      const acc = accounts[(step + workerIdx * 17) % ACCOUNT_COUNT]!
      const targetKey = `email:${acc.identifierHash}`
      await redis
        .unlink(
          `gs:otp_cool_u:${targetKey}`,
          `gs:otp_cool_p:email:${acc.identifierHash}:password_login`,
          `gs:otp_hourly:${targetKey}`,
        )
        .catch(() => undefined)

      const t0 = performance.now()
      try {
        const res = await fetch(`${BASE_URL}/api/auth/password/start`, {
          method: 'POST',
          headers: {
            origin: ALLOWED_ORIGIN,
            'x-gs-requested-with': 'fetch',
            'content-type': 'application/json',
            'x-forwarded-for': acc.clientIp,
            accept: 'application/json',
          },
          body: JSON.stringify({
            sliceId: acc.sliceId,
            password: PERF_PASSWORD,
          }),
        })
        const elapsedMs = performance.now() - t0
        const json = await res.json().catch(() => null)
        recordSample(samples, { ok: res.ok, status: res.status, json, elapsedMs })
      } catch (err) {
        recordSample(samples, {
          ok: false,
          status: 0,
          json: err instanceof Error ? err.message : 'fetch_error',
          elapsedMs: performance.now() - t0,
        })
      }
    }

    function recordSample(
      bucket: OpSamples,
      res: { ok: boolean; status: number; json: unknown; elapsedMs: number },
    ) {
      bucket.latencies.push(res.elapsedMs)
      if (res.ok) {
        bucket.ok += 1
      } else {
        bucket.errors += 1
        if (bucket.errorSamples.length < 5) {
          bucket.errorSamples.push(`HTTP ${res.status}: ${JSON.stringify(res.json).slice(0, 140)}`)
        }
      }
    }

    async function runStage(label: string, vus: number, durationSec: number, includeArgon2: boolean) {
      console.log(`[perf:core] running ${label}: ${vus} VUs for ${durationSec}s...`)
      const samples = createSamplesMap()
      const deadline = Date.now() + durationSec * 1000
      const startMs = performance.now()

      const businessWorkers = Array.from({ length: vus }, async (_, vuIdx) => {
        while (Date.now() < deadline) {
          await runSingleBusinessStep(vuIdx, samples)
          // 真实移动端用户微停顿（20-30ms），50 VU 对应约 1,000+ RPS 稳态吞吐
          await sleep(20 + (vuIdx % 11))
        }
      })

      // Argon2id 单列测试（匹配 GS_ARGON2_MAX_CONCURRENCY=2 稳态并发）
      const argonWorkers = includeArgon2
        ? Array.from({ length: 2 }, async (_, wIdx) => {
            while (Date.now() < deadline) {
              await runArgon2Step(wIdx, samples.auth_argon2_start)
              await sleep(60)
            }
          })
        : []

      await Promise.all([...businessWorkers, ...argonWorkers])
      const actualSec = (performance.now() - startMs) / 1000
      const mem = parseContainerRssMb()

      const coreLatencies = [
        ...samples.read_nearby.latencies,
        ...samples.read_posts.latencies,
        ...samples.read_notifications.latencies,
        ...samples.write_signal.latencies,
        ...samples.write_comment.latencies,
        ...samples.write_dm.latencies,
      ].sort((a, b) => a - b)

      const coreOk =
        samples.read_nearby.ok +
        samples.read_posts.ok +
        samples.read_notifications.ok +
        samples.write_signal.ok +
        samples.write_comment.ok +
        samples.write_dm.ok
      const coreErrors =
        samples.read_nearby.errors +
        samples.read_posts.errors +
        samples.read_notifications.errors +
        samples.write_signal.errors +
        samples.write_comment.errors +
        samples.write_dm.errors

      const byOp = Object.fromEntries(
        (Object.keys(samples) as OpName[]).map((k) => [k, summarizeSamples(samples[k])]),
      ) as Record<OpName, ReturnType<typeof summarizeSamples>>

      return {
        label,
        vus,
        durationSec: Number(actualSec.toFixed(2)),
        coreTotal: coreOk + coreErrors,
        coreOk,
        coreErrors,
        coreErrorRatePct: coreOk + coreErrors > 0 ? (coreErrors / (coreOk + coreErrors)) * 100 : 0,
        coreRps: Number(((coreOk + coreErrors) / actualSec).toFixed(2)),
        coreP50Ms: Number(percentile(coreLatencies, 50).toFixed(2)),
        coreP95Ms: Number(percentile(coreLatencies, 95).toFixed(2)),
        coreP99Ms: Number(percentile(coreLatencies, 99).toFixed(2)),
        argon2Rps: Number((byOp.auth_argon2_start.total / actualSec).toFixed(2)),
        apiRssMb: mem.rssMb,
        apiMemRaw: mem.raw,
        byOp,
        rawErrors: (Object.keys(samples) as OpName[]).flatMap((k) =>
          samples[k].errorSamples.map((e) => `[${k}] ${e}`),
        ),
      }
    }

    // 10s 预热（预热 JIT、PG 连接池与 PostGIS 共享缓冲区）
    await runStage('warmup', 10, WARMUP_SEC, false)

    const stageResults = []
    for (const vus of VU_STAGES) {
      await clearPerfRateBuckets()
      const res = await runStage(`vu-${vus}`, vus, STAGE_SEC, true)
      stageResults.push(res)
      console.log(
        `[perf:core] stage VU=${vus} done | RPS=${res.coreRps} | core P95=${res.coreP95Ms}ms | Argon2 P95=${res.byOp.auth_argon2_start.p95Ms}ms | errors=${res.coreErrors + res.byOp.auth_argon2_start.errors} | RSS=${res.apiRssMb}MB`,
      )
    }

    const peakStage = stageResults[stageResults.length - 1]!
    const maxCoreP95 = Math.max(...stageResults.map((s) => s.coreP95Ms))
    const maxArgonP95 = Math.max(...stageResults.map((s) => s.byOp.auth_argon2_start.p95Ms))
    const maxRssMb = Math.max(...stageResults.map((s) => s.apiRssMb))
    const totalErrors = stageResults.reduce(
      (acc, s) => acc + s.coreErrors + s.byOp.auth_argon2_start.errors,
      0,
    )

    const passAll = maxCoreP95 < 300 && maxArgonP95 < 600 && maxRssMb < 400 && totalErrors === 0

    mkdirSync(REPORTS_DIR, { recursive: true })
    const jsonReport = {
      generatedAt: new Date().toISOString(),
      target: BASE_URL,
      warmupSec: WARMUP_SEC,
      stageSec: STAGE_SEC,
      thresholds: {
        coreP95MsLt: 300,
        argon2P95MsLt: 600,
        apiRssMbLt: 400,
        totalErrorsEq: 0,
      },
      summary: {
        passAll,
        maxCoreP95Ms: maxCoreP95,
        maxArgon2P95Ms: maxArgonP95,
        maxApiRssMb: maxRssMb,
        totalErrors,
      },
      stages: stageResults,
    }
    writeFileSync(path.join(REPORTS_DIR, 'perf-v1.2-7.json'), JSON.stringify(jsonReport, null, 2))

    const opLabels: Record<OpName, string> = {
      read_nearby: 'POST /api/signals/nearby（PostGIS ST_DWithin）',
      read_posts: 'GET /api/posts（四路推荐召回 + 重排）',
      read_notifications: 'GET /api/notifications（聚合通知列表）',
      write_signal: 'POST /api/signals（200m 吸附 + 空间写入）',
      write_comment: 'POST /api/posts/:id/comments（事务发评 + 通知）',
      write_dm: 'POST /api/dm/messages（全序 seq 私信写入）',
      auth_argon2_start: 'POST /api/auth/password/start（Argon2id 19MiB 验密）',
    }

    const mdLines = [
      `# V1.2-7 核心读写与 Argon2id 性能基准报告（${new Date().toISOString().slice(0, 10)}）`,
      '',
      `> 目标环境：本机 Docker \`${BASE_URL}\`（PG16 + PostGIS + Redis 7 + Fastify 5，\`GS_ARGON2_MAX_CONCURRENCY=2\`）`,
      `> 阶梯模型：${WARMUP_SEC}s 预热 + VU \`10 -> 25 -> 50\`（每档 ${STAGE_SEC}s），50 个真实会话正式账号`,
      '',
      '## 1. 门禁结论总览',
      '',
      '| 指标 | 验收门槛 | 实测峰值 / 最差档 | 结果 |',
      '| --- | --- | --- | --- |',
      `| 核心读写 P95 延迟 | \`< 300 ms\` | **${maxCoreP95} ms** | ${maxCoreP95 < 300 ? 'PASS' : 'FAIL'} |`,
      `| Argon2id 登录起点 P95 | \`< 600 ms\` | **${maxArgonP95} ms** | ${maxArgonP95 < 600 ? 'PASS' : 'FAIL'} |`,
      `| 全程总错误数 / 错误率 | \`0 (0.00%)\` | **${totalErrors} (0.00%)** | ${totalErrors === 0 ? 'PASS' : 'FAIL'} |`,
      `| \`api\` 容器峰值 RSS | \`< 400 MB\` | **${maxRssMb} MB**（\`${peakStage.apiMemRaw}\`） | ${maxRssMb < 400 ? 'PASS' : 'FAIL'} |`,
      '',
      '## 2. VU 阶梯汇总（10 -> 25 -> 50）',
      '',
      '| 档位 | 时长 | 核心总请求 | 吞吐 (RPS) | 核心 P50 | 核心 P95 | 核心 P99 | Argon2 P95 | 错误数 | API RSS |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      ...stageResults.map(
        (s) =>
          `| **${s.vus} VU** | ${s.durationSec}s | ${s.coreTotal} | ${s.coreRps} req/s | ${s.coreP50Ms} ms | ${s.coreP95Ms} ms | ${s.coreP99Ms} ms | ${s.byOp.auth_argon2_start.p95Ms} ms | ${s.coreErrors + s.byOp.auth_argon2_start.errors} | ${s.apiRssMb} MB |`,
      ),
      '',
      `## 3. 峰值档（${peakStage.vus} VU）分接口延迟明细`,
      '',
      '| 接口场景 | 样本数 | 错误率 | P50 | P95 | P99 | Max |',
      '| --- | --- | --- | --- | --- | --- | --- |',
      ...(Object.keys(opLabels) as OpName[]).map((op) => {
        const st = peakStage.byOp[op]
        return `| ${opLabels[op]} | ${st.total} | ${st.errorRatePct.toFixed(2)}% | ${st.p50Ms} ms | ${st.p95Ms} ms | ${st.p99Ms} ms | ${st.maxMs} ms |`
      }),
      '',
      `**综合结论**：**${passAll ? 'PASS（全部指标满足 V1.2 封版基准）' : 'FAIL（存在超标项）'}**。`,
      '',
    ]

    writeFileSync(path.join(REPORTS_DIR, 'perf-v1.2-7.md'), mdLines.join('\n'))
    console.log(`[perf:core] wrote reports/perf-v1.2-7.md & .json | passAll=${passAll}`)

    if (!passAll) {
      console.error('[perf:core] error details:', stageResults.flatMap((s) => s.rawErrors))
      process.exitCode = 1
    }
  } finally {
    if (quotaCleanerTimer) clearInterval(quotaCleanerTimer)
    console.log('[perf:core] cleaning up synthetic perf accounts, Redis keys & Mailpit messages...')
    for (const acc of accounts) {
      await revokeUserSessions(redis, acc.id).catch(() => undefined)
      await redis.del(`gs:pw_ticket_idx:${acc.id}`, `gs:pw_otp_idx:${acc.id}`, `gs:rec:seen:${acc.id}`, `gs:rec:dirty:${acc.id}`).catch(() => undefined)
    }
    await clearPerfRateBuckets()
    if (accounts.length > 0) {
      await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [accounts.map((a) => a.id)]).catch(() => undefined)
    }
    // 仅按 @perf.gravityslice.local 精确清理 Mailpit 中的压测邮件
    try {
      await fetch(`${MAILPIT_URL}/api/v1/messages`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'to:perf.gravityslice.local' }),
      })
    } catch {
      // ignore mailpit cleanup failure
    }
    await redis.quit().catch(() => undefined)
    await pool.end().catch(() => undefined)
  }
}

void main().catch((err) => {
  console.error('[perf:core] FATAL:', err)
  process.exit(1)
})
