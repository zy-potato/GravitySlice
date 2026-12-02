/**
 * M3.5-2c 详情页视频播放器 E2E（DATA §24.2）。mobile（webkit 375）与 desktop（chromium 1280）各跑一遍。
 * 播放器行为用本机发的 WebM（tests/fixtures/plaza，两个项目都能解）。
 * 演示 MP4（H.264）：先探测浏览器能否解 H.264（canPlayType）。能解就断言真实播放；不能解就断言走「视频读不出来了」且不报错。
 * 实测本机 Playwright chromium 也能解 H.264（与 DATA §24.1「已知限制」不符），所以两个项目现在都走真实播放。
 * 断言「画面真的在」：有 src、readyState >= 2、currentTime 前进，不只断言元素存在。
 */
import path from 'node:path'

import type { Locator, Page } from '@playwright/test'

import { enterAsRegistered, expect, shot, test } from './helpers'
import { composer, demoCards, mineCards, noOverflow, openPlaza } from './plaza-helpers'

const FIX = path.join(process.cwd(), 'tests', 'fixtures', 'plaza')
const MID = path.join(FIX, 'clip-mid-480x270.webm') // 20 秒，无音轨
const AUDIO = path.join(FIX, 'clip-audio-480x270.webm') // 12 秒，有音轨

