/** 本地小词表，M0 兜底用；线上站点实现应叠加平台侧内容审核。 */
const SENSITIVE_WORDS: readonly string[] = [
  '赌博',
  '赌场',
  '百家乐',
  '六合彩',
  '赌球',
  '色情',
  '裸聊',
  '援交',
  '招嫖',
  '一夜情',
  '代开发票',
  '办证',
  '刻章',
  '无抵押贷款',
  '枪支',
  '弹药',
  '军火',
  '毒品',
  '冰毒',
  '海洛因',
  '大麻',
  '迷奸',
  '迷药',
  '刷单',
  '传销',
]

/** 返回第一个命中的敏感词；未命中返回 null。 */
export function containsSensitive(text: string): string | null {
  for (const word of SENSITIVE_WORDS) {
    if (text.includes(word)) return word
  }
  return null
}
