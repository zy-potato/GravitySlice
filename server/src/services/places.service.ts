/**
 * 高德地点搜索服务端代理（V1.2-3，v1.2-3-plaza.md §1.3）。
 * - 仅从服务端 config.amapKey 读取密钥，绝不进前端、响应或日志；
 * - 仅向高德传搜索词与可选城市名，严禁传访客 ID / 精确坐标 / 客户端 IP；
 * - 命中坐标经 GCJ-02 → WGS-84 转换并 snapToGrid(100) 吸附后返回；
 * - 未配置 AMAP_KEY 时自动回退内置 68 地点检索，保证本机零密钥开箱可用。
 */
import type { Pool } from 'pg'
import {
  PLACE_CITY_MAX,
  PLACE_DETAIL_MAX,
  PLACE_HITS_MAX,
  PLACE_NAME_MAX,
  PLACE_QUERY_MAX,
  type PlaceHit,
  type PlaceSearchOptions,
} from '@/data/constants'
import { DataError } from '@/data/errors'
import { snapToGrid } from '@/lib/grid'
import { CITIES, PLACES } from '@/lib/places'

const ORIGIN_GRID_METERS = 100

import type { ServerConfig } from '../config'
import type { RedisClient } from '../redis/client'
import { gcjToWgs, parseAmapLocation, validLatLng } from './geo'
import { consumeRateBucket, requireActiveUser } from './signal.shared'

const AMAP_TEXT_URL = 'https://restapi.amap.com/v3/place/text'
const AMAP_GEO_URL = 'https://restapi.amap.com/v3/geocode/geo'
const AMAP_SEARCH_TIMEOUT_MS = 3000
const PLACES_SEARCH_WINDOW_MS = 60_000
const PLACES_SEARCH_LIMIT = 30

const amapText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const clip = (text: string, max: number): string => {
  const chars = [...text]
  return chars.length > max ? chars.slice(0, max).join('') : text
}

function joinPlaceParts(parts: string[]): string {
  const kept: string[] = []
  for (const part of parts) {
    if (!part || kept.includes(part)) continue
    let rest = part
    for (let i = 0; i < kept.length; i += 1) {
      const suffix = kept.slice(i).join('')
      if (rest.startsWith(suffix)) {
        rest = rest.slice(suffix.length)
        break
      }
    }
    if (rest) kept.push(rest)
  }
  return kept.join('')
}

function amapServiceFailure(infocode: unknown): boolean {
  const code = typeof infocode === 'number' ? String(infocode) : typeof infocode === 'string' ? infocode.trim() : ''
  return /^[14]\d{4}$/.test(code)
}

interface RawAmapCandidate {
  name: string
  detail: string
  city: string
  location: unknown
}

function poiCandidates(body: Record<string, unknown>): RawAmapCandidate[] {
  const pois = Array.isArray(body.pois) ? body.pois : []
  const out: RawAmapCandidate[] = []
  for (const poi of pois) {
    if (poi === null || typeof poi !== 'object') continue
    const rec = poi as Record<string, unknown>
    out.push({
      name: amapText(rec.name),
      detail: joinPlaceParts([amapText(rec.pname), amapText(rec.cityname), amapText(rec.adname), amapText(rec.address)]),
      city: amapText(rec.cityname) || amapText(rec.pname),
      location: rec.location,
    })
  }
  return out
}

function geocodeCandidates(body: Record<string, unknown>): RawAmapCandidate[] {
  const geocodes = Array.isArray(body.geocodes) ? body.geocodes : []
  const out: RawAmapCandidate[] = []
  for (const geo of geocodes) {
    if (geo === null || typeof geo !== 'object') continue
    const rec = geo as Record<string, unknown>
    const region = joinPlaceParts([amapText(rec.province), amapText(rec.city), amapText(rec.district)])
    const full = amapText(rec.formatted_address) || joinPlaceParts([region, amapText(rec.street), amapText(rec.number)])
    const name = region && full.startsWith(region) && full.length > region.length ? full.slice(region.length) : full
    out.push({
      name,
      detail: full,
      city: amapText(rec.city) || amapText(rec.province),
      location: rec.location,
    })
  }
  return out
}

function toSnappedPlaceHits(candidates: RawAmapCandidate[]): PlaceHit[] {
  const seen = new Set<string>()
  const items: PlaceHit[] = []
  for (const candidate of candidates) {
    if (items.length >= PLACE_HITS_MAX) break
    if (!candidate.name) continue
    const gcj = parseAmapLocation(candidate.location)
    if (!gcj) continue
    const wgs = gcjToWgs(gcj.lat, gcj.lng)
    if (!validLatLng(wgs.lat, wgs.lng)) continue
    const { lat, lng } = snapToGrid(wgs.lat, wgs.lng, ORIGIN_GRID_METERS)
    const name = clip(candidate.name, PLACE_NAME_MAX)
    const dedupeKey = `${name}|${lat.toFixed(6)},${lng.toFixed(6)}`
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    items.push({
      id: `p${items.length + 1}`,
      name,
      detail: clip(candidate.detail, PLACE_DETAIL_MAX),
      city: clip(candidate.city, PLACE_CITY_MAX),
      lat,
      lng,
    })
  }
  return items
}

