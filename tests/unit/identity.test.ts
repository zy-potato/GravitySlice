/**
 * M2-1 单测：DataApi 透传（DATA §11.1）、访客身份校验函数（§11.2）、storage 新键（§11.6）、头像几何确定性。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createLocalApi } from '@/data/api'
import { DataError, createMemoryStore } from '@/data/store'
import { makeRegisteredVisitorAsync } from '../support/auth-helper'
import { isAvatarSeed, isVisitorId, isVisitorKey, newAvatarSeed, newId, newVisitorKey } from '@/lib/id'

describe('createLocalApi', () => {
  const T0 = Date.UTC(2026, 10, 9, 4, 0, 0)

  it('对象上没有 seed / prune，其余 90 个方法都在（V1.3-4 新增 getSearchTrending）', () => {
    const api = createLocalApi(createMemoryStore({ now: () => T0 })) as unknown as Record<string, unknown>
    expect('seed' in api).toBe(false)
    expect('prune' in api).toBe(false)
    expect(Object.keys(api).sort()).toEqual(
      [
        'ensureVisitor', 'getVisitor', 'updateVisitorName', 'getNearbySignals', 'emitSignal', 'collapseSignal', 'extendSignal', 'getSignal',
        'listMySignals', 'respond', 'withdrawResponse', 'listResponses', 'accept', 'decline', 'getMeetRoom', 'getMeetRoomById', 'listMyMeetRooms',
        'getMeetRoomSnapshot', 'listMeetMessages', 'sendMeetMessage', 'leaveMeetRoom', 'report', 'block',
        'wishBuddy', 'listBuddies', 'removeBuddy', 'searchPlaces',
        'createPost', 'listPosts', 'getPost', 'deletePost',
        'setPostLike', 'setPostFavorite', 'listMarkedPosts',
        'createComment', 'deleteComment', 'listComments', 'listReplies', 'setCommentLike',
        'getAccount', 'sendAuthCode', 'authenticateWithCode', 'upgradeGuestAccount',
        'bindIdentity', 'verifyOldIdentityForRebind', 'rebindIdentity', 'unbindIdentity',
        'updateProfile', 'checkSliceIdAvailability', 'adminAssignSliceId',
        'requestAccountDeletion', 'cancelAccountDeletion',
        'getUserProfile', 'listUserPosts', 'followUser', 'unfollowUser',
        'listFollows', 'getSocialCounts', 'getSocialRelations',
        'listNotifications', 'getNotificationUnread', 'markNotificationsRead', 'getNotificationSettings', 'setNotificationSettings', 'getCommentContext',
        'getDirectPeerState', 'listDirectConversations', 'getDirectConversation', 'listDirectMessages', 'sendDirectMessage',
        'markDirectConversationRead', 'ignoreDirectRequest', 'deleteDirectConversation', 'getDmUnread', 'getDmRequestPolicy', 'setDmRequestPolicy',
        'unblock', 'listBlockedUsers', 'getPrivacySettings', 'setPrivacySettings', 'searchUsers', 'searchPosts', 'getSearchTrending',
        'editPost', 'recordPostView', 'getMyFootprint', 'submitPostFeedback',
        'setPassword', 'loginWithPassword', 'resetPassword',
      ].sort(),
    )
    for (const fn of Object.values(api)) expect(typeof fn).toBe('function')
  })

  it('C-4：异步 updateVisitorName 成功时 resolve 新 Visitor，失败时 reject DataError 且 reason 与契约一致', async () => {
    const api = createLocalApi(createMemoryStore({ now: () => T0 }))
    // V1.3-3：改代号要求正式账号（游客 auth_required 由 guest-readonly 契约覆盖）
    await makeRegisteredVisitorAsync(api, { id: 'u1', name: '原名' })
    const updated = await api.updateVisitorName('u1', ' 新名 ')
    expect(updated.name).toBe('新名')
    expect((await api.getVisitor('u1'))?.name).toBe('新名')
    const reasonOf = async (name: string): Promise<string> => {
      const err = await api.updateVisitorName('u1', name).then(() => null, (e: unknown) => e)
      expect(err).toBeInstanceOf(DataError)
      return (err as DataError).reason
    }
    expect(await reasonOf('')).toBe('代号不能为空')
    expect(await reasonOf('字'.repeat(21))).toBe('代号不能超过 20 字')
    expect(await reasonOf('来赌博吗')).toBe('代号包含敏感词「赌博」，请修改后重试')
    await expect(api.updateVisitorName('ghost', '名字')).rejects.toBeInstanceOf(DataError)
    expect((await api.getVisitor('u1'))?.name).toBe('新名')
  })

  it('每个方法返回 Promise，结果与同步 store 一致', async () => {
    const store = createMemoryStore({ now: () => T0 })
    const api = createLocalApi(store)
    const p = api.ensureVisitor({ id: 'a1', name: '甲' })
    expect(p).toBeInstanceOf(Promise)
    const visitor = await p
    expect(visitor).toEqual(store.getVisitor('a1'))
    expect(await api.getVisitor('a1')).toEqual(visitor)
    expect(await api.getVisitor('nobody')).toBeNull()
    expect(await api.listMySignals('a1')).toEqual([])
  })

  it('逐方法透传参数：调用 store 对应方法且参数原样', async () => {
    const store = createMemoryStore({ now: () => T0 })
    const api = createLocalApi(store)
    const names = [
      'ensureVisitor', 'getVisitor', 'updateVisitorName', 'getNearbySignals', 'emitSignal', 'collapseSignal', 'extendSignal', 'getSignal',
      'listMySignals', 'respond', 'withdrawResponse', 'listResponses', 'accept', 'decline', 'getMeetRoom', 'getMeetRoomById', 'listMyMeetRooms',
      'getMeetRoomSnapshot', 'listMeetMessages', 'sendMeetMessage', 'leaveMeetRoom', 'report', 'block',
      'wishBuddy', 'listBuddies', 'removeBuddy', 'searchPlaces',
      'createPost', 'listPosts', 'getPost', 'deletePost',
      'setPostLike', 'setPostFavorite', 'listMarkedPosts',
      'createComment', 'deleteComment', 'listComments', 'listReplies', 'setCommentLike',
      'getAccount', 'sendAuthCode', 'authenticateWithCode', 'upgradeGuestAccount',
      'bindIdentity', 'verifyOldIdentityForRebind', 'rebindIdentity', 'unbindIdentity',
      'updateProfile', 'checkSliceIdAvailability', 'adminAssignSliceId',
      'requestAccountDeletion', 'cancelAccountDeletion',
      'getUserProfile', 'listUserPosts', 'followUser', 'unfollowUser',
      'listFollows', 'getSocialCounts', 'getSocialRelations',
      'listNotifications', 'getNotificationUnread', 'markNotificationsRead', 'getNotificationSettings', 'setNotificationSettings', 'getCommentContext',
      'getDirectPeerState', 'listDirectConversations', 'getDirectConversation', 'listDirectMessages', 'sendDirectMessage',
      'markDirectConversationRead', 'ignoreDirectRequest', 'deleteDirectConversation', 'getDmUnread', 'getDmRequestPolicy', 'setDmRequestPolicy',
      'unblock', 'listBlockedUsers', 'getPrivacySettings', 'setPrivacySettings', 'searchUsers', 'searchPosts', 'getSearchTrending',
        'editPost', 'recordPostView', 'getMyFootprint', 'submitPostFeedback',
        'setPassword', 'loginWithPassword', 'resetPassword',
    ] as const
    for (const name of names) {
      const spy = vi.spyOn(store, name as 'getVisitor').mockReturnValue(`ret-${name}` as never)
      const args = ['x', 'y', { z: 1 }] as never[]
      const result = await (api[name] as (...a: unknown[]) => Promise<unknown>)(...args)
      expect(spy, name).toHaveBeenCalledTimes(1)
      expect(spy.mock.calls[0], name).toEqual(args)
      expect(result, name).toBe(`ret-${name}`)
      spy.mockRestore()
    }
  })

  it('同步抛 DataError → reject 同一 DataError 实例（不吞、不包装）', async () => {
    const store = createMemoryStore({ now: () => T0 })
    const api = createLocalApi(store)
    const err = new DataError('代号不能超过 20 字')
    vi.spyOn(store, 'ensureVisitor').mockImplementation(() => {
      throw err
    })
    await expect(api.ensureVisitor({})).rejects.toBe(err)

    // 真实路径：超长代号
    const real = createLocalApi(createMemoryStore({ now: () => T0 }))
    const caught = await real.ensureVisitor({ name: '一'.repeat(21) }).catch((e: unknown) => e)
    expect(caught).toBeInstanceOf(DataError)
    expect((caught as DataError).message).toContain('20')
    // 未登记访客读附近 → DataError
    await expect(
      real.getNearbySignals('ghost', { slice: 'coffee', origin: { lat: 31.23, lng: 121.47 }, radiusMeters: 2000 } as never),
    ).rejects.toBeInstanceOf(DataError)
  })
})

describe('src/lib/id.ts 访客身份', () => {
  it('newVisitorKey：43 字符 base64url，多次不重复', () => {
    const keys = new Set<string>()
    for (let i = 0; i < 500; i += 1) {
      const k = newVisitorKey()
      expect(k).toMatch(/^[A-Za-z0-9_-]{43}$/)
      expect(isVisitorKey(k)).toBe(true)
      keys.add(k)
    }
    expect(keys.size).toBe(500)
  })

  it('newVisitorKey：末位字符低 2 位恒为 0（256 bit 无 padding，不泄漏多余位）', () => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
    for (let i = 0; i < 300; i += 1) expect(alphabet.indexOf(newVisitorKey().slice(-1)) % 4).toBe(0)
  })

  it('newAvatarSeed：8 位 [a-z0-9]，多次基本不重复', () => {
    const seeds = new Set<string>()
    for (let i = 0; i < 500; i += 1) {
      const s = newAvatarSeed()
      expect(s).toMatch(/^[a-z0-9]{8}$/)
      expect(isAvatarSeed(s)).toBe(true)
      seeds.add(s)
    }
    expect(seeds.size).toBeGreaterThan(495)
  })

  it('isVisitorId：只收小写 UUID v4', () => {
    expect(isVisitorId(newId())).toBe(true)
    expect(isVisitorId('3f2b8c1e-5d4a-4b6c-8a9d-0e1f2a3b4c5d')).toBe(true)
    for (const bad of [
      '3F2B8C1E-5D4A-4B6C-8A9D-0E1F2A3B4C5D', // 大写
      '3f2b8c1e-5d4a-1b6c-8a9d-0e1f2a3b4c5d', // 版本位不是 4
      '3f2b8c1e-5d4a-4b6c-7a9d-0e1f2a3b4c5d', // variant 位不对
      '3f2b8c1e5d4a4b6c8a9d0e1f2a3b4c5d', // 无连字符
      'demo-3f2b8c1e-5d4a-4b6c-8a9d-0e1f2a3b4c5d',
      ' 3f2b8c1e-5d4a-4b6c-8a9d-0e1f2a3b4c5d',
      '',
      'abc',
      null,
      undefined,
      42,
      {},
    ]) {
      expect(isVisitorId(bad), String(bad)).toBe(false)
    }
  })

  it('isVisitorKey：恰好 43 位 base64url', () => {
    expect(isVisitorKey('A'.repeat(43))).toBe(true)
    expect(isVisitorKey('-_'.repeat(21) + 'a')).toBe(true)
    for (const bad of ['A'.repeat(42), 'A'.repeat(44), 'A'.repeat(42) + '=', 'A'.repeat(42) + '+', 'A'.repeat(42) + '/', 'A'.repeat(42) + ' ', '', null, undefined, 1]) {
      expect(isVisitorKey(bad), String(bad)).toBe(false)
    }
  })

  it('isAvatarSeed：恰好 8 位小写字母数字', () => {
    expect(isAvatarSeed('abcd1234')).toBe(true)
    expect(isAvatarSeed('00000000')).toBe(true)
    for (const bad of ['abcd123', 'abcd12345', 'ABCD1234', 'abcd-123', 'abcd 123', 'abcd123é', '', null, undefined, 12345678]) {
      expect(isAvatarSeed(bad), String(bad)).toBe(false)
    }
  })
})

describe('src/app/storage.ts 新键', () => {
  const mem = new Map<string, string>()
  let throwing = false

  beforeEach(() => {
    mem.clear()
    throwing = false
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => {
          if (throwing) throw new Error('denied')
          return mem.get(k) ?? null
        },
        setItem: (k: string, v: string) => {
          if (throwing) throw new Error('denied')
          mem.set(k, v)
        },
        removeItem: (k: string) => {
          mem.delete(k)
        },
      },
    })
  })

  const GOOD = { name: '微风 · 07', avatarSeed: 'ab12cd34', ageConfirmedAt: '2026-11-09T04:00:00.000Z' }

  async function load() {
    return (await import('@/app/storage')).storage
  }

  it('gs.visitorKey：合法读回，非法（长度、字符）视为没有，写入原样字符串', async () => {
    const storage = await load()
    expect(storage.getVisitorKey()).toBeNull()
    const key = newVisitorKey()
    storage.setVisitorKey(key)
    expect(mem.get('gs.visitorKey')).toBe(key)
    expect(storage.getVisitorKey()).toBe(key)
    mem.set('gs.visitorKey', 'short')
    expect(storage.getVisitorKey()).toBeNull()
    mem.set('gs.visitorKey', 'A'.repeat(42) + '=')
    expect(storage.getVisitorKey()).toBeNull()
  })

  it('gs.visitorId：只收小写 UUID v4', async () => {
    const storage = await load()
    mem.set('gs.visitorId', 'demo-xxx')
    expect(storage.getVisitorId()).toBeNull()
    const id = newId()
    storage.setVisitorId(id)
    expect(storage.getVisitorId()).toBe(id)
  })

  it('gs.registeredHint：仅收小写 UUID v4，clearIdentity 同步清除（code-v1.2-1 L-2）', async () => {
    const storage = await load()
    expect(storage.getRegisteredHint()).toBeNull()
    mem.set('gs.registeredHint', 'not-a-uuid')
    expect(storage.getRegisteredHint()).toBeNull()
    const id = newId()
    storage.setRegisteredHint(id)
    expect(storage.getRegisteredHint()).toBe(id)
    storage.clearIdentity()
    expect(storage.getRegisteredHint()).toBeNull()
  })

  it('gs.profile：合法往返', async () => {
    const storage = await load()
    expect(storage.getProfile()).toBeNull()
    storage.setProfile(GOOD)
    expect(JSON.parse(mem.get('gs.profile')!)).toEqual(GOOD)
    expect(storage.getProfile()).toEqual(GOOD)
  })

  it('gs.profile：代号两端空白被 trim，20 个码位恰好通过，21 个不通过（emoji 按码位计）', async () => {
    const storage = await load()
    mem.set('gs.profile', JSON.stringify({ ...GOOD, name: '  甲乙  ' }))
    expect(storage.getProfile()?.name).toBe('甲乙')
    mem.set('gs.profile', JSON.stringify({ ...GOOD, name: '一'.repeat(20) }))
    expect(storage.getProfile()).not.toBeNull()
    mem.set('gs.profile', JSON.stringify({ ...GOOD, name: '😀'.repeat(20) }))
    expect(storage.getProfile()).not.toBeNull()
    mem.set('gs.profile', JSON.stringify({ ...GOOD, name: '一'.repeat(21) }))
    expect(storage.getProfile()).toBeNull()
  })

  it('gs.profile：任一字段不合法 / 非 JSON / 非对象 → 视为没有', async () => {
    const storage = await load()
    const bad: unknown[] = [
      { ...GOOD, name: '' },
      { ...GOOD, name: '   ' },
      { ...GOOD, name: 7 },
      { ...GOOD, avatarSeed: 'ABCDEFGH' },
      { ...GOOD, avatarSeed: 'short' },
      { ...GOOD, avatarSeed: undefined },
      { ...GOOD, ageConfirmedAt: 'not-a-date' },
      { ...GOOD, ageConfirmedAt: 20261109 },
      { ...GOOD, ageConfirmedAt: undefined },
      { name: GOOD.name },
      [],
      'text',
      42,
      null,
    ]
    for (const value of bad) {
      mem.set('gs.profile', JSON.stringify(value))
      expect(storage.getProfile(), JSON.stringify(value)).toBeNull()
    }
    mem.set('gs.profile', '{broken')
    expect(storage.getProfile()).toBeNull()
  })

  it('gs.profile：多余字段不会被带回（只返回三个字段）', async () => {
    const storage = await load()
    mem.set('gs.profile', JSON.stringify({ ...GOOD, lat: 31.2, secret: 'x' }))
    expect(Object.keys(storage.getProfile()!).sort()).toEqual(['ageConfirmedAt', 'avatarSeed', 'name'])
  })

  it('存储抛错（隐私窗口）时读写静默：读为没有，写不抛', async () => {
    const storage = await load()
    throwing = true
    expect(storage.getVisitorKey()).toBeNull()
    expect(storage.getProfile()).toBeNull()
    expect(() => storage.setProfile(GOOD)).not.toThrow()
    expect(() => storage.setVisitorKey(newVisitorKey())).not.toThrow()
  })
})

describe('src/components/avatar.ts 头像几何', () => {
  it('同种子结果确定，且结果落在已定义的色调 / 构图 / 旋转集合里', async () => {
    const { avatarSpec, hashSeed, AVATAR_TONES, AVATAR_SHAPES } = await import('@/components/avatar')
    for (let i = 0; i < 300; i += 1) {
      const seed = newAvatarSeed()
      const a = avatarSpec(seed)
      expect(avatarSpec(seed)).toEqual(a)
      expect(hashSeed(seed)).toBe(hashSeed(seed))
      expect(AVATAR_TONES).toContain(a.tone)
      expect(AVATAR_SHAPES).toContain(a.shape)
      expect([0, 45, 90, 135, 180, 225, 270, 315, 60, 240]).toContain(a.rotate)
    }
  })

  it('任意字符串（含演示访客的非 8 位种子、空串、emoji）都能出图，不抛', async () => {
    const { avatarSpec } = await import('@/components/avatar')
    for (const seed of ['', 'demo-seed-with-a-very-long-suffix-0123456789', '😀😀', '中文种子']) {
      expect(() => avatarSpec(seed)).not.toThrow()
    }
  })

  it('1000 个随机种子能覆盖全部 6 个色调与 6 种构图（分布不塌缩）', async () => {
    const { avatarSpec, AVATAR_TONES, AVATAR_SHAPES } = await import('@/components/avatar')
    const tones = new Set<string>()
    const shapes = new Set<unknown>()
    for (let i = 0; i < 1000; i += 1) {
      const a = avatarSpec(newAvatarSeed())
      tones.add(a.tone)
      shapes.add(a.shape)
    }
    expect(tones.size).toBe(AVATAR_TONES.length)
    expect(shapes.size).toBe(AVATAR_SHAPES.length)
  })

  it('各构图只用自己的旋转表：叠影只取对角，半圆无 135/180/225，斜线类 4 档，四分无 315', async () => {
    const { avatarSpec, AVATAR_SHAPES } = await import('@/components/avatar')
    const seen = new Map<number, Set<number>>()
    for (let i = 0; i < 20000; i += 1) {
      const a = avatarSpec(newAvatarSeed())
      const idx = AVATAR_SHAPES.indexOf(a.shape)
      expect(idx).toBeGreaterThanOrEqual(0)
      if (!seen.has(idx)) seen.set(idx, new Set())
      seen.get(idx)!.add(a.rotate)
    }
    expect([...seen.get(0)!].sort((x, y) => x - y)).toEqual([45, 135, 225, 315])
    for (const bad of [135, 180, 225]) expect(seen.get(1)!.has(bad), `半圆 ${bad}`).toBe(false)
    expect([...seen.get(1)!].sort((x, y) => x - y)).toEqual([0, 45, 90, 270, 315])
    for (const i of [2, 3, 4]) expect([...seen.get(i)!].sort((x, y) => x - y)).toEqual([0, 60, 180, 240])
    expect(seen.get(5)!.has(315)).toBe(false)
    expect([...seen.get(5)!].sort((x, y) => x - y)).toEqual([0, 45, 90, 135, 180, 225, 270])
  })

  it('AVATAR_COMBINATIONS 与旋转表一致（6 色 × 28 档 = 168）', async () => {
    const { AVATAR_COMBINATIONS } = await import('@/components/avatar')
    expect(AVATAR_COMBINATIONS).toBe(168)
  })
})

describe('logoutCurrentIdentity 异常兜底（code-v1.2-2 H-3）', () => {
  it('api 模式 logoutApiSession 抛错时仍必清 gs.* 且不向外抛出异常', async () => {
    const storeMap = new Map<string, string>()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => storeMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storeMap.set(k, v)
        },
        removeItem: (k: string) => {
          storeMap.delete(k)
        },
      },
    })
    vi.resetModules()
    vi.doMock('@/app/dataMode', () => ({
      getDataMode: () => 'api',
      logoutApiSession: async () => {
        throw new Error('network boom')
      },
      emitLocalWrite: () => undefined,
    }))
    try {
      const { storage } = await import('@/app/storage')
      const { logoutCurrentIdentity } = await import('@/app/shell/identity')
      const id = newId()
      storage.setVisitorId(id)
      storage.setVisitorKey(newVisitorKey())
      storage.setProfile({
        name: '测试用户',
        avatarSeed: 'ab12cd34',
        ageConfirmedAt: '2026-11-27T00:00:00.000Z',
      })
      storage.setRegisteredHint(id)

      await expect(logoutCurrentIdentity()).resolves.toBeUndefined()
      expect(storage.getVisitorId()).toBeNull()
      expect(storage.getVisitorKey()).toBeNull()
      expect(storage.getProfile()).toBeNull()
      expect(storage.getRegisteredHint()).toBeNull()
    } finally {
      vi.doUnmock('@/app/dataMode')
      vi.resetModules()
    }
  })
})
