/**
 * Agent 与云审共用的统一取消隐藏条件 `canUnhide`（契约 v1.3.17 §3.5、§10）。
 *
 * 设计说明（docs/LEARNING.md §2）：
 * 1. 单一事实来源，消除双通道互相「误放行」竞态：
 *    - 过去仅 `moderation/index.ts` 在放行机审任务时检查 `moderation_tasks` 与举报数，不感知 Agent 提案；
 *    - 现在云审 `decideTask('approve')` 与 Agent `AuditHost.execute('dismiss')` 共用同一份三条件 SQL：
 *      ① 同一目标（帖子含关联 `post_image` / `video_poster`）无 `pending` / `rejected` 的 `moderation_tasks`；
 *      ② 同一目标（跨全部 `content_version`）无 `pending` / `confirmed` 的 `content_moderation` 提案；
 *         如此一来，即便旧版本提案被 `dismiss`（或云审任务被 `approve`），只要存在新版本的待审提案或已确认违规提案，
 *         均绝不会把内容错误恢复可见（HOST-INTEGRATION §3.2 `superseded` 语义天然成立）；
 *      ③ 目标举报总数严格小于 `POST_AUTO_HIDE_REPORTS` / `COMMENT_AUTO_HIDE_REPORTS`（均为 3）。
 * 2. 原子条件 UPDATE：
 *    - `tryUnhideTarget` 在调用方事务内直接把三条件放进 `UPDATE ... SET auto_hidden = false WHERE ...` 的
 *      WHERE 子句（无需额外先读后写），对评论恢复同步刷新 `posts.comment_count` 保持计数一致。
 */
import type { QueryResult, QueryResultRow } from 'pg'

import { COMMENT_AUTO_HIDE_REPORTS, POST_AUTO_HIDE_REPORTS } from '../services/plaza.shared'
import { isUuid } from '../services/signal.shared'
import { throwIfAborted } from './pgAbort'

export interface AgentQueryable {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
    signal?: AbortSignal,
  ): Promise<QueryResult<R>>
}

export interface UnhideTarget {
  type: 'post' | 'comment'
  id: string
}

export interface UnhideOptions {
  /** 云审 `decideTask('approve')` 排除正在放行的当前机审任务 */
  excludeModerationTaskId?: string
  /** Agent `execute('dismiss')` 排除正在驳回的当前提案 */
  excludeProposalId?: string
  signal?: AbortSignal
}

const POST_CAN_UNHIDE_PREDICATE = `
  (SELECT COUNT(*) FROM reports WHERE target_type = 'post' AND target_id = $1::uuid) < $2
  AND NOT EXISTS (
    SELECT 1 FROM moderation_tasks mt
    WHERE ($3::uuid IS NULL OR mt.id <> $3::uuid)
      AND mt.status IN ('pending', 'rejected')
      AND (
        (mt.target_type = 'post' AND mt.target_id = $1::text)
        OR (mt.target_type = 'post_image' AND mt.target_id IN (SELECT id::text FROM post_images WHERE post_id = $1::uuid))
        OR (mt.target_type = 'video_poster' AND mt.target_id IN (SELECT id::text FROM media_videos WHERE post_id = $1::uuid))
      )
  )
  AND NOT EXISTS (
    SELECT 1
    FROM agent_proposals ap
    JOIN agent_runs ar ON ar.id = ap.run_id
    WHERE ($4::uuid IS NULL OR ap.id <> $4::uuid)
      AND ap.kind = 'content_moderation'
      AND ap.status IN ('pending', 'confirmed')
      AND ar.target_type = 'post'
      AND ar.target_id = $1::text
  )
`

