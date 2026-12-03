import {
  DataError,
  store as defaultStore,
  type BuddyState,
  type CommentView,
  type CreateCommentInput,
  type DataApi,
  type MeetRoom,
  type PostView,
  type Response,
  type SignalView,
} from '@/data'
import { DEMO_COMMENT_PHRASES, DEMO_PARTNER_OPENERS, DEMO_PARTNER_REPLIES, DEMO_REPLY_PHRASES } from './phrases'
import { demoPostVisitorIds } from './posts'
import { createRng } from './random'
import { demoVisitorIds, onDemoCleared, type DemoStore } from './registry'

/**
 * 演示伙伴（DATA §16.3、§18.3）：访客对本机演示数据的调用成功后，让演示访客按时同意、回应、回话。
 * 只走标准接口（respond / accept / sendMeetMessage / wishBuddy / 读接口），不直接改数据；标准接口抛错一律吞掉。
 * 约束（M3-3 低-4）：传入的 `api` 必须与 `options.store` 同源（缺省为 `localData` 与默认 `store`），否则演示动作会落到不同内存实例上。
 * 平台无关：不引用 React、DOM、window，定时只经 schedule。
 */
export interface DemoPartnerOptions {
  /** 缺省 @/data 单例；必须与传入 withDemoPartner 的 api 同源 */
  store?: DemoStore
  /** 缺省 globalThis.setTimeout；返回取消函数。测试注入假调度 */
  schedule?: (fn: () => void, delayMs: number) => () => void
  /** 缺省确定性 PRNG；只用于挑延时、挑人、挑短语 */
  random?: () => number
}

export const DEMO_PARTNER_DELAYS = {
  acceptMs: [2500, 4000],
  respondMs: [6000, 9000],
  messageMs: [1500, 3000],
  buddyMs: [1500, 2500],
} as const

/** 每间房演示伙伴最多回几句（开场那句不算） */
export const DEMO_PARTNER_MAX_REPLIES = 3

/** 演示互动（DATA §34.5）：真实访客发帖后演示访客同感、收藏、评论、关注，以及回复真实访客的评论 */
export const DEMO_INTERACTION_DELAYS = {
  likeMs: [4000, 8000],
  favoriteMs: [6000, 10000],
  commentMs: [8000, 14000],
  followMs: [10000, 16000],
  replyMs: [6000, 10000],
} as const

/** 同一会话内最多为几篇帖子安排演示互动 */
export const DEMO_INTERACTION_POSTS_MAX = 5

const PARTNER_SEED = 0x5eed9a27

type DelayRange = readonly [number, number]

function defaultSchedule(fn: () => void, delayMs: number): () => void {
  const handle = globalThis.setTimeout(fn, delayMs)
  return () => globalThis.clearTimeout(handle)
}

/** 标准接口的业务拒绝（信号已结束、人齐了、被拉黑、房间只读）不重试、不外抛 */
function quietly(action: () => void): void {
  try {
    action()
  } catch {
    // 演示伙伴失手不影响访客
  }
}

