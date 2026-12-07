import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { COMMENT_REPLIES_PREVIEW, DataError, data, type CommentThread, type CommentView } from '@/data'
import { persistComments } from '@/app/plaza/localPosts'

export const COMMENTS_TITLE_ID = 'post-comments-title'

/** 每条评论的 DOM id：发出、展开、加载更多之后按它找到那一条（滚到可见、交焦点） */
export function commentDomId(id: string): string {
  return `comment-${id}`
}

/** 一组评论在界面上的状态：一级评论 + 已拿到的回复 + 本次新发、还没在展开页里出现的回复 */
export interface ThreadState {
  comment: CommentView
  /** 按数据层顺序（时间升序）：起初是预览的前 3 条，展开后是 listReplies 翻到的全部 */
  replies: CommentView[]
  /** 本次新发的回复，排在这一组末尾；展开时数据层翻到了同一条就从这里挪走 */
  added: CommentView[]
  replyCount: number
  /** 调过 listReplies 没有：第一次展开从第 1 条取（含预览），整体替换 */
  expanded: boolean
  /** B2：展开后用户手动收起回复；收起时仅展示预览条数（保留缓存，再展开免重复请求） */
  collapsed: boolean
  replyCursor: string | null
  repliesState: 'idle' | 'loading' | 'error'
}

export type CommentsStatus = 'loading' | 'error' | 'ready'

/**
 * 楼层直达（DATA §34.7）：带 ?comment= 打开时目标评论的去向。
 * pending = 还在取；found = 已把它所在的整条一级评论串置顶（targetId 是要高亮的那一条）；missing = 看不到了；none = 没有目标
 */
export type CommentFocus =
  | { status: 'none' }
  | { status: 'pending' }
  | { status: 'found'; targetId: string; threadId: string }
  | { status: 'missing' }

export interface CommentsController {
  status: CommentsStatus
  /** 楼层直达的结果（只在第一次取列表时处理一次） */
  focus: CommentFocus
  errorReason: string
  threads: ThreadState[]
  nextCursor: string | null
  moreState: 'idle' | 'loading' | 'error'
  moreReason: string
  /** 首次加载失败后重试，或拉黑后重取（回到第一页） */
  reload: () => void
  /** 加载下一页一级评论；返回新出现的第一条的 id（给焦点用），失败或没有新条目返回 null */
  loadMore: () => Promise<string | null>
  /** 展开一组的其余回复；返回新出现的第一条回复的 id */
  expandReplies: (topId: string) => Promise<string | null>
  /** B2：收起已展开的回复列表，回到预览条数 */
  collapseReplies: (topId: string) => void
  /** 发评论：成功返回新评论（已插到正确位置），失败抛出 DataError 由调用方按 field / code 处理 */
  create: (text: string, replyTo: CommentView | null, mentionIds?: string[]) => Promise<CommentView>
  /** 点赞 / 取消点赞评论（V1.2-4 P5） */
  toggleLike: (comment: CommentView) => Promise<void>
  /** 删自己的评论：成功返回 true；失败返回 reason */
  remove: (comment: CommentView) => Promise<true | string>
  /** 举报成功后：这条对本人立刻不可见，就地去掉 */
  drop: (comment: CommentView) => void
}

function reasonOf(error: unknown, fallback: string): string {
  return error instanceof DataError ? error.reason : fallback
}

function toState(thread: CommentThread): ThreadState {
  return {
    comment: thread.comment,
    replies: thread.replies,
    added: [],
    replyCount: thread.replyCount,
    expanded: false,
    collapsed: false,
    replyCursor: null,
    repliesState: 'idle',
  }
}

/** 当前在界面上展示的回复列表（收起态仅展示前 COMMENT_REPLIES_PREVIEW 条 + 本次新发） */
export function visibleRepliesOf(thread: ThreadState): CommentView[] {
  const base = thread.collapsed ? thread.replies.slice(0, COMMENT_REPLIES_PREVIEW) : thread.replies
  return [...base, ...thread.added]
}

/** 这组还有多少条回复没显示 */
export function remainingOf(thread: ThreadState): number {
  return Math.max(0, thread.replyCount - visibleRepliesOf(thread).length)
}

/** 还能不能往下展开：收起态只要还有剩余就可直接重展；展开态游标到头后不再给按钮 */
export function canExpand(thread: ThreadState): boolean {
  if (thread.collapsed) return remainingOf(thread) > 0
  return remainingOf(thread) > 0 && !(thread.expanded && thread.replyCursor === null)
}

/** B2：是否可以显示「收起回复」（已展开或定位展开超过预览条数，且当前未收起） */
export function canCollapse(thread: ThreadState): boolean {
  return !thread.collapsed && thread.replies.length > COMMENT_REPLIES_PREVIEW
}

