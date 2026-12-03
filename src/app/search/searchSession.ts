import type { PostCategory, PostSearchSort, PostView, UserSearchHit } from '@/data'

/** 搜索页三栏（DATA §37.4）：地址里的 `tab`，缺省 `all` */
export type SearchTab = 'all' | 'posts' | 'users'

export const SEARCH_TABS: readonly SearchTab[] = ['all', 'posts', 'users']

export function parseSearchTab(value: string | null): SearchTab {
  return SEARCH_TABS.find((tab) => tab === value) ?? 'all'
}

export interface PagedResult<T> {
  items: T[]
  nextCursor: string | null
  loadingMore: boolean
  moreError: string | null
}

export type UsersResult = PagedResult<UserSearchHit>
export type PostsResult = PagedResult<PostView>

/** 帖子结果按「内容分区 + 排序 + 精确标签」分开缓存；综合栏用的是 (null, relevance, tag) 这一份，切到帖子栏直接复用，不再扣频控 */
export function postsKey(category: PostCategory | null, sort: PostSearchSort, tag: string | null = null): string {
  return `${category ?? '*'}|${sort}|${tag?.toLowerCase() ?? ''}`
}

/**
 * 搜索页的会话内记忆（只在内存，刷新即清；不落盘、不进历史）：
 * 从帖子详情或用户主页返回时，结果、分区 / 排序与滚动位置立刻还原，不重新请求（不多扣一次频控）。
 * 换访客或换搜索词即作废。
 */
export const searchSession: {
  visitorId: string | null
  /** 当前结果对应的规范化搜索词 */
  query: string | null
  users: UsersResult | null
  posts: Map<string, PostsResult>
  /** 帖子栏的内容分区筛选（V1.3-4 起替代切片） */
  category: PostCategory | null
  sort: PostSearchSort
  tag: string | null
  /** 点进详情 / 主页时的滚动位置；回来用掉即清 */
  returnScrollY: number | null
  /**
   * 结果已被作废（拉黑、关注关系变化，code-v1.1-5 H-1 / M-2）：回到 /search 时保留搜索词，
   * 但不自动重新请求（不偷扣频控），等用户自己再点「搜索」；下一次成功的搜索清掉它
   */
  stale: boolean
} = {
  visitorId: null,
  query: null,
  users: null,
  posts: new Map(),
  category: null,
  sort: 'relevance',
  tag: null,
  returnScrollY: null,
  stale: false,
}

/** 换了搜索词（或换了访客）：清掉旧结果，分区、排序与标签回到缺省 */
export function resetSearchSession(visitorId: string, query: string | null): void {
  searchSession.visitorId = visitorId
  searchSession.query = query
  searchSession.users = null
  searchSession.posts = new Map()
  searchSession.category = null
  searchSession.sort = 'relevance'
  searchSession.tag = null
  searchSession.returnScrollY = null
  searchSession.stale = false
}

/**
 * 拉黑或关注关系变化后作废缓存的结果（AppRoot.notifyBlocked / notifySocialChanged 调用）：
 * 被拉黑作者的帖子与用户行不能再从缓存里还原，互关 / 搭子徽标也不能过期。搜索词、分区与排序保留
 */
export function invalidateSearchResults(): void {
  if (searchSession.query === null) return
  searchSession.users = null
  searchSession.posts = new Map()
  searchSession.returnScrollY = null
  searchSession.stale = true
}

/** 举报了一篇帖子（对本人不再可见）：从每一份缓存的帖子结果里剔掉它，其余结果照常还原 */
export function dropSearchPost(postId: string): void {
  for (const [key, result] of searchSession.posts) {
    if (result.items.some((item) => item.id === postId)) {
      searchSession.posts.set(key, { ...result, items: result.items.filter((item) => item.id !== postId) })
    }
  }
}

/**
 * 在详情页改了一篇帖子（编辑成功、同感 / 收藏、评论数变化）：每一份缓存的帖子结果里同步替换，
 * 返回 /search 时还原出来的是新内容（V1.1-6 遗留：编辑后搜索缓存仍是旧内容）
 */
export function patchSearchPost(postId: string, patch: (post: PostView) => PostView): void {
  for (const [key, result] of searchSession.posts) {
    if (result.items.some((item) => item.id === postId)) {
      searchSession.posts.set(key, {
        ...result,
        items: result.items.map((item) => (item.id === postId ? patch(item) : item)),
      })
    }
  }
}
