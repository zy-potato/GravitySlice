import {
  data,
  exportLocalAccounts,
  exportLocalFollows,
  restoreLocalAccounts,
  restoreLocalFollows,
  restoreLocalLegacyGuest,
  type AccountView,
} from '@/data'
import { newVisitorKey } from '@/lib/id'
import { getDataMode, logoutApiSession } from '@/app/dataMode'
import { emitLocalWrite } from '@/app/shell/localWrites'
import { purgeDeletedVisitorLocalData } from '@/app/plaza/localPosts'
import { storage, type StoredProfile } from '@/app/storage'

/** 头像媒体清理（含图片压缩模块）不进首包：用到时才加载（DATA §40.4）；失败记入待清理队列，下次启动补清（code-v1.1-7 L-3） */
function deleteAvatarMediaLater(avatarUrl: string): Promise<void> {
  return import('@/app/me/avatarMedia')
    .then((m) => m.deleteAvatarMedia(avatarUrl))
    .catch(() => {
      if (avatarUrl.startsWith('idb:')) {
        const next = new Set(storage.getPendingAvatarCleanup())
        next.add(avatarUrl)
        storage.setPendingAvatarCleanup([...next])
      }
    })
}

function flushPendingAvatarCleanup(): void {
  const pending = storage.getPendingAvatarCleanup()
  if (pending.length === 0) return
  void import('@/app/me/avatarMedia')
    .then(async (m) => {
      const remaining: string[] = []
      for (const url of pending) {
        try {
          await m.deleteAvatarMedia(url)
        } catch {
          remaining.push(url)
        }
      }
      storage.setPendingAvatarCleanup(remaining)
    })
    .catch(() => undefined)
}

/** 界面里「我」的身份：只有公开字段（id、昵称/代号、几何种子、可选自定义头像与引力号），密钥不进 React 状态 */
export interface Me {
  id: string
  name: string
  avatarSeed: string
  avatarUrl?: string | null
  sliceId?: string | null
}

export interface ReturningVisitor {
  id: string
  profile: StoredProfile
}

export interface RestoredIdentity {
  me: Me
  account: AccountView
}

export interface LegacyGuestInfo {
  id: string
  name: string
}

export type RestoreResult =
  | { kind: 'registered'; me: Me; account: AccountView }
  | { kind: 'legacy-guest'; guest: LegacyGuestInfo }
  | { kind: 'none' }

export const DELETED_ACCOUNT_NOTICE = '原账号已完成注销，你可以登录其他账号或注册新账号。'

export class DeletedAccountError extends Error {
  constructor(message = DELETED_ACCOUNT_NOTICE) {
    super(message)
    this.name = 'DeletedAccountError'
  }
}

let accountsBootstrapped = false

/**
 * 启动时在 local / fallback 模式下同步将 gs.accounts 恢复进内存 store（DATA §32.5）。
 * 若站点模式后续因网络退回 fallback，再次调用时也会立即补做一次。
 * api 模式与 site 模式不读写本机账号注册表与关注边。
 */
export function bootstrapLocalAccounts(): void {
  const mode = getDataMode()
  if (mode === 'api' || accountsBootstrapped) return
  accountsBootstrapped = true
  flushPendingAvatarCleanup()
  const stored = storage.getAccounts()
  const nowMs = Date.now()
  const currentVisitorId = storage.getVisitorId()
  const canRestoreCurrent = currentVisitorId !== null && storage.getProfile() !== null
  const expiredAccounts = stored.filter(
    (acc) =>
      acc.status === 'pending_deletion' &&
      typeof acc.deletionScheduledAt === 'string' &&
      Date.parse(acc.deletionScheduledAt) <= nowMs &&
      (!canRestoreCurrent || acc.id !== currentVisitorId),
  )

  if (stored.length > 0) {
    restoreLocalAccounts(stored)
  }

  const expiredIds = new Set(expiredAccounts.map((acc) => acc.id))
  if (expiredAccounts.length > 0) {
    for (const expired of expiredAccounts) {
      if (expired.avatarUrl) void deleteAvatarMediaLater(expired.avatarUrl)
      void purgeDeletedVisitorLocalData(expired.id)
      if (storage.getVisitorId() === expired.id) {
        storage.clearIdentity()
      }
    }
    storage.setAccounts(exportLocalAccounts())
  }

  const storedFollows = storage.getFollows()
  const activeFollows =
    expiredIds.size > 0
      ? storedFollows.filter((rec) => !expiredIds.has(rec.followerId) && !expiredIds.has(rec.followeeId))
      : storedFollows
  restoreLocalFollows(activeFollows)
  if (expiredIds.size > 0) {
    storage.setFollows(exportLocalFollows())
  }
}

