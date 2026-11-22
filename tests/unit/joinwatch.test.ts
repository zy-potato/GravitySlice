/**
 * useJoinWatch（src/app/shell/useJoinWatch.tsx，DATA §16.4）：真实信号快查并发上限 2、新的挤掉最早的、
 * 演示信号不受限、快查停掉之后在途结果被丢弃（不更新状态、不提示）。
 * 仓库没有 React 测试库也没有 DOM：这里用一个按调用顺序分槽的迷你 hooks 运行时替换 react 的 hooks，
 * 把 hook 当普通函数跑；数据层、路由、提示都换成替身，定时器与 document 用假的。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// ---- 迷你 hooks 运行时
interface Slot {
  value?: unknown
  deps?: unknown[]
  cleanup?: void | (() => void)
}
const rt = { slots: [] as Slot[], index: 0, effects: [] as Array<() => void> }

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  const slot = (): Slot => (rt.slots[rt.index] ??= {})
  const same = (a?: unknown[], b?: unknown[]) => !!a && !!b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]))
  const memo = <T,>(make: () => T, deps: unknown[]): T => {
    const s = slot()
    rt.index += 1
    if (!same(s.deps, deps)) {
      s.value = make()
      s.deps = deps
    }
    return s.value as T
  }
  return {
    ...actual,
    useRef: <T,>(initial: T) => {
      const s = slot()
      rt.index += 1
      s.value ??= { current: initial }
      return s.value as { current: T }
    },
    useState: <T,>(initial: T) => {
      const s = slot()
      rt.index += 1
      if (!('value' in s)) s.value = initial
      const setter = (next: T | ((prev: T) => T)) => {
        s.value = typeof next === 'function' ? (next as (prev: T) => T)(s.value as T) : next
      }
      return [s.value as T, setter]
    },
    useCallback: <T,>(fn: T, deps: unknown[]) => memo(() => fn, deps),
    useMemo: memo,
    useEffect: (effect: () => void | (() => void), deps?: unknown[]) => {
      const s = slot()
      rt.index += 1
      if (same(s.deps, deps)) return
      s.deps = deps
      rt.effects.push(() => {
        if (typeof s.cleanup === 'function') s.cleanup()
        s.cleanup = effect()
      })
    },
  }
})

const toast = vi.fn()
vi.mock('sonner', () => ({ toast: (...args: unknown[]) => toast(...args) }))
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/app/shell/ShellContext', () => ({ meetPath: (id: string) => `/meet/${id}` }))
vi.mock('@/components/toast-styles', () => ({ ACTION_TOAST_STYLE: {} }))
vi.mock('@/components/VisitorAvatar', () => ({ VisitorAvatar: () => null }))
const getSignal = vi.fn()
vi.mock('@/data', () => ({ data: { getSignal: (...args: unknown[]) => getSignal(...args) } }))

import { QUICK_POLL } from '@/app/shell/quickPoll'
import { useJoinWatch, type WatchedSignal } from '@/app/shell/useJoinWatch'

const refreshMeetRooms = vi.fn(async () => {})
const findMeetRoom = vi.fn(() => null)

/** 「渲染」一次：跑 hook，再按 React 的次序跑本轮要执行的 effect */
function render(visitorId: string | null) {
  rt.index = 0
  rt.effects = []
  // eslint-disable-next-line react-hooks/rules-of-hooks -- 有意在测试线束里直接调用，hooks 由上面的迷你运行时提供
  const out = useJoinWatch(visitorId, { refreshMeetRooms, findMeetRoom })
  for (const run of rt.effects) run()
  return out
}

const sig = (id: string, isDemo: boolean, name = '发起人'): WatchedSignal => ({
  id,
  isDemo,
  initiator: { id: `owner-${id}`, name, avatarSeed: 'abcdefgh', isDemo },
})

