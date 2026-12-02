/**
 * V1.1-1 个人主页与关注 / 粉丝 / 互关 E2E（DATA.md §33）：
 * 1. 广场三流（发现 / 同城 / 关注）+ 演示作者主页（简介/计数/关注/详情与评论作者入口）+ 刷新保留关注流
 * 2. 双正式账号闭环：A 设简介并发表真实帖子 → B 访小写 `/u/:sliceId` 自动规范化并关注 → A 在「我的 → 粉丝」回关成立互关 1/1/1
 * 3. 双层标识「搭子 + 互关」并排分层展示 + 主页「更多」拉黑双向清零（中性不可见态不含「拉黑」字样）+ 隐私与零溢出
 * mobile（375×812 WebKit）与 desktop（1280×800 Chromium）各跑一遍；零 console error 自动断言。
 */
import type { Locator, Page } from '@playwright/test'

import { assertPrivacy, confirmAndEnter, enter, enterAsRegistered, expect, openEmitSignal, shot, test, toasts } from './helpers'
import { cards, noOverflow, openPlaza, publish } from './plaza-helpers'

const nav = (page: Page) => page.getByRole('navigation', { name: '主导航' })

async function goNearby(page: Page): Promise<void> {
  await nav(page).getByRole('link', { name: '附近', exact: true }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
}

async function goMessages(page: Page): Promise<void> {
  await nav(page).getByRole('link', { name: /^消息/ }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: '消息' })).toBeVisible()
}