/** 从一组里去掉一条（一级评论连带整组），返回新的列表 */
function without(threads: ThreadState[], comment: CommentView): ThreadState[] {
  if (comment.parentId === null) return threads.filter((thread) => thread.comment.id !== comment.id)
  return threads.map((thread) => {
    if (thread.comment.id !== comment.parentId) return thread
    const replies = thread.replies.filter((reply) => reply.id !== comment.id)
    const added = thread.added.filter((reply) => reply.id !== comment.id)
    const removed = thread.replies.length + thread.added.length - replies.length - added.length
    return {
      ...thread,
      replies,
      added,
      replyCount: Math.max(0, thread.replyCount - removed),
      // code-v1.4-6b L-1：收起态删除至预览条数以内时复位 collapsed，防止多页串首点展开无效
      collapsed: thread.collapsed && replies.length > COMMENT_REPLIES_PREVIEW,
    }
  })
}

/**
 * 帖子评论区的数据（DATA §26.1、§26.3）：一级评论分页、每组回复展开、发、删、举报后就地更新。
 * 数量以数据层为准：每次列表或改动之后都用 getPost 取一次 commentCount 交给 onCount（区头、操作条用同一个值）。
 * 发、删、举报成功后把本人的评论整份存进本机（§26.2）。
 */
