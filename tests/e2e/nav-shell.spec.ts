/**
 * M1.5-1 应用外壳：四路由导航（375/768/1280/1440）、发起说明抽屉、首屏无导航、未知路径回首页、图标资源。
 * V1.3-3：「发起」先打开双选面板（发起信号 / 发广场帖子），支持 Esc 与焦点回归；写流程用正式账号进入。
 * 注：首屏之外的页面用「拒绝定位」进入，原点 = 默认地标。
 */
import {
  ageCheckbox,
  composeButton,
  composeSheet,
  enter,
  enterAsRegistered,
  expect,
  locationButton,
  openComposePost,
  openEmitSignal,
  shot,
  test,
} from './helpers'

const WIDTHS = [375, 768, 1280, 1440] as const
const ROUTES = [
  { label: '附近', path: '/' },
  { label: '广场', path: '/plaza' },
  { label: '消息', path: '/messages' },
  { label: '我的', path: '/me' },
] as const

for (const width of WIDTHS) {
  test(`四项导航在 ${width} 宽度可用，当前项 aria-current，且只有 1 个 navigation`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width < 768 ? 812 : 800 })
    await enter(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    for (const route of ROUTES) {
      const nav = page.getByRole('navigation', { name: '主导航' })
      await expect(nav).toHaveCount(1)
      await expect(page.getByRole('navigation')).toHaveCount(1)
      await nav.getByRole('link', { name: route.label, exact: true }).click()
      await expect(page).toHaveURL(new RegExp(`${route.path === '/' ? '/$' : route.path + '$'}`))
      await expect(page.getByRole('heading', { level: 1, name: route.label })).toBeVisible()
      const current = page.getByRole('navigation', { name: '主导航' }).locator('[aria-current="page"]')
      await expect(current).toHaveCount(1)
      await expect(current).toHaveText(route.label)
      // 其余三项不带 aria-current
      await expect(page.getByRole('navigation', { name: '主导航' }).getByRole('link')).toHaveCount(4)
      await expect(page.getByRole('navigation')).toHaveCount(1)
    }
    await shot(page, testInfo, `nav-${width}`)
    // 页面无横向滚动
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
  })
}

test('直接打开 /plaza /messages /me 也能渲染并高亮对应项', async ({ page }) => {
  for (const route of ROUTES.slice(1)) {
    await page.goto(route.path)
    // Welcome 是懒加载分块（V1.2-6 首包瘦身），goto 后立刻 isVisible 可能读到空首屏：
    // 先等「进入」按钮或外壳导航任一出现，再判断走新访客还是回访者分支。
    const enterButton = page.getByTestId('login-demo-account')
    await expect
      .poll(async () => {
        const welcome = await enterButton.isVisible().catch(() => false)
        const shell = await page
          .getByRole('navigation', { name: '主导航' })
          .isVisible()
          .catch(() => false)
        return welcome || shell
      })
      .toBe(true)
    // 直接访问深链：未登录会重定向到 /login?from=...，登录后自动回到该页
    if (await enterButton.isVisible().catch(() => false)) {
      await ageCheckbox(page).check()
      await enterButton.click()
    }
    await expect(page.getByRole('navigation', { name: '主导航' }).locator('[aria-current="page"]')).toHaveText(route.label)
    // 等懒加载目标页标题渲染完再跳下一个路由，避免 WebKit 中断尚未下完的 ES 模块脚本
    await expect(page.getByRole('heading', { level: 1, name: route.label })).toBeVisible()
  }
})