const COMMENT_CAN_UNHIDE_PREDICATE = `
  (SELECT COUNT(*) FROM reports WHERE target_type = 'comment' AND target_id = $1::uuid) < $2
  AND NOT EXISTS (
    SELECT 1 FROM moderation_tasks mt
    WHERE ($3::uuid IS NULL OR mt.id <> $3::uuid)
      AND mt.target_type = 'comment'
      AND mt.target_id = $1::text
      AND mt.status IN ('pending', 'rejected')
  )
  AND NOT EXISTS (
    SELECT 1
    FROM agent_proposals ap
    JOIN agent_runs ar ON ar.id = ap.run_id
    WHERE ($4::uuid IS NULL OR ap.id <> $4::uuid)
      AND ap.kind = 'content_moderation'
      AND ap.status IN ('pending', 'confirmed')
      AND ar.target_type = 'comment'
      AND ar.target_id = $1::text
  )
`

function normalizeOptionalUuid(id: string | undefined): string | null {
  return id && isUuid(id) ? id : null
}

/** 仅判定当前事务快照下 `canUnhide(target)` 是否全部满足（不修改数据） */
export async function canUnhideTarget(
  db: AgentQueryable,
  target: UnhideTarget,
  options: UnhideOptions = {},
): Promise<boolean> {
  throwIfAborted(options.signal)
  if (!isUuid(target.id)) return false
  const exclMod = normalizeOptionalUuid(options.excludeModerationTaskId)
  const exclProp = normalizeOptionalUuid(options.excludeProposalId)

  if (target.type === 'post') {
    const res = await db.query<{ ok: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM posts p
         WHERE p.id = $1::uuid
           AND p.is_demo = false
           AND ${POST_CAN_UNHIDE_PREDICATE}
       ) AS ok`,
      [target.id, POST_AUTO_HIDE_REPORTS, exclMod, exclProp],
      options.signal,
    )
    throwIfAborted(options.signal)
    return res.rows[0]?.ok === true
  }

  const res = await db.query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM post_comments c
       JOIN posts p ON p.id = c.post_id
       WHERE c.id = $1::uuid
         AND p.is_demo = false
         AND ${COMMENT_CAN_UNHIDE_PREDICATE}
     ) AS ok`,
    [target.id, COMMENT_AUTO_HIDE_REPORTS, exclMod, exclProp],
    options.signal,
  )
  throwIfAborted(options.signal)
  return res.rows[0]?.ok === true
}

/**
 * 原子尝试恢复可见性（`auto_hidden: true -> false`）：
 * 仅当三条件全部成立且目标当前存在且处于 `auto_hidden = true` 时更新，返回是否实际恢复。
 */
export async function tryUnhideTarget(
  db: AgentQueryable,
  target: UnhideTarget,
  options: UnhideOptions = {},
): Promise<boolean> {
  throwIfAborted(options.signal)
  if (!isUuid(target.id)) return false
  const exclMod = normalizeOptionalUuid(options.excludeModerationTaskId)
  const exclProp = normalizeOptionalUuid(options.excludeProposalId)

  if (target.type === 'post') {
    const res = await db.query<{ id: string }>(
      `UPDATE posts
          SET auto_hidden = false
        WHERE id = $1::uuid
          AND is_demo = false
          AND auto_hidden = true
          AND ${POST_CAN_UNHIDE_PREDICATE}
        RETURNING id`,
      [target.id, POST_AUTO_HIDE_REPORTS, exclMod, exclProp],
      options.signal,
    )
    throwIfAborted(options.signal)
    return res.rowCount === 1
  }

  const res = await db.query<{ post_id: string }>(
    `UPDATE post_comments c
        SET auto_hidden = false
       FROM posts p
      WHERE c.id = $1::uuid
        AND p.id = c.post_id
        AND p.is_demo = false
        AND c.auto_hidden = true
        AND ${COMMENT_CAN_UNHIDE_PREDICATE}
      RETURNING c.post_id`,
    [target.id, COMMENT_AUTO_HIDE_REPORTS, exclMod, exclProp],
    options.signal,
  )
  throwIfAborted(options.signal)
  const postId = res.rows[0]?.post_id
  if (!postId) return false

  await db.query(
    `UPDATE posts
        SET comment_count = (SELECT COUNT(*)::int FROM post_comments WHERE post_id = $1::uuid AND auto_hidden = false)
      WHERE id = $1::uuid`,
    [postId],
    options.signal,
  )
  throwIfAborted(options.signal)
  return true
}
