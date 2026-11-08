import { haversineMeters } from '../haversine'
import { CITIES, PLACES } from './data'
import type { City, Place } from './types'

export { CITIES, PLACES }
export type { City, Place, PlaceKind } from './types'

export const DEFAULT_PLACE: Place = PLACES[0]!

export function findPlace(id: string): Place | undefined {
  return PLACES.find((place) => place.id === id)
}

export function findCity(id: string): City | undefined {
  return CITIES.find((city) => city.id === id)
}

export function placesInCity(cityId: string): Place[] {
  return PLACES.filter((place) => place.cityId === cityId)
}

export function placeDisplayName(place: Place): string {
  const city = findCity(place.cityId)
  return city ? `${city.name} · ${place.name}` : place.name
}

/** 相等 0 > 前缀 1 > 包含 2；不匹配返回 -1 */
function rank(text: string, q: string): number {
  const t = text.toLowerCase()
  if (t === q) return 0
  if (t.startsWith(q)) return 1
  return t.includes(q) ? 2 : -1
}

export function searchPlaces(query: string, limit = 20): Place[] {
  const q = query.trim().toLowerCase()
  if (q === '') return []
  const scored: Array<{ place: Place; score: number; index: number }> = []
  PLACES.forEach((place, index) => {
    const cityName = findCity(place.cityId)?.name ?? ''
    const ranks = [rank(place.name, q), ...(place.aliases ?? []).map((a) => rank(a, q)), rank(cityName, q)].filter(
      (r) => r >= 0,
    )
    if (ranks.length > 0) scored.push({ place, score: Math.min(...ranks), index })
  })
  scored.sort((a, b) => a.score - b.score || a.index - b.index)
  return scored.slice(0, Math.max(0, limit)).map((s) => s.place)
}

/** 调用方只传 §9.2 吸附后的坐标 */
export function nearestCity(lat: number, lng: number, maxKm = 80): City | undefined {
  let best: City | undefined
  let bestM = maxKm * 1000
  for (const city of CITIES) {
    const m = haversineMeters(lat, lng, city.lat, city.lng)
    if (m <= bestM) {
      best = city
      bestM = m
    }
  }
  return best
}

export function pushRecentPlace(recent: readonly string[], placeId: string, max = 5): string[] {
  return [placeId, ...recent.filter((id) => id !== placeId)].slice(0, Math.max(0, max))
}
