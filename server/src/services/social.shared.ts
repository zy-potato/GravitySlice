/**
 * 社交关系与私信升档共享辅助（V1.2-4）：
 * - 统一查询关注/粉丝/互关计数与双层关系（线上互关 + 线下搭子）；
 * - 互关或结成搭子后自动将遗留陌生人私信请求永久升级为正常会话（DATA §35.2）。
 */
import type { PoolClient } from 'pg'
import type { SocialCounts, SocialRelation } from '@/data/constants'

import { areUsersBlocked, isUuid, orderedBuddyPair, type Queryable } from './signal.shared'

export const EMPTY_COUNTS: SocialCounts = {
  followingCount: 0,
  followerCount: 0,
  mutualCount: 0,
  buddyCount: 0,
}

export const EMPTY_RELATION: SocialRelation = {
  isFollowing: false,
  isFollower: false,
  isMutual: false,
  isBuddy: false,
}

/**
 * 计算查看者视角下目标用户的关注 / 粉丝 / 互关三项计数（DATA §33.1）：
 * 与 listFollows 严格同口径——剔除与查看者或目标任一方存在双向拉黑的用户，保证列表 total 与主页数字恒等。
 */
export async function computeSocialCounts(
  queryable: Queryable,
  viewerId: string,
  targetVisitorId: string,
): Promise<SocialCounts> {
  if (!isUuid(viewerId) || !isUuid(targetVisitorId)) return { ...EMPTY_COUNTS }
  if (await areUsersBlocked(queryable, viewerId, targetVisitorId)) {
    return { ...EMPTY_COUNTS }
  }
  const targetExists = await queryable.query<{ ok: number }>(
    `SELECT 1 AS ok FROM users WHERE id = $1 LIMIT 1`,
    [targetVisitorId],
  )
  if (targetExists.rows.length === 0) return { ...EMPTY_COUNTS }

  const res = await queryable.query<{
    following_count: number
    follower_count: number
    mutual_count: number
    buddy_count: number
    hide_follow_lists: boolean
  }>(
    `WITH visible_out AS (
       SELECT f.followee_id AS peer_id
       FROM follows f
       JOIN users u ON u.id = f.followee_id
       WHERE f.follower_id = $2::uuid
         AND NOT EXISTS (
           SELECT 1 FROM blocks b
           WHERE (b.blocker_id = $1::uuid AND b.blocked_id = f.followee_id)
              OR (b.blocker_id = f.followee_id AND b.blocked_id = $1::uuid)
              OR (b.blocker_id = $2::uuid AND b.blocked_id = f.followee_id)
              OR (b.blocker_id = f.followee_id AND b.blocked_id = $2::uuid)
         )
     ),
     visible_in AS (
       SELECT f.follower_id AS peer_id
       FROM follows f
       JOIN users u ON u.id = f.follower_id
       WHERE f.followee_id = $2::uuid
         AND NOT EXISTS (
           SELECT 1 FROM blocks b
           WHERE (b.blocker_id = $1::uuid AND b.blocked_id = f.follower_id)
              OR (b.blocker_id = f.follower_id AND b.blocked_id = $1::uuid)
              OR (b.blocker_id = $2::uuid AND b.blocked_id = f.follower_id)
              OR (b.blocker_id = f.follower_id AND b.blocked_id = $2::uuid)
         )
     ),
     visible_buddies AS (
       -- V1.4-6 C2：线下认证搭子数，剔除与查看者或目标任一方存在双向拉黑的搭子
       SELECT CASE WHEN bd.a_id = $2::uuid THEN bd.b_id ELSE bd.a_id END AS peer_id
       FROM buddies bd
       JOIN users u ON u.id = (CASE WHEN bd.a_id = $2::uuid THEN bd.b_id ELSE bd.a_id END)
       WHERE (bd.a_id = $2::uuid OR bd.b_id = $2::uuid)
         AND NOT EXISTS (
           SELECT 1 FROM blocks b
           WHERE (b.blocker_id = $1::uuid AND b.blocked_id = u.id)
              OR (b.blocker_id = u.id AND b.blocked_id = $1::uuid)
              OR (b.blocker_id = $2::uuid AND b.blocked_id = u.id)
              OR (b.blocker_id = u.id AND b.blocked_id = $2::uuid)
         )
     )
     SELECT
       (SELECT COUNT(*)::int FROM visible_out) AS following_count,
       (SELECT COUNT(*)::int FROM visible_in) AS follower_count,
       (SELECT COUNT(*)::int FROM visible_out o JOIN visible_in i ON i.peer_id = o.peer_id) AS mutual_count,
       (SELECT COUNT(*)::int FROM visible_buddies) AS buddy_count,
       COALESCE((SELECT hide_follow_lists FROM user_privacy_settings WHERE user_id = $2::uuid), false) AS hide_follow_lists`,
    [viewerId, targetVisitorId],
  )
  const row = res.rows[0]
  // 他人开启「隐藏关注与粉丝列表」时，搭子数同步归零不外泄线下活跃度（docs/data/v1.4-6-polish-and-mentions.md §1.2）
  const hideBuddies = viewerId !== targetVisitorId && row?.hide_follow_lists === true
  return {
    followingCount: row?.following_count ?? 0,
    followerCount: row?.follower_count ?? 0,
    mutualCount: row?.mutual_count ?? 0,
    buddyCount: hideBuddies ? 0 : (row?.buddy_count ?? 0),
  }
}

