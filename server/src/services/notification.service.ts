/**
 * 互动通知与楼层直达服务（V1.2-4，DATA §34 + §38 + P5）：
 * - 列表与未读计数严格共口径（读时实时计算可见性、排除拉黑/隐匿/已删内容，免打扰只屏蔽红点不屏蔽列表）；
 * - 游标使用 HMAC-SHA256 签名并绑定 filter，防篡改与跨筛选复用；
 * - markNotificationsRead 支持可选 upTo 截至时间戳（code-v1.1-2 L-4），防止并发新通知被误标已读。
 */
import type { Pool } from 'pg'
import {
  COMMENT_REPLIES_PREVIEW,
  LINE_BREAK,
  NOTIFICATION_ACTORS_PREVIEW,
  NOTIFICATION_EXCERPT_MAX,
  NOTIFICATION_FILTERS,
  NOTIFICATION_GROUP_OF,
  NOTIFICATION_GROUPS,
  NOTIFICATION_KINDS,
  NOTIFICATIONS_LIMIT_MAX,
  NOTIFICATIONS_PAGE_SIZE,
  bareText,
  clipGraphemes,
  type AchievementKey,
  type CommentContext,
  type CommentView,
  type NotificationCommentRef,
  type NotificationFilter,
  type NotificationKind,
  type NotificationPage,
  type NotificationPostRef,
  type NotificationSettings,
  type NotificationUnread,
  type NotificationView,
  type PageOptions,
  type PostImage,
  type SliceKey,
  type VisitorPublic,
} from '@/data/constants'
import { DataError } from '@/data/errors'
import { STRIPPED_CHARS } from '@/lib/searchText'

import type { ServerConfig } from '../config'
import { withTransaction } from '../db/pool'
import {
  loadCommentLikesMap,
  loadCommentMentionsMap,
  loadPostImagesMap,
  loadPostVideosMap,
  signCursor,
  verifyCursor,
  visibleCommentWhereSql,
  visiblePostWhereSql,
} from './plaza.shared'
import { isUuid, requireActiveUser, requireRegisteredUser, toIsoRequired, toVisitorPublic } from './signal.shared'
import { computeSocialRelationsMap } from './social.shared'

const NOTIFICATION_FILTER_KINDS: Readonly<Record<NotificationFilter, readonly NotificationKind[]>> = {
  all: NOTIFICATION_KINDS,
  comments: ['comment', 'reply', 'mention'],
  reactions: ['like', 'favorite'],
  follows: ['follow'],
  system: ['achievement', 'system'],
}

function defaultSettings(): NotificationSettings {
  return { comments: false, reactions: false, follows: false, conversions: false, system: false }
}

function notificationExcerpt(raw: string): string {
  const line = raw.replace(STRIPPED_CHARS, '').replace(/\s+/g, ' ').trim()
  if (bareText(line).trim() === '') return ''
  return clipGraphemes(line, NOTIFICATION_EXCERPT_MAX).trim()
}

function clampLimit(raw: unknown): number {
  if (raw === undefined || raw === null) return NOTIFICATIONS_PAGE_SIZE
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 1) {
    throw new DataError('分页参数不正确', 'invalid_input')
  }
  return Math.min(NOTIFICATIONS_LIMIT_MAX, Math.floor(raw))
}

interface VisibleNotifRow {
  id: string
  kind: NotificationKind
  post_id: string | null
  comment_id: string | null
  reply_target_id: string | null
  signal_id: string | null
  achievement: AchievementKey | null
  system_title: string | null
  system_body: string | null
  read: boolean
  created_at: Date | string
  updated_at: Date | string
  post_title: string | null
  post_text: string | null
  post_slice: SliceKey | null
  post_is_demo: boolean | null
  comment_parent_id: string | null
  comment_text: string | null
  reply_target_parent_id: string | null
  reply_target_text: string | null
  signal_slice: SliceKey | null
  signal_status: string | null
  signal_expires_at: Date | string | null
}

/**
 * 列表、未读与标已读共享的读时可见性 SQL 条件：
 * 1. achievement 恒可见；
 * 2. conversion 只检帖子与信号（不检 actor，防推断）；
 * 3. follow 检查至少存在 1 位未拉黑 actor；
 * 4. 其余帖子/评论类通知同时校验帖子、评论及被回复评论对收件人可见。
 */
