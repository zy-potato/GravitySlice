/** 接头房间的快捷短语（DATA §15.3）：固定 5 条，按碰面高频顺序排列，点一下直接发送。平台无关，以后搬到 App 直接复用 */
export const MEET_PHRASES: readonly string[] = ['马上到', '在哪碰头？', '等我 3 分钟', '我到了', '看到你了']

/** 一条消息最多多少字（DATA §5，按码点计） */
export const MEET_MESSAGE_MAX = 40

/** 按码点计数，与数据层 [...text].length 口径一致；数据层先去掉首尾空白再计 */
export function messageLength(text: string): number {
  return [...text.trim()].length
}
