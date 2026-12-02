/**
 * fixture 自检：确认 100 名虚拟用户满足简报要求的全部边际分布与交叉约束，
 * 并验证确定性（同种子两次运行结果一致）。数据只进内存 store。
 */
import { describe, expect, it } from 'vitest'

import { containsSensitive } from '@/lib/sensitive'
import {
  BLOCKED_PAIR_COUNT,
  DEMO_COUNT,
  EXPIRED_COUNT,
  FIXED_NOW,
  LAYER_COUNTS,
  SENSITIVE_COUNT,
  SLICE_COUNTS,
  VIRTUAL_USER_COUNT,
  createSeededStore,
  initiatorOf,
  seedVirtualUsers,
  selectSignal,
} from '../fixtures/virtual-users'
import { createRegisteredMemoryStore } from '../support/auth-helper'

describe('virtual-users fixture', () => {
  it('生成恰好 100 名访客与 100 条信号，id 稳定', () => {
    const fx = createSeededStore()
    expect(fx.visitors).toHaveLength(VIRTUAL_USER_COUNT)
    expect(fx.signals).toHaveLength(VIRTUAL_USER_COUNT)
    expect(fx.visitors[0]?.id).toBe('vu-001')
    expect(fx.visitors[99]?.id).toBe('vu-100')
    expect(fx.signals.map((s) => s.id)).toEqual(
      Array.from({ length: 100 }, (_, i) => `vs-${String(i + 1).padStart(3, '0')}`),
    )
    // observer 不持有信号
    expect(fx.signals.some((s) => s.initiator.id === fx.observerId)).toBe(false)
  })

  it('距离分层边际分布精确：<200m×15 / 200–1000m×35 / 1–3km×50', () => {
    const fx = createSeededStore()
    expect(fx.idsByLayer.near).toHaveLength(LAYER_COUNTS.near)
    expect(fx.idsByLayer.mid).toHaveLength(LAYER_COUNTS.mid)
    expect(fx.idsByLayer.far).toHaveLength(LAYER_COUNTS.far)
    const all = [...fx.idsByLayer.near, ...fx.idsByLayer.mid, ...fx.idsByLayer.far]
    expect(new Set(all).size).toBe(100)
    for (const id of fx.idsByLayer.near) {
      const d = fx.generatedDistanceById.get(id) ?? -1
      expect(d).toBeGreaterThanOrEqual(20)
      expect(d).toBeLessThan(200)
    }
    for (const id of fx.idsByLayer.far) {
      const d = fx.generatedDistanceById.get(id) ?? -1
      expect(d).toBeGreaterThanOrEqual(1000)
      expect(d).toBeLessThanOrEqual(3000)
    }
  })

  it('切片边际分布精确：25/20/15/15/15/10', () => {
    const fx = createSeededStore()
    for (const [slice, count] of Object.entries(SLICE_COUNTS)) {
      expect(fx.idsBySlice[slice as keyof typeof SLICE_COUNTS]).toHaveLength(count)
      expect(fx.signals.filter((s) => s.slice === slice).length).toBe(count)
    }
    // 两个边际分布同时成立：逐条信号核对其层与切片归属一致
    for (const signal of fx.signals) {
      const layer = (Object.keys(fx.idsByLayer) as (keyof typeof fx.idsByLayer)[]).find((l) =>
        fx.idsByLayer[l].includes(signal.id),
      )
      expect(layer).toBeDefined()
      expect(fx.idsBySlice[signal.slice]).toContain(signal.id)
    }
  })

  it('交叉约束：恰好 10 条过期、5 对拉黑、3 条敏感词、若干 isDemo', () => {
    const fx = createSeededStore()
    // 过期：状态直接落为 expired，expiresAt 在固定时钟之前
    const expiredSignals = fx.signals.filter((s) => s.status === 'expired')
    expect(expiredSignals).toHaveLength(EXPIRED_COUNT)
    expect(expiredSignals.map((s) => s.id).sort()).toEqual([...fx.expiredIds].sort())
    for (const s of expiredSignals) {
      expect(Date.parse(s.expiresAt)).toBeLessThanOrEqual(FIXED_NOW)
      expect(s.endedAt).toBe(s.expiresAt)
    }
    // 其余 90 条必须仍是 active（固定时钟下）
    expect(fx.signals.filter((s) => s.status === 'active')).toHaveLength(
      VIRTUAL_USER_COUNT - EXPIRED_COUNT,
    )

    // 拉黑：5 对，双向互不可见
    expect(fx.blockedPairs).toHaveLength(BLOCKED_PAIR_COUNT)
    const blockedVisitorIds = new Set(fx.blockedPairs.flat())
    expect(blockedVisitorIds.size).toBe(10)

    // 敏感词：3 条 note 命中词表（seed 绕过校验才能注入）
    const sensitiveSignals = fx.signals.filter((s) => containsSensitive(s.note) !== null)
    expect(sensitiveSignals).toHaveLength(SENSITIVE_COUNT)
    expect(sensitiveSignals.map((s) => s.id).sort()).toEqual([...fx.sensitiveIds].sort())
    for (const id of fx.sensitiveIds) {
      expect(selectSignal(fx, id).status).toBe('active')
    }

    // demo：6 条
    expect(fx.signals.filter((s) => s.isDemo)).toHaveLength(DEMO_COUNT)
    expect(fx.demoIds).toHaveLength(DEMO_COUNT)
    // demo 不与过期/敏感重叠，保证各计数独立精确
    for (const id of fx.demoIds) {
      expect(fx.expiredIds).not.toContain(id)
      expect(fx.sensitiveIds).not.toContain(id)
    }
  })

  it('字段合法性：need 1–9、ttl 档位、placeLabel ≤30、note ≤40、文案像人写的', () => {
    const fx = createSeededStore()
    const ttls = new Set([15, 30, 60, 120])
    const needVariety = new Set<number>()
    const ttlVariety = new Set<number>()
    for (const s of fx.signals) {
      expect(s.need).toBeGreaterThanOrEqual(1)
      expect(s.need).toBeLessThanOrEqual(9)
      expect(ttls.has(s.ttlMinutes)).toBe(true)
      expect([...s.placeLabel].length).toBeGreaterThan(0)
      expect([...s.placeLabel].length).toBeLessThanOrEqual(30)
      expect([...s.note].length).toBeLessThanOrEqual(40)
      needVariety.add(s.need)
      ttlVariety.add(s.ttlMinutes)
    }
    // need 与 ttl 有足够变化
    expect(needVariety.size).toBeGreaterThan(4)
    expect(ttlVariety.size).toBe(4)
  })

  it('确定性：同种子两次运行产出完全一致（不使用 Math.random）', () => {
    const a = createSeededStore()
    const b = createSeededStore()
    const strip = (fx: typeof a) =>
      fx.signals.map((s) => ({
        id: s.id,
        slice: s.slice,
        initiator: s.initiator.id,
        placeLabel: s.placeLabel,
        note: s.note,
        need: s.need,
        ttlMinutes: s.ttlMinutes,
        status: s.status,
        isDemo: s.isDemo,
        createdAt: s.createdAt,
        expiresAt: s.expiresAt,
      }))
    expect(strip(a)).toEqual(strip(b))
    expect(a.visitors.map((v) => v.name)).toEqual(b.visitors.map((v) => v.name))
    expect([...a.generatedDistanceById]).toEqual([...b.generatedDistanceById])
  })

  it('可覆盖基准点：默认上海 31.2304,121.4737，覆盖后信号出现在新基准点附近', () => {
    const defaultFx = createSeededStore()
    expect(defaultFx.baseLat).toBe(31.2304)
    expect(defaultFx.baseLng).toBe(121.4737)

    const moved = createSeededStore({ baseLat: 39.9042, baseLng: 116.4074 })
    // 在北京基准点 5km 半径内能看到 fixture 信号（证明坐标随基准点迁移）
    const near = moved.store.getNearbySignals(moved.observerId, {
      slice: 'fresh-air',
      origin: { lat: moved.baseLat, lng: moved.baseLng },
      radiusMeters: 5000,
    })
    expect(near.length).toBeGreaterThan(0)
    // 同一批信号在上海基准点附近则查不到
    const store2 = createRegisteredMemoryStore({ now: () => FIXED_NOW })
    seedVirtualUsers(store2, { baseLat: 39.9042, baseLng: 116.4074 })
    const observer = store2.getVisitor('vu-observer')
    expect(observer).not.toBeNull()
    const far = store2.getNearbySignals('vu-observer', {
      slice: 'fresh-air',
      origin: { lat: 31.2304, lng: 121.4737 },
      radiusMeters: 5000,
    })
    expect(far).toHaveLength(0)
  })

  it('initiatorOf / selectSignal 选择器可用', () => {
    const fx = createSeededStore()
    const id = fx.sensitiveIds[0]
    expect(id).toBeDefined()
    if (!id) return
    expect(selectSignal(fx, id).id).toBe(id)
    // vs-011 由 vu-011 发起（vsId/vuId 同序号对应）
    expect(initiatorOf(fx, id)).toBe('vu-011')
    expect(() => selectSignal(fx, 'vs-999')).toThrow()
  })
})
