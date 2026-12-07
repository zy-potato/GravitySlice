import type { VisitorPublic } from '@/data'

/**
 * 文本框内正在输入的 `@关键词` 触发区间（B4 评论 / D2 发帖与编辑共用）。
 * 纯逻辑模块，零 DOM / React 依赖，便于单测直接覆盖边界用例。
 */
export interface ActiveMentionTrigger {
  /** `@` 字符所在下标（包含） */
  start: number
  /** 当前光标下标（不包含） */
  end: number
  /** `@` 之后到光标之前的筛选关键词（可能为空串） */
  query: string
}

/** 单个 `@关键词` 最大回溯跨度（超过即视为普通正文而非提及联想） */
const MAX_MENTION_QUERY_SPAN = 24

/**
 * 从当前文本与光标位置向前查找正在键入的 `@关键词`：
 * - 遇到空白/换行停止；
 * - 若 `@` 紧跟在英文字母/数字/邮箱允许字符后（如 `foo@bar.com`），不误触发联想；
 * - 中文字符后紧跟 `@`（如 `晚上一起@小`）正常触发。
 */
export function findActiveMentionQuery(text: string, caret: number): ActiveMentionTrigger | null {
  if (!text || caret <= 0 || caret > text.length) return null
  const minIndex = Math.max(0, caret - MAX_MENTION_QUERY_SPAN - 1)
  for (let i = caret - 1; i >= minIndex; i -= 1) {
    const ch = text[i]!
    if (/\s/.test(ch)) return null
    if (ch === '@' || ch === '＠') {
      if (i > 0 && /[A-Za-z0-9._+-]/.test(text[i - 1]!)) return null
      return {
        start: i,
        end: caret,
        query: text.slice(i + 1, caret),
      }
    }
  }
  return null
}

/** 按昵称或引力号子串（不区分大小写）筛选可 `@` 的互关/搭子候选 */
export function filterMentionCandidates(candidates: readonly VisitorPublic[], query: string): VisitorPublic[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...candidates]
  return candidates.filter(
    (u) => u.name.toLowerCase().includes(q) || (typeof u.sliceId === 'string' && u.sliceId.toLowerCase().includes(q)),
  )
}

/**
 * 从文本框中移除刚刚触发的 `@关键词` 片段（因所选用户以结构化 chip + `mentionIds` 传递，
 * 渲染层会直接输出可点击的 `@昵称`，去掉原始触发词避免正文重复出现两遍 `@昵称`）。
 */
export function stripMentionTrigger(
  text: string,
  trigger: ActiveMentionTrigger,
): { nextText: string; nextCaret: number } {
  const before = text.slice(0, trigger.start)
  const after = text.slice(trigger.end)
  return {
    nextText: `${before}${after}`,
    nextCaret: before.length,
  }
}

/** 无序集合比对：判断两组提及用户的 ID 集合是否一致（编辑态脏检测与防白扣编辑次数） */
export function sameMentionIdSet(a: readonly { id: string }[], b: readonly { id: string }[]): boolean {
  if (a.length !== b.length) return false
  const setA = new Set(a.map((item) => item.id))
  if (setA.size !== b.length) return false
  return b.every((item) => setA.has(item.id))
}
