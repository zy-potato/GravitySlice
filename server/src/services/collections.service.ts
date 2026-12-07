/**
 * P7 广场官方精选专题 / 合集服务（V1.3-2，docs/data/v1.3-2-ops-curation.md §5）。
 *
 * 设计要点（LEARNING §2）：
 * 1. 公开读路径复用 visiblePostWhereSql，自动过滤被拉黑作者、3 人举报隐藏与机审隐藏帖子，不泄露隐私或违规帖；
 * 2. 管理端写入全部在 PG 事务中原子完成并记录 admin_audit_logs；PUT /posts 按顺序重写关联行（单专题 ≤50 篇）；
 * 3. 前向兼容 V1.3-4「引力精选」频道，零坐标、零破坏现有帖子结构。
 */
import crypto from 'node:crypto'
import type { Pool } from 'pg'
import type { PlazaCollectionDetailView, PlazaCollectionView } from '@/data/constants'
import { DataError } from '@/data/errors'

import type { ServerConfig } from '../config'
import { withTransaction } from '../db/pool'
import {
  buildPostView,
  loadPostImagesMap,
  loadPostMentionsMap,
  loadPostTagsMap,
  loadPostVideosMap,
  visiblePostWhereSql,
  type PostViewRow,
} from './plaza.shared'
import { isUuid, requireActiveUser, toIsoRequired } from './signal.shared'

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,47}$/
const COLLECTION_POSTS_MAX = 50

export interface AdminCollectionView extends PlazaCollectionView {
  active: boolean
  updatedAt: string
  postIds: string[]
}

interface CollectionRow {
  id: string
  slug: string
  title: string
  subtitle: string
  cover_url: string | null
  sort_order: number
  active: boolean
  created_at: Date | string
  updated_at: Date | string
  post_count?: string | number
}

const API_POST_IMAGE_COVER_RE = /^\/api\/post-images\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\?variant=thumb)?$/i
const DEMO_COVER_RE = /^\/demo\/[A-Za-z0-9._/-]+$/

function normalizeCoverUrl(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null
  if (typeof raw !== 'string') throw new DataError('封面地址格式无效', 'invalid_input')
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.length > 300 || /\s/.test(trimmed) || trimmed.includes('..') || trimmed.includes('\\')) {
    throw new DataError('封面地址格式无效', 'invalid_input')
  }
  if (API_POST_IMAGE_COVER_RE.test(trimmed) || DEMO_COVER_RE.test(trimmed)) {
    return trimmed
  }
  if (trimmed.startsWith('https://')) {
    try {
      const u = new URL(trimmed)
      if (u.protocol === 'https:' && u.hostname) return trimmed
    } catch {
      // fall through
    }
  }
  throw new DataError('封面地址仅支持站内帖子图片或 https 链接', 'invalid_input')
}

