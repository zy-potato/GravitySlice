import { Link } from 'react-router-dom'
import { Clock, Hash, TrendingUp } from 'lucide-react'
import { clsx as cx } from 'clsx'
import type { TrendingBadge } from '@/data'
import { capNewBadges, type TrendingState } from '@/app/search/trending'
import { categoryLabel } from '@/app/plaza/categories'
import { DemoBadge } from '@/components/DemoBadge'
import { SliceIcon } from '@/components/SliceIcon'
import { sliceMeta } from '@/components/slices'
import type { SliceKey } from '@/data'

/**
 * 搜索探索页（契约 v1.3-4 §4.5）：输入框为空时，最近搜索之下是「广场热榜」（话题 + 帖子）与「同城信号风向」；
 * 输入中给本机联想（历史 + 已拉到的话题，前缀 / 包含匹配），不另开接口、不把没提交的输入发给服务端。
 * 热榜只有排序与「热 / 新」标记，不显示任何数值（契约 §4.1）。
 */

function Badge({ badge }: { badge: TrendingBadge }) {
  if (!badge) return null
  return (
    <span
      data-testid={`trending-badge-${badge}`}
      className={cx(
        'inline-flex h-5 shrink-0 items-center rounded-full border px-1.5 text-xs leading-none',
        // 强调色只给主按钮 / 在线 / 切片指示条（DESIGN §1.2）：「热」「新」都用中性色，靠字重与描边区分
        badge === 'hot' ? 'border-line-strong font-medium text-text' : 'border-line text-text-secondary',
      )}
    >
      {badge === 'hot' ? '热' : '新'}
    </span>
  )
}

function SectionTitle({ id, icon: Icon, children }: { id: string; icon: typeof Clock; children: string }) {
  return (
    <h2 id={id} className="flex min-h-11 items-center gap-1.5 px-4 text-xs text-text-secondary">
      <Icon size={14} strokeWidth={1.5} aria-hidden />
      {children}
    </h2>
  )
}

const TRENDING_SKELETON = ['w-3/5', 'w-4/5', 'w-1/2', 'w-2/3', 'w-3/5'] as const

