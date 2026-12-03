/**
 * 界面唯一数据转发代理（DATA §11.1、§41.5）：
 * 零依赖 store.ts、site.ts 与 api.ts，让 VITE_DATA_MODE=api 构建彻底剥离本机内存/演示实现。
 */
import type { DataApi } from './constants'
import { DataError } from './errors'

let current: DataApi | null = null

function active(): DataApi {
  if (!current) throw new DataError('数据层尚未初始化', 'internal')
  return current
}

/** 切换 data 转发到的实现；装配由前端适配文件做，src/data 不读构建变量 */
export function configureData(api: DataApi): void {
  current = api
}

/** 界面唯一入口：稳定对象，每次调用转发给当前实现（90 个方法） */
export const data: DataApi = {
  ensureVisitor: (...a) => active().ensureVisitor(...a),
  getVisitor: (...a) => active().getVisitor(...a),
  updateVisitorName: (...a) => active().updateVisitorName(...a),
  getNearbySignals: (...a) => active().getNearbySignals(...a),
  emitSignal: (...a) => active().emitSignal(...a),
  collapseSignal: (...a) => active().collapseSignal(...a),
  extendSignal: (...a) => active().extendSignal(...a),
  getSignal: (...a) => active().getSignal(...a),
  listMySignals: (...a) => active().listMySignals(...a),
  respond: (...a) => active().respond(...a),
  withdrawResponse: (...a) => active().withdrawResponse(...a),
  listResponses: (...a) => active().listResponses(...a),
  accept: (...a) => active().accept(...a),
  decline: (...a) => active().decline(...a),
  getMeetRoom: (...a) => active().getMeetRoom(...a),
  getMeetRoomById: (...a) => active().getMeetRoomById(...a),
  listMyMeetRooms: (...a) => active().listMyMeetRooms(...a),
  getMeetRoomSnapshot: (...a) => active().getMeetRoomSnapshot(...a),
  listMeetMessages: (...a) => active().listMeetMessages(...a),
  sendMeetMessage: (...a) => active().sendMeetMessage(...a),
  leaveMeetRoom: (...a) => active().leaveMeetRoom(...a),
  report: (...a) => active().report(...a),
  block: (...a) => active().block(...a),
  wishBuddy: (...a) => active().wishBuddy(...a),
  listBuddies: (...a) => active().listBuddies(...a),
  removeBuddy: (...a) => active().removeBuddy(...a),
  searchPlaces: (...a) => active().searchPlaces(...a),
  createPost: (...a) => active().createPost(...a),
  listPosts: (...a) => active().listPosts(...a),
  getPost: (...a) => active().getPost(...a),
  deletePost: (...a) => active().deletePost(...a),
  setPostLike: (...a) => active().setPostLike(...a),
  setPostFavorite: (...a) => active().setPostFavorite(...a),
  listMarkedPosts: (...a) => active().listMarkedPosts(...a),
  createComment: (...a) => active().createComment(...a),
  deleteComment: (...a) => active().deleteComment(...a),
  listComments: (...a) => active().listComments(...a),
  listReplies: (...a) => active().listReplies(...a),
  setCommentLike: (...a) => active().setCommentLike(...a),
  getAccount: (...a) => active().getAccount(...a),
  sendAuthCode: (...a) => active().sendAuthCode(...a),
  authenticateWithCode: (...a) => active().authenticateWithCode(...a),
  upgradeGuestAccount: (...a) => active().upgradeGuestAccount(...a),
  bindIdentity: (...a) => active().bindIdentity(...a),
  verifyOldIdentityForRebind: (...a) => active().verifyOldIdentityForRebind(...a),
  rebindIdentity: (...a) => active().rebindIdentity(...a),
  unbindIdentity: (...a) => active().unbindIdentity(...a),
  updateProfile: (...a) => active().updateProfile(...a),
  checkSliceIdAvailability: (...a) => active().checkSliceIdAvailability(...a),
  adminAssignSliceId: (...a) => active().adminAssignSliceId(...a),
  requestAccountDeletion: (...a) => active().requestAccountDeletion(...a),
  cancelAccountDeletion: (...a) => active().cancelAccountDeletion(...a),
  setPassword: (...a) => active().setPassword(...a),
  loginWithPassword: (...a) => active().loginWithPassword(...a),
  resetPassword: (...a) => active().resetPassword(...a),
  getUserProfile: (...a) => active().getUserProfile(...a),
  listUserPosts: (...a) => active().listUserPosts(...a),
  followUser: (...a) => active().followUser(...a),
  unfollowUser: (...a) => active().unfollowUser(...a),
  listFollows: (...a) => active().listFollows(...a),
  getSocialCounts: (...a) => active().getSocialCounts(...a),
  getSocialRelations: (...a) => active().getSocialRelations(...a),
  listNotifications: (...a) => active().listNotifications(...a),
  getNotificationUnread: (...a) => active().getNotificationUnread(...a),
  markNotificationsRead: (...a) => active().markNotificationsRead(...a),
  getNotificationSettings: (...a) => active().getNotificationSettings(...a),
  setNotificationSettings: (...a) => active().setNotificationSettings(...a),
  getCommentContext: (...a) => active().getCommentContext(...a),
  getDirectPeerState: (...a) => active().getDirectPeerState(...a),
  listDirectConversations: (...a) => active().listDirectConversations(...a),
  getDirectConversation: (...a) => active().getDirectConversation(...a),
  listDirectMessages: (...a) => active().listDirectMessages(...a),
  sendDirectMessage: (...a) => active().sendDirectMessage(...a),
  markDirectConversationRead: (...a) => active().markDirectConversationRead(...a),
  ignoreDirectRequest: (...a) => active().ignoreDirectRequest(...a),
  deleteDirectConversation: (...a) => active().deleteDirectConversation(...a),
  getDmUnread: (...a) => active().getDmUnread(...a),
  getDmRequestPolicy: (...a) => active().getDmRequestPolicy(...a),
  setDmRequestPolicy: (...a) => active().setDmRequestPolicy(...a),
  unblock: (...a) => active().unblock(...a),
  listBlockedUsers: (...a) => active().listBlockedUsers(...a),
  getPrivacySettings: (...a) => active().getPrivacySettings(...a),
  setPrivacySettings: (...a) => active().setPrivacySettings(...a),
  searchUsers: (...a) => active().searchUsers(...a),
  searchPosts: (...a) => active().searchPosts(...a),
  getSearchTrending: (...a) => active().getSearchTrending(...a),
  editPost: (...a) => active().editPost(...a),
  recordPostView: (...a) => active().recordPostView(...a),
  getMyFootprint: (...a) => active().getMyFootprint(...a),
  submitPostFeedback: (...a) => active().submitPostFeedback(...a),
}
