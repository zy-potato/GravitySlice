/**
 * V-AgentReviewer Stage 2 Step 3 真 PostgreSQL 16.10 `PgRunStore` 集成测试：
 * 1. 完整跑通 `aegis-reviewer/testing` 的 `runStoreConformance` 全部 17 条一致性用例
 *    （含并发 claim、并发 commit 接管、租约续期、fencing 回滚、事务句柄失效、并发 resume CAS、
 *    listReclaimable / waitingVersions、端到端小图 + 录制回放）；
 * 2. PG 16.10 专有行为与五层超时护栏边界验证：
 *    - `clock_timestamp()` 续期（耗时事务以提交时刻而非事务开始时刻延长租约）；
 *    - `commit` 执行 `work(tx)` 期间并发 `renew()` 零锁冲突（兼容 GraphRuntime 周期续约）；
 *    - `initial_state_json` 不可变、`audit` 摘要列同步与私域 `target_type` `23514` 物理拦截；
 *    - `lock_timeout`（`55P03`）、多语句剩余预算动态 `statement_timeout`（`57014`）、
 *      `pg_cancel_backend` 墙钟定时器 ≤ `leaseMs` 与后续事务零误杀、
 *      `idle_in_transaction_session_timeout`（`25P03` 异步断链不崩进程且释放损坏连接）、
 *      非 `commit` 方法超时与 `createPool` 默认 `keepAlive` / 会话级 `idle_in_transaction_session_timeout`。
 */
import crypto from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { END } from 'aegis-reviewer'
import { runStoreConformance, type RunStoreHarness } from 'aegis-reviewer/testing'

import { PgRunStore, type PgTx } from '../../server/src/agent/pgRunStore'
import { runMigrations } from '../../server/src/db/migrate'
import { createPool } from '../../server/src/db/pool'
import { TEST_DATABASE_URL, type TestPool } from './helpers'

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function captureError(promise: Promise<unknown>): Promise<{ message: string; code?: string; name?: string } | null> {
  try {
    await promise
    return null
  } catch (err) {
    const e = err as { message?: string; code?: string; name?: string }
    return {
      message: e?.message ?? String(err),
      ...(e?.code ? { code: e.code } : {}),
      ...(e?.name ? { name: e.name } : {}),
    }
  }
}