bootstrapLocalAccounts()

export function meFromAccount(account: AccountView): Me {
  return {
    id: account.id,
    name: account.name,
    avatarSeed: account.avatarSeed,
    avatarUrl: account.avatarUrl,
    sliceId: account.sliceId,
  }
}

/**
 * 回访者判定（V1.4-5）：gs.visitorId 合法且 gs.profile 合法（含 ageConfirmedAt）时尝试恢复身份；
 * 正式账号直接进入主壳，存量游客进入登录页提示并入（D2），其余均重定向至 `/login`。
 */
export function readReturningVisitor(): ReturningVisitor | null {
  const id = storage.getVisitorId()
  const profile = storage.getProfile()
  return id && profile ? { id, profile } : null
}

/** 密钥格式不合法或缺失时补生成并写回 */
function ensureVisitorKey(): string {
  const existing = storage.getVisitorKey()
  if (existing) return existing
  const key = newVisitorKey()
  storage.setVisitorKey(key)
  return key
}

/** 严守红线：gs.profile 严格只写 { name, avatarSeed, ageConfirmedAt } 三键 */
function saveProfile(name: string, avatarSeed: string, ageConfirmedAt: string) {
  storage.setProfile({ name, avatarSeed, ageConfirmedAt })
}

/**
 * 账号注册/升级/绑定/换绑/改资料/申请或撤销注销后同步落盘 gs.accounts，并同步当前会话的 gs.profile。
 * api 模式不读写 gs.accounts，但仍同步更新 gs.profile 缓存以匹配回访显示。
 */
export function persistLocalAccounts(activeAccount?: AccountView | null): void {
  const mode = getDataMode()
  if (mode !== 'api') {
    bootstrapLocalAccounts()
    storage.setAccounts(exportLocalAccounts())
  }
  if (activeAccount && storage.getVisitorId() === activeAccount.id) {
    const existing = storage.getProfile()
    const ageConfirmedAt = activeAccount.ageConfirmedAt ?? existing?.ageConfirmedAt ?? new Date().toISOString()
    saveProfile(activeAccount.name, activeAccount.avatarSeed, ageConfirmedAt)
    if (mode === 'api' && activeAccount.isRegistered) {
      storage.setRegisteredHint(activeAccount.id)
    }
  }
}

/**
 * 关注/取关/拉黑/注销/迁移后同步落盘 gs.follows（仅 local / fallback 模式，DATA §33.4）。
 */
export function persistLocalFollows(): void {
  // 关注 / 取关 / 拉黑之后都会调到这里：顺手告诉外壳「本机刚写过」，红点立即刷新（DATA §34.6）
  emitLocalWrite()
  const mode = getDataMode()
  if (mode === 'api') return
  bootstrapLocalAccounts()
  storage.setFollows(exportLocalFollows())
}

/**
 * 清理已完成 7 天永久注销的账号在本机的全部痕迹（保留其余未注销的 gs.accounts 记录）。
 */
export function cleanupCompletedAccountDeletion(visitorId: string, oldAvatarUrl?: string | null): void {
  const mode = getDataMode()
  const avatarToClean =
    oldAvatarUrl ??
    (mode === 'api' ? null : (storage.getAccounts().find((item) => item.id === visitorId)?.avatarUrl ?? null))
  if (avatarToClean) void deleteAvatarMediaLater(avatarToClean)
  void purgeDeletedVisitorLocalData(visitorId)
  if (storage.getVisitorId() === visitorId) {
    storage.clearIdentity()
  }
  if (mode !== 'api') {
    storage.setAccounts(exportLocalAccounts())
    persistLocalFollows()
  }
}

/**
 * 回访者身份恢复（V1.4-5 取消游客访问，docs/data/v1.4-5-no-guest.md §3.1）：
 * - 严禁再调用 data.ensureVisitor 新建游客或签发游客会话；
 * - 正式账号：直接恢复并返回 `{ kind: 'registered', me, account }`；
 * - 存量游客（D2）：不进入主壳，返回 `{ kind: 'legacy-guest', guest }`，由登录页提示在登录/注册时一并并入；
 * - 已完成 7 天注销的正式账号：清理残留并抛 DeletedAccountError；
 * - 过期/失效会话：清理本地键并返回 `{ kind: 'none' }`。
 */
