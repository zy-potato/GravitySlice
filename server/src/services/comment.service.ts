/**
 * 广场评论与二级回复服务（V1.2-3，DATA §26）：
 * - 一级评论按 (created_at DESC, id ASC) 键集分页，附最早 3 条可见回复；
 * - 回复按 (created_at ASC, id ASC) 键集分页；
 * - 增删评论在同一事务内加 posts FOR UPDATE 锁并重算 comment_count。
 */
import crypto from 'node:crypto'
import type { Pool } from 'pg'
import {
  COMMENT_HOURLY_LIMIT,
  COMMENT_MINUTE_LIMIT,
  COMMENT_REPLIES_PREVIEW,
  COMMENT_TEXT_MAX,
  COMMENTS_LIMIT_MAX,
  COMMENTS_PAGE_SIZE,
  REPLIES_PAGE_SIZE,
  normalizeCommentText,
  sensitiveText,
  type CommentPage,
  type CommentThread,
  type CommentView,
  type CreateCommentInput,
  type PageOptions,
  type ReplyPage,
  type VisitorPublic,
} from '@/data/constants'
import { DataError } from '@/data/errors'
import { containsSensitive } from '@/lib/sensitive'

import type { ServerConfig } from '../config'
import { withTransaction } from '../db/pool'
import type { RedisClient } from '../redis/client'
import {
  canViewerSeePost,
  countVisibleCommentsForPost,
  signCursor,
  verifyCursor,
  visibleCommentWhereSql,
} from './plaza.shared'
import { consumeRateBucket, isUuid, toIsoRequired, toVisitorPublic } from './signal.shared'
import { requireActiveUser } from './signal.shared'

const COMMENT_MINUTE_WINDOW_MS = 60_000
const COMMENT_HOURLY_WINDOW_MS = 60 * 60_000

interface CommentJoinRow {
  id: string
  post_id: string
  author_id: string
  parent_id: string | null
  reply_to_id: string | null
  text: string
  auto_hidden: boolean
  created_at: Date | string
  author_name: string
  author_avatar_seed: string
  author_avatar_url: string | null
  author_slice_id: string | null
  author_is_demo: boolean
  reply_to_author_id: string | null
  reply_to_name: string | null
  reply_to_avatar_seed: string | null
  reply_to_avatar_url: string | null
  reply_to_slice_id: string | null
  reply_to_is_demo: boolean | null
  reply_to_visible: boolean | null
}

function toCommentView(row: CommentJoinRow, viewerId: string): CommentView {
  let replyTo: VisitorPublic | null = null
  if (row.reply_to_id && row.reply_to_visible && row.reply_to_author_id && row.reply_to_name && row.reply_to_avatar_seed) {
    replyTo = toVisitorPublic({
      id: row.reply_to_author_id,
      name: row.reply_to_name,
      avatar_seed: row.reply_to_avatar_seed,
      avatar_url: row.reply_to_avatar_url,
      slice_id: row.reply_to_slice_id,
      is_demo: Boolean(row.reply_to_is_demo),
    })
  }
  return {
    id: row.id,
    postId: row.post_id,
    parentId: row.parent_id,
    replyTo,
    author: toVisitorPublic({
      id: row.author_id,
      name: row.author_name,
      avatar_seed: row.author_avatar_seed,
      avatar_url: row.author_avatar_url,
      slice_id: row.author_slice_id,
      is_demo: row.author_is_demo,
    }),
    text: row.text,
    isDemo: false,
    isMine: row.author_id === viewerId,
    createdAt: toIsoRequired(row.created_at),
  }
}

function clampLimit(raw: unknown, fallback: number): number {
  if (raw === undefined || raw === null) return fallback
  if (typeof raw !== 'number' || !Number.isInteger(raw)) {
    throw new DataError('分页参数不正确', 'invalid_input')
  }
  return Math.min(Math.max(raw, 1), COMMENTS_LIMIT_MAX)
}

export interface CommentServiceDeps {
  pool: Pool
  redis: RedisClient
  config: ServerConfig
  now: () => number
}

