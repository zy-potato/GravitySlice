/**
 * 互动通知事务写入、清理与成就评估共享辅助（V1.2-4）：
 * 设计说明（LEARNING §2）：
 * 1. notification_dedupe 独立表守卫「follow / like / favorite 终生一次」：即使通知列表因 90 天或 500 条上限被裁剪，
 *    取消后再点仍命中主键冲突跳过，从根源杜绝取消再点刷屏（code-v1.1-2 L-1）；
 * 2. 同感/收藏依赖部分唯一索引 idx_notifications_unread_agg（WHERE kind IN ('like','favorite') AND read = false），
 *    在读已提交并发事务下用 ON CONFLICT DO NOTHING + 重试合并避免同一帖拆出多条未读聚合通知；
 * 3. conversion 与 achievement 绝不写入 notification_actors（code-v1.1-2 L-3），防止拉黑后反推转换人；
 * 4. 碰面月份严格按固定 UTC+8（FOOTPRINT_MONTH_OFFSET_MINUTES = 480）计算。
 */
import crypto from 'node:crypto'
import type { PoolClient } from 'pg'
import { DataError } from '@/data/errors'
import {
  FOOTPRINT_MONTH_OFFSET_MINUTES,
  NOTIFICATION_ACTORS_MAX,
  NOTIFICATION_RETENTION_DAYS,
  STORED_NOTIFICATIONS_MAX,
  type AchievementKey,
  type SliceKey,
} from '@/data/constants'

import { queueRealtime } from '../realtime/publisher'
import { areUsersBlocked, isUuid, orderedBuddyPair } from './signal.shared'

const DAY_MS = 24 * 60 * 60_000

function utc8MonthIndex(ms: number): number {
  const d = new Date(ms + FOOTPRINT_MONTH_OFFSET_MINUTES * 60_000)
  return d.getUTCFullYear() * 12 + d.getUTCMonth()
}

/** 校验写通知前置条件：非自触发、收件人非演示、双方无双向拉黑 */
async function canEmitActorNotification(
  client: PoolClient,
  recipientId: string,
  actorId: string,
): Promise<boolean> {
  if (!isUuid(recipientId) || !isUuid(actorId) || recipientId === actorId) return false
  if (await areUsersBlocked(client, recipientId, actorId)) return false
  const rec = await client.query<{ is_demo: boolean }>(`SELECT is_demo FROM users WHERE id = $1`, [recipientId])
  return Boolean(rec.rows[0] && !rec.rows[0].is_demo)
}

/** 收件人维度裁剪：清除超 90 天或超出最新 500 条的旧通知 */
async function trimRecipientNotifications(client: PoolClient, recipientId: string, nowIso: string): Promise<void> {
  const cutoffIso = new Date(Date.parse(nowIso) - NOTIFICATION_RETENTION_DAYS * DAY_MS).toISOString()
  await client.query(
    `DELETE FROM notifications WHERE recipient_id = $1 AND updated_at < $2::timestamptz`,
    [recipientId, cutoffIso],
  )
  await client.query(
    `DELETE FROM notifications
     WHERE recipient_id = $1
       AND id IN (
         SELECT id FROM notifications
         WHERE recipient_id = $1
         ORDER BY updated_at DESC, id ASC
         OFFSET $2
       )`,
    [recipientId, STORED_NOTIFICATIONS_MAX],
  )
}

/** 新增关注通知：基于 notification_dedupe 保证同一人对同一收件人终生一次 */
export async function emitFollowNotification(
  client: PoolClient,
  recipientId: string,
  actorId: string,
  nowIso: string,
): Promise<void> {
  if (!(await canEmitActorNotification(client, recipientId, actorId))) return
  const dedupe = await client.query<{ actor_id: string }>(
    `INSERT INTO notification_dedupe (recipient_id, kind, target_id, actor_id, created_at)
     VALUES ($1, 'follow', $1, $2, $3::timestamptz)
     ON CONFLICT (recipient_id, kind, target_id, actor_id) DO NOTHING
     RETURNING actor_id`,
    [recipientId, actorId, nowIso],
  )
  if (dedupe.rows.length === 0) return

  const notifId = crypto.randomUUID()
  await client.query(
    `INSERT INTO notifications (id, recipient_id, kind, read, created_at, updated_at)
     VALUES ($1, $2, 'follow', false, $3::timestamptz, $3::timestamptz)`,
    [notifId, recipientId, nowIso],
  )
  await client.query(
    `INSERT INTO notification_actors (notification_id, actor_id, acted_at)
     VALUES ($1, $2, $3::timestamptz)
     ON CONFLICT (notification_id, actor_id) DO NOTHING`,
    [notifId, actorId, nowIso],
  )
  await trimRecipientNotifications(client, recipientId, nowIso)
  // V1.2-5：实际写入成功才登记，事务提交后推 notify 瘦事件（不含发起人/帖子等任何 ID）
  queueRealtime(client, [recipientId], 'notify')
}

