/**
 * 数据层压测与规模测试（Vitest node 环境，本机内存 store）。
 *
 * 红线声明：所有负载只打在本进程内的 createMemoryStore 上，
 * 绝不请求任何线上站点、不启动网络服务。
 *
 * 说明：内存 store 是同步实现，"并发"以大量交错操作建模——
 * 按 70% 附近查询 / 15% 发信号 / 10% 回应 / 5% 接头消息 的比例混合 20k 次操作，
 * 逐操作记录延迟并统计 P50/P95/P99 与错误率；结果写入 test-results/perf-latest.md，
 * 设置 GS_REPORT_DATE 时另归档为 reports/perf-<日期>.md（不覆盖已有归档，见 tests/report-output.ts）。
 */
import { performance } from 'node:perf_hooks'

import { afterAll, describe, expect, it } from 'vitest'

import { DataError, NEARBY_LIMIT, type RadiusMeters, type SliceKey } from '@/data/store'
import {
  BASE_POINT,
  FIXED_NOW,
  createSeededStore,
  mulberry32,
} from '../fixtures/virtual-users'
import { REPORT_DATE, writeTextReport } from '../report-output'
import { createRegisteredMemoryStore } from '../support/auth-helper'

// ---------- 结果收集，afterAll 统一落盘 ----------

interface LatencyStats {
  count: number
  p50Ms: number
  p95Ms: number
  p99Ms: number
  minMs: number
  maxMs: number
  meanMs: number
}

const reportData: {
  workload?: {
    totalOps: number
    mix: Record<string, number>
    stats: LatencyStats
    errorRate: number
    dataErrors: number
    unexpectedErrors: number
    wallMs: number
    opsPerSec: number
  }
  scale?: {
    signalCount: number
    seedWallMs: number
    runs: number
    resultSize: number
    stats: LatencyStats
    medianUnder50ms: boolean
  }
} = {}

function statsOf(samples: ArrayLike<number>): LatencyStats {
  const sorted = Array.from(samples, (v) => v).sort((a, b) => a - b)
  const n = sorted.length
  const at = (q: number): number => sorted[Math.min(n - 1, Math.max(0, Math.ceil(q * n) - 1))] ?? 0
  let sum = 0
  for (let i = 0; i < n; i += 1) sum += sorted[i] ?? 0
  return {
    count: n,
    p50Ms: at(0.5),
    p95Ms: at(0.95),
    p99Ms: at(0.99),
    minMs: sorted[0] ?? 0,
    maxMs: sorted[n - 1] ?? 0,
    meanMs: n > 0 ? sum / n : 0,
  }
}

const fmt = (n: number, digits = 4): string => n.toFixed(digits)

