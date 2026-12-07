/**
 * 管理后台唯一 HTTP 出口（V1.2-7b，reports/plan-v1.2-7.md §1.2）。
 *
 * 安全边界：
 * - 口令仅保存在内存与 sessionStorage（关闭标签页即清空），严禁写入 localStorage、URL、日志或构建环境变量；
 * - 所有请求强制 credentials: 'omit'、cache: 'no-store'、referrerPolicy: 'no-referrer'，与普通用户 Cookie 会话完全隔离；
 * - 受控媒体预览通过带 x-gs-admin-token 头的 fetch 拉取 Blob URL，组件卸载时立即 revokeObjectURL。
 */
import {
  buildAppealsPath,
  buildPenaltiesPath,
  buildReportsPath,
  normalizeSliceId,
  normalizeUserLookupInput,
  sanitizeAdminDisplayText,
  type AdminReportTargetType,
  type AppealStatus,
  type PenaltyKind,
  type PenaltyLevel,
  type PenaltyStatus,
  type ReportDecision,
} from './lib'
import type { PostCategory, SliceKey } from '@/data/constants'

const SESSION_TOKEN_KEY = 'gs.admin.token'

export interface AdminStatsView {
  openReports: number
  openTargets: number
  pendingAppeals: number
  activePenalties: number
  handledToday: number
}

export interface AdminPenaltyView {
  id: string
  userId: string
  userName?: string
  userSliceId?: string | null
  kind: PenaltyKind
  level: PenaltyLevel
  reason: string
  sourceReportId: string | null
  status: PenaltyStatus
  startsAt: string
  endsAt: string | null
  liftedAt: string | null
  liftReason: string | null
  operator: string
  createdAt: string
  updatedAt: string
}

export interface AdminReportGroupItem {
  targetType: AdminReportTargetType
  targetId: string
  reportCount: number
  reasons: string[]
  firstAt: string
  lastAt: string
  preview: string
}

export interface AdminMediaItem {
  kind: 'image' | 'video' | 'sticker'
  url: string
  thumbUrl?: string
  posterUrl?: string
  stickerId?: string
  width?: number
  height?: number
  durationMs?: number
}

export interface AdminReportDetailView {
  targetType: AdminReportTargetType
  targetId: string
  targetUserId: string | null
  target: Record<string, unknown> | null
  media: AdminMediaItem[]
  reporters: Array<{
    userId: string
    name: string
    sliceId: string | null
    reason: string
    createdAt: string
  }>
  reports: Array<{
    id: string
    reporterId: string
    reason: string
    status: 'open' | 'actioned' | 'dismissed'
    handledAt: string | null
    handledAction: string | null
    penaltyId: string | null
    createdAt: string
  }>
  activePenalty: AdminPenaltyView | null
}

export interface AdminUserSummary {
  id: string
  name: string
  sliceId: string | null
  isRegistered: boolean
  status: 'guest' | 'active' | 'pending_deletion'
  createdAt: string
  maskedIdentities: Array<{
    id: string
    provider: string
    maskedIdentifier: string
    verifiedAt: string
  }>
}

export interface AdminUserDetailView {
  user: AdminUserSummary
  activePenalty: AdminPenaltyView | null
  penalties: AdminPenaltyView[]
  openReportsOnUser: number
}

export interface AdminAppealView {
  id: string
  penaltyId: string
  userId: string
  reason: string
  status: AppealStatus
  decisionNote: string | null
  createdAt: string
  decidedAt: string | null
  penalty: AdminPenaltyView
  user: {
    id: string
    name: string
    sliceId: string | null
  }
}

export interface AdminSliceIdCheckView {
  valid: boolean
  normalized: string
  reserved: boolean
  reservedReason: string | null
  reservedLabel: string | null
  available: boolean
}

export interface AdminAssignedAccountView {
  id: string
  name: string
  sliceId: string | null
  isRegistered: boolean
  status: 'guest' | 'active' | 'pending_deletion'
}

export class AdminApiError extends Error {
  readonly status: number
  readonly code: string
  readonly field?: string

  constructor(status: number, code: string, message: string, field?: string) {
    super(message)
    this.name = 'AdminApiError'
    this.status = status
    this.code = code
    this.field = field
  }
}

let memoryToken = ''

