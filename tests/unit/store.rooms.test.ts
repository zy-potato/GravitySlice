/**
 * M3-2 接头房间视图契约（DATA §15.1、§15.2）：getMeetRoomById / listMyMeetRooms / lastMessage / 只读 / 错误码 / 无坐标。
 * 仅内存实现；站点实现 M3-4 前不适用（站点适配器的行为见 site.api.test.ts「M3-2」小节）。
 */
import { describe, expect, it } from 'vitest'

import { DataError, type DataStore, type MeetRoomView } from '@/data/store'
import { createRegisteredMemoryStore } from '../support/auth-helper'

const BASE = { lat: 31.2304, lng: 121.4737 }
const T0 = Date.UTC(2026, 10, 12, 4, 0, 0)
const HOUR = 60 * 60 * 1000

function setup() {
  let t = T0
  const store = createRegisteredMemoryStore({ now: () => t })
  const advance = (ms: number) => {
    t += ms
  }
  const v = (id: string, name = `访客${id}`) => store.ensureVisitor({ id, name, ageConfirmedAt: new Date(T0).toISOString() })
  const emit = (visitorId: string, extra: Partial<Parameters<DataStore['emitSignal']>[1]> = {}) =>
    store.emitSignal(visitorId, {
      slice: 'coffee', lat: BASE.lat, lng: BASE.lng, placeLabel: '楼下咖啡机', note: '', need: 3, ttlMinutes: 120, ...extra,
    })
  /** alice 发信号，bob 举手，alice 同意 → 房间 */
  const room = (aliceId = 'alice', bobId = 'bob', extra: Partial<Parameters<DataStore['emitSignal']>[1]> = {}) => {
    const signal = emit(aliceId, extra)
    const r = store.accept(aliceId, store.respond(bobId, signal.id).id)
    return { signal, room: r }
  }
  return { store, advance, v, emit, room, now: () => t }
}

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (e) {
    expect(e).toBeInstanceOf(DataError)
    return (e as DataError).code
  }
  throw new Error('预期抛出 DataError')
}

function reasonOf(fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (e) {
    expect(e).toBeInstanceOf(DataError)
    return (e as DataError).reason
  }
  throw new Error('预期抛出 DataError')
}

const COORD_KEYS = ['lat', 'lng', 'latGrid', 'lngGrid', 'latitude', 'longitude', 'coordinate', 'coordinates', 'origin']

function collectKeys(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) value.forEach((x) => collectKeys(x, out))
  else if (value && typeof value === 'object') {
    for (const [k, x] of Object.entries(value)) {
      out.add(k)
      collectKeys(x, out)
    }
  }
  return out
}

