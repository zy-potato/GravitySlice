/**
 * M1 隐私（DATA §9.2 吸附红线、§9.5 持久化键）：注入非网格的精确定位 31.23456,121.47891，
 * 在流程的每个节点检查 localStorage / sessionStorage / cookie / DOM / URL / 网络请求。
 */
import {
  PRECISE,
  assertPrivacy,
  demoRows,
  enter,
  expect,
  grantGeolocation,
  locationButton,
  readLocalStorage,
  test,
  ageCheckbox,
} from './helpers'

test('精确坐标在任何时刻都不出现在存储、DOM、URL 与请求里', async ({ page, context, baseURL }) => {
  const requests: string[] = []
  page.on('request', (req) => requests.push(req.url()))
  await grantGeolocation(context, PRECISE)

  // 首屏（尚未定位）
  await page.goto('/')
  await assertPrivacy(page)

  // 进入 → 定位成功
  await ageCheckbox(page).check()
  await page.getByRole('button', { name: '进入' }).click()
  await expect(demoRows(page).first()).toBeVisible({ timeout: 10_000 })
  await expect(locationButton(page)).toHaveAccessibleName(/当前位置附近/)
  await assertPrivacy(page)
  const origin = JSON.parse((await readLocalStorage(page))['gs.origin']!) as { lat: number; lng: number }

  // 切片、半径、隐藏/显示演示后
  await page.getByRole('tab', { name: '饭搭子' }).click()
  await page.getByRole('radiogroup', { name: '搜索半径' }).getByRole('radio', { name: '5km' }).click()
  await page.getByRole('switch', { name: '显示演示信号' }).click()
  await assertPrivacy(page)
  await page.getByRole('switch', { name: '显示演示信号' }).click()
  await expect(demoRows(page).first()).toBeVisible()
  await assertPrivacy(page)

  // 打开地标抽屉（抽屉里也不应出现坐标）
  await locationButton(page).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await assertPrivacy(page)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeHidden()

  // 回访：刷新后用记忆的网格原点，界面只说「上次定位附近」
  await page.reload()
  await expect(demoRows(page).first()).toBeVisible({ timeout: 10_000 })
  await expect(locationButton(page)).toHaveAccessibleName(/上次定位附近/)
  await assertPrivacy(page)
  expect(JSON.parse((await readLocalStorage(page))['gs.origin']!)).toEqual({ ...origin, snapped: true })

  // 网络：只访问本地 dev server，任何请求 URL 都不带坐标
  for (const url of requests) {
    const { protocol, host } = new URL(url)
    if (protocol === 'data:' || protocol === 'blob:') continue
    expect(host, `外部请求 ${url}`).toBe(new URL(baseURL!).host)
    expect(url).not.toContain(String(PRECISE.latitude))
    expect(url).not.toContain(String(PRECISE.longitude))
    expect(url).not.toContain(String(origin.lat))
  }
})

test('手改 gs.origin 为非网格坐标：回访时被重新吸附并写回，界面与存储不回显原值', async ({ page }) => {
  await enter(page)
  await expect(demoRows(page).first()).toBeVisible({ timeout: 10_000 })
  await page.evaluate(
    ([lat, lng]) => localStorage.setItem('gs.origin', JSON.stringify({ lat, lng, snapped: true })),
    [PRECISE.latitude, PRECISE.longitude],
  )
  await page.reload()
  await expect(demoRows(page).first()).toBeVisible({ timeout: 10_000 })
  await expect(locationButton(page)).toHaveAccessibleName(/上次定位附近/)
  const html = await page.content()
  expect(html).not.toContain(String(PRECISE.latitude))
  expect(html).not.toContain(String(PRECISE.longitude))
  // L-2 修复后：存储里的非网格值被吸附写回，整套隐私检查（含网格不动点）通过
  await assertPrivacy(page)
})