export function readSessionAdminToken(): string {
  if (memoryToken) return memoryToken
  try {
    const saved = sessionStorage.getItem(SESSION_TOKEN_KEY)?.trim() ?? ''
    memoryToken = saved
    return saved
  } catch {
    return ''
  }
}

export function setTransientAdminToken(token: string): void {
  memoryToken = token.trim()
}

export function saveSessionAdminToken(token: string): void {
  const clean = token.trim()
  memoryToken = clean
  try {
    if (clean) sessionStorage.setItem(SESSION_TOKEN_KEY, clean)
    else sessionStorage.removeItem(SESSION_TOKEN_KEY)
  } catch {
    // 隐私模式禁用 sessionStorage 时退化为纯内存保存
  }
}

export function clearSessionAdminToken(): void {
  memoryToken = ''
  try {
    sessionStorage.removeItem(SESSION_TOKEN_KEY)
  } catch {
    // ignore
  }
}

export interface AdminAnnouncementView {
  id: string
  title: string
  body: string
  startsAt: string
  endsAt: string | null
  active: boolean
  createdBy: string
  createdAt: string
  updatedAt: string
}

export interface AdminInviteCodeView {
  code: string
  label: string
  maxUses: number
  usedCount: number
  expiresAt: string | null
  disabled: boolean
  createdBy: string
  createdAt: string
}

export interface AdminProfileResetResult {
  userId: string
  name: string
  bio: string
  avatarUrl: string | null
  resetFields: string[]
}

