import { describe, expect, it } from 'vitest'
import {
  COMMENT_REPLIES_PREVIEW,
  POST_MENTIONS_MAX,
  createMemoryStore,
  restoreLocalPosts,
  store,
  type CommentView,
  type VisitorPublic,
} from '@/data'
import {
  filterMentionCandidates,
  findActiveMentionQuery,
  sameMentionIdSet,
  stripMentionTrigger,
} from '@/app/plaza/mentionInput'
import { parseDraftRecord } from '@/app/plaza/draftRecord'
import { canCollapse, canExpand, remainingOf, visibleRepliesOf, type ThreadState } from '@/app/plaza/useComments'

function makeVisitorPublic(id: string, name: string, sliceId?: string): VisitorPublic {
  return { id, name, avatarSeed: id, ...(sliceId ? { sliceId } : {}), isDemo: false }
}

function makeComment(id: string, parentId: string | null = null): CommentView {
  return {
    id,
    postId: 'post-1',
    parentId,
    replyTo: null,
    author: makeVisitorPublic(`u-${id}`, `用户${id}`),
    text: `评论 ${id}`,
    createdAt: '2026-12-07T00:00:00.000Z',
    isMine: false,
    isDemo: false,
    likeCount: 0,
    liked: false,
    authorLiked: false,
  }
}