let hidden = false
beforeEach(() => {
  vi.useFakeTimers()
  hidden = false
  vi.stubGlobal('document', { get hidden() { return hidden }, addEventListener: () => {}, removeEventListener: () => {} })
  rt.slots = []
  rt.index = 0
  toast.mockClear()
  getSignal.mockReset()
  refreshMeetRooms.mockClear()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const polled = () => getSignal.mock.calls.map((c) => c[1] as string)

describe('useJoinWatch：并发上限', () => {
  it('QUICK_POLL.respondRealMaxConcurrent 是 2', () => {
    expect(QUICK_POLL.respondRealMaxConcurrent).toBe(2)
  })

  it('真实信号同时最多快查 2 条：第 3 条进来挤掉最早的，之后只有后两条在查', async () => {
    getSignal.mockResolvedValue({ myResponse: 'pending' })
    const hook = render('me')
    hook.watchJoin(sig('r1', false))
    hook.watchJoin(sig('r2', false))
    hook.watchJoin(sig('r3', false))
    await vi.advanceTimersByTimeAsync(QUICK_POLL.respondRealMs)
    expect(polled().sort()).toEqual(['r2', 'r3'])
    getSignal.mockClear()
    await vi.advanceTimersByTimeAsync(QUICK_POLL.respondRealMs)
    expect(polled().sort()).toEqual(['r2', 'r3'])
  })

  it('演示信号不受上限限制，也不挤掉真实信号', async () => {
    getSignal.mockResolvedValue({ myResponse: 'pending' })
    const hook = render('me')
    hook.watchJoin(sig('r1', false))
    hook.watchJoin(sig('r2', false))
    for (const id of ['d1', 'd2', 'd3', 'd4']) hook.watchJoin(sig(id, true))
    await vi.advanceTimersByTimeAsync(QUICK_POLL.respondRealMs)
    const seen = new Set(polled())
    expect([...seen].sort()).toEqual(['d1', 'd2', 'd3', 'd4', 'r1', 'r2'])
  })

  it('同一信号重复 watchJoin 只算一条（旧的被停掉）', async () => {
    getSignal.mockResolvedValue({ myResponse: 'pending' })
    const hook = render('me')
    hook.watchJoin(sig('r1', false))
    hook.watchJoin(sig('r1', false))
    hook.watchJoin(sig('r2', false))
    await vi.advanceTimersByTimeAsync(QUICK_POLL.respondRealMs)
    expect(polled().filter((id) => id === 'r1')).toHaveLength(1)
    expect(polled()).toContain('r2')
  })
})

describe('useJoinWatch：停止后丢弃在途结果', () => {
  /** 让 getSignal 悬着，由测试决定何时返回 */
  function deferred() {
    let resolve!: (v: unknown) => void
    const promise = new Promise((r) => (resolve = r))
    return { promise, resolve }
  }

  it('被第 3 条挤掉的快查，其在途结果回来：不提示、不刷新房间、不更新 settledTick', async () => {
    const gate = deferred()
    getSignal.mockImplementation((_: string, id: string) => (id === 'r1' ? gate.promise : Promise.resolve({ myResponse: 'pending' })))
    const hook = render('me')
    hook.watchJoin(sig('r1', false))
    await vi.advanceTimersByTimeAsync(QUICK_POLL.respondRealMs) // r1 的查询发出，悬着
    expect(polled()).toEqual(['r1'])
    hook.watchJoin(sig('r2', false))
    hook.watchJoin(sig('r3', false)) // 挤掉 r1
    gate.resolve({ id: 'r1', myResponse: 'accepted', initiator: sig('r1', false).initiator })
    await vi.advanceTimersByTimeAsync(0)
    expect(toast).not.toHaveBeenCalled()
    expect(refreshMeetRooms).not.toHaveBeenCalled()
    expect(render('me').settledTick).toBe(0)
  })

  it('换访客（卸载清理）之后，在途结果回来：不提示、不更新状态', async () => {
    const gate = deferred()
    getSignal.mockReturnValue(gate.promise)
    const hook = render('me')
    hook.watchJoin(sig('r1', false))
    await vi.advanceTimersByTimeAsync(QUICK_POLL.respondRealMs)
    expect(polled()).toEqual(['r1'])
    render('someone-else') // visitorId 变了：清理函数停掉全部快查
    gate.resolve({ id: 'r1', myResponse: 'accepted', initiator: sig('r1', false).initiator })
    await vi.advanceTimersByTimeAsync(0)
    expect(toast).not.toHaveBeenCalled()
    expect(render('someone-else').settledTick).toBe(0)
    // 停掉之后不会再查
    getSignal.mockClear()
    await vi.advanceTimersByTimeAsync(QUICK_POLL.respondMaxMs)
    expect(getSignal).not.toHaveBeenCalled()
  })

  it('对照：没被停掉的快查拿到 accepted → 提示一次（附发起人代号）、刷新房间、settledTick 加一，且不再查', async () => {
    const signal = sig('r1', false, '窗边拿铁')
    getSignal.mockResolvedValue({ id: 'r1', myResponse: 'accepted', initiator: signal.initiator })
    const hook = render('me')
    hook.watchJoin(signal)
    await vi.advanceTimersByTimeAsync(QUICK_POLL.respondRealMs)
    expect(toast).toHaveBeenCalledTimes(1)
    expect(toast.mock.calls[0]?.[0]).toBe('对方同意了')
    expect(toast.mock.calls[0]?.[1]).toMatchObject({ description: signal.initiator.name })
    expect(refreshMeetRooms).toHaveBeenCalledTimes(1)
    expect(render('me').settledTick).toBe(1)
    getSignal.mockClear()
    await vi.advanceTimersByTimeAsync(QUICK_POLL.respondRealMs * 3)
    expect(getSignal).not.toHaveBeenCalled()
  })
})
