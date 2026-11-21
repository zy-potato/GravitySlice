/**
 * 帖子契约的两套实现夹具（内存实现 / 站点适配器，帖子都走本机 store）。与 posts.contract.test.ts 的同名夹具同构，
 * 供 M3.5-3a 的同感、收藏、举报、频控用例复用。
 */
import { createLocalApi, type DataApi } from '@/data/api'
import { createSiteApi } from '@/data/site'
import { DataError, createMemoryStore, type DataStore, type MemoryStoreComments, type MemoryStorePostMarks, type MemoryStorePrune } from '@/data/store'
import { expect } from 'vitest'
import { application } from '../../sites/functions/routes.mjs'
import { FAKE_AMAP_KEY, createContractAmapFetch, createSiteHarness, handlerFetch, type SiteApplication, type SiteHarness } from './site-impl'

export const T0 = Date.UTC(2026, 10, 14, 4, 0, 0)

export interface Ctx {
  api: DataApi
  store: (DataStore & MemoryStorePrune & MemoryStorePostMarks & MemoryStoreComments)
  advance: (ms: number) => void
  /** 站点适配器才有：被调用的请求 */
  calls: Array<{ url: string; method: string; body: unknown }> | null
  mk: (id?: string) => Promise<string>
  kind: 'memory' | 'site'
  /** 站点实现才有：测试线束（假数据库、原始请求） */
  h?: SiteHarness
  /** 拉黑：内存实现直接在 store 上，站点走站点路由 */
  block: (by: string, target: string) => Promise<void>
}

export interface Impl {
  name: string
  kind: 'memory' | 'site'
  create: () => Ctx
}

export function memoryImpl(): Impl {
  return {
    name: '内存实现',
    kind: 'memory',
    create() {
      let t = T0
      const store = createMemoryStore({ now: () => t })
      const api = createLocalApi(store)
      let n = 0
      return {
        api, store, calls: null, kind: 'memory',
        block: async (by, target) => { store.block(by, target) },
        advance: (ms) => { t += ms },
        mk: async (id) => (await api.ensureVisitor({ id: id ?? `v${++n}`, ageConfirmedAt: new Date(t).toISOString() })).id,
      }
    },
  }
}

export function siteImpl(): Impl {
  return {
    name: '站点适配器（帖子走站点）',
    kind: 'site',
    create() {
      const h = createSiteHarness({ application: application as SiteApplication, startMs: T0, fetch: createContractAmapFetch(), amapKey: FAKE_AMAP_KEY })
      // 本机 store 只放演示帖与本机标记（DATA §29.2）；站点帖在假数据库里
      const store = createMemoryStore({ now: h.now })
      const calls: NonNullable<Ctx['calls']> = []
      const viaHandler = handlerFetch(h.handler)
      let current: string | null = null
      const api = createSiteApi({
        getKey: (id) => h.identities.get(id)?.key ?? null,
        getVisitorId: () => current,
        demo: createLocalApi(store),
        demoPostMarks: (id) => store.exportPostMarks(id),
        hasDemoComment: (id, commentId) => store.exportComments(id).mine.some((c) => c.id === commentId),
        fetch: ((input: unknown, init?: RequestInit) => {
          calls.push({ url: String(input), method: init?.method ?? 'GET', body: init?.body })
          return viaHandler(input as RequestInfo, init)
        }) as typeof fetch,
      })
      return {
        api, store, calls, kind: 'site', h,
        advance: h.advance,
        // 站点访客：服务端生成身份；站点适配器的拉黑走站点
        mk: async () => {
          const identity = h.newIdentity()
          h.identities.set(identity.id, identity)
          current = identity.id
          return (await api.ensureVisitor({ id: identity.id, ageConfirmedAt: new Date(h.now()).toISOString() })).id
        },
        block: async (by, target) => { await api.block(by, target) },
      }
    },
  }
}

export const IMPLS = [memoryImpl(), siteImpl()]

export async function errOf(p: Promise<unknown>): Promise<DataError> {
  const err = await p.then(() => null, (e: unknown) => e)
  expect(err).toBeInstanceOf(DataError)
  return err as DataError
}
