/**
 * DeepSeek 大模型辅助帖子转信号服务（V1.3-2，docs/data/v1.3-2-ops-curation.md §6）。
 *
 * 设计要点（LEARNING §2）：
 * 1. 隐私防线：发往 DeepSeek 的请求体仅包含该公开帖子的标题、截断正文（≤500 字）、#标签、切片与公开地名，
 *    严禁携带任何精确/网格坐标、用户 ID、邮箱、手机号或私信内容；
 * 2. 确定性降级：未配置 GS_LLM_API_KEY、上游超时或输出未过切片枚举/长度/敏感词复检时，
 *    自动无感回落本地规则推断（source: 'fallback'），保证转信号链路 100% 可用；
 * 3. 双层 Redis 滑窗限频（单用户 5 次/分钟、30 次/小时），避免被刷爆外部 Token 配额。
 */
import type { FastifyBaseLogger } from 'fastify'
import type { Pool } from 'pg'
import {
  SIGNAL_NOTE_MAX,
  SLICES,
  TTL_MINUTES,
  signalDraftFromPost,
  type PostSignalSuggestion,
  type SliceKey,
  type TtlMinutes,
} from '@/data/constants'
import { DataError } from '@/data/errors'
import { containsSensitive } from '@/lib/sensitive'

import type { ServerConfig } from '../config'
import { scrubSensitiveText } from '../observability/sentry'
import type { RedisClient } from '../redis/client'
import { loadPostTagsMap, visiblePostWhereSql, type PostRow } from './plaza.shared'
import { consumeRateBucket, isUuid, requireRegisteredUser } from './signal.shared'

const SLICE_SET = new Set<string>(SLICES.map((s) => s.key))
const TTL_SET = new Set<number>(TTL_MINUTES)
const UNSAFE_NOTE_RE =
  /(https?:\/\/|www\.|(?<!\d)1[3-9]\d{9}(?!\d)|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|(微信|vx|wx|加v|加我v|qq)[：:\s]*[A-Za-z0-9_-]{4,})/i

const SLICE_KEYWORDS: ReadonlyArray<{ slice: SliceKey; re: RegExp }> = [
  { slice: 'coffee', re: /(咖啡|美式|拿铁|手冲|澳白|特调|cafe|coffee)/i },
  { slice: 'meal', re: /(吃饭|晚饭|午饭|夜宵|火锅|烤肉|拉面|饭搭子|探店|食堂)/i },
  { slice: 'basketball', re: /(篮球|投篮|半场|全场|球场|扣篮|3v3|5v5)/i },
  { slice: 'badminton', re: /(羽毛球|羽球|球拍|双打|单打|球馆)/i },
  { slice: 'gaming', re: /(开黑|上分|王者|lol|瓦罗兰特|游戏|双排|五排|吃鸡)/i },
  { slice: 'fresh-air', re: /(放风|散步|溜达|吹风|晒太阳|公园|压马路|走走)/i },
  { slice: 'other', re: /(看展|逛展|电影|读书|自习|拍照|桌游|书店|演出|音乐|聊天)/i },
]

function clampNote(raw: string): string {
  const clean = raw.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim()
  const chars = [...clean]
  return chars.length <= SIGNAL_NOTE_MAX ? clean : chars.slice(0, SIGNAL_NOTE_MAX).join('')
}

function inferFallbackSuggestion(post: {
  title: string | null
  text: string
  slice: SliceKey | null
  placeId: string | null
  tags: string[]
}): PostSignalSuggestion {
  const combined = `${post.title ?? ''} ${post.text} ${post.tags.join(' ')}`
  let slice: SliceKey = post.slice ?? 'other'
  if (!post.slice) {
    for (const rule of SLICE_KEYWORDS) {
      if (rule.re.test(combined)) {
        slice = rule.slice
        break
      }
    }
  }
  const draft = signalDraftFromPost({
    title: post.title,
    text: post.text,
    slice,
    placeId: post.placeId,
  })
  const note = containsSensitive(draft.note) ? '此刻附近有空，一起吗？' : clampNote(draft.note) || '此刻附近有空，一起吗？'
  const need = slice === 'basketball' || slice === 'badminton' || slice === 'gaming' ? 2 : 1
  const ttlMinutes: TtlMinutes = slice === 'basketball' || slice === 'badminton' ? 120 : 60
  return {
    slice: draft.slice ?? slice,
    note,
    need,
    ttlMinutes,
    source: 'fallback',
  }
}

export interface SuggestSignalServiceDeps {
  pool: Pool
  redis: RedisClient
  config: ServerConfig
  fetchImpl?: typeof fetch
  logger?: FastifyBaseLogger
  now: () => number
}

