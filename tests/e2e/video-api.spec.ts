/**
 * V1.2-6 api 模式真浏览器 E2E（GS_E2E_SCOPE=api，连本机 Docker 8787 + video-worker）：
 * 1. 广场发视频（RustFS 预签名直传 -> C++20 Worker 异步安全转码 -> 详情页流畅播放）
 * 2. 私信双方互回后发送二期贴纸「切片精灵」与聊天图片（走 /api/chat-media/* 鉴权回放）
 */
import { execFileSync } from 'node:child_process'
import path from 'node:path'

import type { Browser, BrowserContext, Page, TestInfo } from '@playwright/test'

import { enterAsRegistered, expect, grantGeolocation, test } from './helpers'

const CLIP = path.join(process.cwd(), 'tests', 'fixtures', 'plaza', 'clip-portrait-360x640.webm')
const WORKER_IMAGE = process.env.GS_VIDEO_WORKER_IMAGE ?? 'gravityslice-video-worker:latest'

function makeWindowsAviBuffer(): Buffer {
  const tmpName = `/tmp/gs-e2e-win-${process.pid}-${Date.now()}.avi`
  const script =
    `ffmpeg -v error -y -f lavfi -i testsrc=duration=2:size=480x360:rate=15 ` +
    `-f lavfi -i sine=frequency=440:duration=2 -c:v mpeg4 -c:a libmp3lame ${tmpName} && cat ${tmpName} && rm -f ${tmpName}`
  return execFileSync('docker', ['run', '--rm', '--entrypoint', 'sh', WORKER_IMAGE, '-c', script], {
    maxBuffer: 10 * 1024 * 1024,
  })
}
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

async function registerByEmail(page: Page, email: string): Promise<string> {
  await enterAsRegistered(page, { provider: 'email', identifier: email })
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的', exact: true }).first().click()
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
    await registerByEmail(page, `v6-post-${tag}@example.com`)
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
    await registerByEmail(page, `v6-a-${tag}@example.com`)

    const peer = await openPeer(browser, testInfo)
    try {
      const sliceB = await registerByEmail(peer.page, `v6-b-${tag}@example.com`)

      await page.goto(`/u/${sliceB}`)
      await page.getByTestId('profile-dm-btn').click()
      await page.getByTestId('dm-input').fill(`请求聊聊-${tag}`)
      await page.getByTestId('dm-send').click()
      await expect(page.getByTestId('dm-pending-locked')).toBeVisible()

      await peer.page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: /^消息/ }).first().click()
      await peer.page.getByTestId('messages-tab-dm').click()
      await peer.page.getByTestId('dm-requests-entry').click()
      await peer.page.getByTestId('dm-conversation-row').filter({ hasText: `请求聊聊-${tag}` }).click()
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

  test('3. 浏览器无法原生解码的 Windows AVI 视频：不挡选片，自动交 C++20 Worker 云端转码并在详情流畅播放', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    const aviBuf = makeWindowsAviBuffer()
    const tag = `${Date.now().toString(36)}${testInfo.workerIndex}`
    await grantGeolocation(page.context())
    await registerByEmail(page, `v6-avi-${tag}@example.com`)
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '广场', exact: true }).first().click()
    await expect(page.getByRole('heading', { level: 1, name: '广场' })).toBeVisible()

    await page.getByTestId('plaza-compose').click()
    const composer = page.getByTestId('post-composer')
    await expect(composer).toBeVisible()

    await composer.getByTestId('composer-video-file').setInputFiles({
      name: 'windows-capture.avi',
      mimeType: 'video/x-msvideo',
      buffer: aviBuf,
    })
    const thumb = composer.getByTestId('composer-video-thumb')
    await expect(thumb).toBeVisible({ timeout: 20_000 })
    await expect(thumb).toContainText('发布时云端转码')
    await composer.getByTestId('composer-text').fill(`Windows-AVI云端转码-${tag}`)
    await composer.getByTestId('composer-publish').click()

    await expect(composer).toHaveCount(0, { timeout: 60_000 })
    const card = page.getByTestId('post-card').filter({ hasText: `Windows-AVI云端转码-${tag}` }).first()
    await expect(card).toBeVisible({ timeout: 15_000 })
    await expect(card.getByTestId('post-video-duration')).toHaveText('0:02')

    await card.click()
    const player = page.getByTestId('post-video-player')
    await expect(player).toBeVisible({ timeout: 15_000 })
    await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.readyState >= 1 && v.videoWidth > 0), { timeout: 20_000 }).toBe(true)
  })
})
