/**
 * V1.3-4b 搜索探索页的本机逻辑（docs/data/v1.3-4-plaza-search-metrics.md §4.5）与草稿分区恢复（§1.1）：
 * - 输入态联想只用本机历史 + 已拉到的话题：前缀优先、其次包含；`#` 前缀忽略；同名去重；最多 6 条；
 *   与输入完全相同的历史不再联想（就是它本身）；
 * - 旧草稿没有 category、或值不认识时按 null 读出，不丢整篇。
 */
import { describe, expect, it } from 'vitest'

import type { SearchTrending } from '@/data'
import { parseDraftRecord } from '@/app/plaza/draftRecord'
import { suggestionsFor } from '@/app/search/trending'

const history = (...qs: string[]) => qs.map((q) => ({ q, at: '2026-12-03T00:00:00.000Z' }))

function trendingWith(...tags: string[]): SearchTrending {
  return {
    topics: tags.map((tag) => ({ tag, badge: null })),
    posts: [],
    citySignals: null,
    generatedAt: '2026-12-03T00:00:00.000Z',
  }
}

describe('suggestionsFor（输入态本机联想）', () => {
  it('空输入不联想', () => {
    expect(suggestionsFor('  ', history('咖啡'), trendingWith('咖啡'))).toEqual([])
  })

  it('前缀匹配排在包含匹配前面；历史与话题都参与', () => {
    const out = suggestionsFor('咖', history('手冲咖啡', '咖啡馆'), trendingWith('咖啡探店', '周末'))
    expect(out.map((item) => item.value)).toEqual(['咖啡馆', '咖啡探店', '手冲咖啡'])
    expect(out.find((item) => item.value === '咖啡探店')?.kind).toBe('topic')
  })

  it('# 前缀与大小写都不影响匹配', () => {
    const out = suggestionsFor('#Run', [], trendingWith('running', 'walk'))
    expect(out).toEqual([{ kind: 'topic', value: 'running' }])
  })

  it('与输入完全相同的历史不再出现；同类同名去重；最多 6 条', () => {
    expect(suggestionsFor('篮球', history('篮球'), null)).toEqual([])
    const many = history('a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'A1')
    expect(suggestionsFor('a', many, null)).toHaveLength(6)
    expect(suggestionsFor('a1', history('a1x', 'A1X'), null)).toHaveLength(1)
  })

  it('热榜还没拉到（null）时只用历史', () => {
    expect(suggestionsFor('羽', history('羽毛球'), null)).toEqual([{ kind: 'history', value: '羽毛球' }])
  })
})

describe('parseDraftRecord（草稿的内容分区）', () => {
  const VISITOR = '6f1c2a4e-8b3d-4f5a-9c7e-1a2b3c4d5e6f'
  const base = {
    id: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
    visitorId: VISITOR,
    title: '',
    text: '周末去爬山',
    slice: null,
    cityId: null,
    placeId: null,
    aspect: null,
    crops: {},
    images: [],
    video: null,
    createdAt: '2026-12-03T00:00:00.000Z',
    updatedAt: '2026-12-03T00:00:00.000Z',
  }

  it('旧草稿没有 category：按 null 读出（发布时缺省推导）', () => {
    const record = parseDraftRecord(base, VISITOR)
    expect(record).not.toBeNull()
    expect(record?.category).toBeNull()
  })

  it('合法分区原样恢复；不认识的值按 null，不丢整篇', () => {
    expect(parseDraftRecord({ ...base, category: 'sports' }, VISITOR)?.category).toBe('sports')
    const odd = parseDraftRecord({ ...base, category: 'dating' }, VISITOR)
    expect(odd).not.toBeNull()
    expect(odd?.category).toBeNull()
  })
})