async function goMe(page: Page): Promise<void> {
  await nav(page).getByRole('link', { name: '我的', exact: true }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
}

/** V1.1-6b：搭子名单搬到 /me/footprint/buddies（「我的」组局足迹 → 搭子） */
async function goBuddies(page: Page): Promise<void> {
  await page.getByTestId('footprint-buddies-link').click()
  await expect(page.getByTestId('footprint-buddies-page')).toBeVisible()
}

async function sendAndFillAuthCode(drawer: Locator): Promise<void> {
  await drawer.getByTestId('auth-send-code').click()
  await expect(drawer.getByTestId('auth-demo-code')).toBeVisible()
  await drawer.getByTestId('auth-fill-demo-code').click()
}

async function upgradeWithPhone(page: Page, phone: string): Promise<string> {
  await page.getByTestId('me-upgrade-trigger').click()
  const drawer = page.getByTestId('auth-drawer')
  await expect(drawer).toBeVisible()
  await drawer.getByTestId('auth-identifier-input').fill(phone)
  await sendAndFillAuthCode(drawer)
  await drawer.getByTestId('auth-submit-button').click()
  await expect(drawer).toHaveCount(0)

  const sliceEl = page.getByTestId('me-slice-id')
  await expect(sliceEl).toBeVisible()
  const text = (await sliceEl.innerText()).trim()
  const match = text.match(/((?:XL|GS)\d{8})$/)
  expect(match, `未展示合法引力号：${text}`).not.toBeNull()
  return match![1]!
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

async function logoutFromMe(page: Page): Promise<void> {
  await goMe(page)
  await page.getByTestId('me-settings-gear').click()
  await expect(page.getByTestId('settings-page')).toBeVisible()
  await page.getByTestId('security-logout-button').click()
  await expect(page.getByTestId('welcome-login-trigger')).toBeVisible()
}

/** V1.1-6b：编辑资料在主页就地打开；保存后回「我的」 */
async function editProfile(page: Page, opts: { name?: string; bio?: string }): Promise<void> {
  await page.getByTestId('me-open-profile').click()
  await expect(page.getByTestId('user-profile')).toBeVisible()
  await page.getByTestId('profile-edit-btn').click()
  const sheet = page.getByTestId('profile-edit-sheet')
  await expect(sheet).toBeVisible()
  if (opts.name !== undefined) {
    await sheet.getByTestId('profile-name-input').fill(opts.name)
  }
  if (opts.bio !== undefined) {
    await sheet.getByTestId('profile-bio-input').fill(opts.bio)
  }
  await sheet.getByTestId('profile-save-button').click()
  await expect(sheet).toHaveCount(0)
  await goMe(page)
}

async function emitCoffeeSignal(page: Page, note: string, label: string, need = 1): Promise<void> {
  await openEmitSignal(page)
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('list', { name: '话题' }).getByRole('button', { name: /^咖啡/ }).click()
  await dialog.getByRole('textbox', { name: /^说一句/ }).fill(note)
  await dialog.getByRole('textbox', { name: /^约在哪/ }).fill(label)
  await dialog.getByRole('button', { name: '下一步' }).click()
  for (let i = 1; i < need; i += 1) {
    await dialog.getByRole('button', { name: '多一人' }).click()
  }
  await dialog.getByRole('button', { name: '发出信号' }).click()
  await expect(dialog).toHaveCount(0)
}

test.describe('V1.1-1 个人主页与关注 / 粉丝 / 互关', () => {
  test('1. 广场三流（发现/同城/关注）+ 演示作者主页（简介/计数/关注/评论作者）+ 刷新保留关注流', async ({ page, context }, testInfo) => {
    await context.grantPermissions([])
    await enterAsRegistered(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await openPlaza(page)

    // 1) 广场顶部「发现 / 同城 / 关注」默认选中「同城」并绑定 tabpanel
    const feedTabs = page.getByTestId('plaza-feed-tabs')
    await expect(feedTabs).toBeVisible()
    await expect(page.getByTestId('plaza-tab-local')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('plaza-tab-local')).toHaveAttribute('aria-controls', 'plaza-feed-panel')
    await expect(page.locator('#plaza-feed-panel')).toHaveAttribute('role', 'tabpanel')
    await expect(page.getByTestId('plaza-city')).toBeVisible()

    // 切至「发现」：隐藏城市筛选并聚合跨城内容
    await page.getByTestId('plaza-tab-discover').click()
    await expect(page.getByTestId('plaza-tab-discover')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('plaza-city')).toHaveCount(0)
    await expect(cards(page).first()).toBeVisible()

    // 切至「关注」空态 → 点「去发现看看」切回「发现」
    await page.getByTestId('plaza-tab-following').click()
    await expect(page.getByTestId('plaza-following-empty')).toBeVisible()
    await page.getByTestId('plaza-go-discover').click()
    await expect(page.getByTestId('plaza-tab-discover')).toHaveAttribute('aria-selected', 'true')
    await expect(cards(page).first()).toBeVisible()

    // 2) 切回同城并打开第一篇带评论的演示帖（下班后的咖啡店 → 作者 demo-pv-sh-0）
    await page.getByTestId('plaza-tab-local').click()
    await expect(page.getByTestId('plaza-tab-local')).toHaveAttribute('aria-selected', 'true')
    const targetCard = cards(page).filter({ hasText: '下班后的咖啡店' }).first()
    await expect(targetCard).toBeVisible()
    await targetCard.click()

    // 详情页：校验作者条、关注胶囊、评论区作者链接
    await expect(page.getByTestId('post-author-bar')).toBeVisible()
    await expect(page.getByTestId('post-author-follow')).toHaveText('关注')
    await expect(page.getByTestId('comment-author-link').first()).toBeVisible()

    // 点详情页头作者链接进入演示作者个人主页 /u/demo-pv-...
    await page.getByTestId('post-author-link').click()
    await expect(page).toHaveURL(/\/u\/demo-pv-/)
    await expect(page.getByTestId('user-profile')).toBeVisible()
    const authorName = (await page.getByTestId('profile-name').innerText()).trim()
    await expect(page.getByTestId('profile-guest-hint')).toContainText('演示体验账号')
    const bioText = (await page.getByTestId('profile-bio').innerText()).trim()
    expect(bioText.length).toBeGreaterThan(0)
    expect(bioText).not.toBe('还没有写简介')
    await expect(page.getByTestId('profile-count-following')).toContainText('0')
    await expect(page.getByTestId('profile-count-followers')).toContainText('0')
    await expect(page.getByTestId('profile-count-mutual')).toContainText('0')
    expect(Number(await page.getByTestId('profile-post-count').innerText())).toBeGreaterThanOrEqual(1)
    await expect(cards(page).first()).toBeVisible()

    // 关注演示作者
    await page.getByTestId('profile-follow-btn').click()
    await expect(page.getByTestId('profile-follow-btn')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('profile-follow-btn')).toHaveText('已关注')
    await expect(page.getByTestId('profile-count-followers')).toContainText('1')
    await shot(page, testInfo, 'v1.1-1-demo-profile-followed')

    // 返回详情页再返回广场，切「关注」Tab：立即可见该演示作者的帖子
    await page.getByTestId('profile-back').click()
    await expect(page.getByTestId('post-author-follow')).toHaveText('已关注')
    await page.getByTestId('post-back').click()
    await expect(page.getByRole('heading', { level: 1, name: '广场' })).toBeVisible()
    await page.getByTestId('plaza-tab-following').click()
    await expect(page.getByTestId('plaza-following-empty')).toHaveCount(0)
    await expect(cards(page).filter({ hasText: authorName }).first()).toBeVisible()
    await shot(page, testInfo, 'v1.1-1-plaza-following')

    // 刷新页面后「关注」流与关注状态仍然保留
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: '广场' })).toBeVisible()
    await page.getByTestId('plaza-tab-following').click()
    await expect(cards(page).filter({ hasText: authorName }).first()).toBeVisible()

    await noOverflow(page)
    await assertPrivacy(page)
  })

  test('2. 双正式账号闭环：A 设简介发帖 → B 小写引力号直达关注 → A 回关成立互关 1/1/1', async ({ page, context }, testInfo) => {
    test.setTimeout(60_000)
    await context.grantPermissions([])
    await enter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()

    // 1) 账号 A 升级拿 sliceIdA、设简介、验证本人主页空态与分享、发一篇真实帖子 → 登出
    await goMe(page)
    const sliceIdA = await upgradeWithPhone(page, '13800138901')
    await editProfile(page, { name: '账号甲', bio: '喜欢手冲和周末城市漫步' })
    await page.getByTestId('me-open-profile').click()
    await expect(page).toHaveURL(new RegExp(`/u/${sliceIdA}$`))
    await expect(page.getByTestId('profile-posts-empty')).toBeVisible()
    await expect(page.getByTestId('profile-post-count')).toHaveText('0')
    await page.getByTestId('profile-share-btn').click()
    await expect(toasts(page).first()).toBeVisible()

    await openPlaza(page)
    await publish(page, { text: '账号甲的真实咖啡切片' })
    await logoutFromMe(page)

    // 2) 新访客进入并升级为账号 B → 直接导航小写 /u/${sliceIdA.toLowerCase()}
    await confirmAndEnter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await goMe(page)
    const sliceIdB = await upgradeWithPhone(page, '13800138902')
    await editProfile(page, { name: '账号乙', bio: '羽毛球双打和夜跑' })

    await page.goto(`/u/${sliceIdA.toLowerCase()}`)
    await expect(page.getByTestId('user-profile')).toBeVisible()
    // 大小写不敏感自动规范化到大写 URL
    await expect(page).toHaveURL(new RegExp(`/u/${sliceIdA}$`))
    await expect(page.getByTestId('profile-slice-id')).toHaveText(`引力号：${sliceIdA}`)
    await page.getByTestId('profile-copy-slice-id').click()
    await expect(toasts(page).filter({ hasText: /引力号/ }).first()).toBeVisible()
    await expect(page.getByTestId('profile-bio')).toHaveText('喜欢手冲和周末城市漫步')
    await expect(page.getByTestId('profile-post-count')).toHaveText('1')
    await expect(cards(page).filter({ hasText: '账号甲的真实咖啡切片' })).toHaveCount(1)

    // B 关注 A → 变为已关注，A 粉丝数变 1
    await page.getByTestId('profile-follow-btn').click()
    await expect(page.getByTestId('profile-follow-btn')).toHaveText('已关注')
    await expect(page.getByTestId('profile-count-followers')).toContainText('1')
    await shot(page, testInfo, 'v1.1-1-b-followed-a')

    // B 去广场「关注」Tab 看到 A 的真实帖子 → 登出
    await openPlaza(page)
    await page.getByTestId('plaza-tab-following').click()
    await expect(cards(page).filter({ hasText: '账号甲的真实咖啡切片' })).toHaveCount(1)
    await logoutFromMe(page)

    // 3) 首屏重登账号 A → 回归校验 plazaSession 跨账号隔离（不残留 B 的「关注」Tab 或缓存列表）
    await loginFromWelcome(page, '13800138901')
    await openPlaza(page)
    await expect(page.getByTestId('plaza-tab-local')).toHaveAttribute('aria-selected', 'true')
    await page.getByTestId('plaza-tab-following').click()
    await expect(page.getByTestId('plaza-following-empty')).toBeVisible()
    await expect(cards(page)).toHaveCount(0)

    // 再去「我的」：粉丝数为 1 → 进 /me/follows?tab=followers 回关 → 1/1/1 与互关列表
    await goMe(page)
    await expect(page.getByTestId('me-count-following')).toContainText('0')
    await expect(page.getByTestId('me-count-followers')).toContainText('1')
    await expect(page.getByTestId('me-count-mutual')).toContainText('0')

    await page.getByTestId('me-count-followers').click()
    await expect(page).toHaveURL(/\/me\/follows\?tab=followers/)
    await expect(page.getByTestId('follows-page')).toBeVisible()
    await expect(page.getByTestId('follows-tabs')).toBeVisible()
    await expect(page.getByTestId('follows-tab-followers')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('follows-list')).toBeVisible()

    const rowB = page.getByTestId('follow-row').filter({ hasText: '账号乙' })
    await expect(rowB).toBeVisible()
    await expect(rowB.getByTestId('follow-row-action')).toHaveText('回关')
    await rowB.getByTestId('follow-row-action').click()
    await expect(rowB.getByTestId('follow-row-action')).toHaveText('互相关注')

    // 三个 Tab 计数同步变为 1 / 1 / 1；切到「互关」Tab 可见账号 B 并带 mutual-badge
    await expect(page.getByTestId('follows-tab-following')).toContainText('1')
    await expect(page.getByTestId('follows-tab-followers')).toContainText('1')
    await expect(page.getByTestId('follows-tab-mutual')).toContainText('1')

    await page.getByTestId('follows-tab-mutual').click()
    await expect(page).toHaveURL(/\/me\/follows\?tab=mutual/)
    const mutualRowB = page.getByTestId('follow-row').filter({ hasText: '账号乙' })
    await expect(mutualRowB).toBeVisible()
    await expect(mutualRowB.getByTestId('mutual-badge')).toBeVisible()
    await shot(page, testInfo, 'v1.1-1-a-mutual-list')

    // 点进 B 主页校验互关关系说明与返回
    await mutualRowB.getByTestId('follow-row-link').click()
    await expect(page).toHaveURL(new RegExp(`/u/${sliceIdB}$`))
    await expect(page.getByTestId('mutual-badge')).toBeVisible()
    await expect(page.getByTestId('profile-relation-note')).toHaveText('已在广场互关')
    await page.getByTestId('profile-back').click()
    await page.getByTestId('follows-back').click()
    await expect(page.getByTestId('me-count-following')).toContainText('1')
    await expect(page.getByTestId('me-count-followers')).toContainText('1')
    await expect(page.getByTestId('me-count-mutual')).toContainText('1')

    await noOverflow(page)
    await assertPrivacy(page)
  })

  test('3. 双层标识「搭子 + 互关」并排分层展示 + 主页拉黑双向清零与中性不可见', async ({ page, context }, testInfo) => {
    test.setTimeout(90_000)
    await context.grantPermissions([])
    await enter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()

    // 1) A 升级并绑定邮箱（供同一分钟内二次登录），改较长昵称，发一篇广场帖并发起咖啡信号（need=2），登出
    await goMe(page)
    const sliceIdA = await upgradeWithPhone(page, '13800138911')
    await bindEmail(page, 'buddy-a@example.com')
    await editProfile(page, { name: '长名字甲搭子测试' })
    await openPlaza(page)
    await publish(page, { text: '搭子互关几何校验贴' })
    await goNearby(page)
    await emitCoffeeSignal(page, '双人搭子互关信号', '静安寺星巴克', 2)
    await logoutFromMe(page)

    // 2) B 进入并升级 + 绑定邮箱 → 在附近找到 A 的信号点「想加入」→ 登出
    await confirmAndEnter(page)
    await goMe(page)
    const sliceIdB = await upgradeWithPhone(page, '13800138912')
    await bindEmail(page, 'buddy-b@example.com')
    await editProfile(page, { name: '乙搭子' })
    await goNearby(page)
    await page.getByRole('tab', { name: '咖啡' }).click()
    const signalCard = page.locator('#nearby-panel li article').filter({ hasText: '双人搭子互关信号' }).first()
    await expect(signalCard).toBeVisible()
    await signalCard.getByTestId('join-button').click()
    await expect(signalCard.getByTestId('my-response')).toHaveText('等对方同意')
    await logoutFromMe(page)

    // 3) A 首次用手机号登录 → 同意 B 的加入请求 → 进接头房间发一句 → 返回附近 → 登出
    await loginFromWelcome(page, '13800138911')
    const responderB = page.getByTestId('responder').filter({ hasText: '乙搭子' }).first()
    await expect(responderB).toBeVisible({ timeout: 10_000 })
    await responderB.getByRole('button', { name: '同意' }).click()
    const meetEntry = responderB.getByTestId('meet-entry')
    await expect(meetEntry).toBeVisible()
    await meetEntry.click()
    await expect(page).toHaveURL(/\/meet\/.+/)
    await page.getByTestId('meet-phrase').filter({ hasText: '我到了' }).click()
    await expect(page.getByTestId('meet-message').first()).toBeVisible()
    await page.getByRole('button', { name: '返回', exact: true }).click()
    await logoutFromMe(page)

    // 4) B 首次用手机号登录 → 进「消息」打开接头房间 → 发一句 → 点「下次还约」→ 返回消息 → 登出
    await loginFromWelcome(page, '13800138912')
    await goMessages(page)
    await page.getByTestId('messages-tab-rooms').click()
    const roomRowForB = page.getByTestId('meet-room-row').filter({ hasText: '甲搭子' }).first()
    await expect(roomRowForB).toBeVisible()
    await roomRowForB.click()
    await expect(page).toHaveURL(/\/meet\/.+/)
    await page.getByTestId('meet-phrase').filter({ hasText: '我到了' }).click()
    const buddyPromptB = page.getByTestId('buddy-prompt')
    await expect(buddyPromptB).toHaveAttribute('data-state', 'idle')
    await buddyPromptB.getByTestId('buddy-wish').click()
    await expect(buddyPromptB).toHaveAttribute('data-state', 'wished')
    await page.getByRole('button', { name: '返回', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: '消息' })).toBeVisible()
    await logoutFromMe(page)

    // 5) A 改用已绑定的邮箱登录 → 进「消息」打开接头房间 → 点「下次还约」成立搭子
    await loginFromWelcome(page, 'buddy-a@example.com', 'email')
    await goMessages(page)
    await page.getByTestId('messages-tab-rooms').click()
    const roomRowForA = page.getByTestId('meet-room-row').filter({ hasText: '乙搭子' }).first()
    await expect(roomRowForA).toBeVisible()
    await roomRowForA.click()
    const buddyPromptA = page.getByTestId('buddy-prompt')
    await expect(buddyPromptA).toBeVisible()
    await buddyPromptA.getByTestId('buddy-wish').click()
    await expect(buddyPromptA).toHaveAttribute('data-state', 'buddy')

    // 返回消息页 → 从「我的 → 搭子」点 buddy-profile-link 进入 B 主页并关注 B → 返回「我的」登出
    await page.getByRole('button', { name: '返回', exact: true }).click()
    await goMe(page)
    await goBuddies(page)
    const buddyRowA = page.getByTestId('buddy-row').filter({ hasText: '乙搭子' })
    await expect(buddyRowA).toBeVisible()
    await buddyRowA.getByTestId('buddy-profile-link').click()
    await expect(page).toHaveURL(new RegExp(`/u/${sliceIdB}$`))
    await expect(page.getByTestId('buddy-badge')).toBeVisible()
    await page.getByTestId('profile-follow-btn').click()
    await expect(page.getByTestId('profile-follow-btn')).toHaveText('已关注')
    await page.getByTestId('profile-back').click()
    await expect(page.getByTestId('footprint-buddies-page')).toBeVisible()
    await logoutFromMe(page)

    // 6) B 改用已绑定的邮箱登录 → 从「我的 → 粉丝」回关 A → 成立「搭子 + 互关」双层关系
    await loginFromWelcome(page, 'buddy-b@example.com', 'email')
    await goMe(page)
    await expect(page.getByTestId('me-count-followers')).toContainText('1')
    await page.getByTestId('me-count-followers').click()
    const followRowA = page.getByTestId('follow-row').filter({ hasText: '甲搭子' })
    await expect(followRowA).toBeVisible()
    await followRowA.getByTestId('follow-row-action').click()
    await expect(followRowA.getByTestId('follow-row-action')).toHaveText('互相关注')

    // 切「互关」Tab：follow-row 并排显示「搭子」与「互关」
    await page.getByTestId('follows-tab-mutual').click()
    const mutualRowA = page.getByTestId('follow-row').filter({ hasText: '甲搭子' })
    await expect(mutualRowA.getByTestId('buddy-badge')).toBeVisible()
    await expect(mutualRowA.getByTestId('mutual-badge')).toBeVisible()

    // 回归校验（Design P0）：广场「关注」流中同时带「搭子 + 互关」双徽章的 PostCard，徽章独立成行且不挤压代号、不碰撞同感热区
    await page.getByTestId('follows-back').click()
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
    await openPlaza(page)
    await page.getByTestId('plaza-tab-following').click()
    const dualPostCard = cards(page).filter({ hasText: '搭子互关几何校验贴' }).first()
    await expect(dualPostCard).toBeVisible()
    await expect(dualPostCard.getByTestId('buddy-badge')).toBeVisible()
    await expect(dualPostCard.getByTestId('mutual-badge')).toBeVisible()
    const dualCardWrap = dualPostCard.locator('xpath=..')
    const likeBtn = dualCardWrap.getByTestId('post-card-like')
    const [buddyBox, mutualBox, authorBox, likeBox, heartBox, cardBox] = await Promise.all([
      dualPostCard.getByTestId('buddy-badge').boundingBox(),
      dualPostCard.getByTestId('mutual-badge').boundingBox(),
      dualPostCard.locator('span.truncate').filter({ hasText: '长名字甲搭子测试' }).first().boundingBox(),
      likeBtn.boundingBox(),
      likeBtn.locator('svg').boundingBox(),
      dualPostCard.boundingBox(),
    ])
    expect(buddyBox).not.toBeNull()
    expect(mutualBox).not.toBeNull()
    expect(authorBox).not.toBeNull()
    expect(likeBox).not.toBeNull()
    expect(heartBox).not.toBeNull()
    expect(cardBox).not.toBeNull()
    expect(authorBox!.width).toBeGreaterThan(0)
    expect(authorBox!.x + authorBox!.width).toBeLessThanOrEqual(heartBox!.x)
    expect(buddyBox!.y + buddyBox!.height).toBeLessThanOrEqual(authorBox!.y + 1)
    expect(mutualBox!.y + mutualBox!.height).toBeLessThanOrEqual(authorBox!.y + 1)
    expect(mutualBox!.x + mutualBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width + 1)
    for (const b of [buddyBox!, mutualBox!]) {
      const overlapsLike =
        b.x < likeBox!.x + likeBox!.width - 1 &&
        b.x + b.width > likeBox!.x + 1 &&
        b.y < likeBox!.y + likeBox!.height - 1 &&
        b.y + b.height > likeBox!.y + 1
      expect(overlapsLike, '徽章与点赞热区发生碰撞').toBe(false)
    }
    await noOverflow(page)
    await shot(page, testInfo, 'v1.1-1-postcard-dual-badges')

    // 返回「我的 → 组局足迹 → 搭子」：搭子行直接显示「互关」标识，且三项计数均为 1
    await goMe(page)
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
    await expect(page.getByTestId('me-count-following')).toContainText('1')
    await expect(page.getByTestId('me-count-followers')).toContainText('1')
    await expect(page.getByTestId('me-count-mutual')).toContainText('1')
    await goBuddies(page)
    const buddyRowB = page.getByTestId('buddy-row').filter({ hasText: '甲搭子' })
    await expect(buddyRowB).toBeVisible()
    await expect(buddyRowB.getByTestId('mutual-badge')).toBeVisible()
    await shot(page, testInfo, 'v1.1-1-buddy-and-mutual-me')

    // 点 buddy-profile-link 进入 A 主页：同时并排显示 buddy-badge + mutual-badge 与双层说明
    await buddyRowB.getByTestId('buddy-profile-link').click()
    await expect(page).toHaveURL(new RegExp(`/u/${sliceIdA}$`))
    const userCard = page.getByRole('region', { name: '用户资料' })
    await expect(userCard.getByTestId('buddy-badge')).toBeVisible()
    await expect(userCard.getByTestId('mutual-badge')).toBeVisible()
    await expect(page.getByTestId('profile-relation-note')).toHaveText('你们已在广场互关 · 也是线下认证过的搭子')
    await shot(page, testInfo, 'v1.1-1-buddy-and-mutual-profile')

    // 7) 在对方主页右上角打开 SafetyDrawer 拉黑对方 → 立即呈现中性不可见态（绝不含「拉黑」）
    await page.getByTestId('profile-more').click()
    const safety = page.getByTestId('safety-sheet')
    await expect(safety).toBeVisible()
    await safety.getByTestId('safety-block').click()
    await expect(safety.getByTestId('safety-block-confirm')).toBeVisible()
    await safety.getByTestId('safety-block-confirm').click()
    await expect(safety).toHaveCount(0)

    const missing = page.getByTestId('profile-missing')
    await expect(missing).toBeVisible()
    await expect(missing).toContainText('暂时看不到这个主页')
    await expect(missing).not.toContainText('拉黑')
    await shot(page, testInfo, 'v1.1-1-blocked-profile-missing')

    // 返回「我的」验证搭子消失且关注/粉丝/互关三项计数全部归零
    await page.getByTestId('profile-back').click()
    await expect(page.getByTestId('footprint-buddies-page')).toBeVisible()
    await expect(page.getByTestId('buddies-empty')).toBeVisible()
    await expect(page.getByTestId('buddy-row')).toHaveCount(0)
    await goMe(page)
    await expect(page.getByTestId('me-count-following')).toContainText('0')
    await expect(page.getByTestId('me-count-followers')).toContainText('0')
    await expect(page.getByTestId('me-count-mutual')).toContainText('0')

    // 点「我的 → 关注」列表也为空态，再返回「我的」去广场
    await page.getByTestId('me-count-following').click()
    await expect(page.getByTestId('follows-empty')).toBeVisible()
    await page.getByTestId('follows-back').click()
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()

    // 去广场验证拉黑后「关注」流空态与「同城」流也均不可见对方帖子，确认无横向溢出与隐私红线
    await nav(page).getByRole('link', { name: '广场', exact: true }).first().click()
    await expect(page.getByRole('heading', { level: 1, name: '广场' })).toBeVisible()
    await expect(page.getByTestId('plaza-following-empty')).toBeVisible()
    await page.getByTestId('plaza-tab-local').click()
    await expect(cards(page).first()).toBeVisible()
    await expect(cards(page).filter({ hasText: '搭子互关几何校验贴' })).toHaveCount(0)
    await noOverflow(page)
    await assertPrivacy(page)
  })
})