test.beforeEach(async ({ page }) => {
  await enterAsRegistered(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  await openPlaza(page)
})

/** 发一条视频帖并进详情；text 很长时详情页能滚动 */
async function openOwnVideo(page: Page, file: string, text?: string): Promise<void> {
  await page.getByTestId('plaza-compose').click()
  const c = composer(page)
  await expect(c).toBeVisible()
  await page.getByTestId('composer-video-file').setInputFiles(file)
  await expect(c.getByTestId('composer-video-thumb')).toBeVisible({ timeout: 20_000 })
  await expect(c.getByTestId('composer-video-processing')).toHaveCount(0)
  if (text) await c.getByTestId('composer-text').fill(text)
  await c.getByTestId('composer-publish').click()
  await expect(composer(page)).toHaveCount(0, { timeout: 20_000 })
  await mineCards(page).first().click()
  await expect(page).toHaveURL(/\/plaza\/[^/]+$/)
}

/** 当前浏览器能否解演示 MP4（H.264 baseline） */
const canH264 = (page: Page) =>
  page.evaluate(() => document.createElement('video').canPlayType('video/mp4; codecs="avc1.42E01E"') !== '')

const frameOf = (page: Page) => page.getByTestId('post-video-frame')
/** 右下角时长角标（MediaBadge）：出画面前才存在；控件里的已播时间不算 */
const badge = (page: Page) => frameOf(page).locator('span.pointer-events-none.tnum').filter({ hasText: /^\d+:\d\d$/ })
const videoOf = (page: Page) => page.getByTestId('post-video-player')
const currentTime = (page: Page) => videoOf(page).evaluate((v: HTMLVideoElement) => v.currentTime)
const isPaused = (page: Page) => videoOf(page).evaluate((v: HTMLVideoElement) => v.paused)

/** 画面真的在：有 src、readyState >= 2 */
const expectPicture = (page: Page) =>
  expect
    .poll(() => videoOf(page).evaluate((v: HTMLVideoElement) => v.getAttribute('src') !== null && v.readyState >= 2 && v.videoWidth > 0), { timeout: 15_000 })
    .toBe(true)
const expectPlaying = async (page: Page) => {
  await expect(frameOf(page)).toHaveAttribute('data-playing', 'true', { timeout: 15_000 })
  const t0 = await currentTime(page)
  await expect.poll(() => currentTime(page), { timeout: 10_000 }).toBeGreaterThan(t0 + 0.3)
}
const expectPaused = async (page: Page) => {
  await expect(frameOf(page)).toHaveAttribute('data-playing', 'false', { timeout: 10_000 })
  await expect.poll(() => isPaused(page), { timeout: 5_000 }).toBe(true)
}

/** 控件被收起时点不到；先让播放器重新获得焦点（onFocus 唤醒控件） */
const wake = (page: Page) => frameOf(page).evaluate((el: HTMLElement) => { el.blur(); el.focus() })

/** 把详情页所有滚动容器滚到 top */
const scrollTo = (page: Page, top: number) =>
  page.evaluate((y) => {
    const scrollers = [document.scrollingElement, ...document.querySelectorAll('main, [data-scroll-root]')].filter(Boolean)
    for (const el of scrollers) (el as Element).scrollTop = y
  }, top)

const LONG_TEXT = Array.from({ length: 70 }, (_, i) => `第 ${i + 1} 行，用来把详情页撑得能滚动`).join('\n').slice(0, 990)

test('P1. 进详情静音自动播放：muted、currentTime 前进、出画面后 contain 加纯黑底，展示框尺寸前后不变', async ({ page }, testInfo) => {
  await openOwnVideo(page, MID)
  const frame = frameOf(page)
  await expect(frame).toBeVisible()
  await expect(frame).toHaveAttribute('data-mode', /cover|contain/)
  const before = await frame.boundingBox()
  expect(before).not.toBeNull()
  // 出画面前（data-mode=cover）播放器本身 opacity 为 0；同一次读取里判断，避免与出画面竞争。若已出画面则此项不适用
  const preReveal = await frame.evaluate((f: HTMLElement) => {
    const v = f.querySelector('[data-testid="post-video-player"]') as HTMLElement
    return { mode: f.getAttribute('data-mode'), opacity: getComputedStyle(v).opacity }
  })
  if (preReveal.mode === 'cover') expect(preReveal.opacity, '出画面前播放器 opacity 为 0').toBe('0')
  await expectPicture(page)
  const video = videoOf(page)
  expect(await video.evaluate((v: HTMLVideoElement) => v.muted), '静音自动播放').toBe(true)
  await expectPlaying(page)
  await expect(frame).toHaveAttribute('data-mode', 'contain', { timeout: 10_000 })
  await expect(video).toHaveCSS('object-fit', 'contain')
  await expect(frame).toHaveCSS('background-color', 'rgb(0, 0, 0)')
  expect(await video.evaluate((v: HTMLVideoElement) => v.loop)).toBe(true)
  // 返工后：播放器 200ms 淡入到 opacity 1；封面帧不再淡出，出画面后 visibility: hidden（opacity 一直是 1）
  await expect(video).toHaveCSS('opacity', '1', { timeout: 3_000 })
  await expect(page.getByTestId('post-video-cover')).toHaveCSS('visibility', 'hidden', { timeout: 3_000 })
  await expect(page.getByTestId('post-video-cover')).toBeHidden()
  const after = await frame.boundingBox()
  expect(after!.width).toBeCloseTo(before!.width, 0)
  expect(after!.height).toBeCloseTo(before!.height, 0)
  await shot(page, testInfo, 'player-autoplay')
  await noOverflow(page)
})

test('P2. 滚出视口暂停、滚回续播；手动暂停后滚出再滚回不续播', async ({ page }) => {
  await openOwnVideo(page, MID, LONG_TEXT)
  await expectPicture(page)
  await expectPlaying(page)
  // 页面要真的能滚动，否则这条没意义
  const scrollable = await page.evaluate(() => {
    const els = [document.scrollingElement, ...document.querySelectorAll('main, [data-scroll-root]')].filter(Boolean) as Element[]
    return els.some((el) => el.scrollHeight - el.clientHeight > 600)
  })
  expect(scrollable, '详情页需可滚动').toBe(true)

  await scrollTo(page, 1e6)
  await expect(frameOf(page)).not.toBeInViewport()
  await expectPaused(page)
  await scrollTo(page, 0)
  await expect(frameOf(page)).toBeInViewport({ ratio: 0.5 })
  await expectPlaying(page) // 续播

  // 手动暂停
  await wake(page)
  await page.getByTestId('post-video-toggle').click()
  await expectPaused(page)
  await scrollTo(page, 1e6)
  await expect(frameOf(page)).not.toBeInViewport()
  await scrollTo(page, 0)
  await expect(frameOf(page)).toBeInViewport({ ratio: 0.5 })
  await page.waitForTimeout(1200)
  expect(await isPaused(page), '用户手动暂停后滚回不自动续播').toBe(true)
  await expect(frameOf(page)).toHaveAttribute('data-playing', 'false')
})

test('P3. 声音键：有音轨点一下出声、再点回静音；无音轨置灰并出现「这段视频没有声音」', async ({ page }) => {
  // 无音轨
  await openOwnVideo(page, MID)
  await expectPicture(page)
  await expectPlaying(page)
  await wake(page)
  const mute = page.getByTestId('post-video-mute')
  await expect(mute).toHaveAttribute('aria-disabled', 'true', { timeout: 15_000 })
  // 置灰：按钮本身 opacity 为 1，只有里面的 svg 是 0.4
  await expect(mute).toHaveCSS('opacity', '1')
  await expect(mute.locator('svg')).toHaveCSS('opacity', '0.4')
  await wake(page)
  await mute.click({ force: true })
  await expect(page.getByTestId('post-video-no-audio')).toHaveText('这段视频没有声音')
  expect(await videoOf(page).evaluate((v: HTMLVideoElement) => v.muted), '无音轨点声音键不改变静音').toBe(true)
  await page.getByTestId('post-back').click()
  await mineCards(page).first().waitFor()

  // 有音轨
  await page.getByTestId('plaza-compose').click()
  const c = composer(page)
  await c.getByTestId('composer-video-file').setInputFiles(AUDIO)
  await expect(c.getByTestId('composer-video-thumb')).toBeVisible({ timeout: 20_000 })
  await expect(c.getByTestId('composer-video-processing')).toHaveCount(0)
  await c.getByTestId('composer-publish').click()
  await expect(composer(page)).toHaveCount(0, { timeout: 20_000 })
  await mineCards(page).first().click()
  await expectPicture(page)
  await expectPlaying(page)
  await wake(page)
  await expect(page.getByTestId('post-video-mute')).not.toHaveAttribute('aria-disabled', 'true')
  await expect(page.getByTestId('post-video-no-audio')).toHaveCount(0)
  expect(await videoOf(page).evaluate((v: HTMLVideoElement) => v.muted)).toBe(true) // 每次进详情从静音开始
  await expect(page.getByTestId('post-video-mute')).toHaveAttribute('aria-label', '打开声音')
  await page.getByTestId('post-video-mute').click()
  await expect.poll(() => videoOf(page).evaluate((v: HTMLVideoElement) => v.muted)).toBe(false)
  await expect(page.getByTestId('post-video-mute')).toHaveAttribute('aria-label', '静音')
  await wake(page)
  await page.getByTestId('post-video-mute').click()
  await expect.poll(() => videoOf(page).evaluate((v: HTMLVideoElement) => v.muted)).toBe(true)
  // 还在播
  expect(await isPaused(page)).toBe(false)
})

test('P4. 键盘：方向键 ±5 秒、aria-valuetext 格式、空格或 K 播放暂停、M 切静音', async ({ page }) => {
  await openOwnVideo(page, AUDIO)
  await expectPicture(page)
  await expectPlaying(page)
  const frame = frameOf(page)
  await frame.focus()
  await page.keyboard.press('k')
  await expectPaused(page)
  await page.keyboard.press('Space')
  await expect(frame).toHaveAttribute('data-playing', 'true')
  await page.keyboard.press('k')
  await expectPaused(page)

  const slider = page.getByTestId('post-video-progress')
  await expect(slider).toHaveAttribute('role', 'slider')
  const t0 = await currentTime(page)
  await slider.focus()
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => currentTime(page)).toBeGreaterThan(t0 + 4.8)
  expect(await currentTime(page)).toBeLessThan(t0 + 5.2)
  const t1 = await currentTime(page)
  await expect(slider).toHaveAttribute('aria-valuetext', new RegExp(`^已播 ${Math.floor(t1)} 秒，共 1[0-9] 秒$`))
  expect(Number(await slider.getAttribute('aria-valuenow'))).toBe(Math.floor(t1))
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => currentTime(page)).toBeGreaterThan(t1 + 4.8)
  await page.keyboard.press('ArrowLeft')
  await expect.poll(() => currentTime(page)).toBeLessThan(t1 + 0.3)
  await expect(page.getByTestId('post-video-time')).toContainText('0:0')

  // 键盘 M 切静音
  await frame.focus()
  expect(await videoOf(page).evaluate((v: HTMLVideoElement) => v.muted)).toBe(true)
  await page.keyboard.press('m')
  await expect.poll(() => videoOf(page).evaluate((v: HTMLVideoElement) => v.muted)).toBe(false)
  await page.keyboard.press('m')
  await expect.poll(() => videoOf(page).evaluate((v: HTMLVideoElement) => v.muted)).toBe(true)
})

