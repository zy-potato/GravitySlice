import type { ReactNode } from 'react'
import { ChevronRight, MapPin } from 'lucide-react'
import { locationLabelOf, useShell } from '@/app/shell/ShellContext'
import { formatRadius } from '@/components/format'
import { HowToPlay } from '@/components/HowToPlay'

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
 * 只放说明与入口，不放第二套半径控件；右栏有了演示说明，电脑宽度下附近页不再显示顶部演示提示条。
 */
export function RightRail() {
  const { location, radius, openPlacePicker } = useShell()
  const label = locationLabelOf(location)
  const range = `${formatRadius(radius)} 内的信号`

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
        <div className="rounded-card bg-surface px-4 py-4">
          <p className="text-sm font-medium">还没有发出信号</p>
          <p className="mt-1 text-xs text-text-secondary text-pretty">
            <span className="block">发起功能马上开放。</span>
            <span className="block">现在可以先看看附近有谁在约。</span>
          </p>
        </div>
      </RailSection>

      <RailSection id="rail-how-to-play" title="怎么玩">
        <HowToPlay />
      </RailSection>

      <RailSection id="rail-demo" title="演示模式">
        <p className="rounded-card bg-surface px-4 py-3 text-xs text-text-secondary text-pretty">
          标着「演示」的信号是为这台设备生成的示例，别人看不到。不想看的话，在附近页最下面关掉。
        </p>
      </RailSection>
    </aside>
  )
}
