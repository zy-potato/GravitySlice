import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type {
  PostCategory,
  CreatePostInput,
  EditPostInput,
  PlazaFeedTab,
  PostFeedbackReason,
  PostMarkKind,
  PrivacySettingsPatch,
  SliceKey,
} from '@/data/constants'
import { DataError } from '@/data/errors'

import type { ServerConfig } from '../config'
import type { RedisClient } from '../redis/client'
import { hmacSha256Hex } from '../security/crypto'
import { ipBucket } from '../security/ipBucket'
import type { CollectionsService } from '../services/collections.service'
import type { CommentService } from '../services/comment.service'
import type { PlazaService } from '../services/plaza.service'
import { consumeRateBucket } from '../services/signal.shared'
import type { SuggestSignalService } from '../services/suggestSignal.service'
import { parseBody, requireReadSession, requireWriteSession } from './helpers'

const PUBLIC_POST_IP_WINDOW_MS = 60_000
const PUBLIC_POST_IP_LIMIT = 60

const createPostSchema = z.object({
  visitorId: z.string().optional(),
  title: z.unknown().optional(),
  text: z.unknown().optional(),
  images: z.unknown().optional(),
  video: z.unknown().optional(),
  slice: z.unknown().optional(),
  category: z.unknown().optional(),
  cityId: z.unknown().optional(),
  placeId: z.unknown().optional(),
  aspect: z.unknown().optional(),
  searchedPlace: z.unknown().optional(),
  mentionIds: z.unknown().optional(),
})

const editPostSchema = z.object({
  visitorId: z.string().optional(),
  title: z.unknown().optional(),
  text: z.unknown().optional(),
  slice: z.unknown().optional(),
  category: z.unknown().optional(),
  mentionIds: z.unknown().optional(),
})

const markSchema = z.object({
  visitorId: z.string().optional(),
  on: z.unknown(),
})

const feedbackSchema = z.object({
  visitorId: z.string().optional(),
  reason: z.unknown(),
})

const commentSchema = z.object({
  visitorId: z.string().optional(),
  text: z.unknown(),
  replyToId: z.unknown().optional(),
  mentionIds: z.unknown().optional(),
})

const actorOnlySchema = z.object({
  visitorId: z.string().optional(),
  source: z.enum(['discover', 'other']).optional(),
})

const privacyPatchSchema = z.object({
  visitorId: z.string().optional(),
  hideFollowLists: z.unknown().optional(),
  hideFromNicknameSearch: z.unknown().optional(),
  personalizeEnabled: z.unknown().optional(),
})

