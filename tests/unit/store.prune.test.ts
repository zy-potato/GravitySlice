/**
 * prune 契约测试（docs/DATA.md §7.4，内存实现专属）。
 *
 * store 不暴露内部表，连带删除用「同 id 重建后观察行为」间接验证：
 * - Response / MeetRoom：重建同 id 信号后 listResponses 为空、getMeetRoom 为 null；
 * - MeetMessage：旧房间 id 已不可读；
 * - Report：重建同 id 信号后再凑举报人，旧举报若残留会提前触发 3 人下架；
 * - Block：重建同 id 访客后双方互相可见。
 */
import { describe, expect, it } from 'vitest'

import { DataError, createMemoryStore, type EmitSignalInput } from '@/data/store'
import { createRegisteredMemoryStore } from '../support/auth-helper'

const T0 = Date.UTC(2026, 10, 7, 4, 0, 0)
const ORIGIN = { lat: 31.2304, lng: 121.4737 }

function setup() {
  const store = createRegisteredMemoryStore({ now: () => T0 })
  // V1.3-3：prune 不删正式账号，游客又不能写；会被 prune 的参与者用演示访客（演示伙伴同样以演示身份写入），观察者是正式账号
  for (const id of ['owner', 'r1', 'r2', 'r3']) recreate(store, id)
  store.ensureVisitor({ id: 'viewer', name: '访客viewer', ageConfirmedAt: new Date(T0).toISOString() })
  const input: EmitSignalInput = {
    slice: 'coffee',
    lat: ORIGIN.lat,
    lng: ORIGIN.lng,
    placeLabel: '楼下咖啡店',
    note: '来一杯',
    need: 2,
    ttlMinutes: 60,
  }
  const signal = store.emitSignal('owner', input)
  return { store, signal, input }
}

/** 以演示身份（重）建一位参与者：prune 后「同 id 重建」也走这里 */
function recreate(store: ReturnType<typeof createMemoryStore>, id: string, name = `访客${id}`) {
  store.seed({ visitors: [{ id, name, isDemo: true, ageConfirmedAt: new Date(T0).toISOString() }] })
}

/** 用 seed 以同一 id 重建信号（seed 允许显式 id） */
function reseed(store: ReturnType<typeof createMemoryStore>, id: string, visitorId = 'owner') {
  store.seed({
    signals: [
      {
        id,
        visitorId,
        slice: 'coffee',
        lat: ORIGIN.lat,
        lng: ORIGIN.lng,
        placeLabel: '楼下咖啡店',
        note: '重建',
        need: 2,
        ttlMinutes: 60,
      },
    ],
  })
}

