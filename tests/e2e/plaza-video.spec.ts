/**
 * M3.5-2b 广场帖子视频 E2E（local 模式，DATA §23.2）。mobile（webkit 375）与 desktop（chromium 1280）各跑一遍。
 * 视频 fixture 由 tests/fixtures/plaza/make-videos.mjs 生成（WebM，几十 KB）；超 50MB 的文件在用例里现造 buffer，不进仓库。
 */
import fs from 'node:fs'
import path from 'node:path'

import type { Locator, Page } from '@playwright/test'

import { enterAsRegistered, expect, recordTiming, shot, test } from './helpers'
import { cards, composer, mineCards, narrow, noOverflow, openPlaza, plazaDbCounts } from './plaza-helpers'

const FIX = path.join(process.cwd(), 'tests', 'fixtures', 'plaza')
const VIDEOS = {
  portrait: path.join(FIX, 'clip-portrait-360x640.webm'), // 3 秒
  landscape: path.join(FIX, 'clip-landscape-640x360.webm'), // 3 秒
  mid: path.join(FIX, 'clip-mid-480x270.webm'), // 20 秒
  long: path.join(FIX, 'clip-long-160x90.webm'), // 75 秒
}

test.beforeEach(async ({ page }) => {
  await enterAsRegistered(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  await openPlaza(page)
})

const addVideo = async (page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }): Promise<Locator> => {
  await page.getByTestId('plaza-compose').click()
  const c = composer(page)
  await expect(c).toBeVisible()
  await page.getByTestId('composer-video-file').setInputFiles(file)
  return c
}
const waitThumb = async (c: Locator) => {
  await expect(c.getByTestId('composer-video-thumb')).toBeVisible({ timeout: 20_000 })
  await expect(c.getByTestId('composer-video-processing')).toHaveCount(0)
}
const postId = async (card: Locator) => (await card.getAttribute('data-post-id')) ?? ''
const coverLoaded = (card: Locator) =>
  expect.poll(() => card.locator('img').first().evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 10_000 }).toBe(true)
/** 卡片封面图的字节摘要（blob 地址在页面内可取） */
const coverHash = (card: Locator) =>
  card.locator('img').first().evaluate(async (el: HTMLImageElement) => {
    const buf = await (await fetch(el.src)).arrayBuffer()
    const digest = await crypto.subtle.digest('SHA-256', buf)
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
  })
const publishDraft = async (page: Page, c: Locator) => {
  await c.getByTestId('composer-publish').click()
  await expect(composer(page)).toHaveCount(0, { timeout: 20_000 })
}
const waitPlayable = (video: Locator) =>
  expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState >= 1 && v.videoWidth > 0), { timeout: 15_000 }).toBe(true)

test('V1. 只有视频（无字）不动焦点直接发：卡片有封面帧与时长；详情能播放；刷新后仍在', async ({ page }, testInfo) => {
  const c = await addVideo(page, VIDEOS.portrait)
  await waitThumb(c)
  await expect(c.getByTestId('composer-video-thumb')).toContainText('0:03')
  await shot(page, testInfo, 'video-composer-draft')
  await publishDraft(page, c)

  const card = mineCards(page).first()
  await expect(mineCards(page)).toHaveCount(1)
  await expect(card.getByTestId('post-video-duration')).toHaveText('0:03')
  await coverLoaded(card)
  await shot(page, testInfo, 'video-card')
  expect(await plazaDbCounts(page), '视频与封面帧都写进本机库').toMatchObject({ images: 2, posts: 1 })

  const id = await postId(card)
  await card.click()
  await expect(page).toHaveURL(/\/plaza\/[^/]+$/)
  await expect(page.getByTestId('post-video')).toHaveAttribute('data-aspect', '3:4') // 9:16 → 3:4
  const player = page.getByTestId('post-video-player')
  await expect(player).toBeVisible()
  await waitPlayable(player)
  await expect(page.getByTestId('post-video-missing')).toHaveCount(0)
  // M3.5-2c：不再用原生 controls，进详情静音自动播放（原断言「有 controls、不自动播放」随 DATA §24.2 作废）
  await expect(player).not.toHaveAttribute('controls', /.*/)
  const frame = page.getByTestId('post-video-frame')
  await expect(frame).toHaveAttribute('data-playing', 'true', { timeout: 10_000 })
  await expect(frame).toHaveAttribute('data-mode', 'contain', { timeout: 10_000 })
  await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 10_000 }).toBeGreaterThan(0.2)
  await shot(page, testInfo, 'video-detail')

  // 刷新后卡片与详情仍在
  await page.goto('/plaza')
  await page.reload()
  await expect(mineCards(page)).toHaveCount(1)
  await expect(mineCards(page).first().getByTestId('post-video-duration')).toHaveText('0:03')
  await coverLoaded(mineCards(page).first())
  await page.goto(`/plaza/${id}`)
  await waitPlayable(page.getByTestId('post-video-player'))
  await expect(page.getByTestId('post-video-missing')).toHaveCount(0)
})

