/**
 * V-AgentReviewer `BriefHost<PgTx>` 与 `AskHost<PgTx>` 宿主端口实现（Stage 2 Step 4）。
 *
 * 真相源：
 *  - `/Users/zy/Personal/aegis-reviewer/docs/HOST-INTEGRATION.md` §3.1、§3.3、§3.4
 *  - `/Users/zy/Personal/aegis-reviewer/src/runtime/briefGraph.ts`
 *  - `/Users/zy/Personal/aegis-reviewer/src/runtime/askGraph.ts`
 *  - `server/migrations/0015_agent_proposals_slot.sql`（收口 Step2 M-4）
 *
 * 核心设计说明（docs/LEARNING.md §2）：
 * 1. 多提案按序建卡与同 kind 共存（收口 Step2 M-4）：
 *    - `brief` 图单次最多产出 3 条提案（`LIMITS.proposals = 3`），且允许同 `kind` 多条并存
 *      （例如 2 张 `ops_ticket` 或 2 张 `collection`）；
 *    - `createProposals` 按 `state.proposals` 数组下标写 `slot = 0, 1, 2`，通过
 *      `ON CONFLICT (run_id, kind, slot) DO UPDATE ... RETURNING id` 兼顾同 kind 并存与重试幂等，
 *      严格按原序返回 `proposalIds`（长度必须与 `state.proposals.length` 一致）。
 * 2. 选择性执行人工批准的提案（HOST-INTEGRATION §3.3）：
 *    - `execute` 在 `PgTx` 内锁住该 `run_id` 下所有提案行，严格按 `state.humanDecision.approve` 白名单执行：
 *      - 未在 `approve` 中的提案仅翻转为 `dismissed`，绝不执行任何业务写入；
 *      - 已在 `approve` 中且尚未执行的提案翻转为 `confirmed`，并按 `kind` 在同一事务落库：
 *        * `announcement` → 写入 `admin_announcements` 并记 `admin_audit_logs`；
 *        * `collection` → 经确定性 slug `agent-<proposalId前12位>` 幂等建 `plaza_collections`，
 *          并从提案正文中提取反引号内的公开有效帖子 UUID 挂入 `plaza_collection_posts`（有有效帖即上线，否则存草稿）；
 *        * `ops_ticket` → 落结构化 `admin_audit_logs` 运维工单记录；
 *      - 全程只写本库 PG，所有 SQL 透传 `signal`，信号中止立即抛错回滚，绝不返回假成功。
 */
import crypto from 'node:crypto'
import type { AskHost, AskState, BriefHost, BriefState, ReadonlyToolPort } from 'aegis-reviewer'

import { isUuid } from '../services/signal.shared'
import { throwIfAborted } from './pgAbort'
import type { PgTx } from './pgRunStore'

export interface BriefAskHostDeps {
  tools: ReadonlyToolPort
  now: () => number
}

interface ProposalPayload {
  kind: 'collection' | 'announcement' | 'ops_ticket'
  title: string
  body: string
  refs: string[]
  sourceGraph: 'brief' | 'ask'
  postIds?: string[]
}

const UUID_IN_TEXT_RE = /\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/gi

function clipChars(text: string, max: number): string {
  const chars = [...text.trim()]
  return chars.length > max ? chars.slice(0, max).join('') : chars.join('')
}

/** 从 `collection` 提案正文提取反引号/文本中引用的帖子 UUID（去重保序，最多 50 条） */
function extractCandidatePostIds(body: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const match of body.matchAll(UUID_IN_TEXT_RE)) {
    const id = match[1]?.toLowerCase()
    if (id && !seen.has(id) && isUuid(id)) {
      seen.add(id)
      out.push(id)
      if (out.length >= 50) break
    }
  }
  return out
}

function deterministicCollectionSlug(proposalId: string): string {
  const hex = proposalId.replace(/-/g, '').toLowerCase().slice(0, 12)
  return `agent-${hex}`
}

