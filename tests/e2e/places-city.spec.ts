/**
 * M1.5-2：同城半径、位置抽屉（当前位置/最近使用/按城市推荐/搜索）、gs.radius 容错、隐私。
 * 拒绝定位进入（默认地标 上海 · 人民广场），mobile（webkit 375）与 desktop（chromium 1280）各跑一遍。
 */
import type { Page } from '@playwright/test'

import {
  assertPrivacy,
  enter,
  expect,
  grantGeolocation,
  readLocalStorage,
  rowTexts,
  rows,
  shot,
  test,
  wide,
  pickPlace,
  cityOption,
  expectCitySelected,
  currentBlock,
} from './helpers'

const BANDS = ['100m 内', '约 200m', '约 500m', '约 1km', '1–2km', '2–5km', '5–10km', '10km 外'] as const
const radioGroup = (page: Page) => page.getByRole('radiogroup', { name: '搜索半径' })
const radio = (page: Page, name: string) => radioGroup(page).getByRole('radio', { name, exact: true })
const drawer = (page: Page) => page.getByRole('dialog')
/** 计数行：「同城 · 上海 · N 条」「2km 内 · N 条」 */
const countLine = (page: Page) => page.getByText(/ · \d+ 条$/).first()

async function openPicker(page: Page): Promise<void> {
  if (wide(page)) {
    await page.getByRole('complementary', { name: '位置与玩法' }).getByRole('button', { name: /当前位置/ }).click()
  } else {
    await page.getByRole('button', { name: /当前位置：.*点按更换/ }).click()
  }
  await expect(drawer(page)).toBeVisible()
  await expect(drawer(page).getByText('看哪里的信号')).toBeVisible()
}

async function bandsOf(page: Page): Promise<number[]> {
  const texts = await rows(page).evaluateAll((items) => items.map((li) => li.textContent ?? ''))
  return texts.map((t) => {
    const idx = BANDS.map((b, i) => ({ b, i, at: t.indexOf(b) })).filter((x) => x.at >= 0)
    // 长文案优先：「10km 外」「2–5km」等不与短文案互相包含，取最后一个出现的档位（元信息行里的距离）
    return idx.length ? idx.sort((a, b) => b.at - a.at)[0]!.i : -1
  })
}

test.beforeEach(async ({ page }) => {
  await enter(page)
  await expect(rows(page).first()).toBeVisible({ timeout: 10_000 })
})

test('半径四档：500m / 2km / 5km / 同城；计数行随之变化，同城显示城市', async ({ page }, testInfo) => {
  await expect(radioGroup(page).getByRole('radio')).toHaveText(['500m', '2km', '5km', '同城'])
  for (const [name, text] of [
    ['500m', /^500m 内 · \d+ 条$/],
    ['2km', /^2km 内 · \d+ 条$/],
    ['5km', /^5km 内 · \d+ 条$/],
    ['同城', /^同城 · 上海 · \d+ 条$/],
  ] as const) {
    await radio(page, name).click()
    await expect(radio(page, name)).toBeChecked()
    await expect(page.getByText(text).first()).toBeVisible()
  }
  expect((await readLocalStorage(page))['gs.radius']).toBe('50000')
  await shot(page, testInfo, 'city-radius')
  await assertPrivacy(page)

  if (!wide(page)) {
    // 375：半径切换在计数行之上
    const radioBox = await radioGroup(page).boundingBox()
    const countBox = await countLine(page).boundingBox()
    expect(radioBox!.y).toBeLessThan(countBox!.y)
  }
})

test('同城列表：档位由近到远，每个切片都出现 5–10km 与 10km 外', async ({ page }) => {
  await radio(page, '同城').click()
  for (const tab of ['下楼放风', '咖啡', '饭搭子', '篮球', '羽毛球', '开黑']) {
    await page.getByRole('tab', { name: tab }).click()
    await expect(page.getByTestId('nearby-count').filter({ hasText: /^同城 · 上海 · \d+ 条$/ })).toBeVisible()
    const bands = await bandsOf(page)
    expect(bands.length, tab).toBeGreaterThan(5)
    expect(bands.every((b) => b >= 0), `${tab} 档位可识别`).toBe(true)
    expect(bands, `${tab} 非递减`).toEqual([...bands].sort((a, b) => a - b))
    expect(bands, `${tab} 含 5–10km`).toContain(BANDS.indexOf('5–10km'))
    expect(bands, `${tab} 含 10km 外`).toContain(BANDS.indexOf('10km 外'))
  }
  await assertPrivacy(page)
})

test('3 步切到内置地点：打开抽屉 → 广州 → 天河体育中心，原点与列表变化', async ({ page }, testInfo) => {
  const before = await rowTexts(page)
  await openPicker(page)
  await shot(page, testInfo, 'picker-open')
  await expect(currentBlock(page)).toBeVisible()
  await expect(drawer(page).getByRole('region', { name: '按城市推荐' })).toBeVisible()
  await cityOption(page, '广州').click()
  await expectCitySelected(page, '广州')
  await shot(page, testInfo, 'picker-city-guangzhou')
  await drawer(page).getByRole('region', { name: '按城市推荐' }).getByRole('button', { name: '天河体育中心', exact: true }).click()
  await expect(drawer(page)).toBeHidden()

  expect(JSON.parse((await readLocalStorage(page))['gs.origin']!)).toEqual({ placeId: 'gz-tianhe-sports' })
  await expect.poll(async () => JSON.stringify(await rowTexts(page))).not.toBe(JSON.stringify(before))
  await expect(page.getByText('广州 · 天河体育中心').locator('visible=true').first()).toBeVisible()
  // 同城标签跟着原点所在城市走
  await radio(page, '同城').click()
  await expect(page.getByTestId('nearby-count').filter({ hasText: /^同城 · 广州 · \d+ 条$/ })).toBeVisible()

  // 再打开：选中项 aria-current，城市默认展开广州
  await openPicker(page)
  await expect(
    drawer(page).getByRole('region', { name: '按城市推荐' }).getByRole('button', { name: '天河体育中心', exact: true }),
  ).toHaveAttribute('aria-current', 'true')
  await expectCitySelected(page, '广州')
  await page.keyboard.press('Escape')
  await expect(drawer(page)).toBeHidden()
  await assertPrivacy(page)
})

