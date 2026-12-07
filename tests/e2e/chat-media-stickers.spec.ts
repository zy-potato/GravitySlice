/**
 * V1.2-6 聊天富媒体与二期贴纸包（切片精灵）local 模式 E2E：
 * 1. 私信：陌生人消息请求隐藏图片/视频入口与贴纸标签；互回升级后支持发送贴纸与图片、列表显示摘要，并支持消息级举报。
 * 2. 接头房间：支持贴纸与图片发送、「消息」列表展示对应摘要，并支持举报对方接头消息（meet_message）。
 */
import type { Locator, Page } from '@playwright/test'

import { enterAsRegistered, expect, shot, storeCall, test } from './helpers'
import { noOverflow } from './plaza-helpers'

// 1x1 PNG 像素（最小合法图片字节）
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAE0lEQVR4nGP4z8DwHwwZGBgYAAAm9gP9dB1mRwAAAABJRU5ErkJggg==',
  'base64',
)

const nav = (page: Page) => page.getByRole('navigation', { name: '主导航' })

const myId = (page: Page) => page.evaluate(() => localStorage.getItem('gs.visitorId')!)
const spaGo = (page: Page, path: string) =>
  page.evaluate((to) => {
    history.pushState({}, '', to)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, path)

async function registerPhone(
  page: Page,
  phone: string,
  nickname: string,
  backupEmail?: string,
): Promise<{ sliceId: string; visitorId: string }> {
  await enterAsRegistered(page, { provider: 'phone', identifier: phone })
  await nav(page).getByRole('link', { name: '我的', exact: true }).first().click()
  const text = (await page.getByTestId('me-slice-id').innerText()).trim()
  const sliceId = /((?:XL|GS)\d{8})$/.exec(text)?.[1] ?? ''
  expect(sliceId).toBeTruthy()
  await page.getByTestId('me-open-profile').click()
  await page.getByTestId('profile-edit-btn').click()
  const sheet = page.getByTestId('profile-edit-sheet')
  await expect(sheet).toBeVisible()
  await sheet.getByTestId('profile-name-input').fill(nickname)
  await sheet.getByTestId('profile-save-button').click()
  await expect(sheet).toHaveCount(0)
  await nav(page).getByRole('link', { name: '我的', exact: true }).first().click()
  if (backupEmail) {
    await page.getByTestId('me-settings-gear').click()
    await page.getByTestId('security-email-bind').click()
    const drawer = page.getByTestId('auth-drawer')
    await expect(drawer).toBeVisible()
    await drawer.getByTestId('auth-identifier-input').fill(backupEmail)
    await drawer.getByTestId('auth-send-code').click()
    await expect(drawer.getByTestId('auth-demo-code')).toBeVisible()
    await drawer.getByTestId('auth-fill-demo-code').click()
    await drawer.getByTestId('auth-submit-button').click()
    await expect(drawer).toHaveCount(0)
    await page.getByTestId('settings-back').click()
  }
  return { sliceId, visitorId: await myId(page) }
}

async function logout(page: Page) {
  await nav(page).getByRole('link', { name: '我的', exact: true }).first().click()
  await page.getByTestId('me-settings-gear').click()
  await page.getByTestId('security-logout-button').click()
  await expect(page.getByTestId('login-page')).toBeVisible()
}

async function sendAuthCodeAndLogin(page: Page, identifier: string, provider: 'phone' | 'email' = 'phone') {
  const login = page.getByTestId('login-page')
  await expect(login).toBeVisible()
  await login.getByTestId(provider === 'email' ? 'login-entry-email' : 'login-entry-phone').click()
  await login.getByTestId('auth-identifier-input').fill(identifier)
  await login.getByTestId('auth-send-code').click()
  await expect(login.getByTestId('auth-demo-code')).toBeVisible()
  await login.getByTestId('auth-fill-demo-code').click()
  await login.getByTestId('auth-submit-button').click()
  await expect(login).toHaveCount(0)
}

async function submitFirstReportReason(dialog: Locator) {
  await expect(dialog).toBeVisible()
  await dialog.getByTestId('safety-reason').first().click()
  await expect(dialog).toHaveCount(0)
}

test.describe('V1.2-6 聊天图片与贴纸（local）', () => {
  test('1. 私信：请求态隐藏媒体与贴纸，回复后可发贴纸/图片并支持消息级举报', async ({ page }, testInfo) => {
    // B 账号先注册（绑定备用邮箱供同分钟二次切回）再退出
    const userB = await registerPhone(page, '13900139001', '贴纸乙', 'sticker-b@example.com')
    await logout(page)

    // A 注册并改昵称
    await registerPhone(page, '13900139002', '贴纸甲')

    // A 访问 B 主页并发起私信（请求态）
    await spaGo(page, `/u/${userB.sliceId}`)
    await page.getByTestId('profile-dm-btn').click()
    await expect(page.getByTestId('dm-request-hint')).toBeVisible()

    // 请求态：不渲染图片/视频按钮，表情面板也不展示「切片精灵」贴纸标签
    await expect(page.getByTestId('chat-pick-image')).toHaveCount(0)
    await expect(page.getByTestId('chat-pick-video')).toHaveCount(0)
    await page.getByTestId('gs-emoji-toggle').click()
    const picker = page.getByTestId('gs-emoji-picker')
    await expect(picker).toBeVisible()
    await expect(picker.getByRole('tab', { name: '切片精灵' })).toHaveCount(0)
    await page.keyboard.press('Escape')

    await page.getByTestId('dm-input').fill('约杯美式吗')
    await page.getByTestId('dm-send').click()
    await expect(page.getByTestId('dm-pending-locked')).toBeVisible()

    // 切到 B 回复一条，会话升为 normal（手机端在私信页隐藏了主导航，先返回主页）
    await page.getByTestId('dm-back').click()
    await logout(page)
    await sendAuthCodeAndLogin(page, 'sticker-b@example.com', 'email')
    await nav(page).getByRole('link', { name: /^消息/ }).first().click()
    await page.getByTestId('messages-tab-dm').click()
    await page.getByTestId('dm-requests-entry').click()
    await page.getByTestId('dm-conversation-row').filter({ hasText: '贴纸甲' }).click()
    await page.getByTestId('dm-input').fill('没问题')
    await page.getByTestId('dm-send').click()
    await expect(page.getByTestId('dm-message')).toHaveCount(2)

    // 正常态：图片与视频按钮出现；打开发表情 → 切片精灵 → 点「喝杯咖啡」贴纸
    await expect(page.getByTestId('chat-pick-image')).toBeVisible()
    await expect(page.getByTestId('chat-pick-video')).toBeVisible()
    await page.getByTestId('gs-emoji-toggle').click()
    await expect(picker.getByRole('tab', { name: '切片精灵' })).toBeVisible()
    await picker.getByRole('tab', { name: '切片精灵' }).click()
    await expect(picker.getByTestId('gs-sticker-option')).toHaveCount(12)
    await picker.locator('[data-sticker-id="slice-coffee"]').click()
    await expect(page.getByTestId('chat-media-sticker').first()).toHaveAttribute('data-sticker-id', 'slice-coffee')
    await shot(page, testInfo, 'dm-sticker-and-reply')

    // 发送图片
    await page.getByTestId('chat-image-file').setInputFiles({
      name: 'pic.png',
      mimeType: 'image/png',
      buffer: TINY_PNG,
    })
    await expect(page.getByTestId('chat-media-image').first()).toBeVisible({ timeout: 10_000 })
    await noOverflow(page)

    // 回私信列表查看最后一条摘要为「我：[图片]」
    await page.getByTestId('dm-back').click()
    await expect(page.getByTestId('dm-conversation-row').filter({ hasText: '贴纸甲' })).toContainText('我：[图片]')

    // 重新进入会话举报对方第一条消息
    await page.getByTestId('dm-conversation-row').filter({ hasText: '贴纸甲' }).click()
    await page.getByTestId('dm-message-report').first().click({ force: true })
    await submitFirstReportReason(page.getByRole('dialog'))
    await expect(page.getByText('已收到举报')).toBeVisible()
  })

  test('2. 接头房间：发贴纸 / 图片、消息页预览摘要与 meet_message 举报', async ({ page }, testInfo) => {
    await enterAsRegistered(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()

    const me = await myId(page)
    const owner = { id: 'sticker-owner', name: '球场发起人' }
    const sigId = `st-sig-${Math.random().toString(36).slice(2, 8)}`
    await storeCall(page, 'seed', {
      visitors: [{ id: owner.id, name: owner.name, ageConfirmedAt: new Date().toISOString() }],
      signals: [
        {
          id: sigId,
          visitorId: owner.id,
          slice: 'coffee',
          lat: 31.2304,
          lng: 121.4737,
          placeLabel: '体育馆外场',
          note: '三对三',
          need: 1,
          ttlMinutes: 60,
        },
      ],
    })
    const resp = await storeCall<{ id: string }>(page, 'respond', me, sigId)
    const room = await storeCall<{ id: string }>(page, 'accept', owner.id, resp.id)
    const roomId = room.id
    await storeCall(page, 'sendMeetMessage', owner.id, roomId, '我先到篮筐下热身')

    await spaGo(page, `/meet/${roomId}`)
    await expect(page.getByTestId('meet-input')).toBeVisible()
    await expect(page.getByTestId('meet-message')).toHaveCount(1)

    // 发送贴纸
    await page.getByTestId('gs-emoji-toggle').click()
    const picker = page.getByTestId('gs-emoji-picker')
    await picker.getByRole('tab', { name: '切片精灵' }).click()
    await picker.locator('[data-sticker-id="slice-hoop"]').click()
    await expect(page.getByTestId('chat-media-sticker').first()).toHaveAttribute('data-sticker-id', 'slice-hoop')

    // 发送图片
    await page.getByTestId('chat-image-file').setInputFiles({
      name: 'court.png',
      mimeType: 'image/png',
      buffer: TINY_PNG,
    })
    await expect(page.getByTestId('chat-media-image').first()).toBeVisible({ timeout: 10_000 })
    await shot(page, testInfo, 'meet-media-sticker')
    await noOverflow(page)

    // 切到消息页，检查接头房间最后一条消息显示 [图片]（手机端在房间内隐藏主导航，用站内跳转）
    await spaGo(page, '/messages?tab=rooms')
    await page.getByTestId('messages-tab-rooms').click()
    await expect(page.getByTestId('meet-room-last').first()).toContainText('我：[图片]')

    // 回到房间举报对方消息（targetType: meet_message）
    await page.getByTestId('meet-room-row').first().click()
    await page.getByTestId('meet-message-report').first().click({ force: true })
    await submitFirstReportReason(page.getByRole('dialog'))
    await expect(page.getByText('已收到举报')).toBeVisible()
  })
})
