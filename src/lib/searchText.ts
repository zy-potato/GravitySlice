/**
 * 搜索文本工具（DATA §37.1）：searchPosts 与附近页档内筛选共用同一口径。
 * 平台无关：纯 TypeScript，零 DOM / 存储依赖。
 */

/**
 * 看不见的字符（DATA §25.1）：能凑字数、拆开敏感词、反转显示顺序。
 * 直接从文本里去掉：软连字符、组合用字形连接符、阿拉伯字母标记、韩文填充符、蒙古文元音分隔符、
 * 零宽空格与零宽不连字、方向标记与双向控制字符、词连接符与不可见运算符、BOM、语言标签。
 * 带 g 标志，只用于 String.prototype.replace（不要拿它做 test/exec，避免 lastIndex 状态）。
 */
export const STRIPPED_CHARS =
  /\u034F|\u17B4|\u17B5|[\u00AD\u061C\u115F\u1160\u180E\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u2800\u3164\uFEFF\uFFA0\u{E0000}-\u{E001F}]/gu

/** 组成表情的字符（零宽连接符、变体选择符、旗帜标签字符）：搜索词与被搜文本两边都去掉，才对得上（code-v1.1-5 L-4） */
const EMOJI_GLUE = /\u200D|[\uFE00-\uFE0F]|[\u{E0020}-\u{E007F}]/gu

/** 空格分出的关键词最多取前 5 个（去重后），其余忽略 */
export const POST_SEARCH_TERMS_MAX = 5

/** 去掉 STRIPPED_CHARS → 连续空白压成一个空格 → 去首尾空白 */
export function normalizeSearchQuery(raw: string): string {
  if (typeof raw !== 'string') return ''
  return raw.replace(STRIPPED_CHARS, '').replace(/\s+/g, ' ').trim()
}

/** 按空格切分 → 小写 → 去重（保留首次出现的顺序）→ 取前 POST_SEARCH_TERMS_MAX 个 */
export function searchTerms(normalized: string): string[] {
  if (typeof normalized !== 'string') return []
  const out: string[] = []
  for (const part of normalized.split(/\s+/)) {
    if (part === '') continue
    const term = part.replace(EMOJI_GLUE, '').toLowerCase()
    if (term === '' || out.includes(term)) continue
    out.push(term)
    if (out.length >= POST_SEARCH_TERMS_MAX) break
  }
  return out
}

/** haystack 去 STRIPPED_CHARS 并小写后，每个词都是子串才算命中（AND）；terms 为空返回 true */
export function matchesAllTerms(haystack: string, terms: string[]): boolean {
  if (terms.length === 0) return true
  const text = (typeof haystack === 'string' ? haystack : '').replace(STRIPPED_CHARS, '').replace(EMOJI_GLUE, '').toLowerCase()
  return terms.every((term) => text.includes(term))
}
