import type {
  BlockedUserPage,
  CommentContext,
  DataApi,
  FollowMutationResult,
  FollowPage,
  FollowTab,
  FootprintView,
  NotificationFilter,
  NotificationPage,
  NotificationSettings,
  NotificationUnread,
  PageOptions,
  PostPage,
  PostSearchOptions,
  SearchTrending,
  SearchTrendingInput,
  PostSearchPage,
  SocialCounts,
  SocialRelation,
  UserProfileView,
  UserSearchPage,
} from '../constants'
import { seg, type HttpRequester } from './client'

export type SocialDomainMethods = Pick<
  DataApi,
  | 'getUserProfile'
  | 'listUserPosts'
  | 'followUser'
  | 'unfollowUser'
  | 'listFollows'
  | 'getSocialCounts'
  | 'getSocialRelations'
  | 'listBlockedUsers'
  | 'getMyFootprint'
  | 'listNotifications'
  | 'getNotificationUnread'
  | 'markNotificationsRead'
  | 'getNotificationSettings'
  | 'setNotificationSettings'
  | 'getCommentContext'
  | 'searchUsers'
  | 'searchPosts'
  | 'getSearchTrending'
>

function appendQuery(params: URLSearchParams, key: string, value: string | number | null | undefined): void {
  if (value === undefined || value === null || value === '') return
  params.set(key, String(value))
}

export function createSocialHttpMethods(req: HttpRequester): SocialDomainMethods {
  const { call } = req

  return {
    getUserProfile: async (viewerId, handle) => {
      const trimmed = typeof handle === 'string' ? handle.trim() : ''
      if (!viewerId || !trimmed) return null
      return call<UserProfileView | null>('GET', `/users/${seg(trimmed)}?visitorId=${seg(viewerId)}`, {
        nullOn404: true,
      })
    },

    listUserPosts: (viewerId, targetVisitorId, options: PageOptions = {}) => {
      const qs = new URLSearchParams()
      appendQuery(qs, 'visitorId', viewerId)
      appendQuery(qs, 'cursor', options.cursor)
      appendQuery(qs, 'limit', options.limit)
      return call<PostPage>('GET', `/users/${seg(targetVisitorId)}/posts?${qs.toString()}`)
    },

    followUser: (viewerId, targetVisitorId) =>
      call<FollowMutationResult>('POST', `/users/${seg(targetVisitorId)}/follow`, {
        body: { visitorId: viewerId },
      }),

    unfollowUser: (viewerId, targetVisitorId) =>
      call<FollowMutationResult>('DELETE', `/users/${seg(targetVisitorId)}/follow?visitorId=${seg(viewerId)}`),

    listFollows: (viewerId, targetVisitorId, tab: FollowTab, options: PageOptions = {}) => {
      const qs = new URLSearchParams()
      appendQuery(qs, 'visitorId', viewerId)
      appendQuery(qs, 'tab', tab)
      appendQuery(qs, 'cursor', options.cursor)
      appendQuery(qs, 'limit', options.limit)
      return call<FollowPage>('GET', `/users/${seg(targetVisitorId)}/follows?${qs.toString()}`)
    },

    getSocialCounts: (viewerId, targetVisitorId) => {
      const qs = new URLSearchParams()
      appendQuery(qs, 'visitorId', viewerId)
      appendQuery(qs, 'targetVisitorId', targetVisitorId)
      return call<SocialCounts>('GET', `/social/counts?${qs.toString()}`)
    },

    getSocialRelations: (viewerId, targetVisitorIds) =>
      call<{ relations: Record<string, SocialRelation> }>('POST', '/social/relations', {
        body: { visitorId: viewerId, targetVisitorIds },
      }).then((r) => r.relations),

    listBlockedUsers: (viewerId, options: PageOptions = {}) => {
      const qs = new URLSearchParams()
      appendQuery(qs, 'visitorId', viewerId)
      appendQuery(qs, 'cursor', options.cursor)
      appendQuery(qs, 'limit', options.limit)
      return call<BlockedUserPage>('GET', `/blocks?${qs.toString()}`)
    },

    getMyFootprint: (visitorId) => call<FootprintView>('GET', `/me/footprint?visitorId=${seg(visitorId)}`),

    listNotifications: (viewerId, filter: NotificationFilter, options: PageOptions = {}) => {
      const qs = new URLSearchParams()
      appendQuery(qs, 'visitorId', viewerId)
      appendQuery(qs, 'filter', filter)
      appendQuery(qs, 'cursor', options.cursor)
      appendQuery(qs, 'limit', options.limit)
      return call<NotificationPage>('GET', `/notifications?${qs.toString()}`)
    },

    getNotificationUnread: (viewerId) =>
      call<NotificationUnread>('GET', `/notifications/unread?visitorId=${seg(viewerId)}`),

    markNotificationsRead: (viewerId, filter: NotificationFilter, upTo?: string) =>
      call<NotificationUnread>('POST', '/notifications/read', {
        body: { visitorId: viewerId, filter, ...(upTo ? { upTo } : {}) },
      }),

    getNotificationSettings: (viewerId) =>
      call<NotificationSettings>('GET', `/notifications/settings?visitorId=${seg(viewerId)}`),

    setNotificationSettings: (viewerId, patch) =>
      call<NotificationSettings>('PATCH', '/notifications/settings', { body: { ...patch, visitorId: viewerId } }),

    getCommentContext: async (viewerId, commentId) =>
      viewerId && commentId
        ? call<CommentContext | null>('GET', `/comments/${seg(commentId)}/context?visitorId=${seg(viewerId)}`, {
            nullOn404: true,
          })
        : null,

    searchUsers: (viewerId, query, options: PageOptions = {}) => {
      const qs = new URLSearchParams()
      appendQuery(qs, 'visitorId', viewerId)
      appendQuery(qs, 'q', query)
      appendQuery(qs, 'cursor', options.cursor)
      appendQuery(qs, 'limit', options.limit)
      return call<UserSearchPage>('GET', `/search/users?${qs.toString()}`)
    },

    searchPosts: (viewerId, query, options: PostSearchOptions = {}) => {
      const qs = new URLSearchParams()
      appendQuery(qs, 'visitorId', viewerId)
      appendQuery(qs, 'q', query)
      appendQuery(qs, 'slice', options.slice)
      appendQuery(qs, 'category', options.category)
      appendQuery(qs, 'tag', options.tag)
      appendQuery(qs, 'sort', options.sort)
      appendQuery(qs, 'cursor', options.cursor)
      appendQuery(qs, 'limit', options.limit)
      return call<PostSearchPage>('GET', `/search/posts?${qs.toString()}`)
    },

    /** V1.3-4 站内热榜（契约 §4.4）：只带内置城市 id，不带坐标 */
    getSearchTrending: (viewerId, input: SearchTrendingInput = {}) => {
      const qs = new URLSearchParams()
      appendQuery(qs, 'visitorId', viewerId)
      appendQuery(qs, 'city', input.cityId)
      return call<SearchTrending>('GET', `/search/trending?${qs.toString()}`)
    },
  }
}
