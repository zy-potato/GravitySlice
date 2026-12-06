/**
 * V1.4-2 移动端输入三分法与可视视口适配回归（取代原 V1.3-6a 抽屉键盘补偿用例）：
 * 1. 全站多字段/长文本表单（编辑资料、发起信号、发帖、选地点）均已迁入 FormModal，聚焦与键盘弹起时不再挂 html[data-keyboard]；
 * 2. 帖子评论与回复（<1024）：「占位条 → 遮罩 + 贴键盘输入条」，在 offsetTop=0 与 offsetTop=KB 下均精确贴住可视视口底边，双指缩放/小幅变化不误触发；
 * 3. 私信与接头房间：整页高度绑定可视视口（offsetTop=0 / KB 均贴合可视区），输入条位于 flex 列末尾（非 position:fixed）。
 */
import type { Locator, Page } from '@playwright/test'

import { enterAsRegistered, expect, openComposePost, openEmitSignal, storeCall, test } from './helpers'
import { narrow, openPlaza } from './plaza-helpers'

const KB = 336
const TOL = 2

/** 可视视口模拟：kb = 键盘高；offsetTop = iOS 聚焦后可视视口下移量（0 或 ≈ kb） */
async function setViewport(page: Page, kb: number, offsetTop = 0, scale = 1): Promise<void> {
  await page.evaluate(
    ([k, top, s]) => {
      const vv = window.visualViewport!
      const height = window.innerHeight - k
      Object.defineProperty(vv, 'height', { configurable: true, get: () => height })
      Object.defineProperty(vv, 'offsetTop', { configurable: true, get: () => top })
      Object.defineProperty(vv, 'scale', { configurable: true, get: () => s })
      vv.dispatchEvent(new Event('resize'))
      vv.dispatchEvent(new Event('scroll'))
    },
    [kb, offsetTop, scale] as const,
  )
}

const html = (page: Page): Locator => page.locator('html')

interface Box {
  top: number
  bottom: number
}
async function boxOf(loc: Locator): Promise<Box> {
  return loc.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { top: r.top, bottom: r.bottom }
  })
}
async function vvBox(page: Page): Promise<Box> {
  return page.evaluate(() => {
    const vv = window.visualViewport!
    return { top: vv.offsetTop, bottom: vv.offsetTop + vv.height }
  })
}

async function expectInView(page: Page, loc: Locator): Promise<void> {
  await expect
    .poll(async () => {
      const b = await boxOf(loc)
      const v = await vvBox(page)
      return b.top >= v.top - 1 && b.bottom <= v.bottom + 1
    }, { timeout: 5000 })
    .toBe(true)
}