function visibleNotificationsSql(alias: string, viewerParam: string): string {
  return `(
    (${alias}.kind = 'achievement' AND ${alias}.achievement IS NOT NULL)
    OR (${alias}.kind = 'system' AND ${alias}.system_title IS NOT NULL)
    OR (
      ${alias}.kind = 'conversion'
      AND p.id IS NOT NULL
      AND ${visiblePostWhereSql('p', viewerParam)}
      AND s.id IS NOT NULL
    )
    OR (
      ${alias}.kind = 'follow'
      AND EXISTS (
        SELECT 1 FROM notification_actors na
        JOIN users au ON au.id = na.actor_id
        WHERE na.notification_id = ${alias}.id
          AND na.actor_id <> ${viewerParam}
          AND NOT EXISTS (
            SELECT 1 FROM blocks b
            WHERE (b.blocker_id = ${viewerParam} AND b.blocked_id = na.actor_id)
               OR (b.blocker_id = na.actor_id AND b.blocked_id = ${viewerParam})
          )
      )
    )
    OR (
      ${alias}.kind IN ('like', 'favorite', 'comment', 'reply', 'mention')
      AND p.id IS NOT NULL
      AND ${visiblePostWhereSql('p', viewerParam)}
      AND EXISTS (
        SELECT 1 FROM notification_actors na
        JOIN users au ON au.id = na.actor_id
        WHERE na.notification_id = ${alias}.id
          AND na.actor_id <> ${viewerParam}
          AND NOT EXISTS (
            SELECT 1 FROM blocks b
            WHERE (b.blocker_id = ${viewerParam} AND b.blocked_id = na.actor_id)
               OR (b.blocker_id = na.actor_id AND b.blocked_id = ${viewerParam})
          )
      )
      AND (
        ${alias}.kind IN ('like', 'favorite')
        OR (${alias}.kind = 'mention' AND ${alias}.comment_id IS NULL)
        OR (
          c.id IS NOT NULL
          AND c.post_id = ${alias}.post_id
          AND ${visibleCommentWhereSql('c', viewerParam)}
          AND (
            c.parent_id IS NULL
            OR EXISTS (
              SELECT 1 FROM post_comments pc
              WHERE pc.id = c.parent_id AND ${visibleCommentWhereSql('pc', viewerParam)}
            )
          )
        )
      )
      AND (
        ${alias}.kind <> 'reply'
        OR (
          rt.id IS NOT NULL
          AND rt.post_id = ${alias}.post_id
          AND ${visibleCommentWhereSql('rt', viewerParam)}
          AND (
            rt.parent_id IS NULL
            OR EXISTS (
              SELECT 1 FROM post_comments prt
              WHERE prt.id = rt.parent_id AND ${visibleCommentWhereSql('prt', viewerParam)}
            )
          )
        )
      )
    )
  )`
}

export interface NotificationServiceDeps {
  pool: Pool
  config: ServerConfig
  now: () => number
}

