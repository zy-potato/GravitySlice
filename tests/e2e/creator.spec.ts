/**
 * V1.1-6 草稿箱、限时编辑与创作者足迹 E2E（DATA §38.4–§38.6，local 模式）：
 * 1. 写一半关抽屉 → 「已存草稿」→ 「草稿 N」续写 → 发布后草稿消失；「我的 → 草稿箱」二次确认删除；配额失败；刷新后仍在
 * 2. 发帖 → 详情「更多 → 编辑」改正文与话题 → 「已编辑」→ 作者「N 次浏览」
 * 3. 演示碰面 → 互动通知「系统」筛选的成就行 → 直达 /me/footprint 高亮（演示）→ 足迹统计与切片点亮
 * 4. 「我的 → 提醒」系统横幅开关：拒绝授权时回落关闭并给说明
 * mobile（375×812 WebKit）与 desktop（1280×800 Chromium）各跑一遍；零 console error 自动断言。
 * 站内跳转不整页刷新（本机演示数据刷新即清），仅「刷新后草稿仍在」一条会 reload（草稿在 IndexedDB）。
 */
import type { Page } from '@playwright/test'

import { ageCheckbox, assertPrivacy, enter, expect, readLocalStorage, shot, test, toasts } from './helpers'
import { composer, mineCards, noOverflow, openComposer, openPlaza } from './plaza-helpers'

const nav = (page: Page) => page.getByRole('navigation', { name: '主导航' })
const meLink = (page: Page) => nav(page).getByRole('link', { name: '我的', exact: true })

async function enterPlaza(page: Page): Promise<void> {
  await page.context().grantPermissions([])
  await enter(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  await openPlaza(page)
}

/** 开抽屉写一半再关（点「收起」），等「已存草稿」 */
async function writeAndClose(page: Page, text: string, title = ''): Promise<void> {
  const c = await openComposer(page)
  // 关掉的抽屉会保留上次内容与草稿归属：要存成新的一篇，先「清空」（清空不存、不动草稿箱里原有的）
  const clear = c.getByTestId('composer-clear')
  if ((await clear.count()) > 0) await clear.click()
  if (title) await c.getByTestId('composer-title').fill(title)
  await c.getByTestId('composer-text').fill(text)
  await c.getByTestId('composer-close').click()
  await expect(composer(page)).toHaveCount(0)
}

/** 重开抽屉读「草稿 N」确认已落盘，再空关（空内容不存草稿） */
async function expectDraftCount(page: Page, n: number): Promise<void> {
  await page.getByTestId('plaza-compose').click()
  await expect(composer(page).getByTestId('composer-drafts')).toContainText(String(n))
  await composer(page).getByTestId('composer-close').click()
  await expect(composer(page)).toHaveCount(0)
}

test.describe('V1.1-6 草稿箱', () => {
  test('1. 关抽屉存草稿 → 草稿 N 续写 → 发布后草稿消失；我的草稿箱二次确认删除', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    await enterPlaza(page)

    await writeAndClose(page, '周日想去江边骑车，有人吗')
    await expect(toasts(page).filter({ hasText: '已存草稿' })).toBeVisible()

    // 再开抽屉：顶部「草稿 1」，进列表续写
    await page.getByTestId('plaza-compose').click()
    const c = composer(page)
    await expect(c).toBeVisible()
    const entry = c.getByTestId('composer-drafts')
    await expect(entry).toContainText('草稿')
    await expect(entry).toContainText('1')
    await entry.click()
    await expect(c.getByTestId('composer-drafts-view')).toBeVisible()
    await expect(page.getByTestId('draft-row')).toHaveCount(1)
    await expect(page.getByTestId('draft-row')).toContainText('周日想去江边骑车')
    await shot(page, testInfo, 'v1.1-6-composer-drafts')
    await page.getByTestId('draft-open').click()
    await expect(c.getByTestId('composer-text')).toHaveValue('周日想去江边骑车，有人吗')
    await expect(c).toContainText('续写草稿')

    // 发布 → 草稿消失
    await c.getByTestId('composer-publish').click()
    await expect(composer(page)).toHaveCount(0, { timeout: 15_000 })
    await expect(mineCards(page).first()).toContainText('周日想去江边骑车')
    await page.getByTestId('plaza-compose').click()
    await expect(composer(page).getByTestId('composer-drafts')).toHaveCount(0)
    await composer(page).getByTestId('composer-close').click()
    await expect(composer(page)).toHaveCount(0)
    // 空抽屉关掉不存草稿
    await expect(toasts(page).filter({ hasText: '已存草稿' })).toHaveCount(0)

    // 存两篇，去「我的 → 草稿箱」删一篇（先取消再确认）
    await writeAndClose(page, '第一篇：想找人打羽毛球')
    await expectDraftCount(page, 1)
    await writeAndClose(page, '第二篇：晚饭搭子 AB 制', '饭搭子 Aleksandra Wiśniewska-Kowalczyk 🍜 ใครอยากกินข้าวด้วยกัน')
    await expectDraftCount(page, 2)
    await meLink(page).click()
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
    await page.getByTestId('me-drafts-entry').click()
    await expect(page.getByTestId('drafts-page')).toBeVisible()
    const rows = page.getByTestId('draft-row')
    await expect(rows).toHaveCount(2)
    await expect(page.getByTestId('drafts-capacity')).toContainText('2 / 20')
    await noOverflow(page)
    await shot(page, testInfo, 'v1.1-6-drafts-page')
    await rows.first().getByTestId('draft-delete').click()
    await expect(rows.first().getByTestId('draft-delete-confirm')).toBeVisible()
    await rows.first().getByTestId('draft-delete-cancel').click()
    await expect(rows).toHaveCount(2)
    await rows.first().getByTestId('draft-delete').click()
    await rows.first().getByTestId('draft-delete-confirm').click()
    await expect(rows).toHaveCount(1)
    await rows.first().getByTestId('draft-delete').click()
    await rows.first().getByTestId('draft-delete-confirm').click()
    await expect(page.getByTestId('drafts-empty')).toBeVisible()
    await assertPrivacy(page)
  })

  test('2. 配额失败：整篇不存并提示，抽屉已关；刷新后已存草稿仍在', async ({ page }) => {
    test.setTimeout(90_000)
    await enterPlaza(page)
    await writeAndClose(page, '刷新后还要在的草稿')
    await expect(toasts(page).filter({ hasText: '已存草稿' })).toBeVisible()

    // 刷新（草稿在 IndexedDB，不依赖内存）：重新进入后仍在「我的 → 草稿箱」
    await page.waitForTimeout(500)
    await page.reload()
    await expect(nav(page)).toBeVisible()
    await meLink(page).click()
    await page.getByTestId('me-drafts-entry').click()
    await expect(page.getByTestId('draft-row')).toHaveCount(1)
    await expect(page.getByTestId('draft-row')).toContainText('刷新后还要在的草稿')

    // 开发开关：事务写完后中止 → 整篇不存
    await page.evaluate(() => history.replaceState(history.state, '', `${location.pathname}?simulate=draft-quota`))
    await page.getByTestId('drafts-back').click().catch(() => undefined)
    await openPlaza(page)
    await page.evaluate(() => history.replaceState(history.state, '', `${location.pathname}?simulate=draft-quota`))
    await writeAndClose(page, '这一篇写不下')
    await expect(toasts(page).filter({ hasText: '本机空间不够，草稿没存下' })).toBeVisible()
    await expect(toasts(page).filter({ hasText: '已存草稿' })).toHaveCount(0)
    // 仍只有原来那 1 篇
    await page.evaluate(() => history.replaceState(history.state, '', location.pathname))
    await page.getByTestId('plaza-compose').click()
    await expect(composer(page).getByTestId('composer-drafts')).toContainText('1')
    await composer(page).getByTestId('composer-clear').click().catch(() => undefined)
  })
})

