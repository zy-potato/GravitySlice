import type { DataStore } from './store'

type Async<F> = F extends (...args: infer A) => infer R ? (...args: A) => Promise<R> : never

/** DataStore 去掉 seed 后，每个方法改为返回 Promise；错误以 DataError reject */
export type DataApi = { [K in Exclude<keyof DataStore, 'seed'>]: Async<DataStore[K]> }

/** local 模式：逐个方法 async 透传（同步抛错 → reject 原样 DataError）；不暴露 seed/prune */
export function createLocalApi(store: DataStore): DataApi {
  return {
    ensureVisitor: async (...a) => store.ensureVisitor(...a),
    getVisitor: async (...a) => store.getVisitor(...a),
    updateVisitorName: async (...a) => store.updateVisitorName(...a),
    getNearbySignals: async (...a) => store.getNearbySignals(...a),
    emitSignal: async (...a) => store.emitSignal(...a),
    collapseSignal: async (...a) => store.collapseSignal(...a),
    getSignal: async (...a) => store.getSignal(...a),
    listMySignals: async (...a) => store.listMySignals(...a),
    respond: async (...a) => store.respond(...a),
    listResponses: async (...a) => store.listResponses(...a),
    accept: async (...a) => store.accept(...a),
    decline: async (...a) => store.decline(...a),
    getMeetRoom: async (...a) => store.getMeetRoom(...a),
    getMeetRoomById: async (...a) => store.getMeetRoomById(...a),
    listMyMeetRooms: async (...a) => store.listMyMeetRooms(...a),
    getMeetRoomSnapshot: async (...a) => store.getMeetRoomSnapshot(...a),
    listMeetMessages: async (...a) => store.listMeetMessages(...a),
    sendMeetMessage: async (...a) => store.sendMeetMessage(...a),
    report: async (...a) => store.report(...a),
    block: async (...a) => store.block(...a),
    wishBuddy: async (...a) => store.wishBuddy(...a),
    listBuddies: async (...a) => store.listBuddies(...a),
    removeBuddy: async (...a) => store.removeBuddy(...a),
    searchPlaces: async (...a) => store.searchPlaces(...a),
    createPost: async (...a) => store.createPost(...a),
    listPosts: async (...a) => store.listPosts(...a),
    getPost: async (...a) => store.getPost(...a),
    deletePost: async (...a) => store.deletePost(...a),
    setPostLike: async (...a) => store.setPostLike(...a),
    setPostFavorite: async (...a) => store.setPostFavorite(...a),
    listMarkedPosts: async (...a) => store.listMarkedPosts(...a),
    createComment: async (...a) => store.createComment(...a),
    deleteComment: async (...a) => store.deleteComment(...a),
    listComments: async (...a) => store.listComments(...a),
    listReplies: async (...a) => store.listReplies(...a),
    getAccount: async (...a) => store.getAccount(...a),
    sendAuthCode: async (...a) => store.sendAuthCode(...a),
    authenticateWithCode: async (...a) => store.authenticateWithCode(...a),
    upgradeGuestAccount: async (...a) => store.upgradeGuestAccount(...a),
    bindIdentity: async (...a) => store.bindIdentity(...a),
    verifyOldIdentityForRebind: async (...a) => store.verifyOldIdentityForRebind(...a),
    rebindIdentity: async (...a) => store.rebindIdentity(...a),
    unbindIdentity: async (...a) => store.unbindIdentity(...a),
    updateProfile: async (...a) => store.updateProfile(...a),
    checkSliceIdAvailability: async (...a) => store.checkSliceIdAvailability(...a),
    adminAssignSliceId: async (...a) => store.adminAssignSliceId(...a),
    requestAccountDeletion: async (...a) => store.requestAccountDeletion(...a),
    cancelAccountDeletion: async (...a) => store.cancelAccountDeletion(...a),
  }
}