/** 同感 / 收藏聚合通知：同一人同帖同动作终生一次；存在未读聚合通知则并入并置顶 updated_at */
export async function emitReactionNotification(
  client: PoolClient,
  recipientId: string,
  actorId: string,
  postId: string,
  kind: 'like' | 'favorite',
  nowIso: string,
): Promise<void> {
  if (!(await canEmitActorNotification(client, recipientId, actorId))) return
  const dedupe = await client.query<{ actor_id: string }>(
    `INSERT INTO notification_dedupe (recipient_id, kind, target_id, actor_id, created_at)
     VALUES ($1, $2, $3, $4, $5::timestamptz)
     ON CONFLICT (recipient_id, kind, target_id, actor_id) DO NOTHING
     RETURNING actor_id`,
    [recipientId, kind, postId, actorId, nowIso],
  )
  if (dedupe.rows.length === 0) return

  // 有界重试（最多 4 轮）合并并发未读聚合通知：防「并发点赞 + 并发标已读」下裸 INSERT 撞 idx_notifications_unread_agg (23505)
  let targetNotifId: string | undefined
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const freshId = crypto.randomUUID()
    const ins = await client.query<{ id: string }>(
      `INSERT INTO notifications (id, recipient_id, kind, post_id, read, created_at, updated_at)
       VALUES ($1, $2, $3, $4, false, $5::timestamptz, $5::timestamptz)
       ON CONFLICT (recipient_id, kind, post_id)
         WHERE kind IN ('like', 'favorite') AND read = false AND post_id IS NOT NULL
       DO NOTHING
       RETURNING id`,
      [freshId, recipientId, kind, postId, nowIso],
    )
    targetNotifId = ins.rows[0]?.id
    if (targetNotifId) break

    const existing = await client.query<{ id: string }>(
      `UPDATE notifications
       SET updated_at = $4::timestamptz
       WHERE recipient_id = $1 AND kind = $2 AND post_id = $3 AND read = false
       RETURNING id`,
      [recipientId, kind, postId, nowIso],
    )
    targetNotifId = existing.rows[0]?.id
    if (targetNotifId) break
  }
  if (!targetNotifId) {
    throw new DataError('操作冲突，请重试', 'conflict')
  }

  await client.query(
    `INSERT INTO notification_actors (notification_id, actor_id, acted_at)
     VALUES ($1, $2, $3::timestamptz)
     ON CONFLICT (notification_id, actor_id) DO UPDATE SET acted_at = EXCLUDED.acted_at`,
    [targetNotifId, actorId, nowIso],
  )
  // 单条聚合通知最多保留 NOTIFICATION_ACTORS_MAX(50) 位发起人，丢弃最早者
  await client.query(
    `DELETE FROM notification_actors
     WHERE notification_id = $1
       AND actor_id IN (
         SELECT actor_id FROM notification_actors
         WHERE notification_id = $1
         ORDER BY acted_at DESC, actor_id ASC
         OFFSET $2
       )`,
    [targetNotifId, NOTIFICATION_ACTORS_MAX],
  )
  await trimRecipientNotifications(client, recipientId, nowIso)
  queueRealtime(client, [recipientId], 'notify')
}

/** 评论 / 回复 / @提及通知（每条一条，不聚合） */
export async function emitCommentNotification(
  client: PoolClient,
  recipientId: string,
  actorId: string,
  postId: string,
  commentId: string,
  kind: 'comment' | 'reply' | 'mention',
  replyTargetId: string | null,
  nowIso: string,
): Promise<void> {
  if (!(await canEmitActorNotification(client, recipientId, actorId))) return
  const notifId = crypto.randomUUID()
  await client.query(
    `INSERT INTO notifications (id, recipient_id, kind, post_id, comment_id, reply_target_id, read, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, false, $7::timestamptz, $7::timestamptz)`,
    [notifId, recipientId, kind, postId, commentId, replyTargetId, nowIso],
  )
  await client.query(
    `INSERT INTO notification_actors (notification_id, actor_id, acted_at)
     VALUES ($1, $2, $3::timestamptz)
     ON CONFLICT (notification_id, actor_id) DO NOTHING`,
    [notifId, actorId, nowIso],
  )
  await trimRecipientNotifications(client, recipientId, nowIso)
  queueRealtime(client, [recipientId], 'notify')
}

