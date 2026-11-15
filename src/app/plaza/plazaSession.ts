import type { PostView, SliceKey } from '@/data'
import { clearDemoPosts, ensureDemoPosts } from '@/demo'

/**
 * 广场的会话内记忆（只在内存，刷新即清）：筛选条件、上一次的列表、从哪张卡片点进详情。
 * 从详情返回时列表立刻有内容，滚动位置与焦点回到那张卡片。
 */
export type PostSort = 'latest' | 'hot'

export interface PlazaFilters {
  /** null = 全部城市 */
  cityId: string | null
  /** null = 全部话题 */
  slice: SliceKey | null
  sort: PostSort
}

export const plazaSession: {
  filters: PlazaFilters | null
  /** 用户自己改过城市：之后原点变了也不再跟着改 */
  cityTouched: boolean
  lastList: { key: string; items: PostView[] } | null
  /** 点进详情的那张卡片与当时的滚动位置；回到列表用掉即清 */
  returnTo: { postId: string; scrollY: number } | null
} = {
  filters: null,
  cityTouched: false,
  lastList: null,
  returnTo: null,
}

export function listKey(filters: PlazaFilters, demoHidden: boolean): string {
  return `${filters.cityId ?? '*'}|${filters.slice ?? '*'}|${filters.sort}|${demoHidden ? 'nodemo' : 'demo'}`
}

/**
 * 演示帖与当前城市、「隐藏演示数据」开关同步（DATA §20.3）：ensureDemoPosts 本身幂等，同城重复调用不重建；
 * 隐藏时清掉。附近页与广场共用 gs.demoHidden。
 */
export function syncDemoPosts(cityId: string | null, hidden: boolean): void {
  if (hidden) clearDemoPosts()
  else ensureDemoPosts({ cityId })
}
