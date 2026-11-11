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

test('回应真实信号：轻提示「这条信号暂时还不能回应」，状态不变，仍可再点', async ({ page, browser, noise }, testInfo) => {
  // 站点回应路由现为 501（M3-4 实现），浏览器会为此打一条资源加载日志，不是应用错误
  noise.allow.push(/status of 501/)
  const note = uniqueNote(testInfo, '真实')
  await page.context().grantPermissions([])
  const ctxA = await newVisitorContext(browser, testInfo)
  try {
    const a = await ctxA.newPage()
    await ctxA.grantPermissions([])
    await enterAndWait(a)
    await emit(a, '下楼放风', note, '楼下长椅')

    await enterAndWait(page)
    const row = nearbyRow(page, note)
    await expect(row).toBeVisible({ timeout: 10_000 })
    await expect(row.getByText('演示', { exact: true })).toHaveCount(0)
    await row.getByTestId('join-button').click()
    await expect(toasts(page).filter({ hasText: '这条信号暂时还不能回应' })).toBeVisible()
    await expect(row.getByTestId('my-response')).toHaveCount(0)
    await expect(row.getByTestId('join-button')).toBeVisible()
    await expect(row.getByTestId('join-button')).toBeEnabled()
  } finally {
    await ctxA.close()
  }
})
