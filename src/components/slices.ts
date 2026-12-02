import type { SliceKey } from '@/data'

export type { SliceKey }

export interface SliceMeta {
  key: SliceKey
  name: string
  /** 图标色：主题令牌（深浅色各一值，见 index.css 与 DESIGN §1.4）。只给图标上色，不给整块上色 */
  color: string
}

/** 切片顺序与名称同 src/data 的 SLICES；图标色是纯界面信息，只放这里 */
export const SLICES: readonly SliceMeta[] = [
  { key: 'fresh-air', name: '下楼放风', color: 'var(--slice-fresh-air)' },
  { key: 'coffee', name: '咖啡', color: 'var(--slice-coffee)' },
  { key: 'meal', name: '饭搭子', color: 'var(--slice-meal)' },
  { key: 'basketball', name: '篮球', color: 'var(--slice-basketball)' },
  { key: 'badminton', name: '羽毛球', color: 'var(--slice-badminton)' },
  { key: 'gaming', name: '开黑', color: 'var(--slice-gaming)' },
  { key: 'other', name: '其他', color: 'var(--slice-other)' },
]

export function sliceMeta(key: SliceKey): SliceMeta {
  return SLICES.find((s) => s.key === key) ?? SLICES[0]!
}

/** SliceBar 中每个 tab 的 DOM id，供 tabpanel 的 aria-labelledby 引用 */
export function sliceTabId(key: SliceKey): string {
  return `slice-tab-${key}`
}