test('V2. 改比例、拖焦点、换封面帧后发布：详情 data-aspect 与 object-position 正确，封面与默认帧不同', async ({ page }, testInfo) => {
  // 先发一条默认封面的对照帖
  let c = await addVideo(page, VIDEOS.portrait)
  await waitThumb(c)
  await publishDraft(page, c)
  const refCard = mineCards(page).first()
  await coverLoaded(refCard)
  const defaultHash = await coverHash(refCard)

  c = await addVideo(page, VIDEOS.portrait)
  await waitThumb(c)
  await c.getByTestId('composer-video-thumb').click()
  const frame = page.getByTestId('composer-video-frame')
  await expect(frame).toBeVisible()
  await expect(frame).toHaveAttribute('data-aspect', '3:4')
  await expect(page.getByTestId('composer-video-reset')).toHaveAttribute('aria-disabled', 'true')
  // 改比例 1:1
  await page.getByTestId('composer-aspect').locator('[data-aspect="1:1"]').click()
  await expect(frame).toHaveAttribute('data-aspect', '1:1')
  // 拖焦点：画面是竖的，1:1 框里上下有裁掉的部分，向上拖
  const box = (await frame.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - box.height * 0.3, { steps: 8 })
  await page.mouse.up()
  const dragged = await page.getByTestId('composer-video-preview').evaluate((v) => (v as HTMLVideoElement).style.objectPosition)
  expect(dragged, '拖动后焦点应偏离居中').not.toBe('50% 50%')
  await expect(page.getByTestId('composer-video-reset')).not.toHaveAttribute('aria-disabled', 'true')
  // 换封面帧
  await page.getByTestId('composer-video-poster-range').fill('1500')
  await expect(page.getByTestId('composer-video-poster-time')).toContainText('1')
  await shot(page, testInfo, 'video-editor')
  await page.getByTestId('composer-video-done').click()
  await expect(c.getByTestId('composer-video-thumb')).toBeVisible()
  await publishDraft(page, c)

  const card = mineCards(page).first()
  await expect(mineCards(page)).toHaveCount(2)
  await coverLoaded(card)
  expect(await coverHash(card), '换帧后封面应不同于默认帧').not.toBe(defaultHash)
  const cardPos = await card.locator('img').first().evaluate((el) => (el as HTMLImageElement).style.objectPosition)
  expect(cardPos).toBe(dragged)
  await card.click()
  await expect(page.getByTestId('post-video')).toHaveAttribute('data-aspect', '1:1')
  // M3.5-2c：焦点现在落在封面帧 <img>（post-video-poster，cover）；<video> 播出画面后是 contain，不带 object-position
  const detailPos = await page.getByTestId('post-video-poster').evaluate((v) => (v as HTMLImageElement).style.objectPosition)
  expect(detailPos).toBe(dragged)
  await expect(page.getByTestId('post-video-player')).toHaveCSS('object-fit', 'contain')
  const ratio = await page.getByTestId('post-video').locator('> div').evaluate((el) => el.getBoundingClientRect().width / el.getBoundingClientRect().height)
  expect(ratio).toBeCloseTo(1, 1)
})