async function createProposalsShared(
  sourceGraph: 'brief' | 'ask',
  state: Pick<BriefState | AskState, 'runId' | 'proposals'>,
  tx: PgTx,
  now: () => number,
  signal: AbortSignal,
): Promise<{ proposalIds: string[] }> {
  throwIfAborted(signal)
  const nowIso = new Date(now()).toISOString()
  const proposalIds: string[] = []

  for (let slot = 0; slot < state.proposals.length; slot += 1) {
    throwIfAborted(signal)
    const p = state.proposals[slot]!
    const candidatePostIds = p.kind === 'collection' ? extractCandidatePostIds(p.body) : []
    const payload: ProposalPayload = {
      kind: p.kind,
      title: p.title,
      body: p.body,
      refs: p.refs,
      sourceGraph,
      ...(candidatePostIds.length > 0 ? { postIds: candidatePostIds } : {}),
    }

    const res = await tx.query<{ id: string }>(
      `INSERT INTO public.agent_proposals
         (id, run_id, kind, slot, priority, payload_json, status, created_at)
       VALUES ($1::uuid, $2, $3, $4, 'normal', $5::jsonb, 'pending', $6::timestamptz)
       ON CONFLICT (run_id, kind, slot)
       DO UPDATE SET
         payload_json = CASE
           WHEN public.agent_proposals.status = 'pending' THEN EXCLUDED.payload_json
           ELSE public.agent_proposals.payload_json
         END
       RETURNING id`,
      [crypto.randomUUID(), state.runId, p.kind, slot, JSON.stringify(payload), nowIso],
      signal,
    )
    const id = res.rows[0]?.id
    if (!id) {
      throw new Error(`Failed to create ${sourceGraph} proposal at slot ${slot}`)
    }
    proposalIds.push(id)
  }

  throwIfAborted(signal)
  return { proposalIds }
}