/**
 * V1.4-6 D2 发帖正文 `@` 提及通知（复用 kind = 'mention' 且 comment_id IS NULL）：
 * 依赖部分索引 idx_notifications_post_mention_dedupe 判重，避免 24h 限时编辑反复删改重加同一人刷屏。
 */
export async function emitPostMentionNotification(
  client: PoolClient,
  recipientId: string,
  actorId: string,
  postId: string,
  nowIso: string,
): Promise<void> {
  if (!(await canEmitActorNotification(client, recipientId, actorId))) return
  const existing = await client.query<{ ok: number }>(
    `SELECT 1 AS ok
     FROM notifications
     WHERE recipient_id = $1 AND kind = 'mention' AND post_id = $2 AND comment_id IS NULL
     LIMIT 1`,
    [recipientId, postId],
  )
  if (existing.rows.length > 0) return

  const notifId = crypto.randomUUID()
  await client.query(
    `INSERT INTO notifications (id, recipient_id, kind, post_id, comment_id, reply_target_id, read, created_at, updated_at)
     VALUES ($1, $2, 'mention', $3, NULL, NULL, false, $4::timestamptz, $4::timestamptz)`,
    [notifId, recipientId, postId, nowIso],
  )
  await client.query(
    `INSERT INTO notification_actors (notification_id, actor_id, acted_at)
     VALUES ($1, $2, $3::timestamptz)
     ON CONFLICT (notification_id, actor_id) DO NOTHING`,
    [notifId, actorId, nowIso],
  )
  await trimRecipientNotifications(client, recipientId, nowIso)
  queueRealtime(client, [recipientId], 'notify')
}

/** 帖子转信号通知：严禁写 notification_actors（DATA §34.3，防拉黑推断转换人） */
export async function emitConversionNotification(
  client: PoolClient,
  recipientId: string,
  actorId: string,
  postId: string,
  signalId: string,
  nowIso: string,
): Promise<void> {
  if (!(await canEmitActorNotification(client, recipientId, actorId))) return
  const notifId = crypto.randomUUID()
  await client.query(
    `INSERT INTO notifications (id, recipient_id, kind, post_id, signal_id, read, created_at, updated_at)
     VALUES ($1, $2, 'conversion', $3, $4, false, $5::timestamptz, $5::timestamptz)`,
    [notifId, recipientId, postId, signalId, nowIso],
  )
  await trimRecipientNotifications(client, recipientId, nowIso)
  queueRealtime(client, [recipientId], 'notify')
}

/** 成就解锁通知（幂等唯一：每个账号每枚成就终生只解锁并发 1 条通知） */
export async function emitAchievementNotification(
  client: PoolClient,
  recipientId: string,
  key: AchievementKey,
  nowIso: string,
): Promise<void> {
  if (!isUuid(recipientId)) return
  const rec = await client.query<{ is_demo: boolean }>(`SELECT is_demo FROM users WHERE id = $1`, [recipientId])
  if (!rec.rows[0] || rec.rows[0].is_demo) return

  const achIns = await client.query<{ key: string }>(
    `INSERT INTO user_achievements (user_id, key, unlocked_at)
     VALUES ($1, $2, $3::timestamptz)
     ON CONFLICT (user_id, key) DO NOTHING
     RETURNING key`,
    [recipientId, key, nowIso],
  )
  if (achIns.rows.length === 0) return

  const notifIns = await client.query(
    `INSERT INTO notifications (id, recipient_id, kind, achievement, read, created_at, updated_at)
     VALUES ($1, $2, 'achievement', $3, false, $4::timestamptz, $4::timestamptz)
     ON CONFLICT (recipient_id, achievement) WHERE kind = 'achievement' AND achievement IS NOT NULL DO NOTHING`,
    [crypto.randomUUID(), recipientId, key, nowIso],
  )
  await trimRecipientNotifications(client, recipientId, nowIso)
  if ((notifIns.rowCount ?? 0) > 0) queueRealtime(client, [recipientId], 'notify')
}

