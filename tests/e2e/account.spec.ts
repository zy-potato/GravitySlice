/**
 * V1.0-2 账号体系与不可改专属引力号 E2E（DATA.md §32）：
 * 1. 游客发信号 + 广场同感 → 手机号验证码升级正式账号 → 引力号生成、资产 0 丢失、刷新保留
 * 2. 编辑资料：1:1 裁剪上传自定义头像 + 改昵称/简介 → 刷新保留自定义头像（不被孤儿清理误删）+ 正式号 30 天改名 2 次限频
 * 3. 账号安全与管理员靓号：补绑邮箱 → 两步换绑手机号 → 解绑邮箱 → 单凭证不可解绑 → 分配预留靓号 GS88888888
 * 4. 注销冷静期与登出找回：申请注销（自动收起进行中信号 + 冷静期横幅）→ 撤销恢复 → 登出 → 首屏登录找回同一引力号 + 隐私守卫
 * mobile（375×812 WebKit）与 desktop（1280×800 Chromium）各跑一遍；零 console error 自动断言。
 */
import type { Locator, Page } from '@playwright/test'

import { assertPrivacy, enter, expect, readLocalStorage, shot, test } from './helpers'
import { IMAGES, cards, noOverflow, openPlaza } from './plaza-helpers'

const nav = (page: Page) => page.getByRole('navigation', { name: '主导航' })

