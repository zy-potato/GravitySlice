/**
 * V1.3-3 测试登录底座（docs/data/v1.3-3-auth-guest-slices.md §4.4）：游客只读之后，凡是要写的测试都先把访客转成正式账号。
 * 纯契约实现、零生产后门：只走公开的 sendAuthCode('upgrade') → upgradeGuestAccount，
 * 用 local 实现返回的 demoCode 原地升级，访客 id 不变（测试里写死的 'real-a' 之类照常可用）。
 * 每个访客用由 id 推出的独立测试邮箱，互不撞「每个号码每小时 5 次」的发码频控。
 */
import type { AccountView, SendAuthCodeInput, SendAuthCodeResult, UpgradeGuestInput } from '@/data'
import { createMemoryStore } from '@/data/store'

export interface RegisteredVisitorInput {
  id: string
  name?: string
  avatarSeed?: string
  ageConfirmedAt?: string | null
}

interface SyncAuthStore {
  ensureVisitor(input: RegisteredVisitorInput): unknown
  getAccount(visitorId: string): AccountView | null
  sendAuthCode(input: SendAuthCodeInput): SendAuthCodeResult
  upgradeGuestAccount(visitorId: string, input: UpgradeGuestInput): AccountView
}

interface AsyncAuthApi {
  ensureVisitor(input: RegisteredVisitorInput): Promise<unknown>
  getAccount(visitorId: string): Promise<AccountView | null>
  sendAuthCode(input: SendAuthCodeInput): Promise<SendAuthCodeResult>
  upgradeGuestAccount(visitorId: string, input: UpgradeGuestInput): Promise<AccountView>
}

/** 测试用的年满 18 岁确认时刻（固定过去时刻，与各测试的假时钟无关） */
const AGE_CONFIRMED_AT = '2026-01-01T00:00:00.000Z'

/** 由访客 id 推出稳定、合法的测试邮箱（只留字母数字，过长截断，再拼 id 的短哈希防撞） */
export function testEmailOf(visitorId: string): string {
  let h = 2166136261
  for (const ch of visitorId) {
    h ^= ch.codePointAt(0)!
    h = Math.imul(h, 16777619) >>> 0
  }
  const local = visitorId.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24) || 'v'
  return `${local}.${h.toString(36)}@gs-test.example.com`
}

function upgradeInput(code: string, email: string, nickname?: string): UpgradeGuestInput {
  return { provider: 'email', identifier: email, code, ...(nickname ? { nickname } : {}) }
}

/**
 * 把已存在的访客原地升级为正式账号（已是正式账号直接返回）。用于 createMemoryStore() 这类同步实现。
 * 访客不存在时先 ensureVisitor（只带 id，代号由数据层生成）；缺年满 18 岁确认时补上。
 */
export function registerVisitor(store: SyncAuthStore, visitorId: string, options: { nickname?: string } = {}): AccountView {
  const existing = store.getAccount(visitorId)
  if (existing?.isRegistered) return existing
  // 升级要求已确认年满 18 岁：ensureVisitor 对已存在的访客只补上缺失的确认时刻，不改代号
  store.ensureVisitor({ id: visitorId, ageConfirmedAt: AGE_CONFIRMED_AT })
  const email = testEmailOf(visitorId)
  const sent = store.sendAuthCode({ visitorId, provider: 'email', identifier: email, purpose: 'upgrade' })
  if (!sent.demoCode) throw new Error('local 实现应返回 demoCode')
  return store.upgradeGuestAccount(visitorId, upgradeInput(sent.demoCode, email, options.nickname))
}

/** ensureVisitor + registerVisitor 一步到位，返回 ensureVisitor 的原始结果（便于替换原有调用） */
export function makeRegisteredVisitor<S extends SyncAuthStore>(
  store: S,
  input: RegisteredVisitorInput,
): ReturnType<S['ensureVisitor']> {
  const visitor = store.ensureVisitor(input) as ReturnType<S['ensureVisitor']>
  registerVisitor(store, input.id)
  return visitor
}

