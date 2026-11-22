/**
 * M2-4 站点模式 E2E（DATA §13）：站点前端（VITE_DATA_MODE=site）+ 本地假后端（routes.mjs + 假数据库）。
 * 双访客互相可见、结束后消失、限流 / 断网退回本机演示、401 换新身份、发起抽屉 field 定位、刷新保留本人信号、隐私。
 * site-mobile（webkit 375）与 site-desktop（chromium 1280）各跑一遍。
 */
import type { Page } from '@playwright/test'
import { assertPrivacy, readLocalStorage, rows, shot, toasts, wide } from './site-helpers'
import {
  BROWSER_NETWORK_NOISE,
  drawer,
  emit,
  enterAndWait,
  enterButton,
  enterSite,
  expect,
  localOnlyNote,
  nearbyRow,
  newVisitorContext,
  openEmit,
  pinned,
  recordApi,
  test,
  uniqueNote,
  welcomeNotice,
} from './site-helpers'

const FALLBACK_BUSY = '现在人多，先带你看演示'
const FALLBACK_OFFLINE = '没能连上，先带你看演示'
const RENEWED = '身份已失效，已为你换一个新代号'
const ID_KEYS = ['gs.visitorId', 'gs.visitorKey', 'gs.profile'] as const

test.describe('双访客（真实站点路径）', () => {
  test('A 发信号 → B 在附近看到（非演示）；A 结束 → B 刷新后消失；常驻说明不出现', async ({ page, browser }, testInfo) => {
    const note = uniqueNote(testInfo, '放风')
    await page.context().grantPermissions([])
    await enterAndWait(page)
    await expect(localOnlyNote(page)).toHaveCount(0)
    await emit(page, '下楼放风', note, '楼下长椅')
    await expect(pinned(page).getByText(note)).toBeVisible()

    const ctxB = await newVisitorContext(browser, testInfo)
    try {
      const b = await ctxB.newPage()
      const bErrors: string[] = []
      b.on('console', (m) => m.type() === 'error' && bErrors.push(m.text()))
      b.on('pageerror', (e) => bErrors.push(String(e)))
      await enterAndWait(b)
      const row = nearbyRow(b, note)
      await expect(row).toBeVisible({ timeout: 10_000 })
      // 非演示：行内没有「演示」标记，且有 A 的代号
      await expect(row.getByText('演示', { exact: true })).toHaveCount(0)
      await expect(row.getByText('楼下长椅')).toBeVisible()
      await shot(b, testInfo, 'site-b-sees-a')
      // B 自己的列表里 A 的信号没有「我发起的」置顶
      await expect(pinned(b)).toHaveCount(0)

      // A 结束
      const card = pinned(page)
      await card.getByRole('button', { name: '结束这条「下楼放风」信号' }).click()
      await card.getByRole('button', { name: '确定结束' }).click()
      await expect(pinned(page)).toHaveCount(0)
      await expect(toasts(page).filter({ hasText: '这条信号已结束' })).toBeVisible()

      await b.reload()
      await expect(rows(b).first()).toBeVisible({ timeout: 10_000 })
      await expect(nearbyRow(b, note)).toHaveCount(0)
      expect(bErrors).toEqual([])
    } finally {
      await ctxB.close()
    }
  })

  test('刷新后本人信号仍在（站点保存）；「我的」页也列出', async ({ page }, testInfo) => {
    const note = uniqueNote(testInfo, '保存')
    await page.context().grantPermissions([])
    await enterAndWait(page)
    await emit(page, '咖啡', note, '咖啡机旁')
    await expect(pinned(page).getByText(note)).toBeVisible()
    const idBefore = (await readLocalStorage(page))['gs.visitorId']

    await page.reload()
    await expect(page.getByRole('button', { name: '进入' })).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    expect((await readLocalStorage(page))['gs.visitorId']).toBe(idBefore)
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的', exact: true }).first().click()
    await expect(page.getByText(note).first()).toBeVisible({ timeout: 10_000 })
    await shot(page, testInfo, 'site-reload-keeps-mine')
  })

  test('改代号：服务端保存，刷新后不变', async ({ page }) => {
    await page.context().grantPermissions([])
    await enterAndWait(page)
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的', exact: true }).first().click()
    const section = page.locator('section[aria-label="我的代号"]')
    await expect(section).toBeVisible()
    const before = ((await section.locator('p').first().textContent()) ?? '').trim()
    expect(before.length).toBeGreaterThan(0)
    await page.reload()
    await expect(section).toBeVisible()
    expect(((await section.locator('p').first().textContent()) ?? '').trim()).toBe(before)
  })
})

