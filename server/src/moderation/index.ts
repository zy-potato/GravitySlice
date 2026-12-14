/**
 * 可插拔云端图片机审服务与本地文本闸门（V1.3-2 → V-AgentReviewer Stage 2 Step 4 分工）。
 *
 * 设计要点（LEARNING §2）：
 * 1. 云审与 Agent 职责彻底解耦（契约 v1.3.17 §5）：
 *    - 云审（阿里云 Green 2.0 ImageModeration / 腾讯云 IMS）只审图片与视频封面，文本通道正式退役；
 *    - `moderateText` 绝不再发起任何外部云审请求：本地硬敏感词（`containsSensitive`）保持零延迟同步拦截；
 *      公域文本（post / comment / signal）在 `agentCovering()` 为真时跳过本地 `SUSPECT_PATTERNS` 隐藏
 *      （消除与 Q4 个人留号的冲突，交由 Agent L0/L1/L2 审核），不健康或私域（dm_message / user_profile）维持兜底；
 * 2. 超时与故障容错：单次云端图片机审强制 AbortSignal.timeout（默认 2500ms），超时或 5xx 按
 *    GS_MODERATION_FAIL_MODE 优雅降级为 review（进人工复审队列不雪崩）或 block；
 * 3. 统一取消隐藏条件 `canUnhide`（契约 §3.5）：
 *    - `decideTask('approve')` 与 Agent `AuditHost.execute('dismiss')` 共用 `tryUnhideTarget`，
 *      同时检查举报数 < 3、无其他 pending/rejected 机审任务、无 pending/confirmed 的 Agent 内容审核提案，
 *      确保双通道绝不互相放出对方隐藏或已确认违规的内容。
 */
import crypto from 'node:crypto'
import type { FastifyBaseLogger } from 'fastify'
import type { Pool, PoolClient } from 'pg'
import { DataError } from '@/data/errors'
import { containsSensitive } from '@/lib/sensitive'

import { tryUnhideTarget } from '../agent/canUnhide'
import type { ServerConfig } from '../config'
import { withTransaction } from '../db/pool'
import { scrubSensitiveText } from '../observability/sentry'
import { emitSystemNotification } from '../services/notification.shared'
import { isUuid, type Queryable } from '../services/signal.shared'

export type ModerationDecision = 'pass' | 'review' | 'block'
export type ModerationTargetType =
  | 'post'
  | 'comment'
  | 'signal'
  | 'user_profile'
  | 'post_image'
  | 'chat_image'
  | 'video_poster'
  | 'dm_message'

export interface ModerationVerdict {
  decision: ModerationDecision
  riskLevel: number
  labels: string[]
  provider: 'local' | 'aliyun' | 'tencent'
  providerRef: string | null
}

export interface ModerationTaskView {
  id: string
  targetType: ModerationTargetType
  targetId: string
  ownerId: string | null
  scene: string
  provider: string
  riskLevel: number
  labels: string[]
  snippet: string
  providerRef: string | null
  status: 'pending' | 'approved' | 'rejected'
  reviewer: string | null
  decisionNote: string | null
  createdAt: string
  decidedAt: string | null
}

export interface ModerationServiceDeps {
  pool: Pool
  config: ServerConfig
  fetchImpl?: typeof fetch
  logger?: FastifyBaseLogger
  now: () => number
  /**
   * 契约 §5.1：`agentCovering()` 健康判定回调（仅用于公域文本 scene 跳过本地 SUSPECT_PATTERNS 隐藏）；
   * 缺省返回 false，按本地兜底规则运行。
   */
  isAgentCovering?: () => Promise<boolean>
}

const PUBLIC_TEXT_SCENES: ReadonlySet<string> = new Set(['post', 'comment', 'signal'])

// 疑似引流/灰产规则：Agent 未接管或非公域文本时命中送人工复审队列
const SUSPECT_PATTERNS: ReadonlyArray<{ label: string; re: RegExp; risk: number }> = [
  { label: 'ad_contact', re: /(加我?\s*(vx|v信|微信|qq|电报|tg)|扫码领|兼职日结|高薪日结)/i, risk: 65 },
  { label: 'external_promo', re: /(https?:\/\/[^\s]{6,}|点击链接领取)/i, risk: 55 },
]

