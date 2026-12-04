/**
 * V1.2-6 api 模式真浏览器 E2E（GS_E2E_SCOPE=api，连本机 Docker 8787 + video-worker）：
 * 1. 广场发视频（RustFS 预签名直传 -> C++20 Worker 异步安全转码 -> 详情页流畅播放）
 * 2. 私信双方互回后发送二期贴纸「切片精灵」与聊天图片（走 /api/chat-media/* 鉴权回放）
 */
import path from 'node:path'

import type { Browser, BrowserContext, Page, TestInfo } from '@playwright/test'

import { chooseAuthProvider, enter, expect, grantGeolocation, test } from './helpers'

const MAILPIT = (process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025').replace(/\/+$/, '')
const CLIP = path.join(process.cwd(), 'tests', 'fixtures', 'plaza', 'clip-portrait-360x640.webm')
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAE0lEQVR4nGP4z8DwHwwZGBgYAAAm9gP9dB1mRwAAAABJRU5ErkJggg==',
  'base64',
)

async function openPeer(browser: Browser, testInfo: TestInfo): Promise<{ context: BrowserContext; page: Page; errors: string[] }> {
  const use = testInfo.project.use
  const context = await browser.newContext({
    baseURL: use.baseURL,
    viewport: use.viewport ?? undefined,
    userAgent: use.userAgent,
    isMobile: use.isMobile,
    hasTouch: use.hasTouch,
    deviceScaleFactor: use.deviceScaleFactor,
  })
  await grantGeolocation(context)
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(`[pageerror] ${String(err)}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`[console] ${msg.text()}`)
  })
  return { context, page, errors }
}

async function otpFromMailpit(email: string): Promise<string> {
  const target = email.toLowerCase()
  let code = ''
  await expect
    .poll(
      async () => {
        const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${target}`)}&limit=5`)
        if (!res.ok) return ''
        const list = (await res.json()) as { messages?: { ID: string }[] }
        const id = list.messages?.[0]?.ID
        if (!id) return ''
        const detail = (await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json()) as { Subject?: string; Text?: string }
        code = /\b(\d{6})\b/.exec(`${detail.Subject ?? ''} ${detail.Text ?? ''}`)?.[1] ?? ''
        return code
      },
      { timeout: 15_000 },
    )
    .toMatch(/^\d{6}$/)
  return code
}

async function upgradeByEmail(page: Page, email: string, nickname: string): Promise<string> {
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的', exact: true }).first().click()
  await page.getByTestId('me-upgrade-trigger').click()
  const drawer = page.getByTestId('auth-drawer')
  await expect(drawer).toBeVisible()
  await chooseAuthProvider(drawer, 'email')
  await drawer.getByTestId('auth-identifier-input').fill(email)
  await drawer.getByTestId('auth-send-code').click()
  await drawer.getByTestId('auth-code-input').fill(await otpFromMailpit(email))
  await drawer.getByTestId('auth-upgrade-nickname').fill(nickname)
  await drawer.getByTestId('auth-submit-button').click()
  await expect(drawer).toHaveCount(0, { timeout: 15_000 })
  const text = (await page.getByTestId('me-slice-id').innerText()).trim()
  const sliceId = /((?:XL|GS)\d{8})$/.exec(text)?.[1] ?? ''
  expect(sliceId).toBeTruthy()
  return sliceId
}

test.describe('V1.2-6 api 模式视频转码与私域聊天媒体（真浏览器连 Docker）', () => {
  test('1. 广场发视频走 C++20 Worker 转码并能在详情播放', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    const tag = `${Date.now().toString(36)}${testInfo.workerIndex}`
    await grantGeolocation(page.context())
    await enter(page)
    await upgradeByEmail(page, `v6-post-${tag}@example.com`, `视频主${tag.slice(-3)}`)
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '广场', exact: true }).first().click()
    await expect(page.getByRole('heading', { level: 1, name: '广场' })).toBeVisible()

    await page.getByTestId('plaza-compose').click()
    const composer = page.getByTestId('post-composer')
    await expect(composer).toBeVisible()

    await composer.getByTestId('composer-video-file').setInputFiles(CLIP)
    await expect(composer.getByTestId('composer-video-thumb')).toBeVisible({ timeout: 20_000 })
    await composer.getByTestId('composer-text').fill(`api视频转码-${tag}`)
    await composer.getByTestId('composer-publish').click()

    await expect(composer).toHaveCount(0, { timeout: 60_000 })
    const card = page.getByTestId('post-card').filter({ hasText: `api视频转码-${tag}` }).first()
    await expect(card).toBeVisible({ timeout: 15_000 })
    await expect(card.getByTestId('post-video-duration')).toBeVisible()

    await card.click()
    const player = page.getByTestId('post-video-player')
    await expect(player).toBeVisible({ timeout: 15_000 })
    await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.readyState >= 1 && v.videoWidth > 0), { timeout: 20_000 }).toBe(true)
  })

  test('2. 双方私信互回后发送贴纸与图片（/api/chat-media/* 私域鉴权加载）', async ({ page, browser }, testInfo) => {
    test.setTimeout(90_000)
    const tag = `${Date.now().toString(36)}${testInfo.workerIndex}`
    await grantGeolocation(page.context())
    await enter(page)
    await upgradeByEmail(page, `v6-a-${tag}@example.com`, `媒体甲${tag.slice(-3)}`)

    const peer = await openPeer(browser, testInfo)
    try {
      await enter(peer.page)
      const sliceB = await upgradeByEmail(peer.page, `v6-b-${tag}@example.com`, `媒体乙${tag.slice(-3)}`)

      await page.goto(`/u/${sliceB}`)
      await page.getByTestId('profile-dm-btn').click()
      await page.getByTestId('dm-input').fill(`请求聊聊-${tag}`)
      await page.getByTestId('dm-send').click()
      await expect(page.getByTestId('dm-pending-locked')).toBeVisible()

      await peer.page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: /^消息/ }).first().click()
      await peer.page.getByTestId('messages-tab-dm').click()
      await peer.page.getByTestId('dm-requests-entry').click()
      await peer.page.getByTestId('dm-conversation-row').filter({ hasText: `媒体甲${tag.slice(-3)}` }).click()
      await peer.page.getByTestId('dm-input').fill('好呀')
      await peer.page.getByTestId('dm-send').click()
      await expect(peer.page.getByTestId('dm-message')).toHaveCount(2)

      // 乙发送贴纸「下次还约」和图片
      await peer.page.getByTestId('gs-emoji-toggle').click()
      const picker = peer.page.getByTestId('gs-emoji-picker')
      await picker.getByRole('tab', { name: '切片精灵' }).click()
      await picker.locator('[data-sticker-id="slice-cheers"]').click()
      await expect(peer.page.getByTestId('chat-media-sticker').first()).toHaveAttribute('data-sticker-id', 'slice-cheers')

      await peer.page.getByTestId('chat-image-file').setInputFiles({
        name: 'chat-pic.png',
        mimeType: 'image/png',
        buffer: TINY_PNG,
      })
      await expect(peer.page.getByTestId('chat-media-image').first()).toBeVisible({ timeout: 15_000 })

      // 甲侧也能看到贴纸与成功解码的私域图片
      await expect(page.getByTestId('chat-media-sticker').first()).toHaveAttribute('data-sticker-id', 'slice-cheers', { timeout: 15_000 })
      const imgInA = page.getByTestId('chat-media-image').first().locator('img')
      await expect(imgInA).toBeVisible({ timeout: 15_000 })
      await expect.poll(() => imgInA.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 15_000 }).toBe(true)

      expect(peer.errors).toEqual([])
    } finally {
      await peer.context.close()
    }
  })
})
