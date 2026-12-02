/**
 * 文字私信与消息请求梯度服务（V1.2-4，DATA §35 + code-v1.1-3 L-4）：
 * 设计说明（LEARNING §2）：
 * 1. 防绕过梯度：陌生人只能发 1 条 ≤200 字纯文字请求（拦截链接与联系方式），即使发件人删除会话，
 *    direct_conversations 保留 request_initiator_id 仍阻止第 2 条发送，直到收件人回复永久升为 normal；
 * 2. 并发与锁序：getDirectPeerState/sendDirectMessage 统一按 users(a_id, b_id) 升序加 FOR UPDATE 行锁，
 *    消除「同时互发首条请求撞出两行会话」及「并发互关/拉黑与发信交错」竞态；
 * 3. 同毫秒序列号防乱序（code-v1.1-3 L-4）：使用 direct_messages.seq(bigserial) 与 deleted_seq/read_seq，
 *    即使同一毫秒内连续发信/删除/标已读也能精确判定可见性与未读数。
 */
import crypto from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import {
  DM_CONVERSATIONS_LIMIT_MAX,
  DM_CONVERSATIONS_PAGE_SIZE,
  DM_MESSAGES_LIMIT_MAX,
  DM_MESSAGES_PAGE_SIZE,
  DM_NORMAL_RATE_MAX,
  DM_NORMAL_RATE_WINDOW_MS,
  DM_REQUEST_DAILY_PEERS_MAX,
  DM_REQUEST_TEXT_MAX,
  DM_REQUEST_WINDOW_MS,
  DM_TEXT_MAX,
  normalizeDmText,
  sensitiveText,
  type ChatMessageAttachmentInput,
  type DirectConversationPage,
  type DirectConversationView,
  type DirectMessagePage,
  type DirectMessageView,
  type DirectPeerState,
  type DmBox,
  type DmRequestPolicy,
  type DmUnread,
  type PageOptions,
  type SendDirectMessageResult,
} from '@/data/constants'
import { DataError } from '@/data/errors'
import { containsLinkOrContact } from '@/lib/dmFilter'
import { containsSensitive } from '@/lib/sensitive'

import type { ServerConfig } from '../config'
import { onCommit, withTransaction } from '../db/pool'
import type { ModerationService } from '../moderation'
import { publishRealtime } from '../realtime/publisher'
import type { RedisClient } from '../redis/client'
import {
  claimChatAttachment,
  extractChatMediaFields,
  previewForChatMessage,
  validateChatAttachment,
} from './chatMedia.shared'
import { signCursor, verifyCursor } from './plaza.shared'
import {
  areUsersBlocked,
  consumeRateBucket,
  isUuid,
  orderedBuddyPair,
  requireActiveUser,
  requireWritableUser,
  toIsoRequired,
  toVisitorPublic,
  type Queryable,
  type UserRow,
} from './signal.shared'

interface ConvRow {
  id: string
  a_id: string
  b_id: string
  status: 'request' | 'normal'
  request_initiator_id: string | null
  ignored_by_recipient_at: Date | string | null
  deleted_before_a: Date | string | null
  deleted_seq_a: string | number
  deleted_before_b: Date | string | null
  deleted_seq_b: string | number
  read_at_a: Date | string | null
  read_seq_a: string | number
  read_at_b: Date | string | null
  read_seq_b: string | number
  last_message_id: string | null
  last_sender_id: string | null
  last_text: string | null
  last_at: Date | string | null
  created_at: Date | string
  updated_at: Date | string
}

interface DmMessageRow {
  id: string
  conversation_id: string
  sender_id: string
  text: string
  msg_type?: string | null
  media_id?: string | null
  media_meta?: unknown
  sticker_id?: string | null
  is_request: boolean
  seq: string | number
  created_at: Date | string
}

function isFormalActiveUser(u: Pick<UserRow, 'is_demo' | 'status' | 'slice_id'> & { is_registered?: boolean }): boolean {
  return !u.is_demo && u.is_registered === true && u.status === 'active' && Boolean(u.slice_id)
}

function clampPageLimit(raw: unknown, fallback: number, max: number): number {
  if (raw === undefined || raw === null) return fallback
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 1) {
    throw new DataError('分页参数不正确', 'invalid_input')
  }
  return Math.min(max, Math.floor(raw))
}

function convDeletedSide(conv: ConvRow, userId: string): { ts: Date | string | null; seq: number } {
  return conv.a_id === userId
    ? { ts: conv.deleted_before_a, seq: Number(conv.deleted_seq_a ?? 0) }
    : { ts: conv.deleted_before_b, seq: Number(conv.deleted_seq_b ?? 0) }
}

function convReadSide(conv: ConvRow, userId: string): { ts: Date | string | null; seq: number } {
  return conv.a_id === userId
    ? { ts: conv.read_at_a, seq: Number(conv.read_seq_a ?? 0) }
    : { ts: conv.read_at_b, seq: Number(conv.read_seq_b ?? 0) }
}

/**
 * 判断某会话对查看者而言是否可见、属于哪个收件箱与未读数（复用与 listDirectConversations / getDmUnread 同口径）。
 */
