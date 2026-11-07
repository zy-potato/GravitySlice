import { createMemoryStore } from './store'

export * from './store'

/** 默认单例：比赛版前端与演示数据统一走这个内存 store */
export const store = createMemoryStore()
