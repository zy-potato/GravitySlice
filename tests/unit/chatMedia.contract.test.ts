/**
 * V1.2-6 聊天富媒体与二期贴纸契约单测（local 内存层）：
 * - 私信与接头房间发送图片 / 视频 / 贴纸消息，lastMessage 正确携带 type 与 stickerId
 * - 陌生人 DM 首条消息请求态禁止非文本附件（forbidden）
 * - report(targetType: 'meet_message') 举报接头消息幂等生效
 */
import { describe, expect, it } from 'vitest'

import {
  DataError,
  createMemoryStore,
  type AccountView,
  type DataStore,
  type MemoryStoreAccounts,
  type MemoryStoreDirectMessages,
  type ViewsContainNoCoordinates,
} from '@/data'
import { newId } from '@/lib/id'

const T0 = Date.UTC(2026, 10, 30, 10, 0, 0)
const ORIGIN = { lat: 31.2304, lng: 121.4737 }
type FullStore = DataStore & MemoryStoreAccounts & MemoryStoreDirectMessages

const _noCoord: ViewsContainNoCoordinates = true
void _noCoord

function setupEnv() {
  let nowMs = T0
  const store = createMemoryStore({ now: () => nowMs }) as FullStore
  const isoNow = () => new Date(nowMs).toISOString()
  let phoneSeq = 0

  function makeGuest(name: string) {
    return store.ensureVisitor({ id: `g-${newId().slice(0, 8)}`, name, ageConfirmedAt: isoNow() })
  }

  function makeFormal(name: string): AccountView {
    const guest = makeGuest(name)
    const phone = `138${String(1000_0000 + ++phoneSeq).slice(-8)}`
    const code = store.sendAuthCode({ visitorId: guest.id, provider: 'phone', identifier: phone, purpose: 'upgrade' })
    return store.upgradeGuestAccount(guest.id, {
      provider: 'phone',
      identifier: phone,
      code: code.demoCode!,
      nickname: name,
    })
  }

  return {
    store,
    makeGuest,
    makeFormal,
    advance: (ms: number) => {
      nowMs += ms
    },
  }
}

function expectDataError(fn: () => unknown, code: DataError['code']) {
  try {
    fn()
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    expect((err as DataError).code).toBe(code)
    return
  }
  throw new Error(`Expected DataError(${code})`)
}

describe('V1.2-6 聊天图片 / 视频 / 贴纸与 meet_message 举报契约', () => {
  it('陌生人 DM 请求态禁止发图片 / 视频 / 贴纸，仅允许纯文字', () => {
    const env = setupEnv()
    const a = env.makeFormal('甲')
    const b = env.makeFormal('乙')

    expectDataError(
      () =>
        env.store.sendDirectMessage(a.id, b.id, '', {
          type: 'sticker',
          stickerId: 'slice-hi',
        }),
      'forbidden',
    )
    expectDataError(
      () =>
        env.store.sendDirectMessage(a.id, b.id, '', {
          type: 'image',
          image: { ref: 'idb:test-img', width: 640, height: 480 },
        }),
      'forbidden',
    )
    expectDataError(
      () =>
        env.store.sendDirectMessage(a.id, b.id, '', {
          type: 'video',
          video: { ref: 'idb:test-vid', posterRef: 'idb:test-poster', width: 720, height: 1280, durationMs: 3000 },
        }),
      'forbidden',
    )

    // 纯文字请求发出，对方回复升级为 normal 后允许发送富媒体
    const req = env.store.sendDirectMessage(a.id, b.id, '你好，约咖啡吗')
    expect(req.message.type ?? 'text').toBe('text')

    const reply = env.store.sendDirectMessage(b.id, a.id, '', {
      type: 'sticker',
      stickerId: 'slice-coffee',
    })
    expect(reply.conversation.status).toBe('normal')
    expect(reply.message.type).toBe('sticker')
    expect(reply.message.stickerId).toBe('slice-coffee')
    expect(reply.conversation.lastMessage?.type).toBe('sticker')
    expect(reply.conversation.lastMessage?.stickerId).toBe('slice-coffee')

    const imgRes = env.store.sendDirectMessage(a.id, b.id, '', {
      type: 'image',
      image: { ref: 'idb:img-1', width: 800, height: 600 },
    })
    expect(imgRes.message.type).toBe('image')
    expect(imgRes.message.image).toEqual({ ref: 'idb:img-1', width: 800, height: 600 })

    const vidRes = env.store.sendDirectMessage(b.id, a.id, '', {
      type: 'video',
      video: { ref: 'idb:vid-1', posterRef: 'idb:poster-1', width: 720, height: 1280, durationMs: 4200 },
    })
    expect(vidRes.message.type).toBe('video')
    expect(vidRes.message.video?.durationMs).toBe(4200)
  })

  it('接头房间支持图片 / 视频 / 贴纸消息，且支持举报 meet_message', () => {
    const env = setupEnv()
    const a = env.makeFormal('发起人')
    const b = env.makeFormal('回应人')

    const sig = env.store.emitSignal(a.id, {
      slice: 'coffee',
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      note: '喝一杯',
      placeLabel: '楼下',
      need: 1,
      ttlMinutes: 30,
    })
    const resp = env.store.respond(b.id, sig.id)
    const room = env.store.accept(a.id, resp.id)
    const roomId = room.id

    const stickerMsg = env.store.sendMeetMessage(a.id, roomId, '', {
      type: 'sticker',
      stickerId: 'slice-onway',
    })
    expect(stickerMsg.type).toBe('sticker')
    expect(stickerMsg.stickerId).toBe('slice-onway')

    const imgMsg = env.store.sendMeetMessage(b.id, roomId, '', {
      type: 'image',
      image: { ref: 'idb:meet-img', width: 1080, height: 720 },
    })
    expect(imgMsg.type).toBe('image')

    const rooms = env.store.listMyMeetRooms(a.id)
    expect(rooms[0]?.lastMessage?.type).toBe('image')

    // 举报对方接头消息（含重复举报幂等）
    const r1 = env.store.report(a.id, { targetType: 'meet_message', targetId: imgMsg.id, reason: '不当内容' })
    const r2 = env.store.report(a.id, { targetType: 'meet_message', targetId: imgMsg.id, reason: '重复提交' })
    expect(r1.targetType).toBe('meet_message')
    expect(r1.targetId).toBe(imgMsg.id)
    expect(r2.id).toBe(r1.id)
  })
})
