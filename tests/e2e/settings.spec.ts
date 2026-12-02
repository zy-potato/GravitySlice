/**
 * V1.1-6b 设置页 E2E（DATA §39.3，local 模式）：
 * 1. 入口与分组：/me 齿轮 + 设置行；游客 7 组 / 正式账号 8 组（多出「登录密码」「退出 / 注销」）；游客可从设置升级
 * 2. 外观：切深色 → html[data-theme] 立即生效、刷新首帧不闪、切回「跟随系统」移除属性与存储
 * 3. 减弱动效：html[data-motion=reduce]，刷新保留，关掉移除
 * 4. 本机数据：清除搜索历史与最近地点（先不 / 清除），草稿与账号不受影响
 * 5. 关于与社区公约：版本号、产品边界、公约、返回
 * 6. 登录密码全流程（V1.3-3）：首次设置（规则报错 → 两次不一致 → set_password 发码保存）→ 三步修改（旧密码栏，
 *    新旧相同本地报错、旧密码错精准报在旧密码栏且不消耗验证码 → change_password 保存）→ 退出 → 欢迎页引力号 + 密码
 *    一步直登（旧密码失败 → 新密码成功）→ 再退出以游客身份密码直登（可选合并）；全程存储 / DOM / URL 无明文口令
 * 7. 连续 5 次密码错误后锁定提示（不存在的引力号同样锁定，防枚举）
 * mobile（375×812 WebKit）与 desktop（1280×800 Chromium）各跑一遍；零 console error 自动断言。
 */
import type { Locator, Page } from '@playwright/test'

import { assertPrivacy, confirmAndEnter, enter, enterAsRegistered, expect, pickPlace, readLocalStorage, shot, test, toasts, wide } from './helpers'
import { noOverflow } from './plaza-helpers'

async function openPlacePicker(page: Page): Promise<void> {
  if (wide(page)) {
    await page.getByRole('complementary', { name: '位置与玩法' }).getByRole('button', { name: /当前位置/ }).click()
  } else {
    await page.getByRole('button', { name: /当前位置：.*点按更换/ }).click()
  }
  await expect(page.getByRole('dialog')).toBeVisible()
}

const nav = (page: Page) => page.getByRole('navigation', { name: '主导航' })
const html = (page: Page) => page.locator('html')

