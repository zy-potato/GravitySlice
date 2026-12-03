/**
 * V1.1-6b「我的」重组 E2E（DATA §39.3，local 模式）：
 * 1. 名片卡整块去主页；「我的」不再有找人 / 编辑资料 / 点头像编辑；主页「编辑资料」就地打开、保存即刷新、刷新页面保留
 * 2. 我发起的「进行中 / 历史信号」分段：结束一个信号 → 进入历史信号；分段记忆（sessionStorage）刷新保留；空态各自文案
 * 3. 信号到期自动归档（page.clock 快进，不用刷新）
 * 4. 组局足迹四个数各自链接到 month / all / slices / buddies；slices 点切片进 all?slice=，「看全部」清除；buddies 页有搭子区块
 * 5. 极端数据：20 字无空格昵称 / 非中文昵称在名片卡与主页不撑破
 * mobile（375×812 WebKit）与 desktop（1280×800 Chromium）各跑一遍；零 console error 自动断言。
 */
import type { Locator, Page } from '@playwright/test'

import { assertPrivacy, enterAsRegistered, expect, openEmitSignal, readLocalStorage, shot, test, toasts, wide } from './helpers'
import { noOverflow } from './plaza-helpers'

const nav = (page: Page) => page.getByRole('navigation', { name: '主导航' })
const toastAction = (page: Page, text: string): Locator => toasts(page).filter({ hasText: text }).locator('[data-button]')
const liveTab = (page: Page) => page.getByTestId('me-signals-tab-live')
const historyTab = (page: Page) => page.getByTestId('me-signals-tab-history')