test('搜索：「中关村」「天河」命中；无结果显示空状态；清空回到默认分块', async ({ page }, testInfo) => {
  await openPicker(page)
  const box = drawer(page).getByRole('searchbox', { name: '搜索地点' })
  const results = drawer(page).getByRole('region', { name: '搜索结果' })

  await box.fill('中关村')
  await expect(results.getByRole('button', { name: '北京 · 中关村' })).toBeVisible()
  await box.fill('天河')
  await expect(results.getByRole('button', { name: /^广州 · 天河/ }).first()).toBeVisible()

  await box.fill('zzzz不存在')
  await expect(results.getByText('内置地点里没有这个')).toBeVisible()
  await shot(page, testInfo, 'picker-no-result')

  await drawer(page).getByRole('button', { name: '清空搜索' }).click()
  await expect(box).toHaveValue('')
  await expect(drawer(page).getByRole('region', { name: '按城市推荐' })).toBeVisible()

  // 从搜索结果选中也能切原点
  await box.fill('中关村')
  await results.getByRole('button', { name: '北京 · 中关村' }).click()
  await expect(drawer(page)).toBeHidden()
  expect(JSON.parse((await readLocalStorage(page))['gs.origin']!)).toEqual({ placeId: 'bj-zhongguancun' })
  await assertPrivacy(page)
})

test('最近使用：选过的地点置前，刷新后保留，最多 5 个', async ({ page }) => {
  await pickPlaceViaDrawer(page, '广州', '天河体育中心')
  await pickPlaceViaDrawer(page, '北京', '国贸')
  let recent = JSON.parse((await readLocalStorage(page))['gs.recentPlaces']!) as string[]
  expect(recent.slice(0, 2)).toEqual(['bj-guomao', 'gz-tianhe-sports'])

  await page.reload()
  await expect(rows(page).first()).toBeVisible({ timeout: 10_000 })
  await openPicker(page)
  const section = drawer(page).getByRole('region', { name: '最近使用' })
  await expect(section.getByRole('button')).toHaveCount(recent.length)
  await expect(section.getByRole('button').first()).toHaveAccessibleName(/北京 · 国贸/)
  await expect(section.getByRole('button', { name: '广州 · 天河体育中心' })).toBeVisible()
  await expect(section.getByRole('button', { name: '北京 · 国贸' })).toHaveAttribute('aria-current', 'true')
  await page.keyboard.press('Escape')

  // 再选 5 个不同地点：只保留最近 5 个
  for (const [c, n] of [['上海', '陆家嘴'], ['深圳', '市民中心'], ['杭州', '西湖'], ['成都', '春熙路'], ['深圳', '世界之窗']] as const) {
    await pickPlaceViaDrawer(page, c, n, false)
  }
  recent = JSON.parse((await readLocalStorage(page))['gs.recentPlaces']!) as string[]
  expect(recent).toHaveLength(5)
  expect(new Set(recent).size).toBe(5)
  expect(recent).not.toContain('gz-tianhe-sports')
  await assertPrivacy(page)
})

for (const bad of ['777', 'abc', '', '-1', '1000', '49999', '5e4x', 'null']) {
  test(`gs.radius=${JSON.stringify(bad)} 非法：回落 2km，界面正常`, async ({ page }) => {
    await page.evaluate((v) => localStorage.setItem('gs.radius', v), bad)
    await page.reload()
    await expect(rows(page).first()).toBeVisible({ timeout: 10_000 })
    await expect(radio(page, '2km')).toBeChecked()
    await expect(page.getByText(/^2km 内 · \d+ 条$/).first()).toBeVisible()
  })
}

test('gs.radius=50000 合法：刷新后保持「同城」', async ({ page }) => {
  await radio(page, '同城').click()
  await page.reload()
  await expect(rows(page).first()).toBeVisible({ timeout: 10_000 })
  await expect(radio(page, '同城')).toBeChecked()
})

test('抽屉里「用我现在的位置」：授权后原点为网格点，界面与存储不含精确坐标', async ({ page, context }) => {
  await grantGeolocation(context)
  await page.reload()
  await expect(rows(page).first()).toBeVisible({ timeout: 10_000 })
  await openPicker(page)
  await drawer(page).getByRole('button', { name: /用我现在的位置/ }).click()
  await expect(drawer(page)).toBeHidden({ timeout: 10_000 })
  await expect.poll(async () => JSON.parse((await readLocalStorage(page))['gs.origin'] ?? '{}').snapped).toBe(true)
  await radio(page, '同城').click()
  await expect(page.getByText(/^同城 · 上海 · \d+ 条$/).first()).toBeVisible()
  await assertPrivacy(page)

  // 抽屉打开时的 DOM 也不含坐标
  await openPicker(page)
  await assertPrivacy(page)
})

/** 打开抽屉并选地点；needOpen=false 表示抽屉已关闭仍需要打开（命名保留以便阅读） */
async function pickPlaceViaDrawer(page: Page, city: string, name: string, _needOpen = true): Promise<void> {
  await openPicker(page)
  await pickPlace(page, city, name)
  await expect(drawer(page)).toBeHidden()
}