describe('getMeetRoomById（DATA §15.2）', () => {
  it('双方视角：role 与 peer 各自正确，peer 是对方而非本人', () => {
    const { store, v, room } = setup()
    const alice = v('alice', '阿丽')
    const bob = v('bob', '阿波')
    const { signal, room: r } = room()
    const a = store.getMeetRoomById(alice.id, r.id)
    const b = store.getMeetRoomById(bob.id, r.id)
    expect(a).toMatchObject({ id: r.id, signalId: signal.id, role: 'initiator', slice: 'coffee', placeLabel: '楼下咖啡机', isDemo: false })
    expect(b).toMatchObject({ id: r.id, signalId: signal.id, role: 'responder' })
    expect(a?.peer.id).toBe(bob.id)
    expect(a?.peer.name).toBe('阿波')
    expect(b?.peer.id).toBe(alice.id)
    expect(b?.peer.name).toBe('阿丽')
    expect(a?.signalStatus).toBe('active')
    expect(a?.createdAt).toBe(r.createdAt)
  })

  it('第三人与不存在的房间都返回 null（不区分原因），也不抛错', () => {
    const { store, v, room } = setup()
    v('alice'); v('bob')
    const carol = v('carol')
    const { room: r } = room()
    expect(store.getMeetRoomById(carol.id, r.id)).toBeNull()
    expect(store.getMeetRoomById('alice', 'no-such-room')).toBeNull()
    // 查看者本人不存在也是 null
    expect(store.getMeetRoomById('ghost', r.id)).toBeNull()
  })

  it('拉黑后（任一方向）双方都拿到 null', () => {
    const { store, v, room } = setup()
    v('alice'); v('bob')
    const { room: r } = room()
    expect(store.getMeetRoomById('alice', r.id)).not.toBeNull()
    store.block('bob', 'alice')
    expect(store.getMeetRoomById('alice', r.id)).toBeNull()
    expect(store.getMeetRoomById('bob', r.id)).toBeNull()
  })

  it('没有消息：lastMessage 为 null，lastActivityAt 为房间 createdAt；有消息后跟随最后一条', () => {
    const { store, v, room, advance } = setup()
    v('alice'); v('bob')
    const { room: r } = room()
    const empty = store.getMeetRoomById('alice', r.id)
    expect(empty?.lastMessage).toBeNull()
    expect(empty?.lastActivityAt).toBe(r.createdAt)
    advance(1000)
    store.sendMeetMessage('bob', r.id, '我到了')
    advance(1000)
    const m2 = store.sendMeetMessage('alice', r.id, '看到你了')
    const view = store.getMeetRoomById('bob', r.id)
    expect(view?.lastMessage).toEqual({ senderId: 'alice', text: '看到你了', createdAt: m2.createdAt })
    expect(view?.lastActivityAt).toBe(m2.createdAt)
    expect(Object.keys(view?.lastMessage ?? {}).sort()).toEqual(['createdAt', 'senderId', 'text'])
  })

  it('同一时刻写入的两条消息：lastMessage 取后写入的', () => {
    const { store, v, room } = setup()
    v('alice'); v('bob')
    const { room: r } = room()
    store.sendMeetMessage('bob', r.id, '先发')
    store.sendMeetMessage('alice', r.id, '后发')
    expect(store.getMeetRoomById('bob', r.id)?.lastMessage?.text).toBe('后发')
  })

  it('只读：active 时 readOnlyAt 为 null；collapse 后 readOnlyAt = endedAt + 2h，2 小时后 readOnly', () => {
    const { store, v, room, advance, now } = setup()
    v('alice'); v('bob')
    const { signal, room: r } = room()
    expect(store.getMeetRoomById('alice', r.id)).toMatchObject({ readOnly: false, readOnlyAt: null })
    advance(10 * 60 * 1000)
    store.collapseSignal('alice', signal.id)
    const endedAt = now()
    let view = store.getMeetRoomById('bob', r.id)
    expect(view?.signalStatus).toBe('collapsed')
    expect(view?.readOnlyAt).toBe(new Date(endedAt + 2 * HOUR).toISOString())
    expect(view?.readOnly).toBe(false)
    advance(2 * HOUR - 1000)
    expect(store.getMeetRoomById('bob', r.id)?.readOnly).toBe(false)
    advance(2000)
    view = store.getMeetRoomById('bob', r.id)
    expect(view?.readOnly).toBe(true)
    expect(view?.readOnlyAt).toBe(new Date(endedAt + 2 * HOUR).toISOString())
  })

  it('信号自然过期后房间仍在，进入只读倒计时', () => {
    const { store, v, room, advance } = setup()
    v('alice'); v('bob')
    const { room: r } = room('alice', 'bob', { ttlMinutes: 15 })
    advance(16 * 60 * 1000)
    const view = store.getMeetRoomById('alice', r.id)
    expect(view?.signalStatus).toBe('expired')
    expect(view?.readOnly).toBe(false)
    expect(view?.readOnlyAt).not.toBeNull()
    advance(2 * HOUR)
    expect(store.getMeetRoomById('alice', r.id)?.readOnly).toBe(true)
  })

  it('信号被举报下架（removed）后房间仍在', () => {
    const { store, v, room } = setup()
    v('alice'); v('bob'); v('r1'); v('r2'); v('r3')
    const { signal, room: r } = room()
    for (const id of ['r1', 'r2', 'r3']) store.report(id, { targetType: 'signal', targetId: signal.id, reason: '垃圾广告' })
    const view = store.getMeetRoomById('bob', r.id)
    expect(view?.signalStatus).toBe('removed')
    expect(view?.readOnlyAt).not.toBeNull()
    expect(store.listMyMeetRooms('bob').map((x) => x.id)).toEqual([r.id])
  })

  it('演示信号产生的房间 isDemo 为 true', () => {
    const { store, v, now } = setup()
    v('alice'); v('bob')
    store.seed({ signals: [{ id: 'demo-1', visitorId: 'alice', slice: 'coffee', lat: BASE.lat, lng: BASE.lng, placeLabel: '演示地标', note: '', need: 1, ttlMinutes: 120, isDemo: true }] })
    const r = store.accept('alice', store.respond('bob', 'demo-1').id)
    expect(store.getMeetRoomById('bob', r.id)?.isDemo).toBe(true)
    expect(now()).toBe(T0)
  })
})

