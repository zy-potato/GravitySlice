import type { AccountView, DataApi, Visitor } from '../constants'
import { seg, type HttpRequester } from './client'

type AuthCoreMethods = Pick<
  DataApi,
  'ensureVisitor' | 'getVisitor' | 'updateVisitorName' | 'getAccount'
> & { logout(): Promise<void> }

export function createAuthHttpMethods(req: HttpRequester): AuthCoreMethods {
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
    async logout() {
      try {
        await call<undefined>('POST', '/auth/logout', { empty: true })
      } finally {
        clearCsrf()
      }
    },
  }
}