/** 异步版（DataApi / createLocalApi / 演示伙伴包装后的实现） */
export async function registerVisitorAsync(
  api: AsyncAuthApi,
  visitorId: string,
  options: { nickname?: string } = {},
): Promise<AccountView> {
  const existing = await api.getAccount(visitorId)
  if (existing?.isRegistered) return existing
  await api.ensureVisitor({ id: visitorId, ageConfirmedAt: AGE_CONFIRMED_AT })
  const email = testEmailOf(visitorId)
  const sent = await api.sendAuthCode({ visitorId, provider: 'email', identifier: email, purpose: 'upgrade' })
  if (!sent.demoCode) throw new Error('local 实现应返回 demoCode')
  return api.upgradeGuestAccount(visitorId, upgradeInput(sent.demoCode, email, options.nickname))
}

export async function makeRegisteredVisitorAsync<A extends AsyncAuthApi>(
  api: A,
  input: RegisteredVisitorInput,
): Promise<Awaited<ReturnType<A['ensureVisitor']>>> {
  const visitor = (await api.ensureVisitor(input)) as Awaited<ReturnType<A['ensureVisitor']>>
  await registerVisitorAsync(api, input.id)
  return visitor
}

/**
 * 测试专用包装：返回同一个实现，但 ensureVisitor 之后自动把该访客原地升级为正式账号（同步 / 异步实现都适用）。
 * 给「历史写流程」测试用：它们写的是信号、帖子、评论等业务，不关心游客与正式账号之分。
 * 需要游客身份的用例（游客只读、升级与登录流程）用未包装的实现，或在包装前先 ensureVisitor。
 * 只包 ensureVisitor 与 seed（seed 的非演示访客同样升级），其余方法原样透传；升级走未包装的原实现，不会递归。
 * 演示访客一律不升级（它们由演示伙伴驱动，数据层对演示访客放行）。
 */
const rawOf = new WeakMap<object, object>()

export function withAutoRegister<T extends object>(impl: T): T {
  const proxy = new Proxy(impl, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver)
      if (typeof value !== 'function') return value
      if (prop === 'seed') {
        // seed 进来的真实（非演示）访客同样升级；演示访客保持原样
        return (input: { visitors?: { id?: string; isDemo?: boolean }[] } | undefined) => {
          const result = (value as (i: unknown) => { visitors: { id: string; isDemo: boolean }[] }).call(target, input)
          for (const visitor of result.visitors ?? []) {
            if (!visitor.isDemo) registerVisitor(target as unknown as SyncAuthStore, visitor.id)
          }
          return result
        }
      }
      if (prop !== 'ensureVisitor') return value
      return (input: RegisteredVisitorInput | undefined) => {
        const result: unknown = (value as (i?: RegisteredVisitorInput) => unknown).call(target, input)
        if (result instanceof Promise) {
          return result.then(async (visitor: { id: string; isDemo?: boolean }) => {
            if (!visitor.isDemo) await registerVisitorAsync(target as unknown as AsyncAuthApi, visitor.id)
            return visitor
          })
        }
        const visitor = result as { id: string; isDemo?: boolean }
        if (!visitor.isDemo) registerVisitor(target as unknown as SyncAuthStore, visitor.id)
        return result
      }
    },
  })
  rawOf.set(proxy, impl)
  return proxy
}

/** 在 withAutoRegister 包装过的实现上造一个真正的游客（不自动升级）；未包装的实现直接 ensureVisitor */
export function ensureGuest<S extends { ensureVisitor(input: RegisteredVisitorInput): unknown }>(
  store: S,
  input: RegisteredVisitorInput,
): ReturnType<S['ensureVisitor']> {
  const raw = (rawOf.get(store) ?? store) as S
  return raw.ensureVisitor(input) as ReturnType<S['ensureVisitor']>
}

/** createMemoryStore 的测试替身：同一实现，ensureVisitor 后自动升级为正式账号（见 withAutoRegister） */
export function createRegisteredMemoryStore(
  ...args: Parameters<typeof createMemoryStore>
): ReturnType<typeof createMemoryStore> {
  return withAutoRegister(createMemoryStore(...args))
}
