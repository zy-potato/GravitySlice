import { createLocalApi } from './api'
import { createMemoryStore } from './store'

export * from './store'
export * from './api'

/** 默认单例：同步 store 只给 src/demo 与 tests 使用 */
export const store = createMemoryStore()

/** 界面唯一入口：local 模式 = 内存 store 的异步包装（站点模式 M2-4 接入） */
export const data = createLocalApi(store)
