/**
 * M3-6 搜索任意地点 E2E（DATA §19.3）：site 模式 + 本地假后端（假 Key、假高德 fetch，走真实路由，不联网）。
 * 假高德规则见 tests/support/fake-site-server.mjs：含「故障」→ 503；含「无此地」→ 空；「慢」开头 → 延迟 1.5 秒；其余返回以搜索词命名的北京地点。
 * site-mobile（webkit 375）与 site-desktop（chromium 1280）各跑一遍。
 */
import type { Locator, Page } from '@playwright/test'

import { drawer, enterAndWait, expect, openEmit, pinned, readLocalStorage, recordApi, shot, test, uniqueNote, wide } from './site-helpers'

const FAIL_503 = [/Failed to load resource.*503/i]
const UNAVAILABLE = '搜索暂时用不了，先从下面的地点里选'

const locationButton = (page: Page): Locator =>
  wide(page)
    ? page.getByRole('complementary', { name: '位置与玩法' }).getByRole('button', { name: /当前位置/ })
    : page.getByRole('button', { name: /当前位置：.*点按更换/ })
const searchBox = (page: Page): Locator => page.getByRole('dialog').getByRole('searchbox', { name: '搜索地点' })
const hits = (page: Page): Locator => page.getByTestId('place-hit')

async function openPicker(page: Page): Promise<Locator> {
  await locationButton(page).click()
  await expect(drawer(page)).toBeVisible()
  await expect(searchBox(page)).toBeVisible()
  return searchBox(page)
}

async function searchFor(page: Page, q: string): Promise<void> {
  const box = await openPicker(page)
  await box.fill(q)
  await box.press('Enter')
}

/** 没有精确或网格坐标出现在 DOM、URL、存储里；gs.origin 只含 lat/lng/snapped（可带 label） */
async function expectNoCoordinates(page: Page): Promise<void> {
  const ls = await readLocalStorage(page)
  const raw = ls['gs.origin']
  const html = await page.content()
  if (raw) {
    const origin = JSON.parse(raw) as Record<string, unknown>
    if (!('placeId' in origin)) {
      expect(Object.keys(origin).filter((k) => k !== 'label').sort()).toEqual(['lat', 'lng', 'snapped'])
      for (const v of [String(origin.lat), String(origin.lng), (origin.lat as number).toFixed(5), (origin.lng as number).toFixed(5)]) {
        expect(html, `DOM 出现坐标 ${v}`).not.toContain(v)
        expect(page.url()).not.toContain(v)
      }
    }
  }
  expect(await page.evaluate(() => document.body.innerText)).not.toMatch(/\b(?:[1-9]\d?|1[0-7]\d)\.\d{4,}\b/)
}

test.beforeEach(async ({ page }) => {
  await page.context().grantPermissions([])
  await enterAndWait(page)
})

test('回车发起远程搜索 → 点结果：原点切换、按钮显示地点名、刷新仍在、gs.origin 带 label、无坐标', async ({ page }, testInfo) => {
  const name = '望京测试点'
  const api = recordApi(page)
  await searchFor(page, name)
  // 回车是发起远程搜索，不是选第一条内置结果：抽屉仍开着，出现结果列表
  await expect(page.getByTestId('place-hits')).toBeVisible({ timeout: 10_000 })
  await expect(hits(page).first()).toContainText(name)
  await expect(hits(page).first()).toContainText('北京市朝阳区')
  await expect(page.getByTestId('place-search-status')).toContainText('找到')
  await shot(page, testInfo, 'm36-search-hits')
  await hits(page).first().click()
  await expect(drawer(page)).toHaveCount(0)
  await expect(locationButton(page)).toContainText(name)
  const searches = api.filter((l) => l.url.includes('/api/places/search'))
  expect(searches).toHaveLength(1)
  expect(searches[0]!.method).toBe('POST')
  expect(new URL(searches[0]!.url).search).toBe('') // 搜索词在体里，不在 URL
  expect(searches[0]!.body).toContain(name)
  const origin = JSON.parse((await readLocalStorage(page))['gs.origin']!) as { label?: string; snapped?: boolean }
  expect(origin.label).toBe(name)
  expect(origin.snapped).toBe(true)
  await expectNoCoordinates(page)

  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible({ timeout: 10_000 })
  await expect(locationButton(page)).toContainText(name)
  await expectNoCoordinates(page)
})

