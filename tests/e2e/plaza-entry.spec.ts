/**
 * M1 首屏 → 广场：10 秒验收（PRODUCT §8）与定位各分支（DATA §9.1 / §9.4）。
 * mobile（webkit iPhone 13 375×812）与 desktop（chromium 1280×800）两个项目都跑。
 */
import {
  PRECISE,
  assertPrivacy,
  delayGeolocation,
  demoRows,
  enter,
  expect,
  grantGeolocation,
  locationButton,
  notice,
  readLocalStorage,
  recordTiming,
  rowTexts,
  rows,
  shot,
  test,
  wide,
  railDemo,
  pickPlace,
  ageCheckbox,
} from './helpers'

const TEN_SECONDS = 10_000

test.describe('新访客 10 秒看到附近信号', () => {
  test('允许定位：点「进入」→ 10 秒内看到带「演示」的附近信号', async ({ page, context }, testInfo) => {
    await grantGeolocation(context)
    const openedAt = Date.now()
    await page.goto('/')
    await expect(page.getByRole('button', { name: '进入' })).toBeVisible()
    const welcomeAt = Date.now()
    await ageCheckbox(page).check()
    await page.getByRole('button', { name: '进入' }).click()
    const clickedAt = Date.now()
    await expect(demoRows(page).first()).toBeVisible({ timeout: TEN_SECONDS })
    const seenAt = Date.now()

    recordTiming(testInfo, 'granted.open→welcome', welcomeAt - openedAt)
    recordTiming(testInfo, 'granted.click→firstSignal', seenAt - clickedAt)
    recordTiming(testInfo, 'granted.open→firstSignal', seenAt - openedAt)
    expect(seenAt - openedAt).toBeLessThan(TEN_SECONDS)

    // 定位成功：显示「当前位置附近」、无定位提示条、演示提示条在
    await expect(locationButton(page)).toHaveAccessibleName(/当前位置附近/)
    await expect(notice(page)).toHaveCount(0)
    if (wide(page)) {
      await expect(page.getByRole('note', { name: '演示模式说明' })).toHaveCount(0)
      await expect(railDemo(page)).toContainText('演示')
    } else {
      await expect(page.getByRole('note', { name: '演示模式说明' })).toBeVisible()
    }
    // 每行有距离档位与倒计时
    const first = rows(page).first()
    await expect(first).toContainText(/100m 内|约 200m|约 500m|约 1km|1–2km|2km 外/)
    await expect(first).toContainText(/还剩 \d/)
    await expect(first).toContainText(/还缺 \d 人/)

    const ls = await readLocalStorage(page)
    expect(ls['gs.visitorId']).toBeTruthy()
    expect(JSON.parse(ls['gs.origin']!)).toMatchObject({ snapped: true })
    await assertPrivacy(page)
    await shot(page, testInfo, 'plaza-granted')
  })

  test('拒绝定位：10 秒内看到信号 + 内联提示，可通过抽屉换地标并刷新列表', async ({ page }, testInfo) => {
    // 不授予 geolocation 权限 = 浏览器直接回 PERMISSION_DENIED（已实测 chromium / webkit 均立即拒绝）
    const openedAt = Date.now()
    const clickedAt = await enter(page)
    await expect(demoRows(page).first()).toBeVisible({ timeout: TEN_SECONDS })
    const seenAt = Date.now()
    recordTiming(testInfo, 'denied.click→firstSignal', seenAt - clickedAt)
    recordTiming(testInfo, 'denied.open→firstSignal', seenAt - openedAt)
    expect(seenAt - openedAt).toBeLessThan(TEN_SECONDS)

    await expect(notice(page)).toBeVisible()
    await expect(notice(page)).toContainText('没拿到定位权限')
    await expect(notice(page)).toContainText('上海 · 人民广场')
    await expect(locationButton(page)).toHaveAccessibleName(/上海 · 人民广场/)
    await shot(page, testInfo, 'plaza-denied')

    const before = await rowTexts(page)
    await notice(page).getByRole('button', { name: '换个地方' }).click()
    const drawer = page.getByRole('dialog')
    await expect(drawer).toBeVisible()
    await expect(drawer.getByText('看哪里的信号')).toBeVisible()
    await shot(page, testInfo, 'place-picker')
    await pickPlace(page, '北京', '国贸')
    await expect(drawer).toBeHidden()

    await expect(locationButton(page)).toHaveAccessibleName(/北京 · 国贸/)
    await expect(notice(page)).toHaveCount(0)
    await expect(demoRows(page).first()).toBeVisible()
    await expect.poll(async () => JSON.stringify(await rowTexts(page))).not.toBe(JSON.stringify(before))
    expect(JSON.parse((await readLocalStorage(page))['gs.origin']!)).toEqual({ placeId: 'bj-guomao' })
    await assertPrivacy(page)

    // 回访：刷新后不再出现「进入」，直接回到上次选的地标
    await page.reload()
    await expect(page.getByRole('button', { name: '进入' })).toHaveCount(0)
    await expect(locationButton(page)).toHaveAccessibleName(/北京 · 国贸/)
    await expect(demoRows(page).first()).toBeVisible({ timeout: TEN_SECONDS })
  })
})

