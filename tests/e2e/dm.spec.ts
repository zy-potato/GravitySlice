/**
 * V1.1-3 文字私信与消息请求梯度 E2E（DATA.md §35，local 模式）：
 * 1. 游客引导（/messages?tab=dm 与他人主页「私信」）+ 陌生人请求拦截（链接/联系方式）+ 1 条锁定 + 删会话防绕过 + 刷新保留锁定 + 接收方不亮红点 + 忽略静默
 * 2. 消息请求回复升级：取消横幅 → 发送方亮未读红点且进「消息」直达私信 → 互发多条突破 200 字 → 刷新页面保留 gs.dm 持久化（含桌面/手机导航回归）
 * 3. 互关直接正常私信、取关不回退 → 单向删除后对方再发仅恢复新消息 → 举报 dm_message → 菜单拉黑双向立即清空
 * 4. 请求横幅「拉黑」(dm-request-block) 双向立即清空与中性不可见态
 * mobile（375×812 WebKit）与 desktop（1280×800 Chromium）各跑一遍；零 console error 自动断言。
 */
import type { Locator, Page } from '@playwright/test'

import { assertPrivacy, enterAsRegistered, expect, fillAuthDrawer, readLocalStorage, shot, storeCall, test, toasts, wide } from './helpers'
import { noOverflow } from './plaza-helpers'

const nav = (page: Page) => page.getByRole('navigation', { name: '主导航' })
const badge = (page: Page) => page.locator('[data-testid="nav-unread-badge"]:visible')

async function goMessages(page: Page): Promise<void> {
  await nav(page).getByRole('link', { name: /^消息/ }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: '消息' })).toBeVisible()
}