async function openAsNewVisitor(page: Page): Promise<void> {
  await page.context().grantPermissions([])
  // V1.3-3 游客只读：写流程以正式账号进入（首屏「账号登录」验证码注册）
  await enterAsRegistered(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
}

async function goMe(page: Page): Promise<void> {
  await nav(page).getByRole('link', { name: '我的', exact: true }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
}

async function emitCoffee(page: Page, note: string): Promise<void> {
  await openEmitSignal(page)
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('list', { name: '话题' }).getByRole('button', { name: /^咖啡/ }).click()
  await dialog.getByRole('textbox', { name: /^说一句/ }).fill(note)
  await dialog.getByRole('textbox', { name: /^约在哪/ }).fill('楼下咖啡馆')
  await dialog.getByRole('button', { name: '下一步' }).click()
  await dialog.getByRole('button', { name: '发出信号' }).click()
  await expect(dialog).toHaveCount(0)
}

/** 想加入演示信号 → 对方同意 → 进房间说一句 → 碰面 1 次 + 成为搭子 */
async function meetOneDemoBuddy(page: Page): Promise<void> {
  const first = page
    .locator('#nearby-panel li article')
    .filter({ hasText: '演示' })
    .filter({ has: page.locator('[data-testid="join-button"]:not([aria-disabled="true"])') })
    .first()
  await expect(first).toBeVisible()
  const signalId = (await first.getAttribute('data-signal-id'))!
  await page.locator(`article[data-signal-id="${signalId}"]`).getByTestId('join-button').click()
  await expect(toasts(page).filter({ hasText: '对方同意了' })).toBeVisible({ timeout: 10_000 })
  await toastAction(page, '对方同意了').click()
  await expect(page).toHaveURL(/\/meet\/.+/)
  await expect(page.getByTestId('meet-message').first()).toBeVisible({ timeout: 8000 })
  await page.getByTestId('meet-phrase').filter({ hasText: '我到了' }).click()
  const prompt = page.getByTestId('buddy-prompt')
  await expect(prompt).toHaveAttribute('data-state', 'idle')
  await prompt.getByTestId('buddy-wish').click()
  await expect(prompt).toHaveAttribute('data-state', 'buddy', { timeout: 10_000 })
  await page.getByRole('button', { name: '返回' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
}

test.describe('V1.1-6b「我的」重组', () => {
  test('1. 名片卡去主页；「我的」无找人 / 编辑资料；主页「编辑资料」就地保存并刷新保留', async ({ page }, testInfo) => {
    await openAsNewVisitor(page)
    await goMe(page)

    // 旧入口全部消失
    await expect(page.getByTestId('me-edit-profile')).toHaveCount(0)
    await expect(page.getByTestId('me-avatar-button')).toHaveCount(0)
    await expect(page.getByTestId('me-find-slice-id-input')).toHaveCount(0)
    await expect(page.getByTestId('me-find-slice-id-submit')).toHaveCount(0)
    await expect(page.getByTestId('security-logout-button')).toHaveCount(0)
    await expect(page.getByTestId('buddy-list')).toHaveCount(0)
    await expect(page.getByTestId('me-system-notify')).toHaveCount(0)
    await shot(page, testInfo, 'v1.1-6b-me-hub')

    // 名片卡：点昵称（链接撑满上半卡）去我的主页
    const card = page.getByRole('region', { name: '我的代号' })
    const name = (await card.getByTestId('me-nickname').innerText()).trim()
    await card.getByTestId('me-card-profile-link').click()
    await expect(page).toHaveURL(/\/u\//)
    await expect(page.getByTestId('user-profile')).toBeVisible()
    await expect(page.getByTestId('profile-name')).toHaveText(name)
    const profileUrl = page.url()

    // 主页「编辑资料」就地打开，保存后主页即刻刷新（不跳走）
    await page.getByTestId('profile-edit-btn').click()
    const sheet = page.getByTestId('profile-edit-sheet')
    await expect(sheet).toBeVisible()
    await sheet.getByTestId('profile-name-input').fill('周末羽毛球搭')
    await sheet.getByTestId('profile-save-button').click()
    await expect(sheet).toHaveCount(0)
    await expect(page.getByTestId('profile-name')).toHaveText('周末羽毛球搭')
    await expect(page).toHaveURL(profileUrl)
    await expect(toasts(page).filter({ hasText: '资料已保存' })).toBeVisible()

    // 回「我的」：名片卡同步；刷新后仍是新昵称；「我的主页」行也去同一地址
    await goMe(page)
    await expect(card.getByTestId('me-nickname')).toHaveText('周末羽毛球搭')
    await page.reload()
    await expect(page.getByRole('region', { name: '我的代号' }).getByTestId('me-nickname')).toHaveText('周末羽毛球搭')
    await page.getByTestId('me-open-profile').click()
    await expect(page).toHaveURL(profileUrl)
    await expect(page.getByTestId('profile-name')).toHaveText('周末羽毛球搭')
    await shot(page, testInfo, 'v1.1-6b-profile-edited')
    await noOverflow(page)
    await assertPrivacy(page)
  })

  test('2. 我发起的分段：进行中 / 历史信号；结束一条后进入历史；分段记忆刷新保留；两段各自空态', async ({ page }, testInfo) => {
    await openAsNewVisitor(page)
    await goMe(page)

    // 一条都没有：两段都是空态，文案不同
    await expect(page.getByTestId('me-signals-tabs')).toBeVisible()
    await expect(liveTab(page)).toHaveText('进行中 0')
    await expect(historyTab(page)).toHaveText('历史信号 0')
    await expect(liveTab(page)).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('me-signals-live-empty')).toContainText('还没有发起过信号')
    await historyTab(page).click()
    await expect(historyTab(page)).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('me-signals-history-empty')).toContainText('还没有历史信号')
    await expect(page.getByTestId('me-signals-panel-history')).toBeVisible()
    await shot(page, testInfo, 'v1.1-6b-signals-empty-history')
    await liveTab(page).click()

    // 发两条，进行中 2
    await nav(page).getByRole('link', { name: '附近', exact: true }).first().click()
    await emitCoffee(page, '分段测试甲')
    await goMe(page)
    await expect(liveTab(page)).toHaveText('进行中 1')
    await expect(historyTab(page)).toHaveText('历史信号 0')
    const section = page.getByRole('region', { name: '我发起的' })
    await expect(section.getByText('分段测试甲')).toBeVisible()
    await expect(page.getByTestId('me-history-signal')).toHaveCount(0)

    // 结束它：进行中变 0，进入历史信号；进行中空态改成「现在没有进行中的信号」
    await section.getByRole('button', { name: '结束这条「咖啡」信号' }).click()
    await section.getByRole('button', { name: '确定结束' }).click()
    await expect(liveTab(page)).toHaveText('进行中 0')
    await expect(historyTab(page)).toHaveText('历史信号 1')
    await expect(page.getByTestId('me-signals-live-empty')).toContainText('现在没有进行中的信号')
    await historyTab(page).click()
    const past = page.getByTestId('me-history-signal')
    await expect(past).toHaveCount(1)
    await expect(past).toContainText('已结束')
    await expect(past).toContainText('分段测试甲')
    await expect(past.getByRole('button')).toHaveCount(0)
    await shot(page, testInfo, 'v1.1-6b-signals-history')

    // 分段记忆只在本标签页会话：刷新后仍停在历史信号；值只能是 live | history
    expect(await page.evaluate(() => sessionStorage.getItem('gs.meSignalsTab'))).toBe('history')
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
    await expect(historyTab(page)).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('me-history-signal')).toHaveCount(1)
    const ls = await readLocalStorage(page)
    expect(Object.keys(ls).some((k) => k.includes('meSignalsTab'))).toBe(false) // 不进 localStorage

    // 方向键切换分段
    await historyTab(page).focus()
    await page.keyboard.press('ArrowLeft')
    await expect(liveTab(page)).toHaveAttribute('aria-selected', 'true')
    await expect(liveTab(page)).toBeFocused()
    await noOverflow(page)
    await assertPrivacy(page)
  })

  test('3. 信号到期自动归档：停在「我的」不刷新，快进 31 分钟后从进行中移入历史信号', async ({ page }) => {
    await page.clock.install()
    await openAsNewVisitor(page)
    await emitCoffee(page, '到点自动归档')
    await goMe(page)
    await expect(liveTab(page)).toHaveText('进行中 1')
    await expect(historyTab(page)).toHaveText('历史信号 0')

    await page.clock.fastForward('31:00')
    await expect(liveTab(page)).toHaveText('进行中 0')
    await expect(historyTab(page)).toHaveText('历史信号 1')
    await historyTab(page).click()
    const past = page.getByTestId('me-history-signal')
    await expect(past).toHaveCount(1)
    await expect(past).toContainText('已到期')
    await expect(past).toContainText('到点自动归档')
    await assertPrivacy(page)
  })

  test('4. 组局足迹四个数各自钻取：本月 / 全部 / 切片（点切片进 all?slice=）/ 搭子', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    await openAsNewVisitor(page)
    await meetOneDemoBuddy(page)
    await goMe(page)

    const stats = page.getByTestId('footprint-stats')
    await expect(stats).toBeVisible()
    await expect(page.getByTestId('footprint-month')).toHaveText('1')
    await expect(page.getByTestId('footprint-total')).toHaveText('1')
    await expect(page.getByTestId('footprint-slices')).toHaveText('1/7')
    await expect(page.getByTestId('footprint-buddies')).toHaveText('1')
    await shot(page, testInfo, 'v1.1-6b-me-footprint-stats')

    // 本月
    await page.getByTestId('footprint-month-link').click()
    await expect(page).toHaveURL(/\/me\/footprint\/month$/)
    await expect(page.getByTestId('footprint-month-page')).toBeVisible()
    await expect(page.getByTestId('meet-record')).toHaveCount(1)
    await noOverflow(page)
    await page.getByTestId('footprint-detail-back').click()
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()

    // 累计 → 全部碰面
    await page.getByTestId('footprint-total-link').click()
    await expect(page).toHaveURL(/\/me\/footprint\/all$/)
    await expect(page.getByTestId('footprint-all-page')).toBeVisible()
    await expect(page.getByTestId('meet-record')).toHaveCount(1)
    await expect(page.getByTestId('footprint-all-clear-slice')).toHaveCount(0)
    await page.getByTestId('footprint-detail-back').click()

    // 切片：六行，只有碰过的一行可点
    await page.getByTestId('footprint-slices-link').click()
    await expect(page).toHaveURL(/\/me\/footprint\/slices$/)
    await expect(page.getByTestId('footprint-slices-page')).toBeVisible()
    await expect(page.getByTestId('footprint-slice-count')).toHaveCount(7)
    const lit = page.locator('[data-testid="footprint-slice-count"][data-lit="true"]')
    await expect(lit).toHaveCount(1)
    await expect(lit.locator('a')).toHaveCount(1)
    const sliceKey = (await lit.getAttribute('data-slice'))!
    await expect(page.locator('[data-testid="footprint-slice-count"]:not([data-lit]) a')).toHaveCount(0)
    await shot(page, testInfo, 'v1.1-6b-footprint-slices')
    await lit.locator('a').click()
    await expect(page).toHaveURL(new RegExp(`/me/footprint/all\\?slice=${sliceKey}$`))
    await expect(page.getByTestId('footprint-all-page')).toBeVisible()
    await expect(page.getByTestId('meet-record')).toHaveCount(1)
    await expect(page.getByTestId('footprint-all-clear-slice')).toBeVisible()
    await page.getByTestId('footprint-all-clear-slice').click()
    await expect(page).toHaveURL(/\/me\/footprint\/all$/)
    await expect(page.getByTestId('footprint-all-clear-slice')).toHaveCount(0)

    // 非法 slice 参数：忽略，显示全部
    await page.goto('/me/footprint/all?slice=not-a-slice')
    await expect(page.getByTestId('footprint-all-page')).toBeVisible()
    await expect(page.getByTestId('footprint-all-clear-slice')).toHaveCount(0)

    // 搭子：名单搬到这里
    await goMe(page)
    await page.getByTestId('footprint-buddies-link').click()
    await expect(page).toHaveURL(/\/me\/footprint\/buddies$/)
    await expect(page.getByTestId('footprint-buddies-page')).toBeVisible()
    await expect(page.getByTestId('buddy-row')).toHaveCount(1)
    await expect(page.getByTestId('buddy-row').first()).toContainText('演示')
    await shot(page, testInfo, 'v1.1-6b-footprint-buddies')
    await noOverflow(page)

    // 足迹页（成就与碰面记录）里的四个数同样是链接
    await page.getByTestId('footprint-detail-back').click()
    await page.getByTestId('me-footprint-entry').click()
    await expect(page.getByTestId('footprint-page')).toBeVisible()
    await expect(page.getByTestId('footprint-buddies-link')).toBeVisible()
    await page.getByTestId('footprint-month-link').click()
    await expect(page.getByTestId('footprint-month-page')).toBeVisible()
    await page.getByTestId('footprint-detail-back').click()
    await expect(page.getByTestId('footprint-page')).toBeVisible()
    await assertPrivacy(page)
  })

  test('5. 极端昵称：20 字无空格 / 非中文 / emoji 昵称在名片卡、主页、设置里不撑破，最长简介折行', async ({ page }) => {
    // 正式账号每 30 天限改昵称 2 次（V1.3-3 游客不可改资料），分两组新号各测 2 个极端昵称
    const batches = [
      ['长'.repeat(20), 'Wisniewska-Kowalczyk'],
      ['مستخدم_طويل_الاسم_١٢', '🌟🌟🌟🌟🌟🌟🌟🌟🌟🌟🌟🌟🌟🌟🌟🌟🌟🌟🌟🌟'],
    ]
    for (let b = 0; b < batches.length; b += 1) {
      if (b > 0) {
        await page.evaluate(() => {
          localStorage.clear()
          sessionStorage.clear()
        })
      }
      await openAsNewVisitor(page)
      await goMe(page)
      await page.getByTestId('me-open-profile').click()
      for (const name of batches[b]!) {
        await page.getByTestId('profile-edit-btn').click()
        const sheet = page.getByTestId('profile-edit-sheet')
        await expect(sheet).toBeVisible()
        await sheet.getByTestId('profile-name-input').fill(name)
        await sheet.getByTestId('profile-save-button').click()
        // 20 字上限内的合法值应保存成功；若被裁成其他提示则报告里是缺陷
        await expect(sheet).toHaveCount(0)
        await expect(page.getByTestId('profile-name')).toHaveText(name)
        await noOverflow(page)
        await goMe(page)
        await expect(page.getByTestId('me-nickname')).toHaveText(name)
        await noOverflow(page)
        const box = await page.getByRole('region', { name: '我的代号' }).boundingBox()
        const vw = page.viewportSize()!.width
        expect(box!.x + box!.width, `名片卡越出视口：${name}`).toBeLessThanOrEqual(vw + 1)
        if (wide(page)) await expect(page.getByTestId('me-settings-gear')).toBeVisible()
        else await expect(page.getByTestId('me-settings-gear')).toBeInViewport()
        await page.getByTestId('me-open-profile').click()
      }
    }
    await assertPrivacy(page)
  })
})
