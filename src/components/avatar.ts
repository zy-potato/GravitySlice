/**
 * 访客头像几何（DESIGN §5.3）：按 avatarSeed 确定性地选「色调 × 构图 × 旋转」，不画人脸。
 * 平台无关：不引用 React / DOM，只输出图元数据；以后搬到 react-native-svg 只换渲染层（VisitorAvatar.tsx）。
 *
 * 视窗 40×40，底为半径 20 的整圆；前景单色，同一头像只用一个色调（底 = 该色调淡化，前景 = 该色调本色）。
 * 色调复用六个切片色相（与切片图标同族、深浅色已调过对比），在头像里不表示任何话题。
 */
import type { SliceKey } from '@/data'

export const AVATAR_VIEWBOX = '0 0 40 40'
export const AVATAR_CENTER = 20

/** 6 个色调：顺序固定，改顺序会让所有人的头像换色 */
export const AVATAR_TONES: readonly SliceKey[] = ['fresh-air', 'coffee', 'meal', 'basketball', 'badminton', 'gaming']

export type AvatarPrimitive =
  | { kind: 'dot'; cx: number; cy: number; r: number }
  | { kind: 'fill'; d: string }
  /** width 缺省为 AVATAR_STROKE；粗线（胶囊）单独给 */
  | { kind: 'stroke'; d: string; width?: number }

/** 线条图元的线宽（视窗单位）：40 视窗下 2.5 ≈ 头像 32px 时 2px、20px 时 1.25px */
export const AVATAR_STROKE = 2.5

/**
 * 6 种构图，只用「点、圆面、环、胶囊」组成；不直接用品牌标识的轨道（头像代表人，不代表产品）；
 * 主体落在圆心 15 单位以内，任意旋转都不出圆。刻意不用条纹、Wi-Fi 弧、居中竖排的点——它们会被读成「禁用」「信号」「感叹号」。
 * 每种构图只在自己的旋转表（SHAPE_ROTATIONS）里转，剔除会读成具象符号的角度。
 * 顺序固定，改顺序会让所有人的头像换形。
 */
export const AVATAR_SHAPES: readonly (readonly AvatarPrimitive[])[] = [
  // 0 叠影：一颗实心点与一个空心环相叠（两个人的交集）；不用品牌标识的轨道，20px 下也不会和「附近」的雷达图标撞形
  [
    { kind: 'dot', cx: 16, cy: 20, r: 6.5 },
    { kind: 'stroke', d: 'M30.5 20A6.5 6.5 0 1 1 17.5 20A6.5 6.5 0 1 1 30.5 20' },
  ],
  // 1 半圆：半圆面 + 斜下方一颗小点
  [
    { kind: 'fill', d: 'M9 20A11 11 0 0 1 31 20Z' },
    { kind: 'dot', cx: 27, cy: 27.5, r: 2.75 },
  ],
  // 2 双星：一大一小两颗点（连线约 30°，见下）
  [
    { kind: 'dot', cx: 16, cy: 23, r: 7 },
    { kind: 'dot', cx: 28.5, cy: 15.5, r: 3.5 },
  ],
  // 3 连珠：三颗递减的点排成一条约 30° 的斜线
  [
    { kind: 'dot', cx: 13.5, cy: 24, r: 4.5 },
    { kind: 'dot', cx: 22, cy: 19, r: 3 },
    { kind: 'dot', cx: 29.5, cy: 15, r: 2.5 },
  ],
  // 4 胶囊：一段约 30° 的粗圆头线 + 一颗点
  [
    { kind: 'stroke', d: 'M12.5 24.5L24.5 17.5', width: 7 },
    { kind: 'dot', cx: 27, cy: 28, r: 3 },
  ],
  // 5 四分：四分之一圆面 + 一颗点
  [
    { kind: 'fill', d: 'M19 21V9A12 12 0 0 1 31 21Z' },
    { kind: 'dot', cx: 13.5, cy: 26.5, r: 3.5 },
  ],
]

export interface AvatarSpec {
  tone: SliceKey
  shape: readonly AvatarPrimitive[]
  /** 绕圆心旋转的角度，取自该构图的旋转表（SHAPE_ROTATIONS） */
  rotate: number
}

/** FNV-1a 32 位 + murmur3 收尾混合：相近的种子也会落到不同的组合 */
export function hashSeed(seed: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return h >>> 0
}

/**
 * 每种构图可用的旋转角（度），下标与 AVATAR_SHAPES 一一对应。剔除会读成具象符号的角度：
 * 叠影只取对角（横平像开关、竖直像「♀」）；半圆去掉 135/180/225（碗口朝上 + 一点 = 笑脸）；
 * 斜线类 2/3/4 原本斜 -30°，只取 0/60/180/240（连线偏离水平 ±30°，永不竖直成「i」「!」）；四分去掉 315（扇面朝上 + 点在下 = Wi-Fi）。
 * 顺序与内容固定，改动会让所有人的头像变样。
 */
const SHAPE_ROTATIONS: readonly (readonly number[])[] = [
  [45, 135, 225, 315],
  [0, 45, 90, 270, 315],
  [0, 60, 180, 240],
  [0, 60, 180, 240],
  [0, 60, 180, 240],
  [0, 45, 90, 135, 180, 225, 270],
]

/** 不同头像的总数：6 色调 × 28 档 = 168 */
export const AVATAR_COMBINATIONS = AVATAR_TONES.length * SHAPE_ROTATIONS.reduce((sum, r) => sum + r.length, 0)

/** 任意字符串都能得到头像（演示访客的种子不是 8 位格式也照常绘制）；同一种子永远得到同一头像 */
export function avatarSpec(seed: string): AvatarSpec {
  const h = hashSeed(seed)
  const shapeIndex = Math.floor(h / 8) % AVATAR_SHAPES.length
  const rotations = SHAPE_ROTATIONS[shapeIndex]!
  return {
    tone: AVATAR_TONES[h % AVATAR_TONES.length]!,
    shape: AVATAR_SHAPES[shapeIndex]!,
    rotate: rotations[Math.floor(h / 64) % rotations.length]!,
  }
}
