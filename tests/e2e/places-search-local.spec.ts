/**
 * M3-6 local 模式：没有「搜索更多地点」，回车仍选第一条内置结果（DATA §19.3：只 site 模式有远程搜索）。
 * mobile（webkit 375）与 desktop（chromium 1280）各跑一遍。
 */
import type { Page } from '@playwright/test'

import { enter, expect, rows, test, wide } from './helpers'

const locationButton = (page: Page) =>
  wide(page)
    ? page.getByRole('complementary', { name: '位置与玩法' }).getByRole('button', { name: /当前位置/ })
    : page.getByRole('button', { name: /当前位置：.*点按更换/ })

test('local 模式：搜内置地点时没有 place-search-more，回车选第一条内置结果；没有内置结果时也不出现', async ({ page }) => {
  let searchRequests = 0
  page.on('request', (req) => {
    if (req.url().includes('/api/places/search')) searchRequests += 1
  })
  await enter(page)
  await expect(rows(page).first()).toBeVisible({ timeout: 10_000 })
  await locationButton(page).click()
  const box = page.getByRole('dialog').getByRole('searchbox', { name: '搜索地点' })
  await box.fill('五道口')
  await expect(page.getByRole('dialog').getByRole('region', { name: '搜索结果' })).toContainText('五道口')
  await expect(page.getByTestId('place-search-more')).toHaveCount(0)
  await box.press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(locationButton(page)).toContainText('五道口')

  await locationButton(page).click()
  await page.getByRole('dialog').getByRole('searchbox', { name: '搜索地点' }).fill('望京soho')
  await expect(page.getByTestId('place-search-more')).toHaveCount(0)
  await expect(page.getByTestId('place-search-more-section')).toHaveCount(0)
  expect(searchRequests).toBe(0)
})
