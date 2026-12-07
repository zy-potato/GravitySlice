/**
 * V1.3-3 游客只读 + 登录拦截续接 E2E（docs/data/v1.3-3-auth-guest-slices.md §2.2 / §3 / §4）：
 * 1. 游客能浏览附近 / 广场 / 帖子详情 / 作者主页 / 搜索，能分享（复制链接），全程不弹登录抽屉；切片栏有「其他」
 * 2. 游客点「发起 → 发起信号」、举手、点赞、评论、关注都被拦到全局登录抽屉（data-mode=login），取消后无任何写入
 * 3. 游客点赞被拦 → 抽屉内验证码原地升级（visitorId 不变）→ 点赞自动续接生效
 * 4. 游客「发起 → 发起信号」被拦 → 原地升级 → 发起抽屉自动打开 → 发一条「其他」切片信号 → 附近「其他」里可见
 * mobile（375×812 WebKit）与 desktop（1280×800 Chromium）各跑一遍；零 console error 自动断言；隐私守卫。
 */
import type { Locator, Page } from '@playwright/test'

import {
  assertPrivacy,
  composeButton,
  composeSheet,
  enter,
  expect,
  fillAuthDrawer,
  readLocalStorage,
  rows,
  shot,
  test,
  toasts,
} from './helpers'
import { cards, noOverflow, openPlaza } from './plaza-helpers'

const loginPage = (page: Page): Locator => page.getByTestId('login-page')
const nav = (page: Page): Locator => page.getByRole('navigation', { name: '主导航' })

async function enterNearby(page: Page): Promise<void> {
  await enter(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  await expect(rows(page).first()).toBeVisible()
}

/** 断言已跳转到全屏 `/login` 登录页（guest 上下文），点「返回」回到原页 */
async function expectGateThenCancel(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/login/)
  const login = loginPage(page)
  await expect(login).toBeVisible()
  await expect(login).toHaveAttribute('data-context', 'guest')
  await login.getByTestId('login-back-button').click()
  await expect(login).toHaveCount(0)
}

/** 在已跳转到的 `/login` 全屏页用新手机号 / 邮箱原地升级 */
async function upgradeInGate(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/login/)
  const login = loginPage(page)
  await expect(login).toBeVisible()
  await expect(login).toHaveAttribute('data-context', 'guest')
  await fillAuthDrawer(login)
  await login.getByTestId('auth-submit-button').click()
  await expect(login).toHaveCount(0, { timeout: 15_000 })
}

async function openFirstPostDetail(page: Page): Promise<void> {
  await openPlaza(page)
  await cards(page).first().click()
  await expect(page.getByTestId('post-detail')).toBeVisible()
}

