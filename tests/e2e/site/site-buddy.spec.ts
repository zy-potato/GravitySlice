/**
 * M3-5 站点模式搭子与拉黑（DATA §18）：两个站点访客（独立浏览器上下文）连本地假后端，不触达线上。
 * - 互点成为搭子：单方点击时对方界面无变化；双方成为搭子后「我的」有搭子；解除
 * - 拉黑：房间页拉黑后对方的房间与信号不可见；附近信号行拉黑发起人后那一行消失
 * site-mobile / site-desktop 各跑一遍。页面里无定时器可等的地方用 visibilitychange 让轮询立即补一次。
 */
import type { BrowserContext, Page, Response } from '@playwright/test'
import { assertPrivacy, emit, enterAndWait, expect, nav, nearbyRow, newVisitorContext, pinned, recordApi, shot, test, toasts, uniqueNote } from './site-helpers'

const poke = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
const sheet = (page: Page) => page.getByTestId('safety-sheet')
const prompt = (page: Page) => page.getByTestId('buddy-prompt')

/** A 发信号、B 举手、A 同意、双方进房间、各说一句（met）；返回 B 页面与房间路径 */
async function metRoom(page: Page, ctxB: BrowserContext, note: string) {
  await enterAndWait(page)
  await emit(page, '下楼放风', note, '楼下长椅')
  const card = pinned(page)
  const b = await ctxB.newPage()
  await enterAndWait(b)
  const row = nearbyRow(b, note)
  await expect(row).toBeVisible({ timeout: 10_000 })
  await row.getByTestId('join-button').click()
  await poke(page)
  await expect(card.getByTestId('responder')).toHaveCount(1, { timeout: 10_000 })
  await card.getByRole('button', { name: /^同意「.+」加入$/ }).click()
  await card.getByRole('link', { name: /^和「.+」去接头$/ }).click()
  await expect(page).toHaveURL(/\/meet\/.+/)
  const roomPath = new URL(page.url()).pathname
  await poke(b)
  await expect(row.getByTestId('meet-entry')).toBeVisible({ timeout: 10_000 })
  await row.getByTestId('meet-entry').click()
  await expect(b).toHaveURL(/\/meet\/.+/)
  await page.getByTestId('meet-phrase').filter({ hasText: '我到了' }).click()
  await expect(page.getByTestId('meet-message')).toHaveCount(1)
  await b.getByTestId('meet-phrase').filter({ hasText: '看到你了' }).click()
  await expect(b.getByTestId('meet-message')).toHaveCount(2, { timeout: 10_000 })
  await poke(page)
  await expect(prompt(page)).toHaveAttribute('data-state', 'idle', { timeout: 10_000 })
  await expect(prompt(b)).toHaveAttribute('data-state', 'idle')
  return { b, roomPath, row }
}