test('P5. 播放中约 2.5 秒后控件收起（mini 进度仍在），暂停时常显', async ({ page }, testInfo) => {
  await openOwnVideo(page, MID)
  await expectPicture(page)
  await expectPlaying(page)
  const controls = page.getByTestId('post-video-controls')
  await expect(controls).toHaveAttribute('data-visible', 'false', { timeout: 6_000 })
  await expect(page.getByTestId('post-video-mini-progress')).toHaveCount(1) // started && revealed 后才挂载
  await expect(page.getByTestId('post-video-mini-progress')).toHaveCSS('opacity', '1', { timeout: 2_000 })
  await shot(page, testInfo, 'player-controls-collapsed')
  await wake(page)
  await expect(controls).toHaveAttribute('data-visible', 'true')
  await expect(page.getByTestId('post-video-mini-progress')).toHaveCSS('opacity', '0', { timeout: 2_000 })
  await shot(page, testInfo, 'player-controls-visible')
  // 暂停后控件常显：等超过 2.5 秒仍可见
  await page.keyboard.press('k')
  await expectPaused(page)
  await page.waitForTimeout(3_200)
  await expect(controls).toHaveAttribute('data-visible', 'true')
  // 触控目标不小于 44
  for (const id of ['post-video-toggle', 'post-video-mute']) {
    const box = (await page.getByTestId(id).boundingBox())!
    expect(box.width, id).toBeGreaterThanOrEqual(44)
    expect(box.height, id).toBeGreaterThanOrEqual(44)
  }
})