export function registerPlazaRoutes(
  app: FastifyInstance,
  deps: {
    plazaService: PlazaService
    commentService: CommentService
    collectionsService: CollectionsService
    suggestSignalService: SuggestSignalService
    redis: RedisClient
    config: ServerConfig
    now: () => number
  },
): void {
  const { plazaService, commentService, collectionsService, suggestSignalService, redis, config, now } = deps
  const authDeps = { redis, config }

  app.post('/api/posts', async (req, reply) => {
    const body = parseBody(createPostSchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const { visitorId: _vid, ...input } = body
    const post = await plazaService.createPost(session.userId, input as CreatePostInput)
    return reply.status(201).send(post)
  })

  app.get('/api/posts', async (req, reply) => {
    const query = req.query as {
      visitorId?: string
      tab?: string
      cityId?: string
      slice?: string
      category?: string
      tag?: string
      sort?: string
      cursor?: string
      limit?: string
    }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const parsedLimit = query.limit !== undefined ? Number(query.limit) : undefined
    const page = await plazaService.listPosts(session.userId, {
      tab: (query.tab as PlazaFeedTab | undefined) ?? undefined,
      cityId: query.cityId ?? undefined,
      slice: (query.slice as SliceKey | undefined) ?? undefined,
      category: (query.category as PostCategory | undefined) ?? undefined,
      tag: query.tag ?? undefined,
      sort: (query.sort as 'latest' | 'hot' | undefined) ?? undefined,
      cursor: query.cursor ?? undefined,
      limit: parsedLimit,
    })
    return reply.status(200).send(page)
  })

  app.get('/api/posts/marked', async (req, reply) => {
    const query = req.query as { visitorId?: string; kind?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const items = await plazaService.listMarkedPosts(session.userId, query.kind as PostMarkKind)
    return reply.status(200).send({ items })
  })

  app.get('/api/posts/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const post = await plazaService.getPost(session.userId, id)
    if (!post) throw new DataError('帖子不存在', 'not_found')
    return reply.status(200).send(post)
  })

  app.patch('/api/posts/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = parseBody(editPostSchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const { visitorId: _vid, ...patch } = body
    const post = await plazaService.editPost(session.userId, id, patch as EditPostInput)
    return reply.status(200).send(post)
  })

  app.delete('/api/posts/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string }
    const session = await requireWriteSession(req, reply, authDeps, query.visitorId)
    await plazaService.deletePost(session.userId, id)
    return reply.status(204).send()
  })

  app.post('/api/posts/:id/view', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = parseBody(actorOnlySchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    await plazaService.recordPostView(session.userId, id, body.source)
    return reply.status(204).send()
  })

  // V1.4-5 D1：单帖只读分享落地公开接口（无会话可访问；IP 归桶滑窗限频 60/min，最小脱敏视图，不缓存）
  app.get('/api/public/posts/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const ipHash = hmacSha256Hex(config.authPepper, `public_post:${ipBucket(req.ip)}`)
    await consumeRateBucket(
      redis,
      `gs:rl:public_post:${ipHash}`,
      now(),
      PUBLIC_POST_IP_WINDOW_MS,
      PUBLIC_POST_IP_LIMIT,
      '访问太频繁，请稍后再试',
    )
    const preview = await plazaService.getPublicPostPreview(id)
    if (!preview) {
      throw new DataError('帖子不存在或暂不可查看', 'not_found')
    }
    reply.header('Cache-Control', 'private, no-store')
    return reply.status(200).send(preview)
  })

  // V1.3-2 P7 / V1.4-5 / V1.4-6a：广场官方精选专题接口收口至正式账号会话（含 DB 层 requireActiveUser 兜底）
  app.get('/api/plaza/collections', async (req, reply) => {
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const items = await collectionsService.listActiveCollections(session.userId)
    reply.header('Cache-Control', 'private, max-age=30')
    return reply.status(200).send({ items })
  })

  app.get('/api/plaza/collections/:slug', async (req, reply) => {
    const { slug } = req.params as { slug: string }
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const detail = await collectionsService.getPublicCollectionBySlug(slug, session.userId)
    return reply.status(200).send(detail)
  })

  // V1.3-2：DeepSeek 辅助帖子转信号（未配置 Key 或超时自动降级本地规则）
  app.post('/api/plaza/posts/:id/suggest-signal', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = parseBody(actorOnlySchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const suggestion = await suggestSignalService.suggestForPost(session.userId, id)
    return reply.status(200).send(suggestion)
  })

  app.put('/api/posts/:id/like', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = parseBody(markSchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const post = await plazaService.setPostMark(session.userId, id, 'liked', body.on as boolean)
    return reply.status(200).send(post)
  })

  app.put('/api/posts/:id/favorite', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = parseBody(markSchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const post = await plazaService.setPostMark(session.userId, id, 'favorited', body.on as boolean)
    return reply.status(200).send(post)
  })

  app.post('/api/posts/:id/feedback', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = parseBody(feedbackSchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    await plazaService.submitPostFeedback(session.userId, id, body.reason as PostFeedbackReason)
    return reply.status(204).send()
  })

  app.post('/api/posts/:id/comments', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = parseBody(commentSchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const comment = await commentService.createComment(session.userId, {
      postId: id,
      text: body.text as string,
      replyToId: typeof body.replyToId === 'string' ? body.replyToId : undefined,
      mentionIds: body.mentionIds as string[] | undefined,
    })
    return reply.status(201).send(comment)
  })

  app.put('/api/comments/:id/like', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = parseBody(markSchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const comment = await commentService.setCommentLike(session.userId, id, body.on as boolean)
    return reply.status(200).send(comment)
  })

  app.get('/api/posts/:id/comments', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string; cursor?: string; limit?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const limit = query.limit !== undefined ? Number(query.limit) : undefined
    const page = await commentService.listComments(session.userId, id, {
      cursor: query.cursor ?? undefined,
      limit,
    })
    return reply.status(200).send(page)
  })

  app.delete('/api/comments/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string }
    const session = await requireWriteSession(req, reply, authDeps, query.visitorId)
    await commentService.deleteComment(session.userId, id)
    return reply.status(204).send()
  })

  app.get('/api/comments/:id/replies', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string; cursor?: string; limit?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const limit = query.limit !== undefined ? Number(query.limit) : undefined
    const page = await commentService.listReplies(session.userId, id, {
      cursor: query.cursor ?? undefined,
      limit,
    })
    return reply.status(200).send(page)
  })

  app.get('/api/privacy/settings', async (req, reply) => {
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const settings = await plazaService.getPrivacySettings(session.userId)
    return reply.status(200).send(settings)
  })

  app.patch('/api/privacy/settings', async (req, reply) => {
    const body = parseBody(privacyPatchSchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const { visitorId: _vid, ...patch } = body
    const settings = await plazaService.setPrivacySettings(session.userId, patch as PrivacySettingsPatch)
    return reply.status(200).send(settings)
  })
}
