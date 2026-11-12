import { useEffect, useState } from 'react'

/** 时刻高亮停留多久；进 200ms（enter）、出 160ms（exit）的淡入淡出另算，见 DESIGN §6 */
export const MOMENT_HOLD_MS = 1_600

/**
 * 「时刻」高亮（DESIGN §6）：被同意、同意、有人想加入这三个时刻，所在的行铺一层 `--subtle` 底，停留后淡出。
 * on 从 false 变成 true 时亮起；atMount 为真时挂上那一刻已经是 true 也亮（新出现的行）；
 * replay 的值一变、on 仍为 true 时重新亮一次（点「去看看」滚过去时，让人看得出是哪一行）。
 * 只换底色、不位移，减弱动效下底色照常出现与消失（过渡被全局规则压到 0.01ms）。
 */
export function useMoment(
  on: boolean,
  { atMount = false, replay }: { atMount?: boolean; replay?: unknown } = {},
): boolean {
  const [lit, setLit] = useState(on && atMount)
  // run：每亮一次加一。已经亮着时重播也要重新计停留时长，所以下面的 effect 跟着它重起
  const [prev, setPrev] = useState({ on, replay, run: 0 })
  if (prev.on !== on || prev.replay !== replay) {
    setPrev({ on, replay, run: on ? prev.run + 1 : prev.run })
    if (on) setLit(true)
  }
  const run = prev.run

  useEffect(() => {
    if (!lit) return
    const timer = setTimeout(() => setLit(false), MOMENT_HOLD_MS)
    return () => clearTimeout(timer)
  }, [lit, run])

  return lit
}
