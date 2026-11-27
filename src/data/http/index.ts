import type { DataApi } from '../constants'
import { createAuthHttpMethods } from './auth'
import type { AuthAccountMethods } from './authAccount'
import { createHttpRequester, type HttpApiOptions } from './client'
import type { PlazaDomainMethods } from './plaza'
import { createSignalHttpMethods } from './signals'
import type { PendingDomainMethods } from './stubs'

export type { HttpApiOptions }

export interface HttpDataApi extends DataApi {
  logout(): Promise<void>
}

const keys = <T extends object>(spec: string) => spec.split(' ') as (keyof T)[]

const AUTH_ACCOUNT_KEYS = keys<AuthAccountMethods>(
  'sendAuthCode authenticateWithCode upgradeGuestAccount bindIdentity verifyOldIdentityForRebind rebindIdentity unbindIdentity updateProfile checkSliceIdAvailability adminAssignSliceId requestAccountDeletion cancelAccountDeletion setPassword startPasswordLogin completePasswordLogin',
)
const PLAZA_KEYS = keys<PlazaDomainMethods>(
  'createPost listPosts getPost deletePost setPostLike setPostFavorite listMarkedPosts createComment deleteComment listComments listReplies editPost recordPostView submitPostFeedback getPrivacySettings setPrivacySettings',
)
const STUB_KEYS = keys<PendingDomainMethods>(
  'getUserProfile listUserPosts followUser unfollowUser listFollows getSocialCounts getSocialRelations listNotifications getNotificationUnread markNotificationsRead getNotificationSettings setNotificationSettings getCommentContext getDirectPeerState listDirectConversations getDirectConversation listDirectMessages sendDirectMessage markDirectConversationRead ignoreDirectRequest deleteDirectConversation getDmUnread getDmRequestPolicy setDmRequestPolicy listBlockedUsers searchUsers searchPosts getMyFootprint',
)

function lazyDomain<T extends object>(keys: readonly (keyof T)[], loader: () => Promise<T>): T {
  let promise: Promise<T> | null = null
  const load = () => (promise ??= loader())
  const out = {} as Record<keyof T, (...args: unknown[]) => Promise<unknown>>
  for (const key of keys) {
    out[key] = (...args: unknown[]) =>
      load().then((mod) => (mod[key] as (...a: unknown[]) => Promise<unknown>)(...args))
  }
  return out as T
}

/**
 * 构造 HttpDataApi：非首屏账号路径（./authAccount）、广场/隐私（./plaza）与待接入域桩（./stubs）均通过动态 import() 按需加载，
 * 保证 VITE_DATA_MODE=api 首屏（/ 附近页）全口径首包始终 < 150KB gzip，同时同步暴露完整 88+1 方法签名。
 */
export function createHttpApi(options: HttpApiOptions = {}): HttpDataApi {
  const requester = createHttpRequester(options)
  const auth = createAuthHttpMethods(requester)
  const authAccount = lazyDomain<AuthAccountMethods>(AUTH_ACCOUNT_KEYS, () =>
    import('./authAccount').then((m) => m.createAuthAccountHttpMethods(requester)),
  )
  const signals = createSignalHttpMethods(requester)
  const plaza = lazyDomain<PlazaDomainMethods>(PLAZA_KEYS, () =>
    import('./plaza').then((m) => m.createPlazaHttpMethods(requester)),
  )
  const stubs = lazyDomain<PendingDomainMethods>(STUB_KEYS, () =>
    import('./stubs').then((m) => m.createPendingDomainStubs(auth.getAccount)),
  )

  return {
    ...auth,
    ...authAccount,
    ...signals,
    ...plaza,
    ...stubs,
  }
}