async function evaluateConversationForViewer(
  queryable: Queryable,
  conv: ConvRow,
  viewerId: string,
): Promise<{
  visibleInInbox: boolean
  visibleInRequests: boolean
  lastMessage: DirectConversationView['lastMessage']
  unreadCount: number
}> {
  const del = convDeletedSide(conv, viewerId)
  const read = convReadSide(conv, viewerId)
  const delIso = del.ts ? toIsoRequired(del.ts) : null

  const latestRes = await queryable.query<DmMessageRow>(
    `SELECT * FROM direct_messages
     WHERE conversation_id = $1
       AND ($2::timestamptz IS NULL OR created_at > $2::timestamptz OR (created_at = $2::timestamptz AND seq > $3::bigint))
     ORDER BY created_at DESC, seq DESC, id ASC
     LIMIT 1`,
    [conv.id, delIso, del.seq],
  )
  const latest = latestRes.rows[0]
  if (!latest) {
    return { visibleInInbox: false, visibleInRequests: false, lastMessage: null, unreadCount: 0 }
  }

  const latestMedia = extractChatMediaFields(latest)
  const lastMessage = {
    id: latest.id,
    senderId: latest.sender_id,
    text: latest.text,
    ...(latestMedia.type ? { type: latestMedia.type } : {}),
    ...(latestMedia.stickerId ? { stickerId: latestMedia.stickerId } : {}),
    createdAt: toIsoRequired(latest.created_at),
  }

  if (conv.status === 'request') {
    const isInitiator = conv.request_initiator_id === viewerId
    const isIgnored = conv.ignored_by_recipient_at !== null
    const readIso = read.ts ? toIsoRequired(read.ts) : null
    const unreadRes = await queryable.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM direct_messages
       WHERE conversation_id = $1
         AND sender_id <> $2
         AND ($3::timestamptz IS NULL OR created_at > $3::timestamptz OR (created_at = $3::timestamptz AND seq > $4::bigint))
         AND ($5::timestamptz IS NULL OR created_at > $5::timestamptz OR (created_at = $5::timestamptz AND seq > $6::bigint))`,
      [conv.id, viewerId, delIso, del.seq, readIso, read.seq],
    )
    const unreadCount = isInitiator || isIgnored ? 0 : (unreadRes.rows[0]?.cnt ?? 0)
    return {
      visibleInInbox: isInitiator,
      visibleInRequests: !isInitiator && !isIgnored,
      lastMessage,
      unreadCount,
    }
  }

  const readIso = read.ts ? toIsoRequired(read.ts) : null
  const unreadRes = await queryable.query<{ cnt: number }>(
    `SELECT COUNT(*)::int AS cnt FROM direct_messages
     WHERE conversation_id = $1
       AND sender_id <> $2
       AND ($3::timestamptz IS NULL OR created_at > $3::timestamptz OR (created_at = $3::timestamptz AND seq > $4::bigint))
       AND ($5::timestamptz IS NULL OR created_at > $5::timestamptz OR (created_at = $5::timestamptz AND seq > $6::bigint))`,
    [conv.id, viewerId, delIso, del.seq, readIso, read.seq],
  )
  return {
    visibleInInbox: true,
    visibleInRequests: false,
    lastMessage,
    unreadCount: unreadRes.rows[0]?.cnt ?? 0,
  }
}

export interface DmServiceDeps {
  pool: Pool
  redis: RedisClient
  config: ServerConfig
  now: () => number
  moderationService?: ModerationService
}

export function createDmService(deps: DmServiceDeps) {
  const { pool, redis, config, now, moderationService } = deps
  const iso = () => new Date(now()).toISOString()

  async function readDmPolicy(queryable: Queryable, userId: string): Promise<DmRequestPolicy> {
    const res = await queryable.query<{ policy: DmRequestPolicy }>(
      `SELECT policy FROM user_dm_policies WHERE user_id = $1`,
      [userId],
    )
    return res.rows[0]?.policy ?? 'everyone'
  }

  async function isTrustedPair(queryable: Queryable, a: string, b: string): Promise<boolean> {
    const [aId, bId] = orderedBuddyPair(a, b)
    const res = await queryable.query<{ ok: number }>(
      `SELECT 1 AS ok
       WHERE EXISTS (SELECT 1 FROM buddies WHERE a_id = $1 AND b_id = $2)
          OR (
            EXISTS (SELECT 1 FROM follows WHERE follower_id = $1 AND followee_id = $2)
            AND EXISTS (SELECT 1 FROM follows WHERE follower_id = $2 AND followee_id = $1)
          )`,
      [aId, bId],
    )
    return res.rows.length > 0
  }

  async function buildConvView(
    queryable: Queryable,
    conv: ConvRow,
    viewerId: string,
    peerRow: UserRow & { is_registered: boolean },
  ): Promise<DirectConversationView | null> {
    if (!isFormalActiveUser(peerRow) || (await areUsersBlocked(queryable, viewerId, peerRow.id))) {
      return null
    }
    const evalRes = await evaluateConversationForViewer(queryable, conv, viewerId)
    return {
      id: conv.id,
      peer: toVisitorPublic(peerRow),
      status: conv.status,
      requestInitiatorId: conv.status === 'request' ? conv.request_initiator_id : null,
      lastMessage: evalRes.lastMessage,
      unreadCount: evalRes.unreadCount,
      updatedAt: toIsoRequired(conv.updated_at),
      createdAt: toIsoRequired(conv.created_at),
    }
  }

  async function loadPeerForConv(queryable: Queryable, conv: ConvRow, viewerId: string): Promise<(UserRow & { is_registered: boolean }) | null> {
    if (conv.a_id !== viewerId && conv.b_id !== viewerId) return null
    const peerId = conv.a_id === viewerId ? conv.b_id : conv.a_id
    const res = await queryable.query<UserRow & { is_registered: boolean }>(
      `SELECT id, name, avatar_seed, avatar_url, slice_id, age_confirmed_at, is_demo, is_registered, status
       FROM users WHERE id = $1`,
      [peerId],
    )
    return res.rows[0] ?? null
  }

  return {
    async getDirectPeerState(viewerId: string, targetVisitorId: string): Promise<DirectPeerState> {
      const me = await requireActiveUser(pool, viewerId)
      const meReg = await pool.query<{ is_registered: boolean }>(`SELECT is_registered FROM users WHERE id = $1`, [viewerId])
      const meFormal = isFormalActiveUser({ ...me, is_registered: meReg.rows[0]?.is_registered })

      if (!isUuid(targetVisitorId) || targetVisitorId === viewerId) {
        return { peer: null, conversation: null, mode: 'unavailable', maxLength: 0, reason: '暂时无法给这位用户发私信' }
      }
      const peerRes = await pool.query<UserRow & { is_registered: boolean }>(
        `SELECT id, name, avatar_seed, avatar_url, slice_id, age_confirmed_at, is_demo, is_registered, status
         FROM users WHERE id = $1`,
        [targetVisitorId],
      )
      const peerRow = peerRes.rows[0]
      if (!peerRow || peerRow.is_demo || peerRow.status === 'pending_deletion' || (await areUsersBlocked(pool, viewerId, targetVisitorId))) {
        return { peer: null, conversation: null, mode: 'unavailable', maxLength: 0, reason: '找不到这位用户' }
      }
      const peer = toVisitorPublic(peerRow)

      if (!meFormal) {
        return { peer, conversation: null, mode: 'guest_self', maxLength: 0, reason: '升级正式账号后才能发私信' }
      }
      if (!isFormalActiveUser(peerRow)) {
        return { peer, conversation: null, mode: 'guest_peer', maxLength: 0, reason: '对方还不是正式账号，暂不支持私信' }
      }

      const [aId, bId] = orderedBuddyPair(viewerId, targetVisitorId)
      const convRes = await pool.query<ConvRow>(
        `SELECT * FROM direct_conversations WHERE a_id = $1 AND b_id = $2`,
        [aId, bId],
      )
      const conv = convRes.rows[0] ?? null
      const trusted = await isTrustedPair(pool, viewerId, targetVisitorId)

      let convView: DirectConversationView | null = null
      if (conv) {
        const evalRes = await evaluateConversationForViewer(pool, conv, viewerId)
        // 若会话因删除而被隐藏，除待回复发送端仍保持防绕过状态外，列表视图按 null 返回
        if (evalRes.visibleInInbox || evalRes.visibleInRequests) {
          convView = {
            id: conv.id,
            peer,
            status: trusted && conv.status === 'request' ? 'normal' : conv.status,
            requestInitiatorId: trusted || conv.status === 'normal' ? null : conv.request_initiator_id,
            lastMessage: evalRes.lastMessage,
            unreadCount: evalRes.unreadCount,
            updatedAt: toIsoRequired(conv.updated_at),
            createdAt: toIsoRequired(conv.created_at),
          }
        }
      }

      if (trusted || conv?.status === 'normal') {
        return { peer, conversation: convView, mode: 'normal', maxLength: DM_TEXT_MAX, reason: null }
      }
      if (conv?.status === 'request') {
        if (conv.request_initiator_id === viewerId) {
          return {
            peer,
            conversation: convView,
            mode: 'pending_sent',
            maxLength: 0,
            reason: '等待对方回复后才能继续发送',
          }
        }
        return { peer, conversation: convView, mode: 'normal', maxLength: DM_TEXT_MAX, reason: null }
      }

      const policy = await readDmPolicy(pool, targetVisitorId)
      if (policy === 'none') {
        return {
          peer,
          conversation: null,
          mode: 'blocked_by_policy',
          maxLength: 0,
          reason: '对方已关闭消息请求',
        }
      }
      if (policy === 'following') {
        const fRes = await pool.query<{ ok: number }>(
          `SELECT 1 AS ok FROM follows WHERE follower_id = $1 AND followee_id = $2`,
          [targetVisitorId, viewerId],
        )
        if (fRes.rows.length === 0) {
          return {
            peer,
            conversation: null,
            mode: 'blocked_by_policy',
            maxLength: 0,
            reason: '对方仅接收关注的人发来的消息请求',
          }
        }
      }
      return { peer, conversation: convView, mode: 'request', maxLength: DM_REQUEST_TEXT_MAX, reason: null }
    },

    async listDirectConversations(
      viewerId: string,
      box: DmBox,
      options: PageOptions = {},
    ): Promise<DirectConversationPage> {
      const me = await requireActiveUser(pool, viewerId)
      if (box !== 'inbox' && box !== 'requests') {
        throw new DataError('无效的私信列表类型', 'invalid_input')
      }
      const meReg = await pool.query<{ is_registered: boolean }>(`SELECT is_registered FROM users WHERE id = $1`, [viewerId])
      if (!isFormalActiveUser({ ...me, is_registered: meReg.rows[0]?.is_registered })) {
        return { items: [], nextCursor: null }
      }

      const limit = clampPageLimit(options.limit, DM_CONVERSATIONS_PAGE_SIZE, DM_CONVERSATIONS_LIMIT_MAX)
      let cursorTs: string | null = null
      let cursorId: string | null = null
      if (options.cursor) {
        const decoded = verifyCursor<{ v: 1; kind: 'dm_convs'; box: DmBox; updatedAt: string; id: string }>(
          config.authPepper,
          options.cursor,
        )
        if (!decoded || decoded.kind !== 'dm_convs' || decoded.box !== box || !isUuid(decoded.id)) {
          throw new DataError('分页参数不正确', 'invalid_input')
        }
        cursorTs = decoded.updatedAt
        cursorId = decoded.id
      }

      // 先取活跃正式账号之间的候选会话，再通过 evaluateConversationForViewer 精确判定箱归属与删后可见性
      const params: unknown[] = [viewerId]
      let cursorCond = ''
      if (cursorTs && cursorId) {
        params.push(cursorTs, cursorId)
        cursorCond = `AND (dc.updated_at < $2::timestamptz OR (dc.updated_at = $2::timestamptz AND dc.id > $3::uuid))`
      }
      const res = await pool.query<
        ConvRow & {
          peer_id: string
          peer_name: string
          peer_avatar_seed: string
          peer_avatar_url: string | null
          peer_slice_id: string | null
          peer_is_demo: boolean
          peer_is_registered: boolean
          peer_status: 'guest' | 'active' | 'pending_deletion'
          peer_age_confirmed_at: Date | string | null
        }
      >(
        `SELECT dc.*,
                u.id AS peer_id, u.name AS peer_name, u.avatar_seed AS peer_avatar_seed,
                u.avatar_url AS peer_avatar_url, u.slice_id AS peer_slice_id,
                u.is_demo AS peer_is_demo, u.is_registered AS peer_is_registered,
                u.status AS peer_status, u.age_confirmed_at AS peer_age_confirmed_at
         FROM direct_conversations dc
         JOIN users u ON u.id = (CASE WHEN dc.a_id = $1::uuid THEN dc.b_id ELSE dc.a_id END)
         WHERE (dc.a_id = $1::uuid OR dc.b_id = $1::uuid)
           AND u.is_demo = false AND u.is_registered = true AND u.status = 'active' AND u.slice_id IS NOT NULL
           AND NOT EXISTS (
             SELECT 1 FROM blocks b
             WHERE (b.blocker_id = $1::uuid AND b.blocked_id = u.id)
                OR (b.blocker_id = u.id AND b.blocked_id = $1::uuid)
           )
           ${cursorCond}
         ORDER BY dc.updated_at DESC, dc.id ASC`,
        params,
      )

      const items: DirectConversationView[] = []
      const matchedRows: ConvRow[] = []
      for (const row of res.rows) {
        const evalRes = await evaluateConversationForViewer(pool, row, viewerId)
        const matches = box === 'inbox' ? evalRes.visibleInInbox : evalRes.visibleInRequests
        if (!matches) continue
        if (items.length < limit) {
          items.push({
            id: row.id,
            peer: toVisitorPublic({
              id: row.peer_id,
              name: row.peer_name,
              avatar_seed: row.peer_avatar_seed,
              avatar_url: row.peer_avatar_url,
              slice_id: row.peer_slice_id,
              is_demo: row.peer_is_demo,
            }),
            status: row.status,
            requestInitiatorId: row.status === 'request' ? row.request_initiator_id : null,
            lastMessage: evalRes.lastMessage,
            unreadCount: evalRes.unreadCount,
            updatedAt: toIsoRequired(row.updated_at),
            createdAt: toIsoRequired(row.created_at),
          })
          matchedRows.push(row)
        } else {
          // 还有下一页
          const last = matchedRows[matchedRows.length - 1]!
          return {
            items,
            nextCursor: signCursor(config.authPepper, {
              v: 1,
              kind: 'dm_convs',
              box,
              updatedAt: toIsoRequired(last.updated_at),
              id: last.id,
            }),
          }
        }
      }

      return { items, nextCursor: null }
    },

    async getDirectConversation(viewerId: string, conversationId: string): Promise<DirectConversationView | null> {
      const me = await requireActiveUser(pool, viewerId)
      const meReg = await pool.query<{ is_registered: boolean }>(`SELECT is_registered FROM users WHERE id = $1`, [viewerId])
      if (!isFormalActiveUser({ ...me, is_registered: meReg.rows[0]?.is_registered })) return null
      if (!isUuid(conversationId)) return null

      const convRes = await pool.query<ConvRow>(`SELECT * FROM direct_conversations WHERE id = $1`, [conversationId])
      const conv = convRes.rows[0]
      if (!conv) return null
      const peerRow = await loadPeerForConv(pool, conv, viewerId)
      if (!peerRow) return null
      return buildConvView(pool, conv, viewerId, peerRow)
    },

    async listDirectMessages(
      viewerId: string,
      conversationId: string,
      options: PageOptions = {},
    ): Promise<DirectMessagePage> {
      const me = await requireActiveUser(pool, viewerId)
      const meReg = await pool.query<{ is_registered: boolean }>(`SELECT is_registered FROM users WHERE id = $1`, [viewerId])
      if (!isFormalActiveUser({ ...me, is_registered: meReg.rows[0]?.is_registered }) || !isUuid(conversationId)) {
        throw new DataError('会话不存在', 'not_found')
      }

      const convRes = await pool.query<ConvRow>(`SELECT * FROM direct_conversations WHERE id = $1`, [conversationId])
      const conv = convRes.rows[0]
      if (!conv || (conv.a_id !== viewerId && conv.b_id !== viewerId)) {
        throw new DataError('会话不存在', 'not_found')
      }
      const peerRow = await loadPeerForConv(pool, conv, viewerId)
      if (!peerRow || !isFormalActiveUser(peerRow) || (await areUsersBlocked(pool, viewerId, peerRow.id))) {
        throw new DataError('会话不存在', 'not_found')
      }

      const limit = clampPageLimit(options.limit, DM_MESSAGES_PAGE_SIZE, DM_MESSAGES_LIMIT_MAX)
      let cursorTs: string | null = null
      let cursorSeq: number | null = null
      let cursorId: string | null = null
      if (options.cursor) {
        const decoded = verifyCursor<{
          v: 1
          kind: 'dm_msgs'
          convId: string
          createdAt: string
          seq: number
          id: string
        }>(config.authPepper, options.cursor)
        if (!decoded || decoded.kind !== 'dm_msgs' || decoded.convId !== conversationId || !isUuid(decoded.id)) {
          throw new DataError('分页参数不正确', 'invalid_input')
        }
        cursorTs = decoded.createdAt
        cursorSeq = decoded.seq
        cursorId = decoded.id
      }

      const del = convDeletedSide(conv, viewerId)
      const delIso = del.ts ? toIsoRequired(del.ts) : null
      const params: unknown[] = [conversationId, delIso, del.seq]
      let cursorCond = ''
      if (cursorTs && cursorSeq !== null && cursorId) {
        params.push(cursorTs, cursorSeq, cursorId)
        cursorCond = `AND (m.created_at < $4::timestamptz OR (m.created_at = $4::timestamptz AND (m.seq < $5::bigint OR (m.seq = $5::bigint AND m.id > $6::uuid))))`
      }
      params.push(limit + 1)

      const res = await pool.query<DmMessageRow>(
        `SELECT m.*
         FROM direct_messages m
         WHERE m.conversation_id = $1
           AND ($2::timestamptz IS NULL OR m.created_at > $2::timestamptz OR (m.created_at = $2::timestamptz AND m.seq > $3::bigint))
           ${cursorCond}
         ORDER BY m.created_at DESC, m.seq DESC, m.id ASC
         LIMIT $${params.length}`,
        params,
      )

      const hasMore = res.rows.length > limit
      const descRows = hasMore ? res.rows.slice(0, limit) : res.rows
      const oldestInPage = descRows[descRows.length - 1]
      const ascRows = [...descRows].reverse()

      const items: DirectMessageView[] = ascRows.map((row) => ({
        id: row.id,
        conversationId: row.conversation_id,
        senderId: row.sender_id,
        text: row.text,
        ...extractChatMediaFields(row),
        createdAt: toIsoRequired(row.created_at),
        isRequest: Boolean(row.is_request),
      }))
      const nextCursor =
        hasMore && oldestInPage
          ? signCursor(config.authPepper, {
              v: 1,
              kind: 'dm_msgs',
              convId: conversationId,
              createdAt: toIsoRequired(oldestInPage.created_at),
              seq: Number(oldestInPage.seq),
              id: oldestInPage.id,
            })
          : null

      return { items, nextCursor }
    },

    async sendDirectMessage(
      viewerId: string,
      targetVisitorId: string,
      rawText: string,
      attachment?: ChatMessageAttachmentInput,
    ): Promise<SendDirectMessageResult> {
      const parsedAttachment = validateChatAttachment(attachment)
      const me = await requireWritableUser(pool, viewerId)
      const meReg = await pool.query<{ is_registered: boolean }>(`SELECT is_registered FROM users WHERE id = $1`, [viewerId])
      if (!isFormalActiveUser({ ...me, is_registered: meReg.rows[0]?.is_registered })) {
        throw new DataError('升级正式账号后才能发私信', 'forbidden')
      }
      if (targetVisitorId === viewerId) {
        throw new DataError('不能给自己发私信', 'forbidden')
      }
      if (!isUuid(targetVisitorId)) {
        throw new DataError('找不到这位用户', 'not_found')
      }

      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()

      // V1.3-2：私信文字机审（block 同步拦截，review 落入机审待审队列）
      const dmModVerdict =
        moderationService && typeof rawText === 'string' && rawText.trim().length > 0
          ? await moderationService.moderateText('dm_message', rawText)
          : null
      if (dmModVerdict?.decision === 'block') {
        throw new DataError('消息包含违规信息，请修改后重试', 'invalid_input', 'text')
      }

      return withTransaction(pool, async (client) => {
        // 全局锁序：users(升序) FOR UPDATE -> direct_conversations FOR UPDATE
        const [aId, bId] = orderedBuddyPair(viewerId, targetVisitorId)
        const lockedUsers = await client.query<UserRow & { is_registered: boolean }>(
          `SELECT id, name, avatar_seed, avatar_url, slice_id, age_confirmed_at, is_demo, is_registered, status
           FROM users WHERE id = ANY($1::uuid[]) ORDER BY id ASC FOR UPDATE`,
          [[aId, bId]],
        )
        const peerRow = lockedUsers.rows.find((u) => u.id === targetVisitorId)
        if (!peerRow || peerRow.is_demo || peerRow.status === 'pending_deletion' || (await areUsersBlocked(client, viewerId, targetVisitorId))) {
          throw new DataError('找不到这位用户', 'not_found')
        }
        if (!isFormalActiveUser(peerRow)) {
          throw new DataError('对方还不是正式账号，暂不支持私信', 'forbidden')
        }

        const convRes = await client.query<ConvRow>(
          `SELECT * FROM direct_conversations WHERE a_id = $1 AND b_id = $2 FOR UPDATE`,
          [aId, bId],
        )
        let conv = convRes.rows[0] ?? null
        const trusted = await isTrustedPair(client, viewerId, targetVisitorId)

        let isFirstRequest = false
        let nextStatus: 'request' | 'normal' = conv?.status ?? (trusted ? 'normal' : 'request')
        let nextInitiatorId: string | null = conv?.request_initiator_id ?? null

        if (conv) {
          if (trusted && conv.status === 'request') {
            nextStatus = 'normal'
            nextInitiatorId = null
          } else if (conv.status === 'request') {
            if (conv.request_initiator_id === viewerId) {
              throw new DataError('对方回复后才能继续发送', 'conflict')
            }
            // 收件人回复：同意建聊，永久升为 normal
            nextStatus = 'normal'
            nextInitiatorId = null
          }
        } else if (!trusted) {
          isFirstRequest = true
          nextStatus = 'request'
          nextInitiatorId = viewerId
          const policy = await readDmPolicy(client, targetVisitorId)
          if (policy === 'none') {
            throw new DataError('对方已关闭消息请求', 'forbidden')
          }
          if (policy === 'following') {
            const fRes = await client.query<{ ok: number }>(
              `SELECT 1 AS ok FROM follows WHERE follower_id = $1 AND followee_id = $2`,
              [targetVisitorId, viewerId],
            )
            if (fRes.rows.length === 0) {
              throw new DataError('对方仅接收关注的人发来的消息请求', 'forbidden')
            }
          }
        }

        if (isFirstRequest && parsedAttachment) {
          throw new DataError('对方回复前只能发一条纯文字消息请求', 'forbidden')
        }

        const { text, length } = normalizeDmText(rawText)
        if (!parsedAttachment && length === 0) {
          throw new DataError('私信内容不能为空', 'invalid_input', 'text')
        }
        const maxLen = isFirstRequest ? DM_REQUEST_TEXT_MAX : DM_TEXT_MAX
        if (length > maxLen) {
          throw new DataError(
            isFirstRequest ? `消息请求最多 ${DM_REQUEST_TEXT_MAX} 字` : `私信最多 ${DM_TEXT_MAX} 字`,
            'invalid_input',
            'text',
          )
        }
        if (length > 0) {
          const hit = containsSensitive(sensitiveText(text))
          if (hit) {
            throw new DataError(`内容包含敏感词「${hit}」，请修改后再试`, 'invalid_input', 'text')
          }
          if (isFirstRequest && containsLinkOrContact(text)) {
            throw new DataError('消息请求不能包含链接或联系方式', 'invalid_input', 'text')
          }
        }

        if (isFirstRequest) {
          // 24h 滚动窗口陌生人请求去重人数上限检查：读独立 dm_request_quota 表（不随拉黑级联删除，防 block+unblock 重置上限）
          const cutoffIso = new Date(nowMs - DM_REQUEST_WINDOW_MS).toISOString()
          const reqCntRes = await client.query<{ cnt: number }>(
            `SELECT COUNT(*)::int AS cnt
             FROM dm_request_quota
             WHERE sender_id = $1
               AND last_sent_at > $2::timestamptz
               AND target_id <> $3::uuid`,
            [viewerId, cutoffIso, targetVisitorId],
          )
          if ((reqCntRes.rows[0]?.cnt ?? 0) >= DM_REQUEST_DAILY_PEERS_MAX) {
            throw new DataError('今日向陌生人发送的消息请求已达上限，请明天再试', 'rate_limited')
          }
        } else {
          await consumeRateBucket(
            redis,
            `gs:rl:dm_norm:${viewerId}`,
            nowMs,
            DM_NORMAL_RATE_WINDOW_MS,
            DM_NORMAL_RATE_MAX,
            '发送太频繁，请稍后再试',
          )
        }

        const msgId = crypto.randomUUID()
        const convId = conv?.id ?? crypto.randomUUID()
        const previewMsgType =
          parsedAttachment?.kind === 'image'
            ? 'image'
            : parsedAttachment?.kind === 'video'
              ? 'video'
              : parsedAttachment?.kind === 'sticker'
                ? 'sticker'
                : 'text'
        const previewText = previewForChatMessage({
          msg_type: previewMsgType,
          text,
          sticker_id: parsedAttachment?.kind === 'sticker' ? parsedAttachment.stickerId : null,
        })

        if (!conv) {
          // 必须先插入 direct_conversations 行，再由 claimChatAttachment 绑定 chat_images/media_videos.conversation_id 外键
          // （互关或搭子首次私信直接发图片/视频时，若先 claim 会触发 PostgreSQL 23503 外键冲突）
          const insConv = await client.query<ConvRow>(
            `INSERT INTO direct_conversations (
               id, a_id, b_id, status, request_initiator_id,
               ignored_by_recipient_at, last_message_id, last_sender_id, last_text, last_at,
               created_at, updated_at
             )
             VALUES ($1, $2, $3, $4, $5, NULL, $6, $7, $8, $9::timestamptz, $9::timestamptz, $9::timestamptz)
             RETURNING *`,
            [convId, aId, bId, nextStatus, nextInitiatorId, msgId, viewerId, previewText, nowIso],
          )
          conv = insConv.rows[0]!
        }

        const claimed = await claimChatAttachment(client, viewerId, { conversationId: conv.id }, parsedAttachment)

        const msgIns = await client.query<DmMessageRow>(
          `INSERT INTO direct_messages (id, conversation_id, sender_id, text, msg_type, media_id, media_meta, sticker_id, is_request, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10::timestamptz)
           RETURNING *`,
          [
            msgId,
            conv.id,
            viewerId,
            text,
            claimed.msgType,
            claimed.mediaId,
            claimed.mediaMeta ? JSON.stringify(claimed.mediaMeta) : null,
            claimed.stickerId,
            isFirstRequest,
            nowIso,
          ],
        )
        const msgRow = msgIns.rows[0]!
        const msgSeq = Number(msgRow.seq)
        if (dmModVerdict?.decision === 'review' && moderationService) {
          await moderationService.enqueueTask(client, {
            targetType: 'dm_message',
            targetId: msgRow.id,
            ownerId: viewerId,
            scene: 'dm_message',
            verdict: dmModVerdict,
            snippet: text,
          })
        }

        if (isFirstRequest) {
          // 独立写入陌生人请求去重配额表：即使随后拉黑删对话，24h 20 人上限仍不可重置（code-v1.2-4 M-3）
          await client.query(
            `INSERT INTO dm_request_quota (sender_id, target_id, last_sent_at)
             VALUES ($1, $2, $3::timestamptz)
             ON CONFLICT (sender_id, target_id) DO UPDATE
               SET last_sent_at = GREATEST(dm_request_quota.last_sent_at, EXCLUDED.last_sent_at)`,
            [viewerId, targetVisitorId, nowIso],
          )
        }

        const isA = viewerId === aId
        const updConv = await client.query<ConvRow>(
          `UPDATE direct_conversations
           SET status = $2,
               request_initiator_id = $3,
               ignored_by_recipient_at = NULL,
               read_at_a = CASE WHEN $4 THEN $5::timestamptz ELSE read_at_a END,
               read_seq_a = CASE WHEN $4 THEN $6::bigint ELSE read_seq_a END,
               read_at_b = CASE WHEN NOT $4 THEN $5::timestamptz ELSE read_at_b END,
               read_seq_b = CASE WHEN NOT $4 THEN $6::bigint ELSE read_seq_b END,
               last_message_id = $7,
               last_sender_id = $8,
               last_text = $9,
               last_at = $5::timestamptz,
               updated_at = $5::timestamptz
           WHERE id = $1
           RETURNING *`,
          [conv.id, nextStatus, nextInitiatorId, isA, nowIso, msgSeq, msgId, viewerId, previewText],
        )

        const view = await buildConvView(client, updConv.rows[0]!, viewerId, peerRow)
        if (!view) throw new DataError('发送失败，请重试', 'internal')

        // V1.2-5：提交后推 dm 瘦事件给对方与发送者本人（多端同步）；只带 convId，正文由 HTTP 拉取并重新鉴权
        onCommit(client, () => publishRealtime(redis, [targetVisitorId, viewerId], 'dm', { convId: conv!.id }))

        return {
          conversation: view,
          message: {
            id: msgRow.id,
            conversationId: msgRow.conversation_id,
            senderId: msgRow.sender_id,
            text: msgRow.text,
            ...extractChatMediaFields(msgRow),
            createdAt: toIsoRequired(msgRow.created_at),
            isRequest: Boolean(msgRow.is_request),
          },
        }
      })
    },

    async markDirectConversationRead(viewerId: string, conversationId: string): Promise<DmUnread> {
      const me = await requireActiveUser(pool, viewerId)
      const meReg = await pool.query<{ is_registered: boolean }>(`SELECT is_registered FROM users WHERE id = $1`, [viewerId])
      if (!isFormalActiveUser({ ...me, is_registered: meReg.rows[0]?.is_registered }) || !isUuid(conversationId)) {
        throw new DataError('会话不存在', 'not_found')
      }

      const convRes = await pool.query<ConvRow>(`SELECT * FROM direct_conversations WHERE id = $1`, [conversationId])
      const conv = convRes.rows[0]
      if (!conv || (conv.a_id !== viewerId && conv.b_id !== viewerId)) {
        throw new DataError('会话不存在', 'not_found')
      }
      const peerRow = await loadPeerForConv(pool, conv, viewerId)
      if (!peerRow || !isFormalActiveUser(peerRow) || (await areUsersBlocked(pool, viewerId, peerRow.id))) {
        throw new DataError('会话不存在', 'not_found')
      }

      const latestRes = await pool.query<{ created_at: Date; seq: string }>(
        `SELECT created_at, seq FROM direct_messages
         WHERE conversation_id = $1 ORDER BY created_at DESC, seq DESC LIMIT 1`,
        [conversationId],
      )
      const latest = latestRes.rows[0]
      const readAtIso = latest ? toIsoRequired(latest.created_at) : iso()
      const readSeq = latest ? Number(latest.seq) : 0
      const isA = conv.a_id === viewerId

      await pool.query(
        `UPDATE direct_conversations
         SET read_at_a = CASE WHEN $2 THEN GREATEST(COALESCE(read_at_a, $3::timestamptz), $3::timestamptz) ELSE read_at_a END,
             read_seq_a = CASE WHEN $2 THEN GREATEST(read_seq_a, $4::bigint) ELSE read_seq_a END,
             read_at_b = CASE WHEN NOT $2 THEN GREATEST(COALESCE(read_at_b, $3::timestamptz), $3::timestamptz) ELSE read_at_b END,
             read_seq_b = CASE WHEN NOT $2 THEN GREATEST(read_seq_b, $4::bigint) ELSE read_seq_b END
         WHERE id = $1`,
        [conversationId, isA, readAtIso, readSeq],
      )
      // 已读水位真正前进才通知「本人」其他端同步未读数（重复标已读不刷屏）。
      // 绝不推给对方：HTTP 侧不暴露对方已读水位，推给对方等于制造已读回执侧信道（code-v1.2-5 H-1）
      if (readSeq > Number(isA ? conv.read_seq_a : conv.read_seq_b)) {
        publishRealtime(redis, [viewerId], 'dm', { convId: conversationId })
      }

      return this.getDmUnread(viewerId)
    },

    async ignoreDirectRequest(viewerId: string, conversationId: string): Promise<void> {
      const me = await requireActiveUser(pool, viewerId)
      const meReg = await pool.query<{ is_registered: boolean }>(`SELECT is_registered FROM users WHERE id = $1`, [viewerId])
      if (!isFormalActiveUser({ ...me, is_registered: meReg.rows[0]?.is_registered }) || !isUuid(conversationId)) {
        throw new DataError('会话不存在', 'not_found')
      }

      await withTransaction(pool, async (client) => {
        const convRes = await client.query<ConvRow>(`SELECT * FROM direct_conversations WHERE id = $1 FOR UPDATE`, [
          conversationId,
        ])
        const conv = convRes.rows[0]
        if (!conv || (conv.a_id !== viewerId && conv.b_id !== viewerId)) {
          throw new DataError('会话不存在', 'not_found')
        }
        const peerRow = await loadPeerForConv(client, conv, viewerId)
        if (!peerRow || !isFormalActiveUser(peerRow) || (await areUsersBlocked(client, viewerId, peerRow.id))) {
          throw new DataError('会话不存在', 'not_found')
        }
        if (conv.status !== 'request' || conv.request_initiator_id === viewerId) {
          throw new DataError('当前会话不是收到的消息请求', 'conflict')
        }
        if (conv.ignored_by_recipient_at === null) {
          await client.query(`UPDATE direct_conversations SET ignored_by_recipient_at = $2::timestamptz WHERE id = $1`, [
            conversationId,
            iso(),
          ])
        }
        // 只通知本人其他端刷新：绝不通知请求发起方，防「被忽略」时序探测
        onCommit(client, () => publishRealtime(redis, [viewerId], 'dm', { convId: conversationId }))
      })
    },

    async deleteDirectConversation(viewerId: string, conversationId: string): Promise<void> {
      const me = await requireActiveUser(pool, viewerId)
      const meReg = await pool.query<{ is_registered: boolean }>(`SELECT is_registered FROM users WHERE id = $1`, [viewerId])
      if (!isFormalActiveUser({ ...me, is_registered: meReg.rows[0]?.is_registered }) || !isUuid(conversationId)) {
        throw new DataError('会话不存在', 'not_found')
      }

      await withTransaction(pool, async (client) => {
        const convRes = await client.query<ConvRow>(`SELECT * FROM direct_conversations WHERE id = $1 FOR UPDATE`, [
          conversationId,
        ])
        const conv = convRes.rows[0]
        if (!conv || (conv.a_id !== viewerId && conv.b_id !== viewerId)) {
          throw new DataError('会话不存在', 'not_found')
        }
        const peerRow = await loadPeerForConv(client, conv, viewerId)
        if (!peerRow || !isFormalActiveUser(peerRow) || (await areUsersBlocked(client, viewerId, peerRow.id))) {
          throw new DataError('会话不存在', 'not_found')
        }

        const latestRes = await client.query<{ created_at: Date; seq: string }>(
          `SELECT created_at, seq FROM direct_messages
           WHERE conversation_id = $1 ORDER BY created_at DESC, seq DESC LIMIT 1`,
          [conversationId],
        )
        const nowIso = iso()
        const latestIso = latestRes.rows[0] ? toIsoRequired(latestRes.rows[0].created_at) : nowIso
        const cutoffIso = latestIso > nowIso ? latestIso : nowIso
        const cutoffSeq = latestRes.rows[0] ? Number(latestRes.rows[0].seq) : 0
        const isA = conv.a_id === viewerId
        const shouldIgnore = conv.status === 'request' && conv.request_initiator_id !== viewerId

        await client.query(
          `UPDATE direct_conversations
           SET deleted_before_a = CASE WHEN $2 THEN $3::timestamptz ELSE deleted_before_a END,
               deleted_seq_a = CASE WHEN $2 THEN GREATEST(deleted_seq_a, $4::bigint) ELSE deleted_seq_a END,
               read_at_a = CASE WHEN $2 THEN $3::timestamptz ELSE read_at_a END,
               read_seq_a = CASE WHEN $2 THEN GREATEST(read_seq_a, $4::bigint) ELSE read_seq_a END,
               deleted_before_b = CASE WHEN NOT $2 THEN $3::timestamptz ELSE deleted_before_b END,
               deleted_seq_b = CASE WHEN NOT $2 THEN GREATEST(deleted_seq_b, $4::bigint) ELSE deleted_seq_b END,
               read_at_b = CASE WHEN NOT $2 THEN $3::timestamptz ELSE read_at_b END,
               read_seq_b = CASE WHEN NOT $2 THEN GREATEST(read_seq_b, $4::bigint) ELSE read_seq_b END,
               ignored_by_recipient_at = CASE WHEN $5 THEN COALESCE(ignored_by_recipient_at, $3::timestamptz) ELSE ignored_by_recipient_at END
           WHERE id = $1`,
          [conversationId, isA, cutoffIso, cutoffSeq, shouldIgnore],
        )
        // 删除只影响本人视图：仅通知本人其他端，不通知对方
        onCommit(client, () => publishRealtime(redis, [viewerId], 'dm', { convId: conversationId }))
      })
    },

    async getDmUnread(viewerId: string): Promise<DmUnread> {
      const me = await requireActiveUser(pool, viewerId)
      const meReg = await pool.query<{ is_registered: boolean }>(`SELECT is_registered FROM users WHERE id = $1`, [viewerId])
      if (!isFormalActiveUser({ ...me, is_registered: meReg.rows[0]?.is_registered })) {
        return { normal: 0, requests: 0 }
      }

      const res = await pool.query<ConvRow>(
        `SELECT dc.*
         FROM direct_conversations dc
         JOIN users u ON u.id = (CASE WHEN dc.a_id = $1::uuid THEN dc.b_id ELSE dc.a_id END)
         WHERE (dc.a_id = $1::uuid OR dc.b_id = $1::uuid)
           AND u.is_demo = false AND u.is_registered = true AND u.status = 'active' AND u.slice_id IS NOT NULL
           AND NOT EXISTS (
             SELECT 1 FROM blocks b
             WHERE (b.blocker_id = $1::uuid AND b.blocked_id = u.id)
                OR (b.blocker_id = u.id AND b.blocked_id = $1::uuid)
           )`,
        [viewerId],
      )

      let normal = 0
      let requests = 0
      for (const conv of res.rows) {
        const evalRes = await evaluateConversationForViewer(pool, conv, viewerId)
        if (conv.status === 'normal' && evalRes.visibleInInbox) normal += evalRes.unreadCount
        else if (conv.status === 'request' && evalRes.visibleInRequests) requests += evalRes.unreadCount
      }
      return { normal, requests }
    },

    async getDmRequestPolicy(viewerId: string): Promise<DmRequestPolicy> {
      await requireActiveUser(pool, viewerId)
      return readDmPolicy(pool, viewerId)
    },

    async setDmRequestPolicy(viewerId: string, policy: DmRequestPolicy): Promise<DmRequestPolicy> {
      const me = await requireActiveUser(pool, viewerId)
      const meReg = await pool.query<{ is_registered: boolean }>(`SELECT is_registered FROM users WHERE id = $1`, [viewerId])
      if (!isFormalActiveUser({ ...me, is_registered: meReg.rows[0]?.is_registered })) {
        throw new DataError('升级正式账号后才能修改此设置', 'forbidden')
      }
      if (policy !== 'everyone' && policy !== 'following' && policy !== 'none') {
        throw new DataError('无效的消息请求设置', 'invalid_input')
      }
      await pool.query(
        `INSERT INTO user_dm_policies (user_id, policy, updated_at)
         VALUES ($1, $2, $3::timestamptz)
         ON CONFLICT (user_id) DO UPDATE SET policy = EXCLUDED.policy, updated_at = EXCLUDED.updated_at`,
        [viewerId, policy, iso()],
      )
      return policy
    },
  }
}

export type DmService = ReturnType<typeof createDmService>
export type { PoolClient }
