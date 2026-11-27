/**
 * 广场轻量自由话题标签提取与过滤工具（V1.2-4 P6）。
 * 平台无关：纯 TypeScript，零 React / DOM / window / 存储依赖。
 */
import { STRIPPED_CHARS } from './searchText'

export const POST_TAGS_MAX = 5
export const POST_TAG_MAX_LEN = 16

const TAG_TOKEN_RE = /#([^\s#.,!?;:，。！？；：、()（）【】[\]{}"'“”‘’<>《》]+)/gu

/**
 * 从正文中提取最多 POST_TAGS_MAX 个去重后的轻量 `#话题`（不含 `#` 前缀）。
 * 按首次出现顺序保留原始大小写展示，去重时不区分大小写，单标签最长 POST_TAG_MAX_LEN 码点。
 */
export function extractPostTags(text: string): string[] {
  if (typeof text !== 'string' || !text) return []
  const cleaned = text.replace(STRIPPED_CHARS, '')
  const out: string[] = []
  const seen = new Set<string>()
  TAG_TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = TAG_TOKEN_RE.exec(cleaned)) !== null) {
    const raw = (match[1] ?? '').trim()
    if (!raw) continue
    const cps = [...raw]
    if (cps.length === 0 || cps.length > POST_TAG_MAX_LEN) continue
    const key = raw.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(raw)
    if (out.length >= POST_TAGS_MAX) break
  }
  return out
}

/**
 * 规整外部传入的 tag 查询参数（允许带或不带前导 `#`）；非法或超长返回 null，空值返回 null。
 */
export function normalizeTagFilter(raw: unknown): { value: string | null; valid: boolean } {
  if (raw === undefined || raw === null || raw === '') return { value: null, valid: true }
  if (typeof raw !== 'string') return { value: null, valid: false }
  const stripped = raw.replace(STRIPPED_CHARS, '').trim().replace(/^#+/, '').trim()
  if (!stripped) return { value: null, valid: true }
  if ([...stripped].length > POST_TAG_MAX_LEN || /\s/.test(stripped)) {
    return { value: null, valid: false }
  }
  return { value: stripped, valid: true }
}
