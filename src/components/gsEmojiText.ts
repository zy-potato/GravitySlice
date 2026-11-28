import { createElement as h } from 'react'
import { parseGsEmoji } from '@/lib/gsEmoji'

/**
 * 行内几何表情（DESIGN §17）：`[gs:code]` 画成 sprite 里的图形，其余原样输出。
 * 图形数据在 public/emoji/gs-emoji.svg（<use href> 引用，不进 JS）；尺寸 / 对齐在 index.css `.gs-emoji`。
 * 首包里的附近页、右栏经 useGsEmoji 按需加载本模块（渲染与纯文本转换一个分块拿齐）。刻意写成 .ts、用 createElement 而不写 JSX：
 * 本模块单独成块时不引入 jsx-runtime，免得打包器把首包里的 jsx-runtime / clsx 共享块重新拆分（实测多 0.2KB）。
 */
export function GsEmojiText({ text }: { text: string }) {
  return text.includes('[gs:')
    ? parseGsEmoji(text).map((t, i) => (t.kind === 'text' ? t.text : h(GsEmoji, { key: i, code: t.code, label: t.label })))
    : text
}

/** 每个表情是一张有名字的图：读屏念中文名（「咖啡」） */
function GsEmoji({ code, label }: { code: string; label: string }) {
  return h(
    'svg',
    { role: 'img', 'aria-label': label, className: 'gs-emoji' },
    h('use', { href: `/emoji/gs-emoji.svg#gs-${code}` }),
  )
}

// 界面侧统一从这里取表情工具：解析器与渲染落在同一个分块（少一个分块与预加载清单项）
export { GS_EMOJI, gsEmojiShortcode, gsEmojiToPlain, type GsEmojiCode } from '@/lib/gsEmoji'