test('失败（503）：出现 place-search-error，内置地点仍可选，重试可用；其余 console 为零', async ({ page, noise }) => {
  noise.allow.push(...FAIL_503)
  await searchFor(page, '故障地点')
  const error = page.getByTestId('place-search-error')
  await expect(error).toBeVisible({ timeout: 10_000 })
  await expect(error).toContainText(UNAVAILABLE)
  await expect(page.getByTestId('place-hits')).toHaveCount(0)
  // 重试可用：再发一次仍是同样的失败，但按钮没卡死
  const retry = page.getByTestId('place-search-retry')
  await expect(retry).toBeVisible()
  await retry.click()
  await expect(error).toBeVisible({ timeout: 10_000 })
  await expect(retry).toHaveText('重试')
  // 内置地点仍可选：清空搜索词，用「按城市推荐」选一个
  await searchBox(page).fill('')
  const rec = page.getByRole('dialog').getByRole('region', { name: '按城市推荐' })
  await rec.getByRole('button', { name: '五道口', exact: true }).or(rec.getByRole('button', { name: '人民广场', exact: true })).first().click()
  await expect(drawer(page)).toHaveCount(0)
})

test('失败后重试成功：第一次 503，点重试后出现结果', async ({ page, noise }) => {
  noise.allow.push(...FAIL_503)
  let n = 0
  await page.route('**/api/places/search', async (route) => {
    n += 1
    if (n === 1) {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'unavailable', reason: UNAVAILABLE } }),
      })
    } else await route.continue()
  })
  await searchFor(page, '重试成功地点')
  await expect(page.getByTestId('place-search-error')).toBeVisible({ timeout: 10_000 })
  await page.getByTestId('place-search-retry').click()
  await expect(hits(page).first()).toContainText('重试成功地点', { timeout: 10_000 })
  await expect(page.getByTestId('place-search-error')).toHaveCount(0)
  expect(n).toBe(2)
})

test('无结果：显示「没找到」与「也可以从下面的地点里选」，下面的地点可选', async ({ page }) => {
  await searchFor(page, '无此地')
  const empty = page.getByTestId('place-search-empty')
  await expect(empty).toContainText('没找到这个地点', { timeout: 10_000 })
  await expect(empty).toContainText('也可以从下面的地点里选')
  await expect(drawer(page)).toBeVisible()
  // 内置与搜索都没结果：定位 / 最近使用 / 按城市推荐出现在下面
  const rec = page.getByRole('dialog').getByRole('region', { name: '按城市推荐' })
  await expect(rec).toBeVisible()
  await expect(page.getByRole('dialog').getByRole('region', { name: /^(当前位置|定位)$/ })).toBeVisible()
  await rec.getByRole('button', { name: '五道口', exact: true }).or(rec.getByRole('button', { name: '人民广场', exact: true })).first().click()
  await expect(drawer(page)).toHaveCount(0)
})

test('搜乱码词（地理编码回 30001）：显示「没找到这个地点，换个说法试试」，不是错误条', async ({ page }) => {
  await searchFor(page, 'zxqvjk')
  const empty = page.getByTestId('place-search-empty')
  await expect(empty).toContainText('没找到这个地点，换个说法试试', { timeout: 10_000 })
  await expect(page.getByTestId('place-search-error')).toHaveCount(0)
  await expect(drawer(page)).toBeVisible()
})

test('搜索词超 40 字：place-search-more 标「最多 40 个字」、不可点、不发请求，也没有错误条', async ({ page }) => {
  const api = recordApi(page)
  const box = await openPicker(page)
  await expect(box).toHaveAttribute('placeholder', '搜地点、地址或城市')
  await box.fill('长'.repeat(41))
  const more = page.getByTestId('place-search-more')
  await expect(more).toHaveAttribute('data-too-long', 'true')
  await expect(more).toHaveAttribute('aria-disabled', 'true')
  await expect(more).toContainText('最多 40 个字，删短一点再搜')
  await box.press('Enter')
  await more.click({ force: true })
  await page.waitForTimeout(600)
  expect(api.filter((l) => l.url.includes('/api/places/search'))).toHaveLength(0)
  await expect(page.getByTestId('place-search-error')).toHaveCount(0)
  await expect(drawer(page)).toBeVisible()
  // 恰好 40 字不受限
  await box.fill('长'.repeat(40))
  await expect(more).not.toHaveAttribute('data-too-long', 'true')
})

