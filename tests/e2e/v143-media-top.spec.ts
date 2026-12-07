/**
 * V1.4-3 E2E：全屏媒体查看器（F4）、悬浮回到顶部 + 再点当前 Tab 回顶/刷新（F5），
 * 以及 V1.4-2 审查非阻塞遗留回归（评论浮层 Escape 逐层收起、透明 select 16px+、编辑去重计数）。
 * mobile（375×812 WebKit）与 desktop（1280×800 Chromium）各跑一遍。
 */
import path from 'node:path'

import type { Page } from '@playwright/test'

import { assertPrivacy, enterAsRegistered, expect, shot, storeCall, test } from './helpers'
import { allCities, composer, mineCards, noOverflow, openPlaza } from './plaza-helpers'

const FIX = path.join(process.cwd(), 'tests', 'fixtures', 'plaza')
const IMG_1 = path.join(FIX, 'port-600x800.jpg')
const IMG_2 = path.join(FIX, 'land-800x600.png')
const IMG_3 = path.join(FIX, 'square-500x500.webp')
const VIDEO_AUDIO = path.join(FIX, 'clip-audio-480x270.webm')

async function publishImages(page: Page, files: string[], text: string): Promise<void> {
  await page.getByTestId('plaza-compose').click()
  const c = composer(page)
  await expect(c).toBeVisible()
  await page.getByTestId('composer-file').setInputFiles(files)
  await expect(c.getByTestId('composer-thumb')).toHaveCount(files.length, { timeout: 20_000 })
  await c.getByTestId('composer-text').fill(text)
  await c.getByTestId('composer-publish').click()
  await expect(composer(page)).toHaveCount(0, { timeout: 20_000 })
}

async function publishVideo(page: Page, file: string, text: string): Promise<void> {
  await page.getByTestId('plaza-compose').click()
  const c = composer(page)
  await expect(c).toBeVisible()
  await page.getByTestId('composer-video-file').setInputFiles(file)
  await expect(c.getByTestId('composer-video-thumb')).toBeVisible({ timeout: 20_000 })
  await expect(c.getByTestId('composer-video-processing')).toHaveCount(0)
  await c.getByTestId('composer-text').fill(text)
  await c.getByTestId('composer-publish').click()
  await expect(composer(page)).toHaveCount(0, { timeout: 20_000 })
}

