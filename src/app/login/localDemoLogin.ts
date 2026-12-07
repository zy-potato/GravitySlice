/**
 * V1.4-5 D3 本机 `local` 模式一键演示账号登录（docs/data/v1.4-5-no-guest.md §4）。
 * 仅在编译期 `import.meta.env.VITE_DATA_MODE !== 'api'` 时经动态 import() 加载，
 * `VITE_DATA_MODE=api` 生产构建中彻底 Tree-Shake 剔除。
 * 走标准公开契约（sendAuthCode → authenticateWithCode），创建/复登带真实引力号的本机正式演示账号。
 */
import { DataError, data, type AuthenticateResult } from '@/data'
import { restoreLocalPostsOnce } from '@/app/plaza/localPosts'

export const LOCAL_DEMO_EMAIL = 'demo@gravityslice.local'

export async function loginLocalDemoAccount(options?: {
  guestVisitorId?: string | null
  mergeGuestData?: boolean
}): Promise<AuthenticateResult> {
  if (import.meta.env.VITE_DATA_MODE === 'api') {
    throw new DataError('生产模式不支持本机演示账号登录', 'not_implemented')
  }
  const guestId = options?.guestVisitorId ?? null
  const mergeGuest = options?.mergeGuestData ?? true
  if (guestId && mergeGuest) {
    await restoreLocalPostsOnce(guestId)
  }
  const sent = await data.sendAuthCode({
    provider: 'email',
    identifier: LOCAL_DEMO_EMAIL,
    purpose: 'login_or_register',
  })
  if (!sent.demoCode) {
    throw new DataError('本机演示验证码不可用，请改用手机号或邮箱登录', 'unavailable')
  }
  return data.authenticateWithCode({
    provider: 'email',
    identifier: LOCAL_DEMO_EMAIL,
    code: sent.demoCode,
    ageConfirmed: true,
    guestVisitorId: guestId ?? undefined,
    mergeGuestData: guestId ? mergeGuest : undefined,
  })
}