async function goMe(page: Page): Promise<void> {
  await nav(page).getByRole('link', { name: '我的', exact: true }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
}

/** V1.1-6b：账号与安全、退出、注销都搬到设置页（/me → 齿轮） */
async function goSettings(page: Page): Promise<void> {
  await page.getByTestId('me-settings-gear').click()
  await expect(page.getByTestId('settings-page')).toBeVisible()
}

/** V1.1-6b：编辑资料搬到主页。从「我的」点「我的主页」，再点「编辑资料」 */
async function openProfileEdit(page: Page): Promise<Locator> {
  const edit = page.getByTestId('profile-edit-btn')
  if (!(await edit.isVisible())) {
    await page.getByTestId('me-open-profile').click()
    await expect(page.getByTestId('user-profile')).toBeVisible()
  }
  await edit.click()
  const sheet = page.getByTestId('profile-edit-sheet')
  await expect(sheet).toBeVisible()
  return sheet
}

const liveTab = (page: Page) => page.getByTestId('me-signals-tab-live')

async function emitCoffeeSignal(page: Page, note: string, label = '楼下咖啡馆'): Promise<void> {
  await page.getByRole('button', { name: '发起', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('list', { name: '话题' }).getByRole('button', { name: /^咖啡/ }).click()
  await dialog.getByRole('textbox', { name: /^说一句/ }).fill(note)
  await dialog.getByRole('textbox', { name: /^约在哪/ }).fill(label)
  await dialog.getByRole('button', { name: '下一步' }).click()
  await dialog.getByRole('button', { name: '发出信号' }).click()
  await expect(dialog).toHaveCount(0)
}

async function sendAndFillAuthCode(drawer: Locator): Promise<void> {
  await drawer.getByTestId('auth-send-code').click()
  await expect(drawer.getByTestId('auth-demo-code')).toBeVisible()
  await drawer.getByTestId('auth-fill-demo-code').click()
}

async function upgradeWithPhone(page: Page, phone: string): Promise<string> {
  await page.getByTestId('me-upgrade-trigger').click()
  const drawer = page.getByTestId('auth-drawer')
  await expect(drawer).toBeVisible()
  await drawer.getByTestId('auth-identifier-input').fill(phone)
  await sendAndFillAuthCode(drawer)
  await drawer.getByTestId('auth-submit-button').click()
  await expect(drawer).toHaveCount(0)

  const sliceEl = page.getByTestId('me-slice-id')
  await expect(sliceEl).toBeVisible()
  const text = (await sliceEl.innerText()).trim()
  const match = text.match(/((?:XL|GS)\d{8})$/)
  expect(match, `未展示合法引力号：${text}`).not.toBeNull()
  return match![1]!
}

test.describe('V1.0-2 账号体系与不可改专属引力号', () => {
  test('1. 游客发信号并点广场同感 → 升级正式账号 → 资产 0 丢失且刷新保留引力号', async ({ page, context }, testInfo) => {
    await context.grantPermissions([])
    await enter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()

    // 1) 游客发一条信号
    await emitCoffeeSignal(page, '升级前发的拿铁信号', '星巴克门口')

    // 2) 去广场给第一条帖子点同感
    await openPlaza(page)
    const firstCard = cards(page).first()
    const firstLike = firstCard.locator('xpath=..').getByTestId('post-card-like')
    await firstLike.click()
    await expect(firstLike).toHaveAttribute('aria-pressed', 'true')

    // 3) 去我的页升级为正式账号
    await goMe(page)
    const sliceId = await upgradeWithPhone(page, '13800138101')
    expect(sliceId).toMatch(/^(XL|GS)\d{8}$/)
    await expect(page.getByTestId('me-upgrade-trigger')).toHaveCount(0)

    // 4) 断言信号与同感 0 丢失
    await expect(liveTab(page)).toHaveText('进行中 1')
    await expect(page.getByRole('region', { name: '我发起的' }).getByText('升级前发的拿铁信号')).toBeVisible()
    await expect(page.getByTestId('me-liked-entry')).toContainText('1')
    await shot(page, testInfo, 'v1.0-2-upgraded')

    // 5) 刷新页面后正式账号、引力号、信号与同感均保留
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
    await expect(page.getByTestId('me-slice-id')).toHaveText(`引力号：${sliceId}`)
    await expect(liveTab(page)).toHaveText('进行中 1')
    await expect(page.getByRole('region', { name: '我发起的' }).getByText('升级前发的拿铁信号')).toBeVisible()
    await expect(page.getByTestId('me-liked-entry')).toContainText('1')

    await noOverflow(page)
    await assertPrivacy(page)
  })

  test('2. 资料编辑：1:1 裁剪上传自定义头像 + 改昵称简介 → 刷新保留头像 + 正式号改名 2 次限频拦截', async ({ page, context }, testInfo) => {
    await context.grantPermissions([])
    await enter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await goMe(page)
    await upgradeWithPhone(page, '13800138102')

    // 「我的」不再有编辑入口；去主页点「编辑资料」，上传图片走 1:1 裁剪确认 + 改昵称（第 1 次）与简介
    await expect(page.getByTestId('me-edit-profile')).toHaveCount(0)
    await expect(page.getByTestId('me-avatar-button')).toHaveCount(0)
    const sheet = await openProfileEdit(page)
    await expect(sheet.getByTestId('profile-slice-id-readonly')).toBeVisible()
    await expect(sheet.getByTestId('profile-name-quota')).toHaveText('30 天内还可修改 2/2 次')

    await sheet.getByTestId('profile-avatar-file').setInputFiles(IMAGES.port.file)
    await expect(sheet).toHaveAttribute('data-view', 'crop', { timeout: 10_000 })
    await sheet.getByTestId('profile-crop-confirm').click()
    await expect(sheet).toHaveAttribute('data-view', 'form', { timeout: 10_000 })
    await expect(sheet.getByTestId('profile-reset-avatar')).toBeVisible()

    await sheet.getByTestId('profile-name-input').fill('第一次正式改名')
    await sheet.getByTestId('profile-bio-input').fill('周末常去咖啡馆和羽毛球场')
    await sheet.getByTestId('profile-save-button').click()
    await expect(sheet).toHaveCount(0)

    // 主页就地刷新：自定义 <img> 头像与新昵称 / 简介
    const profileCard = page.getByRole('region', { name: '用户资料' })
    const profileImg = profileCard.locator('img')
    await expect(profileImg).toBeVisible()
    await expect
      .poll(() => profileImg.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 10_000 })
      .toBe(true)
    await expect(page.getByTestId('profile-name')).toHaveText('第一次正式改名')
    await expect(page.getByTestId('profile-bio')).toHaveText('周末常去咖啡馆和羽毛球场')

    // 回「我的」：名片卡展示同一头像、昵称、简介
    await goMe(page)
    const avatarImg = page.getByRole('region', { name: '我的代号' }).locator('img')
    await expect(avatarImg).toBeVisible()
    await expect
      .poll(() => avatarImg.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 10_000 })
      .toBe(true)
    await expect(page.getByTestId('me-nickname')).toHaveText('第一次正式改名')
    await expect(page.getByTestId('me-bio')).toHaveText('周末常去咖啡馆和羽毛球场')
    await shot(page, testInfo, 'v1.0-2-profile-avatar')

    // 刷新页面：自定义头像仍在（未被孤儿清理误删）
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
    const reloadedImg = page.getByRole('region', { name: '我的代号' }).locator('img')
    await expect(reloadedImg).toBeVisible()
    await expect
      .poll(() => reloadedImg.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 10_000 })
      .toBe(true)
    await expect(page.getByTestId('me-nickname')).toHaveText('第一次正式改名')
    await expect(page.getByTestId('me-bio')).toHaveText('周末常去咖啡馆和羽毛球场')

    // 第 2 次改名 → 成功，配额降为 1/2
    const sheet2 = await openProfileEdit(page)
    await expect(sheet2.getByTestId('profile-name-quota')).toHaveText('30 天内还可修改 1/2 次')
    await sheet2.getByTestId('profile-name-input').fill('第二次正式改名')
    await sheet2.getByTestId('profile-save-button').click()
    await expect(sheet2).toHaveCount(0)
    await expect(page.getByTestId('profile-name')).toHaveText('第二次正式改名')

    // 第 3 次改名 → 显示 0/2 且被限频拦截
    await page.getByTestId('profile-edit-btn').click()
    await expect(sheet2).toBeVisible()
    await expect(sheet2.getByTestId('profile-name-quota')).toHaveText('30 天内还可修改 0/2 次')
    await sheet2.getByTestId('profile-name-input').fill('第三次应被拦截')
    await sheet2.getByTestId('profile-save-button').click()
    await expect(sheet2.getByRole('alert')).toHaveText('昵称 30 天内最多修改 2 次，请稍后再试')
    await expect(sheet2.getByTestId('profile-name-input')).toHaveAttribute('aria-invalid', 'true')
    await sheet2.getByRole('button', { name: '取消' }).click()
    await expect(sheet2).toHaveCount(0)
    await expect(page.getByTestId('profile-name')).toHaveText('第二次正式改名')

    await goMe(page)
    await expect(page.getByTestId('me-nickname')).toHaveText('第二次正式改名')
    await noOverflow(page)
    await assertPrivacy(page)
  })

  test('3. 账号安全与靓号：补绑邮箱 → 两步换绑手机 → 解绑邮箱 → 单凭证禁解绑 → 管理员分配 GS88888888', async ({ page, context }, testInfo) => {
    await context.grantPermissions([])
    await enter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await goMe(page)
    await upgradeWithPhone(page, '13800138103')

    // 账号与安全已搬到设置页
    await expect(page.getByTestId('security-phone-row')).toHaveCount(0)
    await goSettings(page)

    // 1) 初始仅绑定手机号，不可解绑
    await expect(page.getByTestId('security-phone-row')).toContainText('138****8103')
    await expect(page.getByTestId('security-phone-unbind')).toHaveCount(0)

    // 2) 补绑邮箱
    await page.getByTestId('security-email-bind').click()
    const authDrawer = page.getByTestId('auth-drawer')
    await expect(authDrawer).toBeVisible()
    await authDrawer.getByTestId('auth-identifier-input').fill('alice.slice@example.com')
    await sendAndFillAuthCode(authDrawer)
    await authDrawer.getByTestId('auth-submit-button').click()
    await expect(authDrawer).toHaveCount(0)
    await expect(page.getByTestId('security-email-row')).toContainText('a***e@example.com')
    await expect(page.getByTestId('security-phone-unbind')).toBeVisible()
    await expect(page.getByTestId('security-email-unbind')).toBeVisible()

    // 3) 两步换绑手机号：13800138103 → 13800138203
    await page.getByTestId('security-phone-rebind').click()
    await expect(authDrawer).toBeVisible()
    // 第 1 步：验证原手机
    await sendAndFillAuthCode(authDrawer)
    await authDrawer.getByTestId('auth-submit-button').click()
    // 第 2 步：绑定新手机
    await expect(authDrawer.getByTestId('auth-identifier-input')).toBeVisible()
    await authDrawer.getByTestId('auth-identifier-input').fill('13800138203')
    await sendAndFillAuthCode(authDrawer)
    await authDrawer.getByTestId('auth-submit-button').click()
    await expect(authDrawer).toHaveCount(0)
    await expect(page.getByTestId('security-phone-row')).toContainText('138****8203')

    // 4) 解绑邮箱 → 仅剩手机单凭证，无法解绑
    await page.getByTestId('security-email-unbind').click()
    await expect(authDrawer).toBeVisible()
    await sendAndFillAuthCode(authDrawer)
    await authDrawer.getByTestId('auth-submit-button').click()
    await expect(authDrawer).toHaveCount(0)
    await expect(page.getByTestId('security-email-bind')).toBeVisible()
    await expect(page.getByTestId('security-phone-unbind')).toHaveCount(0)

    // 5) 管理员预留靓号分配：选中 GS88888888 → 识别「连同豹子预留号」→ 成功分配给当前账号
    await page.getByTestId('admin-slice-id-trigger').click()
    const adminSheet = page.getByTestId('admin-slice-id-sheet')
    await expect(adminSheet).toBeVisible()
    await adminSheet.getByTestId('admin-candidate-GS88888888').click()
    await expect(adminSheet.getByTestId('admin-slice-id-category')).toHaveText('连同豹子预留号')
    await adminSheet.getByTestId('admin-slice-id-apply').click()
    await expect(adminSheet).toHaveCount(0)
    await expect(page.getByTestId('settings-slice-id')).toHaveText('GS88888888')
    await shot(page, testInfo, 'v1.0-2-admin-slice-assigned')

    // 回「我的」名片卡同步；刷新设置页后靓号与新手机号保持不变
    await page.getByTestId('settings-back').click()
    await expect(page.getByTestId('me-slice-id')).toHaveText('引力号：GS88888888')
    await goSettings(page)
    await page.reload()
    await expect(page.getByTestId('settings-slice-id')).toHaveText('GS88888888')
    await expect(page.getByTestId('security-phone-row')).toContainText('138****8203')

    await noOverflow(page)
    await assertPrivacy(page)
  })

  test('4. 注销冷静期撤销 + 登出回首屏验证码找回同一引力号 + 暗色模式无溢出 + 隐私守卫', async ({ page, context }, testInfo) => {
    await context.grantPermissions([])
    await enter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()

    // 先发一条进行中信号，再升级正式账号
    await emitCoffeeSignal(page, '申请注销时应收起', '中庭')
    await goMe(page)
    const sliceId = await upgradeWithPhone(page, '13800138104')
    await expect(liveTab(page)).toHaveText('进行中 1')

    // 1) 申请注销（入口在设置页）
    await goSettings(page)
    await page.getByTestId('security-delete-account-trigger').click()
    const delSheet = page.getByTestId('delete-account-sheet')
    await expect(delSheet).toBeVisible()
    await expect(delSheet.getByTestId('delete-consequences')).toBeVisible()
    await delSheet.getByTestId('delete-send-code').click()
    await expect(delSheet.getByTestId('delete-demo-code')).toBeVisible()
    await delSheet.getByTestId('delete-fill-demo-code').click()
    await delSheet.getByTestId('delete-reason-input').fill('测试注销冷静期')
    await delSheet.getByTestId('delete-confirm-button').click()
    await expect(delSheet).toHaveCount(0)

    // 设置页顶部出现冷静期横幅；「我的」也有一份，且原进行中信号已结束并进入历史信号
    await expect(page.getByTestId('me-deletion-banner')).toBeVisible()
    await page.getByTestId('settings-back').click()
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
    await expect(page.getByTestId('me-deletion-banner')).toBeVisible()
    await expect(liveTab(page)).toHaveText('进行中 0')
    await page.getByTestId('me-signals-tab-history').click()
    await expect(page.getByRole('region', { name: '我发起的' }).getByText(/^已结束/)).toHaveCount(1)
    await shot(page, testInfo, 'v1.0-2-deletion-banner')

    // 2) 撤销注销恢复正常
    await page.getByTestId('me-cancel-deletion').click()
    await expect(page.getByTestId('me-deletion-banner')).toHaveCount(0)

    // 3) 登出回到首屏（入口在设置页）
    await goSettings(page)
    await expect(page.getByTestId('me-deletion-banner')).toHaveCount(0)
    await page.getByTestId('security-logout-button').click()
    await expect(page.getByTestId('welcome-login-trigger')).toBeVisible()
    const lsAfterLogout = await readLocalStorage(page)
    expect(lsAfterLogout['gs.visitorId']).toBeUndefined()
    expect(lsAfterLogout['gs.visitorKey']).toBeUndefined()
    expect(lsAfterLogout['gs.profile']).toBeUndefined()
    expect(lsAfterLogout['gs.accounts']).toBeTruthy()

    // 4) 首屏点登录入口用手机号验证码找回同一引力号
    await page.getByTestId('welcome-login-trigger').click()
    const loginDrawer = page.getByTestId('auth-drawer')
    await expect(loginDrawer).toBeVisible()
    await loginDrawer.getByTestId('auth-identifier-input').fill('13800138104')
    await sendAndFillAuthCode(loginDrawer)
    await loginDrawer.getByTestId('auth-submit-button').click()
    await expect(loginDrawer).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()

    // 暗色模式下检查我的页与同一引力号
    await page.emulateMedia({ colorScheme: 'dark' })
    await goMe(page)
    await expect(page.getByTestId('me-slice-id')).toHaveText(`引力号：${sliceId}`)
    await shot(page, testInfo, 'v1.0-2-dark-restored')
    await noOverflow(page)

    // 最终隐私守卫：localStorage 零明文手机号、零未脱敏邮箱、零坐标
    const ls = await readLocalStorage(page)
    expect(JSON.stringify(ls)).not.toContain('13800138104')
    await assertPrivacy(page)
  })
})
