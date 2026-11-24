import { useEffect, useMemo, useState } from 'react'
import { FOLLOWS_LIMIT_MAX, data, type SocialRelation } from '@/data'

const EMPTY_RELATIONS: ReadonlyMap<string, SocialRelation> = new Map()

/**
 * 批量查询当前访客与一组目标访客的双层关系（DATA §33.3）：
 * 自动去重、跳过自己与空串，按 FOLLOWS_LIMIT_MAX（100）分批并发请求；
 * 状态绑定所属 visitorId，切换账号或请求失败时不延续旧账号映射（CODE P2-5）。
 */
export function useSocialRelations(
  visitorId: string,
  targetVisitorIds: readonly string[],
  depsTick = 0,
): ReadonlyMap<string, SocialRelation> {
  const [state, setState] = useState<{
    ownerId: string
    map: ReadonlyMap<string, SocialRelation>
  }>({ ownerId: '', map: EMPTY_RELATIONS })

  const idsKey = useMemo(() => {
    const seen = new Set<string>()
    const unique: string[] = []
    for (const id of targetVisitorIds) {
      if (!id || id === visitorId || seen.has(id)) continue
      seen.add(id)
      unique.push(id)
    }
    unique.sort()
    return unique.join('\0')
  }, [targetVisitorIds, visitorId])

  useEffect(() => {
    if (!visitorId || !idsKey) return
    let alive = true
    const ids = idsKey.split('\0')
    const chunks: string[][] = []
    for (let i = 0; i < ids.length; i += FOLLOWS_LIMIT_MAX) {
      chunks.push(ids.slice(i, i + FOLLOWS_LIMIT_MAX))
    }
    Promise.all(chunks.map((chunk) => data.getSocialRelations(visitorId, chunk)))
      .then((records) => {
        if (!alive) return
        const next = new Map<string, SocialRelation>()
        for (const record of records) {
          for (const [id, rel] of Object.entries(record)) {
            next.set(id, rel)
          }
        }
        setState({ ownerId: visitorId, map: next })
      })
      .catch(() => {
        if (!alive) return
        setState({ ownerId: visitorId, map: EMPTY_RELATIONS })
      })
    return () => {
      alive = false
    }
  }, [visitorId, idsKey, depsTick])

  if (!visitorId || !idsKey || state.ownerId !== visitorId) {
    return EMPTY_RELATIONS
  }
  return state.map
}
