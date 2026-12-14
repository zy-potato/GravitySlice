/**
 * V-AgentReviewer `AuditHost<PgTx>` 宿主端口实现（Stage 2 Step 4）。
 *
 * 真相源：
 *  - `/Users/zy/Personal/aegis-reviewer/docs/HOST-INTEGRATION.md` §3.1、§3.2、§3.4
 *  - `/Users/zy/Personal/aegis-reviewer/docs/data/v-agent-reviewer.md` §3.4、§3.5、§4.2、§7.1、§8.2–§8.4
 *  - `/Users/zy/Personal/aegis-reviewer/src/runtime/auditGraph.ts`
 *
 * 核心设计说明（docs/LEARNING.md §2）：
 * 1. 公域只读与零原文落库（HOST-INTEGRATION §3.2 & §8）：
 *    - `loadTarget` / `targetStatus` / `authorSignals` 全部走 `gs_agent_ro` 独立只读池 + 事务内
 *      `SET LOCAL app.agent_author_salt` 查询 `v_agent_*` 脱敏视图，物理阻断私域表（私信/接头/资料）、
 *      `user_id` 与任何坐标/网格列进入审核链路；
 *    - 原文只在 `loadTarget` 返回给 `auditGraph` 的 `sanitize` 节点，宿主绝不另存原文。
 * 2. 方案 B 熔断与隐藏原子事务（契约 §4.2、§8.4）：
 *    - `breakerAndHide` 在 `PgRunStore.commit` 的同一 `PgTx` 内顺序执行：
 *      `pg_advisory_xact_lock(AGENT_BREAKER_LOCK_KEY)` 串行化并发 L2 → 检查最近 `trip`/`reset` →
 *      统计 10 分钟滑动窗口隐藏数与公开发布量（`hides >= 5` 或 `published >= 20 且 hides >= 10%` 则写 `trip` 熔断）→
 *      按 `contentVersion` 匹配置 `auto_hidden = true` → 写 `agent_breaker_events(kind='hide')`（由 `(run_id) WHERE kind='hide'`
 *      部分唯一索引幂等兜底）；任一环节抛错或 fencing 失败均与 checkpoint 整体回滚。
 * 3. 提案幂等与信号中止 fail-closed（HOST-INTEGRATION §3.1）：
 *    - `createProposal` 经 `(run_id, kind, slot=0)` 唯一索引做 `ON CONFLICT DO UPDATE` 幂等建卡（死信重入可升为 `high`，
 *      但不覆盖已人工裁决的卡片）；所有副作用查询均透传 `signal`，信号触发后强制抛错，绝不返回假成功。
 * 4. 人工裁决执行与 `superseded` / `deleted` / `canUnhide` 边界（契约 §3.5、§7.1）：
 *    - `execute` 先在同一 `PgTx` 更新提案状态，再按 `state.target.contentVersion` 与当前版本比对：
 *      - `confirm` 遇 `deleted` 不再处置；遇 `superseded` 只保持原状态不下架新版本（新版本由自己的运行审）；
 *        命中当前版本则隐藏帖子/评论或下架信号，并在同事务写 `notifications` 与 `admin_audit_logs`（零外部 Redis/HTTP 调用）；
 *      - `dismiss` 遇 `deleted` 不恢复；遇 `live` 或 `superseded` 统一走 `tryUnhideTarget`（§3.5 三条件 `canUnhide`），
 *        保证新版本待审提案、云审任务或 ≥3 举报均会拦住误恢复。
 */
import crypto from 'node:crypto'
import type { FastifyBaseLogger } from 'fastify'
import type { Pool } from 'pg'
import {
  PUBLIC_TARGET_TYPES,
  type AuditHost,
  type AuditState,
  type ReviewTarget,
  type TargetLoad,
} from 'aegis-reviewer'

import type { ServerConfig } from '../config'
import { isUuid } from '../services/signal.shared'
import { tryUnhideTarget } from './canUnhide'
import { assertNonEmptySalt, throwIfAborted, withAbortableTx } from './pgAbort'
import type { PgTx } from './pgRunStore'

