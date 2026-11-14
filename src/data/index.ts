import { createLocalApi, type DataApi } from './api'
import { createMemoryStore } from './store'

export * from './store'
export * from './api'
export * from './site'

/** 默认单例：同步 store 只给 src/demo 与 tests 使用 */
export const store = createMemoryStore()

/** local 模式实现：内存 store 的异步包装；站点模式下也是演示数据来源与退回本机时的目标（DATA §13.3） */
export const localData: DataApi = createLocalApi(store)

let current: DataApi = localData

/** 切换 data 转发到的实现；装配由前端适配文件做，src/data 不读构建变量 */
export function configureData(api: DataApi): void {
  current = api
}

/** 界面唯一入口：稳定对象，每次调用转发给当前实现（缺省 localData） */
export const data: DataApi = {
  ensureVisitor: (...a) => current.ensureVisitor(...a),
  getVisitor: (...a) => current.getVisitor(...a),
  updateVisitorName: (...a) => current.updateVisitorName(...a),
  getNearbySignals: (...a) => current.getNearbySignals(...a),
  emitSignal: (...a) => current.emitSignal(...a),
  collapseSignal: (...a) => current.collapseSignal(...a),
  getSignal: (...a) => current.getSignal(...a),
  listMySignals: (...a) => current.listMySignals(...a),
  respond: (...a) => current.respond(...a),
  listResponses: (...a) => current.listResponses(...a),
  accept: (...a) => current.accept(...a),
  decline: (...a) => current.decline(...a),
  getMeetRoom: (...a) => current.getMeetRoom(...a),
  getMeetRoomById: (...a) => current.getMeetRoomById(...a),
  listMyMeetRooms: (...a) => current.listMyMeetRooms(...a),
  getMeetRoomSnapshot: (...a) => current.getMeetRoomSnapshot(...a),
  listMeetMessages: (...a) => current.listMeetMessages(...a),
  sendMeetMessage: (...a) => current.sendMeetMessage(...a),
  report: (...a) => current.report(...a),
  block: (...a) => current.block(...a),
  wishBuddy: (...a) => current.wishBuddy(...a),
  listBuddies: (...a) => current.listBuddies(...a),
  removeBuddy: (...a) => current.removeBuddy(...a),
  searchPlaces: (...a) => current.searchPlaces(...a),
}
