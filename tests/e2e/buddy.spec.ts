/**
 * M3-5 搭子、举报与拉黑 E2E（DATA §18、§18.10）：local 模式、真实定时器。
 * - 评委全流程：进入 → 想加入演示信号 → 去接头 → 发一句 → 下次还约 → 成为搭子 → 附近 buddy-mark → 「我的」搭子与碰面记录 → 解除
 * - 附近信号行「更多」：举报（重复举报同样提示）、拉黑发起人后那一行消失
 * - 房间页「更多」拉黑：退回 /messages、房间列表不再有这间、「我的」搭子列表变空
 * mobile / desktop 各跑一遍。站内跳转不整页刷新（本机模式刷新会清内存数据）。
 */
import type { Locator, Page, TestInfo } from '@playwright/test'

import { ageCheckbox, assertPrivacy, expect, recordTiming, shot, test, toasts, wide } from './helpers'

const WAIT_BUDDY_MS = 10_000
const nav = (page: Page) => page.getByRole('navigation', { name: '主导航' })
const toastAction = (page: Page, text: string): Locator => toasts(page).filter({ hasText: text }).locator('[data-button]')
const sheet = (page: Page) => page.getByTestId('safety-sheet')

async function openAsNewVisitor(page: Page): Promise<void> {
  await page.context().grantPermissions([])
  await page.goto('/')
  await ageCheckbox(page).check()
  await page.getByRole('button', { name: '进入' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
}

async function firstJoinableDemoRow(page: Page): Promise<Locator> {
  const row = page
    .locator('#nearby-panel li article')
    .filter({ hasText: '演示' })
    .filter({ has: page.locator('[data-testid="join-button"]:not([aria-disabled="true"])') })
    .first()
  await expect(row).toBeVisible()
  return row
}

/** 想加入 → 对方同意了 → 去接头 → 发一句 → 点下次还约 → 成为搭子；返回信号 id */
async function becomeBuddy(page: Page, testInfo?: TestInfo): Promise<string> {
  const first = await firstJoinableDemoRow(page)
  const signalId = (await first.getAttribute('data-signal-id'))!
  const row = page.locator(`article[data-signal-id="${signalId}"]`)
  await row.getByTestId('join-button').click()
  await expect(toasts(page).filter({ hasText: '对方同意了' })).toBeVisible({ timeout: 10_000 })
  await toastAction(page, '对方同意了').click()
  await expect(page).toHaveURL(/\/meet\/.+/)
  await expect(page.getByTestId('meet-message').first()).toBeVisible({ timeout: 8000 })
  // 对方说过开场白，我说一句 → 碰过面
  await expect(page.getByTestId('buddy-prompt')).toHaveCount(0)
  await page.getByTestId('meet-phrase').filter({ hasText: '我到了' }).click()
  const prompt = page.getByTestId('buddy-prompt')
  await expect(prompt).toHaveAttribute('data-state', 'idle')
  const wishedAt = Date.now()
  await prompt.getByTestId('buddy-wish').click()
  await expect(prompt).toHaveAttribute('data-state', 'wished')
  await expect(prompt.getByTestId('buddy-status')).toContainText('对方不会知道你点过')
  // 轻提示只在电脑布局弹（手机上不弹，MeetRoomPage useBuddyToast），与状态同一时刻出现、几秒后消失：先等提示，再确认状态
  if (wide(page)) await expect(toasts(page).filter({ hasText: /你和.+成了搭子/ })).toBeVisible({ timeout: WAIT_BUDDY_MS })
  await expect(prompt).toHaveAttribute('data-state', 'buddy', { timeout: WAIT_BUDDY_MS })
  if (!wide(page)) await expect(toasts(page).filter({ hasText: /成了搭子/ })).toHaveCount(0)
  if (testInfo) recordTiming(testInfo, '点下次还约→成为搭子', Date.now() - wishedAt)
  return signalId
}

/** V1.1-6b：搭子名单搬到 /me/footprint/buddies（「我的」组局足迹第四个数「搭子」） */
async function openBuddies(page: Page): Promise<void> {
  await page.getByTestId('footprint-buddies-link').click()
  await expect(page.getByTestId('footprint-buddies-page')).toBeVisible()
}

test.describe('搭子：评委全流程', () => {
  test('进入 → 想加入 → 去接头 → 发一句 → 下次还约 → 成为搭子 → 附近标识 → 我的 → 解除', async ({ page }, testInfo) => {
    test.setTimeout(60_000)
    await openAsNewVisitor(page)
    const t0 = Date.now()
    const signalId = await becomeBuddy(page, testInfo)
    recordTiming(testInfo, '想加入→成为搭子', Date.now() - t0)
    const prompt = page.getByTestId('buddy-prompt')
    await expect(prompt.getByTestId('buddy-badge')).toBeVisible()
    await expect(page.getByTestId('buddy-badge')).not.toHaveCount(0) // 头部徽章（手机上不弹轻提示，靠状态与徽章）
    await shot(page, testInfo, 'buddy-room')

    // 回附近：这位演示搭子的信号带 buddy-mark
    await page.getByRole('button', { name: '返回' }).click()
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    const mark = page.locator(`article[data-signal-id="${signalId}"]`).getByTestId('buddy-mark')
    await expect(mark).toBeVisible()
    await shot(page, testInfo, 'buddy-nearby')

    // 「我的」：搭子与碰面记录
    await nav(page).getByRole('link', { name: '我的', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
    await expect(page.getByTestId('buddy-row')).toHaveCount(0) // 「我的」页不再摆搭子名单
    await openBuddies(page)
    await expect(page.getByTestId('buddies-empty')).toHaveCount(0)
    const rows = page.getByTestId('buddy-list').getByTestId('buddy-row')
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText('演示')
    await expect(rows.first().getByTestId('buddy-stat')).toContainText('碰面 1 次')
    await shot(page, testInfo, 'buddy-me')
    // 碰面记录在「我的 → 组局足迹」（V1.1-6）
    await page.getByTestId('footprint-detail-back').click()
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
    await page.getByTestId('me-footprint-entry').click()
    await expect(page.getByTestId('footprint-page')).toBeVisible()
    await expect(page.getByTestId('meet-records').getByTestId('meet-record')).toHaveCount(1)
    await expect(page.getByTestId('meet-records-empty')).toHaveCount(0)
    await expect(page.getByTestId('meet-record').first().getByTestId('buddy-badge')).toBeVisible()
    await page.getByTestId('footprint-back').click()
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()

    // 解除：二次确认
    await openBuddies(page)
    await rows.first().getByTestId('buddy-remove').click()
    await expect(rows.first().getByTestId('buddy-remove-confirm')).toBeVisible()
    await rows.first().getByRole('button', { name: '先不' }).click()
    await expect(rows).toHaveCount(1)
    await rows.first().getByTestId('buddy-remove').click()
    await rows.first().getByTestId('buddy-remove-confirm').click()
    await expect(page.getByTestId('buddies-empty')).toBeVisible()
    await expect(toasts(page).filter({ hasText: /^已解除和.+的搭子$/ })).toBeVisible()
    // 碰面记录仍在（只是不再是搭子）
    await page.getByTestId('footprint-detail-back').click()
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
    await page.getByTestId('me-footprint-entry').click()
    await expect(page.getByTestId('footprint-page')).toBeVisible()
    await expect(page.getByTestId('meet-record')).toHaveCount(1)
    // 回归（design 审查中-1）：解除后碰面记录里的「搭子」徽章立即消失
    await expect(page.getByTestId('meet-record').first().getByTestId('buddy-badge')).toHaveCount(0)
    await assertPrivacy(page)
  })

  test('回到房间：解除后「下次还约」恢复为可点；搭子状态由房间刷新得到', async ({ page }) => {
    await openAsNewVisitor(page)
    await becomeBuddy(page)
    await page.getByRole('button', { name: '返回' }).click()
    await nav(page).getByRole('link', { name: '我的', exact: true }).click()
    await openBuddies(page)
    const rows = page.getByTestId('buddy-row')
    await expect(rows).toHaveCount(1)
    await rows.first().getByTestId('buddy-remove').click()
    await rows.first().getByTestId('buddy-remove-confirm').click()
    await expect(page.getByTestId('buddies-empty')).toBeVisible()
    await nav(page).getByRole('link', { name: /^消息/ }).click()
    await page.getByTestId('messages-tab-rooms').click()
    await page.locator('a[href^="/meet/"]').first().click()
    await expect(page.getByTestId('buddy-prompt')).toHaveAttribute('data-state', 'idle')
    await expect(page.getByTestId('buddy-wish')).toBeVisible()
  })
})

test.describe('举报与拉黑：附近信号行', () => {
  test('举报一条信号：已收到举报；重复举报同样提示；信号仍在（一人举报不下架）', async ({ page }, testInfo) => {
    await openAsNewVisitor(page)
    const row = await firstJoinableDemoRow(page)
    const id = (await row.getAttribute('data-signal-id'))!
    const target = page.locator(`article[data-signal-id="${id}"]`)
    for (let i = 0; i < 2; i += 1) {
      await target.getByTestId('signal-more').click()
      await expect(sheet(page)).toHaveAttribute('data-view', 'menu')
      if (i === 0) await shot(page, testInfo, 'safety-menu')
      await sheet(page).getByTestId('safety-report').click()
      await expect(sheet(page)).toHaveAttribute('data-view', 'report')
      const reasons = sheet(page).getByTestId('safety-reason')
      await expect(reasons).toHaveText(['虚假信号', '骚扰或不友善', '不当内容', '其他'])
      if (i === 0) await shot(page, testInfo, 'safety-report')
      await reasons.first().click()
      await expect(toasts(page).filter({ hasText: '已收到举报' })).toBeVisible()
      await expect(sheet(page)).toHaveCount(0)
      await expect(toasts(page).filter({ hasText: '已收到举报' })).toHaveCount(1)
      await toasts(page).filter({ hasText: '已收到举报' }).first().waitFor({ state: 'detached', timeout: 8000 }).catch(() => {})
    }
    await expect(target).toBeVisible()
  })

  test('拉黑发起人：确认页说明后果；确定后那一行消失，提示「已拉黑」', async ({ page }, testInfo) => {
    await openAsNewVisitor(page)
    const row = await firstJoinableDemoRow(page)
    const id = (await row.getAttribute('data-signal-id'))!
    const target = page.locator(`article[data-signal-id="${id}"]`)
    await target.getByTestId('signal-more').click()
    await sheet(page).getByTestId('safety-block').click()
    await expect(sheet(page)).toHaveAttribute('data-view', 'block')
    await expect(sheet(page).getByTestId('safety-block-effects')).toContainText(
      '后续可在「我的 → 隐私与安全」中解除；已清空的关注、搭子和私信不会恢复',
    )
    await shot(page, testInfo, 'safety-block')
    // 「先不」回到菜单，信号还在
    await sheet(page).getByRole('button', { name: '先不' }).click()
    await expect(sheet(page)).toHaveAttribute('data-view', 'menu')
    await sheet(page).getByTestId('safety-block').click()
    await sheet(page).getByTestId('safety-block-confirm').click()
    await expect(toasts(page).filter({ hasText: /^已拉黑.+/ })).toBeVisible()
    await expect(page.locator(`article[data-signal-id="${id}"]`)).toHaveCount(0)
    await expect(sheet(page)).toHaveCount(0)
  })

  test('键盘拉黑：确定后焦点落在 #nearby-panel（design 审查中-4）', async ({ page }) => {
    await openAsNewVisitor(page)
    const row = await firstJoinableDemoRow(page)
    const id = (await row.getAttribute('data-signal-id'))!
    const more = page.locator(`article[data-signal-id="${id}"]`).getByTestId('signal-more')
    await more.focus()
    await page.keyboard.press('Enter')
    await expect(sheet(page)).toBeVisible()
    await sheet(page).getByTestId('safety-block').focus()
    await page.keyboard.press('Enter')
    await sheet(page).getByTestId('safety-block-confirm').focus()
    await page.keyboard.press('Enter')
    await expect(page.locator(`article[data-signal-id="${id}"]`)).toHaveCount(0)
    await expect(page.locator('#nearby-panel')).toBeFocused()
  })

  test('本人发起的信号没有「更多」', async ({ page }) => {
    await openAsNewVisitor(page)
    await page.getByRole('button', { name: '发起', exact: true }).click()
    const d = page.getByRole('dialog')
    await d.getByRole('list', { name: '话题' }).getByRole('button', { name: /^咖啡/ }).click()
    await d.getByRole('textbox', { name: /^说一句/ }).fill('来杯美式')
    await d.getByRole('textbox', { name: /^约在哪/ }).fill('楼下咖啡机')
    await d.getByRole('button', { name: '下一步' }).click()
    await d.getByRole('button', { name: '发出信号' }).click()
    const card = page.getByRole('region', { name: /^我发起的「.+」信号$/ })
    await expect(card).toBeVisible()
    await expect(card.getByTestId('signal-more')).toHaveCount(0)
  })
})

test.describe('拉黑：房间页', () => {
  test('搭子房间「更多」拉黑：退回 /messages，房间列表不再有这间，「我的」搭子变空', async ({ page }, testInfo) => {
    await openAsNewVisitor(page)
    await becomeBuddy(page)
    await page.getByTestId('room-more').click()
    await expect(sheet(page)).toHaveAttribute('data-view', 'menu')
    await sheet(page).getByTestId('safety-block').click()
    await expect(sheet(page).getByTestId('safety-block-effects')).toContainText('如果你们是搭子，会自动解除')
    await sheet(page).getByTestId('safety-block-confirm').click()
    await expect(page).toHaveURL(/\/messages\?tab=rooms$/)
    await expect(toasts(page).filter({ hasText: /^已拉黑.+/ })).toBeVisible()
    await expect(page.getByTestId('meet-rooms-empty')).toBeVisible()
    await expect(page.locator('a[href^="/meet/"]')).toHaveCount(0)
    await shot(page, testInfo, 'blocked-messages')
    await nav(page).getByRole('link', { name: '我的', exact: true }).click()
    await openBuddies(page)
    await expect(page.getByTestId('buddies-empty')).toBeVisible()
    await expect(page.getByTestId('buddy-row')).toHaveCount(0)
    await page.getByTestId('footprint-detail-back').click()
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
    await page.getByTestId('me-footprint-entry').click()
    await expect(page.getByTestId('footprint-page')).toBeVisible()
    await expect(page.getByTestId('meet-record')).toHaveCount(0)
    await assertPrivacy(page)
  })
})
