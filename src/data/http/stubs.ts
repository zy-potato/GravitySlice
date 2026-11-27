import {
  ACHIEVEMENT_KEYS,
  normalizeSliceId,
  type AccountView,
  type DataApi,
  type DirectPeerState,
  type DmRequestPolicy,
  type DmUnread,
  type FootprintView,
  type NotificationSettings,
  type NotificationUnread,
  type PrivacySettings,
  type SocialCounts,
  type UserProfileView,
} from '../constants'
import { DataError } from '../errors'
import { HTTP_REASON } from './client'

type PendingDomainMethods = Omit<
  DataApi,
  | 'ensureVisitor'
  | 'getVisitor'
  | 'updateVisitorName'
  | 'getAccount'
  | 'sendAuthCode'
  | 'authenticateWithCode'
  | 'upgradeGuestAccount'
  | 'bindIdentity'
  | 'verifyOldIdentityForRebind'
  | 'rebindIdentity'
  | 'unbindIdentity'
  | 'updateProfile'
  | 'checkSliceIdAvailability'
  | 'adminAssignSliceId'
  | 'requestAccountDeletion'
  | 'cancelAccountDeletion'
  | 'setPassword'
  | 'startPasswordLogin'
  | 'completePasswordLogin'
  | 'getNearbySignals'
  | 'emitSignal'
  | 'collapseSignal'
  | 'extendSignal'
  | 'getSignal'
  | 'listMySignals'
  | 'respond'
  | 'withdrawResponse'
  | 'listResponses'
  | 'accept'
  | 'decline'
  | 'getMeetRoom'
  | 'getMeetRoomById'
  | 'listMyMeetRooms'
  | 'getMeetRoomSnapshot'
  | 'listMeetMessages'
  | 'sendMeetMessage'
  | 'leaveMeetRoom'
  | 'report'
  | 'block'
  | 'unblock'
  | 'wishBuddy'
  | 'listBuddies'
  | 'removeBuddy'
  | 'searchPlaces'
>

const notImplemented = async (): Promise<never> => {
  throw new DataError(HTTP_REASON.notImplemented, 'not_implemented')
}
const emptyArr = async () => []
const emptyPage = async () => ({ items: [], nextCursor: null })
const emptyTotalPage = async () => ({ items: [], nextCursor: null, total: 0 })
const retNull = async () => null
const emptyUnread = async (): Promise<NotificationUnread> => ({
  total: 0,
  comments: 0,
  reactions: 0,
  follows: 0,
  conversions: 0,
  system: 0,
})
const emptyNotifSettings = async (): Promise<NotificationSettings> => ({
  comments: false,
  reactions: false,
  follows: false,
  conversions: false,
  system: false,
})
const emptySocialCounts = async (): Promise<SocialCounts> => ({
  followingCount: 0,
  followerCount: 0,
  mutualCount: 0,
})

export function createPendingDomainStubs(
  fetchAccount: (visitorId: string) => Promise<AccountView | null>,
): PendingDomainMethods {
  return {
    listPosts: emptyPage,
    getPost: retNull,
    listMarkedPosts: emptyArr,
    listComments: async () => ({ threads: [], nextCursor: null, total: 0 }),
    listReplies: async () => ({ replies: [], nextCursor: null }),
    async getUserProfile(viewerId, handle): Promise<UserProfileView | null> {
      const trimmed = typeof handle === 'string' ? handle.trim() : ''
      if (!trimmed) return null
      const acc = await fetchAccount(viewerId).catch(() => null)
      if (!acc) return null
      const matchesSelf = acc.id === trimmed || (acc.sliceId !== null && acc.sliceId === normalizeSliceId(trimmed))
      if (!matchesSelf) return null
      return {
        visitor: {
          id: acc.id,
          name: acc.name,
          avatarSeed: acc.avatarSeed,
          isDemo: false,
          ...(acc.sliceId ? { sliceId: acc.sliceId } : {}),
          ...(acc.avatarUrl ? { avatarUrl: acc.avatarUrl } : {}),
        },
        sliceId: acc.sliceId,
        bio: acc.bio,
        isRegistered: acc.isRegistered,
        isMe: true,
        isDemo: false,
        followListsHidden: false,
        counts: { followingCount: 0, followerCount: 0, mutualCount: 0 },
        relation: { isFollowing: false, isFollower: false, isMutual: false, isBuddy: false },
        postCount: 0,
        createdAt: acc.createdAt,
      }
    },
    listUserPosts: emptyPage,
    listFollows: emptyTotalPage,
    getSocialCounts: emptySocialCounts,
    getSocialRelations: async () => ({}),
    listNotifications: emptyPage,
    getNotificationUnread: emptyUnread,
    getNotificationSettings: emptyNotifSettings,
    getCommentContext: retNull,
    getDirectPeerState: async (): Promise<DirectPeerState> => ({
      peer: null,
      conversation: null,
      mode: 'unavailable',
      maxLength: 0,
      reason: HTTP_REASON.notImplemented,
    }),
    listDirectConversations: emptyPage,
    getDirectConversation: retNull,
    listDirectMessages: emptyPage,
    getDmUnread: async (): Promise<DmUnread> => ({ normal: 0, requests: 0 }),
    getDmRequestPolicy: async (): Promise<DmRequestPolicy> => 'everyone',
    listBlockedUsers: emptyTotalPage,
    getPrivacySettings: async (): Promise<PrivacySettings> => ({
      hideFollowLists: false,
      hideFromNicknameSearch: false,
    }),
    searchUsers: emptyPage,
    searchPosts: emptyPage,
    getMyFootprint: async (): Promise<FootprintView> => ({
      totalMeets: 0,
      monthMeets: 0,
      slices: [],
      buddyCount: 0,
      recent: [],
      achievements: ACHIEVEMENT_KEYS.map((key) => ({ key, unlockedAt: null, isDemo: false })),
    }),
    createPost: notImplemented,
    deletePost: notImplemented,
    setPostLike: notImplemented,
    setPostFavorite: notImplemented,
    createComment: notImplemented,
    deleteComment: notImplemented,
    followUser: notImplemented,
    unfollowUser: notImplemented,
    markNotificationsRead: notImplemented,
    setNotificationSettings: notImplemented,
    sendDirectMessage: notImplemented,
    markDirectConversationRead: notImplemented,
    ignoreDirectRequest: notImplemented,
    deleteDirectConversation: notImplemented,
    setDmRequestPolicy: notImplemented,
    setPrivacySettings: notImplemented,
    editPost: notImplemented,
    recordPostView: notImplemented,
  }
}