test.describe('发起抽屉：field 定位（服务端拒绝）', () => {
  async function fillAndSubmit(page: Page, slice: string, note: string) {
    const d = await openEmit(page)
    await d.getByRole('list', { name: '话题' }).getByRole('button', { name: new RegExp(`^${slice}`) }).click()
    await d.getByRole('textbox', { name: /^说一句/ }).fill(note)
    await d.getByRole('textbox', { name: /^约在哪/ }).fill('楼下')
    await d.getByRole('button', { name: '下一步' }).click()
    await d.getByRole('button', { name: '发出信号' }).click()
    return d
  }

  test('同切片第二条：界面不知道已有进行中（我的信号读到空）→ 真实服务端 409 field=slice → 回到第 ① 步并显示服务端原因', async ({ page, context, noise }, testInfo) => {
    noise.allow.push(...BROWSER_NETWORK_NOISE) // 服务端 409 时浏览器自己打一条「资源加载失败」
    await context.grantPermissions([])
    await enterAndWait(page)
    // 同一访客的另一个标签页先发一条咖啡（真实服务端保存）
    const tab2 = await context.newPage()
    await tab2.goto('/')
    await expect(tab2.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
    await emit(tab2, '咖啡', uniqueNote(testInfo, '先到'))
    await tab2.close()

    // 本页读「我的信号」得到空（模拟读到旧数据），抽屉因此不拦；真实的 POST /api/signals 由假后端拒绝
    await page.route('**/api/me/signals', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [] }) }),
    )
    const d = await fillAndSubmit(page, '咖啡', uniqueNote(testInfo, '后到'))
    await expect(d.getByText('第 1 / 3 步')).toBeVisible()
    await expect(d.getByRole('status').filter({ hasText: '咖啡' })).toBeVisible()
    await expect(d.getByRole('textbox', { name: /^说一句/ })).toHaveCount(0)
    await shot(page, testInfo, 'site-field-slice')
  })

  const cases: Array<{ field: string; reason: string; step: string }> = [
    { field: 'note', reason: '一句话包含敏感词「测试」，请修改后重试', step: '第 2 / 3 步' },
    { field: 'placeLabel', reason: '地标不能超过 30 字', step: '第 2 / 3 步' },
    { field: 'place', reason: '定位坐标无效，请重新定位或手动选择地标', step: '第 2 / 3 步' },
    { field: 'ttl', reason: '有效期只能是 15/30/60/120 分钟', step: '第 3 / 3 步' },
    { field: 'need', reason: '还缺的人数需要是 1–9 的整数', step: '第 3 / 3 步' },
  ]
  for (const c of cases) {
    test(`服务端 field=${c.field} 的 400 → 回到对应步并显示原因（响应用 page.route 模拟）`, async ({ page, context, noise }, testInfo) => {
      noise.allow.push(...BROWSER_NETWORK_NOISE)
      await context.grantPermissions([])
      await enterAndWait(page)
      await page.route('**/api/signals', (route) =>
        route.request().method() === 'POST'
          ? route.fulfill({
              status: 400,
              contentType: 'application/json',
              body: JSON.stringify({ error: { code: 'invalid_input', reason: c.reason, field: c.field } }),
            })
          : route.continue(),
      )
      const d = await fillAndSubmit(page, '篮球', uniqueNote(testInfo, '球'))
      await expect(d.getByText(c.reason)).toBeVisible()
      await expect(d.getByText(c.step)).toBeVisible()
      await expect(drawer(page)).toBeVisible()
      await expect(pinned(page)).toHaveCount(0)
    })
  }

  test('服务端拒绝没有 field（403 forbidden）→ 留在第 ③ 步显示原因，不关抽屉', async ({ page, context, noise }, testInfo) => {
    noise.allow.push(...BROWSER_NETWORK_NOISE)
    await context.grantPermissions([])
    await enterAndWait(page)
    await page.route('**/api/signals', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({
            status: 403,
            contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'forbidden', reason: '请先确认年满 18 岁' } }),
          })
        : route.continue(),
    )
    const d = await fillAndSubmit(page, '篮球', uniqueNote(testInfo, '球'))
    await expect(d.getByText('请先确认年满 18 岁')).toBeVisible()
    await expect(d.getByText('第 3 / 3 步')).toBeVisible()
  })
})

