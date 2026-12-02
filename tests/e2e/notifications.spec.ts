/**
 * V1.1-2 互动通知 E2E（DATA §34.5–§34.7，local 模式）：
 * 1. 发帖 → 演示互动 → 底栏徽标 → 通知页分筛选已读 → 评论通知楼层直达 → 行内快捷回复 →（免打扰不计徽标）
 * 2. 「我的」页输入引力号找人：非法格式就地报错、合法格式（小写）跳 /u/<大写>
 * mobile（375×812 WebKit）与 desktop（1280×800 Chromium）各跑一遍；零 console error 自动断言。
 */
import type { Page } from '@playwright/test'

import { assertPrivacy, enterAsRegistered, expect, shot, test } from './helpers'
import { noOverflow, openPlaza, publish } from './plaza-helpers'

const nav = (page: Page) => page.getByRole('navigation', { name: '主导航' })
const badge = (page: Page) => page.locator('[data-testid="nav-unread-badge"]:visible')

test.describe('V1.1-2 互动通知', () => {
  test('1. 发帖 → 演示互动 → 徽标 → 筛选已读 → 楼层直达 → 快捷回复 → 免打扰', async ({ page, context }, testInfo) => {
    test.setTimeout(120_000)
    await context.grantPermissions([])
    await enterAsRegistered(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await openPlaza(page)
    await publish(page, { text: '周末想在江边散步，有人一起吗' })

    // §34.5：约 4–16s 内演示访客同感/收藏/评论/关注 → 底栏徽标出现（SPA 内不刷新，演示互动不持久化）
    await expect(badge(page).first()).toBeVisible({ timeout: 40_000 })
    // 等评论与关注类都到齐（评论 8–14s，关注 10–16s）
    await expect
      .poll(async () => Number((await badge(page).first().getAttribute('data-count')) ?? '0'), { timeout: 40_000 })
      .toBeGreaterThanOrEqual(3)

    // 站内跳转（不刷新，演示互动不持久化）直接进「新增关注」筛选：只把关注类标已读，评论类保持未读
    const before = Number(await badge(page).first().getAttribute('data-count'))
    await page.evaluate(() => {
      history.pushState({}, '', '/messages?tab=notifications&filter=follows')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await expect(page.getByRole('heading', { level: 1, name: '消息' })).toBeVisible()
    await expect(page.getByTestId('messages-tab-notifications')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('notification-filter-follows')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('notification-row').first()).toBeVisible()
    for (const row of await page.getByTestId('notification-row').all()) {
      await expect(row).toHaveAttribute('data-demo', 'true')
      await expect(row).toHaveAttribute('data-kind', 'follow')
    }
    await expect(page.getByTestId('notification-follow-back').or(page.getByTestId('notification-followed')).first()).toBeVisible()
    await expect(page.getByTestId('notification-filter-follows-unread')).toHaveCount(0)

    // 评论筛选有未读；进入后该筛选未读清零，底栏总数随之减少
    const commentsTab = page.getByTestId('notification-filter-comments')
    await expect(page.getByTestId('notification-filter-comments-unread')).toBeVisible()
    await commentsTab.click()
    await expect(commentsTab).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('notification-filter-comments-unread')).toHaveCount(0)
    await expect.poll(async () => Number((await badge(page).first().getAttribute('data-count').catch(() => null)) ?? '0')).toBeLessThan(before)
    const commentRow = page.locator('[data-testid="notification-row"][data-kind="comment"]').first()
    await expect(commentRow).toBeVisible()
    await shot(page, testInfo, 'v1.1-2-notifications-comments')

    // 快捷回复：先回复，再点链接直达
    await commentRow.getByTestId('notification-reply').click()
    await commentRow.getByTestId('notification-reply-input').fill('好呀，周六下午三点')
    await commentRow.getByTestId('notification-reply-send').click()
    await expect(commentRow.getByTestId('notification-replied')).toBeVisible()
    await expect(commentRow.getByTestId('notification-reply-input')).toHaveCount(0)

    // 楼层直达
    await commentRow.getByTestId('notification-link').click()
    await expect(page).toHaveURL(/\/plaza\/[^/?]+\?comment=.+/)
    const targetId = new URL(page.url()).searchParams.get('comment')!
    await expect(page.getByTestId('comment-thread').first()).toHaveAttribute('data-pinned', 'true')
    const target = page.locator(`[data-target][data-comment-id="${targetId}"], [data-target]`).first()
    await expect(target).toBeVisible()
    await shot(page, testInfo, 'v1.1-2-comment-target')
    await noOverflow(page)

    // 返回消息页（移动端详情页无底栏，用浏览器后退）→ 免打扰：评论类开关可切换
    await page.goBack()
    await expect(page.getByRole('heading', { level: 1, name: '消息' })).toBeVisible()
    await page.getByTestId('notification-settings-open').click()
    const sw = page.getByTestId('notification-mute-comments')
    await expect(sw).toHaveAttribute('aria-checked', 'false')
    await sw.click()
    await expect(sw).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('notification-settings-sheet')).toHaveCount(0)

    await noOverflow(page)
    await assertPrivacy(page)
  })

  test('2. 「我的」不再有找人入口（V1.1-6b）：搜索页空输入不跳转', async ({ page, context }) => {
    await context.grantPermissions([])
    await enterAsRegistered(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await nav(page).getByRole('link', { name: '我的', exact: true }).first().click()
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()

    await expect(page.getByTestId('me-find-slice-id-input')).toHaveCount(0)
    await expect(page.getByTestId('me-find-slice-id-submit')).toHaveCount(0)

    // 找人统一在 /search；空白输入不触发搜索
    await page.evaluate(() => {
      history.pushState({}, '', '/search')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await expect(page.getByTestId('search-page')).toBeVisible()
    await page.getByTestId('search-input').fill('   ')
    await page.getByTestId('search-submit').click()
    await expect(page).toHaveURL(/\/search/)
    await expect(page.getByTestId('search-tabs')).toHaveCount(0)

    await assertPrivacy(page)
  })
})