test.describe('V1.3-3 游客只读与登录续接', () => {
  test('1. 游客可浏览附近 / 广场 / 详情 / 主页 / 搜索并复制链接，切片栏含「其他」，全程不弹登录', async ({ page, context, browserName }, testInfo) => {
    if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await enterNearby(page)

    // 切片栏第 7 个切片「其他」，能切过去看演示信号
    const other = page.getByRole('tab', { name: /^其他/ })
    await expect(other).toBeVisible()
    await other.click()
    await expect(other).toHaveAttribute('aria-selected', 'true')
    await expect(rows(page).first()).toBeVisible()

    // 广场 → 详情 → 复制链接
    await openFirstPostDetail(page)
    await page.getByTestId('post-share').click()
    await expect(toasts(page).filter({ hasText: '链接已复制' })).toBeVisible()

    // 作者主页
    await page.getByTestId('post-author-link').click()
    await expect(page.getByTestId('user-profile')).toBeVisible()
    await expect(page.getByTestId('profile-name')).not.toHaveText('')

    // 搜索
    await page.goto('/search')
    await expect(page.getByTestId('search-page')).toBeVisible()
    await page.getByTestId('search-input').fill('咖啡')
    await page.getByTestId('search-submit').click()
    await expect(page).toHaveURL(/q=/)

    await expect(loginPage(page)).toHaveCount(0)
    await expect(page.getByTestId('auth-drawer')).toHaveCount(0)
    await shot(page, testInfo, 'v1.3-3-guest-browse')
    await noOverflow(page)
    await assertPrivacy(page)
  })

  test('2. 游客发起信号 / 举手 / 点赞 / 评论 / 关注都被拦到登录抽屉，取消后无写入', async ({ page }, testInfo) => {
    await enterNearby(page)

    // 发起 → 双选面板 → 发起信号 → 登录抽屉（不出发起抽屉）
    await composeButton(page).click()
    await expect(composeSheet(page)).toBeVisible()
    await page.getByTestId('compose-action-signal').click()
    await expectGateThenCancel(page)
    await expect(page.getByRole('list', { name: '话题' })).toHaveCount(0)

    // 发起 → 发广场帖子 → 登录抽屉（不出发帖抽屉）
    await composeButton(page).click()
    await page.getByTestId('compose-action-post').click()
    await expectGateThenCancel(page)
    await expect(page.getByTestId('post-composer')).toHaveCount(0)

    // 举手
    const row = rows(page).first()
    await row.getByTestId('join-button').click()
    await expectGateThenCancel(page)
    await expect(row.getByTestId('my-response')).toHaveCount(0)

    // 广场卡片点赞
    await openPlaza(page)
    const like = cards(page).first().locator('xpath=..').getByTestId('post-card-like')
    await expect(like).toHaveAttribute('aria-pressed', 'false')
    await like.click()
    await expectGateThenCancel(page)
    await expect(like).toHaveAttribute('aria-pressed', 'false')

    // 详情：评论、关注作者
    await cards(page).first().click()
    await expect(page.getByTestId('post-detail')).toBeVisible()
    await page.getByTestId('post-comment').click()
    await expectGateThenCancel(page)
    await expect(page.getByTestId('post-author-follow')).toHaveText('关注')
    await page.getByTestId('post-author-follow').click()
    await expectGateThenCancel(page)
    await expect(page.getByTestId('post-author-follow')).toHaveText('关注')

    // 作者主页：关注、「更多」（举报 / 拉黑）
    await page.getByTestId('post-author-link').click()
    await expect(page.getByTestId('user-profile')).toBeVisible()
    await page.getByTestId('profile-follow-btn').click()
    await shot(page, testInfo, 'v1.3-3-guest-gate')
    await expectGateThenCancel(page)
    await expect(page.getByTestId('profile-follow-btn')).toHaveAttribute('aria-pressed', 'false')
    await page.getByTestId('profile-more').click()
    await expectGateThenCancel(page)

    // 仍是游客：「我的」有升级入口
    await nav(page).getByRole('link', { name: '我的', exact: true }).first().click()
    await expect(page.getByTestId('me-upgrade-trigger')).toBeVisible()
    await assertPrivacy(page)
  })

  test('3. 游客点赞被拦 → 抽屉内原地升级（visitorId 不变）→ 点赞自动续接生效', async ({ page }, testInfo) => {
    await enterNearby(page)
    const before = (await readLocalStorage(page))['gs.visitorId']
    expect(before).toBeTruthy()

    await openPlaza(page)
    const like = cards(page).first().locator('xpath=..').getByTestId('post-card-like')
    await expect(like).toHaveAttribute('aria-pressed', 'false')
    await like.click()
    await upgradeInGate(page)
    await expect(like).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 })
    await shot(page, testInfo, 'v1.3-3-resume-like')

    const after = (await readLocalStorage(page))['gs.visitorId']
    expect(after, '原地升级 visitorId 不变').toBe(before)
    await nav(page).getByRole('link', { name: '我的', exact: true }).first().click()
    await expect(page.getByTestId('me-upgrade-trigger')).toHaveCount(0)
    await expect(page.getByTestId('me-slice-id')).toHaveText(/(XL|GS)\d{8}$/)
    await expect(page.getByTestId('me-liked-entry')).toContainText('1')
    await assertPrivacy(page)
  })

  test('4. 游客「发起信号」被拦 → 原地升级 → 发起抽屉自动打开 → 发一条「其他」信号', async ({ page }, testInfo) => {
    await enterNearby(page)
    await composeButton(page).click()
    await page.getByTestId('compose-action-signal').click()
    await upgradeInGate(page)

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible({ timeout: 10_000 })
    await expect(dialog.getByRole('list', { name: '话题' })).toBeVisible()
    await dialog.getByRole('list', { name: '话题' }).getByRole('button', { name: /^其他/ }).click()
    await dialog.getByRole('textbox', { name: /^说一句/ }).fill('一起拼个桌游')
    await dialog.getByRole('textbox', { name: /^约在哪/ }).fill('小区门口')
    await dialog.getByRole('button', { name: '下一步' }).click()
    await dialog.getByRole('button', { name: '发出信号' }).click()
    await expect(dialog).toHaveCount(0)

    const other = page.getByRole('tab', { name: /^其他/ })
    await other.click()
    await expect(other).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByText('一起拼个桌游').first()).toBeVisible()
    await expect(rows(page).filter({ hasText: '一起拼个桌游' })).toHaveCount(0)
    await shot(page, testInfo, 'v1.3-3-other-signal')
    await noOverflow(page)
    await assertPrivacy(page)
  })
})
