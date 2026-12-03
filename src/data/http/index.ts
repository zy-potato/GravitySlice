import type { DataApi } from '../constants'
import { createAuthHttpMethods } from './auth'
import type { AuthAccountMethods } from './authAccount'
import { createHttpRequester, setSharedHttpRequester, type HttpApiOptions } from './client'
import type { DmDomainMethods } from './dm'
import type { MeetSafetyDomainMethods } from './meetSafety'
import type { PlazaDomainMethods } from './plaza'
import { createSignalHttpMethods } from './signals'
import type { SocialDomainMethods } from './social'

export type { HttpApiOptions }

export interface HttpDataApi extends DataApi {
  logout(): Promise<void>
}

const keys = <T extends object>(spec: string) => spec.split(' ') as (keyof T)[]

const AUTH_ACCOUNT_KEYS = keys<AuthAccountMethods>(
  'sendAuthCode authenticateWithCode upgradeGuestAccount bindIdentity verifyOldIdentityForRebind rebindIdentity unbindIdentity updateProfile checkSliceIdAvailability adminAssignSliceId requestAccountDeletion cancelAccountDeletion setPassword loginWithPassword resetPassword',
)
const PLAZA_KEYS = keys<PlazaDomainMethods>(
  'createPost listPosts getPost deletePost setPostLike setPostFavorite listMarkedPosts createComment deleteComment listComments listReplies setCommentLike editPost recordPostView submitPostFeedback getPrivacySettings setPrivacySettings',
)
const SOCIAL_KEYS = keys<SocialDomainMethods>(
  'getUserProfile listUserPosts followUser unfollowUser listFollows getSocialCounts getSocialRelations listBlockedUsers getMyFootprint listNotifications getNotificationUnread markNotificationsRead getNotificationSettings setNotificationSettings getCommentContext searchUsers searchPosts getSearchTrending',
)
const DM_KEYS = keys<DmDomainMethods>(
  'getDirectPeerState listDirectConversations getDirectConversation listDirectMessages sendDirectMessage markDirectConversationRead ignoreDirectRequest deleteDirectConversation getDmUnread getDmRequestPolicy setDmRequestPolicy',
)
const MEET_SAFETY_KEYS = keys<MeetSafetyDomainMethods>(
  'getMeetRoom getMeetRoomSnapshot getMeetRoomById listMeetMessages sendMeetMessage leaveMeetRoom report block unblock wishBuddy listBuddies removeBuddy searchPlaces',
)

function lazyDomain<T extends object>(domainKeys: readonly (keyof T)[], loader: () => Promise<T>): T {
  let promise: Promise<T> | null = null
  const load = () => (promise ??= loader())
  const out = {} as Record<keyof T, (...args: unknown[]) => Promise<unknown>>
  for (const key of domainKeys) {
    out[key] = (...args: unknown[]) =>
      load().then((mod) => (mod[key] as (...a: unknown[]) => Promise<unknown>)(...args))
  }
  return out as T
}

/**
 * 构造 HttpDataApi：非首屏账号路径（./authAccount）、广场/隐私（./plaza）、社交/通知/搜索/足迹（./social）与私信（./dm）
 * 均通过动态 import() 按需加载，保证 VITE_DATA_MODE=api 首屏（/ 附近页）全口径首包始终 < 150KB gzip，
 * 同时同步暴露完整 89+1 方法签名。
 */
export function createHttpApi(options: HttpApiOptions = {}): HttpDataApi {
  const requester = createHttpRequester(options)
  setSharedHttpRequester(requester)
  const auth = createAuthHttpMethods(requester)
  const authAccount = lazyDomain<AuthAccountMethods>(AUTH_ACCOUNT_KEYS, () =>
    import('./authAccount').then((m) => m.createAuthAccountHttpMethods(requester)),
  )
  const signals = createSignalHttpMethods(requester)
  const meetSafety = lazyDomain<MeetSafetyDomainMethods>(MEET_SAFETY_KEYS, () =>
    import('./meetSafety').then((m) => m.createMeetSafetyHttpMethods(requester)),
  )
  const plaza = lazyDomain<PlazaDomainMethods>(PLAZA_KEYS, () =>
    import('./plaza').then((m) => m.createPlazaHttpMethods(requester)),
  )
  const social = lazyDomain<SocialDomainMethods>(SOCIAL_KEYS, () =>
    import('./social').then((m) => m.createSocialHttpMethods(requester)),
  )
  const dm = lazyDomain<DmDomainMethods>(DM_KEYS, () =>
    import('./dm').then((m) => m.createDmHttpMethods(requester)),
  )

  return {
    ...auth,
    ...authAccount,
    ...signals,
    ...meetSafety,
    ...plaza,
    ...social,
    ...dm,
  }
}