test.describe('进入中的状态', () => {
  test('请求在途时按钮显示「正在进入…」，重复点击只发一次注册请求', async ({ page }) => {
    const log = recordApi(page)
    await page.route('**/api/visitors', async (route) => {
      await new Promise((r) => setTimeout(r, 1200))
      await route.continue()
    })
    await page.goto('/')
    await page.getByRole('checkbox', { name: '我已年满 18 岁' }).check()
    await enterButton(page).click()
    await expect(page.getByRole('button', { name: '正在进入…' })).toBeVisible()
    await page.getByRole('button', { name: '正在进入…' }).click({ force: true }).catch(() => {})
    await page.getByRole('button', { name: '正在进入…' }).click({ force: true }).catch(() => {})
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible({ timeout: 10_000 })
    expect(log.filter((l) => l.method === 'POST' && l.url.endsWith('/api/visitors'))).toHaveLength(1)
  })

  test('M1 计时：新访客点「进入」后 10 秒内看到附近信号（站点模式）', async ({ page }, testInfo) => {
    await page.context().grantPermissions([])
    await page.goto('/')
    await page.getByRole('checkbox', { name: '我已年满 18 岁' }).check()
    const t0 = Date.now()
    await enterButton(page).click()
    await expect(rows(page).first()).toBeVisible({ timeout: 10_000 })
    const ms = Date.now() - t0
    testInfo.annotations.push({ type: 'timing', description: `site.enter→firstRow=${ms}ms` })
    console.log(`[timing][${testInfo.project.name}] site.enter→firstRow = ${ms} ms`)
    expect(ms).toBeLessThan(10_000)
  })
})