test.describe('减弱动效', () => {
  test.use({ reducedMotion: 'reduce' })
  test('P6. reducedMotion: reduce 时不自动播，显示封面帧与播放键，点了能播', async ({ page }, testInfo) => {
    await openOwnVideo(page, MID)
    // preload=metadata：不自动播时只加载到元数据（readyState 1），画面由封面帧顶着
    await expect.poll(() => videoOf(page).evaluate((v: HTMLVideoElement) => v.getAttribute('src') !== null && v.readyState >= 1 && v.videoWidth > 0), { timeout: 15_000 }).toBe(true)
    const start = page.getByTestId('post-video-start')
    await expect(start).toBeVisible()
    await expect(frameOf(page)).toHaveAttribute('data-playing', 'false')
    await expect(frameOf(page)).toHaveAttribute('data-mode', 'cover')
    await expect(page.getByTestId('post-video-poster')).toBeVisible()
    // 减弱动效不自动播：没出画面，时长角标一直在，控件与 mini 进度不存在或未显示
    await expect(badge(page)).toBeVisible()
    await expect(page.getByTestId('post-video-mini-progress')).toHaveCount(0)
    await page.waitForTimeout(1500)
    expect(await isPaused(page), '减弱动效不自动播').toBe(true)
    expect(await currentTime(page)).toBeLessThan(0.1)
    await shot(page, testInfo, 'player-reduced-motion')
    await start.click()
    await expectPlaying(page)
    await expect(frameOf(page)).toHaveAttribute('data-mode', 'contain', { timeout: 10_000 })
    await expect(start).toHaveCount(0)
    await expect(badge(page)).toHaveCount(0) // 出画面后角标消失
  })
})

