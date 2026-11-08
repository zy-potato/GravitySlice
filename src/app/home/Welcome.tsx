import type { ReactNode } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { Button } from '@/components/Button'
import { SLICES } from '@/components/slices'

function SliceDots() {
  return (
    <span className="flex flex-wrap gap-x-3">
      {SLICES.map((slice) => (
        <span key={slice.key} className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: slice.dot }} />
          {slice.name}
        </span>
      ))}
    </span>
  )
}

const STEPS: { title: string; detail: ReactNode }[] = [
  { title: '选一件此刻想做的事', detail: <SliceDots /> },
  { title: '看看附近谁也想做，举手说想加入', detail: '信号到点自动消失，只显示大概距离' },
  { title: '对方同意后，约个地方碰头', detail: '十几分钟内线下见，不加好友、不留私聊' },
]

export function Welcome({ onEnter }: { onEnter: () => void }) {
  const reduceMotion = useReducedMotion()
  const enter = reduceMotion
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.15 } }
    : {
        initial: { opacity: 0, scale: 0.96 },
        animate: { opacity: 1, scale: 1 },
        transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] as const },
      }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[480px] flex-col px-4 pt-16 pb-[calc(env(safe-area-inset-bottom)+64px)] sm:justify-center sm:pt-12">
      <motion.div {...enter} className="flex flex-1 flex-col sm:flex-none">
        <header>
          <span aria-hidden className="flex size-10 items-center justify-center rounded-full bg-text">
            <span className="size-3.5 rounded-full bg-bg" />
          </span>
          <h1 className="mt-6 text-xl font-semibold">
            引力切片
            <span className="ml-2 text-sm font-normal text-text-secondary">GravitySlice</span>
          </h1>
          <p className="mt-2 text-base text-text-secondary">
            选一件此刻想做的事，附近想做同一件事的人会回应你。
          </p>
        </header>

        <section aria-labelledby="how-to-play" className="mt-10">
          <h2 id="how-to-play" className="mb-2 px-4 text-xs text-text-secondary">
            怎么玩
          </h2>
          <ol className="divide-y divide-line overflow-hidden rounded-card bg-surface">
            {STEPS.map((step, index) => (
              <li key={step.title} className="flex gap-3 px-4 py-3">
                <span
                  aria-hidden
                  className="flex size-6 shrink-0 items-center justify-center rounded-full bg-subtle text-xs font-medium tnum"
                >
                  {index + 1}
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-medium">{step.title}</p>
                  <div className="text-xs text-text-secondary">{step.detail}</div>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <div className="mt-auto pt-10 sm:mt-10 sm:pt-0">
          <Button className="w-full" onClick={onEnter}>
            进入
          </Button>
          <p className="mt-3 text-center text-xs text-text-secondary text-pretty">
            不用注册。进入后会问一次定位，不给也能看。
          </p>
        </div>
      </motion.div>
    </main>
  )
}
