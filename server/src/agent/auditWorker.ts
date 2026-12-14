/**
 * V-AgentReviewer Redis Streams 消费组 Worker、心跳与 5 分钟兜底扫描（Stage 2 Step 5）。
 *
 * 真相源：
 *  - `/Users/zy/Personal/aegis-reviewer/docs/HOST-INTEGRATION.md` §4–§5
 *  - `/Users/zy/Personal/aegis-reviewer/examples/host-minimal/auditWorker.ts`
 *  - `/Users/zy/Personal/aegis-reviewer/docs/data/v-agent-reviewer.md` §7.3–§7.4
 *
 * 核心设计说明（docs/LEARNING.md §2）：
 * 1. 双 Redis 连接隔离与优雅停机：
 *    - `XREADGROUP BLOCK` 独占独立的阻塞连接 `readerRedis`，`XACK` / `XADD` / `XPENDING` / 心跳 / 锁释放走非阻塞
 *      命令连接 `redis`，防止长阻塞拉取卡住主 HTTP 请求，且停机时断开 `readerRedis` 立即唤醒阻塞读，
 *      不中断正在收尾的 `XACK` / `XADD`；
 * 2. 消费者动作表与 At-Least-Once 顺序（HOST-INTEGRATION §4.2）：
 *    - `done` / `waiting_human` / `dead_letter` / `not_runnable` → `XACK`；
 *    - `retry` → **先 `XADD` 后 `XACK`**，确保极端崩溃下宁可多投一次（`GraphRuntime.drive` 幂等返回 `not_runnable`）
 *      也不丢失重试；
 *    - `unregistered` → 通过 `XPENDING <stream> <group> <id> <id> 1` 读取权威投递次数 `times_delivered`：
 *      `< 3` 时不 `XACK`（留给 PEL 由支持新版本的 worker 认领），达到 `UNREGISTERED_MAX_DELIVERIES=3` 后 `XACK`
 *      防止回滚发版全员不认识时 PEL 无界膨胀（PG 行保持 `queued` 且 `attempts` 不增，上线新版本后由兜底扫描重投）；
 *    - `abandoned` / `lease_lost` → 严禁 `XACK`，留待 `XAUTOCLAIM min-idle >= leaseMs` 在租约过期后接管重投；
 * 3. 背压并发上限（HOST-INTEGRATION §4.3）：
 *    - 消费并发硬上限 `<= 2 * GS_AGENT_JEV_CONCURRENCY`，每次 `XREADGROUP` / `XAUTOCLAIM` 仅按空闲槽位 `slots` 拉取，
 *      避免大量消息在进程内存排队吃干 90 s 墙钟预算；
 * 4. 告警分级与节流（HOST-INTEGRATION §4.2）：
 *    - `unregistered` 按 `(graph, graphVersion)` 每 5 分钟节流聚合一条并附带上一窗口压下次数；
 *    - `dead_letter_failed` 逐条即时告警（只含 `runId` 与安全错误类名 `host:*`/`store:*`，严禁含正文/SQL）；
 * 5. 心跳与 5 分钟兜底扫描（契约 §7.3–§7.4）：
 *    - 启动校验（`assertResumable()`）与建消费组后，每 30 s 写 `${prefix}:heartbeat`（JSON 含 `ts` 与实际 `mode`），
 *      并 `SET ${prefix}:enabled_since <nowIso> NX` 锚定开启时间边界（重启不前移）；
 *    - 每 5 分钟在 Redis 分布式锁（`SET NX PX` + Lua 原子 `gsReleaseLock`）保护下执行双路扫描：
 *      ① 未审公开内容（帖子/评论/活跃信号，**显式包含 `auto_hidden = true`**，按 `contentVersion` 检查无终态运行）；
 *      ② `listReclaimableWithVersions()` 租约过期/未认领运行（兜住已隐藏未出卡、`dead_letter_failed`、`abandoned`）；
 *      两条扫描均经 `partitionReclaimable` 按 `runtime.registered()` 分拣，跳过未注册版本不 `XADD` 并按版本汇总告警。
 */
import crypto from 'node:crypto'
import { hostname } from 'node:os'
import type { FastifyBaseLogger } from 'fastify'
import Redis from 'ioredis'
import type { Pool } from 'pg'
import {
  AUDIT_GRAPH,
  AUDIT_GRAPH_VERSION,
  type DriveResult,
  type EffectiveMode,
  type GraphRuntime,
  type RunEvent,
} from 'aegis-reviewer'

