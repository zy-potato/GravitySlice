/**
 * M3-3 内存实现专属（DATA §16.2）：isDemo 只有 seed 能设；MeetRoomView.isDemo 两种来源。
 * 人满规则的契约用例在 tests/support/contract-suite.ts「15. 人满规则与演示标记」。
 */
import { describe, expect, it } from 'vitest'

import { createRegisteredMemoryStore } from '../support/auth-helper'

const BASE = { lat: 31.2304, lng: 121.4737 }
const T0 = Date.UTC(2026, 10, 12, 4, 0, 0)
const CONFIRMED = new Date(T0).toISOString()

function setup() {
  const store = createRegisteredMemoryStore({ now: () => T0 })
  const emit = (visitorId: string, isDemo?: boolean) =>
    store.seed({
      signals: [
        { visitorId, slice: 'coffee', lat: BASE.lat, lng: BASE.lng, placeLabel: '楼下', note: '', need: 2, ttlMinutes: 120, isDemo },
      ],
    }).signals[0]!
  return { store, emit }
}

describe('Visitor.isDemo（DATA §16.2）', () => {
  it('seed 可设为 true，缺省为 false', () => {
    const { store } = setup()
    const [d, r] = store.seed({
      visitors: [
        { id: 'demo-1', isDemo: true },
        { id: 'real-1' },
      ],
    }).visitors
    expect(d?.isDemo).toBe(true)
    expect(r?.isDemo).toBe(false)
  })

  it('ensureVisitor 即使运行时多传 isDemo 也忽略（新建与幂等都不生效）', () => {
    const { store } = setup()
    const input = { id: 'sneaky', isDemo: true } as unknown as Parameters<typeof store.ensureVisitor>[0]
    expect(store.ensureVisitor(input).isDemo).toBe(false)
    expect(store.ensureVisitor(input).isDemo).toBe(false)
    expect(store.getVisitor('sneaky')?.isDemo).toBe(false)
    // 已是演示访客时，公开入口也不能改回或改走
    store.seed({ visitors: [{ id: 'demo-2', isDemo: true }] })
    expect(store.ensureVisitor({ id: 'demo-2' }).isDemo).toBe(true)
  })

  it('updateVisitorName 不改变 isDemo', () => {
    const { store } = setup()
    store.ensureVisitor({ id: 'a', ageConfirmedAt: CONFIRMED })
    expect(store.updateVisitorName('a', '新代号').isDemo).toBe(false)
  })

  it('信号视图与回应视图里的访客 isDemo 与 Visitor 一致', () => {
    const { store, emit } = setup()
    store.seed({ visitors: [{ id: 'demo-o', isDemo: true, ageConfirmedAt: CONFIRMED }] })
    store.ensureVisitor({ id: 'me', ageConfirmedAt: CONFIRMED })
    const s = emit('demo-o', true)
    expect(store.getSignal('me', s.id)?.initiator.isDemo).toBe(true)
    store.respond('me', s.id)
    expect(store.listResponses('demo-o', s.id)[0]?.responder.isDemo).toBe(false)
  })
})

describe('MeetRoomView.isDemo：演示信号 或 对方是演示访客（DATA §16.2）', () => {
  function room(opts: { signalDemo: boolean; ownerDemo: boolean; responderDemo: boolean }) {
    const { store, emit } = setup()
    store.seed({
      visitors: [
        { id: 'owner', isDemo: opts.ownerDemo, ageConfirmedAt: CONFIRMED },
        { id: 'resp', isDemo: opts.responderDemo, ageConfirmedAt: CONFIRMED },
      ],
    })
    const s = emit('owner', opts.signalDemo)
    const r = store.accept('owner', store.respond('resp', s.id).id)
    return { store, roomId: r.id }
  }

  it('全真实：false（双方视角、列表一致）', () => {
    const { store, roomId } = room({ signalDemo: false, ownerDemo: false, responderDemo: false })
    for (const who of ['owner', 'resp']) {
      expect(store.getMeetRoomById(who, roomId)?.isDemo).toBe(false)
      expect(store.listMyMeetRooms(who)[0]?.isDemo).toBe(false)
    }
  })

  it('来源一：信号是演示信号（对方是真实访客）→ true', () => {
    const { store, roomId } = room({ signalDemo: true, ownerDemo: false, responderDemo: false })
    expect(store.getMeetRoomById('owner', roomId)?.isDemo).toBe(true)
    expect(store.getMeetRoomById('resp', roomId)?.isDemo).toBe(true)
  })

  it('来源二：信号非演示、对方是演示访客 → true，且 peer.isDemo 与之对应', () => {
    const { store, roomId } = room({ signalDemo: false, ownerDemo: false, responderDemo: true })
    const mine = store.getMeetRoomById('owner', roomId)
    expect(mine?.isDemo).toBe(true)
    expect(mine?.peer.isDemo).toBe(true)
    expect(store.listMyMeetRooms('owner')[0]?.isDemo).toBe(true)
  })

  it('演示发起人 + 真实访客、信号非演示：真实访客一侧看到对方是演示 → true', () => {
    const { store, roomId } = room({ signalDemo: false, ownerDemo: true, responderDemo: false })
    const mine = store.getMeetRoomById('resp', roomId)
    expect(mine?.peer.isDemo).toBe(true)
    expect(mine?.isDemo).toBe(true)
  })
})
