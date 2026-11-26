/**
 * V1.1-4 隐私与安全中心 & 昵称搜索 E2E（DATA.md §36，local 模式）：
 * 1. 私信请求策略闭环（none → 刷新保留 → 拦截；following → 拦截 → 关注后可发 1 条消息请求）
 * 2. 隐藏关注/粉丝列表 + 昵称搜索与隐藏闭环（搜到→进主页看关注列表→开双开关并刷新保留→昵称搜不到但引力号直达→计数保留+隐藏提示+/follows 隐藏空态）
 * 3. 黑名单查看与解除拉黑闭环（建立关注与私信→拉黑确认含新版可解除文案→黑名单列表与主页 missing→二次确认解除并刷新清空→主页恢复可见且关注/私信未恢复）
 * mobile（375×812 WebKit）与 desktop（1280×800 Chromium）各跑一遍；零 console error 自动断言。
 */
import type { Locator, Page } from '@playwright/test'

import { assertPrivacy, confirmAndEnter, enter, expect, readLocalStorage, shot, test, toasts } from './helpers'
import { noOverflow } from './plaza-helpers'

async function spaGo(page: Page, path: string): Promise<void> {
  await page.evaluate((to) => {
    history.pushState({}, '', to)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, path)
}

async function goMe(page: Page): Promise<void> {
  await spaGo(page, '/me')
  await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
}

async function sendAndFillAuthCode(drawer: Locator): Promise<void> {
  await drawer.getByTestId('auth-send-code').click()
  await expect(drawer.getByTestId('auth-demo-code')).toBeVisible()
  await drawer.getByTestId('auth-fill-demo-code').click()
}

async function upgradeWithPhone(
  page: Page,
  phone: string,
  nickname: string,
): Promise<{ sliceId: string; visitorId: string }> {
  await page.getByTestId('me-upgrade-trigger').click()
  const drawer = page.getByTestId('auth-drawer')
  await expect(drawer).toBeVisible()
  await drawer.getByTestId('auth-identifier-input').fill(phone)
  await sendAndFillAuthCode(drawer)
  await drawer.getByTestId('auth-upgrade-nickname').fill(nickname)
  await drawer.getByTestId('auth-submit-button').click()
  await expect(drawer).toHaveCount(0)

  const sliceEl = page.getByTestId('me-slice-id')
  await expect(sliceEl).toBeVisible()
  const text = (await sliceEl.innerText()).trim()
  const match = text.match(/((?:XL|GS)\d{8})$/)
  expect(match, `未展示合法引力号：${text}`).not.toBeNull()
  const visitorId = await page.evaluate(() => localStorage.getItem('gs.visitorId') ?? '')
  expect(visitorId).toBeTruthy()
  return { sliceId: match![1]!, visitorId }
}

async function bindEmail(page: Page, email: string): Promise<void> {
  // V1.1-6b：账号与安全搬到设置页（/me → 齿轮），绑完回「我的」
  await page.getByTestId('me-settings-gear').click()
  await expect(page.getByTestId('settings-page')).toBeVisible()
  await page.getByTestId('security-email-bind').click()
  const drawer = page.getByTestId('auth-drawer')
  await expect(drawer).toBeVisible()
  await drawer.getByTestId('auth-identifier-input').fill(email)
  await sendAndFillAuthCode(drawer)
  await drawer.getByTestId('auth-submit-button').click()
  await expect(drawer).toHaveCount(0)
  await page.getByTestId('settings-back').click()
  await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
}

async function logoutFromMe(page: Page): Promise<void> {
  await goMe(page)
  await page.getByTestId('me-settings-gear').click()
  await expect(page.getByTestId('settings-page')).toBeVisible()
  await page.getByTestId('security-logout-button').click()
  await expect(page.getByTestId('welcome-login-trigger')).toBeVisible()
}

async function loginFromWelcome(page: Page, identifier: string, provider: 'phone' | 'email' = 'phone'): Promise<void> {
  await page.getByTestId('welcome-login-trigger').click()
  const drawer = page.getByTestId('auth-drawer')
  await expect(drawer).toBeVisible()
  if (provider === 'email') {
    await drawer.getByTestId('auth-tab-email').click()
  }
  await drawer.getByTestId('auth-identifier-input').fill(identifier)
  await sendAndFillAuthCode(drawer)
  await drawer.getByTestId('auth-submit-button').click()
  await expect(drawer).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
}

async function openPrivacyFromMe(page: Page): Promise<void> {
  await goMe(page)
  await page.getByTestId('me-settings-gear').click()
  await expect(page.getByTestId('settings-page')).toBeVisible()
  await page.getByTestId('me-privacy-entry').click()
  await expect(page).toHaveURL(/\/me\/privacy$/)
  await expect(page.getByTestId('privacy-page')).toBeVisible()
}

test.describe('V1.1-4 隐私与安全中心', () => {
  test('1. 私信请求策略闭环：关闭拦截 → 仅我关注的人拦截 → 关注后可发 1 条消息请求', async ({
    page,
    context,
  }, testInfo) => {
    test.setTimeout(90_000)
    await context.grantPermissions([])
    await enter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()

    // 1) 注册正式账号 A（绑定备用邮箱以支持同分钟二次切回）
    await goMe(page)
    const userA = await upgradeWithPhone(page, '13800138701', '策略甲')
    await bindEmail(page, 'priv-a1@example.com')

    // A 从 /me 点 me-privacy-entry 进入 /me/privacy，切换策略为 none 并刷新验证持久保留
    await openPrivacyFromMe(page)
    const policyNone = page.getByTestId('privacy-dm-policy-none')
    await expect(page.getByTestId('privacy-dm-policy-everyone')).toHaveAttribute('aria-checked', 'true')
    await policyNone.click()
    await expect(policyNone).toHaveAttribute('aria-checked', 'true')
    await expect
      .poll(async () => {
        const raw = (await readLocalStorage(page))['gs.dm']
        if (!raw) return null
        const parsed = JSON.parse(raw) as { policies?: Record<string, string> }
        return parsed.policies?.[userA.visitorId] ?? null
      })
      .toBe('none')

    await page.reload()
    await expect(page.getByTestId('privacy-page')).toBeVisible()
    await expect(page.getByTestId('privacy-dm-policy-none')).toHaveAttribute('aria-checked', 'true')
    await shot(page, testInfo, 'v1.1-4-privacy-policy-none')
    await noOverflow(page)
    await logoutFromMe(page)

    // 2) 注册正式账号 B（直接处于已登录态，省去一次 login 冷却）→ 访问 A 主页点私信
    await confirmAndEnter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await goMe(page)
    const userB = await upgradeWithPhone(page, '13800138702', '策略乙')
    await bindEmail(page, 'priv-b1@example.com')

    await spaGo(page, `/u/${userA.sliceId}`)
    await expect(page.getByTestId('user-profile')).toBeVisible()
    await page.getByTestId('profile-dm-btn').click()
    await expect(page).toHaveURL(new RegExp(`/dm/peer/${userA.visitorId}$`))
    await expect(page.getByTestId('dm-room')).toBeVisible()
    await expect(page.getByTestId('dm-send-locked')).toHaveText('对方已关闭消息请求')
    await expect(page.getByTestId('dm-input')).toHaveCount(0)
    await logoutFromMe(page)

    // 3) 切回 A：改为「仅我关注的人」
    await loginFromWelcome(page, '13800138701')
    await openPrivacyFromMe(page)
    const policyFollowing = page.getByTestId('privacy-dm-policy-following')
    await policyFollowing.click()
    await expect(policyFollowing).toHaveAttribute('aria-checked', 'true')
    await expect
      .poll(async () => {
        const raw = (await readLocalStorage(page))['gs.dm']
        if (!raw) return null
        const parsed = JSON.parse(raw) as { policies?: Record<string, string> }
        return parsed.policies?.[userA.visitorId] ?? null
      })
      .toBe('following')
    await logoutFromMe(page)

    // 4) 切回 B：A 尚未关注 B，仍不可发送
    await loginFromWelcome(page, '13800138702')
    await spaGo(page, `/u/${userA.sliceId}`)
    await expect(page.getByTestId('user-profile')).toBeVisible()
    await page.getByTestId('profile-dm-btn').click()
    await expect(page.getByTestId('dm-send-locked')).toHaveText('对方仅接收关注的人发来的消息请求')
    await expect(page.getByTestId('dm-input')).toHaveCount(0)
    await logoutFromMe(page)

    // 5) 切回 A 关注 B → 再切回 B 可成功发出 1 条消息请求
    await loginFromWelcome(page, 'priv-a1@example.com', 'email')
    await spaGo(page, `/u/${userB.sliceId}`)
    await expect(page.getByTestId('user-profile')).toBeVisible()
    await page.getByTestId('profile-follow-btn').click()
    await expect(page.getByTestId('profile-follow-btn')).toHaveText('已关注')
    await logoutFromMe(page)

    await loginFromWelcome(page, 'priv-b1@example.com', 'email')
    await spaGo(page, `/u/${userA.sliceId}`)
    await expect(page.getByTestId('user-profile')).toBeVisible()
    await page.getByTestId('profile-dm-btn').click()
    await expect(page.getByTestId('dm-room')).toBeVisible()
    await expect(page.getByTestId('dm-send-locked')).toHaveCount(0)
    await expect(page.getByTestId('dm-request-hint')).toBeVisible()
    await page.getByTestId('dm-input').fill('谢谢关注，周末一起喝咖啡吗')
    await page.getByTestId('dm-send').click()
    await expect(page.getByTestId('dm-message')).toHaveCount(1)
    await expect(page.getByTestId('dm-message').first()).toContainText('谢谢关注，周末一起喝咖啡吗')
    await expect(page.getByTestId('dm-pending-locked')).toBeVisible()

    await noOverflow(page)
    await assertPrivacy(page)
  })

  test('2. 隐藏关注/粉丝列表 + 昵称搜索与隐藏闭环', async ({ page, context }, testInfo) => {
    test.setTimeout(90_000)
    await context.grantPermissions([])
    await enter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()

    // 1) 注册 B 与 A；A 关注 B 确保有关注数与关系
    await goMe(page)
    const userB = await upgradeWithPhone(page, '13800138711', '检索乙')
    await bindEmail(page, 'priv-b2@example.com')
    await logoutFromMe(page)

    await confirmAndEnter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await goMe(page)
    const userA = await upgradeWithPhone(page, '13800138712', '青柠漫步甲')
    await bindEmail(page, 'priv-a2@example.com')

    await spaGo(page, `/u/${userB.sliceId}`)
    await expect(page.getByTestId('user-profile')).toBeVisible()
    await page.getByTestId('profile-follow-btn').click()
    await expect(page.getByTestId('profile-follow-btn')).toHaveText('已关注')
    await logoutFromMe(page)

    // 2) B 在 /me 用昵称搜到 A → 点进 A 主页 → 可正常打开 A 的关注列表
    await loginFromWelcome(page, '13800138711')
    // V1.1-6b：「我的」不再有找人，统一在 /search 的用户栏按昵称搜
    await goMe(page)
    await expect(page.getByTestId('me-find-slice-id-input')).toHaveCount(0)
    await spaGo(page, '/search')
    await expect(page.getByTestId('search-page')).toBeVisible()
    await page.getByTestId('search-input').fill('青柠漫步')
    await page.getByTestId('search-submit').click()
    await page.getByTestId('search-tab-users').click()
    const hitRow = page.getByTestId('search-user-row').filter({ hasText: '青柠漫步甲' }).first()
    await expect(hitRow).toBeVisible()
    await expect(hitRow).toHaveAttribute('data-visitor-id', userA.visitorId)
    await shot(page, testInfo, 'v1.1-4-nickname-search-hit')

    await hitRow.locator('a').click()
    await expect(page).toHaveURL(new RegExp(`/u/${userA.sliceId}$`))
    await expect(page.getByTestId('profile-count-following')).toContainText('1')
    await expect(page.getByTestId('profile-follows-hidden')).toHaveCount(0)
    await page.getByTestId('profile-count-following').click()
    await expect(page).toHaveURL(new RegExp(`/u/${userA.sliceId}/follows\\?tab=following$`))
    await expect(page.getByTestId('follows-hidden')).toHaveCount(0)
    await expect(page.getByTestId('follow-row').filter({ hasText: '检索乙' })).toBeVisible()
    await logoutFromMe(page)

    // 3) A 进 /me/privacy 开启 hideFollowLists 与 hideFromNicknameSearch，刷新确认保持开启
    await loginFromWelcome(page, '13800138712')
    await openPrivacyFromMe(page)
    const hideFollows = page.getByTestId('privacy-hide-follows')
    const hideSearch = page.getByTestId('privacy-hide-search')
    await expect(hideFollows).toHaveAttribute('aria-checked', 'false')
    await expect(hideSearch).toHaveAttribute('aria-checked', 'false')

    await hideFollows.click()
    await expect(hideFollows).toHaveAttribute('aria-checked', 'true')
    await hideSearch.click()
    await expect(hideSearch).toHaveAttribute('aria-checked', 'true')

    await expect
      .poll(async () => {
        const raw = (await readLocalStorage(page))[`gs.privacy.${userA.visitorId}`]
        if (!raw) return null
        return JSON.parse(raw) as { hideFollowLists: boolean; hideFromNicknameSearch: boolean }
      })
      .toEqual({ hideFollowLists: true, hideFromNicknameSearch: true })

    await page.reload()
    await expect(page.getByTestId('privacy-page')).toBeVisible()
    await expect(page.getByTestId('privacy-hide-follows')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('privacy-hide-search')).toHaveAttribute('aria-checked', 'true')
    await logoutFromMe(page)

    // 4) 切回 B：昵称搜不到 A → 改用引力号直达 A 主页 → 保留计数 + 显示 profile-follows-hidden → 直访 /follows 显示 follows-hidden
    await loginFromWelcome(page, 'priv-b2@example.com', 'email')
    await spaGo(page, '/search')
    await expect(page.getByTestId('search-page')).toBeVisible()
    await page.getByTestId('search-input').fill('青柠漫步')
    await page.getByTestId('search-submit').click()
    await page.getByTestId('search-tab-users').click()
    await expect(page.getByTestId('search-users-empty')).toBeVisible()
    await expect(page.getByTestId('search-user-row').filter({ hasText: '青柠漫步甲' })).toHaveCount(0)

    // 昵称搜不到，改用完整引力号直达主页（小写 URL 规范化为大写）
    await page.goto(`/u/${userA.sliceId.toLowerCase()}`)
    await expect(page).toHaveURL(new RegExp(`/u/${userA.sliceId}$`))
    await expect(page.getByTestId('profile-name')).toHaveText('青柠漫步甲')
    await expect(page.getByTestId('profile-count-following')).toContainText('1')
    await expect(page.getByTestId('profile-count-followers')).toContainText('0')
    await expect(page.getByTestId('profile-count-mutual')).toContainText('0')
    await expect(page.getByTestId('profile-follows-hidden')).toBeVisible()
    await shot(page, testInfo, 'v1.1-4-profile-follows-hidden')
    await noOverflow(page)

    await spaGo(page, `/u/${userA.sliceId}/follows`)
    await expect(page.getByTestId('follows-page')).toBeVisible()
    await expect(page.getByTestId('follows-hidden')).toBeVisible()
    await expect(page.getByTestId('follows-list')).toHaveCount(0)

    await noOverflow(page)
    await assertPrivacy(page)
  })

  test('3. 黑名单查看与解除拉黑闭环：拉黑 → 黑名单展示与主页不可见 → 解除并刷新清空 → 恢复可见且关系与私信未恢复', async ({
    page,
    context,
  }, testInfo) => {
    test.setTimeout(90_000)
    await context.grantPermissions([])
    await enter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()

    // 1) 注册 B 与 A；A 关注 B 并给 B 发 1 条私信
    await goMe(page)
    const userB = await upgradeWithPhone(page, '13800138721', '黑名单乙')
    await logoutFromMe(page)

    await confirmAndEnter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await goMe(page)
    const userA = await upgradeWithPhone(page, '13800138722', '黑名单甲')

    await spaGo(page, `/u/${userB.sliceId}`)
    await expect(page.getByTestId('user-profile')).toBeVisible()
    await page.getByTestId('profile-follow-btn').click()
    await expect(page.getByTestId('profile-follow-btn')).toHaveText('已关注')

    await page.getByTestId('profile-dm-btn').click()
    await expect(page.getByTestId('dm-room')).toBeVisible()
    await page.getByTestId('dm-input').fill('拉黑前的第一条私信')
    await page.getByTestId('dm-send').click()
    await expect(page.getByTestId('dm-message')).toHaveCount(1)
    await expect
      .poll(async () => ((await readLocalStorage(page))['gs.dm'] ?? '').includes('拉黑前的第一条私信'))
      .toBe(true)

    // 2) A 回到 B 主页拉黑 B（验证新版可解除后果文案）
    await page.getByTestId('dm-peer-link').click()
    await expect(page).toHaveURL(new RegExp(`/u/${userB.sliceId}$`))
    await page.getByTestId('profile-more').click()
    const safetySheet = page.getByTestId('safety-sheet')
    await expect(safetySheet).toHaveAttribute('data-view', 'menu')
    await safetySheet.getByTestId('safety-block').click()
    await expect(safetySheet).toHaveAttribute('data-view', 'block')
    await expect(safetySheet.getByTestId('safety-block-effects')).toContainText(
      '后续可在「我的 → 隐私与安全」中解除；已清空的关注、搭子和私信不会恢复',
    )
    await safetySheet.getByTestId('safety-block-confirm').click()
    await expect(toasts(page).filter({ hasText: /^已拉黑/ })).toBeVisible()
    await expect(page.getByTestId('profile-missing')).toBeVisible()

    // 3) A 进 /me/privacy 看到黑名单计数与 B 的记录
    await openPrivacyFromMe(page)
    await expect(page.getByTestId('privacy-blacklist-count')).toContainText('已拉黑 1 人')
    const blockedRow = page.getByTestId('privacy-blocked-row').filter({ hasText: '黑名单乙' })
    await expect(blockedRow).toBeVisible()
    await expect(blockedRow).toHaveAttribute('data-visitor-id', userB.visitorId)
    await shot(page, testInfo, 'v1.1-4-privacy-blacklist')

    // 4) A 访问 B 主页呈 profile-missing
    await spaGo(page, `/u/${userB.sliceId}`)
    await expect(page.getByTestId('profile-missing')).toBeVisible()

    // 5) A 回到 /me/privacy 点解除拉黑 → 确认抽屉 → 确认解除 → 刷新保持空态
    await openPrivacyFromMe(page)
    await page.getByTestId('privacy-blocked-row').filter({ hasText: '黑名单乙' }).getByTestId('privacy-unblock-trigger').click()
    const unblockSheet = page.getByTestId('privacy-unblock-sheet')
    await expect(unblockSheet).toBeVisible()
    await unblockSheet.getByTestId('privacy-unblock-confirm').click()
    await expect(unblockSheet).toHaveCount(0)
    await expect(toasts(page).filter({ hasText: '已解除拉黑' })).toBeVisible()
    await expect(page.getByTestId('privacy-blacklist-empty')).toBeVisible()
    await expect(page.getByTestId('privacy-blacklist-count')).toHaveCount(0)

    await expect
      .poll(async () => {
        const raw = (await readLocalStorage(page))[`gs.localSession.${userA.visitorId}`]
        if (!raw) return true
        const parsed = JSON.parse(raw) as { blockedIds?: string[] }
        return !(parsed.blockedIds ?? []).includes(userB.visitorId)
      })
      .toBe(true)

    await page.reload()
    await expect(page.getByTestId('privacy-page')).toBeVisible()
    await expect(page.getByTestId('privacy-blacklist-empty')).toBeVisible()
    await expect(page.getByTestId('privacy-blacklist-count')).toHaveCount(0)
    await noOverflow(page)

    // 6) A 再次访问 B 主页恢复可见，但先前关注与私信记录均未自动恢复
    await spaGo(page, `/u/${userB.sliceId}`)
    await expect(page.getByTestId('profile-missing')).toHaveCount(0)
    await expect(page.getByTestId('profile-name')).toHaveText('黑名单乙')
    await expect(page.getByTestId('profile-follow-btn')).toHaveText('关注')

    await page.getByTestId('profile-dm-btn').click()
    await expect(page.getByTestId('dm-room')).toBeVisible()
    await expect(page.getByTestId('dm-message')).toHaveCount(0)
    await expect(page.getByTestId('dm-empty')).toBeVisible()
    await expect(page.getByTestId('dm-input')).toBeVisible()

    await noOverflow(page)
    await assertPrivacy(page)
  })
})