function evaluateLocalText(text: string, options: { skipSuspectPatterns?: boolean } = {}): ModerationVerdict {
  const hit = containsSensitive(text)
  if (hit) {
    return { decision: 'block', riskLevel: 95, labels: ['sensitive_word'], provider: 'local', providerRef: null }
  }
  if (options.skipSuspectPatterns) {
    return { decision: 'pass', riskLevel: 0, labels: [], provider: 'local', providerRef: null }
  }
  const labels: string[] = []
  let maxRisk = 0
  for (const rule of SUSPECT_PATTERNS) {
    if (rule.re.test(text)) {
      labels.push(rule.label)
      if (rule.risk > maxRisk) maxRisk = rule.risk
    }
  }
  if (labels.length > 0) {
    return { decision: 'review', riskLevel: maxRisk, labels, provider: 'local', providerRef: null }
  }
  return { decision: 'pass', riskLevel: 0, labels: [], provider: 'local', providerRef: null }
}

/** 阿里云 ACS3-HMAC-SHA256 轻量签名请求（仅用于 Green 2.0 ImageModeration；文本云审已按契约 §5.1 退役） */
async function callAliyunGreen(
  config: ServerConfig,
  fetchFn: typeof fetch,
  action: 'ImageModeration',
  payload: Record<string, unknown>,
  nowMs: number,
): Promise<ModerationVerdict> {
  const region = config.moderationRegion || 'cn-shanghai'
  const endpoint = config.moderationEndpoint || `https://green-cip.${region}.aliyuncs.com`
  const host = new URL(endpoint).host
  const isoDate = new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, 'Z')
  const nonce = crypto.randomUUID()
  const body = JSON.stringify(payload)
  const payloadHash = crypto.createHash('sha256').update(body).digest('hex')

  const canonicalHeaders =
    `host:${host}\n` +
    `x-acs-action:${action}\n` +
    `x-acs-content-sha256:${payloadHash}\n` +
    `x-acs-date:${isoDate}\n` +
    `x-acs-signature-nonce:${nonce}\n` +
    `x-acs-version:2022-03-02\n`
  const signedHeaders = 'host;x-acs-action;x-acs-content-sha256;x-acs-date;x-acs-signature-nonce;x-acs-version'
  const canonicalReq = `POST\n/\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`
  const stringToSign = `ACS3-HMAC-SHA256\n${crypto.createHash('sha256').update(canonicalReq).digest('hex')}`
  const signature = crypto.createHmac('sha256', config.moderationSecretKey).update(stringToSign).digest('hex')

  const res = await fetchFn(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      host,
      'x-acs-action': action,
      'x-acs-version': '2022-03-02',
      'x-acs-date': isoDate,
      'x-acs-signature-nonce': nonce,
      'x-acs-content-sha256': payloadHash,
      authorization: `ACS3-HMAC-SHA256 Credential=${config.moderationAccessKey},SignedHeaders=${signedHeaders},Signature=${signature}`,
    },
    body,
    signal: AbortSignal.timeout(config.moderationTimeoutMs),
  })
  if (!res.ok) {
    throw new Error(`Aliyun moderation HTTP ${res.status}`)
  }
  const json = (await res.json()) as {
    Code?: number
    RequestId?: string
    Data?: {
      RiskLevel?: string
      Result?: Array<{ Label?: string; Confidence?: number; RiskLevel?: string }>
    } | null
  }
  if ((json.Code !== undefined && json.Code !== 200) || !json.Data) {
    throw new Error(`Aliyun moderation error code=${json.Code ?? 'missing_data'}`)
  }
  const results = json.Data.Result ?? []
  const labels = results
    .map((r) => r.Label)
    .filter((l): l is string => typeof l === 'string' && l !== 'nonLabel' && l !== 'normal')
  const riskStr = (json.Data?.RiskLevel ?? results[0]?.RiskLevel ?? 'none').toLowerCase()
  const maxConf = results.reduce((m, r) => Math.max(m, typeof r.Confidence === 'number' ? Math.round(r.Confidence) : 0), 0)

  if (riskStr === 'high') {
    return {
      decision: 'block',
      riskLevel: Math.max(85, maxConf),
      labels: labels.length > 0 ? labels : ['high_risk'],
      provider: 'aliyun',
      providerRef: json.RequestId ?? null,
    }
  }
  if (riskStr === 'medium' || riskStr === 'low' || labels.length > 0) {
    return {
      decision: 'review',
      riskLevel: Math.max(50, Math.min(84, maxConf || 60)),
      labels: labels.length > 0 ? labels : ['medium_risk'],
      provider: 'aliyun',
      providerRef: json.RequestId ?? null,
    }
  }
  return { decision: 'pass', riskLevel: 0, labels: [], provider: 'aliyun', providerRef: json.RequestId ?? null }
}