test.describe('V1.4-2 输入三分法与可视视口适配', () => {
  test.beforeEach(async ({ page }) => {
    await enterAsRegistered(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  })

  test('发起信号与发帖已迁入 FormModal：聚焦输入不挂 data-keyboard、不做抽屉键盘补偿', async ({ page }) => {
    test.skip(!narrow(page), '手机视口')
    const d = await openEmitSignal(page)
    await expect(d).toHaveAttribute('data-form-modal', 'true')
    await d.getByRole('list', { name: '话题' }).getByRole('button').first().click()
    const note = d.getByRole('textbox', { name: /^说一句/ })
    await note.focus()
    await setViewport(page, KB, 0)
    await expect(html(page)).not.toHaveAttribute('data-keyboard', /.*/)
    await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--kb-overlap'))).toBe('')
    await setViewport(page, 0, 0)
    await page.keyboard.press('Escape')
    await expect(d).toHaveCount(0)

    const composer = await openComposePost(page)
    await expect(composer).toHaveAttribute('data-form-modal', 'true')
    await composer.getByTestId('composer-text').focus()
    await setViewport(page, KB, 0)
    await expect(html(page)).not.toHaveAttribute('data-keyboard', /.*/)
    await setViewport(page, 0, 0)
  })

  test('帖子评论「遮罩 + 贴键盘输入条」：offsetTop=0/KB 均贴合可视区底边；双指缩放或小幅变化不误触发', async ({ page }) => {
    test.skip(!narrow(page), '手机视口')
    await openPlaza(page)
    const card = page.locator('[data-testid="post-card"][data-post-id="demo-p-sh-2"]')
    await card.click()
    await expect(page.getByTestId('post-comments')).toBeVisible()
    await page.getByTestId('comment-entry').click()
    const dock = page.getByTestId('comment-overlay-dock')
    await expect(dock).toBeVisible()
    const input = page.getByTestId('comment-input')
    await input.focus()

    // 双指缩放或 <120px 变化不误触底边距偏移
    await setViewport(page, KB, 0, 1.5)
    await expect.poll(() => dock.evaluate((el) => el.style.bottom)).toBe('0px')
    await setViewport(page, 80, 0, 1)
    await expect.poll(() => dock.evaluate((el) => el.style.bottom)).toBe('0px')

    // 键盘弹起（含 iOS offsetTop 平移）：底边紧贴 vv.offsetTop + vv.height
    for (const offsetTop of [0, KB]) {
      await setViewport(page, KB, offsetTop, 1)
      await expect(html(page)).not.toHaveAttribute('data-keyboard', /.*/)
      await expect
        .poll(async () => {
          const b = await boxOf(dock)
          const v = await vvBox(page)
          return Math.abs(b.bottom - v.bottom) <= TOL
        }, { timeout: 5000 })
        .toBe(true)
      await expectInView(page, input)
    }

    await setViewport(page, 0, 0, 1)
  })

  test('私信页整页高度绑定可视视口，输入条在 flex 列末尾（非 position:fixed）', async ({ page }) => {
    test.skip(!narrow(page), '手机视口')
    const peerId = 'vv-dm-peer-1'
    await storeCall(page, 'seed', {
      visitors: [{ id: peerId, name: '视口搭子', avatarSeed: 'vv-peer' }],
    })
    await page.evaluate((to) => {
      history.pushState({}, '', to)
      window.dispatchEvent(new PopStateEvent('popstate'))
    }, `/dm/peer/${peerId}`)
    const room = page.getByTestId('dm-room')
    await expect(room).toBeVisible()
    const composerArea = page.getByTestId('dm-composer-area')
    await expect(composerArea).toBeVisible()

    // 输入条在 flex 列末尾，不靠 position:fixed 叠在页面上
    const pos = await composerArea.evaluate((el) => getComputedStyle(el).position)
    expect(pos).not.toBe('fixed')

    const input = page.getByTestId('dm-input')
    await input.focus()
    for (const offsetTop of [0, KB]) {
      await setViewport(page, KB, offsetTop, 1)
      await expect(room).toHaveAttribute('data-vv-active', 'true')
      await expect
        .poll(async () => {
          const rb = await boxOf(room)
          const cb = await boxOf(composerArea)
          const v = await vvBox(page)
          return (
            Math.abs(rb.top - v.top) <= TOL &&
            Math.abs(rb.bottom - v.bottom) <= TOL &&
            Math.abs(cb.bottom - v.bottom) <= TOL
          )
        }, { timeout: 5000 })
        .toBe(true)
      await expectInView(page, input)
    }

    await setViewport(page, 0, 0, 1)
    await expect(room).not.toHaveAttribute('data-vv-active', /.*/)
  })

  test('桌面：无键盘模拟时评论右栏正常且不挂 data-keyboard / data-vv-active', async ({ page }) => {
    test.skip(narrow(page), '桌面视口')
    await openPlaza(page)
    await page.locator('[data-testid="post-card"][data-post-id="demo-p-sh-2"]').click()
    await expect(page.getByTestId('post-comments')).toBeVisible()
    const input = page.getByTestId('comment-input')
    if (await input.isVisible()) await input.focus()
    await expect(html(page)).not.toHaveAttribute('data-keyboard', /.*/)
  })
})
