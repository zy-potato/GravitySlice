import { describe, expect, it } from 'vitest'

import {
  buildInterestProfileFromEvents,
  decayFactor,
  inferWhitelistCityId,
  rerankCandidates,
  scoreCandidate,
  type RecommendCandidate,
} from '../../server/src/services/recommend.shared'

const NOW = Date.UTC(2026, 10, 27, 12, 0, 0)
const DAY_MS = 24 * 60 * 60_000

describe('V1.2-4b 轻量推荐纯核心单测（R1 画像与 R2 重排打散）', () => {
  it('R1 指数衰减符合 7 天半衰期与事件权重梯度，且常驻城市仅认白名单零坐标', () => {
    expect(decayFactor(0)).toBeCloseTo(1, 5)
    expect(decayFactor(7 * DAY_MS)).toBeCloseTo(0.5, 5)
    expect(decayFactor(14 * DAY_MS)).toBeCloseTo(0.25, 5)

    // 仅允许 CITIES 白名单或城市名前缀；精确数字或未知串返回 null
    expect(inferWhitelistCityId('sh')).toBe('sh')
    expect(inferWhitelistCityId(null, '上海市 · 静安寺咖啡')).toBe('sh')
    expect(inferWhitelistCityId('unknown-city', '31.23456, 121.47891')).toBeNull()

    const profile = buildInterestProfileFromEvents(
      'u1',
      [
        { kind: 'meetup', slice: 'coffee', atMs: NOW - 1 * DAY_MS },
        { kind: 'conversion', slice: 'coffee', tags: ['手冲', 'SOE'], cityId: 'sh', atMs: NOW - 1 * DAY_MS },
        { kind: 'like', slice: 'coffee', tags: ['手冲'], cityId: 'sh', atMs: NOW - 2 * DAY_MS },
        { kind: 'view', slice: 'basketball', tags: ['野球'], cityId: 'bj', atMs: NOW - 2 * DAY_MS },
        { kind: 'feedback_less', slice: 'basketball', tags: ['野球'], atMs: NOW - 1 * DAY_MS },
        // 超过 30 天的旧行为不计入
        { kind: 'meetup', slice: 'gaming', tags: ['开黑'], cityId: 'hz', atMs: NOW - 35 * DAY_MS },
      ],
      NOW,
    )

    expect(profile.sliceWeights.coffee).toBeGreaterThan(8)
    expect(profile.sliceWeights.basketball).toBeLessThan(0)
    expect(profile.sliceWeights.gaming).toBeUndefined()
    expect(profile.tagWeights['手冲']).toBeGreaterThan(4)
    expect(profile.tagWeights['野球']).toBeLessThan(0)
    expect(profile.homeCityId).toBe('sh')
    expect(profile.interactionCount).toBe(5)
    // V1.3-4：信号/碰面类事件按切片映射折算到分区（咖啡 → 城市探索、篮球 → 运动户外）；帖子事件以显式分区为准
    expect(profile.categoryWeights['city-guide']).toBeGreaterThan(8)
    expect(profile.categoryWeights.sports).toBeLessThan(0)
    expect(JSON.stringify(profile)).not.toMatch(/\b(lat|lng|geom|gender|age)\b/i)
  })

  it('R2 scoreCandidate 对偏好切片/#标签/同城/关系/未曝光显著拉高，已曝光大幅降权', () => {
    const profile = buildInterestProfileFromEvents(
      'u1',
      [
        { kind: 'meetup', slice: 'coffee', atMs: NOW - 1 * DAY_MS },
        { kind: 'favorite', slice: 'coffee', tags: ['手冲'], cityId: 'sh', atMs: NOW - 1 * DAY_MS },
        { kind: 'feedback_less', slice: 'gaming', atMs: NOW - 1 * DAY_MS },
      ],
      NOW,
    )

    const preferred: RecommendCandidate = {
      id: 'p1',
      authorId: 'a1',
      slice: 'coffee',
      category: 'city-guide',
      cityId: 'sh',
      tags: ['手冲'],
      likeCount: 2,
      commentCount: 1,
      signalCount: 0,
      meetCount: 0,
      createdAtMs: NOW - 3 * 60 * 60_000,
      relationTier: 'mutual',
      isExploreCandidate: true,
      seenAtMs: null,
    }
    const disliked: RecommendCandidate = {
      ...preferred,
      id: 'p2',
      slice: 'gaming',
      category: 'share',
      cityId: 'bj',
      tags: [],
      relationTier: 'none',
    }
    const seenPreferred: RecommendCandidate = {
      ...preferred,
      id: 'p3',
      seenAtMs: NOW - 60 * 60_000,
    }

    const s1 = scoreCandidate(preferred, profile, NOW)
    const s2 = scoreCandidate(disliked, profile, NOW)
    const s3 = scoreCandidate(seenPreferred, profile, NOW)

    expect(s1).toBeGreaterThan(s2 + 6)
    expect(s1).toBeGreaterThan(s3 + 900)
    expect(s2).toBeGreaterThan(s3 + 900)
  })

  it('R2 rerankCandidates 严格遵守同作者不连出、同分区最多连 2 条（V1.3-4 由切片改为分区），且每 5 条穿插非主导分区新帖探索', () => {
    const candidates: RecommendCandidate[] = [
      // 高分全集中在 author1/author2 的 coffee 帖
      { id: 'c1', authorId: 'a1', slice: 'coffee', category: 'city-guide', cityId: 'sh', tags: [], likeCount: 30, commentCount: 0, signalCount: 0, meetCount: 0, createdAtMs: NOW - 10 * DAY_MS, relationTier: 'none', isExploreCandidate: false, seenAtMs: null },
      { id: 'c2', authorId: 'a1', slice: 'coffee', category: 'city-guide', cityId: 'sh', tags: [], likeCount: 28, commentCount: 0, signalCount: 0, meetCount: 0, createdAtMs: NOW - 10 * DAY_MS, relationTier: 'none', isExploreCandidate: false, seenAtMs: null },
      { id: 'c3', authorId: 'a2', slice: 'coffee', category: 'city-guide', cityId: 'sh', tags: [], likeCount: 26, commentCount: 0, signalCount: 0, meetCount: 0, createdAtMs: NOW - 10 * DAY_MS, relationTier: 'none', isExploreCandidate: false, seenAtMs: null },
      { id: 'c4', authorId: 'a3', slice: 'coffee', category: 'city-guide', cityId: 'sh', tags: [], likeCount: 24, commentCount: 0, signalCount: 0, meetCount: 0, createdAtMs: NOW - 10 * DAY_MS, relationTier: 'none', isExploreCandidate: false, seenAtMs: null },
      { id: 'c5', authorId: 'a4', slice: 'meal', category: 'study', cityId: 'sh', tags: [], likeCount: 20, commentCount: 0, signalCount: 0, meetCount: 0, createdAtMs: NOW - 10 * DAY_MS, relationTier: 'none', isExploreCandidate: false, seenAtMs: null },
      { id: 'c6', authorId: 'a5', slice: 'coffee', category: 'city-guide', cityId: 'sh', tags: [], likeCount: 18, commentCount: 0, signalCount: 0, meetCount: 0, createdAtMs: NOW - 10 * DAY_MS, relationTier: 'none', isExploreCandidate: false, seenAtMs: null },
      // 48h 新帖探索池（非主导切片 badminton）
      { id: 'e1', authorId: 'a6', slice: 'badminton', category: 'sports', cityId: 'sh', tags: [], likeCount: 1, commentCount: 0, signalCount: 0, meetCount: 0, createdAtMs: NOW - 2 * 60 * 60_000, relationTier: 'none', isExploreCandidate: true, seenAtMs: null },
    ]
    const scored = candidates.map((item, idx) => ({ item, score: 100 - idx * 5 }))
    const reranked = rerankCandidates(scored, {
      limit: 7,
      hasCategoryFilter: false,
      dominantCategory: 'city-guide',
    })

    expect(reranked).toHaveLength(7)
    // 同作者不连出
    for (let i = 1; i < reranked.length; i += 1) {
      expect(reranked[i]!.authorId).not.toBe(reranked[i - 1]!.authorId)
    }
    // 同分区最多连续 2 条
    for (let i = 2; i < reranked.length; i += 1) {
      const same3 =
        reranked[i]!.category === reranked[i - 1]!.category && reranked[i]!.category === reranked[i - 2]!.category
      expect(same3).toBe(false)
    }
    // 第 5 个槽位（index = 4）优先穿插 48h 探索帖 e1
    expect(reranked[4]!.id).toBe('e1')
  })
})