describe('V-AgentReviewer Stage 2 Step 3: PgRunStore conformance & PG 16.10 timeout guardrails', () => {
  let pool: TestPool
  const marksTable = 'agent_conformance_marks'

  beforeAll(async () => {
    pool = createPool(TEST_DATABASE_URL, { max: 10 })
    await runMigrations(pool)
    await pool.query(`CREATE TABLE IF NOT EXISTS ${marksTable} (key text PRIMARY KEY)`)
  })

  afterAll(async () => {
    await pool.query(`DROP TABLE IF EXISTS ${marksTable}`)
    await pool.end()
  })

  async function makePgHarness(prefix: string): Promise<RunStoreHarness<PgTx>> {
    const store = new PgRunStore(pool, { leaseMs: 60_000 })
    return {
      store,
      // 按 HOST-INTEGRATION §2.4 设为远古时间且不设极短 lock_timeout，避免与并发用例互扰
      expireLease: async (id) => {
        await pool.query(`UPDATE agent_runs SET lease_until = to_timestamp(0) WHERE id = $1`, [id])
      },
      read: (id) => store.debugRead(id),
      steps: (id) => store.debugSteps(id),
      mark: async (tx, key) => {
        await tx.query(`INSERT INTO ${marksTable} (key) VALUES ($1)`, [key])
      },
      marked: async (key) => {
        const res = await pool.query(`SELECT 1 FROM ${marksTable} WHERE key = $1`, [key])
        return res.rowCount === 1
      },
      close: async (p) => {
        const like = `${p || prefix}%`
        await pool.query(`DELETE FROM agent_steps WHERE run_id LIKE $1`, [like])
        await pool.query(`DELETE FROM agent_runs WHERE id LIKE $1`, [like])
        await pool.query(`DELETE FROM ${marksTable} WHERE key LIKE $1`, [like])
      },
    }
  }

  describe('aegis-reviewer/testing runStoreConformance (17 cases)', () => {
    const conformanceCases = runStoreConformance(makePgHarness)

    it('一致性套件包含全部 17 条用例', () => {
      expect(conformanceCases).toHaveLength(17)
    })

    for (const c of conformanceCases) {
      it(c.name, async () => {
        await c.run()
      })
    }
  })

  describe('PG 16.10 专有行为与超时护栏', () => {
    const pgPrefix = `pg16-${crypto.randomUUID().slice(0, 8)}-`
    const runIdOf = (tag: string) => `${pgPrefix}${tag}-${crypto.randomUUID().slice(0, 8)}`

    afterAll(async () => {
      const like = `${pgPrefix}%`
      await pool.query(`DELETE FROM agent_steps WHERE run_id LIKE $1`, [like])
      await pool.query(`DELETE FROM agent_runs WHERE id LIKE $1`, [like])
      await pool.query(`DELETE FROM ${marksTable} WHERE key LIKE $1`, [like])
    })

    it('commit running 续期使用 clock_timestamp()（提交时刻而非事务开始时刻）', async () => {
      const store = new PgRunStore(pool)
      const runId = runIdOf('clock')
      const leaseMs = 120_000
      await store.create({ id: runId, graph: `${pgPrefix}g`, graphVersion: 'g-1', startNode: 'n1', state: { v: 0 } })
      await store.claim(runId, 'w#1', leaseMs)

      const txStartedAt = Date.now()
      const workDelayMs = 600
      const res = await store.commit({ runId, worker: 'w#1', expectedSeq: 0, leaseMs }, async (tx) => {
        // 触发事务真正打开后停留 600ms，模拟长副作用节点
        await tx.query('SELECT 1')
        await sleep(workDelayMs)
        return {
          result: 'ok',
          checkpoint: {
            state: { v: 1 },
            node: 'n2',
            status: 'running',
            step: { node: 'n1', update: { v: 1 }, ms: workDelayMs },
          },
        }
      })
      expect(res).toEqual({ ok: true, result: 'ok' })

      const row = await store.debugRead(runId)
      expect(row?.leaseUntil).toBeTypeOf('number')
      // 若误用 now()（事务开始时间），leaseUntil - txStartedAt 仅约 leaseMs；
      // 用 clock_timestamp() 时，leaseUntil 应至少比 txStartedAt + leaseMs 多出约 workDelayMs（留 150ms 抖动裕量）
      expect(row!.leaseUntil! - txStartedAt).toBeGreaterThanOrEqual(leaseMs + workDelayMs - 150)
    })

    it('commit 执行 work(tx) 期间并发 renew() 不被行锁阻塞', async () => {
      const store = new PgRunStore(pool, { lockTimeoutMs: 500 })
      const runId = runIdOf('renew-during-tx')
      await store.create({ id: runId, graph: `${pgPrefix}g`, graphVersion: 'g-1', startNode: 'n1', state: {} })
      await store.claim(runId, 'w#1', 60_000)

      let renewedDuringTx = false
      const res = await store.commit({ runId, worker: 'w#1', expectedSeq: 0, leaseMs: 60_000 }, async (tx) => {
        await tx.query('SELECT 1')
        // 模拟 GraphRuntime.step() 的 renewTimer 在副作用事务执行中途发起续约
        renewedDuringTx = await store.renew({ runId, worker: 'w#1', expectedSeq: 0, leaseMs: 90_000 })
        return {
          result: 'done',
          checkpoint: {
            state: { done: true },
            node: END,
            status: 'done',
            step: { node: 'n1', update: { done: true }, ms: 10 },
          },
        }
      })

      expect(renewedDuringTx).toBe(true)
      expect(res).toEqual({ ok: true, result: 'done' })
    })

    it('initial_state_json 只在 create 写入一次且不可变；audit 摘要列同步更新，私域 target_type 被 23514 物理拒绝', async () => {
      const store = new PgRunStore(pool)
      const runId = runIdOf('audit-meta')
      const initialState = {
        runId,
        target: { type: 'post', id: crypto.randomUUID(), contentVersion: 1 },
        versions: {
          graph: 'audit-1',
          policy: 'policy-v1.1',
          thresholds: 'thr-v0.3',
          lexicon: 'lex-v1.2',
          models: { jev: 'decision-model', l2: 'deepseek-chat' },
        },
        usage: { jevInputTokens: 0, jevOutputTokens: 0, l2PromptTokens: 0, l2CompletionTokens: 0 },
        reasons: [],
      }

      expect(
        await store.create({
          id: runId,
          graph: 'audit',
          graphVersion: 'audit-1',
          startNode: 'sanitize',
          state: initialState,
        }),
      ).toBe('created')

      await store.claim(runId, 'w#1', 60_000)
      const updatedState = {
        ...initialState,
        sampled: true,
        failed: false,
        firstRoute: { route: 'escalate', reasons: ['sig.test'] },
        finalRoute: 'high_risk',
        usage: { jevInputTokens: 120, jevOutputTokens: 30, l2PromptTokens: 400, l2CompletionTokens: 80 },
      }
      const committed = await store.commit({ runId, worker: 'w#1', expectedSeq: 0, leaseMs: 60_000 }, async () => ({
        result: null,
        checkpoint: {
          state: updatedState,
          node: 'await_human',
          status: 'waiting_human',
          interrupt: { priority: 'high' },
          step: { node: 'merge_final', update: { finalRoute: 'high_risk' }, ms: 5 },
        },
      }))
      expect(committed.ok).toBe(true)

      const dbRow = await pool.query<{
        initial_state_json: unknown
        state_json: unknown
        target_type: string | null
        content_version: number | null
        policy_version: string | null
        models: unknown
        tokens: unknown
        first_route: string | null
        final_route: string | null
        sampled: boolean
      }>(
        `SELECT initial_state_json, state_json, target_type, content_version, policy_version,
                models, tokens, first_route, final_route, sampled
           FROM agent_runs WHERE id = $1`,
        [runId],
      )
      expect(dbRow.rows[0]).toMatchObject({
        initial_state_json: initialState,
        state_json: updatedState,
        target_type: 'post',
        content_version: 1,
        policy_version: 'policy-v1.1',
        models: { jev: 'decision-model', l2: 'deepseek-chat' },
        tokens: { jevInputTokens: 120, jevOutputTokens: 30, l2PromptTokens: 400, l2CompletionTokens: 80 },
        first_route: 'escalate',
        final_route: 'high_risk',
        sampled: true,
      })

      // 私域 target_type 尝试建 audit 运行必须被数据库 CHECK (23514) 物理拒绝
      const privateErr = await captureError(
        store.create({
          id: runIdOf('audit-private'),
          graph: 'audit',
          graphVersion: 'audit-1',
          startNode: 'sanitize',
          state: { target: { type: 'dm_message', id: 'm-1', contentVersion: 0 } },
        }),
      )
      expect(privateErr?.code).toBe('23514')
    })

    it('lock_timeout 护栏：commit 与非 commit 方法等锁超时立即抛 55P03 并回滚', async () => {
      const store = new PgRunStore(pool, { lockTimeoutMs: 120, queryTimeoutMs: 2_000 })
      const runId = runIdOf('lock-timeout')
      const markKey = `${pgPrefix}lock-row`
      await pool.query(`INSERT INTO ${marksTable} (key) VALUES ($1)`, [markKey])
      await store.create({ id: runId, graph: `${pgPrefix}g`, graphVersion: 'g-1', startNode: 'n1', state: {} })
      await store.claim(runId, 'w#1', 60_000)

      // 另一独立连接锁住标记行与 runId 行，模拟行锁阻塞
      const blocker = await pool.connect()
      try {
        await blocker.query('BEGIN')
        await blocker.query(`SELECT key FROM ${marksTable} WHERE key = $1 FOR UPDATE`, [markKey])

        const rollbackKey = `${pgPrefix}lock-rollback`
        const t0 = Date.now()
        const commitErr = await captureError(
          store.commit({ runId, worker: 'w#1', expectedSeq: 0, leaseMs: 5_000 }, async (tx) => {
            await tx.query(`INSERT INTO ${marksTable} (key) VALUES ($1)`, [rollbackKey])
            // 等锁超过 120ms，必须触发 PG 55P03 lock_not_available
            await tx.query(`UPDATE ${marksTable} SET key = key WHERE key = $1`, [markKey])
            return {
              result: null,
              checkpoint: { state: {}, node: END, status: 'done', step: { node: 'n1', update: {}, ms: 1 } },
            }
          }),
        )
        const elapsed = Date.now() - t0
        expect(commitErr?.code).toBe('55P03')
        expect(elapsed).toBeLessThan(1_500)

        // 先写入的 rollbackKey 必须随事务整体回滚
        const check = await pool.query(`SELECT 1 FROM ${marksTable} WHERE key = $1`, [rollbackKey])
        expect(check.rowCount).toBe(0)

        // 非 commit 方法（renew）遇到行锁同样受 lockTimeoutMs 约束返回 55P03
        await blocker.query(`SELECT id FROM agent_runs WHERE id = $1 FOR UPDATE`, [runId])
        const renewErr = await captureError(store.renew({ runId, worker: 'w#1', expectedSeq: 0, leaseMs: 60_000 }))
        expect(renewErr?.code).toBe('55P03')

        await blocker.query('ROLLBACK')
      } finally {
        blocker.release()
      }
    })

    it('剩余预算动态 statement_timeout 护栏：多条短语句累加超过 leaseMs 时按剩余预算取消（57014）并回滚', async () => {
      const store = new PgRunStore(pool, { lockTimeoutMs: 5_000, idleInTxTimeoutMs: 5_000 })
      const runId = runIdOf('budget-stmt')
      const leaseMs = 350
      await store.create({ id: runId, graph: `${pgPrefix}g`, graphVersion: 'g-1', startNode: 'n1', state: {} })
      await store.claim(runId, 'w#1', leaseMs)

      const rollbackKey = `${pgPrefix}budget-mark`
      const t0 = Date.now()
      let completedQueries = 0
      const err = await captureError(
        store.commit({ runId, worker: 'w#1', expectedSeq: 0, leaseMs }, async (tx) => {
          await tx.query(`INSERT INTO ${marksTable} (key) VALUES ($1)`, [rollbackKey])
          // 连续 4 条各 180ms（单条 < 350ms，累计 720ms > 350ms）：必须在中途被动态收紧的 statement_timeout 拦截
          for (let i = 0; i < 4; i++) {
            await tx.query('SELECT pg_sleep(0.18)')
            completedQueries += 1
          }
          return {
            result: null,
            checkpoint: { state: {}, node: END, status: 'done', step: { node: 'n1', update: {}, ms: 1 } },
          }
        }),
      )
      const elapsed = Date.now() - t0

      expect(err?.code).toBe('57014')
      expect(completedQueries).toBeLessThan(3)
      expect(elapsed).toBeLessThan(1_200)

      // 整体回滚，标记不可见且 step_count 保持 0
      const check = await pool.query(`SELECT 1 FROM ${marksTable} WHERE key = $1`, [rollbackKey])
      expect(check.rowCount).toBe(0)
      expect((await store.debugRead(runId))?.stepCount).toBe(0)
    })

    it('pg_cancel_backend 墙钟定时器（≤ leaseMs）强制取消活跃失控查询，且不误杀后续复用连接上的正常提交', async () => {
      const timeoutEvents: Array<{ runId: string; pid: number; budgetMs: number; kind: string }> = []
      const store = new PgRunStore(pool, {
        lockTimeoutMs: 5_000,
        idleInTxTimeoutMs: 5_000,
        onCommitTimeout: (info) => timeoutEvents.push(info),
      })
      const runId = runIdOf('cancel-timer')
      const leaseMs = 250
      await store.create({ id: runId, graph: `${pgPrefix}g`, graphVersion: 'g-1', startNode: 'n1', state: {} })
      await store.claim(runId, 'w#1', leaseMs)

      // 故意用多语句把 statement_timeout 抬高到 5000ms 再执行 pg_sleep(5)：
      // 此时 statement_timeout 已被绕过且后端处于 active（不触发 idle_in_transaction_session_timeout），
      // 唯一能中止它的是按 (pid, xact_start::text) 微秒精确匹配的 pg_cancel_backend 墙钟定时器！
      let leakedTx: PgTx | undefined
      const t0 = Date.now()
      const err = await captureError(
        store.commit({ runId, worker: 'w#1', expectedSeq: 0, leaseMs }, async (tx) => {
          leakedTx = tx
          await tx.query(`SET LOCAL statement_timeout = '5000ms'; SELECT pg_sleep(5);`)
          return {
            result: null,
            checkpoint: { state: {}, node: END, status: 'done', step: { node: 'n1', update: {}, ms: 1 } },
          }
        }),
      )
      const elapsed = Date.now() - t0

      expect(err?.code).toBe('57014')
      // PG 收到 pg_cancel_backend 时报 "canceling statement due to user request"（区别于 statement timeout）
      expect(err?.message).toMatch(/user request/i)
      expect(elapsed).toBeLessThan(1_500)
      expect(timeoutEvents.some((e) => e.runId === runId && e.kind === 'cancel_timer' && e.budgetMs <= leaseMs)).toBe(true)
      expect(leakedTx?.active).toBe(false)
      expect(await captureError(leakedTx!.query('SELECT 1'))).not.toBeNull()

      // 立刻在同一连接池上执行全新运行的全流程提交，验证连接池无残留损坏连接、无延迟 pg_cancel_backend 误杀
      const healthyId = runIdOf('after-cancel')
      expect(await store.create({ id: healthyId, graph: `${pgPrefix}g`, graphVersion: 'g-1', startNode: 'n1', state: { ok: 1 } })).toBe('created')
      expect(await store.claim(healthyId, 'w#ok', 60_000)).not.toBeNull()
      const ok = await store.commit({ runId: healthyId, worker: 'w#ok', expectedSeq: 0, leaseMs: 60_000 }, async (tx) => {
        await tx.query('SELECT 1')
        return {
          result: 'healthy',
          checkpoint: { state: { ok: 2 }, node: END, status: 'done', step: { node: 'n1', update: { ok: 2 }, ms: 1 } },
        }
      })
      expect(ok).toEqual({ ok: true, result: 'healthy' })
    })

    it('idle_in_transaction_session_timeout 护栏：事务内空闲触发 25P03 不崩进程、回滚写入并销毁损坏连接', async () => {
      // 设 idleInTxTimeoutMs (150ms) 显著小于 leaseMs (3000ms)，专门隔离验证 PG 25P03 路径
      const store = new PgRunStore(pool, { idleInTxTimeoutMs: 150, lockTimeoutMs: 2_000 })
      const runId = runIdOf('idle-in-tx')
      const rollbackKey = `${pgPrefix}idle-mark`
      await store.create({ id: runId, graph: `${pgPrefix}g`, graphVersion: 'g-1', startNode: 'n1', state: {} })
      await store.claim(runId, 'w#1', 3_000)

      const err = await captureError(
        store.commit({ runId, worker: 'w#1', expectedSeq: 0, leaseMs: 3_000 }, async (tx) => {
          await tx.query(`INSERT INTO ${marksTable} (key) VALUES ($1)`, [rollbackKey])
          // 事务内空闲 320ms > 150ms：PG 主动发 FATAL 25P03 并断开连接
          await sleep(320)
          return {
            result: 'should-fail',
            checkpoint: { state: { v: 1 }, node: END, status: 'done', step: { node: 'n1', update: { v: 1 }, ms: 1 } },
          }
        }),
      )

      expect(err?.code).toBe('25P03')
      // 副作用已随连接断开回滚，连接池后续查询正常
      const check = await pool.query(`SELECT 1 FROM ${marksTable} WHERE key = $1`, [rollbackKey])
      expect(check.rowCount).toBe(0)
      expect((await store.debugRead(runId))?.stepCount).toBe(0)
    })

    it('createPool 默认开启 TCP keepAlive 与 30s 会话级 idle_in_transaction_session_timeout，且非 commit SET LOCAL 不污染连接池', async () => {
      const checkPool = createPool(TEST_DATABASE_URL, { max: 1 })
      try {
        expect(checkPool.options.keepAlive).toBe(true)
        expect(checkPool.options.keepAliveInitialDelayMillis).toBe(10_000)
        const res = await checkPool.query<{ v: string }>(
          `SELECT current_setting('idle_in_transaction_session_timeout') AS v`,
        )
        expect(res.rows[0]?.v).toBe('30s')

        // 在单连接池上使用自定义 queryTimeoutMs 执行非 commit 操作，验证 SET LOCAL 事务结束后 statement_timeout 恢复原值零污染
        const beforeStmt = await checkPool.query<{ st: string; lt: string }>(
          `SELECT current_setting('statement_timeout') AS st, current_setting('lock_timeout') AS lt`,
        )
        const scopedStore = new PgRunStore(checkPool, { queryTimeoutMs: 1_234, lockTimeoutMs: 567 })
        await scopedStore.waitingVersions()
        const afterStmt = await checkPool.query<{ st: string; lt: string }>(
          `SELECT current_setting('statement_timeout') AS st, current_setting('lock_timeout') AS lt`,
        )
        expect(afterStmt.rows[0]).toEqual(beforeStmt.rows[0])
      } finally {
        await checkPool.end()
      }
    })
  })
})
