/**
 * V-AgentReviewer 发布链路非阻塞审单投递器（Stage 2 Step 5，HOST-INTEGRATION §4.1、契约 §7.3）。
 *
 * 核心设计说明（docs/LEARNING.md §2）：
 * 1. 先建运行、后 `XADD` 的幂等两段式投递：
 *    - `runId = auditRunId({ type, id, contentVersion })`（`sha256(targetType, targetId, contentVersion, policyVersion)` 前 32 位 hex），
 *      保证同一内容的同一版本在 PG `agent_runs` 最多只有一行；
 *    - `start` 返回 `'duplicate'` 不是错误（例如上次发布 `XADD` 丢失后由兜底扫描重投），仍照常 `XADD`；
 *    - `GS_AGENT_AUDIT_MODE=off` 时直接短路：既不写 `agent_runs`，也不发 Redis `XADD`，零额外开销。
 * 2. 严格公域白名单与零正文载荷：
 *    - 仅接受 `post` / `comment` / `signal`，对非公域类型 fail-closed 拒绝；
 *    - Redis Stream `${agentStreamPrefix}:audit` 消息仅携带 `run_id` 与 `graph`，严禁携带正文、作者标识或坐标；
 *    - 使用 `XADD ... MAXLEN ~ 50000 *` 控制 2C2G 节点 Redis 内存上界（极端积压截断后由 5 分钟兜底扫描补齐）。
 * 3. 非阻塞与优雅停机 `flush()`：
 *    - 业务写路径在 PG 事务 `COMMIT` 后的 `onCommit` 钩子中调用 `enqueueAudit`，异步失败只记脱敏 warn 日志
 *      （绝不阻断用户发帖/编辑/评论/发信号）；
 *    - 进程内维护轻量的 `pending` Promise 集合，在 `app.close()` 阶段通过 `flush()` 等待在途投递收口，
 *      防止优雅停机或测试关停时产生悬空 PG/Redis 写操作。
 */
import type { FastifyBaseLogger } from 'fastify'
import {
  AUDIT_GRAPH,
  AUDIT_GRAPH_VERSION,
  PUBLIC_TARGET_TYPES,
  auditGraph,
  auditRunId,
  initialAuditState,
  type AuditState,
  type GraphDef,
  type GraphRuntime,
  type ReviewTarget,
  type RunStore,
} from 'aegis-reviewer'

import type { AgentAuditMode } from '../config'
import type { RedisClient } from '../redis/client'

export const AGENT_AUDIT_GROUP = 'agent'
export const DEFAULT_AUDIT_STREAM_MAXLEN = 50_000

const PUBLIC_TARGET_SET: ReadonlySet<string> = new Set(PUBLIC_TARGET_TYPES)

/** 从公开入口 `auditGraph` 定义读取起始节点名，避免解耦 API 投递端硬编码内部节点名（收口 M-2） */
const AUDIT_START_NODE: string = (() => {
  const noop = async (): Promise<never> => {
    throw new Error('Audit start-node metadata probe does not execute host methods')
  }
  const def = auditGraph<never>({
    host: {
      loadTarget: noop,
      targetStatus: noop,
      authorSignals: noop,
      mode: () => ({ mode: 'off', hideAllowed: false }),
      breakerAndHide: noop,
      createProposal: noop,
      execute: noop,
    },
    l1: { triage: noop },
    l2: { review: noop, maxAttempts: 1, worstCaseMs: () => 1_000 },
  })
  return def.start
})()

export function agentAuditStreamKey(prefix: string): string {
  return `${prefix}:audit`
}

export interface AuditEnqueuer {
  readonly mode: AgentAuditMode
  readonly streamKey: string
  /** 事务提交后非阻塞投递：off 模式直接跳过；任何异常内部捕获记脱敏日志 */
  enqueueAudit(target: ReviewTarget): void
  /** 可等待版投递：供兜底扫描与集成测试调用；off 模式返回 undefined */
  enqueueAuditAsync(target: ReviewTarget): Promise<string | undefined>
  /** 仅向 Redis Stream 投递已有 runId（供兜底回收与人工 resume 重投） */
  xaddRun(runId: string, graph?: string): Promise<string>
  /** 等待当前在途的 fire-and-forget 投递完成（用于优雅停机与测试收口） */
  flush(): Promise<void>
}

