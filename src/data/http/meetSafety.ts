import type {
  Block,
  BuddyState,
  BuddyView,
  DataApi,
  MeetMessage,
  MeetRoom,
  MeetRoomSnapshot,
  PlaceHit,
  Report,
} from '../constants'
import { seg, type HttpRequester } from './client'

export type MeetSafetyDomainMethods = Pick<
  DataApi,
  | 'getMeetRoom'
  | 'getMeetRoomSnapshot'
  | 'getMeetRoomById'
  | 'listMeetMessages'
  | 'sendMeetMessage'
  | 'leaveMeetRoom'
  | 'report'
  | 'block'
  | 'unblock'
  | 'wishBuddy'
  | 'listBuddies'
  | 'removeBuddy'
  | 'searchPlaces'
>

export function createMeetSafetyHttpMethods(req: HttpRequester): MeetSafetyDomainMethods {
  const { call } = req
  const itemsOf = <T>(path: string, method: 'GET' | 'POST' = 'GET', body?: unknown) =>
    call<{ items: T[] }>(method, path, body === undefined ? undefined : { body }).then((r) => r.items)

  const getMeetRoomSnapshot = async (visitorId: string, roomId: string): Promise<MeetRoomSnapshot | null> =>
    visitorId && roomId
      ? call<MeetRoomSnapshot | null>('GET', `/rooms/${seg(roomId)}?visitorId=${seg(visitorId)}`, { nullOn404: true })
      : null

  return {
    getMeetRoom: async (visitorId, signalId) =>
      visitorId && signalId
        ? call<MeetRoom | null>('GET', `/signals/${seg(signalId)}/room?visitorId=${seg(visitorId)}`, { nullOn404: true })
        : null,
    getMeetRoomSnapshot,
    getMeetRoomById: async (visitorId, roomId) => (await getMeetRoomSnapshot(visitorId, roomId))?.room ?? null,
    listMeetMessages: (visitorId, roomId) =>
      itemsOf<MeetMessage>(`/rooms/${seg(roomId)}/messages?visitorId=${seg(visitorId)}`),
    sendMeetMessage: (visitorId, roomId, text, attachment) =>
      call<MeetMessage>('POST', `/rooms/${seg(roomId)}/messages`, {
        body: { visitorId, text, ...(attachment ? { attachment } : {}) },
      }),
    leaveMeetRoom: (visitorId, roomId) =>
      call<undefined>('POST', `/rooms/${seg(roomId)}/leave`, { body: { visitorId }, empty: true }),
    report: (visitorId, input) => call<Report>('POST', '/reports', { body: { ...input, visitorId } }),
    block: (visitorId, targetVisitorId) =>
      call<Block>('POST', '/blocks', { body: { visitorId, targetVisitorId } }),
    unblock: (visitorId, targetVisitorId) =>
      call<undefined>('DELETE', `/blocks/${seg(targetVisitorId)}?visitorId=${seg(visitorId)}`, { empty: true }),
    wishBuddy: (visitorId, roomId, targetVisitorId) =>
      call<BuddyState>('POST', `/rooms/${seg(roomId)}/buddy`, {
        body: { visitorId, ...(targetVisitorId ? { targetVisitorId } : {}) },
      }),
    listBuddies: (visitorId) => itemsOf<BuddyView>(`/buddies?visitorId=${seg(visitorId)}`),
    removeBuddy: (visitorId, peerId) =>
      call<undefined>('DELETE', `/buddies/${seg(peerId)}?visitorId=${seg(visitorId)}`, { empty: true }),
    searchPlaces: (visitorId, query, options) =>
      itemsOf<PlaceHit>(
        `/places/search?visitorId=${seg(visitorId)}&q=${seg(query)}${options?.city ? `&city=${seg(options.city)}` : ''}`,
      ),
  }
}