export interface AdminModerationTaskView {
  id: string
  targetType: string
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

export interface AdminOpsHealthSnapshot {
  ok: boolean
  checkedAt: string
  db: 'ok' | 'error'
  redis: 'ok' | 'error'
  s3Mode: 'path-style' | 'virtual-hosted'
  cdnEnabled: boolean
  moderationProvider: 'local' | 'aliyun' | 'tencent'
  sentryEnabled: boolean
  llmEnabled: boolean
  videoQueue: {
    jobsLen: number
    resultsLen: number
    pendingCount: number
    workerAlive: boolean
  }
  realtime: {
    activeConnections: number | null
  }
  queues: {
    pendingReports: number
    pendingAppeals: number
    pendingModeration: number
  }
}

export interface AdminFunnelTotals {
  exposures: number
  clicks: number
  interacts: number
  converts: number
  meetups: number
  ctr: number
  interactRate: number
  convertRate: number
  meetupRate: number
}

export interface AdminFunnelSummaryView {
  days: number
  totals: AdminFunnelTotals
  byPersonalize: {
    enabled: AdminFunnelTotals
    disabled: AdminFunnelTotals
  }
  daily: Array<{
    day: string
    exposures: number
    clicks: number
    interacts: number
    converts: number
    meetups: number
  }>
  /** V1.3-4a 契约 §9 §3：按内容分区拆分；信号转化 / 碰面事件无分区记为 'none' */
  byCategory?: Array<AdminFunnelTotals & { category: PostCategory | 'none' }>
}

/** V1.3-4 契约 §5.3：后台「数据总览」大屏（零 PII、零坐标，只有城市级聚合） */
export type AdminMetricsRange = 'today' | '7d' | '30d'

export interface AdminMetricsOverview {
  range: AdminMetricsRange
  timezone: 'Asia/Shanghai'
  generatedAt: string
  cards: {
    dau: number | null
    wau: number | null
    mau: number | null
    registeredTotal: number
    newRegistered: number
    inviteRedeemRate: number | null
    signalsCreated: number
    signalMatchRate: number | null
    postsCreated: number
    postToSignal: number
  }
  series: Array<{
    day: string
    dau: number | null
    newRegistered: number
    signalsCreated: number
    signalsMatched: number
    postsCreated: number
    postToSignal: number
  }>
  sliceDistribution: Array<{ slice: SliceKey; count: number }>
  categoryDistribution: Array<{ category: PostCategory; count: number }>
  cityTop: Array<{ cityId: string; cityName: string; count: number }>
  health: {
    activeConnections: number | null
    videoQueueBacklog: number | null
    videoQueuePending: number | null
    requests1h: number | null
    errorRate1h: number | null
  }
}

export interface AdminCollectionView {
  id: string
  slug: string
  title: string
  subtitle: string
  coverUrl: string | null
  sortOrder: number
  active: boolean
  postCount: number
  postIds: string[]
  createdAt: string
  updatedAt: string
}

export interface AdminClient {
  getStats(): Promise<AdminStatsView>
  listReports(params?: {
    targetType?: 'all' | AdminReportTargetType
    cursor?: string | null
    limit?: number
  }): Promise<{ items: AdminReportGroupItem[]; nextCursor: string | null }>
  getReportDetail(targetType: AdminReportTargetType, targetId: string): Promise<AdminReportDetailView>
  resolveReport(
    targetType: AdminReportTargetType,
    targetId: string,
    input: {
      decision: ReportDecision
      penalty?: { kind: PenaltyKind; level: PenaltyLevel; reason: string }
      note?: string
    },
  ): Promise<{ reportIds: string[]; decision: ReportDecision; penaltyId: string | null; hidden: boolean }>
  getUserDetail(idOrSliceId: string): Promise<AdminUserDetailView>
  forceLogoutUser(idOrSliceId: string, note?: string): Promise<{ ok: true; revoked: number }>
  profileResetUser(
    idOrSliceId: string,
    input: { resetNickname?: boolean; resetBio?: boolean; resetAvatar?: boolean; reason: string },
  ): Promise<AdminProfileResetResult>
  listAnnouncements(): Promise<{ items: AdminAnnouncementView[] }>
  createAnnouncement(input: {
    title: string
    body: string
    startsAt?: string
    endsAt?: string | null
  }): Promise<AdminAnnouncementView>
  updateAnnouncement(
    id: string,
    input: { title?: string; body?: string; startsAt?: string; endsAt?: string | null; active?: boolean },
  ): Promise<AdminAnnouncementView>
  listInvites(): Promise<{ items: AdminInviteCodeView[] }>
  createInvites(input: {
    code?: string
    count?: number
    maxUses?: number
    label?: string
    expiresInDays?: number | null
  }): Promise<{ items: AdminInviteCodeView[] }>
  disableInvite(code: string): Promise<AdminInviteCodeView>
  listPenalties(params?: {
    userId?: string
    status?: 'active' | 'all'
    cursor?: string | null
    limit?: number
  }): Promise<{ items: AdminPenaltyView[]; nextCursor: string | null }>
  createPenalty(input: {
    userId: string
    kind: PenaltyKind
    level: PenaltyLevel
    reason: string
    sourceReportId?: string
    note?: string
  }): Promise<AdminPenaltyView>
  liftPenalty(penaltyId: string, note: string): Promise<AdminPenaltyView>
  listAppeals(params?: {
    status?: 'pending' | 'all'
    cursor?: string | null
    limit?: number
  }): Promise<{ items: AdminAppealView[]; nextCursor: string | null }>
  decideAppeal(
    appealId: string,
    input: { decision: 'approve' | 'reject'; note?: string },
  ): Promise<{ appeal: AdminAppealView; penalty: AdminPenaltyView }>
  checkSliceId(sliceId: string): Promise<AdminSliceIdCheckView>
  assignSliceId(input: { targetVisitorId: string; sliceId: string }): Promise<AdminAssignedAccountView>
  listModerationTasks(params?: {
    status?: 'pending' | 'approved' | 'rejected' | 'all'
    limit?: number
  }): Promise<{ items: AdminModerationTaskView[]; pendingCount: number }>
  decideModerationTask(
    taskId: string,
    input: { decision: 'approve' | 'reject'; note?: string },
  ): Promise<AdminModerationTaskView>
  getOpsHealth(): Promise<AdminOpsHealthSnapshot>
  getFunnelSummary(days?: 7 | 14 | 30): Promise<AdminFunnelSummaryView>
  getMetricsOverview(range: AdminMetricsRange): Promise<AdminMetricsOverview>
  setPostFeatured(postId: string, featured: boolean): Promise<{ id: string; featuredAt: string | null }>
  listCollections(): Promise<{ items: AdminCollectionView[] }>
  createCollection(input: {
    slug: string
    title: string
    subtitle?: string
    sortOrder?: number
    active?: boolean
  }): Promise<AdminCollectionView>
  updateCollection(
    id: string,
    input: { title?: string; subtitle?: string; sortOrder?: number; active?: boolean },
  ): Promise<AdminCollectionView>
  setCollectionPosts(id: string, postIds: string[]): Promise<{ postIds: string[] }>
  deleteCollection(id: string): Promise<void>
  fetchMediaBlob(mediaUrl: string, signal?: AbortSignal): Promise<Blob>
}

export function createAdminClient(getToken: () => string, onUnauthorized?: () => void): AdminClient {
  async function requestJson<T>(
    path: string,
    options: { method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; body?: unknown; includeAdminToken?: boolean } = {},
  ): Promise<T> {
    const method = options.method ?? 'GET'
    const token = getToken().trim()
    const headers: Record<string, string> = {
      accept: 'application/json',
      'x-gs-requested-with': 'fetch',
    }
    if (options.includeAdminToken !== false && token) {
      headers['x-gs-admin-token'] = token
    }
    if (options.body !== undefined) {
      headers['content-type'] = 'application/json'
    }

    let res: Response
    try {
      res = await fetch(`/api${path}`, {
        method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      })
    } catch {
      throw new AdminApiError(0, 'network', '没能连上服务，请检查网络后重试')
    }

    let payload: unknown
    try {
      payload = await res.json()
    } catch {
      payload = null
    }

    if (!res.ok) {
      const errObj =
        typeof payload === 'object' && payload !== null && 'error' in payload
          ? (payload as { error?: { code?: string; reason?: string; field?: string } }).error
          : undefined
      const code = errObj?.code ?? (res.status === 429 ? 'rate_limited' : res.status === 403 ? 'forbidden' : 'unknown')
      const rawReason =
        errObj?.reason ??
        (res.status === 429
          ? '试得太频繁，请 1 分钟后再试'
          : res.status === 403
            ? '口令不对或后台未开启'
            : `请求失败（${res.status}）`)
      const safeMessage = sanitizeAdminDisplayText(rawReason, token)
      if (res.status === 403 && options.includeAdminToken !== false) {
        onUnauthorized?.()
      }
      throw new AdminApiError(res.status, code, safeMessage, errObj?.field)
    }

    return payload as T
  }

  return {
    getStats() {
      return requestJson<AdminStatsView>('/admin/stats')
    },
    listReports(params = {}) {
      return requestJson<{ items: AdminReportGroupItem[]; nextCursor: string | null }>(buildReportsPath(params))
    },
    getReportDetail(targetType, targetId) {
      return requestJson<AdminReportDetailView>(
        `/admin/reports/${encodeURIComponent(targetType)}/${encodeURIComponent(targetId)}`,
      )
    },
    resolveReport(targetType, targetId, input) {
      return requestJson(`/admin/reports/${encodeURIComponent(targetType)}/${encodeURIComponent(targetId)}/resolve`, {
        method: 'POST',
        body: input,
      })
    },
    getUserDetail(idOrSliceId) {
      const id = normalizeUserLookupInput(idOrSliceId)
      return requestJson<AdminUserDetailView>(`/admin/users/${encodeURIComponent(id)}`)
    },
    forceLogoutUser(idOrSliceId, note) {
      const id = normalizeUserLookupInput(idOrSliceId)
      return requestJson<{ ok: true; revoked: number }>(`/admin/users/${encodeURIComponent(id)}/logout`, {
        method: 'POST',
        body: note ? { note } : {},
      })
    },
    profileResetUser(idOrSliceId, input) {
      const id = normalizeUserLookupInput(idOrSliceId)
      return requestJson<AdminProfileResetResult>(`/admin/users/${encodeURIComponent(id)}/profile-reset`, {
        method: 'POST',
        body: input,
      })
    },
    listAnnouncements() {
      return requestJson<{ items: AdminAnnouncementView[] }>('/admin/announcements')
    },
    createAnnouncement(input) {
      return requestJson<AdminAnnouncementView>('/admin/announcements', {
        method: 'POST',
        body: input,
      })
    },
    updateAnnouncement(id, input) {
      return requestJson<AdminAnnouncementView>(`/admin/announcements/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: input,
      })
    },
    listInvites() {
      return requestJson<{ items: AdminInviteCodeView[] }>('/admin/invites')
    },
    createInvites(input) {
      return requestJson<{ items: AdminInviteCodeView[] }>('/admin/invites', {
        method: 'POST',
        body: input,
      })
    },
    disableInvite(code) {
      return requestJson<AdminInviteCodeView>(`/admin/invites/${encodeURIComponent(code)}/disable`, {
        method: 'POST',
        body: {},
      })
    },
    listPenalties(params = {}) {
      return requestJson<{ items: AdminPenaltyView[]; nextCursor: string | null }>(buildPenaltiesPath(params))
    },
    createPenalty(input) {
      return requestJson<AdminPenaltyView>('/admin/penalties', {
        method: 'POST',
        body: input,
      })
    },
    liftPenalty(penaltyId, note) {
      return requestJson<AdminPenaltyView>(`/admin/penalties/${encodeURIComponent(penaltyId)}/lift`, {
        method: 'POST',
        body: { note },
      })
    },
    listAppeals(params = {}) {
      return requestJson<{ items: AdminAppealView[]; nextCursor: string | null }>(buildAppealsPath(params))
    },
    decideAppeal(appealId, input) {
      return requestJson<{ appeal: AdminAppealView; penalty: AdminPenaltyView }>(
        `/admin/appeals/${encodeURIComponent(appealId)}/decide`,
        {
          method: 'POST',
          body: input,
        },
      )
    },
    checkSliceId(sliceId) {
      const normalized = normalizeSliceId(sliceId)
      // V1.4-5：/api/slice-id/check 收口为需管理员 Token 或正式账号会话，管理后台请求携带管理员 Token
      return requestJson<AdminSliceIdCheckView>(
        `/slice-id/check?sliceId=${encodeURIComponent(normalized)}`,
      )
    },
    assignSliceId(input) {
      return requestJson<AdminAssignedAccountView>('/admin/slice-id', {
        method: 'POST',
        body: {
          targetVisitorId: input.targetVisitorId.trim(),
          sliceId: normalizeSliceId(input.sliceId),
        },
      })
    },
    listModerationTasks(params = {}) {
      const sp = new URLSearchParams()
      if (params.status) sp.set('status', params.status)
      if (params.limit) sp.set('limit', String(params.limit))
      const qs = sp.toString()
      return requestJson<{ items: AdminModerationTaskView[]; pendingCount: number }>(
        `/admin/moderation/tasks${qs ? `?${qs}` : ''}`,
      )
    },
    decideModerationTask(taskId, input) {
      return requestJson<AdminModerationTaskView>(`/admin/moderation/tasks/${encodeURIComponent(taskId)}/decide`, {
        method: 'POST',
        body: input,
      })
    },
    getOpsHealth() {
      return requestJson<AdminOpsHealthSnapshot>('/admin/ops/health')
    },
    getFunnelSummary(days = 7) {
      return requestJson<AdminFunnelSummaryView>(`/admin/funnel?days=${days}`)
    },
    getMetricsOverview(range) {
      return requestJson<AdminMetricsOverview>(`/admin/metrics/overview?range=${encodeURIComponent(range)}`)
    },
    setPostFeatured(postId, featured) {
      return requestJson<{ id: string; featuredAt: string | null }>(
        `/admin/posts/${encodeURIComponent(postId)}/featured`,
        { method: 'PUT', body: { featured } },
      )
    },
    listCollections() {
      return requestJson<{ items: AdminCollectionView[] }>('/admin/collections')
    },
    createCollection(input) {
      return requestJson<AdminCollectionView>('/admin/collections', { method: 'POST', body: input })
    },
    updateCollection(id, input) {
      return requestJson<AdminCollectionView>(`/admin/collections/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: input,
      })
    },
    setCollectionPosts(id, postIds) {
      return requestJson<{ postIds: string[] }>(`/admin/collections/${encodeURIComponent(id)}/posts`, {
        method: 'PUT',
        body: { postIds },
      })
    },
    async deleteCollection(id) {
      await requestJson<unknown>(`/admin/collections/${encodeURIComponent(id)}`, { method: 'DELETE' })
    },
    async fetchMediaBlob(mediaUrl, signal) {
      const token = getToken().trim()
      const isApiAdminMedia = mediaUrl.startsWith('/api/admin/media/')
      const headers: Record<string, string> = {}
      if (isApiAdminMedia && token) {
        headers['x-gs-admin-token'] = token
      }
      let res: Response
      try {
        res = await fetch(mediaUrl, {
          method: 'GET',
          headers,
          credentials: 'omit',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
          signal,
        })
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err
        throw new AdminApiError(0, 'network', '媒体加载失败')
      }
      if (!res.ok) {
        if (res.status === 403 && isApiAdminMedia) onUnauthorized?.()
        throw new AdminApiError(res.status, 'media_error', `媒体不可用（${res.status}）`)
      }
      return res.blob()
    },
  }
}