afterAll(() => {
  const w = reportData.workload
  const s = reportData.scale
  const lines: string[] = [
    `# 性能测试报告 — ${REPORT_DATE ?? '未归档运行'}（数据层内存实现）`,
    '',
    '> 由 tests/perf/load.test.ts 在 `pnpm test` 运行时自动生成。',
    '> 环境：本机 Vitest（node environment），被测对象为进程内 `createMemoryStore`；未触达任何线上站点。',
    `> 运行机器时间：${new Date().toISOString()}`,
    '',
  ]
  if (w) {
    lines.push(
      '## 1. 混合负载（100 名虚拟用户）',
      '',
      `- 总操作数：**${w.totalOps}**（附近查询 70% / 发信号 15% / 回应 10% / 接头消息 5%，比例由种子随机数逐次抽取）`,
      `- 实际混合计数：${Object.entries(w.mix).map(([k, v]) => `${k}=${v}`).join('，')}`,
      `- 操作对象：100 访客 + 100 信号（fixture），另预建 10 个接头房间`,
      `- 总耗时：**${fmt(w.wallMs, 1)} ms**（≈ ${fmt(w.opsPerSec, 0)} ops/s）`,
      `- 错误率：**${fmt(w.errorRate * 100, 3)}%**（DataError ${w.dataErrors} 次，非预期异常 ${w.unexpectedErrors} 次）`,
      '',
      '| 指标 | P50 | P95 | P99 | min | max | mean |',
      '| --- | --- | --- | --- | --- | --- | --- |',
      `| 单操作延迟 (ms) | ${fmt(w.stats.p50Ms)} | ${fmt(w.stats.p95Ms)} | ${fmt(w.stats.p99Ms)} | ${fmt(w.stats.minMs)} | ${fmt(w.stats.maxMs)} | ${fmt(w.stats.meanMs)} |`,
      '',
    )
  }
  if (s) {
    lines.push(
      '## 2. 规模测试（10,000 条信号的 getNearbySignals）',
      '',
      `- 数据量：${s.signalCount} 条 active 信号（同一切片、分布在基准点 50–4650m），seed 注入耗时 ${fmt(s.seedWallMs, 1)} ms`,
      `- 查询：radiusMeters=5000、原点=基准点，预热 3 次后计时 ${s.runs} 次`,
      `- 单次返回结果条数：${s.resultSize}`,
      `- 断言：中位数 < 50ms → **${s.medianUnder50ms ? '通过' : '未通过'}**`,
      '',
      '| 指标 | P50(中位数) | P95 | P99 | min | max | mean |',
      '| --- | --- | --- | --- | --- | --- | --- |',
      `| getNearbySignals (ms) | ${fmt(s.stats.p50Ms, 3)} | ${fmt(s.stats.p95Ms, 3)} | ${fmt(s.stats.p99Ms, 3)} | ${fmt(s.stats.minMs, 3)} | ${fmt(s.stats.maxMs, 3)} | ${fmt(s.stats.meanMs, 3)} |`,
      '',
    )
  }
  lines.push(
    '## 3. 结论',
    '',
    '- 内存 store 在 M0 规模（百人百信号）下所有操作均为微秒~亚毫秒级，混合负载错误率见上表。',
    '- 10k 信号规模下单次附近查询中位数见上表；内存实现为全表扫描 + 包围盒粗筛，站点数据库实现（M2）需以索引/分页替代。',
    '- 本压测不触网、不打线上站点，符合项目红线。',
    '',
  )
  writeTextReport('perf-latest.md', (date) => `perf-${date}.md`, lines.join('\n'))
})

// ---------- 1. 混合负载 ----------