describe('listMyMeetRooms（DATA §15.2）', () => {
  it('访客不存在 → 抛错（reason 非空中文）', () => {
    const { store } = setup()
    expect(() => store.listMyMeetRooms('ghost')).toThrow(DataError)
    try {
      store.listMyMeetRooms('ghost')
    } catch (e) {
      expect((e as DataError).reason).toBe('访客不存在')
    }
  })

  it('没有房间 → 空数组', () => {
    const { store, v } = setup()
    v('alice')
    expect(store.listMyMeetRooms('alice')).toEqual([])
  })

  it('发起人与回应者两种身份的房间都列出，第三人看不到；按 lastActivityAt 降序', () => {
    const { store, v, room, advance } = setup()
    v('alice'); v('bob'); v('carol'); v('dave')
    const r1 = room('alice', 'bob', { slice: 'coffee' }).room // alice 发起
    advance(1000)
    const r2 = room('carol', 'alice', { slice: 'meal' }).room // alice 回应
    advance(1000)
    const r3 = room('alice', 'dave', { slice: 'gaming' }).room
    expect(store.listMyMeetRooms('alice').map((x) => x.id)).toEqual([r3.id, r2.id, r1.id])
    expect(store.listMyMeetRooms('alice').map((x) => x.role)).toEqual(['initiator', 'responder', 'initiator'])
    expect(store.listMyMeetRooms('bob').map((x) => x.id)).toEqual([r1.id])
    expect(store.listMyMeetRooms('carol').map((x) => x.id)).toEqual([r2.id])
    // 新消息把老房间顶到最前
    advance(1000)
    store.sendMeetMessage('bob', r1.id, '在吗')
    expect(store.listMyMeetRooms('alice').map((x) => x.id)).toEqual([r1.id, r3.id, r2.id])
    expect(store.listMyMeetRooms('alice')[0]?.lastMessage?.text).toBe('在吗')
  })

  it('含只读房间（信号结束超过 2 小时仍列出）', () => {
    const { store, v, room, advance } = setup()
    v('alice'); v('bob')
    const { signal, room: r } = room()
    store.collapseSignal('alice', signal.id)
    advance(3 * HOUR)
    const list = store.listMyMeetRooms('alice')
    expect(list.map((x) => x.id)).toEqual([r.id])
    expect(list[0]?.readOnly).toBe(true)
  })

  it('排除拉黑关系的房间，其余房间不受影响', () => {
    const { store, v, room } = setup()
    v('alice'); v('bob'); v('carol')
    const r1 = room('alice', 'bob').room
    const r2 = room('alice', 'carol', { slice: 'meal' }).room
    store.block('alice', 'bob')
    expect(store.listMyMeetRooms('alice').map((x) => x.id)).toEqual([r2.id])
    expect(store.listMyMeetRooms('bob')).toEqual([])
    expect(store.getMeetRoomById('alice', r1.id)).toBeNull()
  })

  it('返回值是副本：改动返回数组不影响下次读取', () => {
    const { store, v, room } = setup()
    v('alice'); v('bob')
    room()
    const list = store.listMyMeetRooms('alice')
    list.length = 0
    expect(store.listMyMeetRooms('alice')).toHaveLength(1)
  })
})

