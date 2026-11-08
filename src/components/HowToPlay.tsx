import type { ReactNode } from 'react'
import { SliceIcon } from '@/components/SliceIcon'
import { SLICES } from '@/components/slices'

function SlicePreview() {
  return (
    <span className="grid grid-cols-[repeat(3,max-content)] gap-x-3">
      {SLICES.map((slice) => (
        <span key={slice.key} className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <SliceIcon slice={slice.key} size={16} />
          {slice.name}
        </span>
      ))}
    </span>
  )
}

const STEPS: { title: string; detail: ReactNode }[] = [
  { title: '选一件此刻想做的事', detail: <SlicePreview /> },
  { title: '看看附近谁也想做，举手说想加入', detail: '信号到点自动消失，只显示大概距离' },
  { title: '对方同意后，约个地方碰头', detail: '十几分钟内线下见，不加好友、不留私聊' },
]

/** 「怎么玩」三步分组列表：首屏与电脑右栏共用同一份文案 */
export function HowToPlay({ className }: { className?: string }) {
  return (
    <ol className={className ?? 'divide-y divide-line overflow-hidden rounded-card bg-surface'}>
      {STEPS.map((step, index) => (
        <li key={step.title} className="flex gap-3 px-4 py-3">
          <span
            aria-hidden
            className="flex size-6 shrink-0 items-center justify-center rounded-full bg-subtle text-xs font-medium tnum"
          >
            {index + 1}
          </span>
          <div className="min-w-0">
            <p className="text-sm font-medium text-pretty">{step.title}</p>
            <div className="text-xs text-text-secondary text-pretty">{step.detail}</div>
          </div>
        </li>
      ))}
    </ol>
  )
}
