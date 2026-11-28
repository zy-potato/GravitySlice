import type { CSSProperties, ReactNode } from 'react'
import { clsx as cx } from 'clsx'
import type { PostView } from '@/data'
import { coverTextOf } from '@/app/plaza/postLayout'
import { GsEmojiText } from '@/components/gsEmojiText'

/** 标题按字数分三档（都按封面宽度等比）：档位只看字数，任何宽度下折行一致。≤4 字一行放得下，5–10 字每行 5 字，20 字 4 行 */
function titleSize(text: string) {
  const n = [...text].length
  if (n <= 4) return 'text-[18cqi]'
  if (n <= 10) return 'text-[15cqi]'
  return 'text-[12cqi]'
}

/**
 * 文字封面（DATA §22.3，DESIGN §8 `TextCover`）：没有图片的帖子在瀑布流、网格、详情顶部都用它，固定 3:4。
 * 只有一种样式：纸色实底（--paper）+ 大字，不用渐变，深浅色跟着令牌走。用代码排版，不生成图片。
 *
 * 字号、行高、内边距全部用容器查询单位（cqi = 封面宽的 1%）：整块等比缩放，
 * 同一段字在 375 双列（约 168px）、1280 网格（约 181px）和详情（最宽 432px）里折行位置相同。
 * - 标题：600 / 行高 1.32，均衡折行（不剩孤字），最多 5 行；字号按字数分三档（titleSize），短标题放大，封面不像空占位
 * - 正文开头：9cqi / 500 / 行高 1.55，保留换行，最多 7 行，放不下省略
 * 顶部留 22cqi 的空带：卡片里「演示」放在这里，有没有演示标签字的位置都一样。
 *
 * 封面上的字在别处都有完整的一份（卡片的读屏名、详情的标题与正文），所以整块 aria-hidden，不重复朗读。
 */
export function TextCover({
  post,
  className,
  style,
  badge,
}: {
  post: Pick<PostView, 'title' | 'text'>
  className?: string
  style?: CSSProperties
  /** 叠在左上空带里的标签（卡片里的「演示」） */
  badge?: ReactNode
}) {
  const { source, text } = coverTextOf(post)
  return (
    <span
      aria-hidden
      data-testid="post-text-cover"
      data-source={source}
      className={cx('relative block aspect-[3/4] shrink-0 overflow-hidden bg-paper text-text @container', className)}
      style={style}
    >
      <span className="block px-[10cqi] pt-[22cqi] pb-[10cqi]">
        <span
          className={cx(
            // 不加 block：line-clamp 自带 display: -webkit-box，被 block 盖掉就不截断了
            'break-words',
            source === 'title'
              ? cx('line-clamp-5 leading-[1.32] font-semibold text-balance', titleSize(text))
              : 'line-clamp-7 text-[9cqi] leading-[1.55] font-medium whitespace-pre-line',
          )}
        >
          <GsEmojiText text={text} />
        </span>
      </span>
      {badge ? <span className="absolute top-[7cqi] left-[10cqi] flex">{badge}</span> : null}
    </span>
  )
}
