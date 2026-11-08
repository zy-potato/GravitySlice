import type { SliceKey } from '@/data'

export type { SliceKey }

export interface SliceMeta {
  key: SliceKey
  name: string
  /** 6px 低饱和色点，唯一区分手段，不给整块上色 */
  dot: string
}

/** 切片顺序与名称同 src/data 的 SLICES；色点是纯界面信息，只放这里 */
export const SLICES: readonly SliceMeta[] = [
  { key: 'fresh-air', name: '下楼放风', dot: '#7FA3A0' },
  { key: 'coffee', name: '咖啡', dot: '#9C7F63' },
  { key: 'meal', name: '饭搭子', dot: '#C9A15F' },
  { key: 'basketball', name: '篮球', dot: '#C4764E' },
  { key: 'badminton', name: '羽毛球', dot: '#8AA878' },
  { key: 'gaming', name: '开黑', dot: '#7C87A8' },
]

export function sliceMeta(key: SliceKey): SliceMeta {
  return SLICES.find((s) => s.key === key) ?? SLICES[0]!
}

/** SliceBar 中每个 tab 的 DOM id，供 tabpanel 的 aria-labelledby 引用 */
export function sliceTabId(key: SliceKey): string {
  return `slice-tab-${key}`
}
