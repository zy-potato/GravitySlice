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
  type SocialCounts,
  type UserProfileView,
} from '../constants'
import { DataError } from '../errors'
import { HTTP_REASON } from './client'
import type { PlazaDomainMethods } from './plaza'

type ImplementedSignalAndAuthMethods =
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

export type PendingDomainMethods = Omit<DataApi, ImplementedSignalAndAuthMethods | keyof PlazaDomainMethods>

const notImplemented = async (): Promise<never> => {
  throw new DataError(HTTP_REASON.notImplemented, 'not_implemented')
}
const emptyPage = async () => ({ items: [], nextCursor: null })
const emptyTotalPage = async () => ({ items: [], nextCursor: null, total: 0 })
const retNull = async () => null

function buildStubs<K extends string>(keys: readonly K[], fn: () => Promise<unknown>): Record<K, () => Promise<never>> {
  const out = {} as Record<K, () => Promise<never>>
  for (const key of keys) out[key] = fn as () => Promise<never>
  return out
}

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

/**
 * 精简占位桩（V1.2-3 起将广场/隐私移至按需拆包的 http/plaza.ts，仅留 V1.2-4 社交/通知/私信/搜索/足迹读降级与写拦截）
 */
export function createPendingDomainStubs(
  fetchAccount: (visitorId: string) => Promise<AccountView | null>,
): PendingDomainMethods {
  return {
    ...buildStubs(
      ['listUserPosts', 'listNotifications', 'listDirectConversations', 'listDirectMessages', 'searchUsers', 'searchPosts'] as const,
      emptyPage,
    ),
    ...buildStubs(['listFollows', 'listBlockedUsers'] as const, emptyTotalPage),
    ...buildStubs(['getCommentContext', 'getDirectConversation'] as const, retNull),
    ...buildStubs(
      [
        'followUser',
        'unfollowUser',
        'markNotificationsRead',
        'setNotificationSettings',
        'sendDirectMessage',
        'markDirectConversationRead',
        'ignoreDirectRequest',
        'deleteDirectConversation',
        'setDmRequestPolicy',
      ] as const,
      notImplemented,
    ),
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
    getSocialCounts: emptySocialCounts,
    getSocialRelations: async () => ({}),
    getNotificationUnread: emptyUnread,
    getNotificationSettings: emptyNotifSettings,
    getDirectPeerState: async (): Promise<DirectPeerState> => ({
      peer: null,
      conversation: null,
      mode: 'unavailable',
      maxLength: 0,
      reason: HTTP_REASON.notImplemented,
    }),
    getDmUnread: async (): Promise<DmUnread> => ({ normal: 0, requests: 0 }),
    getDmRequestPolicy: async (): Promise<DmRequestPolicy> => 'everyone',
    getMyFootprint: async (): Promise<FootprintView> => ({
      totalMeets: 0,
      monthMeets: 0,
      slices: [],
      buddyCount: 0,
      recent: [],
      achievements: ACHIEVEMENT_KEYS.map((key) => ({ key, unlockedAt: null, isDemo: false })),
    }),
  } as PendingDomainMethods
}
