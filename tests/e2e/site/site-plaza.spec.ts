/**
 * M3.5-1 广场帖子 E2E（site 模式 + 本地假后端）：帖子本轮只在本机（DATA §20.5）。
 * 重点：页面说明、发帖、刷新后保留；发帖过程对假后端没有帖子相关的写请求。
 */
import { cards, mineCards, openPlaza, publish, IMAGES, plazaDbCounts } from '../plaza-helpers'
import { enterAndWait, expect, recordApi, test, assertPrivacy } from './site-helpers'

test.beforeEach(async ({ page }) => {
  await page.context().grantPermissions([])
  await enterAndWait(page)
})

test('广场可用并显示本机说明；有演示帖', async ({ page }) => {
  await openPlaza(page)
  await expect(page.getByTestId('plaza-local-note')).toContainText('广场内容暂时只存在这台设备上')
  await expect(cards(page).first()).toBeVisible()
  await expect(page.locator('[data-testid="post-card"][data-demo="true"]').first()).toBeVisible()
})

test('发帖后刷新仍在（图与文字）；发帖与刷新期间对假后端没有帖子内容的写请求，也不请求 /posts', async ({ page }) => {
  await openPlaza(page)
  const api = recordApi(page)
  const text = `站点本机帖${Math.random().toString(36).slice(2, 6)}`
  await publish(page, { files: [IMAGES.land.file, IMAGES.port.file], text })
  await expect(mineCards(page)).toHaveCount(1)
  await expect(mineCards(page).first()).toContainText(text)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: '广场' })).toBeVisible()
  await expect(page.getByTestId('plaza-local-note')).toBeVisible()
  await expect(mineCards(page)).toHaveCount(1, { timeout: 10_000 })
  await expect(mineCards(page).first()).toContainText(text)
  await expect(page.getByTestId('post-image-missing')).toHaveCount(0)
  const img = mineCards(page).first().locator('img').first()
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 10_000 }).toBe(true)
  expect(await plazaDbCounts(page)).toMatchObject({ images: 2, posts: 1 })
  const writes = api.filter((l) => l.method !== 'GET' && l.method !== 'HEAD')
  test.info().annotations.push({ type: 'api-writes', description: writes.map((w) => `${w.method} ${new URL(w.url).pathname}`).join(' | ') || '无' })
  for (const l of api) {
    expect(l.url, '不应请求站点帖子接口').not.toMatch(/\/posts/)
    expect(l.body ?? '', '写请求体里不应有帖子文字').not.toContain(text)
  }
  expect(writes.filter((w) => /post|plaza/i.test(w.url))).toEqual([])
})

test('详情直链、删除后刷新不回来；隐私检查通过', async ({ page }) => {
  await openPlaza(page)
  await publish(page, { text: '站点删除测试' })
  const id = await mineCards(page).first().getAttribute('data-post-id')
  await page.goto(`/plaza/${id}`)
  await expect(page.getByTestId('post-detail')).toBeVisible()
  await expect(page.getByTestId('post-text')).toHaveText('站点删除测试')
  await assertPrivacy(page)
  await page.getByTestId('post-delete').click()
  await page.getByTestId('post-delete-confirm').click()
  await expect(page).toHaveURL(/\/plaza$/)
  await page.reload()
  await expect(cards(page).first()).toBeVisible()
  await expect(mineCards(page)).toHaveCount(0)
})