test.describe('V1.4-3 媒体查看器与回到顶部', () => {
  test('1. 卡片与详情图片查看器：切图、页码、双击缩放、下滑/Esc/返回键关闭与 URL 状态', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    await enterAsRegistered(page)
    await openPlaza(page)
    await publishImages(page, [IMG_1, IMG_2, IMG_3], '三张实拍测试全屏查看器')

    const myCard = mineCards(page).first()
    const postId = await myCard.getAttribute('data-post-id')
    expect(postId).toBeTruthy()
    await shot(page, testInfo, 'v143-plaza-card-preview-btn')

    // 卡片外层兄弟预览钮打开全屏查看器（不离开广场）
    const cardWrapper = myCard.locator('..')
    await cardWrapper.getByTestId('post-card-media-preview').click()

    const viewer = page.getByTestId('media-viewer')
    await expect(viewer).toBeVisible()
    await expect(viewer).toHaveAttribute('data-kind', 'images')
    await expect(viewer.getByTestId('media-viewer-counter')).toHaveText('1/3')
    await expect(page).toHaveURL(new RegExp(`[?&]media=${encodeURIComponent(postId!)}%3A0|[?&]media=${postId}:0`))
    await expect
      .poll(() => viewer.getByTestId('media-viewer-image').first().evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0)
    await page.waitForTimeout(280)
    await shot(page, testInfo, 'v143-media-viewer-image')

    // 键盘右方向键切图 -> 页码 2/3，URL 同步更新为 :1（replaceState 不新增历史栈）
    await page.keyboard.press('ArrowRight')
    await expect(viewer.getByTestId('media-viewer-counter')).toHaveText('2/3')
    await expect(page).toHaveURL(new RegExp(`media=.*1$`))

    // 双击图片放大 -> 2.20，再双击还原 -> 1.00
    const stage = viewer.getByTestId('media-viewer-stage')
    const activeImg = viewer.getByTestId('media-viewer-image').nth(1)
    const box = (await activeImg.boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await page.waitForTimeout(60)
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expect(stage).toHaveAttribute('data-zoom', '2.20')
    await page.waitForTimeout(320)
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await page.waitForTimeout(60)
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expect(stage).toHaveAttribute('data-zoom', '1.00')

    // 浏览器返回键（模拟安卓硬件返回）关闭查看器，不离开 /plaza
    await page.goBack()
    await expect(viewer).toHaveCount(0)
    await expect(page).toHaveURL(/\/plaza$/)

    // 点击卡片主体照常进入帖子详情
    await myCard.click()
    await expect(page).toHaveURL(new RegExp(`/plaza/${postId}$`))
    await expect(page.getByTestId('post-carousel')).toBeVisible()

    // 详情页点轮播图片打开查看器 -> URL 带 ?media=0 -> Esc 关闭且地址清掉 ?media
    await page.getByTestId('post-slide').first().click()
    await expect(viewer).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`/plaza/${postId}\\?media=0$`))
    await page.keyboard.press('Escape')
    await expect(viewer).toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(`/plaza/${postId}$`))

    // 下滑关闭手势
    await page.getByTestId('post-carousel-expand').click()
    await expect(viewer).toBeVisible()
    const stageBox = (await stage.boundingBox())!
    const sx = stageBox.x + stageBox.width / 2
    const sy = stageBox.y + stageBox.height / 2
    await page.mouse.move(sx, sy)
    await page.mouse.down()
    await page.mouse.move(sx, sy + 160, { steps: 6 })
    await page.mouse.up()
    await expect(viewer).toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(`/plaza/${postId}$`))

    // H-1 回归：查看器打开期间发生路由跳转（如点击通知/程序化导航）卸载查看器时，绝不触发 history.back() 把新路由弹回旧页
    await page.getByTestId('post-carousel-expand').click()
    await expect(viewer).toBeVisible()
    await page.evaluate(() => {
      window.history.pushState({}, '', '/messages')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await expect(viewer).toHaveCount(0)
    await page.waitForTimeout(250)
    await expect(page).toHaveURL(/\/messages/)
    await noOverflow(page)
  })

  test('2. 视频全屏查看器：原生控件、记住静音偏好、URL 与隐私合规', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    await enterAsRegistered(page)
    await openPlaza(page)
    await publishVideo(page, VIDEO_AUDIO, '视频全屏播放与静音记忆')

    const myCard = mineCards(page).first()
    const cardWrapper = myCard.locator('..')
    await cardWrapper.getByTestId('post-card-media-preview').click()

    const viewer = page.getByTestId('media-viewer')
    await expect(viewer).toBeVisible()
    await expect(viewer).toHaveAttribute('data-kind', 'video')
    const vid = viewer.getByTestId('media-viewer-video')
    await expect(vid).toBeVisible()
    await expect(vid).toHaveAttribute('controls', '')
    await expect
      .poll(() => vid.evaluate((el: HTMLVideoElement) => el.getAttribute('src') !== null && el.readyState >= 1), {
        timeout: 15_000,
      })
      .toBe(true)

    // 切换静音并确认写入 gs.settings.videoMuted
    await vid.evaluate((el: HTMLVideoElement) => {
      el.muted = true
      el.dispatchEvent(new Event('volumechange'))
    })
    await expect.poll(() => page.evaluate(() => localStorage.getItem('gs.settings.videoMuted'))).toBe('1')
    await page.waitForTimeout(260)
    await shot(page, testInfo, 'v143-media-viewer-video')

    await viewer.getByTestId('media-viewer-close').click()
    await expect(viewer).toHaveCount(0)

    // 进帖子详情，点全屏钮应继承记住的静音偏好
    await myCard.click()
    await expect(page.getByTestId('post-video-frame')).toBeVisible()
    // 唤醒控制条或直接使用出画面前的全屏钮
    await page.getByTestId('post-video-frame').focus()
    await page.getByTestId('post-video-fullscreen').click()
    await expect(viewer).toBeVisible()
    await expect.poll(() => vid.evaluate((el: HTMLVideoElement) => el.muted)).toBe(true)

    await page.keyboard.press('Escape')
    await expect(viewer).toHaveCount(0)
    await assertPrivacy(page)
  })

  test('3. 悬浮回到顶部 + 再点当前 Tab 回顶/刷新（兼容 VirtualPostFeed 不重请求）', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    await enterAsRegistered(page)
    await openPlaza(page)
    await allCities(page)

    // 注入 56 篇帖子触发 VirtualPostFeed（> 40）
    const base = Date.now() - 2 * 60 * 60_000
    await storeCall(page, 'seed', {
      visitors: [{ id: 'top-v-1', name: '回顶测试友' }],
      posts: Array.from({ length: 56 }, (_, i) => ({
        id: `top-post-${i}`,
        visitorId: 'top-v-1',
        text: `第 ${i + 1} 篇长列表测试帖，用来验证虚拟滚动与回到顶部`,
        slice: 'coffee',
        cityId: null,
        createdAt: new Date(base + i * 60_000).toISOString(),
      })),
    })

    // 刷新列表载入 56 篇并确认进入虚拟态
    await page.getByTestId('plaza-refresh-btn').click()
    await expect(page.getByTestId('post-feed')).toHaveAttribute('data-virtual', 'true', { timeout: 15_000 })
    await expect(page.getByTestId('back-to-top')).toHaveCount(0)

    // 滚动超过两屏 -> 出现悬浮回顶钮
    await page.evaluate(() => window.scrollTo(0, 2200))
    const backBtn = page.getByTestId('back-to-top')
    await expect(backBtn).toBeVisible()

    // 手机端：回顶钮位于「发起」浮钮正上方，零重叠
    if (testInfo.project.name === 'mobile') {
      const fab = page.getByRole('button', { name: '发起' })
      const [bBox, fBox] = await Promise.all([backBtn.boundingBox(), fab.boundingBox()])
      expect(bBox).not.toBeNull()
      expect(fBox).not.toBeNull()
      expect(bBox!.y + bBox!.height).toBeLessThanOrEqual(fBox!.y - 8)
    }
    // 等开屏登录轻提示自动退场后再截回顶钮与发起钮的视觉对照图
    await page.locator('[data-sonner-toast]').waitFor({ state: 'detached', timeout: 6_000 }).catch(() => undefined)
    await shot(page, testInfo, 'v143-back-to-top-plaza')

    // 点悬浮回顶钮 -> 滚回顶部，不触发刷新指示（不重请求）
    await backBtn.click()
    await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBeLessThanOrEqual(4)
    await expect(page.getByTestId('back-to-top')).toHaveCount(0)
    await expect(page.getByTestId('plaza-refresh-indicator')).toHaveCount(0)

    // 再滚下去，再点当前「广场」Tab -> 平滑回顶，不离开广场
    await page.evaluate(() => window.scrollTo(0, 2200))
    await expect(backBtn).toBeVisible()
    const plazaNav = page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '广场' })
    await plazaNav.click()
    await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBeLessThanOrEqual(4)
    await expect(page).toHaveURL(/\/plaza$/)

    // 已在顶部时再点「广场」Tab -> 触发刷新（把最新一条写入内存后点击当前 Tab 应刷出）
    await storeCall(page, 'seed', {
      visitors: [{ id: 'top-v-2', name: '新帖作者' }],
      posts: [
        {
          id: 'top-post-newest',
          visitorId: 'top-v-2',
          text: '顶部再点当前 Tab 刷出来的最新帖子',
          slice: 'coffee',
          cityId: null,
          createdAt: new Date(Date.now() + 60_000).toISOString(),
        },
      ],
    })
    await plazaNav.click()
    await expect(page.locator('[data-testid="post-card"][data-post-id="top-post-newest"]')).toBeVisible({
      timeout: 10_000,
    })
    await noOverflow(page)
  })

  test('4. V1.4-2 遗留回归：透明 select ≥16px、评论浮层 Escape 逐层收起与编辑字数去重', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    await enterAsRegistered(page)
    await openPlaza(page)

    // design-v1.4-2 中-1：广场城市透明 <select> 字号 ≥ 16px
    const cityFontSize = await page
      .getByTestId('plaza-city')
      .evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize))
    expect(cityFontSize).toBeGreaterThanOrEqual(16)

    await publishImages(page, [IMG_1], '遗留回归测试帖子')
    await mineCards(page).first().click()
    await expect(page.getByTestId('post-detail')).toBeVisible()

    // code-v1.4-2 L-1：编辑帖子正文字数只渲染一次（不重复）
    await page.getByTestId('post-more').click()
    await page.getByTestId('post-more-edit').click()
    const editModal = page.getByTestId('post-edit-sheet')
    await expect(editModal).toBeVisible()
    await expect(editModal.getByText(/\/ 1000/)).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(editModal).toHaveCount(0)

    // code-v1.4-2 M-1：手机端评论浮层打开表情面板后按 Escape 先收子面板，再按 Escape 才收评论浮层
    if (testInfo.project.name === 'mobile') {
      await page.getByTestId('comment-entry').click()
      const overlay = page.getByTestId('comment-overlay')
      await expect(overlay).toBeVisible()
      await overlay.getByTestId('gs-emoji-toggle').click()
      await expect(page.getByTestId('gs-emoji-picker')).toBeVisible()

      await page.keyboard.press('Escape')
      await expect(page.getByTestId('gs-emoji-picker')).toHaveCount(0)
      await expect(overlay).toBeVisible()

      await page.keyboard.press('Escape')
      await expect(overlay).toHaveCount(0)
    }
    await noOverflow(page)
  })
})