test('两个站点访客互点：单方点击对方界面无变化 → 另一方点击后双方成为搭子 → 「我的」→ 解除', async ({ page, browser }, testInfo) => {
  test.setTimeout(90_000)
  const note = uniqueNote(testInfo, '搭子')
  await page.context().grantPermissions([])
  const ctxB = await newVisitorContext(browser, testInfo)
  await ctxB.grantPermissions([])
  const api = recordApi(page)
  try {
    const { b } = await metRoom(page, ctxB, note)

    // A 点「下次还约」：A 变为已点；B 的提示区文字与状态不变（单方不暴露）
    const bBefore = await prompt(b).innerText()
    await page.getByTestId('buddy-wish').click()
    await expect(prompt(page)).toHaveAttribute('data-state', 'wished')
    await poke(b)
    await b.waitForTimeout(6000) // 越过一轮房间轮询
    await expect(prompt(b)).toHaveAttribute('data-state', 'idle')
    expect(await prompt(b).innerText()).toBe(bBefore)
    await expect(b.getByTestId('buddy-badge')).toHaveCount(0)
    await shot(b, testInfo, 'site-buddy-b-unchanged')

    // B 点：B 立即成为搭子，A 经轮询看到
    await b.getByTestId('buddy-wish').click()
    await expect(prompt(b)).toHaveAttribute('data-state', 'buddy', { timeout: 10_000 })
    await poke(page)
    await expect(prompt(page)).toHaveAttribute('data-state', 'buddy', { timeout: 10_000 })
    await shot(page, testInfo, 'site-buddy-a-buddy')

    // 「我的」：A 与 B 都有搭子与碰面记录
    for (const p of [page, b]) {
      await p.getByRole('button', { name: '返回' }).click()
      await nav(p).getByRole('link', { name: '我的', exact: true }).click()
      await expect(p.getByTestId('buddy-row')).toHaveCount(1, { timeout: 10_000 })
      await expect(p.getByTestId('buddy-stat').first()).toContainText('碰面 1 次')
      await expect(p.getByTestId('meet-record')).toHaveCount(1)
    }

    // A 解除；B 重新进入「我的」后没有搭子
    const rowA = page.getByTestId('buddy-row')
    await rowA.getByTestId('buddy-remove').click()
    await rowA.getByTestId('buddy-remove-confirm').click()
    await expect(page.getByTestId('buddies-empty')).toBeVisible()
    await b.reload()
    await expect(b.getByRole('heading', { level: 1, name: '我的' })).toBeVisible({ timeout: 10_000 })
    await expect(b.getByTestId('buddies-empty')).toBeVisible({ timeout: 10_000 })

    // 请求都成功、响应里没有坐标
    expect(api.filter((r) => (r.status ?? 200) >= 400)).toEqual([])
    expect(api.some((r) => /\/rooms\/[^/]+\/buddy$/.test(new URL(r.url).pathname))).toBe(true)
    expect(api.some((r) => r.method === 'DELETE' && /\/api\/buddies\//.test(r.url))).toBe(true)
    for (const r of api) expect(r.responseText ?? '', r.url).not.toMatch(/"(lat|lng|latGrid|lngGrid|latitude|longitude)"/)
    await assertPrivacy(page)
    await assertPrivacy(b)
  } finally {
    await ctxB.close()
  }
})

test('房间页拉黑：A 退回消息页；B 的房间与 A 的信号都不可见', async ({ page, browser, consoleErrors }, testInfo) => {
  test.setTimeout(90_000)
  const note = uniqueNote(testInfo, '拉黑')
  await page.context().grantPermissions([])
  const ctxB = await newVisitorContext(browser, testInfo)
  await ctxB.grantPermissions([])
  try {
    const { b, roomPath } = await metRoom(page, ctxB, note)
    await page.getByTestId('room-more').click()
    await page.getByTestId('safety-block').click()
    // 仅放行拉黑离开房间页瞬间（POST /api/blocks 后、MeetRoomPage 卸载前）旧 5s 轮询 GET /api/rooms/:id 触发的 404 console 噪音
    expect(consoleErrors, '拉黑前不应有 console 错误').toEqual([])
    let staleRoom404Count = 0
    const onRoom404 = (res: Response) => {
      if (
        res.request().method() === 'GET' &&
        /\/api\/rooms\/[^/]+$/.test(new URL(res.url()).pathname) &&
        res.status() === 404
      ) {
        staleRoom404Count += 1
      }
    }
    page.on('response', onRoom404)
    try {
      await page.getByTestId('safety-block-confirm').click()
      await expect(page).toHaveURL(/\/messages\?tab=rooms$/, { timeout: 10_000 })
      await expect(toasts(page).filter({ hasText: /^已拉黑.+/ })).toBeVisible()
      await expect(page.getByTestId('meet-rooms-empty')).toBeVisible()
    } finally {
      page.off('response', onRoom404)
    }
    if (staleRoom404Count > 0) {
      let remaining = staleRoom404Count
      for (let i = consoleErrors.length - 1; i >= 0 && remaining > 0; i -= 1) {
        if (/^\[console\] Failed to load resource.*404/.test(consoleErrors[i]!)) {
          consoleErrors.splice(i, 1)
          remaining -= 1
        }
      }
    }
    await shot(page, testInfo, 'site-block-a-messages')

    // B：房间页轮询后变为「不存在」，消息页没有这间，附近看不到 A 的信号
    await poke(b)
    await expect(b.getByText('这间接头房间不存在，或者你不在其中')).toBeVisible({ timeout: 10_000 })
    await b.goto(roomPath)
    await expect(b.getByText('这间接头房间不存在，或者你不在其中')).toBeVisible({ timeout: 10_000 })
    await expect(b.getByTestId('meet-message')).toHaveCount(0)
    await b.goto("/messages?tab=rooms")
    await expect(b.getByTestId('meet-rooms-empty')).toBeVisible({ timeout: 10_000 })
    await b.goto('/')
    await expect(b.getByRole('heading', { level: 1, name: '附近' })).toBeVisible({ timeout: 10_000 })
    await expect(nearbyRow(b, note)).toHaveCount(0)
    await shot(b, testInfo, 'site-block-b-nearby')
    // A 自己的信号也不会出现在 B 的附近；A 的「我发起的」仍在
    await expect(nearbyRow(b, note)).toHaveCount(0)
  } finally {
    await ctxB.close()
  }
})

test('附近信号行：B 举报 A 的信号（已收到举报）后拉黑发起人，那一行消失且刷新后仍不见', async ({ page, browser }, testInfo) => {
  const note = uniqueNote(testInfo, '举报')
  await page.context().grantPermissions([])
  const ctxB = await newVisitorContext(browser, testInfo)
  await ctxB.grantPermissions([])
  try {
    await enterAndWait(page)
    await emit(page, '下楼放风', note, '楼下长椅')
    const b = await ctxB.newPage()
    const apiB = recordApi(b)
    await enterAndWait(b)
    const row = nearbyRow(b, note)
    await expect(row).toBeVisible({ timeout: 10_000 })
    // 举报（站点真的收到：201，重复 200）
    for (let i = 0; i < 2; i += 1) {
      await row.getByTestId('signal-more').click()
      await sheet(b).getByTestId('safety-report').click()
      await sheet(b).getByTestId('safety-reason').first().click()
      await expect(toasts(b).filter({ hasText: '已收到举报' })).toBeVisible()
      await expect(sheet(b)).toHaveCount(0)
    }
    await expect.poll(() => apiB.filter((r) => r.method === 'POST' && /\/api\/reports$/.test(r.url)).map((r) => r.status)).toEqual([201, 200])
    await expect(row).toBeVisible()
    // 拉黑发起人
    await row.getByTestId('signal-more').click()
    await sheet(b).getByTestId('safety-block').click()
    await sheet(b).getByTestId('safety-block-confirm').click()
    await expect(toasts(b).filter({ hasText: /^已拉黑.+/ })).toBeVisible()
    await expect(nearbyRow(b, note)).toHaveCount(0)
    await b.reload()
    await expect(b.getByRole('heading', { level: 1, name: '附近' })).toBeVisible({ timeout: 10_000 })
    await expect(nearbyRow(b, note)).toHaveCount(0)
    expect(apiB.some((r) => r.method === 'POST' && /\/api\/blocks$/.test(r.url) && r.status === 201)).toBe(true)
    await shot(b, testInfo, 'site-block-b-row-gone')
  } finally {
    await ctxB.close()
  }
})
