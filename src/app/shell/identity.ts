import { data } from '@/data'
import { newId, newVisitorKey } from '@/lib/id'
import { storage, type StoredProfile } from '@/app/storage'

/** 界面里「我」的身份：只有公开字段（id 公开、代号、头像种子），密钥不进 React 状态 */
export interface Me {
  id: string
  name: string
  avatarSeed: string
}

export interface ReturningVisitor {
  id: string
  profile: StoredProfile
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

function saveProfile(name: string, avatarSeed: string, ageConfirmedAt: string) {
  storage.setProfile({ name, avatarSeed, ageConfirmedAt })
}

/**
 * 回访者幂等重建：local 模式刷新后内存清空，用缓存的代号与头像种子重建，刷新前后不变。
 * 服务端（站点模式）返回的代号 / 头像与缓存不同时以服务端为准，覆盖缓存（§11.2 第 4 步）。
 */
export async function restoreVisitor({ id, profile }: ReturningVisitor): Promise<Me> {
  ensureVisitorKey()
  const visitor = await data.ensureVisitor({
    id,
    name: profile.name,
    avatarSeed: profile.avatarSeed,
    ageConfirmedAt: profile.ageConfirmedAt,
  })
  if (visitor.name !== profile.name || visitor.avatarSeed !== profile.avatarSeed) {
    saveProfile(visitor.name, visitor.avatarSeed, visitor.ageConfirmedAt ?? profile.ageConfirmedAt)
  }
  return { id: visitor.id, name: visitor.name, avatarSeed: visitor.avatarSeed }
}

/**
 * 新访客点「进入」（已勾选年满 18 岁，DATA §11.2 第 2 步）：
 * 本机 id 与密钥**两者都在且合法**才复用，否则两者一起重新生成（不把旧 id 配上新密钥）；
 * 先写 gs.visitorId / gs.visitorKey（站点适配器的 getKey 要读到），再登记访客，成功后才写 gs.profile。
 * 401 恢复（第 5 步）在 M2-4 随站点适配器落地。
 */
export async function enterAsNewVisitor(): Promise<Me> {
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
  return { id: visitor.id, name: visitor.name, avatarSeed: visitor.avatarSeed }
}