/**
 * 批量计算查看者对至多 100 个目标用户的双层关系（互关 + 搭子）；
 * 拉黑、不存在或本人一律返回全 false，供主页/评论/关注列表共用。
 */
export async function computeSocialRelationsMap(
  queryable: Queryable,
  viewerId: string,
  targetIds: readonly string[],
): Promise<Record<string, SocialRelation>> {
  const result: Record<string, SocialRelation> = {}
  const uniqueIds: string[] = []
  const seen = new Set<string>()
  for (const id of targetIds) {
    if (typeof id !== 'string' || !id || seen.has(id)) continue
    seen.add(id)
    result[id] = { ...EMPTY_RELATION }
    if (id !== viewerId && isUuid(id)) uniqueIds.push(id)
  }
  if (!isUuid(viewerId) || uniqueIds.length === 0) return result

  const res = await queryable.query<{
    peer_id: string
    is_following: boolean
    is_follower: boolean
    is_buddy: boolean
  }>(
    `SELECT u.id AS peer_id,
            EXISTS(SELECT 1 FROM follows f WHERE f.follower_id = $1::uuid AND f.followee_id = u.id) AS is_following,
            EXISTS(SELECT 1 FROM follows f WHERE f.follower_id = u.id AND f.followee_id = $1::uuid) AS is_follower,
            EXISTS(
              SELECT 1 FROM buddies bd
              WHERE bd.a_id = LEAST($1::uuid, u.id) AND bd.b_id = GREATEST($1::uuid, u.id)
            ) AS is_buddy
     FROM users u
     WHERE u.id = ANY($2::uuid[])
       AND NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_id = $1::uuid AND b.blocked_id = u.id)
            OR (b.blocker_id = u.id AND b.blocked_id = $1::uuid)
       )`,
    [viewerId, uniqueIds],
  )
  for (const row of res.rows) {
    const isFollowing = Boolean(row.is_following)
    const isFollower = Boolean(row.is_follower)
    result[row.peer_id] = {
      isFollowing,
      isFollower,
      isMutual: isFollowing && isFollower,
      isBuddy: Boolean(row.is_buddy),
    }
  }
  return result
}

/**
 * 互关或结成搭子后，若双方之间存在处于 'request' 状态的私信会话，立即永久升为 'normal' 并清空忽略标记（DATA §35.2）。
 * 必须在已持有双方 users FOR UPDATE 锁的事务内调用。
 */
export async function promoteTrustedDmBetween(
  client: PoolClient,
  userA: string,
  userB: string,
): Promise<void> {
  if (!isUuid(userA) || !isUuid(userB) || userA === userB) return
  if (await areUsersBlocked(client, userA, userB)) return

  const [aId, bId] = orderedBuddyPair(userA, userB)
  const trustedRes = await client.query<{ ok: number }>(
    `SELECT 1 AS ok
     WHERE EXISTS (SELECT 1 FROM buddies WHERE a_id = $1 AND b_id = $2)
        OR (
          EXISTS (SELECT 1 FROM follows WHERE follower_id = $1 AND followee_id = $2)
          AND EXISTS (SELECT 1 FROM follows WHERE follower_id = $2 AND followee_id = $1)
        )`,
    [aId, bId],
  )
  if (trustedRes.rows.length === 0) return

  await client.query(
    `UPDATE direct_conversations
     SET status = 'normal', ignored_by_recipient_at = NULL
     WHERE a_id = $1 AND b_id = $2 AND status = 'request'`,
    [aId, bId],
  )
}