async function executeProposalsShared(
  sourceGraph: 'brief' | 'ask',
  state: Pick<BriefState | AskState, 'runId' | 'humanDecision'>,
  tx: PgTx,
  now: () => number,
  signal: AbortSignal,
): Promise<void> {
  throwIfAborted(signal)
  const decision = state.humanDecision
  if (!decision) {
    throw new Error(`${sourceGraph} host execute called without humanDecision`)
  }
  const approvedSet = new Set(decision.approve)
  const nowIso = new Date(now()).toISOString()

  // 按 slot 升序锁住本次运行的全部提案行，保证顺序执行与幂等防护
  const rowsRes = await tx.query<{
    id: string
    kind: 'collection' | 'announcement' | 'ops_ticket' | 'content_moderation'
    slot: number
    payload_json: Partial<ProposalPayload>
    status: 'pending' | 'confirmed' | 'dismissed'
  }>(
    `SELECT id, kind, slot, payload_json, status
       FROM public.agent_proposals
      WHERE run_id = $1
      ORDER BY slot ASC, id ASC
      FOR UPDATE`,
    [state.runId],
    signal,
  )

  for (const row of rowsRes.rows) {
    throwIfAborted(signal)
    if (!approvedSet.has(row.id)) {
      // 未批准的提案只标 dismissed，绝不触发任何业务副作用
      if (row.status === 'pending') {
        await tx.query(
          `UPDATE public.agent_proposals
              SET status = 'dismissed',
                  decided_by = COALESCE(decided_by, $2),
                  decided_at = COALESCE(decided_at, $3::timestamptz)
            WHERE id = $1::uuid`,
          [row.id, decision.by, nowIso],
          signal,
        )
      }
      continue
    }

    // 契约约定（Step 6 后台裁决接口必守）：裁决接口只写 decision_note 并调用 runtime.resume()，
    // 绝不可在 execute 运行前提前把 status 置为 confirmed；此处的 confirmed 仅作 execute 重入幂等守卫。
    if (row.status === 'confirmed') continue

    await tx.query(
      `UPDATE public.agent_proposals
          SET status = 'confirmed',
              decided_by = COALESCE(decided_by, $2),
              decided_at = COALESCE(decided_at, $3::timestamptz)
        WHERE id = $1::uuid`,
      [row.id, decision.by, nowIso],
      signal,
    )

    const title = typeof row.payload_json?.title === 'string' && row.payload_json.title.trim()
      ? row.payload_json.title.trim()
      : '运营提案'
    const body = typeof row.payload_json?.body === 'string' && row.payload_json.body.trim()
      ? row.payload_json.body.trim()
      : title
    const refs = Array.isArray(row.payload_json?.refs) ? row.payload_json.refs : []

    if (row.kind === 'announcement') {
      const announcementId = crypto.randomUUID()
      await tx.query(
        `INSERT INTO public.admin_announcements
           (id, title, body, starts_at, ends_at, active, created_by, created_at, updated_at)
         VALUES ($1::uuid, $2, $3, $4::timestamptz, NULL, true, $5, $4::timestamptz, $4::timestamptz)`,
        [announcementId, clipChars(title, 60), clipChars(body, 500), nowIso, decision.by],
        signal,
      )
      await tx.query(
        `INSERT INTO public.admin_audit_logs (id, action, target_user_id, slice_id, meta, created_at)
         VALUES ($1::uuid, 'agent_proposal_announcement', $2::uuid, '', $3::jsonb, $4::timestamptz)`,
        [
          crypto.randomUUID(),
          announcementId,
          JSON.stringify({
            operator: decision.by,
            sourceGraph,
            runId: state.runId,
            proposalId: row.id,
            announcementId,
            refs,
          }),
          nowIso,
        ],
        signal,
      )
    } else if (row.kind === 'collection') {
      const candidateIds = Array.isArray(row.payload_json?.postIds)
        ? row.payload_json.postIds.filter((id): id is string => typeof id === 'string' && isUuid(id))
        : extractCandidatePostIds(body)

      // 仅挂载当前公开、非演示、未隐藏的有效帖子
      let validPostIds: string[] = []
      if (candidateIds.length > 0) {
        const validRes = await tx.query<{ id: string }>(
          `SELECT id FROM public.posts
            WHERE id = ANY($1::uuid[])
              AND is_demo = false
              AND auto_hidden = false`,
          [candidateIds],
          signal,
        )
        const validSet = new Set(validRes.rows.map((r) => r.id))
        validPostIds = candidateIds.filter((id) => validSet.has(id))
      }

      const collectionId = crypto.randomUUID()
      const slug = deterministicCollectionSlug(row.id)
      const active = validPostIds.length > 0
      const colRes = await tx.query<{ id: string }>(
        `INSERT INTO public.plaza_collections
           (id, slug, title, subtitle, cover_url, sort_order, active, created_by, created_at, updated_at)
         VALUES ($1::uuid, $2, $3, $4, NULL, 0, $5, $6, $7::timestamptz, $7::timestamptz)
         ON CONFLICT (slug) DO UPDATE SET updated_at = EXCLUDED.updated_at
         RETURNING id`,
        [collectionId, slug, clipChars(title, 40), clipChars(body, 120), active, decision.by, nowIso],
        signal,
      )
      const persistedCollectionId = colRes.rows[0]?.id ?? collectionId

      for (let pos = 0; pos < validPostIds.length; pos += 1) {
        await tx.query(
          `INSERT INTO public.plaza_collection_posts (collection_id, post_id, position, added_at)
           VALUES ($1::uuid, $2::uuid, $3, $4::timestamptz)
           ON CONFLICT (collection_id, post_id) DO NOTHING`,
          [persistedCollectionId, validPostIds[pos]!, pos, nowIso],
          signal,
        )
      }

      await tx.query(
        `INSERT INTO public.admin_audit_logs (id, action, target_user_id, slice_id, meta, created_at)
         VALUES ($1::uuid, 'agent_proposal_collection', $2::uuid, '', $3::jsonb, $4::timestamptz)`,
        [
          crypto.randomUUID(),
          persistedCollectionId,
          JSON.stringify({
            operator: decision.by,
            sourceGraph,
            runId: state.runId,
            proposalId: row.id,
            collectionId: persistedCollectionId,
            slug,
            active,
            postCount: validPostIds.length,
            refs,
          }),
          nowIso,
        ],
        signal,
      )
    } else if (row.kind === 'ops_ticket') {
      await tx.query(
        `INSERT INTO public.admin_audit_logs (id, action, target_user_id, slice_id, meta, created_at)
         VALUES ($1::uuid, 'agent_proposal_ops_ticket', $2::uuid, '', $3::jsonb, $4::timestamptz)`,
        [
          crypto.randomUUID(),
          row.id,
          JSON.stringify({
            operator: decision.by,
            sourceGraph,
            runId: state.runId,
            proposalId: row.id,
            title: clipChars(title, 60),
            refs,
          }),
          nowIso,
        ],
        signal,
      )
    }
  }

  throwIfAborted(signal)
}

export function createBriefHost(deps: BriefAskHostDeps): BriefHost<PgTx> {
  return {
    tools: deps.tools,
    createProposals: (state, tx, signal) => createProposalsShared('brief', state, tx, deps.now, signal),
    execute: (state, tx, signal) => executeProposalsShared('brief', state, tx, deps.now, signal),
  }
}

export function createAskHost(deps: BriefAskHostDeps): AskHost<PgTx> {
  return {
    tools: deps.tools,
    createProposals: (state, tx, signal) => createProposalsShared('ask', state, tx, deps.now, signal),
    execute: (state, tx, signal) => executeProposalsShared('ask', state, tx, deps.now, signal),
  }
}