describe('混合负载压测（100 虚拟用户，20k 交错操作）', () => {
  it('P50/P95/P99 与错误率满足预期', { timeout: 60_000 }, () => {
    const fx = createSeededStore()
    const store = fx.store
    const rng = mulberry32(987654321)

    const vuId = (n: number): string => `vu-${String(n).padStart(3, '0')}`
    const vsId = (n: number): string => `vs-${String(n).padStart(3, '0')}`

    // 角色划分（互不干扰，避免"预期内"的 DataError 噪音）：
    // - 信号持有者 vu-011..020（信号 vs-011..020，active，永不 emit 覆盖）
    // - 回应者 vu-031..100（与持有者无拉黑关系；拉黑对只涉及 vu-001..010）
    // - emit 操作者 vu-021..030（只结束自己的信号，不影响 respond 池）
    // - 查询者：全部 100 人 + observer
    const ownerIdx = Array.from({ length: 10 }, (_, i) => i + 11)
    const responderIdx = Array.from({ length: 60 }, (_, i) => i + 41)
    const emitterIdx = Array.from({ length: 10 }, (_, i) => i + 21)

    // 预建 10 个接头房间（消息负载用）
    const rooms: { roomId: string; parties: [string, string] }[] = []
    for (let i = 0; i < ownerIdx.length; i += 1) {
      const owner = vuId(ownerIdx[i] ?? 11)
      const responder = vuId(31 + i)
      const signalId = vsId(ownerIdx[i] ?? 11)
      const resp = store.respond(responder, signalId)
      const room = store.accept(owner, resp.id)
      rooms.push({ roomId: room.id, parties: [owner, responder] })
    }

    // respond 池：持有者信号 × 未占用回应者。
    // 预建房间已各同意一人，need=1 的信号因此人齐（DATA §16.1），再举手会 409；这类信号不进池。
    // 其余信号只有 pending 举手、不再同意，remaining 不会降到 0，负载全程不触发人满拒绝。
    const respondPool: [signalId: string, responderId: string][] = []
    for (const o of ownerIdx) {
      if ((store.getSignal(vuId(o), vsId(o))?.remaining ?? 0) === 0) continue
      for (const r of responderIdx) {
        respondPool.push([vsId(o), vuId(r)])
      }
    }

    const sliceKeys: SliceKey[] = ['fresh-air', 'coffee', 'meal', 'basketball', 'badminton', 'gaming']
    const radii: RadiusMeters[] = [500, 2000, 5000]
    const viewers = [...Array.from({ length: 100 }, (_, i) => vuId(i + 1)), fx.observerId]
    const messageTexts = ['马上到', '你在哪个位置', '我穿灰色外套', '好嘞，五分钟', '已经到了，等你']

    const TOTAL_OPS = 20_000
    const latencies = new Float64Array(TOTAL_OPS)
    const mix: Record<string, number> = { nearby: 0, emit: 0, respond: 0, message: 0 }
    let dataErrors = 0
    let unexpectedErrors = 0

    const wallStart = performance.now()
    for (let op = 0; op < TOTAL_OPS; op += 1) {
      const roll = rng()
      const t0 = performance.now()
      try {
        if (roll < 0.7) {
          // 70% 附近查询
          mix.nearby = (mix.nearby ?? 0) + 1
          const viewer = viewers[Math.floor(rng() * viewers.length)] ?? fx.observerId
          store.getNearbySignals(viewer, {
            slice: sliceKeys[Math.floor(rng() * sliceKeys.length)] ?? 'coffee',
            origin: {
              lat: BASE_POINT.lat + (rng() - 0.5) * 0.01,
              lng: BASE_POINT.lng + (rng() - 0.5) * 0.01,
            },
            radiusMeters: radii[Math.floor(rng() * radii.length)] ?? 2000,
          })
        } else if (roll < 0.85) {
          // 15% 发信号（同一批人反复发：先手动结束自己进行中的信号，再发新的，避开每切片 1 条与共 3 条上限）
          mix.emit = (mix.emit ?? 0) + 1
          const emitter = vuId(emitterIdx[Math.floor(rng() * emitterIdx.length)] ?? 21)
          for (const mine of store.listMySignals(emitter)) {
            if (mine.status === 'active') store.collapseSignal(emitter, mine.id)
          }
          store.emitSignal(emitter, {
            slice: sliceKeys[Math.floor(rng() * sliceKeys.length)] ?? 'coffee',
            lat: BASE_POINT.lat + (rng() - 0.5) * 0.02,
            lng: BASE_POINT.lng + (rng() - 0.5) * 0.02,
            placeLabel: '园区中庭',
            note: '压测信号，随时可加入',
            need: 1 + Math.floor(rng() * 9),
            ttlMinutes: 60,
          })
        } else if (roll < 0.95) {
          // 10% 回应
          mix.respond = (mix.respond ?? 0) + 1
          const pair = respondPool[Math.floor(rng() * respondPool.length)]
          if (pair) store.respond(pair[1], pair[0])
        } else {
          // 5% 接头消息
          mix.message = (mix.message ?? 0) + 1
          const room = rooms[Math.floor(rng() * rooms.length)]
          if (room) {
            const sender = room.parties[Math.floor(rng() * 2)] ?? room.parties[0] ?? ''
            store.sendMeetMessage(sender, room.roomId, messageTexts[Math.floor(rng() * messageTexts.length)] ?? '马上到')
          }
        }
      } catch (e) {
        if (e instanceof DataError) dataErrors += 1
        else unexpectedErrors += 1
      }
      latencies[op] = performance.now() - t0
    }
    const wallMs = performance.now() - wallStart

    const stats = statsOf(latencies)
    const errorRate = (dataErrors + unexpectedErrors) / TOTAL_OPS
    reportData.workload = {
      totalOps: TOTAL_OPS,
      mix,
      stats,
      errorRate,
      dataErrors,
      unexpectedErrors,
      wallMs,
      opsPerSec: TOTAL_OPS / (wallMs / 1000),
    }

    expect(unexpectedErrors).toBe(0)
    expect(dataErrors).toBe(0) // 负载设计规避了所有可预期拒绝路径
    expect(errorRate).toBeLessThan(0.001)
    // 宽松护栏：百人规模内存 store 单操作 P99 不应超过 50ms
    expect(stats.p99Ms).toBeLessThan(50)
    expect(stats.p50Ms).toBeLessThan(stats.p99Ms + 1e-9)
    expect(wallMs).toBeLessThan(30_000)
  })
})