async function goMe(page: Page): Promise<void> {
  await nav(page).getByRole('link', { name: '我的', exact: true }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
}

async function openSettingsViaGear(page: Page): Promise<void> {
  await goMe(page)
  await page.getByTestId('me-settings-gear').click()
  await expect(page.getByTestId('settings-page')).toBeVisible()
  await expect(page).toHaveURL(/\/me\/settings$/)
}

async function spaGo(page: Page, path: string): Promise<void> {
  await page.evaluate((to) => {
    history.pushState({}, '', to)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, path)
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
  const text = (await page.getByTestId('me-slice-id').innerText()).trim()
  const match = text.match(/((?:XL|GS)\d{8})$/)
  expect(match, `未展示合法引力号：${text}`).not.toBeNull()
  return match![1]!
}

test.describe('V1.1-6b 设置', () => {
  test('1. 入口与分组：齿轮与设置行都进 /me/settings；游客 7 组、正式账号 8 组；游客可从设置升级', async ({ page, context }, testInfo) => {
    await context.grantPermissions([])
    await enter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()

    // 两个入口：页头齿轮、底部「设置」行
    await goMe(page)
    await page.getByTestId('me-settings-entry').click()
    await expect(page.getByTestId('settings-page')).toBeVisible()
    await page.getByTestId('settings-back').click()
    await expect(page.getByRole('heading', { level: 1, name: '我的' })).toBeVisible()
    await page.getByTestId('me-settings-gear').click()
    await expect(page.getByTestId('settings-page')).toBeVisible()

    // 游客：账号（升级 / 登录）、隐私、提醒、外观、动效、本机数据、关于；没有登录密码与退出 / 注销
    const headings = page.getByTestId('settings-page').locator('h2')
    await expect(headings).toHaveText(['账号与安全', '隐私', '提醒', '外观', '动效', '本机数据', '关于'])
    for (const id of ['settings-account', 'settings-privacy', 'settings-appearance', 'settings-motion', 'settings-local', 'settings-about']) {
      await expect(page.getByTestId(id)).toBeVisible()
    }
    await expect(page.getByTestId('settings-upgrade-trigger')).toBeVisible()
    await expect(page.getByTestId('settings-login-trigger')).toBeVisible()
    await expect(page.getByTestId('settings-password-row')).toHaveCount(0)
    await expect(page.getByTestId('security-logout-button')).toHaveCount(0)
    await expect(page.getByTestId('security-delete-account-trigger')).toHaveCount(0)
    await expect(page.getByTestId('me-privacy-entry')).toBeVisible()
    await expect(page.getByTestId('me-system-notify')).toBeVisible()
    await noOverflow(page)
    await shot(page, testInfo, 'v1.1-6b-settings-guest')

    // 从设置里升级正式账号：多出引力号行、登录密码行、退出与注销，共 8 组
    await page.getByTestId('settings-upgrade-trigger').click()
    const drawer = page.getByTestId('auth-drawer')
    await expect(drawer).toBeVisible()
    await drawer.getByTestId('auth-identifier-input').fill('13800138601')
    await sendAndFillAuthCode(drawer)
    await drawer.getByTestId('auth-submit-button').click()
    await expect(drawer).toHaveCount(0)
    await expect(page.getByTestId('settings-slice-id')).toHaveText(/^(XL|GS)\d{8}$/)
    await expect(page.getByTestId('settings-upgrade-trigger')).toHaveCount(0)
    await expect(page.getByTestId('settings-password-row')).toBeVisible()
    await expect(page.getByTestId('settings-password-state')).toHaveText('未设置')
    await expect(page.getByTestId('security-logout-button')).toBeVisible()
    await expect(page.getByTestId('security-delete-account-trigger')).toBeVisible()
    // 七个带标题的分组 + 第八组（退出登录 / 注销账号，无标题）
    await expect(headings).toHaveCount(7)
    await expect(page.getByTestId('security-logout-button').locator('xpath=ancestor::ul[1]/li')).toHaveCount(2)
    await noOverflow(page)
    await shot(page, testInfo, 'v1.1-6b-settings-registered')
    await assertPrivacy(page)
  })

  test('2. 外观：深色立即生效、刷新首帧不闪、切回跟随系统移除属性', async ({ page, context }, testInfo) => {
    await context.grantPermissions([])
    // 记录 data-theme 的每次变化（从文档创建起），用来证明刷新后首帧就是深色，没有「浅 → 深」闪烁
    await page.addInitScript(() => {
      const w = window as unknown as { __themeLog: Array<string | null> }
      w.__themeLog = []
      new MutationObserver(() => w.__themeLog.push(document.documentElement.getAttribute('data-theme'))).observe(document, {
        subtree: true,
        attributes: true,
        attributeFilter: ['data-theme'],
      })
    })
    // 系统是浅色：深色只能来自设置，不是跟随系统
    await page.emulateMedia({ colorScheme: 'light' })
    await enter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await expect(html(page)).not.toHaveAttribute('data-theme', /.+/)
    await openSettingsViaGear(page)

    const theme = page.getByTestId('settings-appearance')
    await expect(theme.getByTestId('settings-theme-system')).toHaveAttribute('aria-checked', 'true')
    await theme.getByTestId('settings-theme-dark').click()
    await expect(html(page)).toHaveAttribute('data-theme', 'dark')
    await expect(theme.getByTestId('settings-theme-dark')).toHaveAttribute('aria-checked', 'true')
    expect((await readLocalStorage(page))['gs.settings.theme']).toBe('dark')
    await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute('content', '#0B0B0C')
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
    expect(bg).toBe('rgb(11, 11, 12)')
    await noOverflow(page)
    await shot(page, testInfo, 'v1.1-6b-settings-dark')

    // 刷新：首帧即深色（日志里只有 dark，没有 null / light）
    await page.reload()
    await expect(page.getByTestId('settings-page')).toBeVisible()
    await expect(html(page)).toHaveAttribute('data-theme', 'dark')
    const log = await page.evaluate(() => (window as unknown as { __themeLog: Array<string | null> }).__themeLog)
    expect(log.length, '刷新后应有 data-theme 写入').toBeGreaterThan(0)
    expect(log.every((value) => value === 'dark'), `刷新时出现非深色中间态：${JSON.stringify(log)}`).toBe(true)
    await expect(page.getByTestId('settings-theme-dark')).toHaveAttribute('aria-checked', 'true')

    // 浅色手动选定
    await page.getByTestId('settings-theme-light').click()
    await expect(html(page)).toHaveAttribute('data-theme', 'light')
    expect((await readLocalStorage(page))['gs.settings.theme']).toBe('light')
    await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute('content', '#F7F7F5')

    // 跟随系统：移除属性与存储，随系统偏好变化
    await page.getByTestId('settings-theme-system').click()
    await expect(html(page)).not.toHaveAttribute('data-theme', /.+/)
    expect((await readLocalStorage(page))['gs.settings.theme']).toBeUndefined()
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(11, 11, 12)')
    await page.reload()
    await expect(page.getByTestId('settings-theme-system')).toHaveAttribute('aria-checked', 'true')
    await expect(html(page)).not.toHaveAttribute('data-theme', /.+/)
    await assertPrivacy(page)
  })

  test('3. 减弱动效：html[data-motion=reduce]，刷新保留，关掉移除', async ({ page, context }) => {
    await context.grantPermissions([])
    await enter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await openSettingsViaGear(page)

    const toggle = page.getByTestId('settings-motion-reduce')
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await expect(html(page)).not.toHaveAttribute('data-motion', /.+/)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await expect(html(page)).toHaveAttribute('data-motion', 'reduce')
    expect((await readLocalStorage(page))['gs.settings.motion']).toBe('reduce')
    // 开着时减弱的动画真的没了：分段控件滑块等 transition 时长为 0 由 CSS 规则承担，这里只验证属性与持久化
    await page.reload()
    await expect(page.getByTestId('settings-motion-reduce')).toHaveAttribute('aria-checked', 'true')
    await expect(html(page)).toHaveAttribute('data-motion', 'reduce')

    // 开着减弱时抽屉照常打开、可关闭（不卡在动画里）
    await page.getByTestId('me-privacy-entry').click()
    await expect(page.getByTestId('privacy-page')).toBeVisible()
    await page.goBack()
    await expect(page.getByTestId('settings-page')).toBeVisible()

    await page.getByTestId('settings-motion-reduce').click()
    await expect(html(page)).not.toHaveAttribute('data-motion', /.+/)
    expect((await readLocalStorage(page))['gs.settings.motion']).toBeUndefined()
    await assertPrivacy(page)
  })

  test('4. 本机数据：清除搜索历史与最近地点（先不 / 清除），搜索页历史随之清空', async ({ page, context }, testInfo) => {
    await context.grantPermissions([])
    await enter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()

    // 造一条搜索历史
    await spaGo(page, '/search')
    await expect(page.getByTestId('search-page')).toBeVisible()
    await page.getByTestId('search-input').fill('清除测试词')
    await page.getByTestId('search-submit').click()
    await expect(page.getByTestId('search-tabs')).toBeVisible()
    // 造两个最近地点（当前所在的国贸排首位）
    await spaGo(page, '/')
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await openPlacePicker(page)
    await pickPlace(page, '广州', '天河体育中心')
    await expect(page.getByRole('dialog')).toBeHidden()
    await openPlacePicker(page)
    await pickPlace(page, '北京', '国贸')
    await expect(page.getByRole('dialog')).toBeHidden()

    let ls = await readLocalStorage(page)
    expect(Object.keys(ls).filter((k) => k.startsWith('gs.searchHistory.'))).toHaveLength(1)
    expect(JSON.parse(ls['gs.recentPlaces']!)).toEqual(['bj-guomao', 'gz-tianhe-sports'])
    const origin = ls['gs.origin']

    await openSettingsViaGear(page)
    // 先不：什么都不清
    await page.getByTestId('settings-clear-local').click()
    await expect(page.getByTestId('settings-clear-local-confirm')).toBeVisible()
    await page.getByTestId('settings-clear-local-confirm-panel').getByRole('button', { name: '先不' }).click()
    await expect(page.getByTestId('settings-clear-local-confirm')).toHaveCount(0)
    await expect(page.getByTestId('settings-clear-local')).toBeFocused()
    ls = await readLocalStorage(page)
    expect(Object.keys(ls).filter((k) => k.startsWith('gs.searchHistory.'))).toHaveLength(1)
    expect(ls['gs.recentPlaces']).toBeTruthy()

    // 清除
    await page.getByTestId('settings-clear-local').click()
    await shot(page, testInfo, 'v1.1-6b-settings-clear-confirm')
    await page.getByTestId('settings-clear-local-confirm').click()
    await expect(toasts(page).filter({ hasText: '已清除搜索历史与最近地点' })).toBeVisible()
    ls = await readLocalStorage(page)
    expect(Object.keys(ls).filter((k) => k.startsWith('gs.searchHistory.'))).toHaveLength(0)
    expect(ls['gs.recentPlaces']).toBeUndefined()
    // 当前选的位置不受影响
    expect(ls['gs.origin']).toBe(origin)

    // 搜索页历史为空；位置抽屉的「最近使用」只剩正在看的这个地点（展示用，不写存储），天河已被清掉
    await spaGo(page, '/search')
    await expect(page.getByTestId('search-history-empty')).toBeVisible()
    await spaGo(page, '/')
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await openPlacePicker(page)
    const recent = page.getByRole('dialog').getByRole('region', { name: '最近使用' })
    await expect(recent.getByRole('button')).toHaveCount(1)
    await expect(recent.getByRole('button', { name: '北京 · 国贸' })).toBeVisible()
    await expect(recent.getByRole('button', { name: /天河体育中心/ })).toHaveCount(0)
    expect((await readLocalStorage(page))['gs.recentPlaces']).toBeUndefined()
    await assertPrivacy(page)
  })

  test('5. 关于与社区公约：版本号、产品边界、公约，返回设置', async ({ page, context }, testInfo) => {
    await context.grantPermissions([])
    await enter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await openSettingsViaGear(page)

    await page.getByTestId('settings-about-entry').click()
    await expect(page).toHaveURL(/\/me\/settings\/about$/)
    await expect(page.getByTestId('settings-about-page')).toBeVisible()
    await expect(page.getByTestId('settings-about-version')).toHaveText(/^版本 1\.1\.0 · 构建 \S+$/)
    await expect(page.getByTestId('settings-about-boundaries').locator('li')).toHaveCount(5)
    await expect(page.getByTestId('settings-about-pact').locator('li')).toHaveCount(4)
    await expect(page.getByTestId('settings-about-boundaries')).toContainText('不做颜值打分')
    await expect(page.getByTestId('settings-about-boundaries')).toContainText('绝不暴露你的精确位置')
    await noOverflow(page)
    await shot(page, testInfo, 'v1.1-6b-about')
    await assertPrivacy(page)

    await page.getByTestId('settings-about-back').click()
    await expect(page.getByTestId('settings-page')).toBeVisible()
  })

  test('6. 登录密码全流程：首次设置 → 三步修改（旧密码校验不耗码）→ 退出 → 引力号 + 密码一步直登 → 游客身份密码直登', async ({
    page,
    context,
  }, testInfo) => {
    test.setTimeout(120_000)
    const PASSWORD = 'Gravity2026!'
    const NEW_PASSWORD = 'Slice2027go'
    await context.grantPermissions([])
    await enterAsRegistered(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await goMe(page)
    const sliceText = (await page.getByTestId('me-slice-id').innerText()).trim()
    const sliceId = /((?:XL|GS)\d{8})$/.exec(sliceText)?.[1] ?? ''
    expect(sliceId, `未展示合法引力号：${sliceText}`).toMatch(/^(XL|GS)\d{8}$/)

    // 设置页：登录密码行副标题「引力号 + 密码登录」
    await page.getByTestId('me-settings-gear').click()
    await expect(page.getByTestId('settings-page')).toBeVisible()
    const row = page.getByTestId('settings-password-row')
    await expect(row).toContainText('引力号 + 密码登录')
    await expect(page.getByTestId('settings-password-state')).toHaveText('未设置')

    // —— 首次设置：无旧密码栏，规则报错 ——
    await row.click()
    const sheet = page.getByTestId('password-sheet')
    await expect(sheet).toBeVisible()
    await expect(sheet.getByRole('heading', { name: '设置登录密码' })).toBeVisible()
    await expect(sheet.getByTestId('password-old')).toHaveCount(0)
    const pw = sheet.getByTestId('password-new-input')
    const confirm = sheet.getByTestId('password-confirm-input')
    const submit = sheet.getByTestId('password-submit')

    await pw.fill('abc1')
    await confirm.fill('abc1')
    await submit.click()
    await expect(sheet.getByRole('alert').first()).toHaveText('密码需为 8–32 位')
    await pw.fill('abcdefghij')
    await submit.click()
    await expect(sheet.getByRole('alert').first()).toHaveText('密码需同时包含字母和数字')
    await pw.fill('abc 12345678')
    await submit.click()
    await expect(sheet.getByRole('alert').first()).toHaveText('密码只能包含字母、数字和英文符号，不能有空格')
    await pw.fill(sliceId.toLowerCase())
    await submit.click()
    await expect(sheet.getByRole('alert').first()).toHaveText('密码不能与引力号相同')
    await pw.fill(PASSWORD)
    await confirm.fill('Gravity2027!')
    await submit.click()
    await expect(sheet.getByRole('alert').first()).toHaveText('两次输入的密码不一致')
    await expect(pw).toHaveAttribute('type', 'password')
    await sheet.getByTestId('password-visibility-toggle').click()
    await expect(pw).toHaveAttribute('type', 'text')
    await expect(confirm).toHaveAttribute('type', 'text')
    await sheet.getByTestId('password-visibility-toggle').click()
    await expect(pw).toHaveAttribute('type', 'password')
    await confirm.fill(PASSWORD)
    await submit.click()
    await expect(sheet.getByRole('alert').first()).toHaveText('先获取验证码')
    await sheet.getByTestId('auth-send-code').click()
    await expect(sheet.getByTestId('auth-demo-code')).toBeVisible()
    await sheet.getByTestId('auth-fill-demo-code').click()
    await expect(sheet.getByTestId('auth-code-input')).toHaveValue(/^\d{6}$/)
    await submit.click()
    await expect(sheet).toHaveCount(0)
    await expect(toasts(page).filter({ hasText: '登录密码已设置' })).toBeVisible()
    await expect(page.getByTestId('settings-password-state')).toHaveText(/^已设置 · .+更新$/)
    await assertPrivacy(page, undefined, [PASSWORD])

    // —— 三步修改：旧密码栏 → 新密码 + 确认 → change_password 验证码 ——
    await row.click()
    await expect(sheet).toBeVisible()
    await expect(sheet.getByRole('heading', { name: '修改登录密码' })).toBeVisible()
    const old = sheet.getByTestId('password-old')
    await expect(old).toBeVisible()
    // 未填旧密码：本地就报
    await pw.fill(NEW_PASSWORD)
    await confirm.fill(NEW_PASSWORD)
    await submit.click()
    await expect(sheet.getByRole('alert').first()).toHaveText('请输入当前密码')
    // 新旧相同：本地就报，在新密码栏
    await old.fill(PASSWORD)
    await pw.fill(PASSWORD)
    await confirm.fill(PASSWORD)
    await submit.click()
    await expect(sheet.getByRole('alert').first()).toHaveText('新密码不能与当前密码相同')
    await expect(pw).toHaveAttribute('aria-invalid', 'true')
    // 旧密码错：精准报在旧密码栏，验证码不被消耗（同一码改对旧密码后直接成功）
    await old.fill('Wrongold99')
    await pw.fill(NEW_PASSWORD)
    await confirm.fill(NEW_PASSWORD)
    await sheet.getByTestId('auth-send-code').click()
    await expect(sheet.getByTestId('auth-demo-code')).toBeVisible()
    await sheet.getByTestId('auth-fill-demo-code').click()
    const code = await sheet.getByTestId('auth-code-input').inputValue()
    expect(code).toMatch(/^\d{6}$/)
    await submit.click()
    await expect(sheet.getByRole('alert').first()).toHaveText('当前密码错误')
    await expect(old).toHaveAttribute('aria-invalid', 'true')
    await expect(old).toHaveValue('')
    await shot(page, testInfo, 'v1.3-3-password-change-wrong-old')
    await old.fill(PASSWORD)
    if ((await sheet.getByTestId('auth-code-input').inputValue()) !== code) await sheet.getByTestId('auth-code-input').fill(code)
    await submit.click()
    await expect(sheet).toHaveCount(0)
    await expect(toasts(page).filter({ hasText: '登录密码已修改，其他设备已退出登录' })).toBeVisible()
    await assertPrivacy(page, undefined, [PASSWORD, NEW_PASSWORD])

    // —— 退出 → 欢迎页引力号 + 密码一步直登 ——
    await page.getByTestId('security-logout-button').click()
    await expect(page.getByTestId('welcome-login-trigger')).toBeVisible()
    await page.getByTestId('welcome-login-trigger').click()
    const login = page.getByTestId('auth-drawer')
    await expect(login).toBeVisible()
    await login.getByTestId('auth-switch-password').click()
    await expect(login).toHaveAttribute('data-login-method', 'password')
    await expect(login.getByTestId('auth-submit-button')).toHaveText('登录')
    // 旧密码已失效：统一「引力号或密码错误」，不泄露是哪一项错
    await login.getByTestId('auth-password-slice-id').fill(sliceId.toLowerCase())
    await login.getByTestId('auth-password-input').fill(PASSWORD)
    await login.getByTestId('auth-submit-button').click()
    await expect(login.getByRole('alert').first()).toHaveText('引力号或密码错误')
    await expect(login.getByTestId('auth-password-input')).toHaveValue('')
    await shot(page, testInfo, 'v1.3-3-password-login-wrong')
    // 新密码：一步直登，没有第二步验证码
    await login.getByTestId('auth-password-input').fill(NEW_PASSWORD)
    await login.getByTestId('auth-submit-button').click()
    await expect(login).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await goMe(page)
    await expect(page.getByTestId('me-slice-id')).toHaveText(`引力号：${sliceId}`)
    await assertPrivacy(page, undefined, [PASSWORD, NEW_PASSWORD])

    // —— 再退出，以新游客身份用密码直登（游客上下文可选合并本机数据）——
    await page.getByTestId('me-settings-gear').click()
    await page.getByTestId('security-logout-button').click()
    await expect(page.getByTestId('welcome-login-trigger')).toBeVisible()
    await confirmAndEnter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await goMe(page)
    await page.getByTestId('me-login-trigger').click()
    const guestLogin = page.getByTestId('auth-drawer')
    await expect(guestLogin).toBeVisible()
    await guestLogin.getByTestId('auth-switch-password').click()
    await expect(guestLogin.getByTestId('auth-merge-guest')).toBeVisible()
    await guestLogin.getByTestId('auth-password-slice-id').fill(sliceId)
    await guestLogin.getByTestId('auth-password-input').fill(NEW_PASSWORD)
    await guestLogin.getByTestId('auth-submit-button').click()
    await expect(guestLogin).toHaveCount(0)
    await expect(page.getByTestId('me-slice-id')).toHaveText(`引力号：${sliceId}`)
    await noOverflow(page)
    await assertPrivacy(page, undefined, [PASSWORD, NEW_PASSWORD])
  })

  test('7. 连续 5 次密码错误后锁定提示（不存在的引力号同样锁定），可改用验证码登录', async ({ page, context }, testInfo) => {
    test.setTimeout(60_000)
    await context.grantPermissions([])
    await page.goto('/')
    await page.getByTestId('welcome-login-trigger').click()
    const login = page.getByTestId('auth-drawer')
    await expect(login).toBeVisible()
    await login.getByTestId('auth-switch-password').click()

    // 空输入就地提示，不算失败
    await login.getByTestId('auth-submit-button').click()
    await expect(login.getByRole('alert').first()).toHaveText('请输入引力号')

    await login.getByTestId('auth-password-slice-id').fill('GS00000001')
    for (let i = 1; i <= 5; i += 1) {
      await login.getByTestId('auth-password-input').fill(`Wrong${i}pass99`)
      await login.getByTestId('auth-submit-button').click()
      await expect(login.getByRole('alert').first()).toHaveText('引力号或密码错误')
    }
    // 第 6 次：锁定
    await login.getByTestId('auth-password-input').fill('Wrong6pass99')
    await login.getByTestId('auth-submit-button').click()
    await expect(login.getByRole('alert').first()).toHaveText(/^密码错误次数过多，请 \d+ 分钟后再试，或使用验证码登录 \/ 找回密码$/)
    await shot(page, testInfo, 'v1.1-6b-password-locked')
    await noOverflow(page)

    // 改用验证码登录：回到手机号 / 邮箱表单
    await login.getByTestId('auth-switch-code').click()
    await expect(login.getByTestId('auth-identifier-input')).toBeVisible()
    await expect(login).toHaveAttribute('data-login-method', 'code')
    await assertPrivacy(page)
  })
})
