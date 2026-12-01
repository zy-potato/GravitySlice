import type {
  DataApi,
  DirectConversationPage,
  DirectConversationView,
  DirectMessagePage,
  DirectPeerState,
  DmBox,
  DmRequestPolicy,
  DmUnread,
  PageOptions,
  SendDirectMessageResult,
} from '../constants'
import { seg, type HttpRequester } from './client'

export type DmDomainMethods = Pick<
  DataApi,
  | 'getDirectPeerState'
  | 'listDirectConversations'
  | 'getDirectConversation'
  | 'listDirectMessages'
  | 'sendDirectMessage'
  | 'markDirectConversationRead'
  | 'ignoreDirectRequest'
  | 'deleteDirectConversation'
  | 'getDmUnread'
  | 'getDmRequestPolicy'
  | 'setDmRequestPolicy'
>

function appendQuery(params: URLSearchParams, key: string, value: string | number | null | undefined): void {
  if (value === undefined || value === null || value === '') return
  params.set(key, String(value))
}

export function createDmHttpMethods(req: HttpRequester): DmDomainMethods {
  const { call } = req

  return {
    getDirectPeerState: (viewerId, targetVisitorId) =>
      call<DirectPeerState>('GET', `/dm/peers/${seg(targetVisitorId)}?visitorId=${seg(viewerId)}`),

    listDirectConversations: (viewerId, box: DmBox, options: PageOptions = {}) => {
      const qs = new URLSearchParams()
      appendQuery(qs, 'visitorId', viewerId)
      appendQuery(qs, 'box', box)
      appendQuery(qs, 'cursor', options.cursor)
      appendQuery(qs, 'limit', options.limit)
      return call<DirectConversationPage>('GET', `/dm/conversations?${qs.toString()}`)
    },

    getDirectConversation: async (viewerId, conversationId) =>
      viewerId && conversationId
        ? call<DirectConversationView | null>(
            'GET',
            `/dm/conversations/${seg(conversationId)}?visitorId=${seg(viewerId)}`,
            { nullOn404: true },
          )
        : null,

    listDirectMessages: (viewerId, conversationId, options: PageOptions = {}) => {
      const qs = new URLSearchParams()
      appendQuery(qs, 'visitorId', viewerId)
      appendQuery(qs, 'cursor', options.cursor)
      appendQuery(qs, 'limit', options.limit)
      return call<DirectMessagePage>('GET', `/dm/conversations/${seg(conversationId)}/messages?${qs.toString()}`)
    },

    sendDirectMessage: (viewerId, targetVisitorId, text, attachment) =>
      call<SendDirectMessageResult>('POST', '/dm/messages', {
        body: { visitorId: viewerId, targetVisitorId, text, ...(attachment ? { attachment } : {}) },
      }),

    markDirectConversationRead: (viewerId, conversationId) =>
      call<DmUnread>('POST', `/dm/conversations/${seg(conversationId)}/read`, {
        body: { visitorId: viewerId },
      }),

    ignoreDirectRequest: (viewerId, conversationId) =>
      call<undefined>('POST', `/dm/conversations/${seg(conversationId)}/ignore`, {
        body: { visitorId: viewerId },
        empty: true,
      }),

    deleteDirectConversation: (visitorId, conversationId) =>
      call<undefined>('DELETE', `/dm/conversations/${seg(conversationId)}?visitorId=${seg(visitorId)}`, {
        empty: true,
      }),

    getDmUnread: (viewerId) => call<DmUnread>('GET', `/dm/unread?visitorId=${seg(viewerId)}`),

    getDmRequestPolicy: (viewerId) =>
      call<{ policy: DmRequestPolicy }>('GET', `/dm/policy?visitorId=${seg(viewerId)}`).then((r) => r.policy),

    setDmRequestPolicy: (viewerId, policy) =>
      call<{ policy: DmRequestPolicy }>('PATCH', '/dm/policy', {
        body: { visitorId: viewerId, policy },
      }).then((r) => r.policy),
  }
}