test('选中搜到的地点后重开抽屉：最近使用首位有 place-current-searched（带对勾、不可点），gs.recentPlaces 不变', async ({ page }) => {
  const name = '最近使用测试点'
  const recentBefore = (await readLocalStorage(page))['gs.recentPlaces'] ?? null
  await searchFor(page, name)
  await hits(page).first().click()
  await expect(drawer(page)).toHaveCount(0)
  expect((await readLocalStorage(page))['gs.recentPlaces'] ?? null).toBe(recentBefore)
  await openPicker(page)
  const cur = page.getByTestId('place-current-searched')
  await expect(cur).toHaveCount(1)
  await expect(cur).toHaveAttribute('aria-current', 'true')
  await expect(cur).toContainText(name)
  expect(await cur.evaluate((el) => el.tagName)).toBe('LI') // 不是按钮
  expect(await cur.locator('button, a').count()).toBe(0)
  const recent = page.getByRole('dialog').getByRole('region', { name: '最近使用' })
  await expect(recent.locator('li').first()).toHaveAttribute('data-testid', 'place-current-searched')
  await cur.dispatchEvent('click')
  await expect(drawer(page)).toBeVisible() // 点它没反应
  expect((await readLocalStorage(page))['gs.recentPlaces'] ?? null).toBe(recentBefore)
})

test('连续两次搜索只显示后一次的结果（旧请求被丢弃）', async ({ page }) => {
  const api = recordApi(page)
  const box = await openPicker(page)
  await box.fill('慢速')
  await box.press('Enter')
  await expect(page.getByTestId('place-search-more')).toHaveAttribute('aria-busy', 'true')
  await box.fill('快速地点')
  await box.press('Enter')
  await expect(hits(page).first()).toContainText('快速地点', { timeout: 10_000 })
  await page.waitForTimeout(2200) // 慢请求（1.5 秒）此时早已返回
  await expect(hits(page)).toHaveCount(2)
  await expect(page.getByTestId('place-hits')).not.toContainText('慢结果')
  await expect(hits(page).first()).toContainText('快速地点')
  expect(api.filter((l) => l.url.includes('/api/places/search')).length).toBe(2)
})

test('搜索词是非中文（英文、日文、带空格）也能搜到并选中', async ({ page }) => {
  await searchFor(page, 'Tokyo Tower 東京')
  await expect(hits(page).first()).toContainText('Tokyo Tower 東京', { timeout: 10_000 })
  await hits(page).first().click()
  await expect(locationButton(page)).toContainText('Tokyo Tower 東京')
})

test('发起抽屉「从哪里发出」里搜索并选中，信号发出成功', async ({ page }, testInfo) => {
  const note = uniqueNote(testInfo, '搜索发出')
  const d = await openEmit(page)
  await d.getByRole('list', { name: '话题' }).getByRole('button', { name: /^咖啡/ }).click()
  await d.getByRole('textbox', { name: /^说一句/ }).fill(note)
  await d.getByRole('textbox', { name: /^约在哪/ }).fill('楼下')
  await d.getByRole('button', { name: /^发出位置：/ }).click()
  const box = d.getByRole('searchbox', { name: '搜索地点' })
  await expect(box).toBeVisible()
  await box.fill('国贸测试')
  await box.press('Enter')
  await expect(hits(page).first()).toContainText('国贸测试', { timeout: 10_000 })
  await hits(page).first().click()
  await expect(d.getByRole('button', { name: /^发出位置：国贸测试/ })).toBeVisible()
  await shot(page, testInfo, 'm36-emit-picked')
  await d.getByRole('button', { name: '下一步' }).click()
  await d.getByRole('button', { name: '发出信号' }).click()
  await expect(drawer(page)).toHaveCount(0, { timeout: 10_000 })
  await expect(pinned(page).getByText(note)).toBeVisible()
  await expectNoCoordinates(page)
})