test('V2b. 复位回到居中；键盘方向键可调焦点', async ({ page }) => {
  const c = await addVideo(page, VIDEOS.portrait)
  await waitThumb(c)
  await c.getByTestId('composer-video-thumb').click()
  const frame = page.getByTestId('composer-video-frame')
  const preview = page.getByTestId('composer-video-preview')
  await frame.focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  expect(await preview.evaluate((v) => (v as HTMLVideoElement).style.objectPosition)).not.toBe('50% 50%')
  await page.getByTestId('composer-video-reset').click()
  expect(await preview.evaluate((v) => (v as HTMLVideoElement).style.objectPosition)).toBe('50% 50%')
})

test('V3. 四种拒绝提示：类型、>50MB、解不了、>60 秒；原因写在 composer-pick-note，不进草稿，也不弹出 toast', async ({ page }, testInfo) => {
  await page.getByTestId('plaza-compose').click()
  const c = composer(page)
  await expect(c).toBeVisible()
  const input = page.getByTestId('composer-video-file')
  const note = c.getByTestId('composer-pick-note')
  const none = async () => {
    await expect(c.getByTestId('composer-video-thumb')).toHaveCount(0)
    await expect(c.getByTestId('composer-video-processing')).toHaveCount(0)
    await expect(c.getByTestId('composer-thumb')).toHaveCount(0)
  }

  await input.setInputFiles({ name: 'a.avi', mimeType: 'video/x-msvideo', buffer: Buffer.from('not a video') })
  await expect(note).toHaveText('只支持 MP4、MOV、WebM 视频')
  await none()

  // 51MB 的稀疏文件，运行时现造（超过 setInputFiles 的 buffer 上限，所以走路径），不进仓库
  const big = testInfo.outputPath('big.mp4')
  fs.writeFileSync(big, '')
  fs.truncateSync(big, 51 * 1024 * 1024)
  await input.setInputFiles(big)
  await expect(note).toHaveText('视频不能超过 50MB')
  await none()

  await input.setInputFiles({ name: 'broken.webm', mimeType: 'video/webm', buffer: Buffer.from('this is not a webm file at all') })
  await expect(note).toHaveText('这个视频在本浏览器里放不了，换成 MP4 试试', { timeout: 20_000 })
  await none()

  await input.setInputFiles(VIDEOS.long)
  await expect(note).toHaveText('视频最长 60 秒', { timeout: 20_000 })
  await none()

  // 提示是内联的，不是 toast
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
  // 选了合规的之后，提示被清掉
  await input.setInputFiles(VIDEOS.landscape)
  await waitThumb(c)
  await expect(note).toHaveCount(0)
})