/** 广场热榜 + 同城信号风向 */
export function TrendingBoard({
  state,
  onPickTopic,
  onOpenPost,
  onPickSlice,
}: {
  state: TrendingState
  onPickTopic: (tag: string) => void
  onOpenPost: () => void
  onPickSlice: (slice: SliceKey) => void
}) {
  if (state.status === 'error') {
    return (
      <p className="mt-6 px-4 text-xs text-text-secondary" data-testid="search-trending-error">
        热榜暂时没加载出来，直接搜也可以。
      </p>
    )
  }
  if (state.status === 'loading') {
    // 骨架与真实榜单同结构：区头一行 + 带名次与两行字的列表行，不再是一整块空卡片
    return (
      <div className="mt-6" aria-busy data-testid="search-trending-loading">
        <span className="sr-only">正在加载热榜</span>
        <div aria-hidden className="motion-safe:animate-pulse">
          <div className="flex min-h-11 items-center px-4">
            <span className="h-3 w-32 rounded-full bg-subtle" />
          </div>
          <div className="divide-y divide-line overflow-hidden rounded-card bg-surface">
            {TRENDING_SKELETON.map((width, i) => (
              <div key={i} className="flex min-h-14 items-center gap-3 px-4 py-2.5">
                <span className="h-3.5 w-5 shrink-0 rounded-full bg-subtle" />
                <span className="flex min-w-0 flex-1 flex-col gap-2">
                  <span className={cx('h-3.5 rounded-full bg-subtle', width)} />
                  <span className="h-3 w-16 rounded-full bg-subtle" />
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    )
  }
  const { topics, posts, citySignals } = state.value
  const postBadges = capNewBadges(posts)
  if (topics.length === 0 && posts.length === 0 && !citySignals) {
    return (
      <p className="mt-6 px-4 text-xs text-text-secondary text-pretty" data-testid="search-trending-empty">
        广场最近还比较安静，热榜过一会儿再来看看。
      </p>
    )
  }
  return (
    <div className="mt-6 flex flex-col gap-6">
      {topics.length > 0 || posts.length > 0 ? (
        <section aria-labelledby="search-trending-heading" data-testid="search-trending">
          <SectionTitle id="search-trending-heading" icon={TrendingUp}>
            广场热榜 · 近 24 小时
          </SectionTitle>
          {topics.length > 0 ? (
            <ul aria-label="热门话题" className="flex flex-wrap gap-2 pb-3" data-testid="search-trending-topics">
              {topics.map((topic) => (
                <li key={topic.tag}>
                  <button
                    type="button"
                    onClick={() => onPickTopic(topic.tag)}
                    data-testid="search-trending-topic"
                    aria-label={`话题 #${topic.tag}${topic.badge === 'hot' ? '，热' : topic.badge === 'new' ? '，新' : ''}`}
                    className="focus-ring inline-flex h-11 max-w-full cursor-pointer items-center gap-1.5 rounded-full bg-subtle pr-3 pl-3.5 text-sm text-text transition-[transform,background-color] duration-press ease-soft hover:bg-line active:scale-[0.97]"
                  >
                    <span className="truncate">#{topic.tag}</span>
                    <Badge badge={topic.badge} />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {posts.length > 0 ? (
            <ol aria-label="热门帖子" className="divide-y divide-line overflow-hidden rounded-card bg-surface" data-testid="search-trending-posts">
              {posts.map((post, index) => {
                const caption = post.title ?? post.excerpt
                return (
                  <li key={post.id}>
                    <Link
                      to={`/plaza/${encodeURIComponent(post.id)}`}
                      onClick={onOpenPost}
                      data-testid="search-trending-post"
                      className="focus-ring-inset flex min-h-14 items-center gap-3 px-4 py-2.5 transition-colors duration-micro hover:bg-subtle"
                    >
                      <span
                        aria-hidden
                        // 前三名靠字重与主文字色拉开层级，不用强调色
                        className={cx(
                          'w-5 shrink-0 text-center text-sm tnum',
                          index < 3 ? 'font-semibold text-text' : 'font-medium text-text-secondary',
                        )}
                      >
                        {index + 1}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate text-sm text-text">
                          <span className="sr-only">第 {index + 1} 名：</span>
                          {caption || '（无文字）'}
                        </span>
                        <span className="flex items-center gap-1.5 text-xs text-text-secondary">
                          {categoryLabel(post.category)}
                          {post.isDemo ? <DemoBadge quiet /> : null}
                        </span>
                      </span>
                      <Badge badge={postBadges[index] ?? null} />
                    </Link>
                  </li>
                )
              })}
            </ol>
          ) : null}
        </section>
      ) : null}

      {citySignals ? (
        <section aria-labelledby="search-city-heading" data-testid="search-city-signals">
          <SectionTitle id="search-city-heading" icon={Hash}>
            {`${citySignals.cityName} · 同城信号风向`}
          </SectionTitle>
          <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
            {citySignals.items.map((item) => (
              <li key={item.slice}>
                <button
                  type="button"
                  onClick={() => onPickSlice(item.slice)}
                  data-testid="search-city-signal"
                  data-slice={item.slice}
                  className="focus-ring-inset flex min-h-12 w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left transition-colors duration-micro hover:bg-subtle"
                >
                  <SliceIcon slice={item.slice} size={18} />
                  <span className="min-w-0 flex-1 truncate text-sm text-text">{sliceMeta(item.slice).name}</span>
                  <span
                    className={cx(
                      'flex shrink-0 items-center gap-1 text-xs',
                      item.trend === 'rising' ? 'font-medium text-text' : 'text-text-secondary',
                    )}
                  >
                    {/* 升温靠图形 + 字重区分，不只靠颜色深浅 */}
                    {item.trend === 'rising' ? <TrendingUp size={14} strokeWidth={1.5} aria-hidden /> : null}
                    {item.trend === 'rising' ? '升温中' : '有人在约'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-2 px-4 text-xs text-text-secondary text-pretty">只按城市汇总，不显示任何人的位置。点一下去附近看看。</p>
        </section>
      ) : null}
    </div>
  )
}

/**
 * 输入态联想（design-v1.3-4b 低：补读屏语义）：输入框是 combobox，这里是它控制的 listbox；
 * 上下键经 aria-activedescendant 移动、回车选中，鼠标 / 触屏直接点。选项按下时不抢输入框焦点。
 */
export function SearchSuggestions({
  id,
  items,
  activeIndex,
  onPick,
}: {
  id: string
  items: readonly { kind: 'history' | 'topic'; value: string }[]
  activeIndex: number
  onPick: (item: { kind: 'history' | 'topic'; value: string }) => void
}) {
  if (items.length === 0) return null
  return (
    <section data-testid="search-suggestions" className="mb-4">
      <ul
        id={id}
        role="listbox"
        aria-label="搜索联想"
        className="divide-y divide-line overflow-hidden rounded-card bg-surface"
      >
        {items.map((item, index) => {
          const active = index === activeIndex
          return (
            <li
              key={`${item.kind}|${item.value}`}
              id={`${id}-${index}`}
              role="option"
              aria-selected={active}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onPick(item)}
              data-testid="search-suggestion"
              data-kind={item.kind}
              className={cx(
                'relative flex min-h-11 w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left text-sm text-text transition-colors duration-micro hover:bg-subtle',
                // 键盘高亮：铺底色 + 左侧一条收进行内的短竖条（贴边的整高描边会被卡片圆角裁成弯括号）
                active &&
                  'bg-subtle before:absolute before:inset-y-2.5 before:left-1.5 before:w-0.5 before:rounded-full before:bg-text',
              )}
            >
              {item.kind === 'history' ? (
                <Clock size={16} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
              ) : (
                <Hash size={16} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
              )}
              <span className="min-w-0 flex-1 truncate">{item.kind === 'topic' ? `#${item.value}` : item.value}</span>
              <span className="sr-only">{item.kind === 'history' ? '，最近搜索' : '，热门话题'}</span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
