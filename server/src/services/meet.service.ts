import crypto from 'node:crypto'
import type { Pool } from 'pg'
import {
  bareText,
  sensitiveText,
  type ChatMessageAttachmentInput,
  type MeetMessage,
  type MeetRoom,
  type MeetRoomSnapshot,
  type MeetRoomView,
  type SignalStatus,
  type VisitorPublic,
} from '@/data/constants'
import { DataError } from '@/data/errors'
import { STRIPPED_CHARS } from '@/lib/searchText'
import { containsSensitive } from '@/lib/sensitive'

import { onCommit, withTransaction } from '../db/pool'
import { publishRealtime } from '../realtime/publisher'
import type { RedisClient } from '../redis/client'
import type { FunnelService } from './funnel.service'
import {
  claimChatAttachment,
  extractChatMediaFields,
  previewForChatMessage,
  validateChatAttachment,
} from './chatMedia.shared'
import { recordMeetupAndEvaluateAchievements } from './notification.shared'
import { markRecommendProfileDirty } from './recommend.shared'
import {
  areUsersBlocked,
  buildMeetRoomView,
  computeReadOnly,
  consumeRateBucket,
  isUuid,
  lazyExpireSignals,
  MY_ROOMS_LIMIT,
  requireActiveUser,
  requireRegisteredUser,
  requireWritableUser,
  ROOM_MESSAGES_LIMIT,
  ROOM_READONLY_MS,
  toIso,
  toIsoRequired,
  toVisitorPublic,
  type MeetMessageRow,
  type MeetRoomMemberRow,
  type MeetRoomRow,
  type Queryable,
  type SignalRow,
} from './signal.shared'

const MESSAGE_WINDOW_MS = 60_000
const MESSAGE_LIMIT = 20
const MESSAGE_MAX_CHARS = 40

interface MemberWithUser extends MeetRoomMemberRow {
  u_name: string
  u_avatar_seed: string
  u_avatar_url: string | null
  u_slice_id: string | null
  u_is_demo: boolean
}

interface RoomContext {
  room: MeetRoomRow
  signalStatus: SignalStatus
  signalEndedAt: string | null
  signalIsDemo: boolean
  meMember: MemberWithUser
  visiblePeers: MemberWithUser[]
  allMembers: MemberWithUser[]
}

function normalizeMeetMessageText(raw: unknown): string {
  if (typeof raw !== 'string') throw new DataError('请求内容无效', 'invalid_input')
  const cleaned = raw.replace(STRIPPED_CHARS, '').trim()
  if (bareText(cleaned).trim() === '') {
    throw new DataError('消息不能为空', 'invalid_input')
  }
  if ([...cleaned].length > MESSAGE_MAX_CHARS) {
    throw new DataError(`消息不能超过 ${MESSAGE_MAX_CHARS} 字`, 'invalid_input')
  }
  const hit = containsSensitive(sensitiveText(cleaned))
  if (hit) {
    throw new DataError(`消息包含敏感词「${hit}」，请修改后重试`, 'invalid_input')
  }
  return cleaned
}

export interface MeetServiceDeps {
  pool: Pool
  redis: RedisClient
  now: () => number
  funnelService?: FunnelService
}

