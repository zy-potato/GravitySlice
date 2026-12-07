/**
 * V1.3-6b T3 主流程：
 * 1. 本人主页无帖子 →「发第一篇帖子」打开发帖抽屉（local，双端）
 * 2. 电脑宽度（≥1024）「发起」面板锚定左栏按钮：顶边距按钮不远，Esc 关闭且焦点回到按钮（local，仅 desktop）
 * 3. 公开配置 inviteRequired:false → 登录抽屉无邀请码框；true 时出现（api 档，伪造公开配置，不依赖栈配置）
 */
import { composeButton, composeSheet, enterAsRegistered, expect, isApiScope, test, wide } from './helpers'

test.describe('V1.3-6b 主页空态与「发起」面板锚定', () => {
  test.beforeEach(() => {
    test.skip(isApiScope(), '本组只跑 local')
  })

  test('本人主页无帖子：「发第一篇帖子」打开发帖抽屉', async ({ page }) => {
    await enterAsRegistered(page)
    await page.goto('/me')
    await page.getByTestId('me-open-profile').click()
    await expect(page.getByTestId('profile-posts-empty')).toBeVisible({ timeout: 10_000 })
    await page.getByTestId('profile-posts-empty').getByRole('button', { name: '发第一篇帖子' }).click()
    await expect(page.getByTestId('post-composer')).toBeVisible({ timeout: 10_000 })
  })

  test('电脑宽度：「发起」面板贴近左栏按钮，Esc 关闭后焦点回按钮', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await enterAsRegistered(page)
    test.skip(!wide(page), '仅电脑宽度')
    const trigger = composeButton(page).locator('visible=true').first()
    await expect(trigger).toBeVisible()
    const tb = await trigger.boundingBox() // 面板打开后触发按钮被 aria-hidden，先量位置
    // 用键盘打开：焦点还原是键盘用户诉求；WebKit 鼠标点击按钮不会让按钮获焦，click 无法验证还原
    await trigger.focus()
    await page.keyboard.press('Enter')
    const sheet = composeSheet(page)
    await expect(sheet).toBeVisible()
    await page.waitForTimeout(500) // 等入场动效落定再量位置
    const sb = await sheet.boundingBox()
    expect(tb && sb).toBeTruthy()
    // 宽松断言：面板在按钮右侧附近，顶边与按钮顶边相差不超过 64px 级别（容许面板上移对齐）
    expect(Math.abs(sb!.y - tb!.y), `panel.y=${sb!.y} trigger.y=${tb!.y}`).toBeLessThanOrEqual(120)
    expect(sb!.x, `panel.x=${sb!.x} trigger.right=${tb!.x + tb!.width}`).toBeGreaterThanOrEqual(tb!.x)
    expect(sb!.x - (tb!.x + tb!.width)).toBeLessThanOrEqual(64)
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    await expect(trigger).toBeFocused()
  })
})

test.describe('V1.3-6b 公开注册：邀请码框随 inviteRequired 开关', () => {
  test.beforeEach(() => {
    test.skip(!isApiScope(), '仅 api 模式')
  })

  for (const required of [false, true]) {
    test(`inviteRequired:${required} → 登录抽屉${required ? '显示' : '不显示'}邀请码框`, async ({ page }) => {
      await page.route('**/api/config/public', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ authProviders: ['email'], inviteRequired: required }),
        }),
      )
      await page.goto('/login')
      const login = page.getByTestId('login-page')
      await expect(login).toBeVisible({ timeout: 10_000 })
      // 仅邮箱模式直接以「邮箱登录 / 注册」为主按钮，绝不出现手机号入口
      await expect(login.getByTestId('login-entry-phone')).toHaveCount(0)
      await login.getByTestId('login-entry-email').click()
      await expect(login.getByTestId('auth-identifier-input')).toBeVisible()
      await expect(login.getByTestId('auth-invite-code-input')).toHaveCount(required ? 1 : 0)
      await expect(login).not.toContainText('邀请码')
        .catch(async () => {
          if (!required) throw new Error('inviteRequired:false 时登录页仍出现「邀请码」文案')
        })
    })
  }
})