test.describe('退回本机演示（DATA §13.4）', () => {
  test('注册被 429 → 退回本机演示：轻提示 + 常驻说明 + 之后不再发 /api 请求', async ({ page, noise }, testInfo) => {
    noise.allow.push(...BROWSER_NETWORK_NOISE)
    await page.context().grantPermissions([])
    const log = recordApi(page)
    await page.route('**/api/visitors', (route) =>
      route.fulfill({
        status: 429,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'rate_limited', reason: '进入太频繁了，稍后再试' } }),
      }),
    )
    await enterSite(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible({ timeout: 10_000 })
    await expect(toasts(page).filter({ hasText: FALLBACK_BUSY })).toBeVisible()
    const note = localOnlyNote(page)
    await expect(note).toBeVisible()
    await expect(note).toContainText('本机演示中')
    await expect(page.getByTestId(wide(page) ? 'local-only-note-rail' : 'local-only-note')).toBeVisible()
    // M4-1c：fallback 模式下 <1024 已有 local-only-note，不再叠加 DemoBanner（aria-label="演示模式说明"）
    if (!wide(page)) {
      await expect(page.locator('[aria-label="演示模式说明"]')).toHaveCount(0)
    }
    await expect(rows(page).first()).toBeVisible({ timeout: 10_000 })
    await shot(page, testInfo, 'site-fallback-busy')

    // 退回之后：发信号走本机，抽屉第 ③ 步有说明；全程不再有 /api 请求
    const apiCount = log.length
    const d = await openEmit(page)
    await d.getByRole('list', { name: '话题' }).getByRole('button', { name: /^咖啡/ }).click()
    await d.getByRole('textbox', { name: /^说一句/ }).fill('本机一起')
    await d.getByRole('textbox', { name: /^约在哪/ }).fill('楼下')
    await d.getByRole('button', { name: '下一步' }).click()
    await expect(d.getByText('现在是本机演示，这条信号别人看不到。')).toBeVisible()
    await d.getByRole('button', { name: '发出信号' }).click()
    await expect(drawer(page)).toHaveCount(0, { timeout: 10_000 })
    await expect(pinned(page).getByText('本机一起')).toBeVisible()
    await page.waitForTimeout(1500)
    expect(log.length, `退回后不应再发 /api 请求：${log.slice(apiCount).map((l) => l.url).join(', ')}`).toBe(apiCount)
    await expect(note).toBeVisible()
  })

  test('/api 断开 → 「没能连上，先带你看演示」+ 常驻说明；之后不再发 /api 请求', async ({ page, noise }, testInfo) => {
    noise.allow.push(...BROWSER_NETWORK_NOISE)
    await page.context().grantPermissions([])
    const log = recordApi(page)
    await page.route('**/api/**', (route) => route.abort('connectionrefused'))
    await enterSite(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible({ timeout: 10_000 })
    await expect(toasts(page).filter({ hasText: FALLBACK_OFFLINE })).toBeVisible()
    await expect(localOnlyNote(page)).toBeVisible()
    await expect(rows(page).first()).toBeVisible({ timeout: 10_000 })
    await shot(page, testInfo, 'site-fallback-offline')
    const after = log.length
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的', exact: true }).first().click()
    await page.waitForTimeout(1500)
    expect(log.length).toBe(after)
  })

  test('站点内部错误（500 约定体）同样退回本机', async ({ page, noise }) => {
    noise.allow.push(...BROWSER_NETWORK_NOISE)
    await page.context().grantPermissions([])
    await page.route('**/api/visitors', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'internal', reason: '服务开小差了，请稍后重试' } }),
      }),
    )
    await enterSite(page)
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible({ timeout: 10_000 })
    await expect(localOnlyNote(page)).toBeVisible()
  })

  test('刷新后重新尝试站点模式：后端恢复则回到真实站点（常驻说明消失）', async ({ page, noise }) => {
    noise.allow.push(...BROWSER_NETWORK_NOISE)
    await page.context().grantPermissions([])
    await page.route('**/api/**', (route) => route.abort('connectionrefused'))
    await enterSite(page)
    await expect(localOnlyNote(page)).toBeVisible({ timeout: 10_000 })
    await page.unroute('**/api/**')
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible({ timeout: 10_000 })
    await expect(localOnlyNote(page)).toHaveCount(0)
  })
})

