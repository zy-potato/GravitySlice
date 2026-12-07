/**
 * V1.4-5 取消游客访问（F2 + D1–D3）核心 E2E（docs/data/v1.4-5-no-guest.md）：
 * 1. 全局路由守卫：未登录访问受保护路由一律跳转 /login?from=...，登录页彻底移除「先逛逛」，白名单 /legal/* /appeal 直达；
 * 2. D1 单帖只读分享落地：未登录访问 /plaza/:postId 渲染 PublicPostPreviewPage（图文 + 纯文本作者昵称，无导航/无评论/无互动/不可进主页），
 *    点「登录查看更多」跳 /login?from=/plaza/:postId，登录后自动回跳完整 PostDetailPage；缺失帖展示空态；
 * 3. D2 存量游客检测与并入：本设备残留未注册游客时自动落 /login 展示并入提示与默认勾选，登录/注册后无损并入进入主壳；
 * 4. D3 本机演示账号一键登录（带「演示」标识、校验 18 岁门槛）→ 拥有正式引力号，可用第 7 切片「其他」发信号。
 * mobile（375×812 WebKit）与 desktop（1280×800 Chromium）各跑一遍；零 console error；隐私守卫。
 */
import {
  ageCheckbox,
  assertPrivacy,
  enter,
  expect,
  openEmitSignal,
  readLocalStorage,
  rows,
  shot,
  test,
  uniquePhone,
} from './helpers'
import { cards, noOverflow, openPlaza } from './plaza-helpers'