export async function restoreVisitor({ id, profile }: ReturningVisitor): Promise<RestoreResult> {
  const mode = getDataMode()
  if (mode === 'api') {
    const existingAccount = await data.getAccount(id)
    if (existingAccount?.isRegistered) {
      if (storage.getVisitorId() !== existingAccount.id) {
        storage.setVisitorId(existingAccount.id)
      }
      ensureVisitorKey()
      persistLocalAccounts(existingAccount)
      return { kind: 'registered', me: meFromAccount(existingAccount), account: existingAccount }
    }
    if (existingAccount && !existingAccount.isRegistered) {
      // D2 存量游客会话（Cookie 仍有效）：保留本地 id 与 Cookie 供登录并入，绝不进入主壳
      return { kind: 'legacy-guest', guest: { id: existingAccount.id, name: existingAccount.name } }
    }
    const priorRegistered = storage.getAccounts().find((acc) => acc.id === id && acc.isRegistered) ?? null
    const hasRegisteredHint = storage.getRegisteredHint() === id
    if (priorRegistered || hasRegisteredHint) {
      cleanupCompletedAccountDeletion(id, priorRegistered?.avatarUrl ?? null)
      throw new DeletedAccountError()
    }
    storage.clearIdentity()
    return { kind: 'none' }
  }

  bootstrapLocalAccounts()
  const priorRegistered = storage.getAccounts().find((acc) => acc.id === id && acc.isRegistered) ?? null
  if (priorRegistered) {
    const existingAccount = await data.getAccount(id)
    if (!existingAccount || !existingAccount.isRegistered) {
      cleanupCompletedAccountDeletion(id, priorRegistered.avatarUrl)
      throw new DeletedAccountError()
    }
    ensureVisitorKey()
    persistLocalAccounts(existingAccount)
    return { kind: 'registered', me: meFromAccount(existingAccount), account: existingAccount }
  }

  // local 模式存量未注册游客（D2）：在内存恢复供登录并入，但不直接进入主壳
  const restoredGuest = restoreLocalLegacyGuest({
    id,
    name: profile.name,
    avatarSeed: profile.avatarSeed,
    ageConfirmedAt: profile.ageConfirmedAt,
  })
  if (restoredGuest) {
    return { kind: 'legacy-guest', guest: restoredGuest }
  }
  storage.clearIdentity()
  return { kind: 'none' }
}

/**
 * 登录/注册正式账号成功后切换本机当前身份会话。
 */
export function activateAccountSession(account: AccountView): Me {
  bootstrapLocalAccounts()
  if (storage.getVisitorId() !== account.id || storage.getVisitorKey() === null) {
    storage.setVisitorId(account.id)
    storage.setVisitorKey(newVisitorKey())
  }
  const existingProfile = storage.getProfile()
  const ageConfirmedAt = account.ageConfirmedAt ?? existingProfile?.ageConfirmedAt ?? new Date().toISOString()
  saveProfile(account.name, account.avatarSeed, ageConfirmedAt)
  if (getDataMode() === 'api' && account.isRegistered) {
    storage.setRegisteredHint(account.id)
  }
  persistLocalAccounts(account)
  return meFromAccount(account)
}

let pendingLogout: Promise<void> | null = null

/**
 * 退出当前正式账号：清除 gs.visitorId / gs.visitorKey / gs.profile / gs.registeredHint；
 * local / fallback 保留 gs.accounts 以便重新验证码登录找回；
 * api 模式等待服务端会话 Cookie 吊销（附 1.5s 短超时兜底）后再清本机身份，避免清除新会话竞态（L-1）。
 */
export async function logoutCurrentIdentity(): Promise<void> {
  if (pendingLogout) return pendingLogout
  const run = async (): Promise<void> => {
    try {
      const mode = getDataMode()
      if (mode === 'api') {
        await Promise.race([
          logoutApiSession().catch(() => undefined),
          new Promise<void>((resolve) => setTimeout(resolve, 1500)),
        ])
      } else {
        bootstrapLocalAccounts()
        storage.setAccounts(exportLocalAccounts())
      }
    } finally {
      storage.clearIdentity()
    }
  }
  pendingLogout = run().finally(() => {
    pendingLogout = null
  })
  return pendingLogout
}

/**
 * 改昵称/代号：调用 updateProfile（与 updateVisitorName 同步受正式账号 30 天 2 次配额与敏感词校验），并同步落盘。
 */
export async function renameVisitor(id: string, name: string): Promise<RestoredIdentity> {
  const account = await data.updateProfile(id, { name })
  persistLocalAccounts(account)
  return { me: meFromAccount(account), account }
}