export function createNotificationService(deps: NotificationServiceDeps) {
  const { pool, config, now } = deps

  async function readSettings(viewerId: string): Promise<NotificationSettings> {
    const res = await pool.query<{
      mute_comments: boolean
      mute_reactions: boolean
      mute_follows: boolean
      mute_conversions: boolean
      mute_system: boolean
    }>(
      `SELECT mute_comments, mute_reactions, mute_follows, mute_conversions, mute_system
       FROM user_notification_settings WHERE user_id = $1`,
      [viewerId],
    )
    const row = res.rows[0]
    if (!row) return defaultSettings()
    return {
      comments: row.mute_comments,
      reactions: row.mute_reactions,
      follows: row.mute_follows,
      conversions: row.mute_conversions,
      system: row.mute_system,
    }
  }

  async function computeUnread(viewerId: string, settings?: NotificationSettings): Promise<NotificationUnread> {
    const st = settings ?? (await readSettings(viewerId))
    const unread: NotificationUnread = { total: 0, comments: 0, reactions: 0, follows: 0, conversions: 0, system: 0 }
    const res = await pool.query<{ kind: NotificationKind; cnt: number }>(
      `SELECT n.kind, COUNT(*)::int AS cnt
       FROM notifications n
       LEFT JOIN posts p ON p.id = n.post_id
       LEFT JOIN post_comments c ON c.id = n.comment_id
       LEFT JOIN post_comments rt ON rt.id = n.reply_target_id
       LEFT JOIN signals s ON s.id = n.signal_id
       WHERE n.recipient_id = $1::uuid
         AND n.read = false
         AND ${visibleNotificationsSql('n', '$1::uuid')}
       GROUP BY n.kind`,
      [viewerId],
    )
    for (const row of res.rows) {
      const group = NOTIFICATION_GROUP_OF[row.kind]
      if (st[group]) continue
      unread[group] += row.cnt
      unread.total += row.cnt
    }
    return unread
  }

  return {
    async listNotifications(
      viewerId: string,
      filter: NotificationFilter,
      options: PageOptions = {},
    ): Promise<NotificationPage> {
      await requireActiveUser(pool, viewerId)
      if (!(NOTIFICATION_FILTERS as readonly string[]).includes(filter)) {
        throw new DataError('无效的通知类型', 'invalid_input')
      }
      const limit = clampLimit(options.limit)
      let cursorTs: string | null = null
      let cursorId: string | null = null
      if (options.cursor) {
        const decoded = verifyCursor<{ v: 1; kind: 'notifs'; filter: NotificationFilter; updatedAt: string; id: string }>(
          config.authPepper,
          options.cursor,
        )
        if (!decoded || decoded.kind !== 'notifs' || decoded.filter !== filter || !isUuid(decoded.id)) {
          throw new DataError('分页参数不正确', 'invalid_input')
        }
        cursorTs = decoded.updatedAt
        cursorId = decoded.id
      }

      const kinds = NOTIFICATION_FILTER_KINDS[filter]
      const params: unknown[] = [viewerId, [...kinds]]
      let cursorCond = ''
      if (cursorTs && cursorId) {
        params.push(cursorTs, cursorId)
        cursorCond = `AND (n.updated_at < $3::timestamptz OR (n.updated_at = $3::timestamptz AND n.id > $4::uuid))`
      }
      params.push(limit + 1)

      const res = await pool.query<VisibleNotifRow>(
        `SELECT n.id, n.kind, n.post_id, n.comment_id, n.reply_target_id, n.signal_id, n.achievement,
                n.system_title, n.system_body,
                n.read, n.created_at, n.updated_at,
                p.title AS post_title, p.text AS post_text, p.slice AS post_slice, p.is_demo AS post_is_demo,
                c.parent_id AS comment_parent_id, c.text AS comment_text,
                rt.parent_id AS reply_target_parent_id, rt.text AS reply_target_text,
                s.slice AS signal_slice, s.status AS signal_status, s.expires_at AS signal_expires_at
         FROM notifications n
         LEFT JOIN posts p ON p.id = n.post_id
         LEFT JOIN post_comments c ON c.id = n.comment_id
         LEFT JOIN post_comments rt ON rt.id = n.reply_target_id
         LEFT JOIN signals s ON s.id = n.signal_id
         WHERE n.recipient_id = $1::uuid
           AND n.kind = ANY($2::text[])
           AND ${visibleNotificationsSql('n', '$1::uuid')}
           ${cursorCond}
         ORDER BY n.updated_at DESC, n.id ASC
         LIMIT $${params.length}`,
        params,
      )

      const hasMore = res.rows.length > limit
      const rows = hasMore ? res.rows.slice(0, limit) : res.rows
      const settings = await readSettings(viewerId)

      const actorNotifIds = rows
        .filter((r) => r.kind !== 'conversion' && r.kind !== 'achievement' && r.kind !== 'system')
        .map((r) => r.id)
      const actorsByNotif = new Map<string, VisitorPublic[]>()
      const actorCountByNotif = new Map<string, number>()

      if (actorNotifIds.length > 0) {
        // 用窗口函数按通知分组取前 NOTIFICATION_ACTORS_PREVIEW(3) 位可见发起人，并统计可见总数
        const actorRes = await pool.query<{
          notification_id: string
          total_cnt: number
          rn: number
          id: string
          name: string
          avatar_seed: string
          avatar_url: string | null
          slice_id: string | null
          is_demo: boolean
        }>(
          `WITH vis AS (
             SELECT na.notification_id,
                    u.id, u.name, u.avatar_seed, u.avatar_url, u.slice_id, u.is_demo,
                    ROW_NUMBER() OVER (PARTITION BY na.notification_id ORDER BY na.acted_at DESC, na.actor_id ASC) AS rn,
                    COUNT(*) OVER (PARTITION BY na.notification_id)::int AS total_cnt
             FROM notification_actors na
             JOIN users u ON u.id = na.actor_id
             WHERE na.notification_id = ANY($1::uuid[])
               AND na.actor_id <> $2::uuid
               AND NOT EXISTS (
                 SELECT 1 FROM blocks b
                 WHERE (b.blocker_id = $2::uuid AND b.blocked_id = na.actor_id)
                    OR (b.blocker_id = na.actor_id AND b.blocked_id = $2::uuid)
               )
           )
           SELECT * FROM vis WHERE rn <= $3 ORDER BY notification_id, rn ASC`,
          [actorNotifIds, viewerId, NOTIFICATION_ACTORS_PREVIEW],
        )
        for (const a of actorRes.rows) {
          actorCountByNotif.set(a.notification_id, a.total_cnt)
          const list = actorsByNotif.get(a.notification_id) ?? []
          list.push(toVisitorPublic(a))
          actorsByNotif.set(a.notification_id, list)
        }
      }

      const postIds = [...new Set(rows.map((r) => r.post_id).filter((x): x is string => Boolean(x)))]
      const followFirstIds = rows
        .filter((r) => r.kind === 'follow')
        .map((r) => actorsByNotif.get(r.id)?.[0]?.id)
        .filter((x): x is string => Boolean(x))
      const [imagesMap, videosMap, relationMap] = await Promise.all([
        loadPostImagesMap(pool, postIds),
        loadPostVideosMap(pool, postIds),
        computeSocialRelationsMap(pool, viewerId, followFirstIds),
      ])

      const nowMs = now()
      const items: NotificationView[] = rows.map((row) => {
        const actors = actorsByNotif.get(row.id) ?? []
        const actorCount =
          row.kind === 'conversion' || row.kind === 'achievement' || row.kind === 'system'
            ? 0
            : (actorCountByNotif.get(row.id) ?? 0)
        let post: NotificationPostRef | null = null
        if (row.kind !== 'follow' && row.kind !== 'achievement' && row.kind !== 'system' && row.post_id) {
          let source = row.post_title ?? ''
          if (bareText(source).trim() === '') {
            source = ''
            for (const line of (row.post_text ?? '').split(LINE_BREAK)) {
              if (bareText(line).trim() !== '') {
                source = line
                break
              }
            }
          }
          const imgs: PostImage[] = imagesMap.get(row.post_id) ?? []
          const firstImg = imgs[0] ?? null
          const postVideo = videosMap.get(row.post_id) ?? null
          const cover = firstImg
            ? { ref: firstImg.ref, width: firstImg.width, height: firstImg.height }
            : postVideo
              ? { ref: postVideo.posterRef, width: postVideo.width, height: postVideo.height }
              : null
          post = {
            id: row.post_id,
            excerpt: notificationExcerpt(source),
            slice: row.post_slice,
            cover,
            isDemo: Boolean(row.post_is_demo),
          }
        }
        const comment: NotificationCommentRef | null =
          (row.kind === 'comment' || row.kind === 'reply' || row.kind === 'mention') && row.comment_id
            ? {
                id: row.comment_id,
                parentId: row.comment_parent_id,
                excerpt: notificationExcerpt(row.comment_text ?? ''),
              }
            : null
        const replyTarget: NotificationCommentRef | null =
          row.kind === 'reply' && row.reply_target_id
            ? {
                id: row.reply_target_id,
                parentId: row.reply_target_parent_id,
                excerpt: notificationExcerpt(row.reply_target_text ?? ''),
              }
            : null
        let signal: NotificationView['signal'] = null
        if (row.kind === 'conversion' && row.signal_slice) {
          const ongoing =
            row.signal_status === 'active' &&
            row.signal_expires_at !== null &&
            Date.parse(new Date(row.signal_expires_at).toISOString()) > nowMs
          signal = { slice: row.signal_slice, status: ongoing ? 'active' : 'ended' }
        }
        const relation = row.kind === 'follow' && actors[0] ? (relationMap[actors[0].id] ?? null) : null
        return {
          id: row.id,
          kind: row.kind,
          actors,
          actorCount,
          post,
          comment,
          replyTarget,
          signal,
          relation,
          achievement: row.kind === 'achievement' ? row.achievement : null,
          ...(row.kind === 'system'
            ? { system: { title: row.system_title ?? '系统通知', body: row.system_body ?? '' } }
            : {}),
          isDemo: Boolean(row.post_is_demo) || actors.some((a) => a.isDemo),
          read: row.read,
          muted: settings[NOTIFICATION_GROUP_OF[row.kind]],
          createdAt: toIsoRequired(row.created_at),
          updatedAt: toIsoRequired(row.updated_at),
        }
      })

      const last = rows[rows.length - 1]
      const nextCursor =
        hasMore && last
          ? signCursor(config.authPepper, {
              v: 1,
              kind: 'notifs',
              filter,
              updatedAt: toIsoRequired(last.updated_at),
              id: last.id,
            })
          : null

      return { items, nextCursor }
    },

    async getNotificationUnread(viewerId: string): Promise<NotificationUnread> {
      await requireActiveUser(pool, viewerId)
      return computeUnread(viewerId)
    },

    async markNotificationsRead(
      viewerId: string,
      filter: NotificationFilter,
      upToIso?: string,
    ): Promise<NotificationUnread> {
      await requireActiveUser(pool, viewerId)
      if (!(NOTIFICATION_FILTERS as readonly string[]).includes(filter)) {
        throw new DataError('无效的通知类型', 'invalid_input')
      }
      const kinds = NOTIFICATION_FILTER_KINDS[filter]
      const boundIso =
        typeof upToIso === 'string' && !Number.isNaN(Date.parse(upToIso))
          ? new Date(Date.parse(upToIso)).toISOString()
          : new Date(now()).toISOString()

      await pool.query(
        `UPDATE notifications n
         SET read = true
         FROM (
           SELECT n2.id
           FROM notifications n2
           LEFT JOIN posts p ON p.id = n2.post_id
           LEFT JOIN post_comments c ON c.id = n2.comment_id
           LEFT JOIN post_comments rt ON rt.id = n2.reply_target_id
           LEFT JOIN signals s ON s.id = n2.signal_id
           WHERE n2.recipient_id = $1::uuid
             AND n2.read = false
             AND n2.kind = ANY($2::text[])
             AND n2.updated_at <= $3::timestamptz
             AND ${visibleNotificationsSql('n2', '$1::uuid')}
         ) vis
         WHERE n.id = vis.id`,
        [viewerId, [...kinds], boundIso],
      )
      return computeUnread(viewerId)
    },

    async getNotificationSettings(viewerId: string): Promise<NotificationSettings> {
      await requireActiveUser(pool, viewerId)
      return readSettings(viewerId)
    },

    async setNotificationSettings(
      viewerId: string,
      patch: Partial<NotificationSettings>,
    ): Promise<NotificationSettings> {
      // V1.3-4 收口 code-v1.3-3 M-3：游客改设置统一 403 auth_required，不在 PG 留游客设置行
      await requireRegisteredUser(pool, viewerId)
      if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) {
        throw new DataError('免打扰设置不正确', 'invalid_input')
      }
      for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
        if (!(NOTIFICATION_GROUPS as readonly string[]).includes(key) || typeof value !== 'boolean') {
          throw new DataError('免打扰设置不正确', 'invalid_input')
        }
      }
      const nowIso = new Date(now()).toISOString()
      return withTransaction(pool, async (client) => {
        const cur = await client.query<{
          mute_comments: boolean
          mute_reactions: boolean
          mute_follows: boolean
          mute_conversions: boolean
          mute_system: boolean
        }>(
          `SELECT mute_comments, mute_reactions, mute_follows, mute_conversions, mute_system
           FROM user_notification_settings WHERE user_id = $1 FOR UPDATE`,
          [viewerId],
        )
        const c = cur.rows[0]
        const next: NotificationSettings = {
          comments: patch.comments ?? c?.mute_comments ?? false,
          reactions: patch.reactions ?? c?.mute_reactions ?? false,
          follows: patch.follows ?? c?.mute_follows ?? false,
          conversions: patch.conversions ?? c?.mute_conversions ?? false,
          system: patch.system ?? c?.mute_system ?? false,
        }
        await client.query(
          `INSERT INTO user_notification_settings (
             user_id, mute_comments, mute_reactions, mute_follows, mute_conversions, mute_system, updated_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz)
           ON CONFLICT (user_id) DO UPDATE
             SET mute_comments = EXCLUDED.mute_comments,
                 mute_reactions = EXCLUDED.mute_reactions,
                 mute_follows = EXCLUDED.mute_follows,
                 mute_conversions = EXCLUDED.mute_conversions,
                 mute_system = EXCLUDED.mute_system,
                 updated_at = EXCLUDED.updated_at`,
          [viewerId, next.comments, next.reactions, next.follows, next.conversions, next.system, nowIso],
        )
        return next
      })
    },

    async getCommentContext(viewerId: string, commentId: string): Promise<CommentContext | null> {
      await requireActiveUser(pool, viewerId)
      if (!isUuid(commentId)) return null

      const targetRes = await pool.query<{
        id: string
        post_id: string
        parent_id: string | null
      }>(
        `SELECT c.id, c.post_id, c.parent_id
         FROM post_comments c
         JOIN posts p ON p.id = c.post_id
         WHERE c.id = $1
           AND ${visiblePostWhereSql('p', '$2::uuid')}
           AND ${visibleCommentWhereSql('c', '$2::uuid')}
           AND (
             c.parent_id IS NULL
             OR EXISTS (
               SELECT 1 FROM post_comments pc
               WHERE pc.id = c.parent_id AND ${visibleCommentWhereSql('pc', '$2::uuid')}
             )
           )`,
        [commentId, viewerId],
      )
      const target = targetRes.rows[0]
      if (!target) return null
      const topId = target.parent_id ?? target.id

      const rowsRes = await pool.query<{
        id: string
        post_id: string
        author_id: string
        parent_id: string | null
        reply_to_id: string | null
        text: string
        like_count: number
        author_liked: boolean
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
      }>(
        `SELECT c.id, c.post_id, c.author_id, c.parent_id, c.reply_to_id, c.text,
                c.like_count, c.author_liked, c.created_at,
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
         WHERE (c.id = $1 OR c.parent_id = $1)
           AND ${visibleCommentWhereSql('c', '$2::uuid')}
         ORDER BY (c.parent_id IS NOT NULL) ASC, c.created_at ASC, c.id ASC`,
        [topId, viewerId],
      )
      const topRow = rowsRes.rows.find((r) => r.id === topId)
      if (!topRow) return null
      const allReplies = rowsRes.rows.filter((r) => r.parent_id === topId)
      const previewRows = allReplies.slice(0, COMMENT_REPLIES_PREVIEW)
      if (target.parent_id !== null && !previewRows.some((r) => r.id === target.id)) {
        const hit = allReplies.find((r) => r.id === target.id)
        if (hit) previewRows.push(hit)
      }

      const selectedIds = [topRow.id, ...previewRows.map((r) => r.id)]
      const [likedSet, mentionsMap] = await Promise.all([
        loadCommentLikesMap(pool, selectedIds, viewerId),
        loadCommentMentionsMap(pool, selectedIds, viewerId),
      ])

      const mapRow = (row: (typeof rowsRes.rows)[number]): CommentView => {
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
        const liked = likedSet.has(row.id)
        const mentions = mentionsMap.get(row.id) ?? []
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
          ...(row.like_count > 0 ? { likeCount: row.like_count } : {}),
          ...(liked ? { liked: true } : {}),
          ...(row.author_liked ? { authorLiked: true } : {}),
          ...(mentions.length > 0 ? { mentions } : {}),
        }
      }

      return {
        postId: topRow.post_id,
        targetId: target.id,
        thread: {
          comment: mapRow(topRow),
          replies: previewRows.map(mapRow),
          replyCount: allReplies.length,
        },
      }
    },
  }
}

export type NotificationService = ReturnType<typeof createNotificationService>
