/**
 * M1 广场控件：切片隔离、半径切换、隐藏演示 → 空状态 → 恢复、演示提示条关闭持久化、偏好记忆。
 * 统一用「拒绝定位」进入（原点 = 默认地标人民广场），演示数据确定性可断言。
 */
import type { Page } from '@playwright/test'

import { SLICE_PHRASES } from '@/demo/phrases'
import { SLICES } from '@/data/store'
import {
  assertPrivacy,
  demoRows,
  enter,
  expect,
  readLocalStorage,
  rowTexts,
  rows,
  shot,
  test,
  wide,
  railDemo,
} from './helpers'

const tab = (page: Page, name: string) => page.getByRole('tab', { name })
const radio = (page: Page, name: string) => page.getByRole('radiogroup', { name: '搜索半径' }).getByRole('radio', { name })
const demoSwitch = (page: Page) => page.getByRole('switch', { name: '显示演示信号' })

async function selectTab(page: Page, name: string) {
  await tab(page, name).click()
  await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true')
}

async function selectRadius(page: Page, name: '500m' | '2km' | '5km') {
  await radio(page, name).click()
  await expect(radio(page, name)).toHaveAttribute('aria-checked', 'true')
}

/** 当前列表每一行的文案都来自该切片的短语池（演示数据）→ 证明列表只含该切片 */
async function expectOnlySlice(page: Page, sliceKey: (typeof SLICES)[number]['key']) {
  const pool = SLICE_PHRASES[sliceKey]
  const allowedMessages = new Set([...pool.notes, ...pool.places])
  const allowedPlaces = new Set(pool.places)
  await expect(async () => {
    const list = await rowTexts(page)
    expect(list.length).toBeGreaterThan(0)
    for (const { message, landmark } of list) {
      expect(allowedMessages.has(message), `「${message}」不属于 ${sliceKey}`).toBe(true)
      expect(allowedPlaces.has(landmark), `地标「${landmark}」不属于 ${sliceKey}`).toBe(true)
    }
  }).toPass({ timeout: 3000 })
}

test.beforeEach(async ({ page }) => {
  await enter(page)
  await expect(demoRows(page).first()).toBeVisible({ timeout: 10_000 })
})

test('切片隔离：切换 tab 后列表只含该切片（7 个切片逐一验证，含 V1.3-3「其他」）', async ({ page }) => {
  await selectRadius(page, '5km')
  for (const slice of SLICES) {
    await selectTab(page, slice.name)
    await expect(page.locator('#nearby-panel')).toHaveAttribute('aria-labelledby', `slice-tab-${slice.key}`)
    await expectOnlySlice(page, slice.key)
    await expect(rows(page)).toHaveCount(5)
  }
  await assertPrivacy(page)
})

test('半径切换：500m 每切片至少 1 条；5km 每切片恰好 5 条；计数文案同步', async ({ page }, testInfo) => {
  await selectRadius(page, '500m')
  for (const slice of SLICES) {
    await selectTab(page, slice.name)
    await expectOnlySlice(page, slice.key)
    const n = await rows(page).count()
    expect(n, `${slice.name} 500m`).toBeGreaterThanOrEqual(1)
    await expect(page.getByTestId('nearby-count').filter({ hasText: `500m 内 · ${n} 条` })).toBeVisible()
    for (const text of await rows(page).allInnerTexts()) {
      expect(text, '500m 半径内不应出现 1km 以上档位').not.toMatch(/约 1km|1–2km|2km 外/)
    }
  }
  await shot(page, testInfo, 'plaza-500m')

  await selectRadius(page, '5km')
  for (const slice of SLICES) {
    await selectTab(page, slice.name)
    await expectOnlySlice(page, slice.key)
    await expect(rows(page)).toHaveCount(5)
    await expect(page.getByTestId('nearby-count').filter({ hasText: '5km 内 · 5 条' })).toBeVisible()
  }

  // 2km 介于两者之间（单调包含）
  await selectTab(page, '下楼放风')
  await selectRadius(page, '500m')
  const n500 = await rows(page).count()
  await selectRadius(page, '2km')
  await expect(rows(page).first()).toBeVisible()
  const n2k = await rows(page).count()
  expect(n2k).toBeGreaterThanOrEqual(n500)
  expect(n2k).toBeLessThanOrEqual(5)
})

