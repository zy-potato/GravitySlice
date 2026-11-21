/** ensureLocalViewer（DATA §29.1）：补本机访客入口，用全局 store 与 configureData 注入的假实现 */
import { afterEach, describe, expect, it } from 'vitest'

import { configureData, ensureLocalViewer, localData, store, type DataApi, type Visitor } from '@/data'

const visitor = (id: string, extra: Partial<Visitor> = {}): Visitor =>
  ({ id, name: '远端昵称', avatarSeed: 'seed-remote', ageConfirmedAt: '2026-11-21T00:00:00.000Z', isDemo: false, ...extra }) as Visitor

function fakeSite(getVisitor: DataApi['getVisitor']) {
  const calls: string[] = []
  const api = { ...localData, getVisitor: async (id: string) => { calls.push(id); return getVisitor(id) } } as DataApi
  configureData(api)
  return calls
}

afterEach(() => configureData(localData))

describe('ensureLocalViewer', () => {
  it('本机已有这位访客：零请求，本机资料不被覆盖', async () => {
    const id = 'elv-have'
    store.ensureVisitor({ id, name: '本机昵称', ageConfirmedAt: '2026-11-20T00:00:00.000Z' })
    const calls = fakeSite(async (v) => visitor(v))
    await ensureLocalViewer(id)
    expect(calls).toEqual([])
    expect(store.getVisitor(id)?.name).toBe('本机昵称')
  })

  it('本机没有：读一次站点资料并补进本机 store；再调一次不再请求', async () => {
    const id = 'elv-missing'
    expect(store.getVisitor(id)).toBeNull()
    const calls = fakeSite(async (v) => visitor(v))
    await ensureLocalViewer(id)
    expect(calls).toEqual([id])
    expect(store.getVisitor(id)).toMatchObject({ id, name: '远端昵称', avatarSeed: 'seed-remote' })
    await ensureLocalViewer(id)
    expect(calls).toEqual([id])
  })

  it('读失败（抛错）静默返回、不补；站点返回 null 或别人的资料也不补', async () => {
    for (const [id, result] of [['elv-throw', 'throw'], ['elv-null', null], ['elv-other', visitor('someone-else')]] as const) {
      const calls = fakeSite(async () => {
        if (result === 'throw') throw new Error('network down')
        return result
      })
      await expect(ensureLocalViewer(id)).resolves.toBeUndefined()
      expect(calls).toEqual([id])
      expect(store.getVisitor(id)).toBeNull()
    }
    expect(store.getVisitor('someone-else')).toBeNull()
  })

  it('local 模式（缺省实现）：本机没有就什么都不做，不创建访客、不报错', async () => {
    configureData(localData)
    await expect(ensureLocalViewer('elv-local')).resolves.toBeUndefined()
    expect(store.getVisitor('elv-local')).toBeNull()
  })
})