describe('listMeetMessages 排序与房间错误码（DATA §15.2）', () => {
  it('按 createdAt 升序，同刻保持写入先后', () => {
    const { store, v, room, advance } = setup()
    v('alice'); v('bob')
    const { room: r } = room()
    store.sendMeetMessage('bob', r.id, '1')
    store.sendMeetMessage('alice', r.id, '2') // 同一时刻
    advance(500)
    store.sendMeetMessage('bob', r.id, '3')
    const list = store.listMeetMessages('alice', r.id)
    expect(list.map((m) => m.text)).toEqual(['1', '2', '3'])
    const times = list.map((m) => m.createdAt)
    expect([...times].sort()).toEqual(times)
  })

  it('错误码：非双方与不存在都是 not_found；拉黑 forbidden；只读 conflict；空/超长/敏感词 invalid_input', () => {
    const { store, v, room, advance } = setup()
    v('alice'); v('bob'); v('carol')
    const { signal, room: r } = room()
    // 非双方统一为「不存在」（DATA §17.2），与房间不存在不可区分
    expect(codeOf(() => store.sendMeetMessage('carol', r.id, '带我'))).toBe('not_found')
    expect(codeOf(() => store.listMeetMessages('carol', r.id))).toBe('not_found')
    expect(reasonOf(() => store.listMeetMessages('carol', r.id))).toBe('接头房间不存在')
    expect(reasonOf(() => store.sendMeetMessage('carol', r.id, '带我'))).toBe(reasonOf(() => store.sendMeetMessage('alice', 'no-such-room', '嗨')))
    expect(codeOf(() => store.sendMeetMessage('alice', 'no-such-room', '嗨'))).toBe('not_found')
    expect(codeOf(() => store.listMeetMessages('alice', 'no-such-room'))).toBe('not_found')
    expect(codeOf(() => store.sendMeetMessage('alice', r.id, '   '))).toBe('invalid_input')
    expect(codeOf(() => store.sendMeetMessage('alice', r.id, 'x'.repeat(41)))).toBe('invalid_input')
    expect(codeOf(() => store.sendMeetMessage('alice', r.id, '来赌博吧'))).toBe('invalid_input')
    // 只读
    store.collapseSignal('alice', signal.id)
    advance(2 * HOUR + 1000)
    expect(codeOf(() => store.sendMeetMessage('bob', r.id, '还在吗'))).toBe('conflict')
    // 拉黑
    store.block('alice', 'bob')
    expect(codeOf(() => store.sendMeetMessage('bob', r.id, '还在吗'))).toBe('forbidden')
  })

  it('消息按码点计 40 字：40 个非 BMP 字符可发，41 个 invalid_input；非中文字符正常', () => {
    const { store, v, room } = setup()
    v('alice'); v('bob')
    const { room: r } = room()
    expect(store.sendMeetMessage('alice', r.id, '😀'.repeat(40)).text).toHaveLength(80)
    expect(codeOf(() => store.sendMeetMessage('alice', r.id, '😀'.repeat(41)))).toBe('invalid_input')
    expect(store.sendMeetMessage('bob', r.id, 'On my way — どこ？ مرحبا').text).toBe('On my way — どこ？ مرحبا')
  })
})

describe('红线：房间视图不含坐标字段（DATA §15.1）', () => {
  it('getMeetRoomById / listMyMeetRooms 返回值的全部键（含嵌套）不含坐标，值里不含高精度小数', () => {
    const { store, v, room } = setup()
    v('alice'); v('bob')
    const { room: r } = room('alice', 'bob', { lat: 31.234567891, lng: 121.473712345 })
    store.sendMeetMessage('bob', r.id, '我到了')
    const outputs: MeetRoomView[] = [store.getMeetRoomById('alice', r.id)!, ...store.listMyMeetRooms('bob')]
    expect(outputs).toHaveLength(2)
    for (const out of outputs) {
      const keys = collectKeys(out)
      for (const bad of COORD_KEYS) expect(keys.has(bad), `不应出现 ${bad}`).toBe(false)
      expect(JSON.stringify(out)).not.toMatch(/\d+\.\d{4,}/)
    }
    // 视图字段集合精确
    expect(Object.keys(outputs[0]!).sort()).toEqual([
      'createdAt', 'id', 'isBuddy', 'isDemo', 'lastActivityAt', 'lastMessage', 'met', 'myWish', 'peer', 'placeLabel', 'readOnly', 'readOnlyAt',
      'role', 'signalId', 'signalStatus', 'slice',
    ])
  })
})

