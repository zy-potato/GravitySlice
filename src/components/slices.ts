export type SliceKey =
  | 'fresh-air'
  | 'coffee'
  | 'meal'
  | 'basketball'
  | 'badminton'
  | 'gaming'

export interface SliceMeta {
  key: SliceKey
  name: string
  /** 6px 低饱和色点，唯一区分手段，不给整块上色 */
  dot: string
}

/** M0 展示用写死数据；正式数据以 src/data 为准 */
export const SLICES: readonly SliceMeta[] = [
  { key: 'fresh-air', name: '下楼放风', dot: '#7FA3A0' },
  { key: 'coffee', name: '咖啡', dot: '#9C7F63' },
  { key: 'meal', name: '饭搭子', dot: '#C9A15F' },
  { key: 'basketball', name: '篮球', dot: '#C4764E' },
  { key: 'badminton', name: '羽毛球', dot: '#8AA878' },
  { key: 'gaming', name: '开黑', dot: '#7C87A8' },
]
