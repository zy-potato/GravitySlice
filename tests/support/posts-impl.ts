/**
 * 帖子契约实现夹具（V1.3-2 比赛版 site 退役后仅保留本机内存实现；独立后端由 tests/api/** 覆盖）。
 */
import { createLocalApi, type DataApi } from '@/data/api'
import { DataError, type DataStore, type MemoryStoreComments, type MemoryStorePostMarks, type MemoryStorePrune } from '@/data/store'
import { expect } from 'vitest'
import { createRegisteredMemoryStore } from './auth-helper'

export const T0 = Date.UTC(2026, 10, 14, 4, 0, 0)

export interface Ctx {
  api: DataApi
  store: DataStore & MemoryStorePrune & MemoryStorePostMarks & MemoryStoreComments
  advance: (ms: number) => void
  calls: Array<{ url: string; method: string; body: unknown }> | null
  mk: (id?: string) => Promise<string>
  kind: 'memory'
  block: (by: string, target: string) => Promise<void>
}

export interface Impl {
  name: string
  kind: 'memory'
  create: () => Ctx
}

export function memoryImpl(): Impl {
  return {
    name: '内存实现',
    kind: 'memory',
    create() {
      let t = T0
      const store = createRegisteredMemoryStore({ now: () => t })
      const api = createLocalApi(store)
      let n = 0
      return {
        api,
        store,
        calls: null,
        kind: 'memory',
        block: async (by, target) => {
          store.block(by, target)
        },
        advance: (ms) => {
          t += ms
        },
        mk: async (id) => (await api.ensureVisitor({ id: id ?? `v${++n}`, ageConfirmedAt: new Date(t).toISOString() })).id,
      }
    },
  }
}

export const IMPLS = [memoryImpl()]

export async function errOf(p: Promise<unknown>): Promise<DataError> {
  const err = await p.then(() => null, (e: unknown) => e)
  expect(err).toBeInstanceOf(DataError)
  return err as DataError
}
