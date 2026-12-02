import crypto from 'node:crypto'
import type { Pool } from 'pg'
import {
  BUDDIES_LIMIT,
  REPORT_REASON_MAX,
  type Block,
  type BuddyState,
  type BuddyView,
  type Report,
  type ReportInput,
} from '@/data/constants'
import { DataError } from '@/data/errors'

import { withTransaction } from '../db/pool'
import { publishRealtime } from '../realtime/publisher'
import type { RedisClient } from '../redis/client'
import type { S3Storage } from '../storage/s3'
import { cleanupNotificationsOnBlock, evaluateBuddyAchievement } from './notification.shared'
import { markRecommendProfileDirty } from './recommend.shared'
import {
  areUsersBlocked,
  consumeRateBucket,
  isUuid,
  lazyExpireSignals,
  orderedBuddyPair,
  requireActiveUser,
  requireRegisteredUser,
  requireWritableUser,
  SIGNAL_AUTO_REMOVE_REPORTS,
  toIsoRequired,
  toVisitorPublic,
  type MeetRoomMemberRow,
  type MeetRoomRow,
  type SignalRow,
} from './signal.shared'
import { promoteTrustedDmBetween } from './social.shared'
import {
  canViewerSeePost,
  COMMENT_AUTO_HIDE_REPORTS,
  POST_AUTO_HIDE_REPORTS,
  visibleCommentWhereSql,
} from './plaza.shared'

const REPORT_WINDOW_MS = 10 * 60_000
const REPORT_LIMIT = 10
const BLOCK_WINDOW_MS = 10 * 60_000
const BLOCK_LIMIT = 20
const BUDDY_WINDOW_MS = 10 * 60_000
const BUDDY_LIMIT = 30

interface ReportRow {
  id: string
  reporter_id: string
  target_type: ReportInput['targetType']
  target_id: string
  reason: string
  created_at: Date | string
}

interface BlockRow {
  blocker_id: string
  blocked_id: string
  created_at: Date | string
}

export interface SafetyServiceDeps {
  pool: Pool
  redis: RedisClient
  s3?: Pick<S3Storage, 'deleteObjects'>
  now: () => number
}

