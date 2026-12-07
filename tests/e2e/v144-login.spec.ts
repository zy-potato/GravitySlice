/**
 * V1.4-4 登录页全屏重设计（F3 · 方案 A 轨道刻度）与 code-v1.4-3 L-2 回归 E2E：
 * 1. 手机（375×812）与电脑（1280×800）双布局渲染、浅深色截图、零横向溢出、电脑左栏仅静态「示例」无精确坐标/无真实用户
 * 2. 手机号 / 邮箱 / 密码全屏步进、顶栏返回、手机/邮箱快速切换、输入属性（tel/email/one-time-code/≥16px）与 18 岁门槛
 * 3. `/login?from=/plaza` 回跳原页、开放重定向拦截（`?from=//evil.example` → `/`）、正式账号直达 `/login` 自动回跳 `/`
 * 4. 游客从站内（私信 / 设置 / 我的）进 `/login` 点返回无写入、登录后回跳原页
 * 5. code-v1.4-3 L-2：`/messages?tab=dm` 顶部再点「消息」Tab 同步重拉私信会话列表
 */
import { ageCheckbox, assertPrivacy, enter, enterAsRegistered, expect, shot, storeCall, test, uniquePhone, wide } from './helpers'
import { noOverflow } from './plaza-helpers'

test.describe('V1.4-4 /login 全屏登录页（方案 A · 轨道刻度）', () => {
  test('1. 双端全屏布局、浅深色无溢出、主按钮是登录而非游客、零坐标零真用户', async ({ page, context }, testInfo) => {
    await context.grantPermissions([])
    await page.goto('/login')

    const login = page.getByTestId('login-page')
    await expect(login).toBeVisible()
    await expect(login).toHaveAttribute('data-context', 'welcome')
    await expect(login).toHaveAttribute('data-step', 'entry')
    await expect(page.getByRole('navigation')).toHaveCount(0)

    // 主按钮是手机号登录/注册，次按钮是邮箱，文字链是密码登录，页底次级文字链才是「先逛逛」
    const phoneBtn = login.getByTestId('login-entry-phone')
    const emailBtn = login.getByTestId('login-entry-email')
    const pwdBtn = login.getByTestId('login-entry-password')
    const guestBtn = login.getByTestId('login-guest-enter')
    await expect(phoneBtn).toHaveText('手机号登录 / 注册')
    await expect(emailBtn).toHaveText('邮箱登录 / 注册')
    await expect(pwdBtn).toHaveText('密码登录')
    await expect(guestBtn).toHaveText('先逛逛')

    // 等待入场 state-in（200ms scale 0.96→1）收敛后再测触控热区 ≥ 44px
    await page.waitForTimeout(260)
    for (const loc of [phoneBtn, emailBtn, pwdBtn, guestBtn]) {
      const box = await loc.boundingBox()
      expect(box && box.height >= 44, '按钮高度应 ≥ 44px').toBe(true)
    }

    if (wide(page)) {
      // 电脑端左栏品牌叙事：展示「示例」聚合切片卡，无坐标、无真实用户
      const intro = page.getByRole('region', { name: '引力切片简介' })
      await expect(intro).toBeVisible()
      await expect(intro.getByText('附近此刻切片示例')).toBeVisible()
      await expect(intro.getByText('示例', { exact: true })).toHaveCount(3)
      await expect(intro.getByText('绝不暴露精确坐标')).toBeVisible()
    } else {
      // 手机端展示 7 切片横带，不展示电脑左栏
      await expect(page.getByRole('list', { name: '七种同城切片' }).locator('li')).toHaveCount(7)
    }

    await noOverflow(page)
    await shot(page, testInfo, 'v1.4-4-login-light')

    // 深色主题同样清晰无溢出
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.waitForTimeout(220)
    await noOverflow(page)
    await shot(page, testInfo, 'v1.4-4-login-dark')
    await assertPrivacy(page)
  })

  test('2. 手机号 / 邮箱 / 密码全屏步进、返回、快速切换与输入属性审计', async ({ page, context }, testInfo) => {
    await context.grantPermissions([])
    await page.goto('/login')
    const login = page.getByTestId('login-page')
    await expect(login).toBeVisible()

    // 1) 进入手机号步进态
    await login.getByTestId('login-entry-phone').click()
    await expect(login).toHaveAttribute('data-step', 'phone')
    const phoneInput = login.getByTestId('auth-identifier-input')
    const codeInput = login.getByTestId('auth-code-input')
    await expect(phoneInput).toHaveAttribute('type', 'tel')
    await expect(phoneInput).toHaveAttribute('autocomplete', 'tel')
    await expect(codeInput).toHaveAttribute('autocomplete', 'one-time-code')
    await expect(codeInput).toHaveAttribute('inputmode', 'numeric')
    // 字号 ≥ 16px（DESIGN §2 守住 17px 防 iOS 缩放）
    const fontSize = await phoneInput.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
    expect(fontSize).toBeGreaterThanOrEqual(16)
    await shot(page, testInfo, 'v1.4-4-login-phone-step')

    // 2) 右上角快速切到邮箱
    await login.getByTestId('login-switch-provider').click()
    await expect(login).toHaveAttribute('data-step', 'email')
    await expect(login.getByTestId('auth-identifier-input')).toHaveAttribute('type', 'email')
    await expect(login.getByTestId('auth-identifier-input')).toHaveAttribute('autocomplete', 'email')

    // 3) 点返回回到入口页，再进密码登录
    await login.getByTestId('login-step-back').click()
    await expect(login).toHaveAttribute('data-step', 'entry')
    await login.getByTestId('login-entry-password').click()
    await expect(login).toHaveAttribute('data-step', 'password')
    await expect(login.getByTestId('auth-password-slice-id')).toBeVisible()
    await expect(login.getByTestId('auth-password-input')).toHaveAttribute('autocomplete', 'current-password')

    // 4) 未勾选 18 岁注册新手机号被拦，勾选后登录成功进入附近页
    await login.getByTestId('auth-switch-code').click()
    await expect(login).toHaveAttribute('data-step', 'phone')
    await login.getByTestId('auth-identifier-input').fill(uniquePhone())
    await login.getByTestId('auth-send-code').click()
    await expect(login.getByTestId('auth-demo-code')).toBeVisible()
    await login.getByTestId('auth-fill-demo-code').click()
    await login.getByTestId('auth-submit-button').click()
    await expect(login.getByRole('alert')).toContainText('18 岁')

    await login.getByTestId('auth-age-checkbox').check()
    await login.getByTestId('auth-submit-button').click()
    await expect(login).toHaveCount(0, { timeout: 10_000 })
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await noOverflow(page)
    await assertPrivacy(page)
  })

  test('3. 回跳原页、开放重定向防御与已登录直达 /login 自动重定向', async ({ page, context }) => {
    await context.grantPermissions([])

    // 1) 带合法 ?from=/plaza 访问 /login，登录后直达广场
    await page.goto('/login?from=%2Fplaza')
    const login = page.getByTestId('login-page')
    await expect(login).toBeVisible()
    await ageCheckbox(page).check()
    await login.getByTestId('login-entry-phone').click()
    await login.getByTestId('auth-identifier-input').fill(uniquePhone())
    await login.getByTestId('auth-send-code').click()
    await login.getByTestId('auth-fill-demo-code').click()
    await login.getByTestId('auth-submit-button').click()
    await expect(page).toHaveURL(/\/plaza$/)
    await expect(page.getByRole('heading', { level: 1, name: '广场' })).toBeVisible()

    // 2) 已登录正式账号再访问 /login?from=//evil.example 与 /LOGIN：均拦截并回跳 /，绝不白屏
    await page.goto('/login?from=%2F%2Fevil.example%2Fphish')
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByTestId('login-page')).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()

    await page.goto('/LOGIN')
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  })

  test('4. 游客从站内点「登录已有账号」跳 /login，点返回回到原页；完成登录回跳原页', async ({ page, context }) => {
    await context.grantPermissions([])
    await enter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()

    await page.goto('/messages?tab=dm')
    await expect(page.getByTestId('dm-guest-login')).toBeVisible()
    await page.getByTestId('dm-guest-login').click()

    await expect(page).toHaveURL(/\/login\?from=/)
    const login = page.getByTestId('login-page')
    await expect(login).toHaveAttribute('data-context', 'guest')
    await expect(login.getByTestId('login-guest-enter')).toHaveCount(0)

    // 返回原页不写任何数据
    await login.getByTestId('login-back-button').click()
    await expect(page).toHaveURL(/\/messages\?tab=dm/)
    await expect(page.getByTestId('dm-guest-card')).toBeVisible()

    // 再次进入并完成登录 → 回跳 /messages?tab=dm 且已展示正式私信面板
    await page.getByTestId('dm-guest-login').click()
    await login.getByTestId('login-entry-phone').click()
    await login.getByTestId('auth-identifier-input').fill(uniquePhone())
    await login.getByTestId('auth-send-code').click()
    await login.getByTestId('auth-fill-demo-code').click()
    await login.getByTestId('auth-submit-button').click()
    await expect(page).toHaveURL(/\/messages\?tab=dm/)
    await expect(page.getByTestId('dm-guest-card')).toHaveCount(0)
    await expect(page.getByTestId('dm-panel')).toBeVisible()
  })

  test('5. code-v1.4-3 L-2：/messages?tab=dm 顶部再点「消息」Tab 同步重拉私信会话列表', async ({ page, context }) => {
    await context.grantPermissions([])
    await enterAsRegistered(page)
    const meId = await page.evaluate(() => localStorage.getItem('gs.visitorId') ?? '')
    expect(meId).toBeTruthy()

    await page.goto('/messages?tab=dm')
    await expect(page.getByTestId('dm-panel')).toBeVisible()
    // 初始暂无私信会话
    await expect(page.getByTestId('dm-conversation-row')).toHaveCount(0)

    // 后台注入一名互关用户向我发送一条私信（模拟远端新消息到来且未经过列表重新挂载）
    const peerId = 'v144-dm-reselect-peer'
    await storeCall(page, 'seed', {
      visitors: [{ id: peerId, name: '再点刷新搭子', avatarSeed: 'reselect1' }],
    })
    await storeCall(page, 'followUser', meId, peerId)
    await storeCall(page, 'followUser', peerId, meId)
    await storeCall(page, 'sendDirectMessage', peerId, meId, '顶部再点消息即可刷出')

    // 仍在顶部，再点当前「消息」主导航 Tab → 触发 useTabReselect('messages') 刷新 DmListPanel
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: /^消息/ }).first().click()
    await expect(page.getByTestId('dm-conversation-row').filter({ hasText: '再点刷新搭子' })).toBeVisible({ timeout: 8_000 })
    await expect(page.getByTestId('dm-conversation-row').filter({ hasText: '顶部再点消息即可刷出' })).toBeVisible()
    await assertPrivacy(page)
  })
})