export function createCollectionsService(deps: { pool: Pool; config: ServerConfig; now: () => number }) {
  const { pool, config, now } = deps

  return {
    async listActiveCollections(viewerId?: string): Promise<PlazaCollectionView[]> {
      // V1.4-6a（收口 code-v1.4-5 M-4）：正式账号接口补齐 DB 层 requireActiveUser 二次纵深兜底
      if (viewerId) await requireActiveUser(pool, viewerId)
      const res = await pool.query<CollectionRow>(
        `SELECT c.*,
                COUNT(p.id) FILTER (WHERE p.auto_hidden = false)::int AS post_count
         FROM plaza_collections c
         LEFT JOIN plaza_collection_posts cp ON cp.collection_id = c.id
         LEFT JOIN posts p ON p.id = cp.post_id
         WHERE c.active = true
         GROUP BY c.id
         ORDER BY c.sort_order ASC, c.created_at DESC, c.id ASC
         LIMIT 20`,
      )
      return res.rows.map((r) => ({
        id: r.id,
        slug: r.slug,
        title: r.title,
        subtitle: r.subtitle,
        coverUrl: r.cover_url,
        sortOrder: r.sort_order,
        postCount: Number(r.post_count ?? 0),
        createdAt: toIsoRequired(r.created_at),
      }))
    },

    async getPublicCollectionBySlug(slug: string, viewerId: string | null): Promise<PlazaCollectionDetailView> {
      if (viewerId) await requireActiveUser(pool, viewerId)
      const cleanSlug = slug.trim().toLowerCase()
      if (!SLUG_RE.test(cleanSlug)) {
        throw new DataError('专题不存在', 'not_found')
      }
      const colRes = await pool.query<CollectionRow>(
        `SELECT * FROM plaza_collections WHERE slug = $1 AND active = true`,
        [cleanSlug],
      )
      const col = colRes.rows[0]
      if (!col) throw new DataError('专题不存在', 'not_found')

      const hasViewer = Boolean(viewerId && isUuid(viewerId))
      const postsRes = hasViewer
        ? await pool.query<PostViewRow>(
            `SELECT p.*,
                    u.name AS author_name,
                    u.avatar_seed AS author_avatar_seed,
                    u.avatar_url AS author_avatar_url,
                    u.slice_id AS author_slice_id,
                    u.is_demo AS author_is_demo,
                    u.status AS author_status,
                    EXISTS(SELECT 1 FROM post_marks m WHERE m.post_id = p.id AND m.user_id = $2::uuid AND m.kind = 'liked') AS viewer_liked,
                    EXISTS(SELECT 1 FROM post_marks m WHERE m.post_id = p.id AND m.user_id = $2::uuid AND m.kind = 'favorited') AS viewer_favorited
             FROM plaza_collection_posts cp
             JOIN posts p ON p.id = cp.post_id
             JOIN users u ON u.id = p.author_id
             WHERE cp.collection_id = $1
               AND ${visiblePostWhereSql('p', '$2::uuid')}
             ORDER BY cp.position ASC, cp.added_at DESC
             LIMIT ${COLLECTION_POSTS_MAX}`,
            [col.id, viewerId],
          )
        : await pool.query<PostViewRow>(
            `SELECT p.*,
                    u.name AS author_name,
                    u.avatar_seed AS author_avatar_seed,
                    u.avatar_url AS author_avatar_url,
                    u.slice_id AS author_slice_id,
                    u.is_demo AS author_is_demo,
                    u.status AS author_status,
                    false AS viewer_liked,
                    false AS viewer_favorited
             FROM plaza_collection_posts cp
             JOIN posts p ON p.id = cp.post_id
             JOIN users u ON u.id = p.author_id
             WHERE cp.collection_id = $1
               AND p.auto_hidden = false
               AND u.status <> 'pending_deletion'
             ORDER BY cp.position ASC, cp.added_at DESC
             LIMIT ${COLLECTION_POSTS_MAX}`,
            [col.id],
          )

      const postIds = postsRes.rows.map((r) => r.id)
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()
      const [imagesMap, tagsMap, videosMap, mentionsMap] = await Promise.all([
        loadPostImagesMap(pool, postIds),
        loadPostTagsMap(pool, postIds),
        loadPostVideosMap(pool, postIds),
        viewerId ? loadPostMentionsMap(pool, postIds, viewerId, nowIso) : Promise.resolve(new Map()),
      ])
      const items = postsRes.rows.map((r) =>
        buildPostView(
          r,
          imagesMap.get(r.id) ?? [],
          viewerId ?? '',
          nowMs,
          undefined,
          tagsMap.get(r.id),
          videosMap.get(r.id) ?? null,
          mentionsMap.get(r.id),
        ),
      )

      return {
        id: col.id,
        slug: col.slug,
        title: col.title,
        subtitle: col.subtitle,
        coverUrl: col.cover_url,
        sortOrder: col.sort_order,
        postCount: items.length,
        createdAt: toIsoRequired(col.created_at),
        items,
      }
    },

    async listAllAdminCollections(): Promise<AdminCollectionView[]> {
      const [colsRes, linksRes] = await Promise.all([
        pool.query<CollectionRow>(
          `SELECT * FROM plaza_collections ORDER BY sort_order ASC, created_at DESC, id ASC LIMIT 100`,
        ),
        pool.query<{ collection_id: string; post_id: string }>(
          `SELECT collection_id, post_id FROM plaza_collection_posts ORDER BY collection_id, position ASC, added_at DESC`,
        ),
      ])
      const postsByCol = new Map<string, string[]>()
      for (const l of linksRes.rows) {
        const arr = postsByCol.get(l.collection_id) ?? []
        arr.push(l.post_id)
        postsByCol.set(l.collection_id, arr)
      }
      return colsRes.rows.map((r) => {
        const postIds = postsByCol.get(r.id) ?? []
        return {
          id: r.id,
          slug: r.slug,
          title: r.title,
          subtitle: r.subtitle,
          coverUrl: r.cover_url,
          sortOrder: r.sort_order,
          active: Boolean(r.active),
          postCount: postIds.length,
          postIds,
          createdAt: toIsoRequired(r.created_at),
          updatedAt: toIsoRequired(r.updated_at),
        }
      })
    },

    async createCollection(input: {
      slug: string
      title: string
      subtitle?: string
      coverUrl?: string | null
      sortOrder?: number
      active?: boolean
    }): Promise<AdminCollectionView> {
      const slug = input.slug.trim().toLowerCase()
      if (!SLUG_RE.test(slug)) {
        throw new DataError('专题标识需为 2–48 位小写字母、数字或短横线', 'invalid_input')
      }
      const title = input.title.trim()
      if (!title || [...title].length > 40) {
        throw new DataError('专题标题需在 1–40 字以内', 'invalid_input', 'title')
      }
      const subtitle = (input.subtitle ?? '').trim()
      if ([...subtitle].length > 120) {
        throw new DataError('专题简介最多 120 字', 'invalid_input')
      }
      const coverUrl = normalizeCoverUrl(input.coverUrl)
      const sortOrder = Number.isInteger(input.sortOrder) ? Number(input.sortOrder) : 0
      const active = Boolean(input.active)
      const id = crypto.randomUUID()
      const nowIso = new Date(now()).toISOString()

      try {
        await withTransaction(pool, async (client) => {
          await client.query(
            `INSERT INTO plaza_collections
               (id, slug, title, subtitle, cover_url, sort_order, active, created_by, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz, $9::timestamptz)`,
            [id, slug, title, subtitle, coverUrl, sortOrder, active, config.adminOperator, nowIso],
          )
          await client.query(
            `INSERT INTO admin_audit_logs (id, action, target_user_id, slice_id, meta, created_at)
             VALUES ($1, 'collection_create', $2::uuid, '', $3::jsonb, $4::timestamptz)`,
            [crypto.randomUUID(), id, JSON.stringify({ operator: config.adminOperator, collectionId: id, slug, active }), nowIso],
          )
        })
      } catch (err: unknown) {
        if ((err as { code?: string })?.code === '23505') {
          throw new DataError('专题标识已存在，请换一个', 'conflict')
        }
        throw err
      }

      return {
        id,
        slug,
        title,
        subtitle,
        coverUrl,
        sortOrder,
        active,
        postCount: 0,
        postIds: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      }
    },

    async updateCollection(
      id: string,
      patch: { title?: string; subtitle?: string; coverUrl?: string | null; sortOrder?: number; active?: boolean },
    ): Promise<AdminCollectionView> {
      if (!isUuid(id)) throw new DataError('专题不存在', 'not_found')
      const nowIso = new Date(now()).toISOString()

      const updated = await withTransaction(pool, async (client) => {
        const cur = await client.query<CollectionRow>(`SELECT * FROM plaza_collections WHERE id = $1 FOR UPDATE`, [id])
        const row = cur.rows[0]
        if (!row) throw new DataError('专题不存在', 'not_found')

        const title = patch.title !== undefined ? patch.title.trim() : row.title
        if (!title || [...title].length > 40) throw new DataError('专题标题需在 1–40 字以内', 'invalid_input', 'title')
        const subtitle = patch.subtitle !== undefined ? patch.subtitle.trim() : row.subtitle
        if ([...subtitle].length > 120) throw new DataError('专题简介最多 120 字', 'invalid_input')
        const coverUrl = patch.coverUrl !== undefined ? normalizeCoverUrl(patch.coverUrl) : row.cover_url
        const sortOrder = patch.sortOrder !== undefined && Number.isInteger(patch.sortOrder) ? patch.sortOrder : row.sort_order
        const active = patch.active !== undefined ? Boolean(patch.active) : Boolean(row.active)

        const upd = await client.query<CollectionRow>(
          `UPDATE plaza_collections
           SET title = $2, subtitle = $3, cover_url = $4, sort_order = $5, active = $6, updated_at = $7::timestamptz
           WHERE id = $1
           RETURNING *`,
          [id, title, subtitle, coverUrl, sortOrder, active, nowIso],
        )
        const links = await client.query<{ post_id: string }>(
          `SELECT post_id FROM plaza_collection_posts WHERE collection_id = $1 ORDER BY position ASC`,
          [id],
        )
        await client.query(
          `INSERT INTO admin_audit_logs (id, action, target_user_id, slice_id, meta, created_at)
           VALUES ($1, 'collection_update', $2::uuid, '', $3::jsonb, $4::timestamptz)`,
          [crypto.randomUUID(), id, JSON.stringify({ operator: config.adminOperator, collectionId: id, active }), nowIso],
        )
        return { row: upd.rows[0]!, postIds: links.rows.map((l) => l.post_id) }
      })

      return {
        id: updated.row.id,
        slug: updated.row.slug,
        title: updated.row.title,
        subtitle: updated.row.subtitle,
        coverUrl: updated.row.cover_url,
        sortOrder: updated.row.sort_order,
        active: Boolean(updated.row.active),
        postCount: updated.postIds.length,
        postIds: updated.postIds,
        createdAt: toIsoRequired(updated.row.created_at),
        updatedAt: toIsoRequired(updated.row.updated_at),
      }
    },

    async setCollectionPosts(id: string, rawPostIds: string[]): Promise<{ postIds: string[] }> {
      if (!isUuid(id)) throw new DataError('专题不存在', 'not_found')
      const deduped: string[] = []
      const seen = new Set<string>()
      for (const pid of rawPostIds) {
        const clean = pid.trim()
        if (!clean || seen.has(clean)) continue
        if (!isUuid(clean)) throw new DataError('帖子 ID 格式无效', 'invalid_input')
        seen.add(clean)
        deduped.push(clean)
        if (deduped.length > COLLECTION_POSTS_MAX) {
          throw new DataError(`单个专题最多收录 ${COLLECTION_POSTS_MAX} 篇帖子`, 'invalid_input')
        }
      }
      const nowIso = new Date(now()).toISOString()

      await withTransaction(pool, async (client) => {
        const cur = await client.query<{ id: string }>(`SELECT id FROM plaza_collections WHERE id = $1 FOR UPDATE`, [id])
        if (!cur.rows[0]) throw new DataError('专题不存在', 'not_found')

        if (deduped.length > 0) {
          const existsRes = await client.query<{ id: string }>(
            `SELECT id FROM posts WHERE id = ANY($1::uuid[])`,
            [deduped],
          )
          const existingSet = new Set(existsRes.rows.map((r) => r.id))
          const missing = deduped.find((pid) => !existingSet.has(pid))
          if (missing) {
            throw new DataError('部分帖子不存在，请核对 ID 后重试', 'not_found')
          }
        }

        await client.query(`DELETE FROM plaza_collection_posts WHERE collection_id = $1`, [id])
        for (let i = 0; i < deduped.length; i += 1) {
          await client.query(
            `INSERT INTO plaza_collection_posts (collection_id, post_id, position, added_at)
             VALUES ($1, $2::uuid, $3, $4::timestamptz)`,
            [id, deduped[i]!, i, nowIso],
          )
        }
        await client.query(`UPDATE plaza_collections SET updated_at = $2::timestamptz WHERE id = $1`, [id, nowIso])
        await client.query(
          `INSERT INTO admin_audit_logs (id, action, target_user_id, slice_id, meta, created_at)
           VALUES ($1, 'collection_set_posts', $2::uuid, '', $3::jsonb, $4::timestamptz)`,
          [crypto.randomUUID(), id, JSON.stringify({ operator: config.adminOperator, collectionId: id, count: deduped.length }), nowIso],
        )
      })

      return { postIds: deduped }
    },

    async deleteCollection(id: string): Promise<void> {
      if (!isUuid(id)) throw new DataError('专题不存在', 'not_found')
      const nowIso = new Date(now()).toISOString()
      await withTransaction(pool, async (client) => {
        const del = await client.query<{ id: string }>(`DELETE FROM plaza_collections WHERE id = $1 RETURNING id`, [id])
        if (!del.rows[0]) throw new DataError('专题不存在', 'not_found')
        await client.query(
          `INSERT INTO admin_audit_logs (id, action, target_user_id, slice_id, meta, created_at)
           VALUES ($1, 'collection_delete', $2::uuid, '', $3::jsonb, $4::timestamptz)`,
          [crypto.randomUUID(), id, JSON.stringify({ operator: config.adminOperator, collectionId: id }), nowIso],
        )
      })
    },
  }
}

export type CollectionsService = ReturnType<typeof createCollectionsService>