export interface CreateAuditEnqueuerDeps<Tx = unknown> {
  mode: AgentAuditMode
  redis: Pick<RedisClient, 'xadd'>
  streamPrefix: string
  models: { jev: string; l2: string }
  /** 优先通过 `runtime.start(auditDef, ...)` 创建；独立投递进程可仅传 `store` */
  runtime?: Pick<GraphRuntime<Tx>, 'start'>
  auditDef?: GraphDef<AuditState, Tx>
  store?: Pick<RunStore<Tx>, 'create'>
  /** Redis Stream 近似最大长度（默认 50_000） */
  maxLen?: number
  logger?: Pick<FastifyBaseLogger, 'warn'>
}

function assertPublicTarget(target: ReviewTarget): void {
  if (!PUBLIC_TARGET_SET.has(target.type)) {
    throw new Error(`AGENT_PRIVATE_SCOPE: unsupported target type ${String(target.type)}`)
  }
  if (!target.id || !Number.isInteger(target.contentVersion) || target.contentVersion < 0) {
    throw new Error('Invalid audit review target')
  }
}

export function createAuditEnqueuer<Tx = unknown>(deps: CreateAuditEnqueuerDeps<Tx>): AuditEnqueuer {
  const { mode, redis, streamPrefix, models, runtime, auditDef, store, logger } = deps
  const streamKey = agentAuditStreamKey(streamPrefix)
  const maxLen = Math.max(100, Math.floor(deps.maxLen ?? DEFAULT_AUDIT_STREAM_MAXLEN))
  const pending = new Set<Promise<void>>()

  if (mode !== 'off' && !(runtime && auditDef) && !store) {
    throw new Error('createAuditEnqueuer requires either (runtime + auditDef) or store when mode !== off')
  }

  const startRun = async (runId: string, initial: AuditState): Promise<'created' | 'duplicate'> => {
    if (runtime && auditDef) {
      return runtime.start(auditDef, runId, initial)
    }
    return store!.create({
      id: runId,
      graph: AUDIT_GRAPH,
      graphVersion: AUDIT_GRAPH_VERSION,
      startNode: AUDIT_START_NODE,
      state: initial,
    })
  }

  const xaddRun = async (runId: string, graph: string = AUDIT_GRAPH): Promise<string> => {
    const id = await redis.xadd(
      streamKey,
      'MAXLEN',
      '~',
      String(maxLen),
      '*',
      'run_id',
      runId,
      'graph',
      graph,
    )
    if (!id) throw new Error('Redis XADD returned null stream entry id')
    return id
  }

  const enqueueAuditAsync = async (target: ReviewTarget): Promise<string | undefined> => {
    if (mode === 'off') return undefined
    assertPublicTarget(target)
    const runId = auditRunId(target)
    const initial = initialAuditState(runId, target, models)
    // 幂等建运行：duplicate 不是错误，仍照常 XADD（HOST-INTEGRATION §4.1）
    await startRun(runId, initial)
    await xaddRun(runId, AUDIT_GRAPH)
    return runId
  }

  const enqueueAudit = (target: ReviewTarget): void => {
    if (mode === 'off') return
    const task = enqueueAuditAsync(target)
      .then(() => undefined)
      .catch((err: unknown) => {
        const errName = err instanceof Error ? err.name : 'UnknownError'
        const errCode =
          typeof err === 'object' && err !== null && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
            ? (err as { code: string }).code
            : undefined
        logger?.warn(
          {
            category: 'agent_enqueue',
            targetType: target.type,
            targetId: target.id,
            contentVersion: target.contentVersion,
            errName,
            ...(errCode ? { errCode } : {}),
          },
          'Non-blocking agent audit enqueue failed; fallback sweep will retry',
        )
      })
    pending.add(task)
    void task.finally(() => {
      pending.delete(task)
    })
  }

  const flush = async (): Promise<void> => {
    while (pending.size > 0) {
      await Promise.allSettled([...pending])
    }
  }

  return {
    mode,
    streamKey,
    enqueueAudit,
    enqueueAuditAsync,
    xaddRun,
    flush,
  }
}
