/**
 * 帖子契约的两套实现夹具（内存实现 / 站点适配器，帖子都走本机 store）。与 posts.contract.test.ts 的同名夹具同构，
 * 供 M3.5-3a 的同感、收藏、举报、频控用例复用。
 */
import { createLocalApi, type DataApi } from '@/data/api'
import { createSiteApi } from '@/data/site'
import { DataError, createMemoryStore, type DataStore, type MemoryStorePostMarks, type MemoryStorePrune } from '@/data/store'
import { expect } from 'vitest'

export const T0 = Date.UTC(2026, 10, 14, 4, 0, 0)

export interface Ctx {
  api: DataApi
  store: (DataStore & MemoryStorePrune & MemoryStorePostMarks)
  advance: (ms: number) => void
  /** 站点适配器才有：被调用的请求 */
  calls: Array<{ url: string; method: string; body: unknown }> | null
  mk: (id?: string) => Promise<string>
}

export interface Impl {
  name: string
  create: () => Ctx
}

export function memoryImpl(): Impl {
  return {
    name: '内存实现',
    create() {
      let t = T0
      const store = createMemoryStore({ now: () => t })
      const api = createLocalApi(store)
      let n = 0
      return {
        api, store, calls: null,
        advance: (ms) => { t += ms },
        mk: async (id) => (await api.ensureVisitor({ id: id ?? `v${++n}`, ageConfirmedAt: new Date(t).toISOString() })).id,
      }
    },
  }
}

export function siteImpl(): Impl {
  return {
    name: '站点适配器（帖子走本机）',
    create() {
      let t = T0
      const store = createMemoryStore({ now: () => t })
      const calls: NonNullable<Ctx['calls']> = []
      let current: string | null = null
      const api = createSiteApi({
        getKey: () => 'k'.repeat(43),
        getVisitorId: () => current,
        demo: createLocalApi(store),
        fetch: (async (input: unknown, init?: RequestInit) => {
          calls.push({ url: String(input), method: init?.method ?? 'GET', body: init?.body })
          throw new TypeError('network down')
        }) as typeof fetch,
      })
      let n = 0
      return {
        api, store, calls,
        advance: (ms) => { t += ms },
        mk: async (id) => {
          // 站点访客在本机 store 里先建好（不经过网络），再做帖子操作
          const vid = id ?? `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
          current = vid
          await createLocalApi(store).ensureVisitor({ id: vid, ageConfirmedAt: new Date(t).toISOString() })
          return vid
        },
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
