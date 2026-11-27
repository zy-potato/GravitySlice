import type {
  AccountView,
  AuthenticateResult,
  DataApi,
  SendAuthCodeResult,
  SliceIdCheckResult,
  StartPasswordLoginResult,
  VerifyOldIdentityResult,
} from '../constants'
import { seg, type HttpRequester } from './client'

export type AuthAccountMethods = Pick<
  DataApi,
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
>

/**
 * 账号认证 / 绑定 / 密码 / 注销等按需路径（非首屏 `/` 必需），动态拆包以守住 VITE_DATA_MODE=api < 150KB gzip 预算。
 */
export function createAuthAccountHttpMethods(req: HttpRequester): AuthAccountMethods {
  const { call } = req
  return {
    sendAuthCode: (input) => call<SendAuthCodeResult>('POST', '/auth/codes', { body: input }),
    authenticateWithCode: (input) => call<AuthenticateResult>('POST', '/auth/login-code', { body: input }),
    upgradeGuestAccount: (visitorId, input) => call<AccountView>('POST', '/auth/upgrade', { body: { ...input, visitorId } }),
    bindIdentity: (visitorId, input) => call<AccountView>('POST', '/auth/identities/bind', { body: { ...input, visitorId } }),
    verifyOldIdentityForRebind: (visitorId, input) =>
      call<VerifyOldIdentityResult>('POST', '/auth/identities/rebind/verify', { body: { ...input, visitorId } }),
    rebindIdentity: (visitorId, input) =>
      call<AccountView>('POST', '/auth/identities/rebind/confirm', { body: { ...input, visitorId } }),
    unbindIdentity: (visitorId, input) => call<AccountView>('POST', '/auth/identities/unbind', { body: { ...input, visitorId } }),
    updateProfile: (visitorId, input) => call<AccountView>('PATCH', '/account/profile', { body: { ...input, visitorId } }),
    checkSliceIdAvailability: (sliceId) =>
      call<SliceIdCheckResult>('GET', `/slice-id/check?sliceId=${seg(typeof sliceId === 'string' ? sliceId : '')}`),
    adminAssignSliceId: (input) => call<AccountView>('POST', '/admin/slice-id', { body: input }),
    requestAccountDeletion: (visitorId, input) =>
      call<AccountView>('POST', '/account/deletion/request', { body: { ...input, visitorId } }),
    cancelAccountDeletion: (visitorId) =>
      call<AccountView>('POST', '/account/deletion/cancel', { body: { visitorId } }),
    setPassword: (visitorId, input) => call<AccountView>('POST', '/auth/password/set', { body: { ...input, visitorId } }),
    startPasswordLogin: (input) => call<StartPasswordLoginResult>('POST', '/auth/password/start', { body: input }),
    completePasswordLogin: (input) => call<AuthenticateResult>('POST', '/auth/password/complete', { body: input }),
  }
}
