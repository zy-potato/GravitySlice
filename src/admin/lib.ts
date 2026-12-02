/**
 * 最小管理后台纯逻辑工具（V1.2-7b，docs/data/v1.2-7-admin.md / reports/plan-v1.2-7.md §1）。
 * 零 DOM / React 依赖，便于独立单元测试覆盖游标拼接、脱敏、处罚映射与表单校验。
 */
import { inspectSliceId, isValidSliceId, normalizeSliceId, SLICE_ID_PATTERN } from '@/lib/sliceId'

export const ADMIN_REPORT_TARGET_TYPES = [
  'post',
  'comment',
  'signal',
  'visitor',
  'dm_message',
  'meet_message',
] as const
export type AdminReportTargetType = (typeof ADMIN_REPORT_TARGET_TYPES)[number]

export type PenaltyKind = 'mute' | 'ban'
export type PenaltyLevel = 1 | 2 | 3 | 4
export type PenaltyStatus = 'active' | 'lifted' | 'expired'
export type ReportDecision = 'dismiss' | 'remove' | 'penalty'
export type AppealStatus = 'pending' | 'approved' | 'rejected'

export const REPORT_TARGET_LABELS: Readonly<Record<AdminReportTargetType, string>> = Object.freeze({
  post: '帖子',
  comment: '评论',
  signal: '信号',
  visitor: '用户',
  dm_message: '私信',
  meet_message: '接头消息',
})

export const REPORT_FILTER_OPTIONS: ReadonlyArray<{ key: 'all' | AdminReportTargetType; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'post', label: '帖子' },
  { key: 'comment', label: '评论' },
  { key: 'signal', label: '信号' },
  { key: 'visitor', label: '用户' },
  { key: 'dm_message', label: '私信' },
  { key: 'meet_message', label: '接头消息' },
]

export const PENALTY_LEVEL_LABELS: Readonly<Record<PenaltyLevel, string>> = Object.freeze({
  1: '1 级 · 24 小时',
  2: '2 级 · 7 天',
  3: '3 级 · 30 天',
  4: '4 级 · 永久',
})

export const PENALTY_STATUS_LABELS: Readonly<Record<PenaltyStatus, string>> = Object.freeze({
  active: '生效中',
  lifted: '已解封',
  expired: '已到期',
})

export const APPEAL_STATUS_LABELS: Readonly<Record<AppealStatus, string>> = Object.freeze({
  pending: '待处理',
  approved: '已通过',
  rejected: '已驳回',
})

export const USER_STATUS_LABELS: Readonly<Record<'guest' | 'active' | 'pending_deletion', string>> = Object.freeze({
  guest: '访客（未转正）',
  active: '正式账号',
  pending_deletion: '注销冷静期',
})

/** D3 契约：仅 post / comment / signal 支持内容隐藏下架；visitor / dm_message / meet_message 仅支持驳回或处罚 */
export function canRemoveReportTarget(targetType: AdminReportTargetType): boolean {
  return targetType === 'post' || targetType === 'comment' || targetType === 'signal'
}

/** D9 红线：私信与接头消息仅允许查看被举报单条且每次写入 view_report_target 审计 */
export function isSingleMessageAuditTarget(targetType: AdminReportTargetType): boolean {
  return targetType === 'dm_message' || targetType === 'meet_message'
}

/** 切换处罚类型时的推荐起始级别（禁言推荐 1/2 级，封禁推荐 3/4 级） */
export function defaultLevelForKind(kind: PenaltyKind): PenaltyLevel {
  return kind === 'mute' ? 1 : 3
}

export function formatPenaltyBrief(penalty: {
  kind: PenaltyKind
  level: PenaltyLevel
  status?: PenaltyStatus
  endsAt?: string | null
}): string {
  const kindLabel = penalty.kind === 'mute' ? '禁言' : '封禁'
  const levelLabel = PENALTY_LEVEL_LABELS[penalty.level] ?? `${penalty.level} 级`
  const statusPart = penalty.status ? ` · ${PENALTY_STATUS_LABELS[penalty.status]}` : ''
  return `${kindLabel}（${levelLabel}）${statusPart}`
}