// ---------- 2. 规模测试：10,000 条信号 ----------

describe('规模测试：10k 信号 getNearbySignals', () => {
  it('中位数 < 50ms', { timeout: 60_000 }, () => {
    const store = createRegisteredMemoryStore({ now: () => FIXED_NOW })
    const rng = mulberry32(11223344)
    const VISITORS = 200
    const SIGNALS = 10_000
    const cosLat = Math.cos((BASE_POINT.lat * Math.PI) / 180)

    store.ensureVisitor({ id: 'probe', name: '压测探针', ageConfirmedAt: new Date(FIXED_NOW).toISOString() })
    for (let i = 0; i < VISITORS; i += 1) {
      store.ensureVisitor({ id: `pv-${i}`, name: `压测访客${i}`, ageConfirmedAt: new Date(FIXED_NOW).toISOString() })
    }

    // 10k 条 active 信号：同一切片（最坏情况：全部命中筛选进入排序），50–4800m 均匀散布
    const seedStart = performance.now()
    const CHUNK = 1000
    for (let c = 0; c < SIGNALS / CHUNK; c += 1) {
      const signals = Array.from({ length: CHUNK }, (_, j) => {
        const idx = c * CHUNK + j
        const dist = 50 + rng() * 4600 // 最大 4650m，叠加网格吸附最坏偏移 ~212m 仍在 5km 内
        const bearing = rng() * Math.PI * 2
        return {
          id: `ps-${idx}`,
          visitorId: `pv-${idx % VISITORS}`,
          slice: 'coffee' as SliceKey,
          lat: BASE_POINT.lat + (dist * Math.cos(bearing)) / 111320,
          lng: BASE_POINT.lng + (dist * Math.sin(bearing)) / (111320 * cosLat),
          placeLabel: `压测地标 ${idx}`,
          note: `压测信号 ${idx}，随时可加入`,
          need: 1 + Math.floor(rng() * 9),
          ttlMinutes: 120 as const,
          createdAt: new Date(FIXED_NOW - 5 * 60 * 1000).toISOString(),
        }
      })
      store.seed({ signals })
    }
    const seedWallMs = performance.now() - seedStart

    const query = () =>
      store.getNearbySignals('probe', {
        slice: 'coffee',
        origin: { lat: BASE_POINT.lat, lng: BASE_POINT.lng },
        radiusMeters: 5000,
      })

    // 预热（触发 JIT / 惰性过期首次全表扫描）
    let resultSize = 0
    for (let i = 0; i < 3; i += 1) resultSize = query().length

    const RUNS = 25
    const samples = new Float64Array(RUNS)
    for (let i = 0; i < RUNS; i += 1) {
      const t0 = performance.now()
      resultSize = query().length
      samples[i] = performance.now() - t0
    }
    const stats = statsOf(samples)
    reportData.scale = {
      signalCount: SIGNALS,
      seedWallMs,
      runs: RUNS,
      resultSize,
      stats,
      medianUnder50ms: stats.p50Ms < 50,
    }

    // 5km 半径覆盖全部 10k 信号（网格吸附最坏外推 ~212m，50–4800m 均在界内），结果截断到 NEARBY_LIMIT
    expect(resultSize).toBe(Math.min(SIGNALS, NEARBY_LIMIT))
    expect(stats.p50Ms).toBeLessThan(50)
  })
})