/** 拉黑双向清理非 conversion / achievement 通知（DATA §34.3） */
export async function cleanupNotificationsOnBlock(
  client: PoolClient,
  userA: string,
  userB: string,
): Promise<void> {
  if (!isUuid(userA) || !isUuid(userB) || userA === userB) return
  const affected = await client.query<{ notification_id: string }>(
    `DELETE FROM notification_actors na
     USING notifications n
     WHERE na.notification_id = n.id
       AND n.kind NOT IN ('conversion', 'achievement')
       AND (
         (n.recipient_id = $1 AND na.actor_id = $2)
         OR (n.recipient_id = $2 AND na.actor_id = $1)
       )
     RETURNING na.notification_id`,
    [userA, userB],
  )
  const affectedIds = [...new Set(affected.rows.map((r) => r.notification_id))]
  if (affectedIds.length > 0) {
    await client.query(
      `DELETE FROM notifications n
       WHERE n.id = ANY($1::uuid[])
         AND n.kind NOT IN ('conversion', 'achievement')
         AND NOT EXISTS (SELECT 1 FROM notification_actors na WHERE na.notification_id = n.id)`,
      [affectedIds],
    )
  }
}

/** 接头房间达成首次真实碰面时落库 user_meetups 并评估双方及发帖人成就 */
export async function recordMeetupAndEvaluateAchievements(
  client: PoolClient,
  input: {
    roomId: string
    signalId: string
    slice: SliceKey
    userA: string
    userB: string
    sourcePostId: string | null
    postAuthorId: string | null
    metAtIso: string
  },
): Promise<void> {
  if (!isUuid(input.userA) || !isUuid(input.userB) || input.userA === input.userB) return
  const [aId, bId] = orderedBuddyPair(input.userA, input.userB)
  const ins = await client.query<{ id: string }>(
    `INSERT INTO user_meetups (id, room_id, signal_id, slice, a_id, b_id, source_post_id, met_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz)
     ON CONFLICT (room_id, a_id, b_id) DO NOTHING
     RETURNING id`,
    [
      crypto.randomUUID(),
      input.roomId,
      input.signalId,
      input.slice,
      aId,
      bId,
      input.sourcePostId,
      input.metAtIso,
    ],
  )
  if (ins.rows.length === 0) return

  const targetMonth = utc8MonthIndex(Date.parse(input.metAtIso))
  for (const uid of [aId, bId]) {
    const mine = await client.query<{ slice: SliceKey; met_at: Date | string }>(
      `SELECT slice, met_at FROM user_meetups WHERE a_id = $1 OR b_id = $1`,
      [uid],
    )
    if (mine.rows.length >= 1) await emitAchievementNotification(client, uid, 'first-meet', input.metAtIso)
    if (new Set(mine.rows.map((r) => r.slice)).size >= 2) {
      await emitAchievementNotification(client, uid, 'new-slice', input.metAtIso)
    }
    const inMonth = mine.rows.filter((r) => utc8MonthIndex(Date.parse(new Date(r.met_at).toISOString())) === targetMonth).length
    if (inMonth >= 3) await emitAchievementNotification(client, uid, 'month-3', input.metAtIso)
    if (inMonth >= 5) await emitAchievementNotification(client, uid, 'month-5', input.metAtIso)
  }

  if (input.sourcePostId && input.postAuthorId) {
    await emitAchievementNotification(client, input.postAuthorId, 'post-meet', input.metAtIso)
  }
}

/** 双方互点成为真实搭子后，评估 first-buddy 成就 */
export async function evaluateBuddyAchievement(
  client: PoolClient,
  userA: string,
  userB: string,
  nowIso: string,
): Promise<void> {
  await emitAchievementNotification(client, userA, 'first-buddy', nowIso)
  await emitAchievementNotification(client, userB, 'first-buddy', nowIso)
}

/**
 * V1.3-1 系统通知（举报处理回执、违规资料重置）：
 * 与 achievement 一致严禁写入 notification_actors，防止通过拉黑反推操作人或被举报人状态。
 */
export async function emitSystemNotification(
  client: PoolClient,
  recipientId: string,
  title: string,
  body: string,
  nowIso: string,
): Promise<void> {
  if (!isUuid(recipientId)) return
  const rec = await client.query<{ is_demo: boolean }>(`SELECT is_demo FROM users WHERE id = $1`, [recipientId])
  if (!rec.rows[0] || rec.rows[0].is_demo) return

  const notifId = crypto.randomUUID()
  await client.query(
    `INSERT INTO notifications (id, recipient_id, kind, system_title, system_body, read, created_at, updated_at)
     VALUES ($1, $2, 'system', $3, $4, false, $5::timestamptz, $5::timestamptz)`,
    [notifId, recipientId, title, body, nowIso],
  )
  await trimRecipientNotifications(client, recipientId, nowIso)
  queueRealtime(client, [recipientId], 'notify')
}