describe('M3-2 返工后的行为（DATA §2.1、§15.4；审查 L-2、L-3）', () => {
  it('拉黑后 listMeetMessages 抛 forbidden（「双方已拉黑，无法查看消息」），getMeetRoom 返回 null', () => {
    const { store, v, room } = setup()
    v('alice'); v('bob')
    const { signal, room: r } = room()
    store.sendMeetMessage('bob', r.id, '我到了')
    expect(store.getMeetRoom('alice', signal.id)?.id).toBe(r.id)
    store.block('alice', 'bob')
    for (const who of ['alice', 'bob']) {
      expect(codeOf(() => store.listMeetMessages(who, r.id))).toBe('forbidden')
      try {
        store.listMeetMessages(who, r.id)
      } catch (e) {
        expect((e as DataError).reason).toBe('双方已拉黑，无法查看消息')
      }
      expect(store.getMeetRoom(who, signal.id)).toBeNull()
    }
  })

  it('发起人在同一信号下有多间房：getMeetRoom 返回最新一间未拉黑的', () => {
    const { store, v, emit, advance } = setup()
    v('alice'); v('bob'); v('carol'); v('dave')
    const signal = emit('alice', { need: 3 })
    const rb = store.accept('alice', store.respond('bob', signal.id).id)
    advance(1000)
    const rc = store.accept('alice', store.respond('carol', signal.id).id)
    advance(1000)
    const rd = store.accept('alice', store.respond('dave', signal.id).id)
    expect(store.getMeetRoom('alice', signal.id)?.id).toBe(rd.id)
    store.block('alice', 'dave')
    expect(store.getMeetRoom('alice', signal.id)?.id).toBe(rc.id)
    store.block('alice', 'carol')
    expect(store.getMeetRoom('alice', signal.id)?.id).toBe(rb.id)
    store.block('alice', 'bob')
    expect(store.getMeetRoom('alice', signal.id)).toBeNull()
  })

  it('lastActivityAt 相同时按房间 createdAt 降序', () => {
    const { store, v, room, advance } = setup()
    v('alice'); v('bob'); v('carol')
    const older = room('alice', 'bob', { slice: 'coffee' }).room
    advance(1000)
    const newer = room('alice', 'carol', { slice: 'meal' }).room // 无消息：lastActivityAt = newer.createdAt
    const m = store.sendMeetMessage('bob', older.id, '同刻') // older 的 lastActivityAt 也是这一刻
    expect(m.createdAt).toBe(newer.createdAt)
    const list = store.listMyMeetRooms('alice')
    expect(list.map((x) => x.lastActivityAt)).toEqual([newer.createdAt, newer.createdAt])
    expect(list.map((x) => x.id)).toEqual([newer.id, older.id])
  })

  it('peer 恰好五个键：id、name、avatarSeed、isDemo、sliceId（V1.3-3 起双方都是正式账号）', () => {
    const { store, v, room } = setup()
    v('alice'); v('bob')
    const { room: r } = room()
    for (const who of ['alice', 'bob']) {
      expect(Object.keys(store.getMeetRoomById(who, r.id)!.peer).sort()).toEqual(['avatarSeed', 'id', 'isDemo', 'name', 'sliceId'])
      expect(Object.keys(store.listMyMeetRooms(who)[0]!.peer).sort()).toEqual(['avatarSeed', 'id', 'isDemo', 'name', 'sliceId'])
    }
  })

  it('恰好 2 小时整仍可发、视图 readOnly 为 false；多 1 毫秒才只读（发送与视图一致）', () => {
    const { store, v, room, advance } = setup()
    v('alice'); v('bob')
    const { signal, room: r } = room()
    store.collapseSignal('alice', signal.id)
    advance(2 * HOUR)
    expect(store.getMeetRoomById('bob', r.id)?.readOnly).toBe(false)
    expect(store.sendMeetMessage('bob', r.id, '刚好两小时').text).toBe('刚好两小时')
    advance(1)
    expect(store.getMeetRoomById('bob', r.id)?.readOnly).toBe(true)
    expect(codeOf(() => store.sendMeetMessage('bob', r.id, '晚了一毫秒'))).toBe('conflict')
    expect(store.listMeetMessages('bob', r.id)).toHaveLength(1)
  })
})
