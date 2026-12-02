/**
 * V1.2-2 S2（撤回举手 / 退出接头释放名额）与 S3（发起人续时限 1 次）内存契约单测。
 */
import { describe, expect, it } from 'vitest'

import { createLocalApi } from '@/data/api'
import { DataError, SIGNAL_EXTEND_MINUTES } from '@/data'
import { createRegisteredMemoryStore } from '../support/auth-helper'

const BASE_ORIGIN = { lat: 31.2304, lng: 121.4737 }

async function catchReason(p: Promise<unknown>): Promise<{ code?: string; reason: string }> {
  try {
    await p
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    return err as DataError
  }
  throw new Error('预期 reject DataError')
}

describe('V1.2-2 S2/S3 内存契约（store.ts）', () => {
  it('S2 withdrawResponse：撤回 pending 回应、幂等，已 accepted 拒 409', async () => {
    const nowMs = Date.UTC(2026, 10, 27, 2, 0, 0)
    const api = createLocalApi(createRegisteredMemoryStore({ now: () => nowMs }))
    const owner = await api.ensureVisitor({ ageConfirmedAt: new Date(nowMs).toISOString() })
    const guest = await api.ensureVisitor({ ageConfirmedAt: new Date(nowMs).toISOString() })

    const sig = await api.emitSignal(owner.id, {
      slice: 'coffee',
      lat: BASE_ORIGIN.lat,
      lng: BASE_ORIGIN.lng,
      placeLabel: '静安寺咖啡店',
      note: '来一杯',
      need: 1,
      ttlMinutes: 60,
    })

    const resp = await api.respond(guest.id, sig.id)
    expect(resp.status).toBe('pending')
    expect((await api.getSignal(guest.id, sig.id))?.myResponse).toBe('pending')

    await api.withdrawResponse(guest.id, sig.id)
    expect((await api.getSignal(guest.id, sig.id))?.myResponse).toBeNull()
    expect((await api.listResponses(owner.id, sig.id)).length).toBe(0)
    // 幂等重复撤回
    await expect(api.withdrawResponse(guest.id, sig.id)).resolves.toBeUndefined()

    // 重新举手并同意后，不允许直接撤回
    const resp2 = await api.respond(guest.id, sig.id)
    await api.accept(owner.id, resp2.id)
    const err = await catchReason(api.withdrawResponse(guest.id, sig.id))
    expect(err.code).toBe('conflict')
  })

  it('S2 leaveMeetRoom：退出释放名额，发起人或已结束信号禁止退出', async () => {
    let nowMs = Date.UTC(2026, 10, 27, 2, 0, 0)
    const api = createLocalApi(createRegisteredMemoryStore({ now: () => nowMs }))
    const owner = await api.ensureVisitor({ ageConfirmedAt: new Date(nowMs).toISOString() })
    const g1 = await api.ensureVisitor({ ageConfirmedAt: new Date(nowMs).toISOString() })
    const g2 = await api.ensureVisitor({ ageConfirmedAt: new Date(nowMs).toISOString() })

    const sig = await api.emitSignal(owner.id, {
      slice: 'badminton',
      lat: BASE_ORIGIN.lat,
      lng: BASE_ORIGIN.lng,
      placeLabel: '羽毛球馆',
      note: '双打缺1',
      need: 1,
      ttlMinutes: 60,
    })

    const r1 = await api.respond(g1.id, sig.id)
    const room = await api.accept(owner.id, r1.id)
    expect((await api.getSignal(owner.id, sig.id))?.remaining).toBe(0)

    const ownerErr = await catchReason(api.leaveMeetRoom(owner.id, room.id))
    expect(ownerErr.code).toBe('forbidden')

    await api.leaveMeetRoom(g1.id, room.id)
    expect(await api.getMeetRoomById(g1.id, room.id)).toBeNull()
    expect((await api.getSignal(owner.id, sig.id))?.remaining).toBe(1)

    const r2 = await api.respond(g2.id, sig.id)
    const room2 = await api.accept(owner.id, r2.id)
    nowMs += 61 * 60_000
    const expErr = await catchReason(api.leaveMeetRoom(g2.id, room2.id))
    expect(expErr.code).toBe('conflict')
  })

  it('S3 extendSignal：发起人续时 +30 分钟（限 1 次），非发起人/已结束/非法时长拒绝', async () => {
    const nowMs = Date.UTC(2026, 10, 27, 2, 0, 0)
    const api = createLocalApi(createRegisteredMemoryStore({ now: () => nowMs }))
    const owner = await api.ensureVisitor({ ageConfirmedAt: new Date(nowMs).toISOString() })
    const other = await api.ensureVisitor({ ageConfirmedAt: new Date(nowMs).toISOString() })

    const sig = await api.emitSignal(owner.id, {
      slice: 'meal',
      lat: BASE_ORIGIN.lat,
      lng: BASE_ORIGIN.lng,
      placeLabel: '楼下小馆',
      note: '晚饭拼桌',
      need: 2,
      ttlMinutes: 30,
    })

    const badMinutes = await catchReason(api.extendSignal(owner.id, sig.id, 60 as 30))
    expect(badMinutes.code).toBe('invalid_input')

    const forbidden = await catchReason(api.extendSignal(other.id, sig.id))
    expect(forbidden.code).toBe('forbidden')

    const extended = await api.extendSignal(owner.id, sig.id)
    expect(extended.extended).toBe(true)
    expect(Date.parse(extended.expiresAt) - Date.parse(sig.expiresAt)).toBe(SIGNAL_EXTEND_MINUTES * 60_000)

    const second = await catchReason(api.extendSignal(owner.id, sig.id))
    expect(second.code).toBe('conflict')

    await api.collapseSignal(owner.id, sig.id)
    const collapsedErr = await catchReason(api.extendSignal(owner.id, sig.id))
    expect(collapsedErr.code).toBe('conflict')
  })
})