import type { ServerConfig } from '../config'
import type { RedisClient } from '../redis/client'
import {
  AGENT_AUDIT_GROUP,
  agentAuditStreamKey,
  createAuditEnqueuer,
  type AuditEnqueuer,
} from './auditEnqueue'
import {
  agentEnvFromConfig,
  createAgentRuntime,
  type AgentHosts,
  type AgentRuntimeBundle,
  type CreateAgentRuntimeOptions,
} from './bootstrap'
import { agentEnabledSinceKey, agentHeartbeatKey } from './covering'
import type { PgRunStore, PgTx } from './pgRunStore'

export const UNREGISTERED_MAX_DELIVERIES = 3
export const DEFAULT_LEASE_MS = 60_000
export const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000
export const DEFAULT_SWEEP_INTERVAL_MS = 5 * 60_000
export const DEFAULT_ALERT_WINDOW_MS = 5 * 60_000
export const DEFAULT_READ_BLOCK_MS = 2_000
export const DEFAULT_SWEEP_LOCK_MS = 60_000
export const DEFAULT_SWEEP_BATCH_LIMIT = 200

export type ConsumerAction = { ack: boolean; requeue: boolean }

/**
 * `drive` 结果 → Redis Streams 消费者动作表（HOST-INTEGRATION §4.2、契约 §7.3）。
 * `deliveries` 为消息的累计投递次数（首次为 1）。
 */
export function consumerAction(r: DriveResult, deliveries = 1): ConsumerAction {
  switch (r) {
    case 'done':
    case 'waiting_human':
    case 'dead_letter':
    case 'not_runnable':
      return { ack: true, requeue: false }
    case 'retry':
      return { ack: true, requeue: true }
    case 'unregistered':
      return { ack: deliveries >= UNREGISTERED_MAX_DELIVERIES, requeue: false }
    case 'abandoned':
    case 'lease_lost':
      return { ack: false, requeue: false }
  }
}

/** 必须告警的运行时事件（HOST-INTEGRATION §4.2） */
export const ALERT_EVENTS: ReadonlySet<RunEvent['status']> = new Set(['unregistered', 'dead_letter_failed'])

/**
 * 告警节流器（HOST-INTEGRATION §4.2）：
 * - `unregistered` 按 `(graph, graphVersion)` 在时间窗（默认 5 分钟）内聚合为一条，下一窗口附带压下次数；
 * - `dead_letter_failed` 逐条即时返回，不节流。
 */
export function alertThrottle(windowMs = DEFAULT_ALERT_WINDOW_MS, now: () => number = Date.now) {
  const seen = new Map<string, { at: number; suppressed: number }>()
  return (e: RunEvent): string | undefined => {
    if (!ALERT_EVENTS.has(e.status)) return undefined
    if (e.status !== 'unregistered') {
      return `dead_letter_failed run=${e.runId}${e.error ? ` error=${e.error}` : ''}`
    }
    const key = `${e.graph ?? '?'}@${e.graphVersion ?? '?'}`
    const t = now()
    const last = seen.get(key)
    if (last && t >= last.at && t - last.at < windowMs) {
      last.suppressed += 1
      return undefined
    }
    seen.set(key, { at: t, suppressed: 0 })
    return `unregistered version=${key} run=${e.runId}${last?.suppressed ? ` 上个窗口另有 ${last.suppressed} 次` : ''}`
  }
}

/**
 * 兜底扫描按已注册图版本分拣（HOST-INTEGRATION §4.2）：
 * 仅重投本进程 `runtime.registered()` 认识的版本，不认识的版本按 `graph@graphVersion` 计数交给聚合告警。
 */
export function partitionReclaimable(
  rows: ReadonlyArray<{ id: string; graph: string; graphVersion: string }>,
  registered: ReadonlyArray<{ graph: string; graphVersion: string }>,
): { requeue: string[]; unknown: Map<string, number> } {
  const known = new Set(registered.map((v) => `${v.graph}@${v.graphVersion}`))
  const requeue: string[] = []
  const unknown = new Map<string, number>()
  for (const r of rows) {
    const key = `${r.graph}@${r.graphVersion}`
    if (known.has(key)) requeue.push(r.id)
    else unknown.set(key, (unknown.get(key) ?? 0) + 1)
  }
  return { requeue, unknown }
}

/**
 * 计算消费并发上限（HOST-INTEGRATION §4.3）：
 * 严格约束 `1 <= concurrency <= 2 * GS_AGENT_JEV_CONCURRENCY`，防止过量消息在 L1 闸门前排队耗尽 90 s 墙钟。
 */
export function resolveWorkerConcurrency(jevConcurrency: number, requested?: number): number {
  const maxAllowed = Math.max(1, Math.floor(jevConcurrency) * 2)
  if (requested === undefined) return maxAllowed
  const safeReq = Math.max(1, Math.floor(requested))
  return Math.min(safeReq, maxAllowed)
}