export function withDemoPartner(
  api: DataApi,
  options: DemoPartnerOptions = {},
): DataApi & { disposeDemoPartner(): void; resumeDemoPartner(visitorId: string): void } {
  const store = options.store ?? defaultStore
  const schedule = options.schedule ?? defaultSchedule
  const random = options.random ?? createRng(PARTNER_SEED).next

  /** 尚未触发的动作的取消函数 */
  const pending = new Set<() => void>()
  /** 已安排或已做过的动作，防止幂等调用重复安排；动作被取消时移除，允许再安排 */
  const arranged = new Set<string>()
  /** 每间房已安排的回复句数 */
  const replyCounts = new Map<string, number>()
  /** 每间房回复短语的起始位置，同一间房依次往下说不重样 */
  const replyOffsets = new Map<string, number>()
  let disposed = false

  function cancelAll(): void {
    for (const cancel of [...pending]) cancel()
  }
  const stopListening = onDemoCleared(store, cancelAll)

  function pickIndex(length: number): number {
    return Math.min(length - 1, Math.floor(random() * length))
  }

  function delayOf([min, max]: DelayRange): number {
    return Math.round(min + random() * (max - min))
  }

  /** 安排一个动作；取消（clearDemoSignals / dispose）后不再执行，并调用 onCancel */
  function later(range: DelayRange, action: () => void, onCancel?: () => void): void {
    laterAt(delayOf(range), action, onCancel)
  }

  /** 同 later，但延时由调用方给出（需要先后顺序时用） */
  function laterAt(delayMs: number, action: () => void, onCancel?: () => void): void {
    if (disposed) return
    const task: { cancelled: boolean; cancelTimer?: () => void } = { cancelled: false }
    const cancel = (): void => {
      if (!pending.delete(cancel)) return
      task.cancelled = true
      task.cancelTimer?.()
      onCancel?.()
    }
    pending.add(cancel)
    task.cancelTimer = schedule(() => {
      // 已取消的不执行：不依赖调度器的取消一定生效
      if (task.cancelled || !pending.delete(cancel)) return
      quietly(action)
    }, delayMs)
  }

  /** 同一个 key 只安排一次 */
  function once(key: string, range: DelayRange, action: () => void): void {
    if (disposed || arranged.has(key)) return
    arranged.add(key)
    later(range, action, () => arranged.delete(key))
  }

  /** speakerId 在房间里说开场白（每间房一次） */
  function openRoom(roomId: string, speakerId: string): void {
    once(`open:${roomId}`, DEMO_PARTNER_DELAYS.messageMs, () => {
      const text = DEMO_PARTNER_OPENERS[pickIndex(DEMO_PARTNER_OPENERS.length)]
      if (text) store.sendMeetMessage(speakerId, roomId, text)
    })
  }

  function isDemoVisitor(visitorId: string): boolean {
    return store.getVisitor(visitorId)?.isDemo === true
  }

  /** 访客回应演示信号 → 演示发起人同意，再说一句开场白 */
  function afterRespond(visitorId: string, signalId: string, response: Response): void {
    if (response.status !== 'pending') return
    const signal = store.getSignal(visitorId, signalId)
    if (!signal?.isDemo) return
    const initiatorId = signal.initiator.id
    once(`accept:${response.id}`, DEMO_PARTNER_DELAYS.acceptMs, () => {
      const room = store.accept(initiatorId, response.id)
      openRoom(room.id, initiatorId)
    })
  }

  /** 访客发出本机非演示信号 → 挑一位演示访客回应一次 */
  function afterEmit(visitorId: string, signal: SignalView): void {
    if (signal.isDemo || isDemoVisitor(visitorId)) return
    // 只回应本机内存里的信号；没有演示访客（隐藏或清空）就什么都不做
    if (!store.getSignal(visitorId, signal.id) || demoVisitorIds(store).all.length === 0) return
    once(`respond:${signal.id}`, DEMO_PARTNER_DELAYS.respondMs, () => {
      const { near, all } = demoVisitorIds(store)
      const pool = near.length > 0 ? near : all
      const start = pickIndex(pool.length)
      for (let i = 0; i < pool.length; i += 1) {
        const candidateId = pool[(start + i) % pool.length]!
        if (!isDemoVisitor(candidateId)) continue
        try {
          store.respond(candidateId, signal.id)
          return
        } catch (error) {
          // 和这位有拉黑关系就换一位；信号已结束、人齐了等就此作罢
          if (!(error instanceof DataError) || error.code !== 'forbidden') return
        }
      }
    })
  }

  /** 访客同意演示访客的回应 → 演示访客说一句开场白 */
  function afterAccept(visitorId: string, room: MeetRoom): void {
    if (room.initiatorId !== visitorId || !isDemoVisitor(room.responderId)) return
    openRoom(room.id, room.responderId)
  }

  /** 访客在对方是演示访客的房间里说话 → 对方回一句，每间房最多 DEMO_PARTNER_MAX_REPLIES 句 */
  function afterSend(visitorId: string, roomId: string): void {
    const view = store.getMeetRoomById(visitorId, roomId)
    if (!view?.peer.isDemo || view.readOnly) return
    const count = replyCounts.get(roomId) ?? 0
    if (count >= DEMO_PARTNER_MAX_REPLIES) return
    replyCounts.set(roomId, count + 1)
    let offset = replyOffsets.get(roomId)
    if (offset === undefined) {
      offset = pickIndex(DEMO_PARTNER_REPLIES.length)
      replyOffsets.set(roomId, offset)
    }
    const text = DEMO_PARTNER_REPLIES[(offset + count) % DEMO_PARTNER_REPLIES.length]
    const peerId = view.peer.id
    later(
      DEMO_PARTNER_DELAYS.messageMs,
      () => {
        if (text) store.sendMeetMessage(peerId, roomId, text)
      },
      () => replyCounts.set(roomId, Math.max(0, (replyCounts.get(roomId) ?? 1) - 1)),
    )
  }

  /**
   * 访客在对方是演示访客的房间里点「下次还约」且还没成为搭子 → 对方也点一次（DATA §18.3）。
   * 按这一对人只安排一次；动作执行后放开，访客解除搭子后再点仍会得到回应。演示伙伴从不先点、不解除。
   */
  function afterWish(visitorId: string, roomId: string, state: BuddyState): void {
    if (state.isBuddy) return
    const view = store.getMeetRoomById(visitorId, roomId)
    if (!view?.peer.isDemo) return
    const peerId = view.peer.id
    const key = `buddy:${visitorId}:${peerId}`
    if (disposed || arranged.has(key)) return
    arranged.add(key)
    later(
      DEMO_PARTNER_DELAYS.buddyMs,
      () => {
        arranged.delete(key)
        store.wishBuddy(peerId, roomId)
      },
      () => arranged.delete(key),
    )
  }

  /** 已为几篇帖子安排过演示互动（同一会话累计，DATA §34.5） */
  let arrangedPostCount = 0

  /** 演示互动人选：当前城市演示帖的作者与评论者优先，其次演示信号的访客；只取此刻仍在本机的演示访客，随机打乱 */
  function interactionPool(): string[] {
    const ids = [...new Set([...demoPostVisitorIds(store), ...demoVisitorIds(store).all])].filter(isDemoVisitor)
    for (let i = ids.length - 1; i > 0; i -= 1) {
      const j = pickIndex(i + 1)
      ;[ids[i], ids[j]] = [ids[j]!, ids[i]!]
    }
    return ids
  }

  /**
   * 真实访客在本机发帖成功 → 2 位演示访客先后同感、1 位收藏、1 位一级评论；其中尚未关注访客的一位再关注（DATA §34.5）。
   * 每篇帖子最多安排一次，同一会话累计最多 DEMO_INTERACTION_POSTS_MAX 篇；演示数据隐藏（演示访客已清空）时什么都不做
   */
  function afterCreatePost(visitorId: string, post: PostView): void {
    if (post.isDemo || isDemoVisitor(visitorId)) return
    if (arrangedPostCount >= DEMO_INTERACTION_POSTS_MAX) return
    const key = `post:${post.id}`
    if (disposed || arranged.has(key)) return
    // 只对本机内存里的帖子安排（站点模式的帖子不在本机 store）
    if (!store.getPost(visitorId, post.id)) return
    const pool = interactionPool()
    if (pool.length === 0) return
    arranged.add(key)
    arrangedPostCount += 1
    const at = (i: number): string => pool[i % pool.length]!
    const likers = pool.length >= 2 ? [at(0), at(1)] : [at(0)]
    const favoriter = at(2)
    const commenter = at(3)
    const likeDelays = likers.map(() => delayOf(DEMO_INTERACTION_DELAYS.likeMs)).sort((a, b) => a - b)
    likers.forEach((likerId, i) => {
      laterAt(likeDelays[i]!, () => {
        store.setPostLike(likerId, post.id, true)
      })
    })
    later(DEMO_INTERACTION_DELAYS.favoriteMs, () => {
      store.setPostFavorite(favoriter, post.id, true)
    })
    const text = DEMO_COMMENT_PHRASES[pickIndex(DEMO_COMMENT_PHRASES.length)]
    later(DEMO_INTERACTION_DELAYS.commentMs, () => {
      if (text) store.createComment(commenter, { postId: post.id, text })
    })
    const actors = [...new Set([...likers, favoriter, commenter])]
    later(DEMO_INTERACTION_DELAYS.followMs, () => {
      // 帖子已删或已看不到就作罢：关注是因这篇帖子而来
      if (!store.getPost(visitorId, post.id)) return
      for (const actorId of actors) {
        const relation = store.getSocialRelations(visitorId, [actorId])[actorId]
        if (!relation || relation.isFollower) continue
        try {
          store.followUser(actorId, visitorId)
          return
        } catch {
          // 这位关注不了（拉黑、已不在）就换下一位
        }
      }
    })
  }

  /**
   * 真实访客回复演示访客的评论，或在演示帖下发一级评论 → 被回复者 / 演示帖作者回复一次（DATA §34.5）；
   * 每条一级评论串最多回一次
   */
  function afterCreateComment(visitorId: string, input: CreateCommentInput, comment: CommentView): void {
    if (comment.isDemo || isDemoVisitor(visitorId)) return
    let responderId: string
    if (comment.parentId === null) {
      const post = store.getPost(visitorId, comment.postId)
      if (!post?.isDemo) return
      responderId = post.author.id
    } else {
      const replyToId = typeof input?.replyToId === 'string' ? input.replyToId : null
      if (replyToId === null) return
      const context = store.getCommentContext(visitorId, replyToId)
      if (!context) return
      const target =
        context.thread.comment.id === replyToId
          ? context.thread.comment
          : context.thread.replies.find((reply) => reply.id === replyToId)
      if (!target?.author.isDemo) return
      responderId = target.author.id
    }
    if (responderId === visitorId || !isDemoVisitor(responderId)) return
    const speakerId = responderId
    const threadId = comment.parentId ?? comment.id
    const text = DEMO_REPLY_PHRASES[pickIndex(DEMO_REPLY_PHRASES.length)]
    once(`reply:${threadId}`, DEMO_INTERACTION_DELAYS.replyMs, () => {
      if (text) store.createComment(speakerId, { postId: comment.postId, text, replyToId: comment.id })
    })
  }

  /** 调用照常转发、结果原样返回；安排演示伙伴的过程出任何错都不影响访客的调用 */
  function after(hook: () => void): void {
    if (!disposed) quietly(hook)
  }

  return {
    ensureVisitor: (...a) => api.ensureVisitor(...a),
    getVisitor: (...a) => api.getVisitor(...a),
    updateVisitorName: (...a) => api.updateVisitorName(...a),
    getNearbySignals: (...a) => api.getNearbySignals(...a),
    async emitSignal(visitorId, input) {
      const signal = await api.emitSignal(visitorId, input)
      after(() => afterEmit(visitorId, signal))
      return signal
    },
    collapseSignal: (...a) => api.collapseSignal(...a),
    extendSignal: (...a) => api.extendSignal(...a),
    getSignal: (...a) => api.getSignal(...a),
    listMySignals: (...a) => api.listMySignals(...a),
    async respond(visitorId, signalId) {
      const response = await api.respond(visitorId, signalId)
      after(() => afterRespond(visitorId, signalId, response))
      return response
    },
    withdrawResponse: (...a) => api.withdrawResponse(...a),
    listResponses: (...a) => api.listResponses(...a),
    async accept(visitorId, responseId) {
      const room = await api.accept(visitorId, responseId)
      after(() => afterAccept(visitorId, room))
      return room
    },
    decline: (...a) => api.decline(...a),
    getMeetRoom: (...a) => api.getMeetRoom(...a),
    getMeetRoomById: (...a) => api.getMeetRoomById(...a),
    listMyMeetRooms: (...a) => api.listMyMeetRooms(...a),
    getMeetRoomSnapshot: (...a) => api.getMeetRoomSnapshot(...a),
    listMeetMessages: (...a) => api.listMeetMessages(...a),
    async sendMeetMessage(visitorId, roomId, text, attachment) {
      const message = await api.sendMeetMessage(visitorId, roomId, text, attachment)
      after(() => afterSend(visitorId, roomId))
      return message
    },
    leaveMeetRoom: (...a) => api.leaveMeetRoom(...a),
    report: (...a) => api.report(...a),
    block: (...a) => api.block(...a),
    async wishBuddy(visitorId, roomId, targetVisitorId) {
      const state = await api.wishBuddy(visitorId, roomId, targetVisitorId)
      after(() => afterWish(visitorId, roomId, state))
      return state
    },
    listBuddies: (...a) => api.listBuddies(...a),
    removeBuddy: (...a) => api.removeBuddy(...a),
    searchPlaces: (...a) => api.searchPlaces(...a),
    async createPost(visitorId, input) {
      const post = await api.createPost(visitorId, input)
      after(() => afterCreatePost(visitorId, post))
      return post
    },
    listPosts: (...a) => api.listPosts(...a),
    getPost: (...a) => api.getPost(...a),
    deletePost: (...a) => api.deletePost(...a),
    setPostLike: (...a) => api.setPostLike(...a),
    setPostFavorite: (...a) => api.setPostFavorite(...a),
    listMarkedPosts: (...a) => api.listMarkedPosts(...a),
    async createComment(visitorId, input) {
      const comment = await api.createComment(visitorId, input)
      after(() => afterCreateComment(visitorId, input, comment))
      return comment
    },
    deleteComment: (...a) => api.deleteComment(...a),
    listComments: (...a) => api.listComments(...a),
    listReplies: (...a) => api.listReplies(...a),
    setCommentLike: (...a) => api.setCommentLike(...a),
    getAccount: (...a) => api.getAccount(...a),
    sendAuthCode: (...a) => api.sendAuthCode(...a),
    authenticateWithCode: (...a) => api.authenticateWithCode(...a),
    upgradeGuestAccount: (...a) => api.upgradeGuestAccount(...a),
    bindIdentity: (...a) => api.bindIdentity(...a),
    verifyOldIdentityForRebind: (...a) => api.verifyOldIdentityForRebind(...a),
    rebindIdentity: (...a) => api.rebindIdentity(...a),
    unbindIdentity: (...a) => api.unbindIdentity(...a),
    updateProfile: (...a) => api.updateProfile(...a),
    checkSliceIdAvailability: (...a) => api.checkSliceIdAvailability(...a),
    adminAssignSliceId: (...a) => api.adminAssignSliceId(...a),
    requestAccountDeletion: (...a) => api.requestAccountDeletion(...a),
    cancelAccountDeletion: (...a) => api.cancelAccountDeletion(...a),
    setPassword: (...a) => api.setPassword(...a),
    loginWithPassword: (...a) => api.loginWithPassword(...a),
    resetPassword: (...a) => api.resetPassword(...a),
    getUserProfile: (...a) => api.getUserProfile(...a),
    listUserPosts: (...a) => api.listUserPosts(...a),
    followUser: (...a) => api.followUser(...a),
    unfollowUser: (...a) => api.unfollowUser(...a),
    listFollows: (...a) => api.listFollows(...a),
    getSocialCounts: (...a) => api.getSocialCounts(...a),
    getSocialRelations: (...a) => api.getSocialRelations(...a),
    listNotifications: (...a) => api.listNotifications(...a),
    getNotificationUnread: (...a) => api.getNotificationUnread(...a),
    markNotificationsRead: (...a) => api.markNotificationsRead(...a),
    getNotificationSettings: (...a) => api.getNotificationSettings(...a),
    setNotificationSettings: (...a) => api.setNotificationSettings(...a),
    getCommentContext: (...a) => api.getCommentContext(...a),
    getDirectPeerState: (...a) => api.getDirectPeerState(...a),
    listDirectConversations: (...a) => api.listDirectConversations(...a),
    getDirectConversation: (...a) => api.getDirectConversation(...a),
    listDirectMessages: (...a) => api.listDirectMessages(...a),
    sendDirectMessage: (...a) => api.sendDirectMessage(...a),
    markDirectConversationRead: (...a) => api.markDirectConversationRead(...a),
    ignoreDirectRequest: (...a) => api.ignoreDirectRequest(...a),
    deleteDirectConversation: (...a) => api.deleteDirectConversation(...a),
    getDmUnread: (...a) => api.getDmUnread(...a),
    getDmRequestPolicy: (...a) => api.getDmRequestPolicy(...a),
    setDmRequestPolicy: (...a) => api.setDmRequestPolicy(...a),
    unblock: (...a) => api.unblock(...a),
    listBlockedUsers: (...a) => api.listBlockedUsers(...a),
    getPrivacySettings: (...a) => api.getPrivacySettings(...a),
    setPrivacySettings: (...a) => api.setPrivacySettings(...a),
    searchUsers: (...a) => api.searchUsers(...a),
    searchPosts: (...a) => api.searchPosts(...a),
    getSearchTrending: (...a) => api.getSearchTrending(...a),
    editPost: (...a) => api.editPost(...a),
    recordPostView: (...a) => api.recordPostView(...a),
    getMyFootprint: (...a) => api.getMyFootprint(...a),
    submitPostFeedback: (...a) => api.submitPostFeedback(...a),
    disposeDemoPartner() {
      if (disposed) return
      cancelAll()
      disposed = true
      stopListening()
    },
    resumeDemoPartner(visitorId: string) {
      if (disposed || isDemoVisitor(visitorId)) return
      quietly(() => {
        if (store.getVisitor(visitorId) === null) return
        for (const signal of store.listMySignals(visitorId)) {
          if (signal.status === 'active' && !signal.isDemo && signal.responseCount === 0) {
            afterEmit(visitorId, signal)
          }
        }
        const session = store.exportSession?.(visitorId)
        if (!session) return
        for (const resp of session.responses) {
          const target = store.getSignal(visitorId, resp.signalId)
          if (!target?.isDemo || target.status !== 'active') continue
          if (resp.status === 'pending') {
            afterRespond(visitorId, resp.signalId, { ...resp, responderId: visitorId })
          } else if (resp.status === 'accepted' && store.getMeetRoom(visitorId, resp.signalId) === null) {
            quietly(() => {
              const room = store.accept(target.initiator.id, resp.id)
              openRoom(room.id, target.initiator.id)
            })
          }
        }
      })
    },
  }
}
