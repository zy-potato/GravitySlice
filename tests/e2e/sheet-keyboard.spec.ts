/**
 * V1.3-6a T5：底部抽屉与贴底输入条的手机软键盘适配（useKeyboardInset / SheetRoot / index.css html[data-keyboard]）。
 * 模拟法：在实例上用 Object.defineProperty 改写 window.visualViewport 的 height / offsetTop / scale，再派发 resize / scroll。
 * 机制要点：文字输入框聚焦且 innerHeight - vv.height > 120 时 <html> 挂 data-keyboard；
 * 抽屉底边 = vv.offsetTop + vv.height，顶边 >= vv.offsetTop + 12，聚焦字段只滚抽屉内部滚动区。
 * 375×812 WebKit 为主；desktop（1280×800）只断言无键盘时不挂 data-keyboard、不回归。local 模式。
 */
import type { Locator, Page } from '@playwright/test'

import { enterAsRegistered, expect, openEmitSignal, test } from './helpers'
import { narrow, openPlaza } from './plaza-helpers'

const KB = 336
const TOL = 2
const TOP_GAP = 12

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
const sheet = (page: Page): Locator => page.locator('[data-vaul-drawer]')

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

/** 抽屉底边贴可视区底边（±2）、顶边离可视区顶 >= 12 */
async function expectSheetFits(page: Page): Promise<void> {
  await expect
    .poll(async () => {
      const s = await boxOf(sheet(page))
      const v = await vvBox(page)
      return Math.abs(s.bottom - v.bottom) <= TOL && s.top >= v.top + TOP_GAP - TOL
    }, { message: '抽屉底边/顶边应贴合可视区', timeout: 5000 })
    .toBe(true)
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

async function expectInsideScroller(loc: Locator): Promise<void> {
  await expect
    .poll(async () =>
      loc.evaluate((el) => {
        const box = el.closest('[data-vaul-drawer]')!
        let p = el.parentElement
        while (p && p !== box) {
          const oy = getComputedStyle(p).overflowY
          if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) break
          p = p.parentElement
        }
        const area = (!p || p === box ? box : p).getBoundingClientRect()
        const r = el.getBoundingClientRect()
        return r.top >= area.top - 1 && r.bottom <= area.bottom + 1
      }),
    )
    .toBe(true)
}

async function openProfileEdit(page: Page): Promise<Locator> {
  await page.getByRole('navigation', { name: '主导航' }).first().getByRole('link', { name: /我的/ }).click()
  await page.getByTestId('me-open-profile').click()
  await expect(page.getByTestId('user-profile')).toBeVisible()
  await page.getByTestId('profile-edit-btn').click()
  const s = page.getByTestId('profile-edit-sheet')
  await expect(s).toBeVisible()
  return s
}

test.describe('抽屉键盘适配', () => {
  test.beforeEach(async ({ page }) => {
    await enterAsRegistered(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  })

  test('编辑资料：昵称/简介聚焦，键盘 336（offsetTop 0 与 336）下抽屉贴键盘，收起后复原', async ({ page }) => {
    test.skip(!narrow(page), '手机视口')
    const s = await openProfileEdit(page)
    await expect(html(page)).not.toHaveAttribute('data-keyboard', /.*/)

    const name = page.getByTestId('profile-name-input')
    const save = page.getByTestId('profile-save-button')
    await name.focus()

    for (const offsetTop of [0, KB]) {
      await setViewport(page, KB, offsetTop)
      await expect(html(page)).toHaveAttribute('data-keyboard', '')
      await expectSheetFits(page)
      await expectInView(page, name)
      await expectInView(page, save)
      await expectInsideScroller(name)
    }

    // 聚焦简介：简介框与它的标签落在抽屉滚动区可见范围内
    const bio = page.getByTestId('profile-bio-input')
    await bio.focus()
    await setViewport(page, KB, 0)
    await expectSheetFits(page)
    await expectInView(page, bio)
    await expectInsideScroller(bio)

    // 失焦 + 恢复视口：属性与变量移除，抽屉回到未被键盘压缩的高度
    await bio.blur()
    await setViewport(page, 0, 0)
    await expect(html(page)).not.toHaveAttribute('data-keyboard', /.*/)
    await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--kb-overlap'))).toBe('')
    const after = await boxOf(s)
    expect(after.bottom).toBeLessThanOrEqual((await page.evaluate(() => window.innerHeight)) + TOL)
  })

  test('双指放大（scale>=1.05）或键盘高度不足阈值不算键盘', async ({ page }) => {
    test.skip(!narrow(page), '手机视口')
    await openProfileEdit(page)
    await page.getByTestId('profile-name-input').focus()
    await setViewport(page, KB, 0, 1.5)
    await expect(html(page)).not.toHaveAttribute('data-keyboard', /.*/)
    await setViewport(page, 80, 0, 1)
    await expect(html(page)).not.toHaveAttribute('data-keyboard', /.*/)
  })

  test('发起信号：一句话输入聚焦，抽屉贴键盘且顶边留白', async ({ page }) => {
    test.skip(!narrow(page), '手机视口')
    const d = await openEmitSignal(page)
    await d.getByRole('list', { name: '话题' }).getByRole('button').first().click()
    const note = d.getByRole('textbox', { name: /^说一句/ })
    await note.focus()
    for (const offsetTop of [0, KB]) {
      await setViewport(page, KB, offsetTop)
      await expect(html(page)).toHaveAttribute('data-keyboard', '')
      await expectSheetFits(page)
      await expectInView(page, note)
    }
    await note.blur()
    await setViewport(page, 0, 0)
    await expect(html(page)).not.toHaveAttribute('data-keyboard', /.*/)
  })

  test('帖子详情评论条 .kb-dock 底边贴可视区底边', async ({ page }) => {
    test.skip(!narrow(page), '手机视口')
    await openPlaza(page)
    const card = page.locator('[data-testid="post-card"][data-post-id="demo-p-sh-2"]')
    await card.click()
    await expect(page.getByTestId('post-comments')).toBeVisible()
    await page.getByTestId('comment-entry').click()
    const dock = page.locator('[data-testid="comment-composer"][data-variant="dock"]')
    await expect(dock).toBeVisible()
    const input = page.getByTestId('comment-input')
    await input.focus()
    for (const offsetTop of [0, KB]) {
      await setViewport(page, KB, offsetTop)
      await expect(html(page)).toHaveAttribute('data-keyboard', '')
      await expect
        .poll(async () => {
          const b = await boxOf(dock.locator('xpath=ancestor-or-self::*[contains(@class,"kb-dock")][1]'))
          const v = await vvBox(page)
          return Math.abs(b.bottom - v.bottom) <= TOL
        }, { timeout: 5000 })
        .toBe(true)
      await expectInView(page, input)
    }
  })

  test('桌面：无键盘模拟时聚焦输入框不挂 data-keyboard', async ({ page }) => {
    test.skip(narrow(page), '桌面视口')
    await openPlaza(page)
    await page.locator('[data-testid="post-card"][data-post-id="demo-p-sh-2"]').click()
    await expect(page.getByTestId('post-comments')).toBeVisible()
    const input = page.getByTestId('comment-input')
    if (await input.isVisible()) await input.focus()
    await expect(html(page)).not.toHaveAttribute('data-keyboard', /.*/)
  })
})
