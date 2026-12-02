import { useCallback, useRef } from 'react'
import { toast } from 'sonner'
import { DataError, data, type PostView } from '@/data'
import { persistPostMarks } from '@/app/plaza/localPosts'
import { useShell } from '@/app/shell/ShellContext'

export type PostPatch = (post: PostView) => PostView

function reasonOf(error: unknown): string {
  return error instanceof DataError ? error.reason : '没成功，请稍后重试'
}

/** 先改界面的同感：数量跟着加减一，不小于 0 */
function likePatch(on: boolean): PostPatch {
  return (post) =>
    post.liked === on ? post : { ...post, liked: on, likeCount: Math.max(0, post.likeCount + (on ? 1 : -1)) }
}

function favoritePatch(on: boolean): PostPatch {
  return (post) => (post.favorited === on ? post : { ...post, favorited: on })
}

/**
 * 同感与收藏（DATA §25.3）：点了立刻改界面，再等数据层；失败回滚并按 reason 轻提示。
 * 同一篇连点几下，只认最后一次的结果（序号比对），先回来的旧结果不覆盖新状态。
 * 成功后把本人的标记整份存进本机（DATA §25.2）。`apply` 由页面提供：把改动套到它手里那份帖子上。
 * 游客（V1.3-3 §2）：不先改界面，直接经 requireRegistered 拉起登录抽屉，原地升级后自动续接这一下。
 */
export function usePostToggles(visitorId: string, apply: (postId: string, patch: PostPatch) => void) {
  const seq = useRef(new Map<string, number>())
  const { isRegistered, requireRegistered } = useShell()

  const run = useCallback(
    async (
      postId: string,
      kind: 'like' | 'favorite',
      on: boolean,
      call: () => Promise<PostView>,
      patch: (on: boolean) => PostPatch,
      onSuccess?: () => void,
    ) => {
      const key = `${kind}:${postId}`
      const mine = (seq.current.get(key) ?? 0) + 1
      seq.current.set(key, mine)
      apply(postId, patch(on))
      try {
        const fresh = await call()
        void persistPostMarks(visitorId)
        if (seq.current.get(key) !== mine) return
        onSuccess?.()
        // 以数据层为准（数量里可能有别人的同感）；只取这次操作的字段，不碰同时在途的另一种
        apply(postId, (post) =>
          kind === 'like'
            ? { ...post, liked: fresh.liked, likeCount: fresh.likeCount }
            : { ...post, favorited: fresh.favorited },
        )
      } catch (error) {
        if (seq.current.get(key) !== mine) return
        apply(postId, patch(!on))
        // 抽屉没开着，提示放在默认位置；同一种操作只留一条
        toast.error(reasonOf(error), { id: `post-${kind}-failed` })
      }
    },
    [visitorId, apply],
  )

  const toggleLike = useCallback(
    (post: PostView) => {
      const on = !post.liked
      const go = () => run(post.id, 'like', on, () => data.setPostLike(visitorId, post.id, on), likePatch)
      if (!isRegistered) {
        requireRegistered(() => void go(), '登录后就能给帖子同感。')
        return Promise.resolve()
      }
      return go()
    },
    [run, visitorId, isRegistered, requireRegistered],
  )

  const toggleFavorite = useCallback(
    (post: PostView) => {
      const on = !post.favorited
      // 收藏是实名通知（DATA §34 前言 ⑤）：收藏别人的真实帖子时说一句，演示帖与自己的帖子不产生通知就不说
      const notice = on && !post.isMine && !post.isDemo
      const go = () =>
        run(post.id, 'favorite', on, () => data.setPostFavorite(visitorId, post.id, on), favoritePatch, () => {
          if (notice) toast('已收藏，作者会在通知里看到', { id: 'post-favorite-notice' })
        })
      if (!isRegistered) {
        requireRegistered(() => void go(), '登录后就能收藏帖子。')
        return Promise.resolve()
      }
      return go()
    },
    [run, visitorId, isRegistered, requireRegistered],
  )

  return { toggleLike, toggleFavorite }
}
