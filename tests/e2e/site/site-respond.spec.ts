/**
 * M3-1 站点模式回应（DATA §14.1、§14.3、§14.5）：演示信号的回应走本机；真实信号的回应在 M3-4 前得到 not_implemented。
 * site-mobile / site-desktop 各跑一遍；站点前端连本地假后端，不触达线上。
 */
import { enterAndWait, emit, expect, newVisitorContext, nearbyRow, recordApi, rows, test, toasts, uniqueNote } from './site-helpers'

test('回应演示信号：走本机，显示「等对方同意」，不向站点发回应请求', async ({ page }) => {
  await page.context().grantPermissions([])
  const api = recordApi(page)
  await enterAndWait(page)
  const demo = rows(page).filter({ hasText: '演示' }).first()
  await expect(demo).toBeVisible({ timeout: 10_000 })
  const id = await demo.locator('article').getAttribute('data-signal-id')
  expect(id).toBeTruthy()
  await demo.getByTestId('join-button').click()
  const mine = page.locator(`article[data-signal-id="${id}"]`)
  await expect(mine.getByTestId('my-response')).toHaveAttribute('data-status', 'pending')
  await expect(mine.getByTestId('my-response')).toHaveText('等对方同意')
  await expect(mine.getByTestId('join-button')).toHaveCount(0)
  expect(api.filter((r) => /\/responses/.test(r.url))).toEqual([])
})

test('回应真实信号：走站点，显示「等对方同意」，请求 POST /signals/:id/responses，不再出现「暂时还不能回应」', async ({ page, browser }, testInfo) => {
  const note = uniqueNote(testInfo, '真实')
  await page.context().grantPermissions([])
  const ctxA = await newVisitorContext(browser, testInfo)
  try {
    const a = await ctxA.newPage()
    await ctxA.grantPermissions([])
    await enterAndWait(a)
    await emit(a, '下楼放风', note, '楼下长椅')

    const api = recordApi(page)
    await enterAndWait(page)
    const row = nearbyRow(page, note)
    await expect(row).toBeVisible({ timeout: 10_000 })
    await expect(row.getByText('演示', { exact: true })).toHaveCount(0)
    await row.getByTestId('join-button').click()
    await expect(row.getByTestId('my-response')).toHaveAttribute('data-status', 'pending')
    await expect(row.getByTestId('my-response')).toHaveText('等对方同意')
    await expect(row.getByTestId('join-button')).toHaveCount(0)
    await expect(toasts(page).filter({ hasText: '暂时还不能回应' })).toHaveCount(0)
    const posts = api.filter((r) => r.method === 'POST' && /\/api\/signals\/[^/]+\/responses$/.test(new URL(r.url).pathname))
    expect(posts).toHaveLength(1)
    await expect.poll(() => posts[0]?.status).toBe(201) // 响应事件比界面更新晚一拍
  } finally {
    await ctxA.close()
  }
})