export interface AgentAlertMeta {
  kind: 'downgraded' | 'unregistered' | 'dead_letter_failed' | 'sweep_unregistered'
  event?: RunEvent
  version?: string
  count?: number
}

export interface FallbackSweepReport {
  skippedDueToLock: boolean
  enqueuedUnauditedPosts: number
  enqueuedUnauditedComments: number
  enqueuedUnauditedSignals: number
  requeuedReclaimable: number
  skippedUnknownVersions: Record<string, number>
}

export interface AgentWorkerHandle {
  readonly mode: EffectiveMode
  readonly concurrency: number
  readonly consumerName: string
  readonly streamKey: string
  readonly groupName: string
  readonly runtime: GraphRuntime<PgTx>
  readonly defs: AgentRuntimeBundle<PgTx>['defs']
  readonly models: { jev: string; l2: string }
  readonly enqueuer: AuditEnqueuer
  /** 立即写一次心跳键 `${prefix}:heartbeat` */
  writeHeartbeatOnce(): Promise<void>
  /** 立即执行一次 `XAUTOCLAIM`（`min-idle >= leaseMs`）并等待本批认领消息处理完毕 */
  reclaimPendingOnce(): Promise<number>
  /** 立即执行一次兜底扫描（未审公开内容含 `auto_hidden` + 可回收运行版本分拣） */
  runFallbackSweepOnce(): Promise<FallbackSweepReport>
  /** 优雅停机：停定时器、断开阻塞读连接、等待在途消息收敛 */
  stop(): Promise<void>
}

export interface StartAgentWorkerOptions {
  pool: Pool
  store: PgRunStore
  redis: RedisClient
  config: ServerConfig
  /** 可选直接注入已装配好的运行时束（便于集成测试注入自定义图或假 L1/L2） */
  bundle?: AgentRuntimeBundle<PgTx>
  /** 未注入 `bundle` 时必填宿主端口，用于通过 `createAgentRuntime` 完整启动校验 */
  hosts?: AgentHosts<PgTx>
  l1?: CreateAgentRuntimeOptions<PgTx>['l1']
  l2?: CreateAgentRuntimeOptions<PgTx>['l2']
  limiter?: CreateAgentRuntimeOptions<PgTx>['limiter']
  env?: NodeJS.ProcessEnv
  now?: () => number
  /** 租约时长（ms，默认 60_000） */
  leaseMs?: number
  /** `XAUTOCLAIM` 最小空闲时长（ms，强制 >= leaseMs，默认等于 leaseMs） */
  claimIdleMs?: number
  /** `XREADGROUP BLOCK` 时长（ms，默认 2_000） */
  blockMs?: number
  /** 后台周期性 `XAUTOCLAIM` 触发间隔（ms，默认 min(claimIdleMs, 5_000)） */
  reclaimIntervalMs?: number
  /** 消费并发上限（硬封顶 <= 2 * GS_AGENT_JEV_CONCURRENCY） */
  concurrency?: number
  /** 心跳周期（ms，默认 30_000；传 0 禁用定时心跳仅启动写一次） */
  heartbeatIntervalMs?: number
  /** 兜底扫描周期（ms，默认 5 * 60_000；传 0 禁用定时扫描，可显式调 runFallbackSweepOnce） */
  sweepIntervalMs?: number
  /** 兜底扫描单类批大小（默认 200） */
  sweepBatchLimit?: number
  /** `unregistered` 告警节流窗口（ms，默认 5 * 60_000） */
  alertWindowMs?: number
  /** 消费组名（默认 `'agent'`） */
  groupName?: string
  /** 消费者名（默认 `agent-<host>-<pid>-<rand>`） */
  consumerName?: string
  /** 告警回调（脱敏消息，不含正文/PII/Key） */
  onAlert?: (message: string, meta: AgentAlertMeta) => void
  /** 运行时事件观测回调（供 Stage 2 Step 6 SSE 订阅） */
  onEvent?: (event: RunEvent) => void
  /** 是否在 `startAgentWorker` 内立即拉起后台消费循环（默认 true） */
  autoStartLoop?: boolean
  logger?: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error'>
}

