/**
 * V1.2-5 一期内置几何表情 [gs:xxx] E2E（local 模式，docs/data/v1.2-5-realtime.md §6）：
 * 评论输入区选择器：键盘打开 → 方向键漫游 → 回车插入 → Esc 还焦点；发出后渲染为 role=img + 中文名；
 * 未知短码 [gs:nope] 保持原文。mobile / desktop 各一遍，零 console error 由自动 fixture 断言。
 */
import type { Locator, Page } from '@playwright/test'

import { enterAsRegistered, expect, test, wide } from './helpers'
import { noOverflow, openPlaza } from './plaza-helpers'

const EMPTY = 'demo-p-sh-8'
const input = (page: Page): Locator => page.getByTestId('comment-input')
const dock = (page: Page): Locator => page.locator('[data-testid="comment-composer"][data-variant="dock"]')
const picker = (page: Page): Locator => page.getByTestId('gs-emoji-picker')
const toggle = (page: Page): Locator => page.getByTestId('gs-emoji-toggle')

async function openEmptyPostInput(page: Page): Promise<void> {
  await enterAsRegistered(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  await openPlaza(page)
  const card = page.locator(`[data-testid="post-card"][data-post-id="${EMPTY}"]`)
  await expect(card).toBeVisible()
  await card.click()
  await expect(page.getByTestId('post-comments')).toBeVisible()
  if (!wide(page)) {
    await page.getByTestId('comment-entry').click()
    await expect(dock(page)).toBeVisible()
  }
  await expect(input(page)).toBeVisible()
}

async function sendAndWait(page: Page): Promise<void> {
  await input(page).press('Enter')
  if (wide(page)) await expect(input(page)).toHaveValue('', { timeout: 10_000 })
  else await expect(dock(page)).toHaveCount(0, { timeout: 10_000 })
}

test.describe('V1.2-5 一期内置表情（local）', () => {
  test('1. 键盘漫游选择器 → 插入光标处 → Esc 还焦点 → 发出后渲染为图形；未知短码保持原文', async ({ page }) => {
    await openEmptyPostInput(page)

    await input(page).fill('走吧')
    await toggle(page).focus()
    await page.keyboard.press('Enter') // 键盘打开：焦点进入选择器
    await expect(picker(page)).toBeVisible()
    await expect(picker(page).getByTestId('gs-emoji-option')).toHaveCount(16)

    const options = picker(page).getByTestId('gs-emoji-option')
    await expect(options.first()).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(options.nth(1)).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(options.nth(5)).toBeFocused()
    const code = await options.nth(5).getAttribute('data-code')
    const label = await options.nth(5).getAttribute('aria-label')
    expect(code).toMatch(/^[a-z]{2,10}$/)
    expect(label).toBeTruthy()
    await page.keyboard.press('Enter')
    await expect(input(page)).toHaveValue(`走吧[gs:${code}]`)

    // Esc 关闭选择器并把焦点还给开关
    await page.keyboard.press('Escape')
    await expect(picker(page)).toHaveCount(0)
    await expect(toggle(page)).toBeFocused()

    await input(page).fill(`走吧[gs:${code}] 未知[gs:nope]`)
    await sendAndWait(page)

    const text = page.getByTestId('comment-text').first()
    await expect(text.getByRole('img', { name: label! })).toHaveCount(1)
    await expect(text).toContainText('[gs:nope]') // 未知短码保持原文
    await expect(text).not.toContainText(`[gs:${code}]`) // 白名单短码已渲染成图形
    await noOverflow(page)
  })

  test('2. 鼠标点选依次插入，同一条多个短码各渲染为图形', async ({ page }) => {
    await openEmptyPostInput(page)
    await toggle(page).click()
    await expect(picker(page)).toBeVisible()
    await picker(page).locator('[data-code="coffee"]').click()
    await expect(input(page)).toHaveValue('[gs:coffee]')
    await picker(page).locator('[data-code="ok"]').click()
    await expect(input(page)).toHaveValue('[gs:coffee][gs:ok]')

    // 多个相同短码在同一条里都渲染为图形（30 个上限由单测 gsEmoji 守护）
    const rendered = '[gs:haha]'.repeat(8)
    await input(page).fill(rendered)
    await sendAndWait(page)
    await expect(page.getByTestId('comment-text').first().getByRole('img', { name: '哈哈' })).toHaveCount(8)
  })
})