/** 等宽友好的时间格式 YYYY-MM-DD HH:mm（非法输入安全回退） */
export function formatAdminTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 脱敏展示内部 UUID（保留前 8 后 4），避免列表视觉拥挤；引力号优先原样展示 */
export function shortId(id: string | null | undefined): string {
  if (!id) return '—'
  const trimmed = id.trim()
  if (SLICE_ID_PATTERN.test(trimmed)) return trimmed
  if (trimmed.length <= 14) return trimmed
  return `${trimmed.slice(0, 8)}…${trimmed.slice(-4)}`
}

/** 防止错误消息意外回显当前输入的管理员口令或疑似高精度坐标 */
export function sanitizeAdminDisplayText(text: string, secretToken?: string): string {
  if (!text) return ''
  let out = text
  const trimmedToken = secretToken?.trim()
  if (trimmedToken && trimmedToken.length >= 4) {
    out = out.split(trimmedToken).join('[已脱敏]')
  }
  // 兜底剥离连续 5 位以上小数的疑似经纬度数字
  out = out.replace(/\b\d{2,3}\.\d{5,}\b/g, '[坐标已隐藏]')
  return out
}

/** 按 Unicode 码点数校验理由/备注字数，与服务端 [...trimmed].length 口径一致 */
export function validateTextLength(
  raw: string,
  minLen: number,
  maxLen: number,
  label: string,
): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = raw.trim()
  const len = [...trimmed].length
  if (len < minLen) {
    return { ok: false, error: `${label}至少需要 ${minLen} 个字（当前 ${len} 字）` }
  }
  if (len > maxLen) {
    return { ok: false, error: `${label}不能超过 ${maxLen} 个字（当前 ${len} 字）` }
  }
  return { ok: true, value: trimmed }
}

function clampLimit(limit?: number): number {
  if (limit === undefined) return 20
  if (!Number.isInteger(limit) || limit < 1) return 1
  if (limit > 50) return 50
  return limit
}

export function buildReportsPath(params: {
  targetType?: 'all' | AdminReportTargetType
  cursor?: string | null
  limit?: number
} = {}): string {
  const sp = new URLSearchParams()
  if (params.targetType && params.targetType !== 'all') {
    sp.set('targetType', params.targetType)
  }
  if (params.cursor) {
    sp.set('cursor', params.cursor)
  }
  sp.set('limit', String(clampLimit(params.limit)))
  return `/admin/reports?${sp.toString()}`
}

export function buildPenaltiesPath(params: {
  userId?: string
  status?: 'active' | 'all'
  cursor?: string | null
  limit?: number
} = {}): string {
  const sp = new URLSearchParams()
  if (params.userId?.trim()) sp.set('userId', params.userId.trim())
  sp.set('status', params.status ?? 'active')
  if (params.cursor) sp.set('cursor', params.cursor)
  sp.set('limit', String(clampLimit(params.limit)))
  return `/admin/penalties?${sp.toString()}`
}

export function buildAppealsPath(params: {
  status?: 'pending' | 'all'
  cursor?: string | null
  limit?: number
} = {}): string {
  const sp = new URLSearchParams()
  sp.set('status', params.status ?? 'pending')
  if (params.cursor) sp.set('cursor', params.cursor)
  sp.set('limit', String(clampLimit(params.limit)))
  return `/admin/appeals?${sp.toString()}`
}

export function normalizeUserLookupInput(raw: string): string {
  const trimmed = raw.trim()
  if (/^(xl|gs)\d{8}$/i.test(trimmed)) {
    return normalizeSliceId(trimmed)
  }
  return trimmed
}

export { inspectSliceId, isValidSliceId, normalizeSliceId }