export function createSafetyService(deps: SafetyServiceDeps) {
  const { pool, redis, s3, now } = deps

  return {
    async report(visitorId: string, input: ReportInput): Promise<{ report: Report; created: boolean }> {
      await requireWritableUser(pool, visitorId)
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()
      await lazyExpireSignals(pool, nowIso)

      if (
        input?.targetType !== 'signal' &&
        input?.targetType !== 'visitor' &&
        input?.targetType !== 'post' &&
        input?.targetType !== 'comment' &&
        input?.targetType !== 'dm_message' &&
        input?.targetType !== 'meet_message'
      ) {
        throw new DataError('未知的举报目标类型', 'invalid_input')
      }
      if (typeof input.reason !== 'string') {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      if ([...input.reason].length > REPORT_REASON_MAX) {
        throw new DataError(`举报理由不能超过 ${REPORT_REASON_MAX} 字`, 'invalid_input')
      }
      if (!isUuid(input.targetId)) {
        throw new DataError('举报目标不存在', 'not_found')
      }

      if (input.targetType === 'visitor' && input.targetId === visitorId) {
        throw new DataError('不能举报自己', 'forbidden')
      }

      return withTransaction(pool, async (client) => {
        let commentPostId: string | null = null
        // 统一锁序：对信号/帖子/评论加行锁（FOR UPDATE）保证并发举报统计与自动隐藏阈值的线性化
        if (input.targetType === 'signal') {
          const sRes = await client.query<SignalRow>(`SELECT * FROM signals WHERE id = $1 FOR UPDATE`, [
            input.targetId,
          ])
          const signal = sRes.rows[0]
          if (!signal) {
            throw new DataError('举报目标不存在', 'not_found')
          }
          if (signal.visitor_id === visitorId) {
            throw new DataError('不能举报自己发起的信号', 'forbidden')
          }
        } else if (input.targetType === 'post') {
          const pRes = await client.query<{ id: string; author_id: string }>(
            `SELECT id, author_id FROM posts WHERE id = $1 FOR UPDATE`,
            [input.targetId],
          )
          const post = pRes.rows[0]
          if (!post) throw new DataError('举报目标不存在', 'not_found')
          if (post.author_id === visitorId) {
            throw new DataError('不能举报自己的帖子', 'forbidden')
          }
          const visible = await canViewerSeePost(client, post.id, visitorId)
          if (!visible) throw new DataError('举报目标不存在', 'not_found')
        } else if (input.targetType === 'comment') {
          // 先无锁探测所属 post_id，严格遵循全局锁序 posts FOR UPDATE -> post_comments FOR UPDATE，消除 AB-BA 死锁（40P01）
          const cProbe = await client.query<{ post_id: string }>(`SELECT post_id FROM post_comments WHERE id = $1`, [
            input.targetId,
          ])
          const probePostId = cProbe.rows[0]?.post_id
          if (!probePostId) throw new DataError('举报目标不存在', 'not_found')
          const pLock = await client.query<{ id: string }>(`SELECT id FROM posts WHERE id = $1 FOR UPDATE`, [
            probePostId,
          ])
          if (!pLock.rows[0]) throw new DataError('举报目标不存在', 'not_found')

          const cRes = await client.query<{ id: string; post_id: string; author_id: string; parent_id: string | null }>(
            `SELECT id, post_id, author_id, parent_id FROM post_comments WHERE id = $1 FOR UPDATE`,
            [input.targetId],
          )
          const comment = cRes.rows[0]
          if (!comment) throw new DataError('举报目标不存在', 'not_found')
          if (comment.author_id === visitorId) {
            throw new DataError('不能举报自己的评论', 'forbidden')
          }
          const postVisible = await canViewerSeePost(client, comment.post_id, visitorId)
          if (!postVisible) throw new DataError('举报目标不存在', 'not_found')
          const cVisRes = await client.query<{ ok: number }>(
            `SELECT 1 AS ok FROM post_comments c
             WHERE c.id = $1 AND ${visibleCommentWhereSql('c', '$2::uuid')}
               AND (
                 c.parent_id IS NULL
                 OR EXISTS (SELECT 1 FROM post_comments p WHERE p.id = c.parent_id AND ${visibleCommentWhereSql('p', '$2::uuid')})
               )`,
            [comment.id, visitorId],
          )
          if (cVisRes.rows.length === 0) throw new DataError('举报目标不存在', 'not_found')
          commentPostId = comment.post_id
        } else if (input.targetType === 'dm_message') {
          const dmProbe = await client.query<{ conversation_id: string }>(
            `SELECT conversation_id FROM direct_messages WHERE id = $1`,
            [input.targetId],
          )
          const convId = dmProbe.rows[0]?.conversation_id
          if (!convId) throw new DataError('举报目标不存在', 'not_found')
          const convRes = await client.query<{
            id: string
            a_id: string
            b_id: string
            deleted_before_a: Date | string | null
            deleted_seq_a: string
            deleted_before_b: Date | string | null
            deleted_seq_b: string
          }>(
            `SELECT id, a_id, b_id, deleted_before_a, deleted_seq_a, deleted_before_b, deleted_seq_b
             FROM direct_conversations WHERE id = $1 FOR UPDATE`,
            [convId],
          )
          const conv = convRes.rows[0]
          if (!conv || (conv.a_id !== visitorId && conv.b_id !== visitorId)) {
            throw new DataError('举报目标不存在', 'not_found')
          }
          const peerId = conv.a_id === visitorId ? conv.b_id : conv.a_id
          if (await areUsersBlocked(client, visitorId, peerId)) {
            throw new DataError('举报目标不存在', 'not_found')
          }
          const dmRes = await client.query<{ sender_id: string; created_at: Date | string; seq: string }>(
            `SELECT sender_id, created_at, seq FROM direct_messages WHERE id = $1`,
            [input.targetId],
          )
          const dm = dmRes.rows[0]
          if (!dm) throw new DataError('举报目标不存在', 'not_found')
          if (dm.sender_id === visitorId) {
            throw new DataError('不能举报自己', 'forbidden')
          }
          const delTs = conv.a_id === visitorId ? conv.deleted_before_a : conv.deleted_before_b
          const delSeq = Number(conv.a_id === visitorId ? conv.deleted_seq_a : conv.deleted_seq_b)
          if (delTs) {
            const dmIso = toIsoRequired(dm.created_at)
            const delIso = toIsoRequired(delTs)
            const dmSeq = Number(dm.seq)
            if (dmIso < delIso || (dmIso === delIso && dmSeq <= delSeq)) {
              throw new DataError('举报目标不存在', 'not_found')
            }
          }
        } else if (input.targetType === 'meet_message') {
          const mmRes = await client.query<{ room_id: string; sender_id: string }>(
            `SELECT room_id, sender_id FROM meet_messages WHERE id = $1`,
            [input.targetId],
          )
          const mm = mmRes.rows[0]
          if (!mm) throw new DataError('举报目标不存在', 'not_found')
          if (mm.sender_id === visitorId) {
            throw new DataError('不能举报自己', 'forbidden')
          }
          const memRes = await client.query<{ ok: number }>(
            `SELECT 1 AS ok FROM meet_room_members WHERE room_id = $1 AND user_id = $2 AND status = 'active' LIMIT 1`,
            [mm.room_id, visitorId],
          )
          if (memRes.rows.length === 0 || (await areUsersBlocked(client, visitorId, mm.sender_id))) {
            throw new DataError('举报目标不存在', 'not_found')
          }
        } else {
          const uRes = await client.query<{ id: string }>(`SELECT id FROM users WHERE id = $1`, [input.targetId])
          if (!uRes.rows[0]) {
            throw new DataError('举报目标不存在', 'not_found')
          }
        }

        const existingRes = await client.query<ReportRow>(
          `SELECT * FROM reports WHERE reporter_id = $1 AND target_type = $2 AND target_id = $3`,
          [visitorId, input.targetType, input.targetId],
        )
        if (existingRes.rows[0]) {
          const row = existingRes.rows[0]
          return {
            report: {
              id: row.id,
              reporterId: row.reporter_id,
              targetType: row.target_type,
              targetId: row.target_id,
              reason: row.reason,
              createdAt: toIsoRequired(row.created_at),
            },
            created: false,
          }
        }

        await consumeRateBucket(
          redis,
          `gs:rl:report:${visitorId}`,
          nowMs,
          REPORT_WINDOW_MS,
          REPORT_LIMIT,
          '举报得太频繁了，稍后再试',
        )

        // ON CONFLICT (reporter_id, target_type, target_id) DO NOTHING 保证并发双点举报也幂等
        const insRes = await client.query<ReportRow>(
          `INSERT INTO reports (id, reporter_id, target_type, target_id, reason, created_at)
           VALUES ($1, $2, $3, $4, $5, $6::timestamptz)
           ON CONFLICT (reporter_id, target_type, target_id) DO NOTHING
           RETURNING *`,
          [crypto.randomUUID(), visitorId, input.targetType, input.targetId, input.reason, nowIso],
        )
        let row = insRes.rows[0]
        let created = true
        if (!row) {
          created = false
          row = (
            await client.query<ReportRow>(
              `SELECT * FROM reports WHERE reporter_id = $1 AND target_type = $2 AND target_id = $3`,
              [visitorId, input.targetType, input.targetId],
            )
          ).rows[0]!
        }

        if (input.targetType === 'signal') {
          const cntRes = await client.query<{ cnt: number }>(
            `SELECT COUNT(DISTINCT reporter_id)::int AS cnt
             FROM reports
             WHERE target_type = 'signal' AND target_id = $1`,
            [input.targetId],
          )
          if ((cntRes.rows[0]?.cnt ?? 0) >= SIGNAL_AUTO_REMOVE_REPORTS) {
            await client.query(
              `UPDATE signals
               SET status = 'removed', ended_at = COALESCE(ended_at, $2::timestamptz)
               WHERE id = $1 AND status <> 'removed'`,
              [input.targetId, nowIso],
            )
          }
        } else if (input.targetType === 'post') {
          const cntRes = await client.query<{ cnt: number }>(
            `SELECT COUNT(DISTINCT reporter_id)::int AS cnt
             FROM reports
             WHERE target_type = 'post' AND target_id = $1`,
            [input.targetId],
          )
          if ((cntRes.rows[0]?.cnt ?? 0) >= POST_AUTO_HIDE_REPORTS) {
            await client.query(`UPDATE posts SET auto_hidden = true WHERE id = $1 AND auto_hidden = false`, [
              input.targetId,
            ])
          }
        } else if (input.targetType === 'comment' && commentPostId) {
          const cntRes = await client.query<{ cnt: number }>(
            `SELECT COUNT(DISTINCT reporter_id)::int AS cnt
             FROM reports
             WHERE target_type = 'comment' AND target_id = $1`,
            [input.targetId],
          )
          if ((cntRes.rows[0]?.cnt ?? 0) >= COMMENT_AUTO_HIDE_REPORTS) {
            await client.query(`UPDATE post_comments SET auto_hidden = true WHERE id = $1 AND auto_hidden = false`, [
              input.targetId,
            ])
            await client.query(
              `UPDATE posts
               SET comment_count = (SELECT COUNT(*)::int FROM post_comments WHERE post_id = $1 AND auto_hidden = false)
               WHERE id = $1`,
              [commentPostId],
            )
          }
        }

        return {
          report: {
            id: row.id,
            reporterId: row.reporter_id,
            targetType: row.target_type,
            targetId: row.target_id,
            reason: row.reason,
            createdAt: toIsoRequired(row.created_at),
          },
          created,
        }
      })
    },

    async block(visitorId: string, targetVisitorId: string): Promise<{ block: Block; created: boolean }> {
      await requireRegisteredUser(pool, visitorId)
      if (!isUuid(targetVisitorId)) {
        throw new DataError('访客不存在', 'not_found')
      }
      if (visitorId === targetVisitorId) {
        throw new DataError('不能拉黑自己', 'forbidden')
      }
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()

      return withTransaction(pool, async (client) => {
        const [aId, bId] = orderedBuddyPair(visitorId, targetVisitorId)
        // 严格遵循锁序：先按固定序锁双方 users 行串行化 (A, B) 对的 block/wishBuddy/removeBuddy，再锁 signals，最后操作 buddies
        const lockedUsers = await client.query<{ id: string }>(
          `SELECT id FROM users WHERE id = ANY($1::uuid[]) ORDER BY id ASC FOR UPDATE`,
          [[aId, bId]],
        )
        if (!lockedUsers.rows.some((r) => r.id === targetVisitorId)) {
          throw new DataError('访客不存在', 'not_found')
        }

        // 先查是否已存在（幂等不计频控）
        const existingRes = await client.query<BlockRow>(
          `SELECT * FROM blocks WHERE blocker_id = $1 AND blocked_id = $2`,
          [visitorId, targetVisitorId],
        )
        const existing = existingRes.rows[0]
        if (!existing) {
          await consumeRateBucket(
            redis,
            `gs:rl:block:${visitorId}`,
            nowMs,
            BLOCK_WINDOW_MS,
            BLOCK_LIMIT,
            '操作太频繁了，稍后再试',
          )
        }

        let blockRow: BlockRow
        let created = false
        if (existing) {
          blockRow = existing
        } else {
          const ins = await client.query<BlockRow>(
            `INSERT INTO blocks (blocker_id, blocked_id, created_at)
             VALUES ($1, $2, $3::timestamptz)
             ON CONFLICT (blocker_id, blocked_id) DO NOTHING
             RETURNING *`,
            [visitorId, targetVisitorId, nowIso],
          )
          if (ins.rows[0]) {
            blockRow = ins.rows[0]
            created = true
          } else {
            blockRow = (
              await client.query<BlockRow>(`SELECT * FROM blocks WHERE blocker_id = $1 AND blocked_id = $2`, [
                visitorId,
                targetVisitorId,
              ])
            ).rows[0]!
          }
        }

        // 注意 PostgreSQL 禁用 SELECT DISTINCT ... FOR UPDATE（0A000），故用 WHERE EXISTS + ORDER BY s.id ASC FOR UPDATE：
        // 按 id 升序锁住双方涉及的信号，移出房间成员并同步释放 signal_responses 占座状态（防 unblock 后超员，H-1）
        const affectedSignals = await client.query<{ id: string; visitor_id: string }>(
          `SELECT s.id, s.visitor_id
           FROM signals s
           WHERE EXISTS (
             SELECT 1 FROM signal_responses r
             WHERE r.signal_id = s.id
               AND (
                 (s.visitor_id = $1 AND r.responder_id = $2)
                 OR (s.visitor_id = $2 AND r.responder_id = $1)
               )
           )
           ORDER BY s.id ASC
           FOR UPDATE`,
          [visitorId, targetVisitorId],
        )

        for (const sig of affectedSignals.rows) {
          const responderId = sig.visitor_id === visitorId ? targetVisitorId : visitorId
          await client.query(
            `UPDATE meet_room_members m
             SET status = 'removed_by_block', left_at = $3::timestamptz
             FROM meet_rooms mr
             WHERE m.room_id = mr.id
               AND mr.signal_id = $1
               AND m.user_id = $2
               AND m.status = 'active'`,
            [sig.id, responderId, nowIso],
          )
          await client.query(
            `UPDATE signal_responses
             SET status = 'left', updated_at = $3::timestamptz
             WHERE signal_id = $1 AND responder_id = $2 AND status = 'accepted'`,
            [sig.id, responderId, nowIso],
          )
        }

        // 最后先删双方意愿、搭子、关注、碰面记录、私信会话（含举报）与互动通知（DATA §18.9 / §33.1 / §34.3 / §35.3）
        await client.query(
          `DELETE FROM buddy_wishes
           WHERE (wisher_id = $1 AND target_id = $2) OR (wisher_id = $2 AND target_id = $1)`,
          [visitorId, targetVisitorId],
        )
        await client.query(`DELETE FROM buddies WHERE a_id = $1 AND b_id = $2`, [aId, bId])
        await client.query(
          `DELETE FROM follows
           WHERE (follower_id = $1 AND followee_id = $2) OR (follower_id = $2 AND followee_id = $1)`,
          [visitorId, targetVisitorId],
        )
        await client.query(`DELETE FROM user_meetups WHERE a_id = $1 AND b_id = $2`, [aId, bId])
        await client.query(
          `DELETE FROM reports
           WHERE target_type = 'dm_message'
             AND target_id IN (
               SELECT m.id FROM direct_messages m
               JOIN direct_conversations dc ON dc.id = m.conversation_id
               WHERE dc.a_id = $1 AND dc.b_id = $2
             )`,
          [aId, bId],
        )
        // 级联删除私信会话前，收集挂载在该会话上的私域聊天图片与视频对象键，事务提交后同步清理 S3/RustFS
        const convImgs = await client.query<{ staging_key: string; object_key: string | null; thumb_key: string | null }>(
          `SELECT ci.staging_key, ci.object_key, ci.thumb_key
           FROM chat_images ci
           JOIN direct_conversations dc ON dc.id = ci.conversation_id
           WHERE dc.a_id = $1 AND dc.b_id = $2`,
          [aId, bId],
        )
        const convVids = await client.query<{ staging_key: string; object_key: string | null; poster_key: string | null }>(
          `SELECT mv.staging_key, mv.object_key, mv.poster_key
           FROM media_videos mv
           JOIN direct_conversations dc ON dc.id = mv.conversation_id
           WHERE dc.a_id = $1 AND dc.b_id = $2`,
          [aId, bId],
        )
        const chatMediaKeys: string[] = []
        for (const row of convImgs.rows) {
          if (row.staging_key) chatMediaKeys.push(row.staging_key)
          if (row.object_key) chatMediaKeys.push(row.object_key)
          if (row.thumb_key) chatMediaKeys.push(row.thumb_key)
        }
        for (const row of convVids.rows) {
          if (row.staging_key) chatMediaKeys.push(row.staging_key)
          if (row.object_key) chatMediaKeys.push(row.object_key)
          if (row.poster_key) chatMediaKeys.push(row.poster_key)
        }

        await client.query(`DELETE FROM direct_conversations WHERE a_id = $1 AND b_id = $2`, [aId, bId])
        await cleanupNotificationsOnBlock(client, visitorId, targetVisitorId)

        return {
          result: {
            block: {
              blockerId: blockRow.blocker_id,
              blockedId: blockRow.blocked_id,
              createdAt: toIsoRequired(blockRow.created_at),
            },
            created,
          },
          chatMediaKeys,
        }
      }).then(({ result, chatMediaKeys }) => {
        if (s3 && chatMediaKeys.length > 0) {
          void s3.deleteObjects(chatMediaKeys)
        }
        void markRecommendProfileDirty(redis, visitorId)
        void markRecommendProfileDirty(redis, targetVisitorId)
        // V1.2-5：事务已提交，只通知拉黑发起人本人（多端刷新私信列表）；
        // 绝不通知被拉黑方，否则对方可凭「事件到达时刻」探测自己被拉黑（时序侧信道）
        publishRealtime(redis, [visitorId], 'dm', {})
        return result
      })
    },

    async unblock(visitorId: string, targetVisitorId: string): Promise<void> {
      await requireRegisteredUser(pool, visitorId)
      if (!isUuid(targetVisitorId)) return
      await pool.query(`DELETE FROM blocks WHERE blocker_id = $1 AND blocked_id = $2`, [
        visitorId,
        targetVisitorId,
      ])
    },

    async wishBuddy(visitorId: string, roomId: string, targetVisitorId?: string): Promise<BuddyState> {
      await requireWritableUser(pool, visitorId)
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()
      await lazyExpireSignals(pool, nowIso)

      if (!isUuid(roomId)) {
        throw new DataError('接头房间不存在', 'not_found')
      }
      if (targetVisitorId !== undefined && (!isUuid(targetVisitorId) || targetVisitorId === visitorId)) {
        throw new DataError('接头房间不存在', 'not_found')
      }

      let resolvedPeerId: string | null = null
      let newlyFormed = false
      const state = await withTransaction(pool, async (client): Promise<BuddyState> => {
        const rRes = await client.query<MeetRoomRow>(`SELECT * FROM meet_rooms WHERE id = $1`, [roomId])
        const room = rRes.rows[0]
        if (!room) throw new DataError('接头房间不存在', 'not_found')

        const probeMembers = (
          await client.query<MeetRoomMemberRow>(
            `SELECT * FROM meet_room_members WHERE room_id = $1 ORDER BY joined_at ASC, user_id ASC`,
            [room.id],
          )
        ).rows
        const probeMe = probeMembers.find((m) => m.user_id === visitorId && m.status === 'active')
        if (!probeMe) throw new DataError('接头房间不存在', 'not_found')

        let peerId: string | undefined
        if (!room.is_group) {
          const onlyPeer = room.initiator_id === visitorId ? room.responder_id! : room.initiator_id
          if (targetVisitorId !== undefined && targetVisitorId !== onlyPeer) {
            throw new DataError('接头房间不存在', 'not_found')
          }
          peerId = onlyPeer
        } else if (targetVisitorId !== undefined) {
          // 群聊按指定成员点「下次还约」：目标必须是仍在房的 active 成员
          const targetMember = probeMembers.find((m) => m.user_id === targetVisitorId && m.status === 'active')
          peerId = targetMember?.user_id
        } else if (probeMe.role === 'responder') {
          peerId = room.initiator_id
        } else {
          // 共享房发起人未指定目标时兼容兜底：取最近活跃的一名在房成员
          const candidate = [...probeMembers]
            .reverse()
            .find((m) => m.user_id !== visitorId && m.status === 'active')
          peerId = candidate?.user_id
        }
        if (!peerId || peerId === visitorId) {
          throw new DataError('接头房间不存在', 'not_found')
        }
        resolvedPeerId = peerId

        // 先按固定序锁双方 users 行，串行化互点 wishBuddy 与 block / removeBuddy（H-2）
        const [aId, bId] = orderedBuddyPair(visitorId, peerId)
        await client.query(`SELECT id FROM users WHERE id = ANY($1::uuid[]) ORDER BY id ASC FOR UPDATE`, [
          [aId, bId],
        ])

        if (await areUsersBlocked(client, visitorId, peerId)) {
          throw new DataError('接头房间不存在', 'not_found')
        }
        const members = (
          await client.query<MeetRoomMemberRow>(
            `SELECT * FROM meet_room_members WHERE room_id = $1 ORDER BY joined_at ASC, user_id ASC`,
            [room.id],
          )
        ).rows
        const meMember = members.find((m) => m.user_id === visitorId && m.status === 'active')
        const peerMember = members.find((m) => m.user_id === peerId && m.status === 'active')
        if (!meMember || !peerMember) {
          throw new DataError('接头房间不存在', 'not_found')
        }
        const buddyRes = await client.query<{ a_id: string }>(
          `SELECT a_id FROM buddies WHERE a_id = $1 AND b_id = $2`,
          [aId, bId],
        )
        if (buddyRes.rows[0]) {
          return { wished: true, isBuddy: true }
        }

        if (!meMember.spoke || !peerMember.spoke) {
          throw new DataError('双方都说过话后才能约下次', 'conflict')
        }

        const existingWish = await client.query<{ wisher_id: string }>(
          `SELECT wisher_id FROM buddy_wishes WHERE wisher_id = $1 AND target_id = $2`,
          [visitorId, peerId],
        )
        if (!existingWish.rows[0]) {
          await consumeRateBucket(
            redis,
            `gs:rl:buddy:${visitorId}`,
            nowMs,
            BUDDY_WINDOW_MS,
            BUDDY_LIMIT,
            '操作太频繁了，稍后再试',
          )
          await client.query(
            `INSERT INTO buddy_wishes (wisher_id, target_id, room_id, created_at)
             VALUES ($1, $2, $3, $4::timestamptz)
             ON CONFLICT (wisher_id, target_id) DO NOTHING`,
            [visitorId, peerId, room.id, nowIso],
          )
        }

        const peerWish = await client.query<{ wisher_id: string }>(
          `SELECT wisher_id FROM buddy_wishes WHERE wisher_id = $1 AND target_id = $2`,
          [peerId, visitorId],
        )
        if (!peerWish.rows[0]) {
          return { wished: true, isBuddy: false }
        }

        await client.query(
          `INSERT INTO buddies (a_id, b_id, room_id, created_at)
           VALUES ($1, $2, $3, $4::timestamptz)
           ON CONFLICT (a_id, b_id) DO NOTHING`,
          [aId, bId, room.id, nowIso],
        )
        await promoteTrustedDmBetween(client, visitorId, peerId)
        await evaluateBuddyAchievement(client, visitorId, peerId, nowIso)
        newlyFormed = true
        return { wished: true, isBuddy: true }
      })
      if (newlyFormed && resolvedPeerId) {
        void markRecommendProfileDirty(redis, visitorId)
        void markRecommendProfileDirty(redis, resolvedPeerId)
      }
      return state
    },

    async listBuddies(visitorId: string): Promise<BuddyView[]> {
      await requireActiveUser(pool, visitorId)

      type BuddyJoinRow = {
        peer_id: string
        since: Date | string
        name: string
        avatar_seed: string
        avatar_url: string | null
        slice_id: string | null
        is_demo: boolean
      }
      const res = await pool.query<BuddyJoinRow>(
        `SELECT CASE WHEN bd.a_id = $1 THEN bd.b_id ELSE bd.a_id END AS peer_id,
                bd.created_at AS since,
                u.name, u.avatar_seed, u.avatar_url, u.slice_id, u.is_demo
         FROM buddies bd
         JOIN users u ON u.id = (CASE WHEN bd.a_id = $1 THEN bd.b_id ELSE bd.a_id END)
         WHERE (bd.a_id = $1 OR bd.b_id = $1)
           AND NOT EXISTS (
             SELECT 1 FROM blocks b
             WHERE (b.blocker_id = $1 AND b.blocked_id = u.id)
                OR (b.blocker_id = u.id AND b.blocked_id = $1)
           )
         ORDER BY bd.created_at DESC
         LIMIT $2`,
        [visitorId, BUDDIES_LIMIT],
      )

      return res.rows.map((row) => ({
        peer: toVisitorPublic({
          id: row.peer_id,
          name: row.name,
          avatar_seed: row.avatar_seed,
          avatar_url: row.avatar_url,
          slice_id: row.slice_id,
          is_demo: row.is_demo,
        }),
        since: toIsoRequired(row.since),
        isDemo: Boolean(row.is_demo),
      }))
    },

    async removeBuddy(visitorId: string, peerId: string): Promise<void> {
      await requireRegisteredUser(pool, visitorId)
      if (!isUuid(peerId) || peerId === visitorId) return

      await withTransaction(pool, async (client) => {
        // 与 block / wishBuddy 共用 users(升序) -> buddies 全局锁序，防止双向并发操作死锁
        const [aId, bId] = orderedBuddyPair(visitorId, peerId)
        await client.query(`SELECT id FROM users WHERE id = ANY($1::uuid[]) ORDER BY id ASC FOR UPDATE`, [
          [aId, bId],
        ])
        const existing = await client.query<{ a_id: string }>(
          `SELECT a_id FROM buddies WHERE a_id = $1 AND b_id = $2 FOR UPDATE`,
          [aId, bId],
        )
        if (existing.rows[0]) {
          // 是搭子：先删双方意愿，再删搭子行
          await client.query(
            `DELETE FROM buddy_wishes
             WHERE (wisher_id = $1 AND target_id = $2) OR (wisher_id = $2 AND target_id = $1)`,
            [visitorId, peerId],
          )
          await client.query(`DELETE FROM buddies WHERE a_id = $1 AND b_id = $2`, [aId, bId])
        } else {
          // 不是搭子：只清本人对此人的意愿，不动对方意愿
          await client.query(`DELETE FROM buddy_wishes WHERE wisher_id = $1 AND target_id = $2`, [
            visitorId,
            peerId,
          ])
        }
      }).then(() => {
        void markRecommendProfileDirty(redis, visitorId)
        void markRecommendProfileDirty(redis, peerId)
      })
    },
  }
}

export type SafetyService = ReturnType<typeof createSafetyService>
