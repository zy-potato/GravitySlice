/**
 * V1.3-5 手机号短信登录真浏览器 E2E（VITE_DATA_MODE=api，本机 Docker 需以 SMS_MODE=mock 启动 api）：
 * 1. 公开配置开放手机号时，登录抽屉露出手机号页签，用 mock 短信验证码注册登录；界面与本地存储不出现完整号码；
 * 2. 发码外发失败（unavailable）：出现可重试提示与 60 秒倒计时，「改用邮箱」切到邮箱页签并聚焦输入框，
 *    界面不出现「后续版本开通」。
 * 用例 1 需要栈开放手机号（SMS_MODE=mock），否则跳过；用例 2 自行伪造公开配置与发码失败，不依赖栈配置。
 */
import { enterAsRegistered, expect, isApiScope, readLocalStorage, test, uniquePhone } from './helpers'

async function phoneEnabled(): Promise<boolean> {
  try {
    const res = await fetch('http://127.0.0.1:8787/api/config/public')
    const cfg = (await res.json()) as { authProviders?: string[] }
    return Array.isArray(cfg.authProviders) && cfg.authProviders.includes('phone')
  } catch {
    return false
  }
}

test.describe('V1.3-5 手机号短信登录（Docker SMS_MODE=mock）', () => {
  test.beforeEach(() => {
    test.skip(!isApiScope(), '仅 api 模式')
  })

  test('1. 手机号验证码注册登录，界面与本地存储不回显完整号码', async ({ page }) => {
    test.skip(!(await phoneEnabled()), '本机栈未开放手机号（需 SMS_MODE=mock 启动 api）')
    test.setTimeout(60_000)
    const phone = uniquePhone()
    const used = await enterAsRegistered(page, { provider: 'phone', identifier: phone })
    expect(used.provider).toBe('phone')

    await page.goto('/me/settings')
    await expect(page.getByText(`${phone.slice(0, 3)}****${phone.slice(-4)}`).first()).toBeVisible({ timeout: 10_000 })
    expect(await page.locator('body').innerText()).not.toContain(phone)
    const ls = await readLocalStorage(page)
    expect(JSON.stringify(ls)).not.toContain(phone)
  })

  test('2. 短信外发失败：可重试提示、倒计时与「改用邮箱」', async ({ page, consoleErrors }) => {
    test.setTimeout(45_000)
    // 不依赖栈的短信配置：伪造公开配置开放手机号，并让发码返回外发失败
    await page.route('**/api/config/public', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ authProviders: ['phone', 'email'], inviteRequired: false, smsSignName: '测试签名' }),
      })
    })
    await page.route('**/api/auth/codes', async (route) => {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'unavailable', reason: '验证码发送失败，请稍后重试' } }),
      })
    })
    await page.goto('/')
    await page.getByTestId('welcome-login-trigger').click()
    const drawer = page.getByTestId('auth-drawer')
    await expect(drawer).toBeVisible({ timeout: 10_000 })
    await drawer.getByTestId('auth-tab-phone').click()
    await expect(drawer.getByTestId('auth-sms-sign-hint')).toContainText('「测试签名」')
    await drawer.getByTestId('auth-identifier-input').fill(uniquePhone())
    await drawer.getByTestId('auth-send-code').click()

    const notice = drawer.getByTestId('auth-delivery-notice')
    await expect(notice).toBeVisible()
    await expect(notice).toHaveAttribute('data-kind', 'failed')
    await expect(notice).toContainText('短信暂时没发出去')
    await expect(drawer.getByTestId('auth-send-code')).toHaveText(/\d+s 后重发/)
    await expect(drawer.getByTestId('auth-code-input')).toBeEnabled()
    await expect(drawer).not.toContainText('后续版本')

    await notice.getByTestId('auth-switch-email').click()
    await expect(drawer.getByTestId('auth-tab-email')).toHaveAttribute('aria-selected', 'true')
    await expect(drawer.getByTestId('auth-delivery-notice')).toHaveCount(0)
    await expect(drawer.getByTestId('auth-identifier-input')).toHaveAttribute('type', 'email')
    await expect(drawer.getByTestId('auth-identifier-input')).toBeFocused()
    await expect(drawer.getByTestId('auth-send-code')).toHaveText('获取验证码')

    // 只放过本用例伪造的发码 503 资源加载错误，其余 console 错误照常拦截
    for (let i = consoleErrors.length - 1; i >= 0; i -= 1) {
      if (consoleErrors[i]?.includes('status of 503')) consoleErrors.splice(i, 1)
    }
  })
})
