import { describe, expect, it } from 'vitest'
import { TRENDING_NEW_BADGE_MAX, capNewBadges, suggestionsFor } from '@/app/search/trending'

describe('V1.3-4c 热榜「新」标记封顶（design-v1.3-4b 低）', () => {
  it('按名次先到先得只保留前 3 个「新」，「热」与空标记不变', () => {
    const items = (['hot', 'new', 'new', null, 'new', 'new', 'hot', 'new'] as const).map((badge) => ({ badge }))
    expect(TRENDING_NEW_BADGE_MAX).toBe(3)
    expect(capNewBadges(items)).toEqual(['hot', 'new', 'new', null, 'new', null, 'hot', null])
  })

  it('不足上限时原样保留；空列表返回空', () => {
    expect(capNewBadges([{ badge: 'new' }, { badge: null }])).toEqual(['new', null])
    expect(capNewBadges([])).toEqual([])
  })
})

describe('输入态联想（本机计算，不发请求）', () => {
  it('前缀优先、去掉与输入完全相同的历史项', () => {
    const history = [
      { q: '咖啡', at: 1 },
      { q: '手冲咖啡', at: 2 },
      { q: '咖啡馆', at: 3 },
    ]
    const out = suggestionsFor('咖啡', history as never, null)
    expect(out.map((item) => item.value)).toEqual(['咖啡馆', '手冲咖啡'])
  })
})
