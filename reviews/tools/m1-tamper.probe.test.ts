// M1 code review 一次性探针：篡改 localStorage 场景对数据层的影响（不改业务代码）
// 运行：pnpm exec vitest run -c reviews/tools/vitest.probe.config.ts
import { test } from 'vitest'
import { createMemoryStore, DataError } from '@/data'
import { clearDemoSignals, generateDemoSignals, seedFromOrigin } from '@/demo'
import { snapToGrid } from '@/lib/grid'

function describeError(e: unknown): string {
  return e instanceof DataError ? `DataError「${e.reason}」` : String(e)
}

test('probe: gs.origin 越界（restoreOrigin 只检查 isFinite）', () => {
  const store = createMemoryStore()
  const me = store.ensureVisitor()
  const bad = snapToGrid(999, 0, 200)
  try {
    generateDemoSignals({ origin: bad, store })
    console.log('[1] demo: ok')
  } catch (e) {
    console.log('[1] demo throws:', describeError(e))
  }
  try {
    store.getNearbySignals(me.id, { slice: 'coffee', origin: bad, radiusMeters: 2000 })
    console.log('[1] query: ok')
  } catch (e) {
    console.log('[1] query throws:', describeError(e))
  }
})

test('probe: gs.visitorId 被改成演示访客 id', () => {
  const origin = snapToGrid(31.2304, 121.4737, 200)
  const tag = (seedFromOrigin(origin) >>> 0).toString(36)
  const store = createMemoryStore()
  const victim = store.ensureVisitor({ id: `demo-v-${tag}-0` })
  generateDemoSignals({ origin, store })
  clearDemoSignals(store)
  console.log('[2] own visitor after clearDemoSignals:', store.getVisitor(victim.id) === null ? 'PRUNED' : 'kept')
})

test('probe: 隐藏演示后切原点再显示，旧原点演示是否残留', () => {
  const store = createMemoryStore()
  const me = store.ensureVisitor()
  const a = snapToGrid(31.2304, 121.4737, 200)
  const b = snapToGrid(39.9087, 116.4605, 200)
  generateDemoSignals({ origin: a, store })
  clearDemoSignals(store)
  generateDemoSignals({ origin: b, store })
  const nearA = store.getNearbySignals(me.id, { slice: 'coffee', origin: a, radiusMeters: 5000 })
  console.log('[3] demo left near A after regenerate at B:', nearA.length)
})