function parseFields(flat: string[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (let i = 0; i + 1 < flat.length; i += 2) {
    out[flat[i]!] = flat[i + 1] ?? ''
  }
  return out
}

function parseEnabledSinceIso(raw: string | null): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (/^\d+$/.test(trimmed)) {
    const n = Number(trimmed)
    if (!Number.isFinite(n) || n <= 0) return null
    return new Date(n < 1e12 ? n * 1000 : n).toISOString()
  }
  const ms = Date.parse(trimmed)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

interface UnauditedContentRow {
  target_id: string
  content_version: number
}

export async function startAgentWorker(options: StartAgentWorkerOptions): Promise<AgentWorkerHandle> {
  const { pool, store, redis, config, logger } = options
  const now = options.now ?? (() => Date.now())
  const leaseMs = options.leaseMs ?? DEFAULT_LEASE_MS
  if (!(Number.isFinite(leaseMs) && leaseMs > 0)) {
    throw new Error('Agent worker leaseMs must be a positive finite number')
  }
  // HOST-INTEGRATION §4.2：PEL 认领 min-idle 必须 >= leaseMs，防止租约未过期时提前抢单
  const claimIdleMs = Math.max(leaseMs, Math.floor(options.claimIdleMs ?? leaseMs))
  const blockMs = Math.max(50, Math.floor(options.blockMs ?? DEFAULT_READ_BLOCK_MS))
  const reclaimIntervalMs = Math.max(
    50,
    Math.floor(options.reclaimIntervalMs ?? Math.min(claimIdleMs, 5_000)),
  )
  const heartbeatIntervalMs =
    options.heartbeatIntervalMs === 0
      ? 0
      : Math.max(100, Math.floor(options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS))
  const sweepIntervalMs =
    options.sweepIntervalMs === 0
      ? 0
      : Math.max(100, Math.floor(options.sweepIntervalMs ?? DEFAULT_SWEEP_INTERVAL_MS))
  const sweepBatchLimit = Math.max(1, Math.min(1000, Math.floor(options.sweepBatchLimit ?? DEFAULT_SWEEP_BATCH_LIMIT)))
  const alertWindowMs = Math.max(100, Math.floor(options.alertWindowMs ?? DEFAULT_ALERT_WINDOW_MS))

  const streamKey = agentAuditStreamKey(config.agentStreamPrefix)
  const groupName = options.groupName ?? AGENT_AUDIT_GROUP
  const consumerName =
    options.consumerName ?? `agent-${hostname()}-${process.pid}-${crypto.randomUUID().slice(0, 6)}`
  const sweepLockKey = `${config.agentStreamPrefix}:lock:sweep`

  const toAlert = alertThrottle(alertWindowMs, now)
  const emitAlert = (message: string, meta: AgentAlertMeta) => {
    if (meta.kind === 'downgraded') {
      logger?.warn({ category: 'agent_alert', kind: meta.kind }, message)
    } else {
      logger?.error(
        {
          category: 'agent_alert',
          kind: meta.kind,
          ...(meta.event
            ? {
                runId: meta.event.runId,
                status: meta.event.status,
                graph: meta.event.graph,
                graphVersion: meta.event.graphVersion,
                error: meta.event.error,
              }
            : {}),
          ...(meta.version ? { version: meta.version } : {}),
          ...(meta.count !== undefined ? { count: meta.count } : {}),
        },
        message,
      )
    }
    try {
      options.onAlert?.(message, meta)
    } catch {
      // 观测/告警出口异常绝不影响主循环
    }
  }

  const activeRunGraphs = new Map<string, string>()

  const handleRuntimeEvent = (event: RunEvent) => {
    // 补齐当前在途运行的图名（aegis-reviewer 核心仅在 unregistered 事件上附带 graph），
    // 使管理后台 SSE `/events?graph=audit|brief|ask` 可按图名 fail-closed 精确筛选（收口 M-1）
    const activeGraph = activeRunGraphs.get(event.runId)
    const enriched: RunEvent =
      event.graph || !activeGraph ? event : { ...event, graph: activeGraph }
    try {
      options.onEvent?.(enriched)
    } catch {
      // SSE/观测回调抛错吞掉
    }
    const alertMsg = toAlert(enriched)
    if (alertMsg) {
      emitAlert(alertMsg, {
        kind: enriched.status === 'dead_letter_failed' ? 'dead_letter_failed' : 'unregistered',
        event: enriched,
      })
    }
  }

  // 1. 按 HOST-INTEGRATION §5 顺序启动运行时并执行发版守卫 assertResumable()
  let bundle: AgentRuntimeBundle<PgTx>
  if (options.bundle) {
    bundle = options.bundle
    await bundle.runtime.assertResumable()
  } else {
    if (!options.hosts) {
      throw new Error('startAgentWorker requires either bundle or hosts')
    }
    const env = options.env ?? agentEnvFromConfig(config)
    bundle = await createAgentRuntime<PgTx>({
      store,
      hosts: options.hosts,
      env,
      l1: options.l1,
      l2: options.l2,
      limiter: options.limiter,
      leaseMs,
      onEvent: handleRuntimeEvent,
      onAlert: (msg) => emitAlert(msg, { kind: 'downgraded' }),
    })
  }

  const concurrency = resolveWorkerConcurrency(bundle.config.jevConcurrency, options.concurrency)
  const enqueuer = createAuditEnqueuer<PgTx>({
    mode: bundle.mode.mode,
    redis,
    streamPrefix: config.agentStreamPrefix,
    models: { jev: bundle.l1.model, l2: bundle.l2.model },
    runtime: bundle.runtime,
    auditDef: bundle.defs.audit,
    logger,
  })

  // 2. 准备阻塞读取专用 Redis 连接并幂等创建消费组
  const readerRedis = new Redis(config.redisUrl, { lazyConnect: true, maxRetriesPerRequest: null })
  readerRedis.on('error', () => undefined)

  const ensureGroup = async () => {
    await readerRedis.xgroup('CREATE', streamKey, groupName, '0', 'MKSTREAM').catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : ''
      if (!msg.includes('BUSYGROUP')) throw err
    })
  }

  try {
    await readerRedis.connect()
    await ensureGroup()
  } catch (err) {
    readerRedis.disconnect()
    throw err
  }

  // 3. 锚定开启时间（NX 仅首次写入，跨重启不前移，与 covering.ts 共用）
  if (bundle.mode.mode !== 'off') {
    await redis
      .set(agentEnabledSinceKey(config.agentStreamPrefix), new Date(now()).toISOString(), 'NX')
      .catch(() => undefined)
  }

  const writeHeartbeatOnce = async (): Promise<void> => {
    const ttlS = Math.max(config.agentHeartbeatStaleS * 3, 300)
    const payload = JSON.stringify({
      ts: now(),
      worker: bundle.runtime.worker,
      consumer: consumerName,
      mode: bundle.mode.mode,
      hideAllowed: bundle.mode.hideAllowed,
    })
    await redis.set(agentHeartbeatKey(config.agentStreamPrefix), payload, 'EX', ttlS)
  }

  // 启动即刻写一次心跳，再按 30s 周期续写
  await writeHeartbeatOnce().catch((err: unknown) => {
    logger?.warn(
      { category: 'agent_heartbeat', errName: err instanceof Error ? err.name : 'UnknownError' },
      'Initial agent heartbeat write failed',
    )
  })

  let stopped = false
  let reclaimCursor = '0-0'
  let lastReclaimAt = now()
  let reclaiming = false
  const inFlight = new Set<Promise<void>>()
  const bgTasks = new Set<Promise<void>>()

  const trackBgTask = (task: Promise<void>): void => {
    bgTasks.add(task)
    void task.finally(() => {
      bgTasks.delete(task)
    })
  }

  /** 查询 PEL 中该消息的权威累计投递次数 `times_delivered`（供 `unregistered` 达 3 次上限后 ACK） */
  const readDeliveries = async (msgId: string, fallbackDeliveries: number): Promise<number> => {
    try {
      const pending = (await redis.call('XPENDING', streamKey, groupName, msgId, msgId, '1')) as unknown
      if (Array.isArray(pending) && pending.length > 0 && Array.isArray(pending[0])) {
        const count = Number(pending[0][3])
        if (Number.isInteger(count) && count >= 1) return count
      }
    } catch {
      // 查询失败时回退保守估计，宁可留 PEL 也不提前误 ACK
    }
    return Math.max(1, fallbackDeliveries)
  }

  const processMessage = async (msgId: string, flat: string[], deliveryHint: number): Promise<void> => {
    const fields = parseFields(flat)
    const runId = fields.run_id?.trim()
    if (!runId) {
      logger?.warn({ category: 'agent_stream', msgId }, 'Malformed stream entry without run_id; acknowledging')
      await redis.xack(streamKey, groupName, msgId).catch(() => undefined)
      return
    }

    let result: DriveResult
    const runGraph = fields.graph || AUDIT_GRAPH
    activeRunGraphs.set(runId, runGraph)
    try {
      result = await bundle.runtime.drive(runId)
    } catch (err: unknown) {
      // 意外异常（如 PG 瞬断未在 runtime 内部收敛）：严禁 XACK，交给 PEL 在租约过期后重投
      logger?.warn(
        {
          category: 'agent_drive',
          runId,
          msgId,
          errName: err instanceof Error ? err.name : 'UnknownError',
        },
        'Agent runtime.drive threw unexpectedly; leaving entry in PEL',
      )
      return
    } finally {
      activeRunGraphs.delete(runId)
    }

    const deliveries = result === 'unregistered' ? await readDeliveries(msgId, deliveryHint) : deliveryHint
    const action = consumerAction(result, deliveries)

    try {
      if (action.requeue) {
        // At-Least-Once 崩溃安全顺序：先 XADD 新条目，再 XACK 旧条目，防止中间崩溃丢失重试
        await enqueuer.xaddRun(runId, fields.graph || AUDIT_GRAPH)
      }
      if (action.ack) {
        await redis.xack(streamKey, groupName, msgId)
      }
    } catch (err: unknown) {
      logger?.warn(
        {
          category: 'agent_stream_ack',
          runId,
          msgId,
          result,
          errName: err instanceof Error ? err.name : 'UnknownError',
        },
        'Failed to apply stream consumer action',
      )
    }
  }

  const spawnMessage = (msgId: string, flat: string[], deliveryHint: number): Promise<void> => {
    const task = processMessage(msgId, flat, deliveryHint)
    inFlight.add(task)
    void task.finally(() => {
      inFlight.delete(task)
    })
    return task
  }

  const reclaimPendingInternal = async (
    client: Pick<Redis, 'call'>,
    maxCount: number,
    waitForSettled: boolean,
  ): Promise<number> => {
    if (reclaiming || maxCount <= 0) return 0
    reclaiming = true
    const count = Math.max(1, maxCount)
    let claimed: [string, Array<[string, string[] | null]>, string[]?] | null
    try {
      try {
        claimed = (await client.call(
          'XAUTOCLAIM',
          streamKey,
          groupName,
          consumerName,
          String(claimIdleMs),
          reclaimCursor,
          'COUNT',
          String(count),
        )) as [string, Array<[string, string[] | null]>, string[]?] | null
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : ''
        if (msg.includes('NOGROUP')) {
          await ensureGroup().catch(() => undefined)
        }
        return 0
      }

      if (!claimed || !Array.isArray(claimed[1])) return 0
      reclaimCursor = typeof claimed[0] === 'string' && claimed[0].length > 0 ? claimed[0] : '0-0'
      const entries = claimed[1]
      const spawned: Promise<void>[] = []

      for (const item of entries) {
        if (stopped) break
        if (!Array.isArray(item) || typeof item[0] !== 'string') continue
        const [id, flat] = item
        if (!Array.isArray(flat)) {
          // 底层消息已被 MAXLEN 裁剪：安全 ACK 清理残余 PEL
          await redis.xack(streamKey, groupName, id).catch(() => undefined)
          continue
        }
        spawned.push(spawnMessage(id, flat, 2))
      }

      if (waitForSettled && spawned.length > 0) {
        await Promise.allSettled(spawned)
      }
      return spawned.length
    } finally {
      reclaiming = false
    }
  }

  const reclaimPendingOnce = async (): Promise<number> => {
    const slots = concurrency - inFlight.size
    if (slots <= 0) return 0
    return reclaimPendingInternal(redis, slots, true)
  }

  const runFallbackSweepOnce = async (): Promise<FallbackSweepReport> => {
    const emptyReport: FallbackSweepReport = {
      skippedDueToLock: false,
      enqueuedUnauditedPosts: 0,
      enqueuedUnauditedComments: 0,
      enqueuedUnauditedSignals: 0,
      requeuedReclaimable: 0,
      skippedUnknownVersions: {},
    }

    const lockToken = crypto.randomUUID()
    const acquired = await redis
      .set(sweepLockKey, lockToken, 'PX', DEFAULT_SWEEP_LOCK_MS, 'NX')
      .catch(() => null)
    if (acquired !== 'OK') {
      return { ...emptyReport, skippedDueToLock: true }
    }

    try {
      const registered = bundle.runtime.registered()
      const registeredKeys = registered.map((v) => `${v.graph}@${v.graphVersion}`)
      const knownVersions = new Set(registeredKeys)
      const auditRegistered = knownVersions.has(`${AUDIT_GRAPH}@${AUDIT_GRAPH_VERSION}`)
      const enqueuedRunIds = new Set<string>()

      const nowIso = new Date(now()).toISOString()
      const enabledSinceRaw = await redis.get(agentEnabledSinceKey(config.agentStreamPrefix)).catch(() => null)
      const sinceIso = parseEnabledSinceIso(enabledSinceRaw)

      // Sub-scan A：未审公开内容（显式包含 auto_hidden = true，不按可见性过滤，HOST-INTEGRATION §4.2）
      // 在 SQL WHERE 层直接排除「已有终态运行」「已有活跃租约运行」与「已有未注册版本非终态运行」的目标，
      // 确保 LIMIT 仅服务本进程可重投条目，不被发版回滚遗留的未注册运行占满配额导致饥饿（收口 H-1）。
      if (bundle.mode.mode !== 'off' && auditRegistered) {
        const [postsRes, commentsRes, signalsRes] = await Promise.all([
          pool.query<UnauditedContentRow>(
            `SELECT
               p.id::text AS target_id,
               p.edit_count::int AS content_version
             FROM public.posts p
             WHERE p.is_demo = false
               AND ($1::timestamptz IS NULL OR COALESCE(p.edited_at, p.created_at) >= $1::timestamptz)
               AND NOT EXISTS (
                 SELECT 1 FROM public.agent_runs ar
                  WHERE ar.target_type = 'post'
                    AND ar.target_id = p.id::text
                    AND ar.content_version = p.edit_count
                    AND (
                      ar.status IN ('done', 'waiting_human', 'failed')
                      OR (ar.status = 'running' AND ar.lease_owner IS NOT NULL AND ar.lease_until >= clock_timestamp())
                      OR (
                        ar.status IN ('queued', 'running')
                        AND NOT ((ar.graph || '@' || ar.graph_version) = ANY($2::text[]))
                      )
                    )
               )
             ORDER BY COALESCE(p.edited_at, p.created_at) ASC, p.id ASC
             LIMIT $3`,
            [sinceIso, registeredKeys, sweepBatchLimit],
          ),
          pool.query<UnauditedContentRow>(
            `SELECT
               c.id::text AS target_id,
               0::int AS content_version
             FROM public.post_comments c
             JOIN public.posts p ON p.id = c.post_id
             WHERE p.is_demo = false
               AND ($1::timestamptz IS NULL OR c.created_at >= $1::timestamptz)
               AND NOT EXISTS (
                 SELECT 1 FROM public.agent_runs ar
                  WHERE ar.target_type = 'comment'
                    AND ar.target_id = c.id::text
                    AND ar.content_version = 0
                    AND (
                      ar.status IN ('done', 'waiting_human', 'failed')
                      OR (ar.status = 'running' AND ar.lease_owner IS NOT NULL AND ar.lease_until >= clock_timestamp())
                      OR (
                        ar.status IN ('queued', 'running')
                        AND NOT ((ar.graph || '@' || ar.graph_version) = ANY($2::text[]))
                      )
                    )
               )
             ORDER BY c.created_at ASC, c.id ASC
             LIMIT $3`,
            [sinceIso, registeredKeys, sweepBatchLimit],
          ),
          pool.query<UnauditedContentRow>(
            `SELECT
               s.id::text AS target_id,
               0::int AS content_version
             FROM public.signals s
             WHERE s.is_demo = false
               AND s.status = 'active'
               AND s.expires_at > $2::timestamptz
               AND ($1::timestamptz IS NULL OR s.created_at >= $1::timestamptz)
               AND NOT EXISTS (
                 SELECT 1 FROM public.agent_runs ar
                  WHERE ar.target_type = 'signal'
                    AND ar.target_id = s.id::text
                    AND ar.content_version = 0
                    AND (
                      ar.status IN ('done', 'waiting_human', 'failed')
                      OR (ar.status = 'running' AND ar.lease_owner IS NOT NULL AND ar.lease_until >= clock_timestamp())
                      OR (
                        ar.status IN ('queued', 'running')
                        AND NOT ((ar.graph || '@' || ar.graph_version) = ANY($3::text[]))
                      )
                    )
               )
             ORDER BY s.created_at ASC, s.id ASC
             LIMIT $4`,
            [sinceIso, nowIso, registeredKeys, sweepBatchLimit],
          ),
        ])

        const handleUnauditedRows = async (
          targetType: 'post' | 'comment' | 'signal',
          rows: UnauditedContentRow[],
        ): Promise<number> => {
          let count = 0
          for (const row of rows) {
            if (stopped) break
            const runId = await enqueuer.enqueueAuditAsync({
              type: targetType,
              id: row.target_id,
              contentVersion: Number(row.content_version),
            })
            if (runId) {
              enqueuedRunIds.add(runId)
              count += 1
            }
          }
          return count
        }

        emptyReport.enqueuedUnauditedPosts = await handleUnauditedRows('post', postsRes.rows)
        emptyReport.enqueuedUnauditedComments = await handleUnauditedRows('comment', commentsRes.rows)
        emptyReport.enqueuedUnauditedSignals = await handleUnauditedRows('signal', signalsRes.rows)
      }

      // Sub-scan B：可回收运行（无租约 queued + 租约过期 running），SQL 层按已注册版本独立 LIMIT，
      // 未注册版本用 GROUP BY 精确聚合计数不占配额且不被 LIMIT 截断（收口 H-1），再经 partitionReclaimable 复核。
      const { registeredRows, unknownCounts } = await store.listReclaimablePartitioned(
        registered,
        sweepBatchLimit,
      )
      const partitioned = partitionReclaimable(registeredRows, registered)
      const rowById = new Map(registeredRows.map((r) => [r.id, r]))

      for (const runId of partitioned.requeue) {
        if (stopped) break
        if (enqueuedRunIds.has(runId)) continue
        const row = rowById.get(runId)
        await enqueuer.xaddRun(runId, row?.graph ?? AUDIT_GRAPH)
        enqueuedRunIds.add(runId)
        emptyReport.requeuedReclaimable += 1
      }

      for (const item of unknownCounts) {
        const versionKey = `${item.graph}@${item.graphVersion}`
        emptyReport.skippedUnknownVersions[versionKey] = item.count
        emitAlert(`兜底扫描跳过未注册图版本 ${versionKey}（共 ${item.count} 条运行）`, {
          kind: 'sweep_unregistered',
          version: versionKey,
          count: item.count,
        })
      }

      return emptyReport
    } finally {
      await redis.gsReleaseLock(sweepLockKey, lockToken).catch(() => undefined)
    }
  }

  // 4. 定时心跳（30s）与定时兜底扫描（5min），统一追踪在途后台任务以便停机干净收口（收口 M-1）
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null
  if (heartbeatIntervalMs > 0) {
    heartbeatTimer = setInterval(() => {
      if (stopped) return
      trackBgTask(
        writeHeartbeatOnce().catch((err: unknown) => {
          logger?.warn(
            { category: 'agent_heartbeat', errName: err instanceof Error ? err.name : 'UnknownError' },
            'Agent heartbeat write failed',
          )
        }),
      )
    }, heartbeatIntervalMs)
    heartbeatTimer.unref()
  }

  let sweepTimer: ReturnType<typeof setInterval> | null = null
  if (sweepIntervalMs > 0) {
    sweepTimer = setInterval(() => {
      if (stopped) return
      trackBgTask(
        runFallbackSweepOnce()
          .then(() => undefined)
          .catch((err: unknown) => {
            logger?.warn(
              { category: 'agent_sweep', errName: err instanceof Error ? err.name : 'UnknownError' },
              'Agent fallback sweep failed',
            )
          }),
      )
    }, sweepIntervalMs)
    sweepTimer.unref()
  }

  // 5. 主消费循环（带背压：拉取条数永远 <= concurrency - inFlight.size）
  const runLoop = async (): Promise<void> => {
    while (!stopped) {
      try {
        if (inFlight.size >= concurrency) {
          await Promise.race(inFlight)
          continue
        }

        const nowMs = now()
        if (nowMs - lastReclaimAt >= reclaimIntervalMs) {
          lastReclaimAt = nowMs
          const reclaimSlots = concurrency - inFlight.size
          if (reclaimSlots > 0) {
            await reclaimPendingInternal(readerRedis, reclaimSlots, false)
          }
          if (stopped || inFlight.size >= concurrency) continue
        }

        const readSlots = Math.max(1, concurrency - inFlight.size)
        const reply = (await readerRedis.xreadgroup(
          'GROUP',
          groupName,
          consumerName,
          'COUNT',
          readSlots,
          'BLOCK',
          blockMs,
          'STREAMS',
          streamKey,
          '>',
        )) as Array<[string, Array<[string, string[]]>]> | null

        if (stopped) break

        if (!reply) {
          // 空闲超时顺手检查一次 PEL 认领
          const slots = concurrency - inFlight.size
          if (slots > 0 && now() - lastReclaimAt >= reclaimIntervalMs) {
            lastReclaimAt = now()
            await reclaimPendingInternal(readerRedis, slots, false)
          }
          continue
        }

        for (const [, entries] of reply) {
          for (const [msgId, flat] of entries) {
            if (stopped) break
            spawnMessage(msgId, flat, 1)
          }
        }
      } catch (err: unknown) {
        if (stopped) break
        const msg = err instanceof Error ? err.message : ''
        if (msg.includes('NOGROUP')) {
          await ensureGroup().catch(() => undefined)
          continue
        }
        logger?.warn(
          { category: 'agent_stream', errName: err instanceof Error ? err.name : 'UnknownError' },
          'Agent stream consumer loop error',
        )
        await new Promise((r) => setTimeout(r, 500))
      }
    }
  }

  const loopPromise = options.autoStartLoop === false ? Promise.resolve() : runLoop()

  return {
    mode: bundle.mode,
    concurrency,
    consumerName,
    streamKey,
    groupName,
    runtime: bundle.runtime,
    defs: bundle.defs,
    models: { jev: bundle.l1.model, l2: bundle.l2.model },
    enqueuer,
    writeHeartbeatOnce,
    reclaimPendingOnce,
    runFallbackSweepOnce,
    async stop() {
      if (stopped) return
      stopped = true
      if (heartbeatTimer) clearInterval(heartbeatTimer)
      if (sweepTimer) clearInterval(sweepTimer)
      readerRedis.disconnect()
      await loopPromise.catch(() => undefined)
      await Promise.allSettled([...inFlight, ...bgTasks])
      await enqueuer.flush()
    },
  }
}