test.describe('V1.1-6 限时编辑', () => {
  test('3. 发帖 → 详情「更多 → 编辑」改正文与话题 → 已编辑 → 作者看到浏览数', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    await enterPlaza(page)
    const c = await openComposer(page)
    await c.getByTestId('composer-text').fill('原文：想找人一起去看展')
    await c.getByTestId('composer-publish').click()
    await expect(composer(page)).toHaveCount(0, { timeout: 15_000 })

    await mineCards(page).first().click()
    await expect(page.getByTestId('post-detail')).toBeVisible()
    await expect(page.getByTestId('post-text')).toContainText('原文：想找人一起去看展')
    await expect(page.getByTestId('post-edited')).toHaveCount(0)
    // 作者自己的浏览数（详情渲染后上报一次）
    await expect(page.getByTestId('post-view-count')).toContainText('次浏览')

    await page.getByTestId('post-more').click()
    await expect(page.getByTestId('post-own-more-sheet')).toBeVisible()
    await page.getByTestId('post-more-edit').click()
    const sheet = page.getByTestId('post-edit-sheet')
    await expect(sheet).toBeVisible()
    await expect(page.getByTestId('post-edit-note')).toContainText('24 小时')
    await sheet.getByTestId('post-edit-text').fill('改后：想找人周六一起去看展，看完喝咖啡')
    await sheet.getByTestId('post-edit-slices').getByRole('radio', { name: '咖啡' }).click()
    await shot(page, testInfo, 'v1.1-6-post-edit')
    await sheet.getByTestId('post-edit-save').click()
    await expect(sheet).toHaveCount(0)
    await expect(toasts(page).filter({ hasText: '已更新' })).toBeVisible()
    await expect(page.getByTestId('post-text')).toContainText('改后：想找人周六一起去看展')
    await expect(page.getByTestId('post-edited')).toBeVisible()
    await expect(page.getByTestId('post-view-count')).toContainText('次浏览')
    await noOverflow(page)

    // 回列表：卡片也标「已编辑」
    await page.getByTestId('post-back').click()
    await expect(mineCards(page).first().getByTestId('post-card-edited')).toBeVisible()
    await assertPrivacy(page)
  })
})