test('点「发起」先出双选面板（aria-haspopup=dialog）；选「发起信号」打开三步发起抽屉：7 个话题与取消', async ({ page }, testInfo) => {
  await enterAsRegistered(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  await expect(composeButton(page).locator('visible=true').first()).toHaveAttribute('aria-haspopup', 'dialog')
  await composeButton(page).click()
  const sheet = composeSheet(page)
  await expect(sheet).toBeVisible()
  await expect(sheet.getByTestId('compose-action-signal')).toContainText('发起信号')
  await expect(sheet.getByTestId('compose-action-post')).toContainText('发广场帖子')
  await shot(page, testInfo, 'compose-action-sheet')
  await sheet.getByTestId('compose-action-signal').click()
  const drawer = page.getByRole('dialog').filter({ has: page.getByRole('list', { name: '话题' }) })
  await expect(drawer.getByRole('list', { name: '话题' }).getByRole('button')).toHaveCount(7)
  await expect(drawer.getByRole('list', { name: '话题' }).getByRole('button', { name: /^其他/ })).toBeVisible()
  await expect(drawer.getByRole('button', { name: '下一步' })).toBeVisible()
  await expect(drawer.getByRole('button', { name: '取消' })).toBeVisible()
  await shot(page, testInfo, 'compose-drawer')
  await drawer.getByRole('button', { name: '取消' }).click()
  await expect(drawer).toHaveCount(0)
})

test('「发起」→「发广场帖子」跳到广场并打开发帖抽屉', async ({ page }) => {
  await enterAsRegistered(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  const composer = await openComposePost(page)
  await expect(page).toHaveURL(/\/plaza$/)
  await composer.getByTestId('composer-close').click()
  await expect(composer).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1, name: '广场' })).toBeVisible()
})

test('在「广场」点发起也打开发起抽屉；发出后回到附近页显示置顶卡片', async ({ page }) => {
  await enterAsRegistered(page)
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '广场', exact: true }).click()
  const drawer = await openEmitSignal(page)
  await drawer.getByRole('list', { name: '话题' }).getByRole('button', { name: /^咖啡/ }).click()
  await drawer.getByRole('textbox', { name: /^说一句/ }).fill('广场发起')
  await drawer.getByRole('textbox', { name: /^约在哪/ }).fill('楼下')
  await drawer.getByRole('button', { name: '下一步' }).click()
  await drawer.getByRole('button', { name: '发出信号' }).click()
  await expect(drawer).toHaveCount(0)
  await expect(page.getByText('广场发起').first()).toBeVisible()
})

test('首屏（未登录）没有导航且重定向到 /login', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByTestId('login-demo-account')).toBeVisible()
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '发起', exact: true })).toHaveCount(0)
})

test('未知路径跳回 /：未登录最终落 /login，登录后未知路径回 /', async ({ page }) => {
  await page.goto('/no-such-page')
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByTestId('login-demo-account')).toBeVisible()
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await ageCheckbox(page).check()
  await page.getByTestId('login-demo-account').click()
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  await page.goto('/also/missing')
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
})

const insideDialog = (page: import('@playwright/test').Page) =>
  page.evaluate(() => !!document.activeElement?.closest('[role=dialog]'))

test('键盘打开「发起」双选面板：焦点进入面板，Esc 关闭后回到「发起」按钮（游客也能打开面板）', async ({ page }) => {
  await enter(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  const trigger = composeButton(page).locator('visible=true').first()
  await trigger.focus()
  await page.keyboard.press('Enter')
  await expect(composeSheet(page)).toBeVisible()
  await expect.poll(() => insideDialog(page)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(composeSheet(page)).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test('键盘打开选位置抽屉：焦点进入对话框，Esc 关闭后回到触发按钮', async ({ page }) => {
  await enter(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  const trigger = locationButton(page)
  await trigger.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect.poll(() => insideDialog(page)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test('1024 宽度：切片栏 tablist 不横向溢出', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 800 })
  await enter(page)
  const tablist = page.getByRole('tablist').first()
  await expect(tablist).toBeVisible()
  const m = await tablist.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }))
  expect(m.sw, `scrollWidth ${m.sw} > clientWidth ${m.cw}`).toBeLessThanOrEqual(m.cw)
  const page_ = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(page_).toBeLessThanOrEqual(0)
})

test('favicon.svg 与 apple-touch-icon.png 返回 200，index.html 声明 apple-touch-icon', async ({ page, request }) => {
  for (const url of ['/favicon.svg', '/apple-touch-icon.png']) {
    const res = await request.get(url)
    expect(res.status(), url).toBe(200)
    expect((await res.body()).length, url).toBeGreaterThan(100)
  }
  expect((await request.get('/apple-touch-icon.png')).headers()['content-type']).toContain('image/png')
  await page.goto('/')
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('href', /apple-touch-icon\.png/)
  await expect(page.locator('link[rel="icon"]')).toHaveCount(1)
})
