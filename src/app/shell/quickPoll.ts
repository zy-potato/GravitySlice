/**
 * 快查的间隔与上限（DATA §16.4），供测试引用。15 秒的常规轮询照旧保留作兜底。
 * - 回应后：对这条信号 getSignal，演示信号每 1 秒、真实信号每 5 秒，最多 30 秒，离开「等对方同意」即停。
 *   真实信号走网络，同时最多快查 respondRealMaxConcurrent 条，再多就挤掉最早的那条（它交给 15 秒兜底轮询）；
 *   演示信号查的是本机内存，不设上限
 * - 发起后：local 运行时模式下「我的信号」每 1 秒刷新（本机内存，不走网络），最多 20 秒，出现第一条回应即停；site 模式不加快
 * - 演示房间：消息在本机内存、不走网络，每 1 秒查一次（常规房间仍按 DATA §15.3 每 5 秒）
 */
export const QUICK_POLL = {
  respondDemoMs: 1_000,
  respondRealMs: 5_000,
  respondMaxMs: 30_000,
  respondRealMaxConcurrent: 2,
  emitMs: 1_000,
  emitMaxMs: 20_000,
  roomDemoMs: 1_000,
} as const

export interface QuickPollOptions {
  intervalMs: number
  /** 累计查询时长上限（只算页面可见时，隐藏期间暂停） */
  maxMs: number
  /** 查一次；返回 true 即停。抛错当作「还没结果」，接着查（快查失败不提示，兜底轮询还在） */
  tick: () => Promise<boolean>
  /** 快查结束时调一次：查到结果、到了时长上限、或被外面停掉 */
  onEnd?: () => void
}

/**
 * 每隔 intervalMs 查一次，上一次查完才排下一次（站点慢时不叠请求）。页面隐藏时暂停：不发请求、不计时，
 * 回到前台重新计一个间隔再查。返回停止函数（幂等）。
 */
export function startQuickPoll({ intervalMs, maxMs, tick, onEnd }: QuickPollOptions): () => void {
  let stopped = false
  let busy = false
  let elapsed = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  function arm() {
    if (stopped || busy || timer !== undefined || document.hidden) return
    timer = setTimeout(() => void fire(), intervalMs)
  }

  async function fire() {
    timer = undefined
    // 计时期间转到后台：这一次不查，回到前台由 visibilitychange 重新计时
    if (stopped || document.hidden) return
    busy = true
    elapsed += intervalMs
    const done = await tick().catch(() => false)
    busy = false
    if (done || elapsed >= maxMs) stop()
    else arm()
  }

  function stop() {
    if (stopped) return
    stopped = true
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    document.removeEventListener('visibilitychange', arm)
    onEnd?.()
  }

  document.addEventListener('visibilitychange', arm)
  arm()
  return stop
}
