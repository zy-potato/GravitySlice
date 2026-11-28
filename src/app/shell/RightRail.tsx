import type { ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ChevronRight, MapPin } from 'lucide-react'
import { MAX_ACTIVE_SIGNALS } from '@/data'
import { useDataMode } from '@/app/dataMode'
import { locationLabelOf, scopeLabelOf, useShell } from '@/app/shell/ShellContext'
import { POST_DETAIL_PATH, setRailSlot } from '@/app/shell/railSlot'
import { isLive, signalsOf } from '@/app/shell/useMySignals'
import { responseSummary, responsesFor } from '@/app/shell/useResponses'
import { HowToPlay } from '@/components/HowToPlay'
import { Countdown } from '@/components/SignalCard'
import { SliceIcon } from '@/components/SliceIcon'
import { sliceMeta } from '@/components/slices'
import { useGsEmoji } from '@/components/useGsEmoji'
import { useNow } from '@/components/useNow'

function RailSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-2 px-4 text-xs text-text-secondary">
        {title}
      </h2>
      {children}
    </section>
  )
}

/**
 * 电脑右栏（≥1024）：位置卡（与附近页同一份原点和半径）→ 我的当前信号 → 怎么玩 → 演示模式说明。
 * 帖子详情 `/plaza/:id` 例外：整栏是这篇帖子的评论区（DATA §26.3，1280 下一进来就看得到评论）。
 * 只放说明与入口，不放第二套半径控件；右栏有了演示说明，电脑宽度下附近页不再显示顶部演示提示条。
 */
export function RightRail() {
  const { location, radius, openPlacePicker } = useShell()
  const { pathname } = useLocation()
  const isApi = useDataMode() === 'api'
  const label = locationLabelOf(location)
  const range = scopeLabelOf(radius, location)

  // 帖子详情：右栏整栏给评论区（详情页 portal 进来，见 railSlot），与中栏同高、各自滚动。
  // 这里只做容器、不另设地标：里面的评论区 section 已经以区头「评论」命名，套一层 aside 读屏会连念两遍「评论」
  if (POST_DETAIL_PATH.test(pathname)) {
    return <div ref={setRailSlot} data-testid="rail-comments" className="sticky top-0 hidden h-dvh flex-col lg:flex" />
  }

  return (
    <aside
      aria-label="位置与玩法"
      className="sticky top-0 hidden max-h-dvh flex-col gap-6 overflow-y-auto pt-6 pb-12 lg:flex"
    >
      <RailSection id="rail-location" title="看哪里的信号">
        <button
          type="button"
          onClick={openPlacePicker}
          aria-label={`当前位置：${label}，${range}，点按更换`}
          className="focus-ring flex w-full cursor-pointer items-center gap-3 rounded-card bg-surface px-4 py-3 text-left transition-[transform] duration-press ease-soft active:scale-[0.98]"
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-subtle text-text-secondary">
            <MapPin size={20} strokeWidth={1.5} aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{label}</span>
            <span className="block text-xs text-text-secondary tnum">{range}</span>
          </span>
          <span className="flex shrink-0 items-center text-xs text-text-secondary">
            换个地方
            <ChevronRight size={18} strokeWidth={1.5} aria-hidden />
          </span>
        </button>
      </RailSection>

      <RailSection id="rail-my-signal" title="我的当前信号">
        <MyLiveSignals />
      </RailSection>

      <RailSection id="rail-how-to-play" title="怎么玩">
        <HowToPlay />
      </RailSection>

      {isApi ? null : (
        <RailSection id="rail-demo" title="演示模式">
          <p className="rounded-card bg-surface px-4 py-3 text-xs text-text-secondary text-pretty">
            标着「演示」的信号和帖子是为这台设备生成的示例，别人看不到。不想看的话，在附近页或广场最下面关掉。
          </p>
        </RailSection>
      )}
    </aside>
  )
}

/**
 * 右栏「我的当前信号」：全部进行中的信号（最多 MAX_ACTIVE_SIGNALS 条），点一行回到附近页并切到该切片（置顶卡片里可结束、
 * 可处理想加入的人）。有人想加入时多一行摘要（「1 人等你回复」「已同意 1 人 · 1 人等你回复」，列表没加载出来时「n 人想加入」），与置顶卡片底栏同一口径；同意 / 婉拒只在卡片里做。
 * 没有时说明怎么发；只放入口，不在这里结束信号。
 */
function MyLiveSignals() {
  const { mySignals, slice, setSlice, responses } = useShell()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const now = useNow()
  const live = signalsOf(mySignals).filter((signal) => isLive(signal, now))
  /** 一句话里有表情短码时，读屏标签换成「[咖啡]」（解析器不在首包，按需加载） */
  const gs = useGsEmoji(live.map((signal) => signal.note).join(''))

  if (live.length === 0) {
    return (
      <div className="rounded-card bg-surface px-4 py-4">
        <p className="text-sm font-medium">还没有发出信号</p>
        <p className="mt-1 text-xs text-text-secondary text-pretty">
          点左边的「发起」，三步就能发给附近的人。最多同时 {MAX_ACTIVE_SIGNALS} 条，每个话题 1 条。
        </p>
      </div>
    )
  }

  return (
    <>
      <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
        {live.map((signal) => {
          const name = sliceMeta(signal.slice).name
          const text = signal.note || signal.placeLabel
          const current = pathname === '/' && signal.slice === slice
          const summary = responseSummary(responsesFor(responses, signal), signal.responseCount)
          return (
            <li key={signal.id}>
              <button
                type="button"
                aria-current={current ? 'true' : undefined}
                aria-label={`我发起的「${name}」：${gs ? gs.gsEmojiToPlain(text) : text}${
                  summary ? `，${summary}` : ''
                }，在附近页查看`}
                onClick={() => {
                  setSlice(signal.slice)
                  if (pathname !== '/') navigate('/')
                }}
                className="focus-ring flex min-h-11 w-full cursor-pointer flex-col gap-0.5 px-4 py-3 text-left transition-[transform,background-color] duration-press ease-soft hover:bg-subtle active:scale-[0.99]"
              >
                <span className="flex w-full items-center gap-1.5">
                  <SliceIcon slice={signal.slice} size={16} />
                  <span className="flex-1 text-xs text-text-secondary">{name}</span>
                  <Countdown expiresAt={signal.expiresAt} />
                </span>
                <span className="block w-full truncate text-sm">
                  {gs ? gs.GsEmojiText({ text }) : text}
                </span>
                {summary ? (
                  <span className="block text-xs font-medium tnum" data-testid="rail-response-count">
                    {summary}
                  </span>
                ) : null}
              </button>
            </li>
          )
        })}
      </ul>
      <p className="mt-2 px-4 text-xs text-text-secondary tnum">
        进行中 {live.length} / {MAX_ACTIVE_SIGNALS} 条
      </p>
    </>
  )
}