describe('§7.4 prune', () => {
  it('删除信号连带删除其 Response / MeetRoom / MeetMessage / Report', () => {
    const { store, signal } = setup()
    const resp = store.respond('r1', signal.id)
    store.respond('r2', signal.id)
    const room = store.accept('owner', resp.id)
    store.sendMeetMessage('r1', room.id, '我到了')
    store.report('r2', { targetType: 'signal', targetId: signal.id, reason: 'x' })
    store.report('r3', { targetType: 'signal', targetId: signal.id, reason: 'x' })

    store.prune({ signalIds: [signal.id] })

    expect(store.getSignal('viewer', signal.id)).toBeNull()
    expect(store.getSignal('owner', signal.id)).toBeNull()
    expect(store.listMySignals('owner')).toEqual([])
    expect(() => store.listMeetMessages('r1', room.id)).toThrow(DataError)

    // 同 id 重建：旧回应、旧房间、旧举报都不应残留
    reseed(store, signal.id)
    expect(store.listResponses('owner', signal.id)).toEqual([])
    expect(store.getMeetRoom('owner', signal.id)).toBeNull()
    expect(store.getMeetRoom('r1', signal.id)).toBeNull()
    expect(store.getSignal('viewer', signal.id)?.responseCount).toBe(0)
    // 旧的 r2、r3 举报若残留，这一次 r1 举报会凑满 3 人触发 removed
    store.report('r1', { targetType: 'signal', targetId: signal.id, reason: 'x' })
    expect(store.getSignal('owner', signal.id)?.status).toBe('active')
  })

  it('删除访客连带删除其 Report 与它发起的 Block；真实访客发起的拉黑保留（DATA §25.1 修 L-2）；其信号不受影响', () => {
    const { store, signal } = setup()
    store.seed({ visitors: [{ id: 'demoViewer', isDemo: true, ageConfirmedAt: new Date(T0).toISOString() }] })
    store.block('viewer', 'owner') // 真实访客拉黑被清的访客
    store.block('demoViewer', 'owner') // 演示访客拉黑被清的访客
    store.block('owner', 'r2') // 被清访客自己发起的
    const oldReport = store.report('r1', { targetType: 'visitor', targetId: 'owner', reason: 'x' })
    expect(store.getNearbySignals('viewer', { slice: 'coffee', origin: ORIGIN, radiusMeters: 500 })).toEqual([])

    store.prune({ visitorIds: ['owner'] })
    expect(store.getVisitor('owner')).toBeNull()
    expect(() => store.report('r1', { targetType: 'visitor', targetId: 'owner', reason: 'x' })).toThrow(DataError)

    // 同 id 重建访客与信号：真实访客的拉黑仍然生效，演示访客的拉黑已清、旧举报已删除（重复举报得到新记录）
    recreate(store, 'owner', '新的发起人')
    reseed(store, signal.id)
    const nearby = (viewer: string) =>
      store.getNearbySignals(viewer, { slice: 'coffee', origin: ORIGIN, radiusMeters: 500 }).map((s) => s.id)
    expect(nearby('viewer')).toEqual([])
    expect(nearby('demoViewer')).toEqual([signal.id])
    expect(nearby('r2')).toEqual([signal.id]) // owner 发起的拉黑已随它清掉
    const newReport = store.report('r1', { targetType: 'visitor', targetId: 'owner', reason: 'x' })
    expect(newReport.id).not.toBe(oldReport.id)
  })

  it('只删指定 id：其他信号、访客、拉黑、举报保持不变', () => {
    const { store, signal } = setup()
    store.ensureVisitor({ id: 'other', name: '其他人', ageConfirmedAt: new Date(T0).toISOString() })
    const other = store.emitSignal('other', {
      slice: 'coffee',
      lat: ORIGIN.lat + 0.002,
      lng: ORIGIN.lng,
      placeLabel: '书店',
      note: '',
      need: 1,
      ttlMinutes: 30,
    })
    store.block('r1', 'r2')
    const keep = store.report('r3', { targetType: 'signal', targetId: other.id, reason: 'x' })

    store.prune({ signalIds: [signal.id] })

    expect(store.getSignal('viewer', other.id)).not.toBeNull()
    expect(store.getVisitor('owner')).not.toBeNull()
    expect(store.block('r1', 'r2').blockerId).toBe('r1')
    expect(store.report('r3', { targetType: 'signal', targetId: other.id, reason: 'x' }).id).toBe(keep.id)
  })

  it('不存在的 id 静默忽略；重复调用幂等；空参数是空操作', () => {
    const { store, signal } = setup()
    expect(() => store.prune({ signalIds: ['nope'], visitorIds: ['nobody'] })).not.toThrow()
    expect(() => store.prune({})).not.toThrow()
    expect(store.getSignal('viewer', signal.id)).not.toBeNull()

    store.prune({ signalIds: [signal.id], visitorIds: ['r3'] })
    const afterOnce = {
      signal: store.getSignal('viewer', signal.id),
      r3: store.getVisitor('r3'),
      owner: store.getVisitor('owner'),
      nearby: store.getNearbySignals('viewer', { slice: 'coffee', origin: ORIGIN, radiusMeters: 5000 }),
    }
    store.prune({ signalIds: [signal.id], visitorIds: ['r3'] })
    expect({
      signal: store.getSignal('viewer', signal.id),
      r3: store.getVisitor('r3'),
      owner: store.getVisitor('owner'),
      nearby: store.getNearbySignals('viewer', { slice: 'coffee', origin: ORIGIN, radiusMeters: 5000 }),
    }).toEqual(afterOnce)
    expect(afterOnce.signal).toBeNull()
    expect(afterOnce.r3).toBeNull()
    expect(afterOnce.owner).not.toBeNull()
  })

  it('删除后发起人可重新发信号（一人一信号不受已删除信号影响）', () => {
    const { store, signal, input } = setup()
    store.prune({ signalIds: [signal.id] })
    const next = store.emitSignal('owner', input)
    expect(next.status).toBe('active')
    expect(store.listMySignals('owner').map((s) => s.id)).toEqual([next.id])
  })
})

