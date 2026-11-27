import type { DataApi } from '../constants'
import { createAuthHttpMethods } from './auth'
import { createHttpRequester, type HttpApiOptions } from './client'
import { createSignalHttpMethods } from './signals'
import { createPendingDomainStubs } from './stubs'

export type { HttpApiOptions }

export interface HttpDataApi extends DataApi {
  logout(): Promise<void>
}

export function createHttpApi(options: HttpApiOptions = {}): HttpDataApi {
  const requester = createHttpRequester(options)
  const auth = createAuthHttpMethods(requester)
  const signals = createSignalHttpMethods(requester)
  const stubs = createPendingDomainStubs(auth.getAccount)

  return {
    ...auth,
    ...signals,
    ...stubs,
  }
}
