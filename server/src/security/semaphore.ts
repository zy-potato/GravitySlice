/**
 * 公平 FIFO 有界并发信号量（V1.2-7，收口 code-v1.2-1 L-3）。
 *
 * 设计说明（LEARNING §2）：
 * 1. Argon2id 单次计算固定占用 19 MiB 内存（19456 KiB）；在 2C2G 容器内若不限制并发，
 *    Node.js libuv 线程池（默认 4）叠加图片 sharp / 视频元操作可能引发 RSS 尖刺甚至 OOM Kill。
 * 2. 通过 maxConcurrent=2 将 Argon2id 峰值内存硬封顶在 38 MiB；超出并发的请求按 FIFO 排队（maxQueue=16），
 *    队列满或排队超时（3s）立即拒绝并抛 429 rate_limited，避免上游请求堆积拖垮事件循环，且不误记入密码错误滑窗。
 * 3. 释放槽位时采用直接接力（handoff）而非先减再加，杜绝高并发下瞬间超发许可；超时 waiter 主动清理 timer 防止定时器泄漏。
 */
import { DataError } from '@/data/errors'

export interface SemaphoreOptions {
  maxConcurrent: number
  maxQueue: number
  timeoutMs: number
  busyReason?: string
}

export interface Semaphore {
  run<T>(fn: () => Promise<T>): Promise<T>
  stats(): { active: number; queued: number }
}

interface Waiter {
  settled: boolean
  timer: ReturnType<typeof setTimeout>
  grant: () => void
}

export function createSemaphore(options: SemaphoreOptions): Semaphore {
  const maxConcurrent = Math.max(1, Math.floor(options.maxConcurrent))
  const maxQueue = Math.max(0, Math.floor(options.maxQueue))
  const timeoutMs = Math.max(50, Math.floor(options.timeoutMs))
  const busyReason = options.busyReason ?? '登录的人有点多，请稍后再试'

  let active = 0
  const queue: Waiter[] = []

  function acquire(): Promise<void> {
    if (active < maxConcurrent) {
      active += 1
      return Promise.resolve()
    }
    if (queue.length >= maxQueue) {
      return Promise.reject(new DataError(busyReason, 'rate_limited'))
    }
    return new Promise<void>((resolve, reject) => {
      const waiter: Waiter = {
        settled: false,
        timer: setTimeout(() => {
          if (waiter.settled) return
          waiter.settled = true
          const idx = queue.indexOf(waiter)
          if (idx >= 0) queue.splice(idx, 1)
          reject(new DataError(busyReason, 'rate_limited'))
        }, timeoutMs),
        grant() {
          if (waiter.settled) return
          waiter.settled = true
          clearTimeout(waiter.timer)
          resolve()
        },
      }
      waiter.timer.unref?.()
      queue.push(waiter)
    })
  }

  function release(): void {
    while (queue.length > 0) {
      const next = queue.shift()!
      if (!next.settled) {
        // 槽位直接接力给队首 waiter，active 保持不变，避免并发瞬间超额
        next.grant()
        return
      }
    }
    active = Math.max(0, active - 1)
  }

  return {
    async run<T>(fn: () => Promise<T>): Promise<T> {
      await acquire()
      try {
        return await fn()
      } finally {
        release()
      }
    },
    stats() {
      return { active, queued: queue.length }
    },
  }
}