export function createSuggestSignalService(deps: SuggestSignalServiceDeps) {
  const { pool, redis, config, logger, now } = deps
  const fetchFn = deps.fetchImpl ?? fetch

  return {
    async suggestForPost(viewerId: string, postId: string): Promise<PostSignalSuggestion> {
      await requireRegisteredUser(pool, viewerId)
      if (!isUuid(postId)) {
        throw new DataError('帖子不存在', 'not_found')
      }

      const nowMs = now()
      await consumeRateBucket(redis, `gs:rl:ai-sig:min:${viewerId}`, nowMs, 60_000, 5, '智能建议太频繁了，稍后再试')
      await consumeRateBucket(redis, `gs:rl:ai-sig:hr:${viewerId}`, nowMs, 60 * 60_000, 30, '每小时最多生成 30 次建议')

      const res = await pool.query<PostRow>(
        `SELECT p.* FROM posts p WHERE p.id = $1 AND ${visiblePostWhereSql('p', '$2::uuid')}`,
        [postId, viewerId],
      )
      const post = res.rows[0]
      if (!post) {
        throw new DataError('帖子不存在', 'not_found')
      }

      const tagsMap = await loadPostTagsMap(pool, [post.id])
      const tags = tagsMap.get(post.id) ?? []
      const fallback = inferFallbackSuggestion({
        title: post.title,
        text: post.text,
        slice: post.slice,
        placeId: post.place_id,
        tags,
      })

      if (!config.llmApiKey) {
        return fallback
      }

      // 仅传递经脱敏的公开帖子文本、切片与公开地名，绝不传坐标或任何用户隐私字段
      const userPrompt = JSON.stringify({
        title: scrubSensitiveText(post.title ?? '', 60),
        text: scrubSensitiveText(post.text, 500),
        tags: tags.slice(0, 5).map((t) => scrubSensitiveText(t, 24)),
        currentSlice: post.slice,
        placeLabel: scrubSensitiveText(post.place_label ?? '', 30),
      })

      try {
        const llmBase = config.llmBaseUrl.replace(/\/+$/, '')
        const apiRes = await fetchFn(`${llmBase}/chat/completions`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${config.llmApiKey}`,
          },
          body: JSON.stringify({
            model: config.llmModel,
            temperature: 0.4,
            max_tokens: 180,
            response_format: { type: 'json_object' },
            messages: [
              {
                role: 'system',
                content:
                  '你是同城即时线下约伴助手。根据公开帖子内容，输出严格 JSON：{"slice":"fresh-air|coffee|meal|basketball|badminton|gaming|other","note":"不超过40字的自然中文约伴一句话，不含联系方式与敏感词","need":1到4整数,"ttlMinutes":15|30|60|120}。严禁输出额外说明。',
              },
              { role: 'user', content: userPrompt },
            ],
          }),
          signal: AbortSignal.timeout(config.llmTimeoutMs),
        })

        if (!apiRes.ok) {
          throw new Error(`LLM HTTP ${apiRes.status}`)
        }
        const payload = (await apiRes.json()) as {
          choices?: Array<{ message?: { content?: string } }>
        }
        const rawContent = payload.choices?.[0]?.message?.content?.trim()
        if (!rawContent) return fallback

        const parsed = JSON.parse(rawContent) as Record<string, unknown>
        const slice = typeof parsed.slice === 'string' && SLICE_SET.has(parsed.slice) ? (parsed.slice as SliceKey) : fallback.slice
        const noteRaw = typeof parsed.note === 'string' ? clampNote(parsed.note) : ''
        if (!noteRaw || containsSensitive(noteRaw) || UNSAFE_NOTE_RE.test(noteRaw)) {
          return fallback
        }
        const needNum = typeof parsed.need === 'number' && Number.isInteger(parsed.need) ? parsed.need : fallback.need
        const need = Math.max(1, Math.min(4, needNum))
        const ttlRaw = typeof parsed.ttlMinutes === 'number' ? parsed.ttlMinutes : fallback.ttlMinutes
        const ttlMinutes: TtlMinutes = TTL_SET.has(ttlRaw) ? (ttlRaw as TtlMinutes) : fallback.ttlMinutes

        return {
          slice,
          note: noteRaw,
          need,
          ttlMinutes,
          source: 'deepseek',
        }
      } catch {
        logger?.warn({ llmModel: config.llmModel }, 'DeepSeek suggest-signal degraded to fallback')
        return fallback
      }
    },
  }
}

export type SuggestSignalService = ReturnType<typeof createSuggestSignalService>