test.describe('V1.4-5 取消游客访问、D1 分享落地、D2 并入与 D3 本机演示', () => {
  test('1. 路由守卫拦截所有受保护页面并保留 from，彻底无「先逛逛」，法律与申诉白名单直达', async ({ page, context }) => {
    await context.grantPermissions([])

    for (const protectedPath of ['/', '/plaza', '/messages', '/me', '/search', '/u/GS12345678']) {
      await page.goto(protectedPath)
      await expect(page.getByTestId('login-page'), protectedPath).toBeVisible()
      await expect(page.getByRole('navigation')).toHaveCount(0)
      await expect(page.getByTestId('login-guest-enter')).toHaveCount(0)
      await expect(page.getByText('先逛逛')).toHaveCount(0)
      if (protectedPath === '/') {
        await expect(page).toHaveURL(/\/login$/)
      } else {
        await expect(page).toHaveURL(new RegExp(`/login\\?from=${encodeURIComponent(protectedPath).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
      }
    }

    // 公开白名单：法律条款与无会话申诉页无需登录直接可访问
    for (const [path, heading] of [
      ['/legal/terms', '用户服务协议'],
      ['/legal/privacy', '隐私政策'],
      ['/appeal', '账号处罚申诉'],
    ] as const) {
      await page.goto(path)
      await expect(page.getByTestId('login-page')).toHaveCount(0)
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
    }

    await assertPrivacy(page)
  })

  test('2. D1 单帖只读分享落地（浅深色截图）→ 无评论无互动不可进主页 → 点「登录查看更多」登录后回跳完整详情', async ({
    page,
    context,
  }, testInfo) => {
    await context.grantPermissions([])

    // 先拿一条有效演示帖的 postId，再清空登录态以未登录身份访问分享链接 /plaza/:postId
    await enter(page)
    await openPlaza(page)
    await cards(page).first().click()
    await expect(page.getByTestId('post-detail')).toBeVisible()
    const sharePath = new URL(page.url()).pathname
    expect(sharePath).toMatch(/^\/plaza\/[^/]+$/)

    // 清除全部登录态，模拟外部扫码未登录直达分享链接
    await page.evaluate(() => localStorage.clear())
    await page.goto(sharePath)

    const preview = page.getByTestId('public-post-preview')
    await expect(preview).toBeVisible({ timeout: 10_000 })
    await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(0)
    await expect(page.getByTestId('post-detail')).toHaveCount(0)

    // 作者区域纯展示，不可点击进主页（无链接/按钮）
    const authorBox = preview.getByTestId('public-post-author')
    await expect(authorBox).toBeVisible()
    await expect(authorBox.locator('a, button')).toHaveCount(0)

    // 严禁出现评论、点赞、收藏、转信号等互动控件
    await expect(page.getByTestId('post-comment')).toHaveCount(0)
    await expect(page.getByTestId('post-like')).toHaveCount(0)
    await expect(page.getByTestId('post-favorite')).toHaveCount(0)
    await expect(page.getByTestId('post-convert')).toHaveCount(0)

    // 底部吸底「登录查看更多」触控高度 ≥ 44px，浅深色均无横向溢出
    const cta = preview.getByTestId('public-post-login-cta')
    await expect(cta).toBeVisible()
    const ctaBox = await cta.boundingBox()
    expect(ctaBox && ctaBox.height >= 44).toBe(true)
    await noOverflow(page)
    await shot(page, testInfo, 'v1.4-5-public-post-light')

    await page.emulateMedia({ colorScheme: 'dark' })
    await page.waitForTimeout(160)
    await noOverflow(page)
    await shot(page, testInfo, 'v1.4-5-public-post-dark')
    await page.emulateMedia({ colorScheme: 'light' })

    // 点「登录查看更多」→ 跳 /login?from=/plaza/:postId → 手机号验证码登录后自动回跳完整帖子详情
    await cta.click()
    await expect(page).toHaveURL(new RegExp(`/login\\?from=${encodeURIComponent(sharePath).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
    const login = page.getByTestId('login-page')
    await expect(login).toBeVisible()
    await ageCheckbox(page).check()
    await login.getByTestId('login-entry-phone').click()
    await login.getByTestId('auth-identifier-input').fill(uniquePhone())
    await login.getByTestId('auth-send-code').click()
    await login.getByTestId('auth-fill-demo-code').click()
    await login.getByTestId('auth-submit-button').click()

    await expect(page).toHaveURL(new RegExp(`${sharePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), { timeout: 15_000 })
    await expect(page.getByTestId('post-detail')).toBeVisible()
    await expect(page.getByTestId('public-post-preview')).toHaveCount(0)
    await assertPrivacy(page)

    // 不存在的帖子链接：未登录展示友好空态
    await page.evaluate(() => localStorage.clear())
    await page.goto('/plaza/non-existent-share-id')
    await expect(page.getByTestId('public-post-preview')).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: '这篇帖子暂不可查看或已删除' })).toBeVisible()
    // design-v1.4-5 M-1：异常/不存在态不渲染吸底转化条，避免双信号橙主按钮
    await expect(page.getByTestId('public-post-login-cta')).toHaveCount(0)
  })

  test('3. D2 存量游客设备自动落 /login 展示并入提示，默认勾选并入后升级为正式账号', async ({ page, context }, testInfo) => {
    await context.grantPermissions([])
    await page.goto('/login')
    const legacyId = '4a3b2c1d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'
    await page.evaluate((id) => {
      localStorage.setItem('gs.visitorId', id)
      localStorage.setItem('gs.visitorKey', 'legacy-guest-key-placeholder-43chars-123456')
      localStorage.setItem(
        'gs.profile',
        JSON.stringify({ name: '老设备散步鹅', avatarSeed: 'legacys1', ageConfirmedAt: '2026-12-01T00:00:00.000Z' }),
      )
    }, legacyId)

    // 刷新访问 /：不再直接放行进入主壳，而是重定向到 /login 并显示 D2 存量游客并入提示
    await page.goto('/')
    await expect(page).toHaveURL(/\/login$/)
    const login = page.getByTestId('login-page')
    await expect(login).toBeVisible()
    await expect(page.getByRole('navigation')).toHaveCount(0)
    await expect(login.getByTestId('login-legacy-guest-banner')).toContainText('老设备散步鹅')
    await expect(login.getByTestId('login-legacy-guest-banner')).toContainText('30 天')
    await shot(page, testInfo, 'v1.4-5-legacy-guest-banner')

    // 进入手机号步进表单：默认勾选并入复选框，注册完成后无损升级（保留同一 visitorId 且分配引力号）
    await ageCheckbox(page).check()
    await login.getByTestId('login-entry-phone').click()
    const mergeBox = login.getByTestId('auth-merge-guest')
    await expect(mergeBox).toBeChecked()
    await login.getByTestId('auth-identifier-input').fill(uniquePhone())
    await login.getByTestId('auth-send-code').click()
    await login.getByTestId('auth-fill-demo-code').click()
    await login.getByTestId('auth-submit-button').click()

    await expect(login).toHaveCount(0, { timeout: 15_000 })
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    expect((await readLocalStorage(page))['gs.visitorId']).toBe(legacyId)
    await page.goto('/me')
    await expect(page.getByTestId('me-slice-id')).toContainText(/引力号：(XL|GS)\d{8}/)
    await assertPrivacy(page)
  })

  test('4. D3 本机演示账号一键登录（带演示标识、校验 18 岁）→ 正式账号可切第 7 切片「其他」并发信号', async ({
    page,
    context,
  }) => {
    await context.grantPermissions([])
    await page.goto('/login')
    const login = page.getByTestId('login-page')
    await expect(login).toBeVisible()

    const demoBtn = login.getByTestId('login-demo-account')
    await expect(demoBtn).toBeVisible()
    await expect(demoBtn).toContainText('演示')
    await expect(demoBtn).toContainText('本机演示账号一键登录')

    // 未勾选 18 岁拦截
    await demoBtn.click()
    await expect(page.getByText('年满 18 岁才能使用，请先勾选')).toBeVisible()
    await expect(ageCheckbox(page)).toBeFocused()

    // 勾选后一键进入，拥有正式引力号且可直接发「其他」切片信号
    await ageCheckbox(page).check()
    await demoBtn.click()
    await expect(login).toHaveCount(0, { timeout: 15_000 })
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await expect(rows(page).first()).toBeVisible()

    const drawer = await openEmitSignal(page)
    await drawer.getByRole('list', { name: '话题' }).getByRole('button', { name: /^其他/ }).click()
    await drawer.getByRole('textbox', { name: /^说一句/ }).fill('一起去美术馆看展')
    await drawer.getByRole('textbox', { name: /^约在哪/ }).fill('当代艺术馆门口')
    await drawer.getByRole('button', { name: '下一步' }).click()
    await drawer.getByRole('button', { name: '发出信号' }).click()
    await expect(drawer).toHaveCount(0)
    await expect(page.getByText('一起去美术馆看展').first()).toBeVisible()

    await noOverflow(page)
    await assertPrivacy(page)
  })
})