test('切片栏键盘：方向键循环、Home/End 跳首尾，自动激活', async ({ page }) => {
  await tab(page, '下楼放风').focus()
  await page.keyboard.press('ArrowRight')
  await expect(tab(page, '咖啡')).toHaveAttribute('aria-selected', 'true')
  await expect(tab(page, '咖啡')).toBeFocused()
  await page.keyboard.press('End')
  await expect(tab(page, '其他')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowRight')
  await expect(tab(page, '下楼放风')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowLeft')
  await expect(tab(page, '其他')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Home')
  await expect(tab(page, '下楼放风')).toHaveAttribute('aria-selected', 'true')
  await expectOnlySlice(page, 'fresh-air')
})

test('隐藏演示 → 空状态 → 恢复；隐藏状态刷新后保持', async ({ page }, testInfo) => {
  await expect(demoSwitch(page)).toHaveAttribute('aria-checked', 'true')
  await demoSwitch(page).click()
  await expect(demoSwitch(page)).toHaveAttribute('aria-checked', 'false')
  await expect(rows(page)).toHaveCount(0)
  await expect(page.getByText('附近还没有真实的「下楼放风」信号')).toBeVisible()
  await expect(page.getByTestId('nearby-count').filter({ hasText: '· 0 条' })).toBeVisible()
  await shot(page, testInfo, 'plaza-demo-hidden-empty')

  // 换切片仍为空
  await selectTab(page, '篮球')
  await expect(page.getByText('附近还没有真实的「篮球」信号')).toBeVisible()
  expect((await readLocalStorage(page))['gs.demoHidden']).toBe('true')

  await page.reload()
  await expect(demoSwitch(page)).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByText('附近还没有真实的「篮球」信号')).toBeVisible()
  await expect(rows(page)).toHaveCount(0)

  // 空状态里的按钮恢复（role=button，与 role=switch 的开关区分）
  await page.getByRole('button', { name: '显示演示信号' }).click()
  await expect(demoSwitch(page)).toHaveAttribute('aria-checked', 'true')
  await expect(demoRows(page).first()).toBeVisible()
  await expectOnlySlice(page, 'basketball')
  expect((await readLocalStorage(page))['gs.demoHidden']).toBe('false')
  await assertPrivacy(page)
})

test('演示提示条关闭后刷新仍关闭（≥1024 无提示条，右栏有演示说明）', async ({ page }) => {
  if (wide(page)) {
    await expect(page.getByRole('note', { name: '演示模式说明' })).toHaveCount(0)
    await expect(railDemo(page)).toContainText('演示')
    return
  }
  const banner = page.getByRole('note', { name: '演示模式说明' })
  await expect(banner).toBeVisible()
  await expect(banner).toContainText('演示模式')
  await page.getByRole('button', { name: '关闭演示模式提示' }).click()
  await expect(banner).toHaveCount(0)
  expect((await readLocalStorage(page))['gs.demoBannerClosed']).toBe('true')

  await page.reload()
  await expect(demoRows(page).first()).toBeVisible({ timeout: 10_000 })
  await expect(banner).toHaveCount(0)
  await assertPrivacy(page)
})

test('偏好记忆：切片与半径刷新后保持，访客身份不漂移', async ({ page }) => {
  const visitorId = (await readLocalStorage(page))['gs.visitorId']
  await selectTab(page, '羽毛球')
  await selectRadius(page, '500m')
  await page.reload()
  await expect(tab(page, '羽毛球')).toHaveAttribute('aria-selected', 'true')
  await expect(radio(page, '500m')).toHaveAttribute('aria-checked', 'true')
  await expectOnlySlice(page, 'badminton')
  const ls = await readLocalStorage(page)
  expect(ls['gs.visitorId']).toBe(visitorId)
  expect(ls['gs.slice']).toBe('badminton')
  expect(ls['gs.radius']).toBe('500')
})
