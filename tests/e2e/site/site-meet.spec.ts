/**
 * M3-4 站点模式「回应 → 同意 → 接头房间 → 互发消息」（DATA §17）：两个站点访客（独立浏览器上下文）走完整链路。
 * 站点前端连本地假后端，不触达线上。site-mobile / site-desktop 各跑一遍。
 * 页面里没有定时器可等的地方用 visibilitychange 让轮询立即补一次，免得干等 15 秒。
 */
import type { Page } from '@playwright/test'
import { assertPrivacy, emit, enterAndWait, expect, newVisitorContext, nearbyRow, pinned, recordApi, shot, test, uniqueNote } from './site-helpers'

const poke = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
const mine = (page: Page) => page.locator('[data-testid="meet-message"][data-mine="true"]')
const theirs = (page: Page) => page.locator('[data-testid="meet-message"][data-mine="false"]')

test('两个站点访客：发信号 → 想加入 → 同意 → 双方进房间 → 互发消息', async ({ page, browser }, testInfo) => {
  test.setTimeout(90_000)
  const note = uniqueNote(testInfo, '接头')
  await page.context().grantPermissions([])
  const ctxB = await newVisitorContext(browser, testInfo)
  await ctxB.grantPermissions([])
  const apiA = recordApi(page)
  try {
    // A 发信号
    await enterAndWait(page)
    await emit(page, '下楼放风', note, '楼下长椅')
    const card = pinned(page)
    await expect(card.getByText(note)).toBeVisible()

    // B 看到并想加入
    const b = await ctxB.newPage()
    const bErrors: string[] = []
    b.on('console', (m) => m.type() === 'error' && bErrors.push(m.text()))
    b.on('pageerror', (e) => bErrors.push(String(e)))
    const apiB = recordApi(b)
    await enterAndWait(b)
    const row = nearbyRow(b, note)
    await expect(row).toBeVisible({ timeout: 10_000 })
    await row.getByTestId('join-button').click()
    await expect(row.getByTestId('my-response')).toHaveAttribute('data-status', 'pending')

    // A 看到「想加入」并同意，立刻出现「去接头」
    await poke(page)
    await expect(card.getByTestId('responder')).toHaveCount(1, { timeout: 10_000 })
    await card.getByRole('button', { name: /^同意「.+」加入$/ }).click()
    const entryA = card.getByRole('link', { name: /^和「.+」去接头$/ })
    await expect(entryA).toBeVisible({ timeout: 5000 })

    // B 看到已同意
    await poke(b)
    await expect(row.getByTestId('my-response')).toHaveAttribute('data-status', 'accepted', { timeout: 10_000 })
    await shot(b, testInfo, 'site-meet-b-accepted')

    // 双方进房间
    await entryA.click()
    await expect(page).toHaveURL(/\/meet\/.+/)
    await row.getByTestId('meet-entry').click()
    await expect(b).toHaveURL(/\/meet\/.+/)
    await expect(page.getByTestId('meet-empty')).toBeVisible()
    await expect(b.getByTestId('meet-empty')).toBeVisible()

    // 互发消息：B 先发，A 5 秒轮询内看到；A 再发，B 看到
    await b.getByTestId('meet-phrase').filter({ hasText: '我到了' }).click()
    await expect(mine(b)).toHaveCount(1)
    await expect(theirs(page)).toHaveCount(1, { timeout: 10_000 })
    await expect(theirs(page).first()).toContainText('我到了')
    await page.getByTestId('meet-phrase').filter({ hasText: '看到你了' }).click()
    await expect(mine(page)).toHaveCount(1)
    await expect(theirs(b)).toHaveCount(1, { timeout: 10_000 })
    await expect(theirs(b).first()).toContainText('看到你了')
    await shot(page, testInfo, 'site-meet-a-room')
    await shot(b, testInfo, 'site-meet-b-room')

    // 房间页走合并读取：只有 GET /api/rooms/:id，没有单独拉 /messages（DATA §17.7）
    for (const log of [apiA, apiB]) {
      const roomGets = log.filter((r) => r.method === 'GET' && /\/api\/rooms\/[^/]+$/.test(new URL(r.url).pathname))
      expect(roomGets.length).toBeGreaterThan(0)
      expect(log.filter((r) => r.method === 'GET' && /\/api\/rooms\/[^/]+\/messages$/.test(new URL(r.url).pathname))).toHaveLength(0)
      expect(log.filter((r) => r.method === 'POST' && /\/messages$/.test(new URL(r.url).pathname)).length).toBe(1)
      expect(log.every((r) => (r.status ?? 200) < 400), JSON.stringify(log.filter((r) => (r.status ?? 200) >= 400))).toBe(true)
      for (const r of log) {
        expect(r.responseText ?? '', r.url).not.toMatch(/"(lat|lng|latGrid|lngGrid|latitude|longitude)"/)
      }
    }
    await assertPrivacy(page)
    await assertPrivacy(b)
    expect(bErrors, `B 的 console 错误：${bErrors.join('\n')}`).toEqual([])
  } finally {
    await ctxB.close()
  }
})

test('站点房间：第三个访客用房间链接打开 → 房间不存在，且看不到消息', async ({ page, browser }, testInfo) => {
  const note = uniqueNote(testInfo, '外人')
  await page.context().grantPermissions([])
  const ctxB = await newVisitorContext(browser, testInfo)
  const ctxC = await newVisitorContext(browser, testInfo)
  await ctxB.grantPermissions([])
  await ctxC.grantPermissions([])
  try {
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
    await page.getByTestId('meet-phrase').filter({ hasText: '我到了' }).click()
    await expect(mine(page)).toHaveCount(1)

    const c = await ctxC.newPage()
    await enterAndWait(c)
    // 站内跳转（site 模式刷新也保留身份，但用 SPA 跳转更接近点链接）
    await c.goto(roomPath)
    await expect(c.getByTestId('meet-message')).toHaveCount(0)
    await expect(c.getByText('我到了')).toHaveCount(0)
    await expect(c.getByText('这间接头房间不存在，或者你不在其中')).toBeVisible({ timeout: 10_000 })
  } finally {
    await ctxB.close()
    await ctxC.close()
  }
})
