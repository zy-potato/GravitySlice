import type {
  DataApi,
  MeetRoom,
  MeetRoomView,
  NearbySignal,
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
  | 'listMyMeetRooms'
>

export function createSignalHttpMethods(req: HttpRequester): SignalDomainMethods {
  const { call } = req
  const itemsOf = <T>(path: string, method: 'GET' | 'POST' = 'GET', body?: unknown) =>
    call<{ items: T[] }>(method, path, body === undefined ? undefined : { body }).then((r) => r.items)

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
    listMyMeetRooms: (visitorId) => itemsOf<MeetRoomView>(`/rooms?visitorId=${seg(visitorId)}`),
  }
}