test.describe('权限迟到（DATA §9.1 迟到结果）', () => {
  test('迟到 granted：先显示等待提示 + 默认地标信号，授权后自动切到附近', async ({ page, context }, testInfo) => {
    await grantGeolocation(context)
    await delayGeolocation(context, 6000, 'granted')
    const clickedAt = await enter(page)

    await expect(notice(page)).toContainText(/^浏览器在问/, { timeout: 1500 })
    await expect(notice(page)).toContainText('还在等定位授权', { timeout: 6000 })
    const waitingAt = Date.now()
    await expect(notice(page)).toContainText('上海 · 人民广场')
    await expect(demoRows(page).first()).toBeVisible()
    recordTiming(testInfo, 'lateGranted.click→waitingNotice', waitingAt - clickedAt)
    expect(waitingAt - clickedAt).toBeLessThan(TEN_SECONDS)
    const before = await rowTexts(page)
    await shot(page, testInfo, 'late-granted-waiting')

    await expect(page.getByText('已切换到你附近')).toBeVisible({ timeout: 8000 })
    recordTiming(testInfo, 'lateGranted.click→switched', Date.now() - clickedAt)
    await expect(locationButton(page)).toHaveAccessibleName(/当前位置附近/)
    await expect(notice(page)).toHaveCount(0)
    await expect.poll(async () => JSON.stringify(await rowTexts(page))).not.toBe(JSON.stringify(before))
    expect(JSON.parse((await readLocalStorage(page))['gs.origin']!)).toMatchObject({ snapped: true })
    await assertPrivacy(page, PRECISE)
    await shot(page, testInfo, 'late-granted-after')
  })

  test('迟到 denied：等待提示变为「没拿到定位权限」，仍停在默认地标', async ({ page, context }, testInfo) => {
    await delayGeolocation(context, 6000, 'denied')
    await enter(page)
    await expect(notice(page)).toContainText('还在等定位授权', { timeout: 6000 })
    await expect(demoRows(page).first()).toBeVisible()

    await expect(notice(page)).toContainText('没拿到定位权限', { timeout: 8000 })
    await expect(notice(page)).toContainText('上海 · 人民广场')
    await expect(locationButton(page)).toHaveAccessibleName(/上海 · 人民广场/)
    await expect(demoRows(page).first()).toBeVisible()
    expect((await readLocalStorage(page))['gs.origin']).toBeUndefined()
    await assertPrivacy(page)
    await shot(page, testInfo, 'late-denied-after')
  })

  test('等待期间手动选地标：迟到的 granted 被丢弃', async ({ page, context }, testInfo) => {
    await grantGeolocation(context)
    await delayGeolocation(context, 6000, 'granted')
    const clickedAt = await enter(page)
    await expect(notice(page)).toContainText('还在等定位授权', { timeout: 6000 })

    await notice(page).getByRole('button', { name: '换个地方' }).click()
    const drawer = page.getByRole('dialog')
    await pickPlace(page, '深圳', '市民中心')
    await expect(drawer).toBeHidden()
    await expect(locationButton(page)).toHaveAccessibleName(/深圳 · 市民中心/)
    const picked = await rowTexts(page)

    // 等过迟到结果到达时刻（点击后 6s）再多等 2s
    const waitMore = clickedAt + 8000 - Date.now()
    if (waitMore > 0) await page.waitForTimeout(waitMore)
    await expect(page.getByText('已切换到你附近')).toHaveCount(0)
    await expect(locationButton(page)).toHaveAccessibleName(/深圳 · 市民中心/)
    await expect(notice(page)).toHaveCount(0)
    expect(await rowTexts(page)).toEqual(picked)
    expect(JSON.parse((await readLocalStorage(page))['gs.origin']!)).toEqual({ placeId: 'sz-civic-center' })
    await assertPrivacy(page)
    await shot(page, testInfo, 'late-picked-during-wait')
  })
})
