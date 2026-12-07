/**
 * V1.2-4b 精简真浏览器连 Docker 8787 烟雾测试（VITE_DATA_MODE=api）：
 * 验证：1. 首屏 / 游客进入与零坐标泄露；2. 广场发帖含 #标签 -> 卡片露 #标签 -> 详情点 #标签跳 /search 精准过滤并删帖清理；
 * 3. /me/privacy 切换「个性化内容推荐」开关并刷新保留（测试后恢复 true）。
 */
import type { Page } from '@playwright/test'

import { enterAsRegistered, expect, openEmitSignal, readLocalStorage, test } from './helpers'
import { cards, composer, openComposer } from './plaza-helpers'

async function assertApiPrivacyClean(page: Page): Promise<void> {
  const ls = await readLocalStorage(page)
  const originRaw = ls['gs.origin']
  if (originRaw) {
    const origin = JSON.parse(originRaw) as Record<string, unknown>
    if ('lat' in origin || 'lng' in origin) {
      expect(origin.snapped).toBe(true)
    }
  }
  const bodyText = await page.locator('body').innerText()
  expect(bodyText).not.toMatch(/\b\d{2,3}\.\d{5,}\b/)
}

test.describe('V1.2-4b 真 API 浏览器烟雾（Docker 8787）', () => {
  test('1. 首页引导、广场发帖含 #标签 -> 详情跳转精准标签过滤 -> 删帖清理', async ({ page, context }) => {
    test.setTimeout(90_000)
    await context.grantPermissions([])
    await enterAsRegistered(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await assertApiPrivacyClean(page)

    // 切到广场（真实 Docker API）
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '广场', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: '广场' })).toBeVisible()

    const uniqueTag = `烟雾${Date.now().toString().slice(-5)}${Math.floor(Math.random() * 90 + 10)}`
    const c = await openComposer(page)
    await c.getByTestId('composer-title').fill(`真后端联调 ${uniqueTag}`)
    await c.getByTestId('composer-text').fill(`下午去喝杯冰美式 #${uniqueTag}`)
    await c.getByTestId('composer-slices').getByRole('radio', { name: /^咖啡/ }).click()
    await c.getByTestId('composer-publish').click()
    await expect(composer(page)).toHaveCount(0, { timeout: 15_000 })

    // 广场卡片露出 #标签（P6）
    const createdCard = cards(page).filter({ hasText: uniqueTag }).first()
    await expect(createdCard).toBeVisible({ timeout: 15_000 })
    await expect(createdCard.getByTestId('post-card-tag').filter({ hasText: `#${uniqueTag}` })).toBeVisible()

    // 进详情点 #标签 跳 /search 精准标签筛选
    await createdCard.click()
    await expect(page.getByTestId('post-detail')).toBeVisible()
    const detailTag = page.getByTestId('post-tag').filter({ hasText: `#${uniqueTag}` }).first()
    await expect(detailTag).toBeVisible()
    const detailUrl = page.url()
    await detailTag.click()

    await expect(page).toHaveURL(/\/search\?/)
    await expect(page).toHaveURL(/tag=/)
    await expect(page.getByTestId('search-active-tag')).toContainText(`#${uniqueTag}`)
    await expect(cards(page).filter({ hasText: uniqueTag }).first()).toBeVisible({ timeout: 15_000 })

    // 回到详情删帖清理，保持本机 Docker 开发库干净
    await page.goto(detailUrl)
    await expect(page.getByTestId('post-detail')).toBeVisible()
    await page.getByTestId('post-delete').click()
    await page.getByTestId('post-delete-confirm').click()
    await expect(page).toHaveURL(/\/plaza/)
  })

  test('2. 隐私设置「个性化内容推荐」真后端持久化与刷新恢复', async ({ page, context }) => {
    test.setTimeout(60_000)
    await context.grantPermissions([])
    // V1.3-4 收口 code-v1.3-3 M-3：游客改设置统一 403 auth_required，此处以正式账号操作
    await enterAsRegistered(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()

    await page.evaluate(() => {
      history.pushState({}, '', '/me/privacy')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    const toggle = page.getByTestId('privacy-personalize')
    await expect(toggle).toBeVisible({ timeout: 15_000 })
    await expect(toggle).toHaveAttribute('aria-checked', 'true')

    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'false')

    await page.reload()
    await expect(page.getByTestId('privacy-personalize')).toHaveAttribute('aria-checked', 'false', { timeout: 15_000 })

    // 恢复默认开启
    await page.getByTestId('privacy-personalize').click()
    await expect(page.getByTestId('privacy-personalize')).toHaveAttribute('aria-checked', 'true')
    await assertApiPrivacyClean(page)
  })

  test('3. 服务端校验 400 field 精准回退步骤与断网友好降级（迁自原 site-mode）', async ({ page, context, consoleErrors }) => {
    test.setTimeout(60_000)
    await context.grantPermissions([])
    await enterAsRegistered(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()

    // 模拟 POST /api/signals 返回 400 field=note，确认发起抽屉停在第 2 步并透出服务端原因
    await page.route('**/api/signals', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'invalid_input', reason: '一句话包含违规内容，请修改后重试', field: 'note' } }),
          })
        : route.continue(),
    )
    await openEmitSignal(page)
    const d = page.getByRole('dialog')
    await expect(d).toBeVisible()
    await d.getByRole('list', { name: '话题' }).getByRole('button', { name: /^篮球/ }).click()
    await d.getByRole('textbox', { name: /^说一句/ }).fill('测试服务端校验')
    await d.getByRole('textbox', { name: /^约在哪/ }).fill('楼下球场')
    await d.getByRole('button', { name: '下一步' }).click()
    await d.getByRole('button', { name: '发出信号' }).click()
    await expect(d.getByText('一句话包含违规内容，请修改后重试')).toBeVisible()
    await expect(d.getByRole('textbox', { name: /^说一句/ })).toBeVisible()

    // 模拟网络中断：页面给出友好错误提示而不崩溃白屏
    await page.unroute('**/api/signals')
    await page.route('**/api/signals', (route) =>
      route.request().method() === 'POST' ? route.abort('failed') : route.continue(),
    )
    await d.getByRole('button', { name: '下一步' }).click()
    await d.getByRole('button', { name: '发出信号' }).click()
    await expect(d.getByRole('alert').first()).toBeVisible({ timeout: 5_000 })

    // 仅清理本用例刻意制造的 400 与断网控制台日志，仍严格守卫零 pageerror 或其他未预期错误
    for (let i = consoleErrors.length - 1; i >= 0; i -= 1) {
      if (
        consoleErrors[i]?.includes('status of 400') ||
        consoleErrors[i]?.includes('net::ERR_FAILED')
      ) {
        consoleErrors.splice(i, 1)
      }
    }
  })

  test('4. V1.4-5 真后端取消游客：登录页无「先逛逛」与 D3 演示按钮 + D1 单帖只读分享落地与回跳', async ({
    page,
    browser,
    context,
  }) => {
    test.setTimeout(90_000)
    await context.grantPermissions([])

    // 1. 未登录访问 /plaza 重定向到 /login?from=%2Fplaza；api 构建绝不出现「先逛逛」与 D3 本机演示登录按钮
    await page.goto('/plaza')
    await expect(page).toHaveURL(/\/login\?from=%2Fplaza/)
    const login = page.getByTestId('login-page')
    await expect(login).toBeVisible()
    await expect(login.getByTestId('login-guest-enter')).toHaveCount(0)
    await expect(login.getByTestId('login-demo-account')).toHaveCount(0)
    await expect(page.getByText('先逛逛')).toHaveCount(0)

    // 2. 正式账号发一篇帖子，取其分享路径 /plaza/:postId
    await enterAsRegistered(page)
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '广场', exact: true }).click()
    const tag = `分享${Date.now().toString().slice(-5)}`
    const c = await openComposer(page)
    await c.getByTestId('composer-title').fill(`D1 真后端分享 ${tag}`)
    await c.getByTestId('composer-text').fill(`验证未登录只读落地页 #${tag}`)
    await c.getByTestId('composer-publish').click()
    await expect(composer(page)).toHaveCount(0, { timeout: 15_000 })
    const createdCard = cards(page).filter({ hasText: tag }).first()
    await expect(createdCard).toBeVisible({ timeout: 15_000 })
    await createdCard.click()
    await expect(page.getByTestId('post-detail')).toBeVisible()
    const sharePath = new URL(page.url()).pathname

    // 3. 另开完全无 Cookie / 无 localStorage 的匿名上下文打开分享链接 → D1 只读落地页
    const anonCtx = await browser.newContext({ viewport: page.viewportSize() ?? { width: 375, height: 812 } })
    try {
      const anonPage = await anonCtx.newPage()
      await anonPage.goto(`${new URL(page.url()).origin}${sharePath}`)
      const preview = anonPage.getByTestId('public-post-preview')
      await expect(preview).toBeVisible({ timeout: 15_000 })
      await expect(preview).toContainText(`D1 真后端分享 ${tag}`)
      await expect(preview.getByTestId('public-post-author').locator('a, button')).toHaveCount(0)
      await expect(anonPage.getByRole('navigation', { name: '主导航' })).toHaveCount(0)
      await expect(anonPage.getByTestId('post-comment')).toHaveCount(0)
      await preview.getByTestId('public-post-login-cta').click()
      await expect(anonPage).toHaveURL(new RegExp(`/login\\?from=${encodeURIComponent(sharePath).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
    } finally {
      await anonCtx.close()
    }

    // 4. 清理测试帖子
    await page.getByTestId('post-delete').click()
    await page.getByTestId('post-delete-confirm').click()
    await expect(page).toHaveURL(/\/plaza/)
  })
})