export function useComments(
  visitorId: string,
  postId: string,
  onCount: (count: number) => void,
  /** 楼层直达的目标评论 id（DATA §34.7）：第一次取列表时一并 getCommentContext，把那条一级评论串置顶、普通列表里去重 */
  focusCommentId: string | null = null,
): CommentsController {
  const [status, setStatus] = useState<CommentsStatus>('loading')
  const [focus, setFocus] = useState<CommentFocus>(() => (focusCommentId ? { status: 'pending' } : { status: 'none' }))
  /** 只处理一次：拿到结果后清掉，之后的重取（拉黑后等）不再置顶、不再提示 */
  const focusRef = useRef(focusCommentId)
  const [errorReason, setErrorReason] = useState('')
  const [threads, setThreads] = useState<ThreadState[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [moreState, setMoreState] = useState<'idle' | 'loading' | 'error'>('idle')
  const [moreReason, setMoreReason] = useState('')
  const [tick, setTick] = useState(0)
  // 回调里读最新的列表（展开、加载更多之后要算「新出现的第一条」）
  const threadsRef = useRef(threads)
  const onCountRef = useRef(onCount)
  useLayoutEffect(() => {
    threadsRef.current = threads
    onCountRef.current = onCount
  })
  /** 换帖子或重取时作废在途的分页结果 */
  const generation = useRef(0)

  const refreshCount = useCallback(() => {
    data.getPost(visitorId, postId).then(
      (post) => {
        if (post) onCountRef.current(post.commentCount)
      },
      () => undefined,
    )
  }, [visitorId, postId])

  useEffect(() => {
    let alive = true
    const mine = ++generation.current
    const focusId = focusRef.current
    // 目标评论取不到（网络）当作没有目标，不误报「看不到了」；null 才是看不到
    const context = focusId
      ? data.getCommentContext(visitorId, focusId).catch(() => undefined)
      : Promise.resolve(undefined)
    Promise.all([data.listComments(visitorId, postId), context]).then(
      ([page, found]) => {
        if (!alive) return
        let next = page.threads.map(toState)
        if (focusId) {
          focusRef.current = null
          if (found && found.postId === postId) {
            const pinned = toState(found.thread)
            next = [pinned, ...next.filter((thread) => thread.comment.id !== pinned.comment.id)]
            setFocus({ status: 'found', targetId: found.targetId, threadId: pinned.comment.id })
          } else {
            setFocus(found === null ? { status: 'missing' } : { status: 'none' })
          }
        }
        setThreads(next)
        setNextCursor(page.nextCursor)
        setMoreState('idle')
        setStatus('ready')
        onCountRef.current(page.total)
      },
      (error: unknown) => {
        if (!alive || generation.current !== mine) return
        setErrorReason(reasonOf(error, '网络开小差了，请稍后重试'))
        setStatus('error')
      },
    )
    return () => {
      alive = false
    }
  }, [visitorId, postId, tick])

  const reload = useCallback(() => {
    setStatus((prev) => (prev === 'error' ? 'loading' : prev))
    setTick((n) => n + 1)
  }, [])

  const loadMore = useCallback(async () => {
    if (!nextCursor || moreState === 'loading') return null
    const mine = generation.current
    setMoreState('loading')
    try {
      const page = await data.listComments(visitorId, postId, { cursor: nextCursor })
      if (generation.current !== mine) return null
      const known = new Set(threadsRef.current.map((thread) => thread.comment.id))
      const fresh = page.threads.filter((thread) => !known.has(thread.comment.id)).map(toState)
      setThreads((prev) => [...prev, ...fresh])
      setNextCursor(page.nextCursor)
      setMoreState('idle')
      onCountRef.current(page.total)
      return fresh[0]?.comment.id ?? null
    } catch (error) {
      if (generation.current !== mine) return null
      setMoreReason(reasonOf(error, '网络开小差了，请稍后重试'))
      setMoreState('error')
      return null
    }
  }, [visitorId, postId, nextCursor, moreState])

  const expandReplies = useCallback(
    async (topId: string) => {
      const current = threadsRef.current.find((thread) => thread.comment.id === topId)
      if (!current || current.repliesState === 'loading' || !canExpand(current)) return null
      // B2：若先前已加载过并手动收起，优先直接展开缓存，免二次网络请求
      if (current.collapsed) {
        const firstNew = current.replies[COMMENT_REPLIES_PREVIEW]?.id ?? null
        setThreads((prev) =>
          prev.map((thread) => (thread.comment.id === topId ? { ...thread, collapsed: false } : thread)),
        )
        return firstNew
      }
      const mine = generation.current
      const patch = (change: (thread: ThreadState) => ThreadState) =>
        setThreads((prev) => prev.map((thread) => (thread.comment.id === topId ? change(thread) : thread)))
      patch((thread) => ({ ...thread, repliesState: 'loading' }))
      try {
        const page = await data.listReplies(
          visitorId,
          topId,
          current.expanded && current.replyCursor ? { cursor: current.replyCursor } : {},
        )
        if (generation.current !== mine) return null
        const shown = new Set([...current.replies, ...current.added].map((reply) => reply.id))
        const firstNew = page.replies.find((reply) => !shown.has(reply.id))?.id ?? null
        patch((thread) => {
          // 第一次展开从第 1 条开始（含预览的 3 条），整体替换；之后接在后面
          const base = thread.expanded ? thread.replies : []
          const seen = new Set(base.map((reply) => reply.id))
          const replies = [...base, ...page.replies.filter((reply) => !seen.has(reply.id))]
          const inList = new Set(replies.map((reply) => reply.id))
          return {
            ...thread,
            replies,
            added: thread.added.filter((reply) => !inList.has(reply.id)),
            expanded: true,
            collapsed: false,
            replyCursor: page.nextCursor,
            repliesState: 'idle',
          }
        })
        return firstNew
      } catch (error) {
        if (generation.current !== mine) return null
        patch((thread) => ({ ...thread, repliesState: 'error' }))
        // 这一组已经不在了（被删、被隐藏）：重取一次列表
        if (error instanceof DataError && error.code === 'not_found') reload()
        return null
      }
    },
    [visitorId, reload],
  )

  const collapseReplies = useCallback((topId: string) => {
    setThreads((prev) =>
      prev.map((thread) =>
        thread.comment.id === topId && canCollapse(thread) ? { ...thread, collapsed: true } : thread,
      ),
    )
  }, [])

  const create = useCallback(
    async (text: string, replyTo: CommentView | null, mentionIds?: string[]) => {
      const comment = await data.createComment(visitorId, {
        postId,
        text,
        ...(replyTo ? { replyToId: replyTo.id } : {}),
        ...(mentionIds && mentionIds.length > 0 ? { mentionIds } : {}),
      })
      setThreads((prev) => {
        if (comment.parentId === null) return [toState({ comment, replies: [], replyCount: 0 }), ...prev]
        return prev.map((thread) =>
          thread.comment.id === comment.parentId
            ? { ...thread, added: [...thread.added, comment], replyCount: thread.replyCount + 1 }
            : thread,
        )
      })
      void persistComments(visitorId)
      refreshCount()
      return comment
    },
    [visitorId, postId, refreshCount],
  )

  const toggleLike = useCallback(
    async (comment: CommentView) => {
      const nextOn = !comment.liked
      const updated = await data.setCommentLike(visitorId, comment.id, nextOn)
      const replaceOne = (item: CommentView): CommentView => (item.id === updated.id ? updated : item)
      setThreads((prev) =>
        prev.map((thread) =>
          thread.comment.id === updated.id
            ? { ...thread, comment: updated }
            : {
                ...thread,
                replies: thread.replies.map(replaceOne),
                added: thread.added.map(replaceOne),
              },
        ),
      )
    },
    [visitorId],
  )

  const remove = useCallback(
    async (comment: CommentView): Promise<true | string> => {
      try {
        await data.deleteComment(visitorId, comment.id)
      } catch (error) {
        // 已经不在了：同样就地去掉，数量重取
        if (!(error instanceof DataError && error.code === 'not_found')) return reasonOf(error, '没删掉，请稍后重试')
      }
      setThreads((prev) => without(prev, comment))
      void persistComments(visitorId)
      refreshCount()
      return true
    },
    [visitorId, refreshCount],
  )

  const drop = useCallback(
    (comment: CommentView) => {
      setThreads((prev) => without(prev, comment))
      refreshCount()
    },
    [refreshCount],
  )

  return {
    status,
    focus,
    errorReason,
    threads,
    nextCursor,
    moreState,
    moreReason,
    reload,
    loadMore,
    expandReplies,
    collapseReplies,
    create,
    toggleLike,
    remove,
    drop,
  }
}
