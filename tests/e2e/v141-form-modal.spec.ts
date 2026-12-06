/**
 * V1.4-1 输入底座与账号编辑全屏化 E2E（local 模式，375×812 WebKit + 1280×800 Chromium）：
 * 1. FormModal 形态与交互：手机全屏 / 电脑居中对话框、顶栏主操作未改动置灰、未保存确认弹窗、返回键 = 取消
 * 2. F6 头像裁剪即时本地预览：裁剪确认后立即显示 blob: 预览、保存前不落盘、取消丢弃、保存后刷新保留
 * 3. F7 密码实时校验与全站输入属性审计：viewport interactive-widget=resizes-content、字号 ≥16px、
 *    one-time-code / inputMode / enterKeyHint、电脑「发起」面板点左栏一次直达（design-v1.3-6b 低 3）
 */
import type { Page } from '@playwright/test'
import { assertPrivacy, enterAsRegistered, expect, shot, test, wide } from './helpers'
import { IMAGES, noOverflow } from './plaza-helpers'

const nav = (page: Page) => page.getByRole('navigation', { name: '主导航' })

async function goProfile(page: Page): Promise<void> {
  await nav(page).getByRole('link', { name: '我的', exact: true }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
  await page.getByTestId('me-open-profile').click()
  await expect(page.getByTestId('user-profile')).toBeVisible()
}

test.describe('V1.4-1 全屏编辑外壳与账号表单', () => {
  test('1. FormModal 形态、未改动置灰、未保存确认与返回键取消', async ({ page, context }, testInfo) => {
    await context.grantPermissions([])
    await enterAsRegistered(page)
    await goProfile(page)
    const profileUrl = page.url()

    await page.getByTestId('profile-edit-btn').click()
    const modal = page.getByTestId('profile-edit-sheet')
    await expect(modal).toBeVisible()
    await expect(modal).toHaveAttribute('data-form-modal', 'true')

    // 形态核对：手机全屏铺满视口、电脑居中对话框（宽 <= 520 且显示遮罩）
    const vp = page.viewportSize()!
    const box = await modal.boundingBox()
    expect(box).not.toBeNull()
    if (wide(page)) {
      expect(box!.width).toBeLessThanOrEqual(522)
      expect(box!.x).toBeGreaterThan(20)
      await expect(page.getByTestId('profile-edit-sheet-backdrop')).toBeVisible()
    } else {
      expect(Math.abs(box!.width - vp.width)).toBeLessThanOrEqual(2)
      expect(Math.abs(box!.height - vp.height)).toBeLessThanOrEqual(2)
    }

    // 未改动时顶栏保存置灰；等入场动画与轻提示退场后再截图（design-v1.4-1 低 1）
    const saveBtn = modal.getByTestId('profile-save-button')
    await expect(saveBtn).toBeDisabled()
    await page.waitForTimeout(260)
    await shot(page, testInfo, 'v1.4-1-profile-edit-modal')
    await page.goBack()
    await expect(modal).toHaveCount(0)
    await expect(page).toHaveURL(profileUrl)

    // 再次打开并修改简介：保存按钮解锁 → 点取消弹未保存确认（默认聚焦「继续编辑」）→ 返回键也弹确认 → 点「放弃」退出
    await page.getByTestId('profile-edit-btn').click()
    await expect(modal).toBeVisible()
    const bioInput = modal.getByTestId('profile-bio-input')
    await bioInput.fill('周末约球与手冲咖啡')
    await expect(saveBtn).toBeEnabled()

    await modal.getByRole('button', { name: '取消' }).click()
    const discard = modal.getByTestId('form-discard-dialog')
    await expect(discard).toBeVisible()
    await expect(discard.getByTestId('form-discard-stay')).toBeFocused()
    await discard.getByTestId('form-discard-stay').click()
    await expect(discard).toHaveCount(0)
    await expect(bioInput).toHaveValue('周末约球与手冲咖啡')

    // 浏览器返回键拦截未保存改动
    await page.goBack()
    await expect(discard).toBeVisible()
    await discard.getByTestId('form-discard-confirm').click()
    await expect(modal).toHaveCount(0)
    await expect(page).toHaveURL(profileUrl)
    await noOverflow(page)
    await assertPrivacy(page)
  })

  test('2. F6 头像裁剪即时本地预览：未保存不落盘、取消丢弃、保存后刷新保留', async ({ page, context }, testInfo) => {
    await context.grantPermissions([])
    await enterAsRegistered(page)
    await goProfile(page)

    const profileCard = page.getByRole('region', { name: '用户资料' })
    await expect(profileCard.locator('img')).toHaveCount(0)

    await page.getByTestId('profile-edit-btn').click()
    const modal = page.getByTestId('profile-edit-sheet')
    await expect(modal).toBeVisible()

    // 裁剪确认后立即显示本地 blob: 预览，顶栏保存解锁
    await modal.getByTestId('profile-avatar-file').setInputFiles(IMAGES.port.file)
    await expect(modal).toHaveAttribute('data-view', 'crop', { timeout: 10_000 })
    await modal.getByTestId('profile-crop-confirm').click()
    await expect(modal).toHaveAttribute('data-view', 'form', { timeout: 10_000 })

    const previewWrap = modal.getByTestId('profile-avatar-preview')
    await expect(previewWrap).toHaveAttribute('data-pending', 'true')
    const previewImg = previewWrap.locator('img')
    await expect(previewImg).toBeVisible()
    await expect(previewImg).toHaveAttribute('src', /^blob:/)
    await expect(modal.getByTestId('profile-avatar-status')).toContainText('已预览新头像')
    await expect(modal.getByTestId('profile-save-button')).toBeEnabled()
    await shot(page, testInfo, 'v1.4-1-avatar-instant-preview')

    // 取消并确认放弃：主页仍无自定义头像
    await modal.getByRole('button', { name: '取消' }).click()
    await modal.getByTestId('form-discard-confirm').click()
    await expect(modal).toHaveCount(0)
    await expect(profileCard.locator('img')).toHaveCount(0)

    // 再次裁剪并保存：主页立刻显示且刷新保留
    await page.getByTestId('profile-edit-btn').click()
    await modal.getByTestId('profile-avatar-file').setInputFiles(IMAGES.port.file)
    await expect(modal).toHaveAttribute('data-view', 'crop', { timeout: 10_000 })
    await modal.getByTestId('profile-crop-confirm').click()
    await expect(modal.getByTestId('profile-avatar-preview')).toHaveAttribute('data-pending', 'true')
    await modal.getByTestId('profile-save-button').click()
    await expect(modal).toHaveCount(0)

    const savedImg = profileCard.locator('img')
    await expect(savedImg).toBeVisible()
    await expect
      .poll(() => savedImg.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 10_000 })
      .toBe(true)

    await page.reload()
    await expect(page.getByTestId('user-profile')).toBeVisible()
    const reloadedImg = page.getByRole('region', { name: '用户资料' }).locator('img')
    await expect(reloadedImg).toBeVisible()
    await assertPrivacy(page)
  })

  test('3. 全站 viewport、输入属性审计与电脑「发起」面板单次点击切页', async ({ page, context }, testInfo) => {
    await context.grantPermissions([])
    await enterAsRegistered(page)

    // viewport 含 interactive-widget=resizes-content
    const viewportContent = await page.locator('meta[name="viewport"]').getAttribute('content')
    expect(viewportContent).toContain('interactive-widget=resizes-content')

    // 电脑宽度：再次点左栏「发起」可正常收起（code-v1.4-1 H-2）；打开后再直接点左栏「广场」，一次点击即切页（design-v1.3-6b 低 3）
    if (wide(page)) {
      const anchor = page.locator('[data-compose-anchor]').first()
      await anchor.click()
      await expect(page.getByTestId('compose-action-sheet')).toBeVisible()
      await anchor.click()
      await expect(page.getByTestId('compose-action-sheet')).toHaveCount(0)

      await anchor.click()
      await expect(page.getByTestId('compose-action-sheet')).toBeVisible()
      await nav(page).getByRole('link', { name: '广场', exact: true }).first().click()
      await expect(page).toHaveURL(/\/plaza$/)
      await expect(page.getByTestId('compose-action-sheet')).toHaveCount(0)
    }

    // 设置 → 登录密码页：核对全屏外壳、输入属性（≥16px / one-time-code / inputMode / enterKeyHint）与实时校验提示
    await nav(page).getByRole('link', { name: '我的', exact: true }).first().click()
    await page.getByTestId('me-settings-gear').click()
    await page.getByTestId('settings-password-row').click()
    const pwModal = page.getByTestId('password-sheet')
    await expect(pwModal).toBeVisible()
    await expect(pwModal).toHaveAttribute('data-form-modal', 'true')

    const pwInput = pwModal.getByTestId('password-new-input')
    const codeInput = pwModal.getByTestId('auth-code-input')
    const pwFontPx = await pwInput.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
    expect(pwFontPx).toBeGreaterThanOrEqual(16)
    await expect(pwInput).toHaveAttribute('autocomplete', 'new-password')
    await expect(pwInput).toHaveAttribute('enterkeyhint', 'next')
    await expect(codeInput).toHaveAttribute('autocomplete', 'one-time-code')
    await expect(codeInput).toHaveAttribute('inputmode', 'numeric')
    await expect(codeInput).toHaveAttribute('enterkeyhint', 'done')
    await page.waitForTimeout(260)
    await shot(page, testInfo, 'v1.4-1-password-realtime')

    await noOverflow(page)
    await assertPrivacy(page)
  })
})
