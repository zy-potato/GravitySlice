import {
  DataError,
  data,
  exportLocalAccounts,
  exportLocalFollows,
  restoreLocalAccounts,
  restoreLocalFollows,
  type AccountView,
} from '@/data'
import { newId, newVisitorKey } from '@/lib/id'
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
  account: AccountView | null
}

export const DELETED_ACCOUNT_NOTICE = '原账号已完成注销，你可以重新进入或注册新账号'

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
  if (mode === 'site' || mode === 'api' || accountsBootstrapped) return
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
 * 回访者判定（DATA §11.2 第 3 步）：gs.visitorId 合法且 gs.profile 合法（含 ageConfirmedAt）才算回访者，直接进入；
 * 否则显示首屏（进入时 id 与密钥都合法才复用，见 enterAsNewVisitor）。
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
  if (mode !== 'site' && mode !== 'api') {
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
  if (mode === 'site' || mode === 'api') return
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
  if (mode !== 'site' && mode !== 'api') {
    storage.setAccounts(exportLocalAccounts())
    persistLocalFollows()
  }
}

/**
 * 回访者幂等重建：
 * - api 模式先查 data.getAccount(id)：若返回已注册账号直接同步 gs.profile 返回；
 *   若返回 null 且本地存在 priorRegistered 标记则清理本机身份并抛 DeletedAccountError；
 *   普通游客或无 priorRegistered 时走 data.ensureVisitor 逻辑重建/刷新会话 Cookie。
 * - local / site / fallback 模式：若本机 id 曾是 gs.accounts 中的正式账号，先查 data.getAccount(id)：
 *   返回 null 说明 7 天注销冷静期已满并彻底清理，立即清掉本机身份与残留并抛 DeletedAccountError 回到首屏提示，绝不误调 ensureVisitor 重建成新游客！
 * - 普通游客按缓存的代号与头像种子幂等重建。
 */
export async function restoreVisitor({ id, profile }: ReturningVisitor): Promise<RestoredIdentity> {
  const mode = getDataMode()
  if (mode === 'api') {
    const existingAccount = await data.getAccount(id)
    if (existingAccount?.isRegistered) {
      if (storage.getVisitorId() !== existingAccount.id) {
        storage.setVisitorId(existingAccount.id)
      }
      ensureVisitorKey()
      persistLocalAccounts(existingAccount)
      return { me: meFromAccount(existingAccount), account: existingAccount }
    }
    if (!existingAccount) {
      const priorRegistered = storage.getAccounts().find((acc) => acc.id === id && acc.isRegistered) ?? null
      const hasRegisteredHint = storage.getRegisteredHint() === id
      if (priorRegistered || hasRegisteredHint) {
        cleanupCompletedAccountDeletion(id, priorRegistered?.avatarUrl ?? null)
        throw new DeletedAccountError()
      }
    }
  } else {
    bootstrapLocalAccounts()
    const priorRegistered = storage.getAccounts().find((acc) => acc.id === id && acc.isRegistered) ?? null

    if (priorRegistered) {
      const existingAccount = await data.getAccount(id)
      if (!existingAccount) {
        cleanupCompletedAccountDeletion(id, priorRegistered.avatarUrl)
        throw new DeletedAccountError()
      }
      ensureVisitorKey()
      persistLocalAccounts(existingAccount)
      return { me: meFromAccount(existingAccount), account: existingAccount }
    }
  }

  ensureVisitorKey()
  const base = { id, avatarSeed: profile.avatarSeed, ageConfirmedAt: profile.ageConfirmedAt }
  let visitor
  try {
    visitor = await data.ensureVisitor({ ...base, name: profile.name })
  } catch (error) {
    if (!(error instanceof DataError && error.reason.startsWith('代号'))) throw error
    visitor = await data.ensureVisitor(base)
  }
  if (visitor.name !== profile.name || visitor.avatarSeed !== profile.avatarSeed) {
    saveProfile(visitor.name, visitor.avatarSeed, visitor.ageConfirmedAt ?? profile.ageConfirmedAt)
  }
  const account = await data.getAccount(visitor.id).catch(() => null)
  return {
    me: account
      ? meFromAccount(account)
      : {
          id: visitor.id,
          name: visitor.name,
          avatarSeed: visitor.avatarSeed,
          avatarUrl: null,
          sliceId: null,
        },
    account,
  }
}

/**
 * 新访客点「进入」（已勾选年满 18 岁，DATA §11.2 第 2 步）：
 * 本机 id 与密钥两者都在且合法才复用，否则两者一起重新生成；先写 id/key，再登记访客，成功后写 gs.profile。
 */
export async function enterAsNewVisitor(): Promise<RestoredIdentity> {
  bootstrapLocalAccounts()
  const storedId = storage.getVisitorId()
  const storedKey = storage.getVisitorKey()
  const reuse = storedId !== null && storedKey !== null
  const id = reuse ? storedId : newId()
  const key = reuse ? storedKey : newVisitorKey()
  storage.setVisitorId(id)
  storage.setVisitorKey(key)
  const ageConfirmedAt = new Date().toISOString()
  const visitor = await data.ensureVisitor({ id, ageConfirmedAt })
  saveProfile(visitor.name, visitor.avatarSeed, visitor.ageConfirmedAt ?? ageConfirmedAt)
  const account = await data.getAccount(visitor.id).catch(() => null)
  return {
    me: account
      ? meFromAccount(account)
      : {
          id: visitor.id,
          name: visitor.name,
          avatarSeed: visitor.avatarSeed,
          avatarUrl: null,
          sliceId: null,
        },
    account,
  }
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
      } else if (mode !== 'site') {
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