test.describe('身份失效（401，DATA §11.2 第 5 步）', () => {
  test('进入后某次请求 401 → 回首屏、三个本机键清空；再进入得到新 id 与轻提示', async ({ page, noise }, testInfo) => {
    noise.allow.push(...BROWSER_NETWORK_NOISE)
    await page.context().grantPermissions([])
    await enterAndWait(page)
    const before = await readLocalStorage(page)
    for (const k of ID_KEYS) expect(before[k], k).toBeTruthy()

    // 让下一次附近查询带上错误的密钥：由真实后端回 401（约定体）
    let tampered = false
    await page.route('**/api/signals/nearby', async (route) => {
      if (tampered) return route.continue()
      tampered = true
      await route.continue({ headers: { ...route.request().headers(), 'x-gs-key': 'A'.repeat(43) } })
    })
    // 等定时刷新触发下一次附近查询（轮询周期内），401 后回到首屏并聚焦到提示
    await expect(welcomeNotice(page)).toBeVisible({ timeout: 30_000 })
    await expect(welcomeNotice(page)).toContainText('这台设备上的身份已失效。重新进入就好，会换一个新代号。')
    await expect(welcomeNotice(page)).toBeFocused()
    await expect(enterButton(page)).toBeVisible()
    await expect(page.getByRole('navigation')).toHaveCount(0)
    const cleared = await readLocalStorage(page)
    for (const k of ID_KEYS) expect(cleared[k], `${k} 应已清空`).toBeUndefined()
    await shot(page, testInfo, 'site-401-welcome')

    // 再进入：新 id（服务端不认旧身份，本机换了新的）+ 轻提示（附带新代号）
    await page.getByRole('checkbox', { name: '我已年满 18 岁' }).check()
    await enterButton(page).click()
    await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible({ timeout: 10_000 })
    const after = await readLocalStorage(page)
    expect(after['gs.visitorId']).toBeTruthy()
    expect(after['gs.visitorId']).not.toBe(before['gs.visitorId'])
    expect(after['gs.visitorKey']).not.toBe(before['gs.visitorKey'])
    const newName = (JSON.parse(after['gs.profile']!) as { name: string }).name
    expect(newName).toBeTruthy()
    await expect(toasts(page).filter({ hasText: `${RENEWED}：${newName}` })).toBeVisible()
  })
})

test.describe('隐私（站点模式）', () => {
  test('/api 请求 URL 不含坐标；POST 体里的坐标已吸附；响应不含坐标与密钥字段', async ({ page, context }) => {
    const PRECISE = { latitude: 31.23456, longitude: 121.47891 }
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation({ ...PRECISE, accuracy: 30 })
    const log = recordApi(page)
    await enterAndWait(page)
    await expect(page.getByRole('button', { name: /^当前位置：/ }).first()).toHaveAccessibleName(/当前位置附近/, { timeout: 10_000 })
    await emit(page, '咖啡', 'privacy-probe', '楼下')
    await expect(rows(page).first()).toBeVisible({ timeout: 10_000 })
    await page.waitForTimeout(500)
    const key = (await readLocalStorage(page))['gs.visitorKey']!
    expect(log.length).toBeGreaterThan(3)
    for (const entry of log) {
      expect(new URL(entry.url).search + new URL(entry.url).pathname, entry.url).not.toMatch(/\d+\.\d{3,}/)
      expect(entry.url).not.toContain(key)
      const body = entry.body ?? ''
      expect(body).not.toContain(String(PRECISE.latitude))
      expect(body).not.toContain(String(PRECISE.longitude))
      expect(body).not.toContain(key)
      if (entry.responseText) {
        expect(entry.responseText, `响应含坐标字段：${entry.url}`).not.toMatch(/"(lat|lng|latitude|longitude|latGrid|lngGrid|coordinates?)"\s*:/)
        expect(entry.responseText).not.toContain(key)
        expect(entry.responseText).not.toMatch(/key_hash|visitorKey|"key"\s*:/)
      }
    }
    // 至少有一次带坐标的 POST（发信号 / 附近查询），且坐标是吸附后的网格值（与精确值不同）
    const withCoords = log.filter((l) => l.body && /"lat"/.test(l.body))
    expect(withCoords.length).toBeGreaterThan(0)
    for (const l of withCoords) {
      const { lat, lng } = JSON.parse(l.body!) as { lat: number; lng: number }
      expect(lat).not.toBe(PRECISE.latitude)
      expect(lng).not.toBe(PRECISE.longitude)
    }
    await assertPrivacy(page, PRECISE)
  })
})