test('P7. /design 两个播放器同时只播一个：对暂停的点播放，另一个变暂停，3 秒内不反复抢', async ({ page }, testInfo) => {
  // 视口拉高，两个播放器同时有一半以上在视口里，测的才是协调器而不是「滚出视口暂停」
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 2400 })
  await page.goto('/design')
  test.skip(!(await canH264(page)), '当前浏览器解不了 H.264 演示视频')
  const players = page.getByTestId('design-video-players').getByTestId('post-video-frame')
  await expect(players).toHaveCount(2)
  const frames = [players.nth(0), players.nth(1)]
  const playing = (f: Locator) => f.getAttribute('data-playing')
  const video = (f: Locator) => f.getByTestId('post-video-player')

  await frames[0]!.evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await expect(frames[0]!).toBeInViewport({ ratio: 0.5 })
  await expect(frames[1]!).toBeInViewport({ ratio: 0.5 })
  // 两个都想自动播，协调器只放一个；等稳定后谁在播不固定
  await expect.poll(async () => (await playing(frames[0]!)) === 'true' || (await playing(frames[1]!)) === 'true', { timeout: 15_000 }).toBe(true)
  await page.waitForTimeout(800)
  const states = [await playing(frames[0]!), await playing(frames[1]!)]
  expect(states.filter((x) => x === 'true'), `开局只能一个在播: ${states.join('/')}`).toHaveLength(1)
  const pausedIdx = states[0] === 'true' ? 1 : 0
  const paused = frames[pausedIdx]!
  const other = frames[1 - pausedIdx]!
  // 暂停的那个还没 started 时没有控件，点画面本身开始
  // 返工后：controls 在 started && revealed 之前 data-visible=false（DOM 在但被点击层盖住），此时也点画面本身
  const toggle = paused.getByTestId('post-video-toggle')
  const controlsVisible = (await paused.getByTestId('post-video-controls').count()) > 0 && (await paused.getByTestId('post-video-controls').getAttribute('data-visible')) === 'true'
  if (controlsVisible) {
    await paused.evaluate((el: HTMLElement) => { el.blur(); el.focus() })
    await toggle.click()
  } else {
    await paused.click()
  }
  await expect(paused).toHaveAttribute('data-playing', 'true', { timeout: 10_000 })
  await expect(other).toHaveAttribute('data-playing', 'false', { timeout: 5_000 })
  // 3 秒内不反复抢：每 300ms 采样，同一时刻最多一个在播，且状态稳定
  const samples: string[] = []
  for (let i = 0; i < 10; i += 1) {
    const a = await playing(paused)
    const b = await playing(other)
    samples.push(`${a}/${b}`)
    expect(!(a === 'true' && b === 'true'), `同时在播: ${samples.join(' ')}`).toBe(true)
    await page.waitForTimeout(300)
  }
  expect(new Set(samples).size, `状态不应反复切换: ${samples.join(' ')}`).toBe(1)
  expect(samples[0]).toBe('true/false')
  expect(await video(paused).evaluate((v: HTMLVideoElement) => v.paused)).toBe(false)
  expect(await video(other).evaluate((v: HTMLVideoElement) => v.paused)).toBe(true)
  await shot(page, testInfo, 'design-two-players')
})

test('P8. 演示视频帖：广场卡片有封面帧与时长；进详情真实播放并循环（解不了 H.264 时走「读不出来」）', async ({ page }, testInfo) => {
  // 广场里的 4 条演示视频帖
  const videoCards = demoCards(page).filter({ has: page.getByTestId('post-video-duration') })
  await expect(videoCards).toHaveCount(4)
  const durations: string[] = []
  for (let i = 0; i < 4; i += 1) {
    const card = videoCards.nth(i)
    await card.scrollIntoViewIfNeeded()
    const img = card.locator('img').first()
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 10_000 }).toBe(true)
    durations.push((await card.getByTestId('post-video-duration').textContent()) ?? '')
  }
  expect(durations.sort()).toEqual(['0:05', '0:06', '0:06', '0:08'])
  await shot(page, testInfo, 'demo-video-cards')

  // 5 秒的投篮帖（4:3）
  const shot5 = videoCards.filter({ has: page.getByText('0:05', { exact: true }) }).first()
  await shot5.scrollIntoViewIfNeeded()
  await shot5.click()
  await expect(page).toHaveURL(/\/plaza\/[^/]+$/)
  await expect(page.getByTestId('post-video')).toHaveAttribute('data-aspect', '4:3')
  if (!(await canH264(page))) {
    // 解不了 H.264：退回封面帧加「视频读不出来了」，不抛 console error（零 console error 由夹具统一断言）
    await expect(page.getByTestId('post-video-missing')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('post-video-poster')).toBeVisible()
    return
  }
  await expectPicture(page)
  await expectPlaying(page)
  await expect(frameOf(page)).toHaveAttribute('data-mode', 'contain', { timeout: 10_000 })
  expect(await videoOf(page).evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(2)
  await shot(page, testInfo, 'demo-video-detail')
  // 循环一圈（5 秒）后仍在播：记录是否发生过回绕
  const wrapped = await videoOf(page).evaluate(
    (v: HTMLVideoElement) =>
      new Promise<boolean>((resolve) => {
        let last = v.currentTime
        let sawWrap = false
        const started = performance.now()
        const id = setInterval(() => {
          if (v.currentTime + 1 < last) sawWrap = true
          last = v.currentTime
          if (performance.now() - started > 9000) {
            clearInterval(id)
            resolve(sawWrap)
          }
        }, 100)
      }),
  )
  expect(wrapped, '5 秒视频 9 秒内应循环回绕一次').toBe(true)
  expect(await isPaused(page)).toBe(false)
  await expect(frameOf(page)).toHaveAttribute('data-playing', 'true')
  // 循环后时间会回绕，只断言「在变」
  const tEnd = await currentTime(page)
  await expect.poll(() => currentTime(page), { timeout: 5_000 }).not.toBe(tEnd)
})