export function createMeetService(deps: MeetServiceDeps) {
  const { pool, redis, now, funnelService } = deps
  const iso = () => new Date(now()).toISOString()

  async function loadMembers(queryable: Queryable, roomId: string): Promise<MemberWithUser[]> {
    const res = await queryable.query<MemberWithUser>(
      `SELECT m.*, u.name AS u_name, u.avatar_seed AS u_avatar_seed,
              u.avatar_url AS u_avatar_url, u.slice_id AS u_slice_id, u.is_demo AS u_is_demo
       FROM meet_room_members m
       JOIN users u ON u.id = m.user_id
       WHERE m.room_id = $1
       ORDER BY m.joined_at ASC, m.user_id ASC`,
      [roomId],
    )
    return res.rows
  }

  async function loadBlockedSet(queryable: Queryable, viewerId: string): Promise<Set<string>> {
    const res = await queryable.query<{ peer_id: string }>(
      `SELECT blocked_id AS peer_id FROM blocks WHERE blocker_id = $1
       UNION
       SELECT blocker_id AS peer_id FROM blocks WHERE blocked_id = $1`,
      [viewerId],
    )
    return new Set(res.rows.map((r) => r.peer_id))
  }

  async function loadRoomContext(
    queryable: Queryable,
    roomId: string,
    viewerId: string,
  ): Promise<{ ctx: RoomContext | null; blocked1v1: boolean }> {
    if (!isUuid(roomId) || !isUuid(viewerId)) {
      return { ctx: null, blocked1v1: false }
    }
    const rRes = await queryable.query<
      MeetRoomRow & {
        sig_status: SignalStatus
        sig_ended_at: Date | string | null
        sig_is_demo: boolean
      }
    >(
      `SELECT r.*, s.status AS sig_status, s.ended_at AS sig_ended_at, s.is_demo AS sig_is_demo
       FROM meet_rooms r
       JOIN signals s ON s.id = r.signal_id
       WHERE r.id = $1`,
      [roomId],
    )
    const room = rRes.rows[0]
    if (!room) return { ctx: null, blocked1v1: false }

    const allMembers = await loadMembers(queryable, room.id)
    const meMember = allMembers.find((m) => m.user_id === viewerId && m.status === 'active')
    const blockedIds = await loadBlockedSet(queryable, viewerId)

    if (!room.is_group) {
      const isParty = room.initiator_id === viewerId || room.responder_id === viewerId
      if (!isParty) return { ctx: null, blocked1v1: false }
      const peerId = room.initiator_id === viewerId ? room.responder_id! : room.initiator_id
      if (blockedIds.has(peerId)) {
        return { ctx: null, blocked1v1: true }
      }
      if (!meMember) return { ctx: null, blocked1v1: false }
      const peerMember = allMembers.find((m) => m.user_id === peerId)
      return {
        ctx: {
          room,
          signalStatus: room.sig_status,
          signalEndedAt: toIso(room.sig_ended_at),
          signalIsDemo: Boolean(room.sig_is_demo),
          meMember,
          visiblePeers: peerMember ? [peerMember] : [],
          allMembers,
        },
        blocked1v1: false,
      }
    }

    // S1 多人共享房：被发起人拉黑时成员 status='removed_by_block'，不可见；
    // 即使 blocks 表存在与发起人的拉黑记录，回应方不可见
    if (!meMember) return { ctx: null, blocked1v1: false }
    if (meMember.role === 'responder' && blockedIds.has(room.initiator_id)) {
      return { ctx: null, blocked1v1: false }
    }

    const visiblePeers = allMembers.filter(
      (m) => m.user_id !== viewerId && m.status === 'active' && !blockedIds.has(m.user_id),
    )

    return {
      ctx: {
        room,
        signalStatus: room.sig_status,
        signalEndedAt: toIso(room.sig_ended_at),
        signalIsDemo: Boolean(room.sig_is_demo),
        meMember,
        visiblePeers,
        allMembers,
      },
      blocked1v1: false,
    }
  }

  async function loadMessagesForContext(
    queryable: Queryable,
    ctx: RoomContext,
    viewerId: string,
  ): Promise<MeetMessage[]> {
    // S1 共享房内互拉黑成员互隐对方消息；1v1 房间无拉黑才可见
    // 群聊 JOIN users 带回发送者公开信息，确保成员退出后历史发言仍能准确区分作者
    const res = await queryable.query<
      MeetMessageRow & {
        seq: string
        u_name: string
        u_avatar_seed: string
        u_avatar_url: string | null
        u_slice_id: string | null
        u_is_demo: boolean
      }
    >(
      `SELECT id, seq, room_id, sender_id, text, msg_type, media_id, media_meta, sticker_id, created_at,
              u_name, u_avatar_seed, u_avatar_url, u_slice_id, u_is_demo
       FROM (
         SELECT m.id, m.seq, m.room_id, m.sender_id, m.text, m.msg_type, m.media_id, m.media_meta, m.sticker_id, m.created_at,
                u.name AS u_name, u.avatar_seed AS u_avatar_seed,
                u.avatar_url AS u_avatar_url, u.slice_id AS u_slice_id, u.is_demo AS u_is_demo
         FROM meet_messages m
         JOIN users u ON u.id = m.sender_id
         WHERE m.room_id = $1
           AND NOT EXISTS (
             SELECT 1 FROM blocks b
             WHERE (b.blocker_id = $2::uuid AND b.blocked_id = m.sender_id)
                OR (b.blocker_id = m.sender_id AND b.blocked_id = $2::uuid)
           )
         ORDER BY m.created_at DESC, m.seq DESC
         LIMIT $3
       ) sub
       ORDER BY created_at ASC, seq ASC`,
      [ctx.room.id, viewerId, ROOM_MESSAGES_LIMIT],
    )

    return res.rows.map((m) => ({
      id: m.id,
      roomId: m.room_id,
      senderId: m.sender_id,
      text: m.text,
      ...extractChatMediaFields(m),
      createdAt: toIsoRequired(m.created_at),
      ...(ctx.room.is_group
        ? {
            sender: toVisitorPublic({
              id: m.sender_id,
              name: m.u_name,
              avatar_seed: m.u_avatar_seed,
              avatar_url: m.u_avatar_url,
              slice_id: m.u_slice_id,
              is_demo: m.u_is_demo,
            }),
          }
        : {}),
    }))
  }

  async function toViewFromContext(
    queryable: Queryable,
    ctx: RoomContext,
    viewerId: string,
    prefetchedMessages?: MeetMessage[],
  ): Promise<MeetRoomView> {
    const primaryPeerMember =
      ctx.meMember.role === 'responder'
        ? ctx.allMembers.find((m) => m.user_id === ctx.room.initiator_id) ?? ctx.visiblePeers[0]
        : ctx.visiblePeers[ctx.visiblePeers.length - 1] ??
          (ctx.room.is_group
            ? undefined
            : ctx.allMembers.find((m) => m.user_id !== viewerId && m.status === 'active'))

    const peer: VisitorPublic = primaryPeerMember
      ? toVisitorPublic({
          id: primaryPeerMember.user_id,
          name: primaryPeerMember.u_name,
          avatar_seed: primaryPeerMember.u_avatar_seed,
          avatar_url: primaryPeerMember.u_avatar_url,
          slice_id: primaryPeerMember.u_slice_id,
          is_demo: primaryPeerMember.u_is_demo,
        })
      : { id: ctx.room.initiator_id, name: '暂无同行成员', avatarSeed: 'default', isDemo: false }

    const peerId = peer.id
    const relRes = await queryable.query<{ my_wish: boolean; is_buddy: boolean }>(
      `SELECT
         EXISTS (SELECT 1 FROM buddy_wishes w WHERE w.wisher_id = $1 AND w.target_id = $2) AS my_wish,
         EXISTS (SELECT 1 FROM buddies bd WHERE bd.a_id = LEAST($1::uuid, $2::uuid) AND bd.b_id = GREATEST($1::uuid, $2::uuid)) AS is_buddy`,
      [viewerId, peerId],
    )
    const rel = relRes.rows[0] ?? { my_wish: false, is_buddy: false }

    let lastMessage: MeetRoomView['lastMessage'] = null
    if (prefetchedMessages) {
      const last = prefetchedMessages[prefetchedMessages.length - 1]
      if (last) {
        lastMessage = {
          senderId: last.senderId,
          text: last.text,
          ...(last.type ? { type: last.type } : {}),
          ...(last.stickerId ? { stickerId: last.stickerId } : {}),
          createdAt: last.createdAt,
          ...(ctx.room.is_group && last.sender ? { senderName: last.sender.name } : {}),
        }
      }
    } else if (ctx.room.is_group) {
      // S1 共享房内互隐拉黑成员消息，因此按查看者实时查最新可见消息并带发送者昵称
      const lastRes = await queryable.query<MeetMessageRow & { u_name: string }>(
        `SELECT m.id, m.room_id, m.sender_id, m.text, m.msg_type, m.media_meta, m.sticker_id, m.created_at, u.name AS u_name
         FROM meet_messages m
         JOIN users u ON u.id = m.sender_id
         WHERE m.room_id = $1
           AND NOT EXISTS (
             SELECT 1 FROM blocks b
             WHERE (b.blocker_id = $2::uuid AND b.blocked_id = m.sender_id)
                OR (b.blocker_id = m.sender_id AND b.blocked_id = $2::uuid)
           )
         ORDER BY m.created_at DESC, m.seq DESC
         LIMIT 1`,
        [ctx.room.id, viewerId],
      )
      const last = lastRes.rows[0]
      if (last) {
        const lastMedia = extractChatMediaFields(last)
        lastMessage = {
          senderId: last.sender_id,
          senderName: last.u_name,
          text: last.text,
          ...(lastMedia.type ? { type: lastMedia.type } : {}),
          ...(lastMedia.stickerId ? { stickerId: lastMedia.stickerId } : {}),
          createdAt: toIsoRequired(last.created_at),
        }
      }
    } else if (ctx.room.last_sender_id && ctx.room.last_text && ctx.room.last_at) {
      lastMessage = {
        senderId: ctx.room.last_sender_id,
        text: ctx.room.last_text,
        createdAt: toIsoRequired(ctx.room.last_at),
      }
    }

    const met = ctx.room.is_group
      ? ctx.meMember.spoke &&
        (ctx.meMember.role === 'responder'
          ? Boolean(ctx.allMembers.find((m) => m.user_id === ctx.room.initiator_id)?.spoke)
          : ctx.visiblePeers.some((p) => p.spoke))
      : ctx.allMembers.filter((m) => m.status === 'active').length >= 2 &&
        ctx.allMembers.every((m) => m.status !== 'active' || m.spoke)

    const membersList = ctx.room.is_group
      ? ctx.visiblePeers.map((m) =>
          toVisitorPublic({
            id: m.user_id,
            name: m.u_name,
            avatar_seed: m.u_avatar_seed,
            avatar_url: m.u_avatar_url,
            slice_id: m.u_slice_id,
            is_demo: m.u_is_demo,
          }),
        )
      : undefined

    const activeCount = ctx.room.is_group ? ctx.visiblePeers.length + 1 : undefined

    let memberBuddyStates: Record<string, { myWish: boolean; isBuddy: boolean }> | undefined
    if (ctx.room.is_group) {
      memberBuddyStates = {}
      const peerIds = ctx.visiblePeers.map((m) => m.user_id)
      if (peerIds.length > 0) {
        const [wishRes, buddyRes] = await Promise.all([
          queryable.query<{ target_id: string }>(
            `SELECT target_id FROM buddy_wishes WHERE wisher_id = $1 AND target_id = ANY($2::uuid[])`,
            [viewerId, peerIds],
          ),
          queryable.query<{ peer_id: string }>(
            `SELECT CASE WHEN a_id = $1::uuid THEN b_id ELSE a_id END AS peer_id
             FROM buddies
             WHERE (a_id = $1::uuid AND b_id = ANY($2::uuid[]))
                OR (b_id = $1::uuid AND a_id = ANY($2::uuid[]))`,
            [viewerId, peerIds],
          ),
        ])
        const wishedSet = new Set(wishRes.rows.map((r) => r.target_id))
        const buddySet = new Set(buddyRes.rows.map((r) => r.peer_id))
        for (const pid of peerIds) {
          memberBuddyStates[pid] = { myWish: wishedSet.has(pid), isBuddy: buddySet.has(pid) }
        }
      }
    }

    return buildMeetRoomView({
      room: ctx.room,
      signalStatus: ctx.signalStatus,
      signalEndedAt: ctx.signalEndedAt,
      signalIsDemo: ctx.signalIsDemo,
      role: ctx.meMember.role,
      peer,
      lastMessage,
      met,
      myWish: Boolean(rel.my_wish),
      isBuddy: Boolean(rel.is_buddy),
      nowMs: now(),
      members: membersList,
      memberCount: activeCount,
      memberBuddyStates,
    })
  }

  return {
    async getMeetRoom(visitorId: string, signalId: string): Promise<MeetRoom | null> {
      if (!isUuid(visitorId) || !isUuid(signalId)) return null
      await lazyExpireSignals(pool, iso(), { signalId })

      const res = await pool.query<MeetRoomRow>(
        `SELECT r.*
         FROM meet_rooms r
         JOIN meet_room_members m ON m.room_id = r.id
         WHERE r.signal_id = $1
           AND m.user_id = $2
           AND m.status = 'active'
           AND (
             (
               r.is_group = false
               AND EXISTS (
                 SELECT 1 FROM meet_room_members pm
                 WHERE pm.room_id = r.id AND pm.user_id <> $2 AND pm.status = 'active'
               )
               AND NOT EXISTS (
                 SELECT 1 FROM blocks b
                 WHERE (b.blocker_id = r.initiator_id AND b.blocked_id = r.responder_id)
                    OR (b.blocker_id = r.responder_id AND b.blocked_id = r.initiator_id)
               )
             )
             OR (
               r.is_group = true
               AND NOT EXISTS (
                 SELECT 1 FROM blocks b
                 WHERE (b.blocker_id = r.initiator_id AND b.blocked_id = $2)
                    OR (b.blocker_id = $2 AND b.blocked_id = r.initiator_id)
               )
             )
           )
         ORDER BY r.created_at DESC
         LIMIT 1`,
        [signalId, visitorId],
      )
      const room = res.rows[0]
      if (!room) return null
      const responderId = room.responder_id ?? (room.initiator_id === visitorId ? room.initiator_id : visitorId)
      return {
        id: room.id,
        signalId: room.signal_id,
        initiatorId: room.initiator_id,
        responderId,
        createdAt: toIsoRequired(room.created_at),
      }
    },

    async getMeetRoomById(visitorId: string, roomId: string): Promise<MeetRoomView | null> {
      if (!isUuid(visitorId) || !isUuid(roomId)) return null
      await lazyExpireSignals(pool, iso())
      const { ctx } = await loadRoomContext(pool, roomId, visitorId)
      if (!ctx) return null
      return toViewFromContext(pool, ctx, visitorId)
    },

    async getMeetRoomSnapshot(visitorId: string, roomId: string): Promise<MeetRoomSnapshot | null> {
      if (!isUuid(visitorId) || !isUuid(roomId)) return null
      await lazyExpireSignals(pool, iso())
      const { ctx } = await loadRoomContext(pool, roomId, visitorId)
      if (!ctx) return null
      const messages = await loadMessagesForContext(pool, ctx, visitorId)
      const room = await toViewFromContext(pool, ctx, visitorId, messages)
      return { room, messages }
    },

    async listMyMeetRooms(visitorId: string): Promise<MeetRoomView[]> {
      await requireActiveUser(pool, visitorId)
      await lazyExpireSignals(pool, iso())

      const roomIdsRes = await pool.query<{ id: string }>(
        `SELECT r.id
         FROM meet_rooms r
         JOIN meet_room_members m ON m.room_id = r.id
         WHERE m.user_id = $1 AND m.status = 'active'
         ORDER BY COALESCE(r.last_at, r.created_at) DESC, r.created_at DESC
         LIMIT $2`,
        [visitorId, MY_ROOMS_LIMIT * 2],
      )

      const views: MeetRoomView[] = []
      for (const row of roomIdsRes.rows) {
        const { ctx } = await loadRoomContext(pool, row.id, visitorId)
        if (!ctx) continue
        views.push(await toViewFromContext(pool, ctx, visitorId))
        if (views.length >= MY_ROOMS_LIMIT) break
      }
      views.sort(
        (a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt) || b.createdAt.localeCompare(a.createdAt),
      )
      return views.slice(0, MY_ROOMS_LIMIT)
    },

    async listMeetMessages(visitorId: string, roomId: string): Promise<MeetMessage[]> {
      await lazyExpireSignals(pool, iso())
      const { ctx, blocked1v1 } = await loadRoomContext(pool, roomId, visitorId)
      if (blocked1v1) {
        throw new DataError('双方已拉黑，无法查看消息', 'forbidden')
      }
      if (!ctx) {
        throw new DataError('接头房间不存在', 'not_found')
      }
      return loadMessagesForContext(pool, ctx, visitorId)
    },

    async sendMeetMessage(
      visitorId: string,
      roomId: string,
      rawText: unknown,
      attachment?: ChatMessageAttachmentInput,
    ): Promise<MeetMessage> {
      const parsedAttachment = validateChatAttachment(attachment)
      await requireWritableUser(pool, visitorId)
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()
      await lazyExpireSignals(pool, nowIso)

      const { ctx, blocked1v1 } = await loadRoomContext(pool, roomId, visitorId)
      if (blocked1v1) {
        throw new DataError('双方已拉黑，无法继续发消息', 'forbidden')
      }
      if (!ctx) {
        throw new DataError('接头房间不存在', 'not_found')
      }
      const { readOnly } = computeReadOnly(ctx.signalStatus, ctx.signalEndedAt, nowMs)
      if (readOnly) {
        throw new DataError('信号结束已超过 2 小时，接头房间已转为只读', 'conflict')
      }

      let text = ''
      if (parsedAttachment) {
        if (rawText !== undefined && rawText !== null && typeof rawText !== 'string') {
          throw new DataError('请求内容无效', 'invalid_input')
        }
        const cleaned = typeof rawText === 'string' ? rawText.replace(STRIPPED_CHARS, '').trim() : ''
        if (bareText(cleaned).trim() !== '') {
          text = normalizeMeetMessageText(cleaned)
        }
      } else {
        text = normalizeMeetMessageText(rawText)
      }
      await consumeRateBucket(
        redis,
        `gs:rl:msg:${visitorId}`,
        nowMs,
        MESSAGE_WINDOW_MS,
        MESSAGE_LIMIT,
        '发得太快了，稍等一下',
      )

      const msgId = crypto.randomUUID()
      const inserted = await withTransaction(pool, async (client) => {
        // 复核信号未进只读且本人仍在房
        const rRes = await client.query<{ signal_id: string }>(
          `SELECT signal_id FROM meet_rooms WHERE id = $1`,
          [roomId],
        )
        const sigId = rRes.rows[0]?.signal_id
        if (!sigId) throw new DataError('接头房间不存在', 'not_found')

        const sigRes = await client.query<SignalRow>(`SELECT * FROM signals WHERE id = $1 FOR UPDATE`, [sigId])
        const signal = sigRes.rows[0]
        if (!signal) throw new DataError('接头房间不存在', 'not_found')

        let endedAtIso = toIso(signal.ended_at)
        if (signal.status === 'active' && nowMs >= Date.parse(toIsoRequired(signal.expires_at))) {
          const expIso = toIsoRequired(signal.expires_at)
          await client.query(`UPDATE signals SET status = 'expired', ended_at = $2::timestamptz WHERE id = $1`, [
            signal.id,
            expIso,
          ])
          endedAtIso = expIso
        }
        if (endedAtIso && nowMs > Date.parse(endedAtIso) + ROOM_READONLY_MS) {
          throw new DataError('信号结束已超过 2 小时，接头房间已转为只读', 'conflict')
        }

        const mRes = await client.query<MeetRoomMemberRow>(
          `SELECT * FROM meet_room_members WHERE room_id = $1 AND user_id = $2 AND status = 'active' FOR UPDATE`,
          [roomId, visitorId],
        )
        if (!mRes.rows[0]) {
          throw new DataError('接头房间不存在', 'not_found')
        }
        if (!ctx.room.is_group) {
          const peerId = ctx.room.initiator_id === visitorId ? ctx.room.responder_id! : ctx.room.initiator_id
          if (await areUsersBlocked(client, visitorId, peerId)) {
            throw new DataError('双方已拉黑，无法继续发消息', 'forbidden')
          }
        } else if (mRes.rows[0].role === 'responder' && (await areUsersBlocked(client, visitorId, ctx.room.initiator_id))) {
          throw new DataError('双方已拉黑，无法继续发消息', 'forbidden')
        }

        const claimed = await claimChatAttachment(client, visitorId, { roomId }, parsedAttachment)
        const previewText = previewForChatMessage({
          msg_type: claimed.msgType,
          text,
          sticker_id: claimed.stickerId,
        })

        const msgIns = await client.query<MeetMessageRow>(
          `INSERT INTO meet_messages (id, room_id, sender_id, text, msg_type, media_id, media_meta, sticker_id, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9::timestamptz)
           RETURNING *`,
          [
            msgId,
            roomId,
            visitorId,
            text,
            claimed.msgType,
            claimed.mediaId,
            claimed.mediaMeta ? JSON.stringify(claimed.mediaMeta) : null,
            claimed.stickerId,
            nowIso,
          ],
        )
        await client.query(
          `UPDATE meet_room_members SET spoke = true WHERE room_id = $1 AND user_id = $2 AND spoke = false`,
          [roomId, visitorId],
        )
        // V1.2-5：提交后通知房间当前 active 成员（含发送者本人多端），只带 roomId
        const roomMembers = await client.query<{ user_id: string }>(
          `SELECT user_id FROM meet_room_members WHERE room_id = $1 AND status = 'active'`,
          [roomId],
        )
        const meetRecipients = roomMembers.rows.map((r) => r.user_id)
        onCommit(client, () => publishRealtime(redis, meetRecipients, 'meet', { roomId }))
        const dirtyUserIds: string[] = []
        // 足迹、成就与 P3 / meetCount 联动：真实房间达成双方发过言即写入 user_meetups 并评估成就
        if (!signal.is_demo) {
          const membersNow = (
            await client.query<MeetRoomMemberRow>(
              `SELECT * FROM meet_room_members WHERE room_id = $1 AND status = 'active'`,
              [roomId],
            )
          ).rows
          const metNow = ctx.room.is_group
            ? membersNow.some((m) => m.role === 'initiator' && m.spoke) &&
              membersNow.some((m) => m.role === 'responder' && m.spoke)
            : membersNow.length >= 2 && membersNow.every((m) => m.spoke)

          if (metNow) {
            let postAuthorId: string | null = null
            if (signal.source_post_id) {
              const pAuthorRes = await client.query<{ author_id: string }>(`SELECT author_id FROM posts WHERE id = $1`, [
                signal.source_post_id,
              ])
              postAuthorId = pAuthorRes.rows[0]?.author_id ?? null
              const meetupIns = await client.query<{ room_id: string }>(
                `INSERT INTO post_meetups (room_id, post_id, met_at)
                 SELECT $1, $2, $3::timestamptz
                 WHERE EXISTS (SELECT 1 FROM posts WHERE id = $2)
                 ON CONFLICT (room_id) DO NOTHING
                 RETURNING room_id`,
                [roomId, signal.source_post_id, nowIso],
              )
              if (meetupIns.rows.length > 0 && funnelService) {
                onCommit(client, () => {
                  void funnelService.recordEvent('meetups', { slice: signal.slice })
                })
              }
              if (meetupIns.rows.length > 0) {
                await client.query(`UPDATE posts SET meet_count = meet_count + 1 WHERE id = $1`, [
                  signal.source_post_id,
                ])
              }
            }

            if (!ctx.room.is_group && ctx.room.responder_id) {
              await recordMeetupAndEvaluateAchievements(client, {
                roomId,
                signalId: signal.id,
                slice: signal.slice,
                userA: ctx.room.initiator_id,
                userB: ctx.room.responder_id,
                sourcePostId: signal.source_post_id,
                postAuthorId,
                metAtIso: nowIso,
              })
              dirtyUserIds.push(ctx.room.initiator_id, ctx.room.responder_id)
            } else if (ctx.room.is_group) {
              const respondersSpoke = membersNow.filter((m) => m.role === 'responder' && m.spoke)
              dirtyUserIds.push(ctx.room.initiator_id)
              for (const rm of respondersSpoke) {
                await recordMeetupAndEvaluateAchievements(client, {
                  roomId,
                  signalId: signal.id,
                  slice: signal.slice,
                  userA: ctx.room.initiator_id,
                  userB: rm.user_id,
                  sourcePostId: signal.source_post_id,
                  postAuthorId,
                  metAtIso: nowIso,
                })
                dirtyUserIds.push(rm.user_id)
              }
            }
          }
        }
        await client.query(
          `UPDATE meet_rooms
           SET last_sender_id = $2, last_text = $3, last_at = $4::timestamptz
           WHERE id = $1`,
          [roomId, visitorId, previewText, nowIso],
        )
        return { msg: msgIns.rows[0]!, dirtyUserIds }
      })

      for (const uid of inserted.dirtyUserIds) {
        void markRecommendProfileDirty(redis, uid)
      }

      return {
        id: inserted.msg.id,
        roomId: inserted.msg.room_id,
        senderId: inserted.msg.sender_id,
        text: inserted.msg.text,
        ...extractChatMediaFields(inserted.msg),
        createdAt: toIsoRequired(inserted.msg.created_at),
        ...(ctx.room.is_group
          ? {
              sender: toVisitorPublic({
                id: ctx.meMember.user_id,
                name: ctx.meMember.u_name,
                avatar_seed: ctx.meMember.u_avatar_seed,
                avatar_url: ctx.meMember.u_avatar_url,
                slice_id: ctx.meMember.u_slice_id,
                is_demo: ctx.meMember.u_is_demo,
              }),
            }
          : {}),
      }
    },

    async leaveMeetRoom(visitorId: string, roomId: string): Promise<void> {
      await requireRegisteredUser(pool, visitorId)
      if (!isUuid(roomId)) {
        throw new DataError('接头房间不存在', 'not_found')
      }
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()

      await withTransaction(pool, async (client) => {
        const rRes = await client.query<MeetRoomRow>(`SELECT * FROM meet_rooms WHERE id = $1`, [roomId])
        const room = rRes.rows[0]
        if (!room) {
          throw new DataError('接头房间不存在', 'not_found')
        }

        const sigRes = await client.query<SignalRow>(`SELECT * FROM signals WHERE id = $1 FOR UPDATE`, [room.signal_id])
        let signal = sigRes.rows[0]
        if (!signal) {
          throw new DataError('接头房间不存在', 'not_found')
        }
        if (signal.status === 'active' && nowMs >= Date.parse(toIsoRequired(signal.expires_at))) {
          const upd = await client.query<SignalRow>(
            `UPDATE signals SET status = 'expired', ended_at = expires_at WHERE id = $1 RETURNING *`,
            [signal.id],
          )
          signal = upd.rows[0] ?? signal
        }

        const mRes = await client.query<MeetRoomMemberRow>(
          `SELECT * FROM meet_room_members WHERE room_id = $1 AND user_id = $2 AND status = 'active' FOR UPDATE`,
          [room.id, visitorId],
        )
        const member = mRes.rows[0]
        if (!member) {
          throw new DataError('接头房间不存在', 'not_found')
        }
        if (member.role === 'initiator') {
          throw new DataError('发起人不能退出接头，可选择结束信号', 'forbidden')
        }
        if (signal.status !== 'active') {
          throw new DataError('信号已结束，无需退出接头', 'conflict')
        }

        // V1.2-5：离开前快照当前 active 成员（含离开者本人），提交后推 meet 事件
        const roomMembers = await client.query<{ user_id: string }>(
          `SELECT user_id FROM meet_room_members WHERE room_id = $1 AND status = 'active'`,
          [room.id],
        )
        const meetRecipients = roomMembers.rows.map((r) => r.user_id)
        onCommit(client, () => publishRealtime(redis, meetRecipients, 'meet', { roomId: room.id }))
        await client.query(
          `UPDATE meet_room_members SET status = 'left', left_at = $3::timestamptz WHERE room_id = $1 AND user_id = $2`,
          [room.id, visitorId, nowIso],
        )
        await client.query(
          `UPDATE signal_responses
           SET status = 'left', updated_at = $3::timestamptz
           WHERE signal_id = $1 AND responder_id = $2 AND status = 'accepted'`,
          [signal.id, visitorId, nowIso],
        )
      })
    },
  }
}

export type MeetService = ReturnType<typeof createMeetService>