test('V4. 图片与视频入口互斥：选了视频后加图被挡并说明，删掉后恢复；选了图片后加视频被挡', async ({ page }) => {
  const c = await addVideo(page, VIDEOS.landscape)
  await waitThumb(c)
  await expect(c.getByTestId('composer-media-note')).toContainText('图片和视频只能选一种')
  await expect(c.getByTestId('composer-add-image')).toHaveAttribute('aria-disabled', 'true')
  await expect(c.getByTestId('composer-add-video')).toHaveCount(0) // 已有视频：加视频格子让位
  await page.getByTestId('composer-file').setInputFiles(path.join(FIX, 'land-800x600.png'))
  await expect(c.getByTestId('composer-pick-note')).toHaveText('先删掉视频再加图')
  await expect(c.getByTestId('composer-thumb')).toHaveCount(0)
  await expect(c.getByTestId('composer-video-thumb')).toHaveCount(1)
  // 再选一段视频：一篇只能一段
  await page.getByTestId('composer-video-file').setInputFiles(VIDEOS.portrait)
  await expect(c.getByTestId('composer-pick-note')).toHaveText('一篇只能放一段视频')
  await expect(c.getByTestId('composer-video-thumb')).toHaveCount(1)
  // 删掉视频后图片入口恢复
  await c.getByTestId('composer-video-thumb-remove').click()
  await expect(c.getByTestId('composer-video-thumb')).toHaveCount(0)
  await expect(c.getByTestId('composer-add-image')).not.toHaveAttribute('aria-disabled', 'true')
  await expect(c.getByTestId('composer-add-video')).not.toHaveAttribute('aria-disabled', 'true')
  await page.getByTestId('composer-file').setInputFiles(path.join(FIX, 'land-800x600.png'))
  await expect(c.getByTestId('composer-thumb')).toHaveCount(1, { timeout: 15_000 })
  // 选了图片后加视频被挡
  await expect(c.getByTestId('composer-add-video')).toHaveAttribute('aria-disabled', 'true')
  await page.getByTestId('composer-video-file').setInputFiles(VIDEOS.landscape)
  await expect(c.getByTestId('composer-pick-note')).toHaveText('先删掉图片再加视频')
  await expect(c.getByTestId('composer-video-thumb')).toHaveCount(0)
  await c.getByTestId('composer-thumb-remove').first().click({ force: true })
  await expect(c.getByTestId('composer-thumb')).toHaveCount(0)
  await expect(c.getByTestId('composer-add-video')).not.toHaveAttribute('aria-disabled', 'true')
})

test('V5. 写不下（?simulate=quota）：抽屉不关、草稿保留、提示「本机空间不够，视频没存下」、广场没多帖子、IndexedDB 没残留', async ({ page }) => {
  await page.goto('/plaza?simulate=quota')
  await expect(cards(page).first()).toBeVisible()
  const before = await cards(page).count()
  const c = await addVideo(page, VIDEOS.portrait)
  await waitThumb(c)
  await c.getByTestId('composer-publish').click()
  await expect(c.getByTestId('composer-error')).toHaveText('本机空间不够，视频没存下', { timeout: 20_000 })
  await expect(c.getByTestId('composer-error')).toHaveAttribute('role', 'alert')
  await expect(composer(page)).toBeVisible()
  await expect(c.getByTestId('composer-video-thumb')).toBeVisible() // 草稿原样保留
  expect(await plazaDbCounts(page)).toMatchObject({ images: 0, posts: 0 })
  // 关掉抽屉：广场没有多出帖子
  await page.keyboard.press('Escape')
  await expect(composer(page)).toHaveCount(0)
  await expect(mineCards(page)).toHaveCount(0)
  await expect(cards(page)).toHaveCount(before)
  expect(await plazaDbCounts(page)).toMatchObject({ images: 0, posts: 0 })
})

test('V6. 删视频帖：库里视频与封面帧都清掉，刷新后不回来', async ({ page }) => {
  const c = await addVideo(page, VIDEOS.landscape)
  await waitThumb(c)
  await publishDraft(page, c)
  expect(await plazaDbCounts(page)).toMatchObject({ images: 2, posts: 1 })
  await mineCards(page).first().click()
  await page.getByTestId('post-delete').click()
  await page.getByTestId('post-delete-confirm').click()
  await expect(page).toHaveURL(/\/plaza$/)
  await expect(mineCards(page)).toHaveCount(0)
  expect(await plazaDbCounts(page)).toMatchObject({ images: 0, posts: 0 })
  await page.reload()
  await expect(cards(page).first()).toBeVisible()
  await expect(mineCards(page)).toHaveCount(0)
})

test('V7. 选了视频后「发布」按钮不被遮住、可点击；界面无横向溢出', async ({ page }, testInfo) => {
  const c = await addVideo(page, VIDEOS.portrait)
  await waitThumb(c)
  const publishBtn = c.getByTestId('composer-publish')
  await expect(publishBtn).toBeInViewport({ ratio: 1 })
  const covered = await publishBtn.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    return !(top && (top === el || el.contains(top)))
  })
  expect(covered, '发布按钮中心点被别的元素盖住').toBe(false)
  if (narrow(page)) expect(page.viewportSize()!.width).toBe(375)
  await shot(page, testInfo, 'video-composer-publish')
  await noOverflow(page)
})

