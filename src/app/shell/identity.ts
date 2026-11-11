import { DataError, data } from '@/data'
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
 * 缓存的代号被数据层拒绝（以「代号」开头的原因）时，不带代号再建一次。
 */
export async function restoreVisitor({ id, profile }: ReturningVisitor): Promise<Me> {
  ensureVisitorKey()
  const base = { id, avatarSeed: profile.avatarSeed, ageConfirmedAt: profile.ageConfirmedAt }
  let visitor
  try {
    visitor = await data.ensureVisitor({ ...base, name: profile.name })
  } catch (error) {
    // 缓存的代号不再通过校验（词表扩充、本机数据被改）：不带代号重建一次，换一个随机代号，
    // 否则「重试」会一直失败（code C-2）。新代号随后按下面的比较写回 gs.profile
    if (!(error instanceof DataError && error.reason.startsWith('代号'))) throw error
    visitor = await data.ensureVisitor(base)
  }
  if (visitor.name !== profile.name || visitor.avatarSeed !== profile.avatarSeed) {
    saveProfile(visitor.name, visitor.avatarSeed, visitor.ageConfirmedAt ?? profile.ageConfirmedAt)
  }
  return { id: visitor.id, name: visitor.name, avatarSeed: visitor.avatarSeed }
}

/**
 * 新访客点「进入」（已勾选年满 18 岁，DATA §11.2 第 2 步）：
 * 本机 id 与密钥**两者都在且合法**才复用，否则两者一起重新生成（不把旧 id 配上新密钥）；
 * 先写 gs.visitorId / gs.visitorKey（站点适配器的 getKey 要读到），再登记访客，成功后才写 gs.profile。
 * 401 恢复（第 5 步）由外壳统一处理（AppRoot + src/app/dataMode.ts）。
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

/**
 * 改代号（DATA §11.2 第 6 步）：数据层按 §5 校验（1–20 字、敏感词），成功后覆盖 gs.profile.name。
 * 失败 reject DataError，原因由调用方内联展示。
 */
export async function renameVisitor(id: string, name: string): Promise<Me> {
  const visitor = await data.updateVisitorName(id, name)
  const profile = storage.getProfile()
  if (profile) saveProfile(visitor.name, profile.avatarSeed, profile.ageConfirmedAt)
  return { id: visitor.id, name: visitor.name, avatarSeed: visitor.avatarSeed }
}
