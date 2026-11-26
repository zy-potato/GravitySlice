import { prefersReducedMotion } from '@/components/motionPreference'

/** 等目标出现的最长时间：跳页、切切片后卡片要渲染一两帧 */
const WAIT_MS = 1_500

function respondersOf(signalId: string): HTMLElement | null {
  const card = document.querySelector<HTMLElement>(`[data-testid="my-signal"][data-signal-id="${CSS.escape(signalId)}"]`)
  return card?.querySelector<HTMLElement>('[data-testid="responders"]') ?? card
}

/** 当前页上已经有这条信号的「想加入的人」（附近页置顶卡片或「我的」页） */
export function hasResponders(signalId: string): boolean {
  return respondersOf(signalId) !== null
}

/**
 * 轻提示「去看看」（DATA §16.4）：等这条信号的「想加入的人」出现，滚到视野中间并把焦点交给它
 * （读屏会念「想加入的人」）。减弱动效下不平滑滚动。
 */
export function revealResponders(signalId: string): void {
  const deadline = performance.now() + WAIT_MS
  const step = () => {
    const target = respondersOf(signalId)
    if (!target) {
      if (performance.now() < deadline) requestAnimationFrame(step)
      return
    }
    const reduce = prefersReducedMotion()
    target.focus({ preventScroll: true })
    // sonner 在列表失焦时把焦点同步还给点按钮之前的元素，第一次 focus 会被顶掉；它随即清掉记录，再给一次即可落地
    if (document.activeElement !== target) target.focus({ preventScroll: true })
    target.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' })
  }
  requestAnimationFrame(step)
}
