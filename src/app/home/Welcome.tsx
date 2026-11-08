import { motion, useReducedMotion } from 'motion/react'
import { BrandMark } from '@/components/BrandMark'
import { Button } from '@/components/Button'
import { HowToPlay } from '@/components/HowToPlay'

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
          <BrandMark size={44} className="text-text" />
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
          <HowToPlay />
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