test('V8. 计时：从点「发帖」到视频帖出现在广场 < 10 秒（本机，3 秒视频）', async ({ page }, testInfo) => {
  const t0 = Date.now()
  const c = await addVideo(page, VIDEOS.portrait)
  await waitThumb(c)
  await publishDraft(page, c)
  await expect(mineCards(page)).toHaveCount(1)
  const ms = Date.now() - t0
  recordTiming(testInfo, '发视频帖到出现在广场', ms)
  expect(ms).toBeLessThan(10_000)
})

test('V9. 封面帧滑杆（20 秒视频）：step=100、默认值，圆钮、时间文字、aria-valuetext 三处一致，按键后同步', async ({ page }) => {
  const c = await addVideo(page, VIDEOS.mid)
  await waitThumb(c)
  await expect(c.getByTestId('composer-video-thumb')).toContainText('0:2')
  await c.getByTestId('composer-video-thumb').click()
  const range = page.getByTestId('composer-video-poster-range')
  const time = page.getByTestId('composer-video-poster-time')
  const fmt = (ms: number) => {
    const t = Math.floor(ms / 100)
    const s = Math.floor(t / 10)
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}.${t % 10}`
  }
  const state = async () => {
    const v = Number(await range.inputValue())
    return { v, time: (await time.textContent()) ?? '', valuetext: (await range.getAttribute('aria-valuetext')) ?? '', fill: await range.evaluate((el) => (el as HTMLElement).style.getPropertyValue('--fill')) }
  }
  await expect(range).toHaveAttribute('step', '100')
  await expect(range).toBeEnabled()
  const max = Number(await range.getAttribute('max'))
  expect(max).toBeGreaterThan(15_000)
  const same = async (expectedV?: number) => {
    const s = await state()
    if (expectedV !== undefined) expect(s.v).toBe(expectedV)
    expect(s.v % 100, '值是 100 的整数倍').toBe(0)
    expect(s.time).toBe(fmt(s.v))
    expect(s.valuetext).toBe(`第 ${(s.v / 1000).toFixed(1)} 秒`)
    expect(parseFloat(s.fill)).toBeCloseTo((s.v / max) * 100, 1)
    return s.v
  }
  const v0 = await same(100) // 默认封面帧 0.1 秒
  await range.focus()
  await page.keyboard.press('ArrowRight')
  expect(await same()).toBe(v0 + 100)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  expect(await same()).toBe(v0 + 300)
  await page.keyboard.press('ArrowLeft')
  expect(await same()).toBe(v0 + 200)
  await page.keyboard.press('End')
  const end = await same()
  expect(end).toBeLessThanOrEqual(max)
  expect(max - end).toBeLessThan(100) // 最远停在向下取整的那一格
  await page.keyboard.press('Home')
  await same(0)
})

test('V10. 手机详情滚到底：「删除」可点、不被「发起」浮钮挡住', async ({ page }, testInfo) => {
  const c = await addVideo(page, VIDEOS.landscape)
  await waitThumb(c)
  await publishDraft(page, c)
  await mineCards(page).first().click()
  await expect(page.getByTestId('post-owner')).toBeVisible()
  await page.evaluate(() => {
    const scroller = [document.scrollingElement, ...document.querySelectorAll('main, [data-scroll-root]')].filter(Boolean)
    for (const el of scroller) (el as Element).scrollTop = 1e6
  })
  const del = page.getByTestId('post-delete')
  await expect(del).toBeInViewport({ ratio: 1 })
  const covered = await del.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    return !(top && (top === el || el.contains(top)))
  })
  expect(covered, '删除被别的元素盖住').toBe(false)
  await shot(page, testInfo, 'video-detail-bottom')
  await del.click() // 真点：被盖住会超时
  await expect(page.getByTestId('post-delete-confirm')).toBeVisible()
})

test('V11. 单个视频视图（R1）：展示框 composer-video-preview 有 src 且 readyState >= 2；滑杆选帧后 currentTime 跟着变', async ({ page }) => {
  const c = await addVideo(page, VIDEOS.mid)
  await waitThumb(c)
  await c.getByTestId('composer-video-thumb').click()
  const preview = page.getByTestId('composer-video-preview')
  await expect(preview).toHaveAttribute('src', /^blob:/)
  await expect.poll(() => preview.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 10_000 }).toBeGreaterThanOrEqual(2)
  await expect(preview).toHaveCSS('opacity', '1')
  const range = page.getByTestId('composer-video-poster-range')
  const at = (v: number) => expect.poll(() => preview.evaluate((el: HTMLVideoElement) => el.currentTime), { timeout: 10_000 }).toBeCloseTo(v, 0)
  await range.fill('10000')
  await at(10)
  await range.fill('15000')
  await at(15)
  // 返回再进（重新挂载）仍有画面
  await page.getByRole('button', { name: '返回发帖' }).click()
  await expect(c.getByTestId('composer-video-thumb')).toBeVisible()
  await c.getByTestId('composer-video-thumb').click()
  await expect(preview).toHaveAttribute('src', /^blob:/)
  await expect.poll(() => preview.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 10_000 }).toBeGreaterThanOrEqual(2)
})

test('V12. 详情连进两次都能播放；离开详情后页面没有残留 <video>', async ({ page }) => {
  const c = await addVideo(page, VIDEOS.portrait)
  await waitThumb(c)
  await publishDraft(page, c)
  for (let i = 0; i < 2; i += 1) {
    await mineCards(page).first().click()
    const player = page.getByTestId('post-video-player')
    await waitPlayable(player)
    await expect(player).toHaveAttribute('src', /^blob:/)
    await player.evaluate((v: HTMLVideoElement) => {
      v.muted = true
      return v.play()
    })
    await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 10_000 }).toBeGreaterThan(0.2)
    await page.getByTestId('post-back').click()
    await expect(mineCards(page)).toHaveCount(1)
    await expect(page.locator('video')).toHaveCount(0)
  }
  // 抽屉关闭后也没有残留
  await expect(composer(page)).toHaveCount(0)
})

test('V13. 拖动改焦点后「复位」可用（非 aria-disabled、不透明度 1、颜色不比可用态淡），点复位回居中后变不可用', async ({ page }) => {
  const c = await addVideo(page, VIDEOS.portrait)
  await waitThumb(c)
  await c.getByTestId('composer-video-thumb').click()
  const frame = page.getByTestId('composer-video-frame')
  const reset = page.getByTestId('composer-video-reset')
  const preview = page.getByTestId('composer-video-preview')
  const look = () => reset.evaluate((el) => ({ opacity: getComputedStyle(el).opacity, color: getComputedStyle(el).color }))
  await expect(reset).toHaveAttribute('aria-disabled', 'true')
  const disabled = await look()
  expect(disabled.opacity).toBe('0.4')
  const box = (await frame.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - box.height * 0.25, { steps: 6 })
  await page.mouse.up()
  expect(await preview.evaluate((v) => (v as HTMLVideoElement).style.objectPosition)).not.toBe('50% 50%')
  await expect(reset).not.toHaveAttribute('aria-disabled', 'true')
  await expect.poll(async () => (await look()).opacity).toBe('1')
  console.log('[reset 外观]', JSON.stringify({ disabled, enabled: await look() }))
  await reset.click()
  expect(await preview.evaluate((v) => (v as HTMLVideoElement).style.objectPosition)).toBe('50% 50%')
  await expect(reset).toHaveAttribute('aria-disabled', 'true')
  await expect.poll(async () => (await look()).opacity).toBe('0.4')
})