test('P9. 键盘 Tab 到播放器：post-video-focus 焦点环 opacity 为 1，平时为 0', async ({ page }) => {
  await openOwnVideo(page, MID)
  await expectPicture(page)
  await expectPlaying(page)
  const ring = page.getByTestId('post-video-focus')
  await expect(ring).toHaveCSS('opacity', '0') // 鼠标或程序聚焦之外，平时不画
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  let reached = false
  for (let i = 0; i < 40 && !reached; i += 1) {
    await page.keyboard.press('Tab')
    reached = await frameOf(page).evaluate((el: HTMLElement) => document.activeElement === el)
  }
  expect(reached, 'Tab 能到达播放器').toBe(true)
  expect(await frameOf(page).evaluate((el: HTMLElement) => el.matches(':focus-visible'))).toBe(true)
  await expect(ring).toHaveCSS('opacity', '1')
  await expect(ring).toHaveAttribute('aria-hidden', 'true')
  await noOverflow(page)
})

test('P10. 视频请求慢（拖 2 秒）：封面帧期间控件 data-visible=false 且带 inert、mini 进度不存在；出画面后 inert 移除、控件出现', async ({ page }) => {
  await page.route('**/demo/plaza/*.mp4', async (route) => {
    await new Promise((r) => setTimeout(r, 2_000))
    await route.continue().catch(() => {})
  })
  const videoCards = demoCards(page).filter({ has: page.getByTestId('post-video-duration') })
  await expect(videoCards).toHaveCount(4)
  test.skip(!(await canH264(page)), '当前浏览器解不了 H.264 演示视频')
  const card = videoCards.first()
  await card.scrollIntoViewIfNeeded()
  await card.click()
  await expect(page).toHaveURL(/\/plaza\/[^/]+$/)
  const frame = frameOf(page)
  const controls = page.getByTestId('post-video-controls')
  await expect(frame).toHaveAttribute('data-mode', 'cover')
  await expect(page.getByTestId('post-video-poster')).toBeVisible()
  await expect(page.getByTestId('post-video-cover')).toBeVisible()
  await expect(controls).toHaveAttribute('data-visible', 'false')
  await expect(controls).toHaveAttribute('inert', '')
  await expect(page.getByTestId('post-video-mini-progress')).toHaveCount(0)
  await expect(badge(page)).toBeVisible() // 时长角标在
  // 请求被拖慢期间（出画面前）以上一直成立；再确认拖慢确实生效：此刻仍未出画面
  expect(await frame.getAttribute('data-mode')).toBe('cover')
  expect(await controls.evaluate((el) => el.hasAttribute('inert'))).toBe(true)
  // 出画面后 inert 移除、控件出现（播放中约 2.5 秒后会收起，所以唤醒后再看）
  await expect(frame).toHaveAttribute('data-mode', 'contain', { timeout: 20_000 })
  await expect(controls).not.toHaveAttribute('inert', /.*/)
  expect(await controls.evaluate((el) => el.hasAttribute('inert'))).toBe(false)
  await expect(page.getByTestId('post-video-poster')).toBeHidden()
  await expect(badge(page)).toHaveCount(0)
  await wake(page)
  await expect(controls).toHaveAttribute('data-visible', 'true')
})