async function goMe(page: Page): Promise<void> {
  await nav(page).getByRole('link', { name: '我的', exact: true }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
}

async function sendAndFillAuthCode(drawer: Locator): Promise<void> {
  await drawer.getByTestId('auth-send-code').click()
  await expect(drawer.getByTestId('auth-demo-code')).toBeVisible()
  await drawer.getByTestId('auth-fill-demo-code').click()
}

const TEST_PASSWORD = 'DmPass2026!'

async function registerPhoneUser(
  page: Page,
  phone: string,
  nickname: string,
  opts: { backupEmail?: string; withPassword?: boolean } = {},
): Promise<{ sliceId: string; visitorId: string }> {
  const loginPage = page.getByTestId('login-page')
  if (await loginPage.isVisible().catch(() => false)) {
    await fillAuthDrawer(loginPage, { provider: 'phone', identifier: phone })
    const age = loginPage.getByTestId('auth-age-checkbox')
    if ((await age.count()) > 0 && !(await age.isChecked())) await age.check()
    await loginPage.getByTestId('auth-submit-button').click()
    await expect(loginPage).toHaveCount(0, { timeout: 15_000 })
  } else {
    await enterAsRegistered(page, { provider: 'phone', identifier: phone })
  }
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible({ timeout: 15_000 })
  await goMe(page)
  const sliceEl = page.getByTestId('me-slice-id')
  await expect(sliceEl).toBeVisible()
  const text = (await sliceEl.innerText()).trim()
  const match = text.match(/((?:XL|GS)\d{8})$/)
  expect(match, `未展示合法引力号：${text}`).not.toBeNull()
  const visitorId = await page.evaluate(() => localStorage.getItem('gs.visitorId') ?? '')
  expect(visitorId).toBeTruthy()
  await page.getByTestId('me-open-profile').click()
  await expect(page.getByTestId('user-profile')).toBeVisible()
  await page.getByTestId('profile-edit-btn').click()
  const sheet = page.getByTestId('profile-edit-sheet')
  await expect(sheet).toBeVisible()
  await sheet.getByTestId('profile-name-input').fill(nickname)
  await sheet.getByTestId('profile-save-button').click()
  await expect(sheet).toHaveCount(0)
  await goMe(page)
  if (opts.backupEmail || opts.withPassword) {
    await page.getByTestId('me-settings-gear').click()
    await expect(page.getByTestId('settings-page')).toBeVisible()
    if (opts.backupEmail) {
      await page.getByTestId('security-email-bind').click()
      const drawer = page.getByTestId('auth-drawer')
      await expect(drawer).toBeVisible()
      await drawer.getByTestId('auth-identifier-input').fill(opts.backupEmail)
      await sendAndFillAuthCode(drawer)
      await drawer.getByTestId('auth-submit-button').click()
      await expect(drawer).toHaveCount(0)
    }
    if (opts.withPassword) {
      await page.getByTestId('settings-password-row').click()
      const pwSheet = page.getByTestId('password-sheet')
      await expect(pwSheet).toBeVisible()
      await pwSheet.getByTestId('password-new-input').fill(TEST_PASSWORD)
      await pwSheet.getByTestId('password-confirm-input').fill(TEST_PASSWORD)
      await sendAndFillAuthCode(pwSheet)
      await pwSheet.getByTestId('password-submit').click()
      await expect(pwSheet).toHaveCount(0)
    }
    await page.getByTestId('settings-back').click()
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
  }
  return { sliceId: match![1]!, visitorId }
}

async function logoutFromMe(page: Page): Promise<void> {
  await goMe(page)
  await page.getByTestId('me-settings-gear').click()
  await expect(page.getByTestId('settings-page')).toBeVisible()
  await page.getByTestId('security-logout-button').click()
  await expect(page.getByTestId('login-page')).toBeVisible()
}

async function loginFromWelcome(page: Page, identifier: string, provider: 'phone' | 'email' = 'phone'): Promise<void> {
  const login = page.getByTestId('login-page')
  await expect(login).toBeVisible()
  await login.getByTestId(provider === 'email' ? 'login-entry-email' : 'login-entry-phone').click()
  await login.getByTestId('auth-identifier-input').fill(identifier)
  await sendAndFillAuthCode(login)
  await login.getByTestId('auth-submit-button').click()
  await expect(login).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
}

async function loginWithPassword(page: Page, sliceId: string, password = TEST_PASSWORD): Promise<void> {
  const login = page.getByTestId('login-page')
  await expect(login).toBeVisible()
  await login.getByTestId('login-entry-password').click()
  await login.getByTestId('auth-password-slice-id').fill(sliceId)
  await login.getByTestId('auth-password-input').fill(password)
  await login.getByTestId('auth-submit-button').click()
  await expect(login).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
}

async function spaGo(page: Page, path: string): Promise<void> {
  await page.evaluate((to) => {
    history.pushState({}, '', to)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, path)
}

async function waitForDmPersisted(page: Page, needle?: string): Promise<void> {
  await expect
    .poll(async () => {
      const raw = (await readLocalStorage(page))['gs.dm']
      if (!raw) return false
      return needle ? raw.includes(needle) : true
    })
    .toBe(true)
}

test.describe('V1.1-3 文字私信与消息请求梯度', () => {
  test('1. 请求拦截（链接/联系方式）+ 单条锁定与删会话防绕过 + 接收方无红点与忽略静默', async ({
    page,
    context,
  }, testInfo) => {
    test.setTimeout(90_000)
    await context.grantPermissions([])

    // 1) 注册正式账号 B（绑定备用邮箱供切回，不触发密码安全通知）后退出，再注册正式账号 A
    const userB = await registerPhoneUser(page, '13800138601', '私信乙', { backupEmail: 'dm-b1@example.com' })
    await logoutFromMe(page)

    await registerPhoneUser(page, '13800138602', '私信甲', { backupEmail: 'dm-a1@example.com' })

    // A 进入 B 的主页点击「私信」进 /dm/peer/:id
    await page.goto(`/u/${userB.sliceId}`)
    await expect(page.getByTestId('profile-dm-btn')).toBeVisible()
    await page.getByTestId('profile-dm-btn').click()
    await expect(page).toHaveURL(new RegExp(`/dm/peer/${userB.visitorId}$`))
    await expect(page.getByTestId('dm-room')).toBeVisible()
    await expect(page.getByTestId('dm-request-hint')).toBeVisible()

    // 4) 请求态拦截链接与联系方式（含零宽字符绕过转义写法）
    const input = page.getByTestId('dm-input')
    await input.fill('看看 https://example.com 这个店')
    await page.getByTestId('dm-send').click()
    await expect(page.getByTestId('dm-composer-error')).toHaveText('消息请求不能包含链接或联系方式')
    await expect(page.getByTestId('dm-message')).toHaveCount(0)

    await input.fill('加我微\u200B信号 abc12345 聊')
    await page.getByTestId('dm-send').click()
    await expect(page.getByTestId('dm-composer-error')).toHaveText('消息请求不能包含链接或联系方式')
    await expect(page.getByTestId('dm-message')).toHaveCount(0)

    // 5) 发送 1 条合法纯文字请求 → 落屏并立即出现 dm-pending-locked 禁止发第 2 条
    await input.fill('你好，周末想约在江边喝手冲咖啡')
    await page.getByTestId('dm-send').click()
    await expect(page.getByTestId('dm-message')).toHaveCount(1)
    await expect(page.getByTestId('dm-message').first()).toContainText('你好，周末想约在江边喝手冲咖啡')
    await expect(page.getByTestId('dm-pending-locked')).toHaveText('等待对方回复后才能继续发送')
    await expect(page.getByTestId('dm-input')).toHaveCount(0)
    await shot(page, testInfo, 'v1.1-3-dm-pending-locked')

    // 刷新页面仍保持锁定
    await waitForDmPersisted(page, '你好，周末想约在江边喝手冲咖啡')
    await page.reload()
    await expect(page.getByTestId('dm-room')).toBeVisible()
    await expect(page.getByTestId('dm-message')).toHaveCount(1)
    await expect(page.getByTestId('dm-pending-locked')).toBeVisible()
    await expect(page.getByTestId('dm-input')).toHaveCount(0)

    // 6) 在私信列表删掉待回复请求 → 重进 /dm/peer/:id 与刷新仍保持锁定防绕过
    await page.getByTestId('dm-back').click()
    await expect(page).toHaveURL(new RegExp(`/u/${userB.sliceId}$`))
    await goMessages(page)
    await page.getByTestId('messages-tab-dm').click()
    await expect(page).toHaveURL(/\/messages\?tab=dm/)
    const rowB = page.getByTestId('dm-conversation-row').filter({ hasText: '私信乙' })
    await expect(rowB).toBeVisible()
    await expect(rowB.getByTestId('dm-pending-tag')).toHaveText('待回复')
    await rowB.getByTestId('dm-row-delete').click()
    await rowB.getByTestId('dm-row-delete-confirm').click()
    await expect(page.getByTestId('dm-inbox-empty')).toBeVisible()

    await expect
      .poll(async () => {
        const raw = (await readLocalStorage(page))['gs.dm'] ?? ''
        return /"deletedBefore[AB]":"/.test(raw)
      })
      .toBe(true)
    await page.goto(`/u/${userB.sliceId}`)
    await page.getByTestId('profile-dm-btn').click()
    await expect(page).toHaveURL(new RegExp(`/dm/peer/${userB.visitorId}$`))
    await expect(page.getByTestId('dm-pending-locked')).toBeVisible()
    await expect(page.getByTestId('dm-input')).toHaveCount(0)
    await page.reload()
    await expect(page.getByTestId('dm-pending-locked')).toBeVisible()
    await expect(page.getByTestId('dm-input')).toHaveCount(0)

    // 7) 切到账号 B：主导航红点不因陌生人请求亮起；进入「私信 → 消息请求」可见并忽略
    await page.getByTestId('dm-back').click()
    await logoutFromMe(page)
    await loginFromWelcome(page, 'dm-b1@example.com', 'email')
    await expect(badge(page)).toHaveCount(0)

    await goMessages(page)
    await page.getByTestId('messages-tab-dm').click()
    await expect(page.getByTestId('messages-tab-dm-unread')).toHaveCount(0)
    await expect(page.getByTestId('dm-requests-entry')).toBeVisible()
    await expect(page.getByTestId('dm-requests-count')).toHaveText('1 条请求')

    await page.getByTestId('dm-requests-entry').click()
    await expect(page).toHaveURL(/\/messages\?tab=dm&box=requests/)
    const reqRowA = page.getByTestId('dm-conversation-row').filter({ hasText: '私信甲' })
    await expect(reqRowA).toBeVisible()
    await expect(reqRowA).toContainText('你好，周末想约在江边喝手冲咖啡')
    await shot(page, testInfo, 'v1.1-3-dm-requests-box')

    // 忽略该请求 → 请求列表空态、入口计数消失
    await reqRowA.getByTestId('dm-row-ignore').click()
    await expect(page.getByTestId('dm-requests-empty')).toBeVisible()
    await expect
      .poll(async () => /"ignoredByRecipientAt":"/.test((await readLocalStorage(page))['gs.dm'] ?? ''))
      .toBe(true)
    await page.getByTestId('dm-requests-back').click()
    await expect(page.getByTestId('dm-requests-count')).toHaveCount(0)

    // 8) 切回账号 A：忽略对发送方完全静默，依然保持 dm-pending-locked
    await logoutFromMe(page)
    await loginFromWelcome(page, 'dm-a1@example.com', 'email')
    await page.goto(`/dm/peer/${userB.visitorId}`)
    await expect(page.getByTestId('dm-pending-locked')).toBeVisible()
    await expect(page.getByTestId('dm-input')).toHaveCount(0)

    await noOverflow(page)
    await assertPrivacy(page)
  })

  test('2. 请求回复升级：取消横幅 → 发送方亮红点并直达私信 → 互发超 200 字与 gs.dm 持久化', async ({
    page,
    context,
  }, testInfo) => {
    test.setTimeout(90_000)
    await context.grantPermissions([])

    // 1) 注册账号 B 与 A（绑定备用邮箱供切回）
    const userB = await registerPhoneUser(page, '13800138611', '回复乙', { backupEmail: 'dm-b2@example.com' })
    await logoutFromMe(page)

    await registerPhoneUser(page, '13800138612', '回复甲', { backupEmail: 'dm-a2@example.com' })

    // 2) A 给 B 发 1 条消息请求
    await page.goto(`/u/${userB.sliceId}`)
    await page.getByTestId('profile-dm-btn').click()
    await page.getByTestId('dm-input').fill('周六下午去安静的咖啡馆看书吗')
    await page.getByTestId('dm-send').click()
    await expect(page.getByTestId('dm-pending-locked')).toBeVisible()
    await page.getByTestId('dm-back').click()
    await logoutFromMe(page)

    // 3) B 进入请求对话页 → 展示 dm-request-banner → 回复 1 条 → 横幅消失并升级正常会话
    await loginFromWelcome(page, 'dm-b2@example.com', 'email')
    await expect(badge(page)).toHaveCount(0)
    await goMessages(page)
    await page.getByTestId('messages-tab-dm').click()
    await page.getByTestId('dm-requests-entry').click()
    const reqRow = page.getByTestId('dm-conversation-row').filter({ hasText: '回复甲' })
    await expect(reqRow).toBeVisible()
    await reqRow.getByTestId('dm-conversation-link').click()
    await expect(page).toHaveURL(/\/dm\/(?!peer\/).+/)

    const banner = page.getByTestId('dm-request-banner')
    await expect(banner).toBeVisible()
    await expect(banner.getByTestId('dm-request-ignore')).toBeVisible()
    await expect(banner.getByTestId('dm-request-delete')).toBeVisible()
    await expect(banner.getByTestId('dm-request-report')).toBeVisible()
    await expect(banner.getByTestId('dm-request-block')).toBeVisible()
    await shot(page, testInfo, 'v1.1-3-dm-request-banner')

    // 移动/桌面壳检查：手机端隐藏主导航，桌面端「消息」高亮
    if (wide(page)) {
      await expect(nav(page).getByRole('link', { name: /^消息/ })).toHaveAttribute('aria-current', 'page')
    } else if ((page.viewportSize()?.width ?? 0) < 768) {
      await expect(nav(page)).toHaveCount(0)
    }

    await page.getByTestId('dm-input').fill('好呀，我周六两点正好有空')
    await page.getByTestId('dm-send').click()
    await expect(page.getByTestId('dm-request-banner')).toHaveCount(0)
    await expect(page.getByTestId('dm-request-hint')).toHaveCount(0)
    // 升级后正常态不拦截链接
    await page.getByTestId('dm-input').fill('约在这家 https://example.com 门口碰头')
    await page.getByTestId('dm-send').click()
    await expect(page.getByTestId('dm-message')).toHaveCount(3)
    await page.getByTestId('dm-back').click()
    await logoutFromMe(page)

    // 4) 切回 A：主导航红点亮起（2 条未读），点「消息」缺省自动落地「私信」分段
    await loginFromWelcome(page, 'dm-a2@example.com', 'email')
    await expect(badge(page).first()).toBeVisible()
    await expect(badge(page).first()).toHaveAttribute('data-count', '2')

    await goMessages(page)
    await expect(page.getByTestId('messages-tab-dm')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('messages-tab-dm-unread')).toHaveAttribute('data-count', '2')
    const convRow = page.getByTestId('dm-conversation-row').filter({ hasText: '回复乙' })
    await expect(convRow).toBeVisible()
    await expect(convRow.getByTestId('dm-row-unread')).toHaveAttribute('data-count', '2')
    await expect(convRow.getByTestId('dm-pending-tag')).toHaveCount(0)
    await shot(page, testInfo, 'v1.1-3-dm-inbox-unread')

    // 进入对话页：未读清零、解除锁定，发送突破 200 字的消息（≤500 字）
    await convRow.getByTestId('dm-conversation-link').click()
    await expect(page.getByTestId('dm-room')).toBeVisible()
    await expect(page.getByTestId('dm-pending-locked')).toHaveCount(0)
    await expect(page.getByTestId('dm-request-hint')).toHaveCount(0)
    if (wide(page)) {
      await expect(badge(page)).toHaveCount(0)
    }

    const longReply = '周六下午两点我穿浅灰外套带一本书在门口长椅等你，'.padEnd(230, '聊')
    await page.getByTestId('dm-input').fill(longReply)
    await expect(page.getByTestId('dm-char-count')).toContainText('230 / 500')
    await page.getByTestId('dm-send').click()
    await expect(page.getByTestId('dm-message')).toHaveCount(4)
    await expect(page.getByTestId('dm-message').nth(3)).toContainText(longReply)
    await shot(page, testInfo, 'v1.1-3-dm-normal-room')

    // 5) 刷新页面后 4 条消息（含突破 200 字消息）仍完整保留 gs.dm 持久化
    await waitForDmPersisted(page, longReply)
    await page.reload()
    await expect(page.getByTestId('dm-room')).toBeVisible()
    await expect(page.getByTestId('dm-message')).toHaveCount(4)
    await expect(page.getByTestId('dm-message').nth(3)).toContainText(longReply)
    await expect(badge(page)).toHaveCount(0)

    await noOverflow(page)
    await assertPrivacy(page)
  })

  test('3. 互关直聊、取关不回退、单向删除后对方再发可恢复新消息、举报 dm_message 与菜单拉黑双向清空', async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000)
    await context.grantPermissions([])

    // 1) A 与 B 建立互关（各绑备用邮箱 + 设密码支持同分钟两次重登）
    const userA = await registerPhoneUser(page, '13800138621', '互关甲', {
      backupEmail: 'dm-a3@example.com',
      withPassword: true,
    })
    await logoutFromMe(page)

    const userB = await registerPhoneUser(page, '13800138622', '互关乙', {
      backupEmail: 'dm-b3@example.com',
      withPassword: true,
    })

    await page.goto(`/u/${userA.sliceId}`)
    await page.getByTestId('profile-follow-btn').click()
    await expect(page.getByTestId('profile-follow-btn')).toHaveText('已关注')
    await logoutFromMe(page)

    await loginWithPassword(page, userA.sliceId)
    // 仅清掉密码设置/登录产生的系统安全通知，保留 B 的关注通知未读以供步骤 4 校验总未读=2
    await storeCall(page, 'markNotificationsRead', userA.visitorId, 'system')
    await page.goto(`/u/${userB.sliceId}`)
    await page.getByTestId('profile-follow-btn').click()
    await expect(page.getByTestId('profile-follow-btn')).toHaveText('互相关注')

    // 2) 互关直接正常私信（无请求提示，连发多条且可带链接）
    await page.getByTestId('profile-dm-btn').click()
    await expect(page).toHaveURL(new RegExp(`/dm/peer/${userB.visitorId}$`))
    await expect(page.getByTestId('dm-request-hint')).toHaveCount(0)
    await expect(page.getByTestId('mutual-badge')).toBeVisible()

    await page.getByTestId('dm-input').fill('互关直发第一句')
    await page.getByTestId('dm-send').click()
    await page.getByTestId('dm-input').fill('互关直发第二句 https://example.com')
    await page.getByTestId('dm-send').click()
    await expect(page.getByTestId('dm-message')).toHaveCount(2)
    await expect(page.getByTestId('dm-pending-locked')).toHaveCount(0)

    // 3) 取关不回退：A 取关 B 后再进入对话仍保持 normal
    await waitForDmPersisted(page, '互关直发第二句')
    await page.getByTestId('dm-peer-link').click()
    await expect(page).toHaveURL(new RegExp(`/u/${userB.sliceId}$`))
    await page.getByTestId('profile-follow-btn').click()
    await expect(page.getByTestId('profile-follow-btn')).toHaveText('回关')
    await page.getByTestId('profile-dm-btn').click()
    await expect(page.getByTestId('dm-request-hint')).toHaveCount(0)
    await page.getByTestId('dm-input').fill('取关后仍可继续发')
    await page.getByTestId('dm-send').click()
    await expect(page.getByTestId('dm-message')).toHaveCount(3)

    // 4) A 在对话菜单单向删除会话 → 列表清空，切到 B 仍完整保留并能举报 dm_message
    await page.getByTestId('dm-more').click()
    const sheet = page.getByTestId('safety-sheet')
    await expect(sheet).toBeVisible()
    await sheet.getByTestId('safety-delete-conversation').click()
    await sheet.getByTestId('safety-delete-confirm').click()
    await expect(page).toHaveURL(/\/messages\?tab=dm$/)
    await expect(page.getByTestId('dm-inbox-empty')).toBeVisible()
    await logoutFromMe(page)

    await loginFromWelcome(page, 'dm-b3@example.com', 'email')
    await goMessages(page)
    await page.getByTestId('messages-tab-dm').click()
    const bRowA = page.getByTestId('dm-conversation-row').filter({ hasText: '互关甲' })
    await expect(bRowA).toBeVisible()
    await bRowA.getByTestId('dm-conversation-link').click()
    await expect(page.getByTestId('dm-message')).toHaveCount(3)

    // 举报对方消息 (dm_message)
    await page.getByTestId('dm-more').click()
    await expect(sheet).toBeVisible()
    await sheet.getByTestId('safety-report').click()
    await sheet.getByTestId('safety-reason').first().click()
    await expect(toasts(page).filter({ hasText: '已收到举报' })).toBeVisible()
    await expect(sheet).toHaveCount(0)

    // B 再发一条新消息 → 切回 A 后会话恢复且只显示这条新消息
    await page.getByTestId('dm-input').fill('单向删除后再发的新消息')
    await page.getByTestId('dm-send').click()
    await expect(page.getByTestId('dm-message')).toHaveCount(4)
    await page.getByTestId('dm-back').click()
    await logoutFromMe(page)

    await loginFromWelcome(page, 'dm-a3@example.com', 'email')
    // 1 条新私信 + 1 条此前的关注通知，主导航总未读为 2；进「消息」默认直达私信且私信未读为 1
    await expect(badge(page).first()).toHaveAttribute('data-count', '2')
    await goMessages(page)
    await expect(page.getByTestId('messages-tab-dm')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('messages-tab-dm-unread')).toHaveAttribute('data-count', '1')
    const aRowB = page.getByTestId('dm-conversation-row').filter({ hasText: '互关乙' })
    await expect(aRowB).toBeVisible()
    await expect(aRowB.getByTestId('dm-row-unread')).toHaveAttribute('data-count', '1')
    await aRowB.getByTestId('dm-conversation-link').click()
    await expect(page.getByTestId('dm-message')).toHaveCount(1)
    await expect(page.getByTestId('dm-message').first()).toContainText('单向删除后再发的新消息')

    // 5) A 从菜单拉黑 B → 双方私信立即双向清空
    await page.getByTestId('dm-more').click()
    await expect(sheet).toBeVisible()
    await sheet.getByTestId('safety-block').click()
    await expect(sheet.getByTestId('safety-block-effects')).toContainText('你们之间的私信记录会立即清除')
    await sheet.getByTestId('safety-block-confirm').click()
    await expect(page).toHaveURL(/\/messages\?tab=dm$/)
    await expect(page.getByTestId('dm-inbox-empty')).toBeVisible()
    await logoutFromMe(page)

    await loginWithPassword(page, userB.sliceId)
    await goMessages(page)
    await page.getByTestId('messages-tab-dm').click()
    await expect(page.getByTestId('dm-inbox-empty')).toBeVisible()
    await spaGo(page, `/dm/peer/${userA.visitorId}`)
    await expect(page.getByTestId('dm-missing')).toBeVisible()
    await expect(page.getByTestId('dm-missing')).not.toContainText('拉黑')

    await noOverflow(page)
    await assertPrivacy(page)
  })

  test('4. 消息请求横幅「拉黑」(dm-request-block) 后双方私信立即双向清空', async ({ page, context }) => {
    test.setTimeout(90_000)
    await context.grantPermissions([])

    const userB = await registerPhoneUser(page, '13800138631', '横幅乙', { backupEmail: 'dm-b4@example.com' })
    await logoutFromMe(page)

    await registerPhoneUser(page, '13800138632', '横幅甲', { backupEmail: 'dm-a4@example.com' })
    await page.goto(`/u/${userB.sliceId}`)
    await page.getByTestId('profile-dm-btn').click()
    await page.getByTestId('dm-input').fill('陌生人打扰消息')
    await page.getByTestId('dm-send').click()
    await expect(page.getByTestId('dm-pending-locked')).toBeVisible()
    await page.getByTestId('dm-back').click()
    await logoutFromMe(page)

    // B 进请求详情页直接点 dm-request-block 拉黑
    await loginFromWelcome(page, 'dm-b4@example.com', 'email')
    await goMessages(page)
    await page.getByTestId('messages-tab-dm').click()
    await page.getByTestId('dm-requests-entry').click()
    await page.getByTestId('dm-conversation-row').filter({ hasText: '横幅甲' }).getByTestId('dm-conversation-link').click()
    await expect(page.getByTestId('dm-request-banner')).toBeVisible()

    await page.getByTestId('dm-request-block').click()
    const sheet = page.getByTestId('safety-sheet')
    await expect(sheet).toHaveAttribute('data-view', 'block')
    await sheet.getByTestId('safety-block-confirm').click()
    await expect(page).toHaveURL(/\/messages\?tab=dm$/)
    await expect(page.getByTestId('dm-inbox-empty')).toBeVisible()
    await expect(page.getByTestId('dm-requests-count')).toHaveCount(0)
    await logoutFromMe(page)

    // A 侧也立即双向清空，进入原对方私信地址呈中性不可见态
    await loginFromWelcome(page, 'dm-a4@example.com', 'email')
    await goMessages(page)
    await page.getByTestId('messages-tab-dm').click()
    await expect(page.getByTestId('dm-inbox-empty')).toBeVisible()
    await spaGo(page, `/dm/peer/${userB.visitorId}`)
    await expect(page.getByTestId('dm-missing')).toBeVisible()
    await expect(page.getByTestId('dm-missing')).not.toContainText('拉黑')
    await expect(page.getByTestId('dm-missing')).toContainText('暂时看不到这段私信')

    await assertPrivacy(page)
  })
})