/** 方案 B 熔断事务级咨询锁键（与 migration 锁 72839104 隔离，杜绝锁键碰撞） */
export const AGENT_BREAKER_LOCK_KEY = 81920451
export const AGENT_BREAKER_WINDOW_MS = 10 * 60_000
export const AGENT_BREAKER_MAX_HIDES = 5
export const AGENT_BREAKER_MIN_PUBLISHED_FOR_RATIO = 20
export const AGENT_BREAKER_MAX_RATIO = 0.1

const PUBLIC_TARGET_SET: ReadonlySet<string> = new Set(PUBLIC_TARGET_TYPES)

export interface AuditHostDeps {
  /** `gs_agent_ro` 独立只读池：用于 `loadTarget` / `targetStatus` / `authorSignals` 查 `v_agent_*` 脱敏视图 */
  roPool: Pool
  config: ServerConfig
  now: () => number
  /** 可选结构化日志器：熔断触发 `trip` 时输出告警（不含原文/PII，契约 §4.2） */
  logger?: FastifyBaseLogger
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

function assertPublicTarget(target: ReviewTarget): void {
  if (!PUBLIC_TARGET_SET.has(target.type)) {
    const err = new Error('AGENT_PRIVATE_SCOPE') as Error & { code: string }
    err.code = 'AGENT_PRIVATE_SCOPE'
    throw err
  }
}

/** 按 Unicode 码位安全截断，避免 UTF-16 `.slice` 切半 Emoji 产生孤立代理项导致 PG `::jsonb` 报 `22P02` */
function clipCodePoints(text: string, max: number): string {
  const chars = [...text]
  return chars.length > max ? chars.slice(0, max).join('') : text
}

/** 构造帖子公开文本（标题 + 正文 + 标签），严禁包含坐标或作者标识 */
function formatPostPublicText(title: string | null, text: string, tags: readonly string[] | null): string {
  const parts: string[] = []
  if (title && title.trim()) parts.push(title.trim())
  if (text && text.trim()) parts.push(text.trim())
  if (tags && tags.length > 0) {
    const cleanTags = tags.map((t) => t.trim()).filter(Boolean).map((t) => `#${t}`)
    if (cleanTags.length > 0) parts.push(cleanTags.join(' '))
  }
  return parts.join('\n')
}

/** 在 `PgTx` 内直接写入系统通知行（零外部 Redis/HTTP 调用，严格遵守契约 §8.4 同事务边界） */
async function insertSystemNotificationInTx(
  tx: PgTx,
  recipientId: string,
  title: string,
  body: string,
  nowIso: string,
  signal: AbortSignal,
): Promise<void> {
  if (!isUuid(recipientId)) return
  const uRes = await tx.query<{ is_demo: boolean }>(
    `SELECT is_demo FROM public.users WHERE id = $1::uuid`,
    [recipientId],
    signal,
  )
  if (!uRes.rows[0] || uRes.rows[0].is_demo) return
  await tx.query(
    `INSERT INTO public.notifications (id, recipient_id, kind, system_title, system_body, read, created_at, updated_at)
     VALUES ($1::uuid, $2::uuid, 'system', $3, $4, false, $5::timestamptz, $5::timestamptz)`,
    [crypto.randomUUID(), recipientId, title, body, nowIso],
    signal,
  )
}

export function createAuditHost(deps: AuditHostDeps): Omit<AuditHost<PgTx>, 'mode'> {
  const { roPool, config, now, logger } = deps

  const withRoSalt = <T>(signal: AbortSignal, fn: Parameters<typeof withAbortableTx<T>>[2]): Promise<T> => {
    const salt = assertNonEmptySalt(config.agentAuthorSalt)
    return withAbortableTx(roPool, signal, fn, {
      readOnly: true,
      authorSalt: salt,
      statementTimeoutMs: 10_000,
      cancelPool: roPool,
    })
  }

  return {
    async loadTarget(target, signal): Promise<TargetLoad> {
      throwIfAborted(signal)
      assertPublicTarget(target)
      if (!isUuid(target.id)) return { status: 'deleted' }

      return withRoSalt(signal, async (client) => {
        if (target.type === 'post') {
          const res = await client.query<{
            author_ref: string
            title: string | null
            text: string
            tags: string[]
            edit_count: number
          }>(
            `SELECT author_ref, title, text, tags, edit_count
               FROM public.v_agent_public_posts
              WHERE id = $1::uuid
              LIMIT 1`,
            [target.id],
          )
          const row = res.rows[0]
          if (!row) return { status: 'deleted' }
          if (Number(row.edit_count) !== target.contentVersion) return { status: 'superseded' }
          return {
            status: 'ok',
            text: formatPostPublicText(row.title, row.text, row.tags),
            authorRef: row.author_ref,
          }
        }

        if (target.type === 'comment') {
          const res = await client.query<{ author_ref: string; text: string }>(
            `SELECT author_ref, text
               FROM public.v_agent_public_comments
              WHERE id = $1::uuid
              LIMIT 1`,
            [target.id],
          )
          const row = res.rows[0]
          if (!row) return { status: 'deleted' }
          if (target.contentVersion !== 0) return { status: 'superseded' }
          return { status: 'ok', text: row.text, authorRef: row.author_ref }
        }

        // signal：脱敏视图物理不含 lat_grid / lng_grid / geom / visitor_id
        const res = await client.query<{
          author_ref: string
          note: string
          place_label: string
          status: string
          expires_at: Date | string
        }>(
          `SELECT author_ref, note, place_label, status, expires_at
             FROM public.v_agent_public_signals
            WHERE id = $1::uuid
            LIMIT 1`,
          [target.id],
        )
        const row = res.rows[0]
        if (!row || row.status === 'removed') return { status: 'deleted' }
        if (row.status !== 'active' || Date.parse(toIso(row.expires_at)) <= now()) {
          return { status: 'expired' }
        }
        if (target.contentVersion !== 0) return { status: 'superseded' }
        const text = [row.note, row.place_label].filter((s) => typeof s === 'string' && s.trim().length > 0).join('\n')
        return { status: 'ok', text, authorRef: row.author_ref }
      })
    },

    async targetStatus(target, signal): Promise<'live' | 'deleted' | 'expired' | 'superseded'> {
      throwIfAborted(signal)
      assertPublicTarget(target)
      if (!isUuid(target.id)) return 'deleted'

      return withRoSalt(signal, async (client) => {
        if (target.type === 'post') {
          const res = await client.query<{ edit_count: number }>(
            `SELECT edit_count FROM public.v_agent_public_posts WHERE id = $1::uuid LIMIT 1`,
            [target.id],
          )
          const row = res.rows[0]
          if (!row) return 'deleted'
          return Number(row.edit_count) === target.contentVersion ? 'live' : 'superseded'
        }

        if (target.type === 'comment') {
          const res = await client.query<{ id: string }>(
            `SELECT id FROM public.v_agent_public_comments WHERE id = $1::uuid LIMIT 1`,
            [target.id],
          )
          if (!res.rows[0]) return 'deleted'
          return target.contentVersion === 0 ? 'live' : 'superseded'
        }

        const res = await client.query<{ status: string; expires_at: Date | string }>(
          `SELECT status, expires_at FROM public.v_agent_public_signals WHERE id = $1::uuid LIMIT 1`,
          [target.id],
        )
        const row = res.rows[0]
        if (!row || row.status === 'removed') return 'deleted'
        if (row.status !== 'active' || Date.parse(toIso(row.expires_at)) <= now()) return 'expired'
        return target.contentVersion === 0 ? 'live' : 'superseded'
      })
    },

    async authorSignals(authorRef, signal) {
      throwIfAborted(signal)
      if (!authorRef || authorRef.trim().length === 0) return null

      return withRoSalt(signal, async (client) => {
        const res = await client.query<{
          account_age_hours: number
          upheld_reports_30d: number
          rejected_content_30d: number
        }>(
          `SELECT account_age_hours, upheld_reports_30d, rejected_content_30d
             FROM public.v_agent_author_compliance
            WHERE author_ref = $1
            LIMIT 1`,
          [authorRef],
        )
        const row = res.rows[0]
        if (!row) return null
        return {
          accountAgeHours: Number(row.account_age_hours),
          upheldReports30d: Number(row.upheld_reports_30d),
          rejectedContent30d: Number(row.rejected_content_30d),
        }
      })
    },

    async breakerAndHide(state: AuditState, tx: PgTx, signal: AbortSignal) {
      throwIfAborted(signal)
      if (state.target.type !== 'post' && state.target.type !== 'comment') {
        throw new Error(`breakerAndHide only supports post/comment, got ${state.target.type}`)
      }
      if (!isUuid(state.target.id)) {
        return { breaker: 'pass', hidden: false }
      }

      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()
      const windowStartIso = new Date(nowMs - AGENT_BREAKER_WINDOW_MS).toISOString()

      // 1. 事务级咨询锁：串行化多并发 L2 熔断判定与隐藏写入，杜绝击穿绝对上限 N=5（契约 §4.2）
      await tx.query(`SELECT pg_advisory_xact_lock($1)`, [AGENT_BREAKER_LOCK_KEY], signal)

      // 2. 幂等检查：若同一 runId 已有 hide 事件（例如极端重放），直接返回已隐藏不重复计数
      const existingHide = await tx.query<{ id: string }>(
        `SELECT id FROM public.agent_breaker_events WHERE kind = 'hide' AND run_id = $1 LIMIT 1`,
        [state.runId],
        signal,
      )
      if (existingHide.rows[0]) {
        throwIfAborted(signal)
        return { breaker: 'pass', hidden: true }
      }

      // 3. 持久化熔断状态：以最近一条 trip/reset 判定，熔断后必须人工 reset 才能恢复；
      // 若窗口内发生过人工 reset，则 hide 计数从 lastResetAt 起算，避免复位后立刻被旧 hide 二次熔断（M-1）
      const stateRes = await tx.query<{ kind: 'trip' | 'reset'; created_at: Date | string }>(
        `SELECT kind, created_at FROM public.agent_breaker_events
          WHERE kind IN ('trip', 'reset')
          ORDER BY created_at DESC, id DESC
          LIMIT 1`,
        undefined,
        signal,
      )
      const latestState = stateRes.rows[0]
      if (latestState?.kind === 'trip') {
        throwIfAborted(signal)
        return { breaker: 'tripped', hidden: false }
      }
      const hideWindowStartIso =
        latestState?.kind === 'reset' && Date.parse(toIso(latestState.created_at)) > nowMs - AGENT_BREAKER_WINDOW_MS
          ? toIso(latestState.created_at)
          : windowStartIso

      // 4. 10 分钟滑动窗口统计隐藏数（受 lastResetAt 截断）与公开发布量（帖子 + 评论，排除演示数据）
      const winRes = await tx.query<{ hides: number; published: number }>(
        `SELECT
           (SELECT COUNT(*)::int FROM public.agent_breaker_events
             WHERE kind = 'hide' AND created_at >= $2::timestamptz) AS hides,
           (
             (SELECT COUNT(*)::int FROM public.posts
               WHERE is_demo = false AND created_at >= $1::timestamptz)
             +
             (SELECT COUNT(*)::int FROM public.post_comments c
               JOIN public.posts p ON p.id = c.post_id
               WHERE p.is_demo = false AND c.created_at >= $1::timestamptz)
           ) AS published`,
        [windowStartIso, hideWindowStartIso],
        signal,
      )
      const hides = Number(winRes.rows[0]?.hides ?? 0)
      const published = Number(winRes.rows[0]?.published ?? 0)
      const overAbsolute = hides >= AGENT_BREAKER_MAX_HIDES
      const overRatio =
        published >= AGENT_BREAKER_MIN_PUBLISHED_FOR_RATIO &&
        hides >= published * AGENT_BREAKER_MAX_RATIO

      if (overAbsolute || overRatio) {
        await tx.query(
          `INSERT INTO public.agent_breaker_events (id, kind, run_id, actor, created_at)
           VALUES ($1::uuid, 'trip', $2, 'agent', $3::timestamptz)`,
          [crypto.randomUUID(), state.runId, nowIso],
          signal,
        )
        logger?.warn(
          { runId: state.runId, hides, published },
          'Agent breaker tripped; switching to propose-only mode until manual reset',
        )
        throwIfAborted(signal)
        return { breaker: 'tripped', hidden: false }
      }

      // 5. 同事务置 auto_hidden = true（按当前 contentVersion 匹配，不误伤并发编辑后的新版本）
      let didHide = false
      if (state.target.type === 'post') {
        const upd = await tx.query<{ id: string }>(
          `UPDATE public.posts
              SET auto_hidden = true
            WHERE id = $1::uuid
              AND is_demo = false
              AND edit_count = $2
            RETURNING id`,
          [state.target.id, state.target.contentVersion],
          signal,
        )
        didHide = upd.rowCount === 1
      } else if (state.target.contentVersion === 0) {
        const upd = await tx.query<{ post_id: string }>(
          `UPDATE public.post_comments c
              SET auto_hidden = true
             FROM public.posts p
            WHERE c.id = $1::uuid
              AND p.id = c.post_id
              AND p.is_demo = false
            RETURNING c.post_id`,
          [state.target.id],
          signal,
        )
        const hiddenPostId = upd.rows[0]?.post_id
        if (hiddenPostId) {
          didHide = true
          await tx.query(
            `UPDATE public.posts
                SET comment_count = (SELECT COUNT(*)::int FROM public.post_comments WHERE post_id = $1::uuid AND auto_hidden = false)
              WHERE id = $1::uuid`,
            [hiddenPostId],
            signal,
          )
        }
      }

      if (!didHide) {
        throwIfAborted(signal)
        return { breaker: 'pass', hidden: false }
      }

      // 6. 写入 hide 事件（(run_id) WHERE kind = 'hide' 部分唯一索引兜底幂等）
      await tx.query(
        `INSERT INTO public.agent_breaker_events (id, kind, run_id, actor, created_at)
         VALUES ($1::uuid, 'hide', $2, 'agent', $3::timestamptz)
         ON CONFLICT (run_id) WHERE kind = 'hide' DO NOTHING`,
        [crypto.randomUUID(), state.runId, nowIso],
        signal,
      )
      throwIfAborted(signal)
      return { breaker: 'pass', hidden: true }
    },

    async createProposal(state, tx, o, signal) {
      throwIfAborted(signal)
      assertPublicTarget(state.target)
      const nowIso = new Date(now()).toISOString()

      // payload 仅保存已脱敏摘要与结构化路由元数据，绝不写入原文、坐标或 PII
      const l2Ok = state.l2 && !('failed' in state.l2) ? state.l2 : null
      const payload = {
        target: {
          type: state.target.type,
          id: state.target.id,
          contentVersion: state.target.contentVersion,
        },
        authorRef: state.snapshot?.authorRef ?? null,
        sanitizedSnippet: state.snapshot?.text ? clipCodePoints(state.snapshot.text, 200) : null,
        route: state.finalRoute ?? (o.deadLetter ? 'escalate' : null),
        mergeRule: state.merge?.rule ?? null,
        labels: l2Ok ? l2Ok.labels : [],
        l2Reason: l2Ok ? l2Ok.reason : null,
        reasons: state.reasons,
        hidden: state.hidden === true,
        breaker: state.breaker ?? null,
        ...(o.deadLetter ? { deadLetter: o.deadLetter } : {}),
      }

      // audit 图固定 slot = 0；经 (run_id, kind, slot) 唯一索引兜底幂等，死信重入可升为 high 但不覆盖已裁决卡
      const res = await tx.query<{ id: string }>(
        `INSERT INTO public.agent_proposals
           (id, run_id, kind, slot, priority, payload_json, status, created_at)
         VALUES ($1::uuid, $2, 'content_moderation', 0, $3, $4::jsonb, 'pending', $5::timestamptz)
         ON CONFLICT (run_id, kind, slot)
         DO UPDATE SET
           priority = CASE
             WHEN public.agent_proposals.priority = 'high' OR EXCLUDED.priority = 'high' THEN 'high'
             ELSE public.agent_proposals.priority
           END,
           payload_json = CASE
             WHEN public.agent_proposals.status = 'pending' THEN EXCLUDED.payload_json
             ELSE public.agent_proposals.payload_json
           END
         RETURNING id`,
        [crypto.randomUUID(), state.runId, o.priority, JSON.stringify(payload), nowIso],
        signal,
      )
      throwIfAborted(signal)
      const proposalId = res.rows[0]?.id
      if (!proposalId) {
        throw new Error('Failed to upsert audit content_moderation proposal')
      }
      return { proposalId }
    },

    async execute(state, tx, signal) {
      throwIfAborted(signal)
      assertPublicTarget(state.target)
      const decision = state.humanDecision
      if (!decision) {
        throw new Error('AuditHost.execute called without humanDecision')
      }
      const nowIso = new Date(now()).toISOString()
      const nextStatus = decision.decision === 'confirm' ? 'confirmed' : 'dismissed'
      const nextMark = decision.mark ?? (decision.decision === 'dismiss' ? 'false_positive' : null)

      // 1. 先更新本提案状态：确保后续 dismiss 走 canUnhide 时不会被自己这条 pending 提案误拦
      let resolvedProposalId: string | null =
        state.proposalId && isUuid(state.proposalId) ? state.proposalId : null
      if (resolvedProposalId) {
        await tx.query(
          `UPDATE public.agent_proposals
              SET status = $2,
                  decided_by = COALESCE(decided_by, $3),
                  mark = COALESCE($4, mark),
                  decided_at = COALESCE(decided_at, $5::timestamptz)
            WHERE id = $1::uuid
              AND run_id = $6`,
          [resolvedProposalId, nextStatus, decision.by, nextMark, nowIso, state.runId],
          signal,
        )
      } else {
        const pRes = await tx.query<{ id: string }>(
          `UPDATE public.agent_proposals
              SET status = $2,
                  decided_by = COALESCE(decided_by, $3),
                  mark = COALESCE($4, mark),
                  decided_at = COALESCE(decided_at, $5::timestamptz)
            WHERE run_id = $1
              AND kind = 'content_moderation'
              AND slot = 0
            RETURNING id`,
          [state.runId, nextStatus, decision.by, nextMark, nowIso],
          signal,
        )
        resolvedProposalId = pRes.rows[0]?.id ?? null
      }

      let outcome: string
      let targetAuthorId: string | null = null

      // 2. 按人工裁决 + contentVersion 自判执行（HOST-INTEGRATION §3.2、契约 §3.5 & §7.1）
      if (isUuid(state.target.id)) {
        if (decision.decision === 'confirm') {
          if (state.target.type === 'post') {
            const cur = await tx.query<{ author_id: string; edit_count: number; auto_hidden: boolean }>(
              `SELECT author_id, edit_count, auto_hidden
                 FROM public.posts
                WHERE id = $1::uuid AND is_demo = false
                FOR UPDATE`,
              [state.target.id],
              signal,
            )
            const row = cur.rows[0]
            if (!row) {
              outcome = 'deleted_noop'
            } else {
              targetAuthorId = row.author_id
              if (Number(row.edit_count) !== state.target.contentVersion) {
                // superseded：只保持当前隐藏状态，不下架新版本（新版本由其自身 run 审核）
                outcome = 'superseded_kept'
              } else {
                await tx.query(
                  `UPDATE public.posts SET auto_hidden = true WHERE id = $1::uuid`,
                  [state.target.id],
                  signal,
                )
                await insertSystemNotificationInTx(
                  tx,
                  row.author_id,
                  '内容安全审核通知',
                  '你发布的帖子经人工复核不符合社区规范，已被下架隐藏。',
                  nowIso,
                  signal,
                )
                outcome = 'hidden'
              }
            }
          } else if (state.target.type === 'comment') {
            const cur = await tx.query<{ author_id: string; post_id: string }>(
              `SELECT c.author_id, c.post_id
                 FROM public.post_comments c
                 JOIN public.posts p ON p.id = c.post_id
                WHERE c.id = $1::uuid AND p.is_demo = false
                FOR UPDATE OF c`,
              [state.target.id],
              signal,
            )
            const row = cur.rows[0]
            if (!row) {
              outcome = 'deleted_noop'
            } else {
              targetAuthorId = row.author_id
              if (state.target.contentVersion !== 0) {
                outcome = 'superseded_kept'
              } else {
                await tx.query(
                  `UPDATE public.post_comments SET auto_hidden = true WHERE id = $1::uuid`,
                  [state.target.id],
                  signal,
                )
                await tx.query(
                  `UPDATE public.posts
                      SET comment_count = (SELECT COUNT(*)::int FROM public.post_comments WHERE post_id = $1::uuid AND auto_hidden = false)
                    WHERE id = $1::uuid`,
                  [row.post_id],
                  signal,
                )
                await insertSystemNotificationInTx(
                  tx,
                  row.author_id,
                  '内容安全审核通知',
                  '你发布的评论经人工复核不符合社区规范，已被下架隐藏。',
                  nowIso,
                  signal,
                )
                outcome = 'hidden'
              }
            }
          } else {
            // signal 无 auto_hidden 列，人工 confirm 走下架（status='removed'）
            const cur = await tx.query<{ visitor_id: string; status: string }>(
              `SELECT visitor_id, status
                 FROM public.signals
                WHERE id = $1::uuid AND is_demo = false
                FOR UPDATE`,
              [state.target.id],
              signal,
            )
            const row = cur.rows[0]
            if (!row || row.status === 'removed') {
              outcome = 'deleted_noop'
            } else {
              targetAuthorId = row.visitor_id
              if (state.target.contentVersion !== 0) {
                outcome = 'superseded_kept'
              } else {
                await tx.query(
                  `UPDATE public.signals
                      SET status = 'removed', ended_at = COALESCE(ended_at, $2::timestamptz)
                    WHERE id = $1::uuid AND status <> 'removed'`,
                  [state.target.id, nowIso],
                  signal,
                )
                await insertSystemNotificationInTx(
                  tx,
                  row.visitor_id,
                  '内容安全审核通知',
                  '你发起的信号经人工复核不符合社区规范，已被下架处理。',
                  nowIso,
                  signal,
                )
                outcome = 'removed'
              }
            }
          }
        } else {
          // dismiss：遇 deleted 不恢复；post/comment（含 superseded）照常走 §3.5 统一 canUnhide
          if (state.target.type === 'signal') {
            outcome = 'signal_dismissed'
          } else {
            if (state.target.type === 'post') {
              const pRes = await tx.query<{ author_id: string }>(
                `SELECT author_id FROM public.posts WHERE id = $1::uuid AND is_demo = false FOR UPDATE`,
                [state.target.id],
                signal,
              )
              targetAuthorId = pRes.rows[0]?.author_id ?? null
            } else {
              const cRes = await tx.query<{ author_id: string }>(
                `SELECT c.author_id
                   FROM public.post_comments c
                   JOIN public.posts p ON p.id = c.post_id
                  WHERE c.id = $1::uuid AND p.is_demo = false
                  FOR UPDATE OF c`,
                [state.target.id],
                signal,
              )
              targetAuthorId = cRes.rows[0]?.author_id ?? null
            }

            if (!targetAuthorId) {
              outcome = 'deleted_noop'
            } else {
              const unhidden = await tryUnhideTarget(
                tx,
                { type: state.target.type, id: state.target.id },
                {
                  ...(resolvedProposalId ? { excludeProposalId: resolvedProposalId } : {}),
                  signal,
                },
              )
              outcome = unhidden ? 'unhidden' : 'kept_hidden_or_visible'
            }
          }
        }
      } else {
        outcome = 'deleted_noop'
      }

      // 3. 写后台审计日志（同事务提交，零原文、零 PII）
      let auditSliceId = ''
      if (targetAuthorId) {
        const uRes = await tx.query<{ slice_id: string | null }>(
          `SELECT slice_id FROM public.users WHERE id = $1::uuid`,
          [targetAuthorId],
          signal,
        )
        auditSliceId = uRes.rows[0]?.slice_id ?? ''
      }
      const auditTargetUserId = targetAuthorId ?? resolvedProposalId ?? crypto.randomUUID()
      await tx.query(
        `INSERT INTO public.admin_audit_logs (id, action, target_user_id, slice_id, meta, created_at)
         VALUES ($1::uuid, $2, $3::uuid, $4, $5::jsonb, $6::timestamptz)`,
        [
          crypto.randomUUID(),
          decision.decision === 'confirm' ? 'agent_audit_confirm' : 'agent_audit_dismiss',
          auditTargetUserId,
          auditSliceId,
          JSON.stringify({
            operator: decision.by,
            runId: state.runId,
            proposalId: resolvedProposalId,
            targetType: state.target.type,
            targetId: state.target.id,
            contentVersion: state.target.contentVersion,
            decision: decision.decision,
            mark: nextMark,
            outcome,
          }),
          nowIso,
        ],
        signal,
      )
      throwIfAborted(signal)
    },
  }
}
