import type {
  Block,
  BuddyState,
  BuddyView,
  DataApi,
  MeetMessage,
  MeetRoom,
  MeetRoomSnapshot,
  MeetRoomView,
  NearbySignal,
  PlaceHit,
  Report,
  Response,
  ResponseView,
  SignalView,
} from '../constants'
import { seg, type HttpRequester } from './client'

type SignalDomainMethods = Pick<
  DataApi,
  | 'getNearbySignals'
  | 'emitSignal'
  | 'collapseSignal'
  | 'extendSignal'
  | 'getSignal'
  | 'listMySignals'
  | 'respond'
  | 'withdrawResponse'
  | 'listResponses'
  | 'accept'
  | 'decline'
  | 'getMeetRoom'
  | 'getMeetRoomById'
  | 'listMyMeetRooms'
  | 'getMeetRoomSnapshot'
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

export function createSignalHttpMethods(req: HttpRequester): SignalDomainMethods {
  const { call } = req
  const itemsOf = <T>(path: string, method: 'GET' | 'POST' = 'GET', body?: unknown) =>
    call<{ items: T[] }>(method, path, body === undefined ? undefined : { body }).then((r) => r.items)

  const getMeetRoomSnapshot = async (visitorId: string, roomId: string): Promise<MeetRoomSnapshot | null> =>
    visitorId && roomId
      ? call<MeetRoomSnapshot | null>('GET', `/rooms/${seg(roomId)}?visitorId=${seg(visitorId)}`, { nullOn404: true })
      : null

  return {
    getNearbySignals: (viewerId, query) =>
      itemsOf<NearbySignal>('/signals/nearby', 'POST', { viewerId, ...query }),
    emitSignal: (visitorId, input) => call<SignalView>('POST', '/signals', { body: { ...input, visitorId } }),
    collapseSignal: (visitorId, signalId) =>
      call<undefined>('POST', `/signals/${seg(signalId)}/collapse`, { body: { visitorId }, empty: true }),
    extendSignal: (visitorId, signalId, addMinutes) =>
      call<SignalView>('POST', `/signals/${seg(signalId)}/extend`, {
        body: { visitorId, ...(addMinutes !== undefined ? { addMinutes } : {}) },
      }),
    getSignal: async (viewerId, signalId) =>
      viewerId && signalId
        ? call<SignalView | null>('GET', `/signals/${seg(signalId)}?visitorId=${seg(viewerId)}`, { nullOn404: true })
        : null,
    listMySignals: (visitorId) => itemsOf<SignalView>(`/signals/mine?visitorId=${seg(visitorId)}`),
    respond: (visitorId, signalId) =>
      call<Response>('POST', `/signals/${seg(signalId)}/responses`, { body: { visitorId } }),
    withdrawResponse: (visitorId, signalId) =>
      call<undefined>('DELETE', `/signals/${seg(signalId)}/responses/me?visitorId=${seg(visitorId)}`, { empty: true }),
    listResponses: (viewerId, signalId) =>
      itemsOf<ResponseView>(`/signals/${seg(signalId)}/responses?visitorId=${seg(viewerId)}`),
    accept: (visitorId, responseId) =>
      call<MeetRoom>('POST', `/responses/${seg(responseId)}/accept`, { body: { visitorId } }),
    decline: (visitorId, responseId) =>
      call<Response>('POST', `/responses/${seg(responseId)}/decline`, { body: { visitorId } }),
    getMeetRoom: async (visitorId, signalId) =>
      visitorId && signalId
        ? call<MeetRoom | null>('GET', `/signals/${seg(signalId)}/room?visitorId=${seg(visitorId)}`, { nullOn404: true })
        : null,
    getMeetRoomSnapshot,
    getMeetRoomById: async (visitorId, roomId) => (await getMeetRoomSnapshot(visitorId, roomId))?.room ?? null,
    listMyMeetRooms: (visitorId) => itemsOf<MeetRoomView>(`/rooms?visitorId=${seg(visitorId)}`),
    listMeetMessages: (visitorId, roomId) =>
      itemsOf<MeetMessage>(`/rooms/${seg(roomId)}/messages?visitorId=${seg(visitorId)}`),
    sendMeetMessage: (visitorId, roomId, text) =>
      call<MeetMessage>('POST', `/rooms/${seg(roomId)}/messages`, { body: { visitorId, text } }),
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
