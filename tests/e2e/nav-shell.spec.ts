/**
 * M1.5-1 应用外壳：四路由导航（375/768/1280/1440）、发起说明抽屉、首屏无导航、未知路径回首页、图标资源。
 * 注：首屏之外的页面用「拒绝定位」进入，原点 = 默认地标。
 */
import { enter, expect, locationButton, shot, test, ageCheckbox } from './helpers'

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
    const enterButton = page.getByRole('button', { name: '进入' })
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
    // 直接访问深链：新访客先到首屏则点进入后回到该页，二者都接受
    if (await enterButton.isVisible().catch(() => false)) {
      await page.goto('/')
      await ageCheckbox(page).check()
      await enterButton.click()
      await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: route.label, exact: true }).click()
    }
    await expect(page.getByRole('navigation', { name: '主导航' }).locator('[aria-current="page"]')).toHaveText(route.label)
  }
})

test('点「发起」打开三步发起抽屉：话题列表与取消', async ({ page }, testInfo) => {
  await enter(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  await page.getByRole('button', { name: '发起', exact: true }).click()
  const drawer = page.getByRole('dialog')
  await expect(drawer.getByRole('list', { name: '话题' }).getByRole('button')).toHaveCount(6)
  await expect(drawer.getByRole('button', { name: '下一步' })).toBeVisible()
  await expect(drawer.getByRole('button', { name: '取消' })).toBeVisible()
  await shot(page, testInfo, 'compose-drawer')
  await drawer.getByRole('button', { name: '取消' }).click()
  await expect(drawer).toHaveCount(0)
})

test('在「广场」点发起也打开发起抽屉；发出后回到附近页显示置顶卡片', async ({ page }) => {
  await enter(page)
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '广场', exact: true }).click()
  await page.getByRole('button', { name: '发起', exact: true }).click()
  const drawer = page.getByRole('dialog')
  await drawer.getByRole('list', { name: '话题' }).getByRole('button', { name: /^咖啡/ }).click()
  await drawer.getByRole('textbox', { name: /^说一句/ }).fill('广场发起')
  await drawer.getByRole('textbox', { name: /^约在哪/ }).fill('楼下')
  await drawer.getByRole('button', { name: '下一步' }).click()
  await drawer.getByRole('button', { name: '发出信号' }).click()
  await expect(drawer).toHaveCount(0)
  await expect(page.getByText('广场发起').first()).toBeVisible()
})

test('首屏（新访客）没有导航', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: '进入' })).toBeVisible()
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '发起', exact: true })).toHaveCount(0)
})

test('未知路径跳回 /：新访客立即回 /并显示首屏，回访者同样', async ({ page }) => {
  await page.goto('/no-such-page')
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('button', { name: '进入' })).toBeVisible()
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await ageCheckbox(page).check()
  await page.getByRole('button', { name: '进入' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  await page.goto('/also/missing')
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
})

const insideDialog = (page: import('@playwright/test').Page) =>
  page.evaluate(() => !!document.activeElement?.closest('[role=dialog]'))

test('键盘打开「发起」说明抽屉：焦点进入对话框，Esc 关闭后回到触发按钮', async ({ page }) => {
  await enter(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  const trigger = page.getByRole('button', { name: '发起', exact: true }).locator('visible=true').first()
  await trigger.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect.poll(() => insideDialog(page)).toBe(true)
  await page.keyboard.press('Escape')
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