export function createCommentService(deps: CommentServiceDeps) {
  const { pool, redis, config, now } = deps

  return {
    async createComment(visitorId: string, input: CreateCommentInput): Promise<CommentView> {
      const user = await requireActiveUser(pool, visitorId)
      if (user.status === 'pending_deletion') {
        throw new DataError('账号正在注销冷静期，撤销注销后才能评论', 'forbidden')
      }
      if (!input || typeof input.postId !== 'string' || !isUuid(input.postId)) {
        throw new DataError('帖子不存在', 'not_found')
      }

      const post = await canViewerSeePost(pool, input.postId, visitorId)
      if (!post) {
        throw new DataError('帖子不存在', 'not_found')
      }

      let parentId: string | null = null
      let replyToId: string | null = null
      let replyToUser: VisitorPublic | null = null

      if (input.replyToId !== undefined && input.replyToId !== null && input.replyToId !== '') {
        if (typeof input.replyToId !== 'string' || !isUuid(input.replyToId)) {
          throw new DataError('评论不存在', 'not_found')
        }
        const targetRes = await pool.query<{
          id: string
          post_id: string
          parent_id: string | null
          author_id: string
          author_name: string
          author_avatar_seed: string
          author_avatar_url: string | null
          author_slice_id: string | null
          author_is_demo: boolean
        }>(
          `SELECT c.id, c.post_id, c.parent_id, c.author_id,
                  u.name AS author_name, u.avatar_seed AS author_avatar_seed,
                  u.avatar_url AS author_avatar_url, u.slice_id AS author_slice_id,
                  u.is_demo AS author_is_demo
           FROM post_comments c
           JOIN users u ON u.id = c.author_id
           WHERE c.id = $1
             AND c.post_id = $2
             AND ${visibleCommentWhereSql('c', '$3::uuid')}
             AND (
               c.parent_id IS NULL
               OR EXISTS (
                 SELECT 1 FROM post_comments p
                 WHERE p.id = c.parent_id AND ${visibleCommentWhereSql('p', '$3::uuid')}
               )
             )`,
          [input.replyToId, input.postId, visitorId],
        )
        const target = targetRes.rows[0]
        if (!target) {
          throw new DataError('评论不存在', 'not_found')
        }
        if (target.parent_id === null) {
          parentId = target.id
          replyToId = null
        } else {
          parentId = target.parent_id
          replyToId = target.id
          replyToUser = toVisitorPublic({
            id: target.author_id,
            name: target.author_name,
            avatar_seed: target.author_avatar_seed,
            avatar_url: target.author_avatar_url,
            slice_id: target.author_slice_id,
            is_demo: target.author_is_demo,
          })
        }
      }

      if (typeof input.text !== 'string') {
        throw new DataError('评论不能为空', 'invalid_input', 'comment')
      }
      const { text, length } = normalizeCommentText(input.text)
      if (length === 0) {
        throw new DataError('评论不能为空', 'invalid_input', 'comment')
      }
      if (length > COMMENT_TEXT_MAX) {
        throw new DataError(`最多 ${COMMENT_TEXT_MAX} 字`, 'invalid_input', 'comment')
      }
      const hit = containsSensitive(sensitiveText(text))
      if (hit) {
        throw new DataError(`评论包含敏感词「${hit}」，请修改后重试`, 'invalid_input', 'comment')
      }

      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()

      await consumeRateBucket(
        redis,
        `gs:rl:cmt:m:${visitorId}`,
        nowMs,
        COMMENT_MINUTE_WINDOW_MS,
        COMMENT_MINUTE_LIMIT,
        '评论得太勤了，过一会儿再说',
      ).catch((e) => {
        if (e instanceof DataError) throw new DataError(e.reason, e.code, 'comment')
        throw e
      })
      await consumeRateBucket(
        redis,
        `gs:rl:cmt:h:${visitorId}`,
        nowMs,
        COMMENT_HOURLY_WINDOW_MS,
        COMMENT_HOURLY_LIMIT,
        '评论得太勤了，过一会儿再说',
      ).catch((e) => {
        if (e instanceof DataError) throw new DataError(e.reason, e.code, 'comment')
        throw e
      })

      const commentId = crypto.randomUUID()
      await withTransaction(pool, async (client) => {
        const pLock = await client.query<{ id: string }>(`SELECT id FROM posts WHERE id = $1 FOR UPDATE`, [input.postId])
        if (!pLock.rows[0]) throw new DataError('帖子不存在', 'not_found')

        if (parentId) {
          const parentLock = await client.query<{ id: string }>(
            `SELECT id FROM post_comments WHERE id = $1 AND post_id = $2 FOR UPDATE`,
            [parentId, input.postId],
          )
          if (!parentLock.rows[0]) throw new DataError('评论不存在', 'not_found')
        }

        await client.query(
          `INSERT INTO post_comments (id, post_id, author_id, parent_id, reply_to_id, text, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz)`,
          [commentId, input.postId, visitorId, parentId, replyToId, text, nowIso],
        )

        await client.query(
          `UPDATE posts
           SET comment_count = (SELECT COUNT(*)::int FROM post_comments WHERE post_id = $1 AND auto_hidden = false)
           WHERE id = $1`,
          [input.postId],
        )
      })

      return {
        id: commentId,
        postId: input.postId,
        parentId,
        replyTo: replyToUser,
        author: toVisitorPublic(user),
        text,
        isDemo: false,
        isMine: true,
        createdAt: nowIso,
      }
    },

    async deleteComment(visitorId: string, commentId: string): Promise<void> {
      await requireActiveUser(pool, visitorId)
      if (!isUuid(commentId)) {
        throw new DataError('评论不存在', 'not_found')
      }

      await withTransaction(pool, async (client) => {
        // 先无锁探测所属 post_id，再严格按 posts FOR UPDATE -> post_comments FOR UPDATE 加锁，杜绝 AB-BA 死锁（40P01）
        const probe = await client.query<{ post_id: string }>(`SELECT post_id FROM post_comments WHERE id = $1`, [commentId])
        const probePostId = probe.rows[0]?.post_id
        if (!probePostId) {
          throw new DataError('评论不存在', 'not_found')
        }
        await client.query(`SELECT id FROM posts WHERE id = $1 FOR UPDATE`, [probePostId])

        const cRes = await client.query<{ id: string; post_id: string; author_id: string; parent_id: string | null }>(
          `SELECT id, post_id, author_id, parent_id FROM post_comments WHERE id = $1 FOR UPDATE`,
          [commentId],
        )
        const target = cRes.rows[0]
        if (!target) {
          throw new DataError('评论不存在', 'not_found')
        }

        if (target.author_id !== visitorId) {
          const post = await canViewerSeePost(client, target.post_id, visitorId)
          if (!post) throw new DataError('评论不存在', 'not_found')
          const visRes = await client.query<{ ok: number }>(
            `SELECT 1 AS ok FROM post_comments c
             WHERE c.id = $1 AND ${visibleCommentWhereSql('c', '$2::uuid')}
               AND (
                 c.parent_id IS NULL
                 OR EXISTS (SELECT 1 FROM post_comments p WHERE p.id = c.parent_id AND ${visibleCommentWhereSql('p', '$2::uuid')})
               )`,
            [commentId, visitorId],
          )
          if (visRes.rows.length === 0) throw new DataError('评论不存在', 'not_found')
          throw new DataError('只能删除自己的评论', 'forbidden')
        }

        // 删一级评论时先清自身与子回复的举报记录，再依靠 ON DELETE CASCADE 原子删除子回复
        await client.query(
          `DELETE FROM reports
           WHERE target_type = 'comment'
             AND (target_id = $1 OR target_id IN (SELECT id FROM post_comments WHERE parent_id = $1))`,
          [commentId],
        )
        await client.query(`DELETE FROM post_comments WHERE id = $1`, [commentId])
        await client.query(
          `UPDATE posts
           SET comment_count = (SELECT COUNT(*)::int FROM post_comments WHERE post_id = $1 AND auto_hidden = false)
           WHERE id = $1`,
          [target.post_id],
        )
      })
    },

    async listComments(viewerId: string, postId: string, options: PageOptions = {}): Promise<CommentPage> {
      await requireActiveUser(pool, viewerId)
      if (!isUuid(postId)) {
        throw new DataError('帖子不存在', 'not_found')
      }
      const post = await canViewerSeePost(pool, postId, viewerId)
      if (!post) {
        throw new DataError('帖子不存在', 'not_found')
      }

      const limit = clampLimit(options.limit, COMMENTS_PAGE_SIZE)
      let cursorTs: string | null = null
      let cursorId: string | null = null
      if (options.cursor) {
        const decoded = verifyCursor<{ v: 1; kind: 'comments'; postId: string; createdAt: string; id: string }>(
          config.authPepper,
          options.cursor,
        )
        if (!decoded || decoded.kind !== 'comments' || decoded.postId !== postId || !isUuid(decoded.id)) {
          throw new DataError('分页参数不正确', 'invalid_input')
        }
        cursorTs = decoded.createdAt
        cursorId = decoded.id
      }

      const total = await countVisibleCommentsForPost(pool, postId, viewerId)

      const params: unknown[] = [postId, viewerId]
      let cursorCond = ''
      if (cursorTs && cursorId) {
        params.push(cursorTs, cursorId)
        cursorCond = `AND (c.created_at < $3::timestamptz OR (c.created_at = $3::timestamptz AND c.id > $4::uuid))`
      }
      params.push(limit + 1)

      const topRes = await pool.query<CommentJoinRow>(
        `SELECT c.*,
                u.name AS author_name, u.avatar_seed AS author_avatar_seed,
                u.avatar_url AS author_avatar_url, u.slice_id AS author_slice_id,
                u.is_demo AS author_is_demo,
                NULL::uuid AS reply_to_author_id, NULL::text AS reply_to_name,
                NULL::text AS reply_to_avatar_seed, NULL::text AS reply_to_avatar_url,
                NULL::text AS reply_to_slice_id, NULL::boolean AS reply_to_is_demo,
                NULL::boolean AS reply_to_visible
         FROM post_comments c
         JOIN users u ON u.id = c.author_id
         WHERE c.post_id = $1
           AND c.parent_id IS NULL
           AND ${visibleCommentWhereSql('c', '$2::uuid')}
           ${cursorCond}
         ORDER BY c.created_at DESC, c.id ASC
         LIMIT $${params.length}`,
        params,
      )

      const hasMore = topRes.rows.length > limit
      const topRows = hasMore ? topRes.rows.slice(0, limit) : topRes.rows
      const parentIds = topRows.map((r) => r.id)

      const repliesByParent = new Map<string, CommentView[]>()
      const replyCountByParent = new Map<string, number>()

      if (parentIds.length > 0) {
        const cntRes = await pool.query<{ parent_id: string; cnt: number }>(
          `SELECT r.parent_id, COUNT(*)::int AS cnt
           FROM post_comments r
           WHERE r.parent_id = ANY($1::uuid[])
             AND ${visibleCommentWhereSql('r', '$2::uuid')}
           GROUP BY r.parent_id`,
          [parentIds, viewerId],
        )
        for (const row of cntRes.rows) replyCountByParent.set(row.parent_id, row.cnt)

        // 用窗口函数 ROW_NUMBER() 在单次查询内为每个一级评论取最早 N 条可见回复，彻底避免 N+1 查询
        const previewRes = await pool.query<CommentJoinRow>(
          `SELECT ranked.* FROM (
             SELECT c.*,
                    u.name AS author_name, u.avatar_seed AS author_avatar_seed,
                    u.avatar_url AS author_avatar_url, u.slice_id AS author_slice_id,
                    u.is_demo AS author_is_demo,
                    ru.id AS reply_to_author_id, ru.name AS reply_to_name,
                    ru.avatar_seed AS reply_to_avatar_seed, ru.avatar_url AS reply_to_avatar_url,
                    ru.slice_id AS reply_to_slice_id, ru.is_demo AS reply_to_is_demo,
                    (rc.id IS NOT NULL AND ${visibleCommentWhereSql('rc', '$2::uuid')}) AS reply_to_visible,
                    ROW_NUMBER() OVER (PARTITION BY c.parent_id ORDER BY c.created_at ASC, c.id ASC) AS rn
             FROM post_comments c
             JOIN users u ON u.id = c.author_id
             LEFT JOIN post_comments rc ON rc.id = c.reply_to_id
             LEFT JOIN users ru ON ru.id = rc.author_id
             WHERE c.parent_id = ANY($1::uuid[])
               AND ${visibleCommentWhereSql('c', '$2::uuid')}
           ) ranked
           WHERE ranked.rn <= $3
           ORDER BY ranked.parent_id, ranked.created_at ASC, ranked.id ASC`,
          [parentIds, viewerId, COMMENT_REPLIES_PREVIEW],
        )
        for (const row of previewRes.rows) {
          const pid = row.parent_id!
          const list = repliesByParent.get(pid) ?? []
          list.push(toCommentView(row, viewerId))
          repliesByParent.set(pid, list)
        }
      }

      const threads: CommentThread[] = topRows.map((row) => ({
        comment: toCommentView(row, viewerId),
        replies: repliesByParent.get(row.id) ?? [],
        replyCount: replyCountByParent.get(row.id) ?? 0,
      }))

      const last = topRows[topRows.length - 1]
      const nextCursor =
        hasMore && last
          ? signCursor(config.authPepper, {
              v: 1,
              kind: 'comments',
              postId,
              createdAt: toIsoRequired(last.created_at),
              id: last.id,
            })
          : null

      return { threads, nextCursor, total }
    },

    async listReplies(viewerId: string, commentId: string, options: PageOptions = {}): Promise<ReplyPage> {
      await requireActiveUser(pool, viewerId)
      if (!isUuid(commentId)) {
        throw new DataError('评论不存在', 'not_found')
      }

      const parentRes = await pool.query<{ id: string; post_id: string }>(
        `SELECT c.id, c.post_id
         FROM post_comments c
         WHERE c.id = $1 AND c.parent_id IS NULL AND ${visibleCommentWhereSql('c', '$2::uuid')}`,
        [commentId, viewerId],
      )
      const parent = parentRes.rows[0]
      if (!parent) throw new DataError('评论不存在', 'not_found')
      const post = await canViewerSeePost(pool, parent.post_id, viewerId)
      if (!post) throw new DataError('评论不存在', 'not_found')

      const limit = clampLimit(options.limit, REPLIES_PAGE_SIZE)
      let cursorTs: string | null = null
      let cursorId: string | null = null
      if (options.cursor) {
        const decoded = verifyCursor<{ v: 1; kind: 'replies'; commentId: string; createdAt: string; id: string }>(
          config.authPepper,
          options.cursor,
        )
        if (!decoded || decoded.kind !== 'replies' || decoded.commentId !== commentId || !isUuid(decoded.id)) {
          throw new DataError('分页参数不正确', 'invalid_input')
        }
        cursorTs = decoded.createdAt
        cursorId = decoded.id
      }

      const params: unknown[] = [commentId, viewerId]
      let cursorCond = ''
      if (cursorTs && cursorId) {
        params.push(cursorTs, cursorId)
        cursorCond = `AND (c.created_at, c.id) > ($3::timestamptz, $4::uuid)`
      }
      params.push(limit + 1)

      const res = await pool.query<CommentJoinRow>(
        `SELECT c.*,
                u.name AS author_name, u.avatar_seed AS author_avatar_seed,
                u.avatar_url AS author_avatar_url, u.slice_id AS author_slice_id,
                u.is_demo AS author_is_demo,
                ru.id AS reply_to_author_id, ru.name AS reply_to_name,
                ru.avatar_seed AS reply_to_avatar_seed, ru.avatar_url AS reply_to_avatar_url,
                ru.slice_id AS reply_to_slice_id, ru.is_demo AS reply_to_is_demo,
                (rc.id IS NOT NULL AND ${visibleCommentWhereSql('rc', '$2::uuid')}) AS reply_to_visible
         FROM post_comments c
         JOIN users u ON u.id = c.author_id
         LEFT JOIN post_comments rc ON rc.id = c.reply_to_id
         LEFT JOIN users ru ON ru.id = rc.author_id
         WHERE c.parent_id = $1
           AND ${visibleCommentWhereSql('c', '$2::uuid')}
           ${cursorCond}
         ORDER BY c.created_at ASC, c.id ASC
         LIMIT $${params.length}`,
        params,
      )

      const hasMore = res.rows.length > limit
      const rows = hasMore ? res.rows.slice(0, limit) : res.rows
      const last = rows[rows.length - 1]
      const nextCursor =
        hasMore && last
          ? signCursor(config.authPepper, {
              v: 1,
              kind: 'replies',
              commentId,
              createdAt: toIsoRequired(last.created_at),
              id: last.id,
            })
          : null

      return {
        replies: rows.map((row) => toCommentView(row, viewerId)),
        nextCursor,
      }
    },
  }
}

export type CommentService = ReturnType<typeof createCommentService>