/** 腾讯云 TC3-HMAC-SHA256 轻量签名请求（仅用于 IMS ImageModeration；TMS 文本云审已按契约 §5.1 退役） */
async function callTencentModeration(
  config: ServerConfig,
  fetchFn: typeof fetch,
  service: 'ims',
  payload: Record<string, unknown>,
  nowMs: number,
): Promise<ModerationVerdict> {
  // 契约 §5.2 地域实测：ap-hongkong 返回 UnsupportedRegion，默认使用 ap-guangzhou
  const region = config.moderationRegion || 'ap-guangzhou'
  const defaultHost = `${service}.tencentcloudapi.com`
  const endpoint = config.moderationEndpoint || `https://${defaultHost}`
  const host = new URL(endpoint).host
  const action = 'ImageModeration'
  const version = '2020-12-29'
  const timestamp = Math.floor(nowMs / 1000)
  const date = new Date(nowMs).toISOString().slice(0, 10)
  const body = JSON.stringify(payload)
  const payloadHash = crypto.createHash('sha256').update(body).digest('hex')

  const canonicalHeaders = `content-type:application/json; charset=utf-8\nhost:${host}\n`
  const signedHeaders = 'content-type;host'
  const canonicalReq = `POST\n/\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`
  const credentialScope = `${date}/${service}/tc3_request`
  const stringToSign = `TC3-HMAC-SHA256\n${timestamp}\n${credentialScope}\n${crypto.createHash('sha256').update(canonicalReq).digest('hex')}`

  const kDate = crypto.createHmac('sha256', `TC3${config.moderationSecretKey}`).update(date).digest()
  const kService = crypto.createHmac('sha256', kDate).update(service).digest()
  const kSigning = crypto.createHmac('sha256', kService).update('tc3_request').digest()
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex')

  const res = await fetchFn(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json; charset=utf-8',
      host,
      'x-tc-action': action,
      'x-tc-version': version,
      'x-tc-region': region,
      'x-tc-timestamp': String(timestamp),
      authorization: `TC3-HMAC-SHA256 Credential=${config.moderationAccessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
    body,
    signal: AbortSignal.timeout(config.moderationTimeoutMs),
  })
  if (!res.ok) {
    throw new Error(`Tencent moderation HTTP ${res.status}`)
  }
  const json = (await res.json()) as {
    Response?: {
      RequestId?: string
      Suggestion?: 'Pass' | 'Review' | 'Block'
      Label?: string
      Score?: number
      Error?: { Code?: string }
    }
  }
  if (json.Response?.Error) {
    throw new Error(`Tencent moderation error ${json.Response.Error.Code ?? 'unknown'}`)
  }
  const suggestion = json.Response?.Suggestion
  if (suggestion !== 'Pass' && suggestion !== 'Review' && suggestion !== 'Block') {
    throw new Error(`Tencent moderation malformed suggestion=${String(suggestion)}`)
  }
  const label = json.Response?.Label && json.Response.Label !== 'Normal' ? [json.Response.Label] : []
  const score = typeof json.Response?.Score === 'number' ? Math.max(0, Math.min(100, Math.round(json.Response.Score))) : 0

  if (suggestion === 'Block') {
    return {
      decision: 'block',
      riskLevel: Math.max(85, score),
      labels: label.length > 0 ? label : ['block'],
      provider: 'tencent',
      providerRef: json.Response?.RequestId ?? null,
    }
  }
  if (suggestion === 'Review') {
    return {
      decision: 'review',
      riskLevel: Math.max(50, Math.min(84, score || 60)),
      labels: label.length > 0 ? label : ['review'],
      provider: 'tencent',
      providerRef: json.Response?.RequestId ?? null,
    }
  }
  return { decision: 'pass', riskLevel: 0, labels: [], provider: 'tencent', providerRef: json.Response?.RequestId ?? null }
}

interface ModerationTaskRow {
  id: string
  target_type: ModerationTargetType
  target_id: string
  owner_id: string | null
  scene: string
  provider: string
  risk_level: number
  labels: string[]
  snippet: string
  provider_ref: string | null
  status: 'pending' | 'approved' | 'rejected'
  reviewer: string | null
  decision_note: string | null
  created_at: Date | string
  decided_at: Date | string | null
}

function toTaskView(row: ModerationTaskRow): ModerationTaskView {
  return {
    id: row.id,
    targetType: row.target_type,
    targetId: row.target_id,
    ownerId: row.owner_id,
    scene: row.scene,
    provider: row.provider,
    riskLevel: Number(row.risk_level ?? 0),
    labels: Array.isArray(row.labels) ? row.labels.map(String) : [],
    snippet: row.snippet ?? '',
    providerRef: row.provider_ref ?? null,
    status: row.status,
    reviewer: row.reviewer ?? null,
    decisionNote: row.decision_note ?? null,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    decidedAt: row.decided_at ? (row.decided_at instanceof Date ? row.decided_at.toISOString() : String(row.decided_at)) : null,
  }
}

export function createModerationService(deps: ModerationServiceDeps) {
  const { pool, config, logger, now } = deps
  const fetchFn = deps.fetchImpl ?? fetch
  const isAgentCovering = deps.isAgentCovering ?? (async () => false)

  const hasCloudCreds = Boolean(config.moderationAccessKey && config.moderationSecretKey)
  const effectiveProvider: 'local' | 'aliyun' | 'tencent' =
    config.moderationProvider !== 'local' && hasCloudCreds ? config.moderationProvider : 'local'

  function failFallback(provider: 'aliyun' | 'tencent'): ModerationVerdict {
    if (config.moderationFailMode === 'block') {
      return { decision: 'block', riskLevel: 90, labels: ['provider_unavailable'], provider, providerRef: null }
    }
    return { decision: 'review', riskLevel: 60, labels: ['provider_unavailable'], provider, providerRef: null }
  }

  /**
   * 文本同步初审（契约 §5.1）：
   * - 绝不调用云审文本通道（阿里云 TextModerationPlus / 腾讯云 TMS 已退役，公开文本全权交 Agent）；
   * - 本地硬敏感词始终同步 block；
   * - 公域文本在 `agentCovering()` 为真时跳过本地 `SUSPECT_PATTERNS`（避免误隐藏个人留号 Q4），
   *   Agent 不健康或私域/资料文本保留本地 `SUSPECT_PATTERNS` 兜底。
   */
  async function moderateText(scene: string, rawText: string): Promise<ModerationVerdict> {
    const text = rawText.trim()
    if (!text) return { decision: 'pass', riskLevel: 0, labels: [], provider: 'local', providerRef: null }

    const hardVerdict = evaluateLocalText(text, { skipSuspectPatterns: true })
    if (hardVerdict.decision === 'block') {
      return hardVerdict
    }

    if (PUBLIC_TEXT_SCENES.has(scene)) {
      let covering: boolean
      try {
        covering = await isAgentCovering()
      } catch {
        covering = false
      }
      if (covering) {
        return { decision: 'pass', riskLevel: 0, labels: [], provider: 'local', providerRef: null }
      }
    }

    return evaluateLocalText(text)
  }

  async function moderateImage(scene: string, imageBytes: Buffer): Promise<ModerationVerdict> {
    if (imageBytes.length === 0) {
      return { decision: 'pass', riskLevel: 0, labels: [], provider: effectiveProvider, providerRef: null }
    }
    if (effectiveProvider === 'local') {
      return { decision: 'pass', riskLevel: 0, labels: [], provider: 'local', providerRef: null }
    }
    try {
      const base64 = imageBytes.toString('base64')
      return effectiveProvider === 'aliyun'
        ? await callAliyunGreen(
            config,
            fetchFn,
            'ImageModeration',
            { Service: 'baselineCheck', ServiceParameters: JSON.stringify({ imageBase64: base64 }) },
            now(),
          )
        : await callTencentModeration(
            config,
            fetchFn,
            'ims',
            { FileContent: base64, BizType: scene },
            now(),
          )
    } catch {
      logger?.warn({ provider: effectiveProvider, scene }, 'Cloud image moderation degraded')
      return failFallback(effectiveProvider)
    }
  }

  async function enqueueTask(
    db: Queryable,
    input: {
      targetType: ModerationTargetType
      targetId: string
      ownerId: string | null
      scene: string
      verdict: ModerationVerdict
      snippet?: string
    },
  ): Promise<string> {
    const id = crypto.randomUUID()
    const nowIso = new Date(now()).toISOString()
    const cleanSnippet = scrubSensitiveText(input.snippet ?? '', 120)
    const res = await db.query<{ id: string }>(
      `INSERT INTO moderation_tasks
         (id, target_type, target_id, owner_id, scene, provider, risk_level, labels, snippet, provider_ref, status, created_at)
       VALUES ($1, $2, $3, $4::uuid, $5, $6, $7, $8::jsonb, $9, $10, 'pending', $11::timestamptz)
       ON CONFLICT (target_type, target_id, scene) WHERE status = 'pending'
       DO UPDATE SET
         risk_level = GREATEST(moderation_tasks.risk_level, EXCLUDED.risk_level),
         labels = EXCLUDED.labels,
         snippet = CASE WHEN EXCLUDED.snippet <> '' THEN EXCLUDED.snippet ELSE moderation_tasks.snippet END,
         provider_ref = COALESCE(EXCLUDED.provider_ref, moderation_tasks.provider_ref)
       RETURNING id`,
      [
        id,
        input.targetType,
        input.targetId,
        input.ownerId && isUuid(input.ownerId) ? input.ownerId : null,
        input.scene,
        input.verdict.provider,
        Math.max(0, Math.min(100, Math.round(input.verdict.riskLevel))),
        JSON.stringify(input.verdict.labels),
        cleanSnippet,
        input.verdict.providerRef,
        nowIso,
      ],
    )
    return res.rows[0]?.id ?? id
  }

  async function listTasks(options: { status?: string; limit?: number } = {}): Promise<{
    items: ModerationTaskView[]
    pendingCount: number
  }> {
    const status = options.status === 'approved' || options.status === 'rejected' || options.status === 'all' ? options.status : 'pending'
    const limit = Math.max(1, Math.min(50, Number(options.limit) || 20))
    const whereClause = status === 'all' ? '' : `WHERE status = $1`
    const params = status === 'all' ? [limit] : [status, limit]
    const limitParam = status === 'all' ? '$1' : '$2'

    const [rowsRes, countRes] = await Promise.all([
      pool.query<ModerationTaskRow>(
        `SELECT * FROM moderation_tasks
         ${whereClause}
         ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END, risk_level DESC, created_at ASC, id ASC
         LIMIT ${limitParam}`,
        params,
      ),
      pool.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM moderation_tasks WHERE status = 'pending'`),
    ])

    return {
      items: rowsRes.rows.map(toTaskView),
      pendingCount: Number(countRes.rows[0]?.cnt ?? 0),
    }
  }

  async function decideTask(
    taskId: string,
    input: { decision: 'approve' | 'reject'; note?: string },
  ): Promise<ModerationTaskView> {
    if (!isUuid(taskId)) {
      throw new DataError('机审任务不存在', 'not_found')
    }
    const cleanNote = (input.note ?? '').trim().slice(0, 200)
    const nowIso = new Date(now()).toISOString()

    return withTransaction(pool, async (client: PoolClient) => {
      const locked = await client.query<ModerationTaskRow>(
        `SELECT * FROM moderation_tasks WHERE id = $1 FOR UPDATE`,
        [taskId],
      )
      const task = locked.rows[0]
      if (!task) throw new DataError('机审任务不存在', 'not_found')
      if (task.status !== 'pending') {
        throw new DataError('该机审任务已处置完成', 'conflict')
      }

      const nextStatus = input.decision === 'approve' ? 'approved' : 'rejected'
      const upd = await client.query<ModerationTaskRow>(
        `UPDATE moderation_tasks
         SET status = $2, reviewer = $3, decision_note = $4, decided_at = $5::timestamptz
         WHERE id = $1
         RETURNING *`,
        [taskId, nextStatus, config.adminOperator, cleanNote || null, nowIso],
      )

      if (input.decision === 'approve') {
        // 统一取消隐藏条件 canUnhide（契约 §3.5）：与 Agent dismiss 共用同一三条件 SQL，互不放出对方隐藏或已确认违规的内容
        if (task.target_type === 'post' && isUuid(task.target_id)) {
          await tryUnhideTarget(client, { type: 'post', id: task.target_id }, { excludeModerationTaskId: taskId })
        } else if (task.target_type === 'comment' && isUuid(task.target_id)) {
          await tryUnhideTarget(client, { type: 'comment', id: task.target_id }, { excludeModerationTaskId: taskId })
        } else if (task.target_type === 'post_image' && isUuid(task.target_id)) {
          const pRes = await client.query<{ post_id: string | null }>(
            `SELECT post_id FROM post_images WHERE id = $1::uuid`,
            [task.target_id],
          )
          const postId = pRes.rows[0]?.post_id
          if (postId && isUuid(postId)) {
            await tryUnhideTarget(client, { type: 'post', id: postId }, { excludeModerationTaskId: taskId })
          }
        } else if (task.target_type === 'video_poster' && isUuid(task.target_id)) {
          const vRes = await client.query<{ post_id: string | null }>(
            `SELECT post_id FROM media_videos WHERE id = $1::uuid`,
            [task.target_id],
          )
          const postId = vRes.rows[0]?.post_id
          if (postId && isUuid(postId)) {
            await tryUnhideTarget(client, { type: 'post', id: postId }, { excludeModerationTaskId: taskId })
          }
        }
      } else {
        // 确认违规：覆盖全部目标类型的下架/隔离处置，并给作者发 system 通知
        if (task.target_type === 'post' && isUuid(task.target_id)) {
          await client.query(`UPDATE posts SET auto_hidden = true WHERE id = $1`, [task.target_id])
        } else if (task.target_type === 'comment' && isUuid(task.target_id)) {
          await client.query(`UPDATE post_comments SET auto_hidden = true WHERE id = $1`, [task.target_id])
        } else if (task.target_type === 'signal' && isUuid(task.target_id)) {
          await client.query(
            `UPDATE signals SET status = 'removed', ended_at = COALESCE(ended_at, $2::timestamptz) WHERE id = $1`,
            [task.target_id, nowIso],
          )
        } else if (task.target_type === 'post_image' && isUuid(task.target_id)) {
          await client.query(
            `UPDATE posts SET auto_hidden = true
             WHERE id = (SELECT post_id FROM post_images WHERE id = $1 AND post_id IS NOT NULL)`,
            [task.target_id],
          )
          await client.query(`DELETE FROM post_images WHERE id = $1 AND post_id IS NULL`, [task.target_id])
        } else if (task.target_type === 'video_poster' && isUuid(task.target_id)) {
          await client.query(
            `UPDATE posts SET auto_hidden = true
             WHERE id = (SELECT post_id FROM media_videos WHERE id = $1 AND post_id IS NOT NULL)`,
            [task.target_id],
          )
          await client.query(
            `UPDATE media_videos SET status = 'failed', error_code = 'moderation_rejected' WHERE id = $1`,
            [task.target_id],
          )
        } else if (task.target_type === 'chat_image' && isUuid(task.target_id)) {
          await client.query(`DELETE FROM chat_images WHERE id = $1`, [task.target_id])
        } else if (task.target_type === 'user_profile' && isUuid(task.target_id)) {
          await client.query(
            `UPDATE users SET name = '切片用户', bio = '', avatar_url = NULL WHERE id = $1`,
            [task.target_id],
          )
        } else if (task.target_type === 'dm_message' && isUuid(task.target_id)) {
          await client.query(`DELETE FROM direct_messages WHERE id = $1`, [task.target_id])
        }
        if (task.owner_id && isUuid(task.owner_id)) {
          await emitSystemNotification(
            client,
            task.owner_id,
            '内容安全审核通知',
            cleanNote
              ? `你发布的内容未通过内容安全复审，已被处置（原因：${cleanNote}）。`
              : '你发布的内容未通过内容安全复审，已被处置。',
            nowIso,
          )
        }
      }

      const auditTargetUserId = task.owner_id && isUuid(task.owner_id) ? task.owner_id : taskId
      let auditSliceId = ''
      if (task.owner_id && isUuid(task.owner_id)) {
        const uRes = await client.query<{ slice_id: string }>(`SELECT slice_id FROM users WHERE id = $1`, [task.owner_id])
        auditSliceId = uRes.rows[0]?.slice_id ?? ''
      }
      await client.query(
        `INSERT INTO admin_audit_logs (id, action, target_user_id, slice_id, meta, created_at)
         VALUES ($1, $2, $3::uuid, $4, $5::jsonb, $6::timestamptz)`,
        [
          crypto.randomUUID(),
          `moderation_${nextStatus}`,
          auditTargetUserId,
          auditSliceId,
          JSON.stringify({
            operator: config.adminOperator,
            taskId,
            targetType: task.target_type,
            targetId: task.target_id,
            labels: task.labels,
            note: cleanNote,
          }),
          nowIso,
        ],
      )

      return toTaskView(upd.rows[0]!)
    })
  }

  return {
    effectiveProvider,
    moderateText,
    moderateImage,
    enqueueTask,
    listTasks,
    decideTask,
  }
}

export type ModerationService = ReturnType<typeof createModerationService>