describe('V1.4-6b 纯逻辑与 6a 收口单测', () => {
  describe('B4 / D2：mentionInput `@` 键入解析与筛选', () => {
    it('在行首、空格后、中文后键入 `@` 正常触发，邮箱内 `@` 不误触发', () => {
      expect(findActiveMentionQuery('@', 1)).toEqual({ start: 0, end: 1, query: '' })
      expect(findActiveMentionQuery('@小明', 3)).toEqual({ start: 0, end: 3, query: '小明' })
      expect(findActiveMentionQuery('今晚去打球 @阿强', 9)).toEqual({ start: 6, end: 9, query: '阿强' })
      expect(findActiveMentionQuery('明天一起@茶', 6)).toEqual({ start: 4, end: 6, query: '茶' })
      // 邮箱与带空白的中断不触发
      expect(findActiveMentionQuery('hello@example.com', 10)).toBeNull()
      expect(findActiveMentionQuery('联系我 foo.bar@gs', 16)).toBeNull()
      expect(findActiveMentionQuery('@小明 已经结束', 8)).toBeNull()
      expect(findActiveMentionQuery('', 0)).toBeNull()
    })

    it('按昵称与引力号不区分大小写筛选候选，并支持移除触发串与无序集合比对', () => {
      const candidates = [
        makeVisitorPublic('u1', '海盐咖啡', 'GS10002222'),
        makeVisitorPublic('u2', '阿明打球', 'XL88889999'),
        makeVisitorPublic('u3', 'Alice'),
      ]
      expect(filterMentionCandidates(candidates, '')).toHaveLength(3)
      expect(filterMentionCandidates(candidates, '咖啡').map((u) => u.id)).toEqual(['u1'])
      expect(filterMentionCandidates(candidates, 'xl8888').map((u) => u.id)).toEqual(['u2'])
      expect(filterMentionCandidates(candidates, 'alice').map((u) => u.id)).toEqual(['u3'])
      expect(filterMentionCandidates(candidates, '不存在')).toEqual([])

      const stripped = stripMentionTrigger('晚上见 @海盐 记得带拍', { start: 4, end: 7, query: '海盐' })
      expect(stripped).toEqual({ nextText: '晚上见  记得带拍', nextCaret: 4 })

      expect(sameMentionIdSet([candidates[0]!, candidates[1]!], [candidates[1]!, candidates[0]!])).toBe(true)
      expect(sameMentionIdSet([candidates[0]!], [candidates[1]!])).toBe(false)
      expect(sameMentionIdSet([], [])).toBe(true)
    })
  })

  describe('B2：评论楼中楼展开与收起纯状态助手', () => {
    it('超过预览条数展开后可收起，收起后仅显示预览条数且可再次展开', () => {
      const replies = Array.from({ length: 6 }, (_, i) => makeComment(`r${i + 1}`, 'top-1'))
      const thread: ThreadState = {
        comment: makeComment('top-1'),
        replies,
        added: [],
        replyCount: 6,
        expanded: true,
        collapsed: false,
        replyCursor: null,
        repliesState: 'idle',
      }
      expect(visibleRepliesOf(thread)).toHaveLength(6)
      expect(remainingOf(thread)).toBe(0)
      expect(canExpand(thread)).toBe(false)
      expect(canCollapse(thread)).toBe(true)

      const collapsed: ThreadState = { ...thread, collapsed: true }
      expect(visibleRepliesOf(collapsed)).toHaveLength(COMMENT_REPLIES_PREVIEW)
      expect(remainingOf(collapsed)).toBe(6 - COMMENT_REPLIES_PREVIEW)
      expect(canExpand(collapsed)).toBe(true)
      expect(canCollapse(collapsed)).toBe(false)
    })
  })

  describe('B1 / D2：草稿记录 mentionIds 兼容解析与截断', () => {
    it('旧草稿缺 mentionIds 正常解析；新草稿去重、排除本人并截断至上限', () => {
      const ownerId = '11111111-1111-4111-8111-111111111111'
      const base = {
        id: '22222222-2222-4222-8222-222222222222',
        visitorId: ownerId,
        title: '测试草稿',
        text: '正文内容',
        slice: 'coffee',
        category: 'share',
        cityId: null,
        placeId: null,
        aspect: null,
        crops: {},
        images: [],
        video: null,
        createdAt: '2026-12-07T00:00:00.000Z',
        updatedAt: '2026-12-07T00:00:00.000Z',
      }
      expect(parseDraftRecord(base, ownerId)?.mentionIds).toBeUndefined()

      const ids = Array.from({ length: POST_MENTIONS_MAX + 3 }, (_, i) => `33333333-3333-4333-8333-33333333330${i}`)
      const parsed = parseDraftRecord(
        {
          ...base,
          mentionIds: [ownerId, ids[0], ids[0], 'not-a-uuid', ...ids.slice(1)],
        },
        ownerId,
      )
      expect(parsed?.mentionIds).toHaveLength(POST_MENTIONS_MAX)
      expect(parsed?.mentionIds).toEqual(ids.slice(0, POST_MENTIONS_MAX))
    })
  })

  describe('6a 收口：M-2（冷静期过滤）、M-3（restoreLocalPosts 恢复 mentionIds）、L-2（editPost 集合比对）', () => {
    it('M-2 + L-2：被提及人进入注销冷静期后读时自动隐藏；同集合不同顺序编辑不消耗 editCount', () => {
      const mem = createMemoryStore()
      const register = (email: string, name: string) => {
        const sent = mem.sendAuthCode({ provider: 'email', identifier: email, purpose: 'login_or_register' })
        const auth = mem.authenticateWithCode({ provider: 'email', identifier: email, code: sent.demoCode!, ageConfirmed: true })
        mem.updateVisitorName(auth.account.id, name)
        return { id: auth.account.id, identityId: auth.account.identities[0]!.id }
      }
      const a = register('m2-a@example.com', '作者甲')
      const b = register('m2-b@example.com', '互关乙')
      const c = register('m2-c@example.com', '互关丙')

      mem.followUser(a.id, b.id)
      mem.followUser(b.id, a.id)
      mem.followUser(a.id, c.id)
      mem.followUser(c.id, a.id)

      const post = mem.createPost(a.id, { text: '周末喝咖啡', mentionIds: [b.id, c.id] })
      expect(post.mentions?.map((m) => m.id).sort()).toEqual([b.id, c.id].sort())

      // L-2：换顺序提交相同 mentionIds 集合，幂等不计编辑次数
      const editedSame = mem.editPost(a.id, post.id, { mentionIds: [c.id, b.id] })
      expect(editedSame.editedAt).toBeNull()
      expect(editedSame.editsLeft).toBe(post.editsLeft)

      // M-2：B 申请注销进入冷静期后，读回帖子不再暴露 B
      const del = mem.sendAuthCode({ visitorId: b.id, provider: 'email', identifier: 'm2-b@example.com', purpose: 'delete_account' })
      mem.requestAccountDeletion(b.id, { identityId: b.identityId, code: del.demoCode! })
      const afterDeletion = mem.getPost(a.id, post.id)
      expect(afterDeletion?.mentions?.map((m) => m.id)).toEqual([c.id])
    })

    it('M-3：restoreLocalPosts 透传恢复 StoredPost.mentionIds，非法项静默丢弃', () => {
      const a = store.ensureVisitor({ id: 'v146b-m3-author', name: '本人' })
      const b = store.ensureVisitor({ id: 'v146b-m3-buddy', name: '搭子乙' })
      const restored = restoreLocalPosts(a.id, [
        {
          id: 'v146b-m3-post-1',
          title: '带提及的本地帖',
          text: '刷新后还在',
          images: [],
          video: null,
          slice: 'coffee',
          category: 'share',
          cityId: null,
          placeId: null,
          aspect: '3:4',
          createdAt: '2026-12-07T00:00:00.000Z',
          mentionIds: [b.id, a.id, b.id, ''],
        },
      ])
      expect(restored).toHaveLength(1)
      expect(restored[0]!.mentions?.map((m) => m.id)).toEqual([b.id])
    })
  })
})