function searchBuiltinPlaces(q: string, rawCity: string): PlaceHit[] {
  const needle = q.toLowerCase()
  const cityKey = rawCity ? clip(rawCity, PLACE_CITY_MAX).replace(/市$/, '') : ''
  const seen = new Set<string>()
  const preferred: PlaceHit[] = []
  const others: PlaceHit[] = []

  for (const place of PLACES) {
    if (!cityKey && others.length >= PLACE_HITS_MAX) break
    if (!place.name.toLowerCase().includes(needle)) continue
    const { lat, lng } = snapToGrid(place.lat, place.lng, ORIGIN_GRID_METERS)
    const name = clip(place.name, PLACE_NAME_MAX)
    const dedupeKey = `${name}|${lat},${lng}`
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    const city = CITIES.find((item) => item.id === place.cityId)?.name ?? ''
    const hit: PlaceHit = {
      id: place.id,
      name,
      detail: clip(city, PLACE_DETAIL_MAX),
      city: clip(city, PLACE_CITY_MAX),
      lat,
      lng,
    }
    if (cityKey && city.replace(/市$/, '') === cityKey) preferred.push(hit)
    else others.push(hit)
  }
  return (cityKey ? [...preferred, ...others] : others).slice(0, PLACE_HITS_MAX)
}

export interface PlacesServiceDeps {
  pool: Pool
  redis: RedisClient
  config: ServerConfig
  now: () => number
  fetchImpl?: typeof fetch
  logger?: { warn: (obj: Record<string, unknown>, msg: string) => void }
}

export function createPlacesService(deps: PlacesServiceDeps) {
  const { pool, redis, config, now, logger } = deps
  const doFetch: typeof fetch = deps.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
  const amapKey = config.amapKey.trim()

  const unavailable = () => new DataError('地点搜索暂时连不上，换个说法或用预设地点', 'unavailable')

  async function amapGet(
    base: string,
    params: Record<string, string>,
    lenient = false,
  ): Promise<Record<string, unknown> | null> {
    const query = new URLSearchParams({ ...params, output: 'JSON', key: amapKey })
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), AMAP_SEARCH_TIMEOUT_MS)
    let body: unknown
    try {
      const res = await doFetch(`${base}?${query.toString()}`, { method: 'GET', signal: controller.signal })
      if (res.status !== 200) {
        logger?.warn({ status: res.status }, 'Amap upstream HTTP error')
        try {
          await res.body?.cancel()
        } catch {
          // 忽略取消流失败
        }
        throw unavailable()
      }
      body = await res.json()
    } catch (err) {
      if (!(err instanceof DataError)) {
        logger?.warn({ name: err instanceof Error ? err.name : 'unknown' }, 'Amap upstream fetch failed')
      }
      // 绝不向上抛出可能带有 URL（内含 AMAP_KEY）的底层异常
      throw unavailable()
    } finally {
      clearTimeout(timer)
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw unavailable()
    const rec = body as Record<string, unknown>
    if (String(rec.status) === '1') return rec
    const infocode =
      typeof rec.infocode === 'string' || typeof rec.infocode === 'number' ? String(rec.infocode).trim() : ''
    if (lenient && String(rec.status) === '0' && /^\d{5}$/.test(infocode) && !amapServiceFailure(infocode)) {
      return null
    }
    logger?.warn(
      {
        status: typeof rec.status === 'string' || typeof rec.status === 'number' ? rec.status : undefined,
        infocode: infocode || undefined,
        info: typeof rec.info === 'string' ? rec.info : undefined,
      },
      'Amap upstream API rejected request',
    )
    throw unavailable()
  }

  return {
    async searchPlaces(visitorId: string, query: string, options?: PlaceSearchOptions): Promise<PlaceHit[]> {
      await requireActiveUser(pool, visitorId)
      const q = typeof query === 'string' ? query.trim() : ''
      if (q === '') throw new DataError('输入要搜索的地点', 'invalid_input')
      if ([...q].length > PLACE_QUERY_MAX) throw new DataError('搜索词太长了', 'invalid_input')

      const rawCity = typeof options?.city === 'string' ? clip(options.city.trim(), PLACE_CITY_MAX) : ''

      await consumeRateBucket(
        redis,
        `gs:rl:places:${visitorId}`,
        now(),
        PLACES_SEARCH_WINDOW_MS,
        PLACES_SEARCH_LIMIT,
        '搜索地点太频繁了，稍后再试',
      )

      if (!amapKey) {
        return searchBuiltinPlaces(q, rawCity)
      }

      const textParams: Record<string, string> = {
        keywords: q,
        offset: String(PLACE_HITS_MAX),
        page: '1',
        extensions: 'base',
      }
      if (rawCity) {
        textParams.city = rawCity
        textParams.citylimit = 'false'
      }
      const textBody = await amapGet(AMAP_TEXT_URL, textParams, false)
      let items = textBody ? toSnappedPlaceHits(poiCandidates(textBody)) : []
      if (items.length === 0) {
        const geoParams: Record<string, string> = { address: q }
        if (rawCity) geoParams.city = rawCity
        const geoBody = await amapGet(AMAP_GEO_URL, geoParams, true)
        items = geoBody ? toSnappedPlaceHits(geocodeCandidates(geoBody)) : []
      }
      return items
    },
  }
}

export type PlacesService = ReturnType<typeof createPlacesService>
