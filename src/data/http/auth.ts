import type {
  AccountView,
  AuthenticateResult,
  DataApi,
  SendAuthCodeResult,
  SliceIdCheckResult,
  StartPasswordLoginResult,
  VerifyOldIdentityResult,
  Visitor,
} from '../constants'
import { seg, type HttpRequester } from './client'

type AuthMethods = Pick<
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
> & { logout(): Promise<void> }

export function createAuthHttpMethods(req: HttpRequester): AuthMethods {
  const { call, clearCsrf, getVisitorId } = req

  const fetchAccount = async (visitorId: string): Promise<AccountView | null> => {
    const targetId = typeof visitorId === 'string' && visitorId ? visitorId : getVisitorId?.()
    if (!targetId) return null
    return call<AccountView | null>('GET', `/account/me?visitorId=${seg(targetId)}`, { nullOn404: true })
  }

  return {
    ensureVisitor: (input = {}) => call<Visitor>('POST', '/visitors/ensure', { body: input }),
    getVisitor: async (visitorId) =>
      typeof visitorId === 'string' && visitorId
        ? call<Visitor | null>('GET', `/visitors/${seg(visitorId)}`, { nullOn404: true })
        : null,
    updateVisitorName: (visitorId, name) => call<Visitor>('PATCH', '/visitors/me', { body: { visitorId, name } }),
    getAccount: fetchAccount,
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
    async logout() {
      try {
        await call<undefined>('POST', '/auth/logout', { empty: true })
      } finally {
        clearCsrf()
      }
    },
  }
}
