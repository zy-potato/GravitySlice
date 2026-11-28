/**
 * 一期内置几何表情 `[gs:code]`（V1.2-5，docs/data/v1.2-5-realtime.md §6.1）。
 * 平台无关：纯 TypeScript，零 DOM；渲染层（SVG sprite）在 src/components/GsEmojiText.tsx。
 *
 * 存储即原文：短码作为普通文本入库，字数、敏感词、搜索都按原文算；这里只负责「怎么显示」。
 * 本文件进首包（附近页信号一句话），写得尽量短：表只存一串字符串，运行时拆开。
 */

export type GsEmojiCode =
  | 'wave' | 'ok' | 'thanks' | 'sorry'
  | 'haha' | 'wait' | 'onway' | 'here'
  | 'highfive' | 'gravity' | 'walk' | 'coffee'
  | 'meal' | 'hoop' | 'shuttle' | 'game'

export type GsEmojiToken = { kind: 'text'; text: string } | { kind: 'emoji'; code: GsEmojiCode; label: string }

/** 顺序即选择器网格顺序（4×4，按行） */
export const GS_EMOJI: readonly { code: GsEmojiCode; label: string }[] = (
  'wave招手 ok好的 thanks谢谢 sorry抱歉 haha哈哈 wait稍等 onway在路上 here到了 highfive击掌 gravity引力 walk放风 coffee咖啡 meal饭搭子 hoop篮球 shuttle羽毛球 game开黑'
)
  .split(' ')
  .map((s) => {
    const n = s.search(/[^a-z]/)
    return { code: s.slice(0, n) as GsEmojiCode, label: s.slice(n) }
  })

const LABELS = new Map(GS_EMOJI.map((e) => [e.code as string, e.label]))

/** 单条文本里最多画成图形的个数，超出按原文（防渲染放大） */
export const GS_EMOJI_MAX = 30

/**
 * 前后紧贴的 `[` / `]` 一并捕获：短码外面再套一层方括号（双层括号、短码里嵌短码）这类写法整段保持原文。
 * 不用后行断言（老 Safari 解析正则字面量会直接抛错，拖垮整个首包）。
 */
const RE = /(\[?)\[gs:([a-z]{2,10})\](\]?)/g

/** 只识别白名单内的 `[gs:code]`；未知短码、大小写不符、嵌套或残缺一律保持原文 */
export function parseGsEmoji(text: string): GsEmojiToken[] {
  const out: GsEmojiToken[] = []
  const push = (t: string) => {
    const last = out[out.length - 1]
    if (last?.kind === 'text') last.text += t
    else if (t) out.push({ kind: 'text', text: t })
  }
  let at = 0
  let n = 0
  for (const m of text.matchAll(RE)) {
    const label = LABELS.get(m[2]!)
    push(text.slice(at, m.index))
    at = m.index + m[0].length
    if (m[1] || m[3] || !label || n >= GS_EMOJI_MAX) push(m[0])
    else {
      n++
      out.push({ kind: 'emoji', code: m[2] as GsEmojiCode, label })
    }
  }
  push(text.slice(at))
  return out
}

/** 纯文本场景（系统通知、aria-label、标题、预览拼接）：`[gs:coffee]` → `[咖啡]` */
export function gsEmojiToPlain(text: string): string {
  return text.includes('[gs:')
    ? parseGsEmoji(text)
        .map((t) => (t.kind === 'text' ? t.text : `[${t.label}]`))
        .join('')
    : text
}

export function gsEmojiShortcode(code: GsEmojiCode): string {
  return `[gs:${code}]`
}