describe('§14.4 prune visitorIds 连带清理回应者数据', () => {
  it('删除回应者连带删除其 Response、MeetRoom、MeetMessage 与其提交的 Report；responseCount 减少', () => {
    const { store, signal } = setup()
    const r1 = store.respond('r1', signal.id)
    store.respond('r2', signal.id)
    const room = store.accept('owner', r1.id)
    store.sendMeetMessage('r1', room.id, '我到了')
    store.report('r1', { targetType: 'signal', targetId: signal.id, reason: 'x' })
    store.report('r2', { targetType: 'signal', targetId: signal.id, reason: 'x' })
    expect(store.getSignal('viewer', signal.id)?.responseCount).toBe(2)

    store.prune({ visitorIds: ['r1'] })

    // 信号本身与其他回应者不受影响
    expect(store.getSignal('owner', signal.id)).not.toBeNull()
    expect(store.getSignal('viewer', signal.id)?.responseCount).toBe(1)
    expect(store.listResponses('owner', signal.id).map((r) => r.responder.id)).toEqual(['r2'])
    // 房间与消息消失
    expect(store.getMeetRoom('owner', signal.id)).toBeNull()
    expect(() => store.listMeetMessages('owner', room.id)).toThrow(DataError)
    // r1 的举报已清：r1 重建后再举报得到新记录，且 r2、r3 + 新 r1 才凑满 3 人
    recreate(store, 'r1', '重建的 r1')
    store.report('r3', { targetType: 'signal', targetId: signal.id, reason: 'x' })
    expect(store.getSignal('owner', signal.id)?.status).toBe('active') // 若 r1 旧举报残留，此时已是 3 人下架
    store.report('r1', { targetType: 'signal', targetId: signal.id, reason: 'x' })
    expect(store.getSignal('owner', signal.id)?.status).toBe('removed')
  })

  it('被清理访客的回应记录也消失：重建同 id 后可重新举手得到全新记录', () => {
    const { store, signal } = setup()
    const old = store.respond('r1', signal.id)
    store.prune({ visitorIds: ['r1'] })
    recreate(store, 'r1', '重建的 r1')
    expect(store.getSignal('r1', signal.id)?.myResponse).toBeNull()
    const fresh = store.respond('r1', signal.id)
    expect(fresh.id).not.toBe(old.id)
    expect(fresh.status).toBe('pending')
  })

  it('幂等：重复 prune 同一批访客不报错、结果不变', () => {
    const { store, signal } = setup()
    const resp = store.respond('r1', signal.id)
    store.accept('owner', resp.id)
    store.respond('r2', signal.id)
    store.prune({ visitorIds: ['r1'] })
    const once = JSON.stringify({
      list: store.listResponses('owner', signal.id),
      room: store.getMeetRoom('owner', signal.id),
      count: store.getSignal('owner', signal.id)?.responseCount,
    })
    expect(() => store.prune({ visitorIds: ['r1'] })).not.toThrow()
    const twice = JSON.stringify({
      list: store.listResponses('owner', signal.id),
      room: store.getMeetRoom('owner', signal.id),
      count: store.getSignal('owner', signal.id)?.responseCount,
    })
    expect(twice).toBe(once)
  })
})

describe('prune 访客：搭子关系与意愿连带删除（DATA §18.2 清理联动）', () => {
  function buddyPair() {
    const { store, signal } = setup()
    const room = store.accept('owner', store.respond('r1', signal.id).id)
    store.sendMeetMessage('owner', room.id, '到了')
    store.sendMeetMessage('r1', room.id, '好')
    return { store, room }
  }

  it('prune 其中一方：搭子关系消失；同 id 重建后双方意愿都不残留', () => {
    const { store, room } = buddyPair()
    store.wishBuddy('owner', room.id)
    store.wishBuddy('r1', room.id)
    expect(store.listBuddies('owner')).toHaveLength(1)
    store.prune({ visitorIds: ['r1'] })
    expect(store.listBuddies('owner')).toEqual([])
    recreate(store, 'r1', '访客r1')
    expect(store.listBuddies('owner')).toEqual([])
    expect(store.listBuddies('r1')).toEqual([])
  })

  it('prune 单方意愿的对方：重建后另一方点一次不会直接成为搭子（意愿没有悬空残留）', () => {
    const { store, room } = buddyPair()
    store.wishBuddy('r1', room.id) // r1 的意愿
    store.prune({ visitorIds: ['r1'] })
    recreate(store, 'r1', '访客r1')
    const signal2 = store.emitSignal('owner', { slice: 'meal', lat: ORIGIN.lat, lng: ORIGIN.lng, placeLabel: '楼下', note: '', need: 1, ttlMinutes: 60 })
    const room2 = store.accept('owner', store.respond('r1', signal2.id).id)
    store.sendMeetMessage('owner', room2.id, '嗨')
    store.sendMeetMessage('r1', room2.id, '嗨')
    expect(store.wishBuddy('owner', room2.id)).toEqual({ wished: true, isBuddy: false })
  })
})