test.describe('V1.1-6 组局足迹与成就', () => {
  test('4. 演示碰面 → 系统通知成就行 → 直达足迹页高亮；统计与切片点亮', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    await page.context().grantPermissions([])
    await page.goto('/')
    await ageCheckbox(page).check()
    await page.getByRole('button', { name: '进入' }).click()
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()

    const row = page
      .locator('#nearby-panel li article')
      .filter({ hasText: '演示' })
      .filter({ has: page.locator('[data-testid="join-button"]:not([aria-disabled="true"])') })
      .first()
    await expect(row).toBeVisible()
    await row.getByTestId('join-button').click()
    const agreed = toasts(page).filter({ hasText: '对方同意了' })
    await expect(agreed).toBeVisible({ timeout: 10_000 })
    await agreed.locator('[data-button]').click()
    await expect(page).toHaveURL(/\/meet\/.+/)
    await expect(page.getByTestId('meet-message').first()).toBeVisible({ timeout: 8000 })
    await page.getByTestId('meet-phrase').filter({ hasText: '我到了' }).click()
    await expect(page.getByTestId('buddy-prompt')).toBeVisible()

    // 互动通知 → 「系统」筛选：成就行
    await page.getByRole('button', { name: '返回' }).click()
    await nav(page).getByRole('link', { name: /^消息/ }).click()
    await page.getByTestId('messages-tab-notifications').click()
    const systemTab = page.getByTestId('notification-filter-system')
    await expect(systemTab).toBeVisible()
    await systemTab.click()
    const achievement = page.locator('[data-testid="notification-row"][data-kind="achievement"]').first()
    await expect(achievement).toBeVisible({ timeout: 20_000 })
    await expect(achievement).toContainText('解锁成就')
    await expect(achievement.getByTestId('notification-achievement-icon')).toBeVisible()
    await noOverflow(page)
    await shot(page, testInfo, 'v1.1-6-achievement-notification')

    await achievement.getByTestId('notification-link').click()
    await expect(page).toHaveURL(/\/me\/footprint/)
    await expect(page.getByTestId('footprint-page')).toBeVisible()
    const highlighted = page.locator('[data-testid="footprint-achievement"][data-highlight="true"]')
    await expect(highlighted).toHaveCount(1)
    await expect(highlighted).toHaveAttribute('data-demo', 'true')
    await expect(highlighted).toHaveAttribute('data-unlocked', 'true')
    await expect(highlighted).toContainText('演示')
    await expect(page.getByTestId('footprint-achievement')).toHaveCount(6)

    // 统计与切片点亮
    await expect(page.getByTestId('footprint-stats')).toBeVisible()
    await expect(page.getByTestId('footprint-total')).toContainText('1')
    await expect(page.getByTestId('footprint-month')).toContainText('1')
    await expect(page.getByTestId('footprint-slice')).toHaveCount(6)
    await expect(page.locator('[data-testid="footprint-slice"][data-lit="true"]')).toHaveCount(1)
    await expect(page.getByTestId('meet-record').first()).toContainText('演示')
    await noOverflow(page)
    await shot(page, testInfo, 'v1.1-6-footprint')

    // 隐私：足迹存储不含坐标 / 地点名 / 凭证（assertPrivacy 含新前缀守卫）
    await assertPrivacy(page)
    const ls = await readLocalStorage(page)
    for (const key of Object.keys(ls).filter((k) => k.startsWith('gs.footprint.'))) {
      expect(ls[key]).not.toContain('演示') // 演示碰面不落盘
    }
  })

  test('5. 「我的 → 设置 → 提醒」系统通知横幅：拒绝授权时开关回落并给说明', async ({ page }) => {
    await enterPlaza(page)
    await meLink(page).click()
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
    await expect(page.getByTestId('me-system-notify')).toHaveCount(0) // 已搬到设置页
    await page.getByTestId('me-settings-gear').click()
    await expect(page.getByTestId('settings-page')).toBeVisible()
    const toggle = page.getByTestId('me-system-notify')
    await toggle.scrollIntoViewIfNeeded()
    // 首次进入绝不自动弹授权：默认关、无说明
    await expect(page.getByTestId('me-system-notify-note')).toHaveCount(0)
    await expect(page.getByRole('switch', { name: /系统通知横幅/ })).not.toBeChecked()

    // 模拟浏览器拒绝授权（WebKit/Chromium headless 不弹框；统一桩成 denied，只验证回落逻辑）
    // Playwright WebKit 没有 Notification API：走「不支持」分支，同样要求回落关闭并说明
    const supported = await page.evaluate(() => {
      const N = (window as unknown as { Notification?: { requestPermission: () => Promise<string> } }).Notification
      if (N) N.requestPermission = () => Promise.resolve('denied')
      return N !== undefined
    })
    await page.getByRole('switch', { name: /系统通知横幅/ }).click()
    await expect(page.getByTestId('me-system-notify-note')).toContainText(supported ? '浏览器未授权' : '不支持系统通知')
    await expect(page.getByRole('switch', { name: /系统通知横幅/ })).not.toBeChecked()
    const ls = await readLocalStorage(page)
    expect(Object.keys(ls).filter((k) => k.startsWith('gs.systemNotify.'))).toHaveLength(0)
    await assertPrivacy(page)
  })
})
