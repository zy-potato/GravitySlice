/**
 * M3.5-3c 转成信号 E2E（local 模式，DATA §27.5）。mobile（webkit 375）与 desktop（chromium 1280）各跑一遍；
 * 零 console error 由 helpers 的自动 fixture 断言。拒绝定位进入：原点 = 默认地标人民广场，广场默认城市 = 上海。
 * 演示帖：demo-p-sh-0（咖啡，种子计数 6）、demo-p-sh-9（不关联切片，计数 0）、demo-p-sh-16（下楼放风，计数 7）。
 * 「同时发起」失败补发由仅开发环境参数 ?simulate=signal-fail 覆盖（用例 9）。
 */
import type { Locator, Page } from '@playwright/test'

import { assertPrivacy, enterAsRegistered, expect, readLocalStorage, shot, test, toasts } from './helpers'
import { noOverflow, openComposer, openPlaza } from './plaza-helpers'

const drawer = (page: Page) => page.getByRole('dialog')
const detail = (page: Page) => page.getByTestId('post-detail')
const pinned = (page: Page) => page.getByRole('region', { name: /^我发起的「.+」信号$/ })
const cardById = (page: Page, id: string): Locator => page.locator(`[data-testid="post-card"][data-post-id="${id}"]`)

test.beforeEach(async ({ page, context }) => {
  await context.grantPermissions([])
  await enterAsRegistered(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
})

async function openPost(page: Page, id: string): Promise<void> {
  await openPlaza(page)
  const card = cardById(page, id)
  await card.scrollIntoViewIfNeeded()
  await card.click()
  await expect(page).toHaveURL(new RegExp(`/plaza/${id}$`))
  await expect(detail(page)).toBeVisible()
}

const countOf = async (page: Page): Promise<number> => {
  const el = page.getByTestId('post-signal-count')
  return (await el.count()) === 0 ? 0 : Number(await el.getAttribute('data-count'))
}

/** 刷新后回到附近页；本机 store 已清空，转换记录由本机存储恢复 */
async function reload(page: Page): Promise<void> {
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
}

test('1. 有切片的帖子：详情页「转成信号」直达第 ③ 步，2 步发出；置顶卡片「来自一篇帖子」回原帖，计数加 1', async ({ page }, testInfo) => {
  await openPost(page, 'demo-p-sh-0')
  const before = await countOf(page)
  expect(before).toBeGreaterThanOrEqual(1)
  await expect(page.getByTestId('post-signal-count')).toHaveText(`已促成 ${before} 个信号`)
  await expect(page.getByTestId('post-to-signal')).toHaveCount(1)
  await expect(detail(page).locator('header').getByTestId('post-to-signal')).toHaveCount(1)
  // 有计数时按钮的说明指向「已促成 N 个信号」
  await expect(page.getByTestId('post-to-signal')).toHaveAttribute('aria-describedby', 'post-signal-count')
  await noOverflow(page)
  await shot(page, testInfo, 'convert-detail')

  // 第 1 步：点按钮 → 抽屉直接在第 ③ 步（确认），一句话与地标已预填
  await page.getByTestId('post-to-signal').click()
  const d = drawer(page)
  await expect(d).toBeVisible()
  await expect(d.getByTestId('emit-source')).toBeVisible()
  await expect(d.getByRole('heading', { name: '确认一下，就能发出' })).toBeVisible()
  await expect(d.getByTestId('emit-summary')).toBeVisible()
  await expect(d.getByTestId('emit-summary-note')).not.toHaveText('')
  await expect(d.getByRole('list', { name: '话题' })).toHaveCount(0)
  await shot(page, testInfo, 'convert-step3')
  // 第 2 步：发出
  await d.getByRole('button', { name: '发出信号' }).click()
  await expect(drawer(page)).toHaveCount(0)

  // 去附近页，置顶卡片上有「来自一篇帖子」
  await expect(page).toHaveURL(/\/$/)
  const card = pinned(page)
  await expect(card).toBeVisible()
  await shot(page, testInfo, 'convert-pinned')
  const source = card.getByTestId('signal-source')
  await expect(source).toHaveCount(1)
  await expect(source).toHaveAccessibleName('来自一篇帖子，去看原帖')
  await source.click()
  await expect(page).toHaveURL(/\/plaza\/demo-p-sh-0$/)
  await expect(detail(page)).toBeVisible()
  await expect.poll(() => countOf(page)).toBe(before + 1)
  await expect(page.getByTestId('post-signal-count')).toHaveText(`已促成 ${before + 1} 个信号`)
  await noOverflow(page)
})

test('2. 没有切片的帖子：停在第 ① 步，选切片后直接到第 ③ 步（3 步）；0 条时显示说明，发出后出现「已促成 1 个信号」', async ({ page }) => {
  await openPost(page, 'demo-p-sh-9')
  await expect(page.getByTestId('post-signal-count')).toHaveCount(0)
  expect(await countOf(page)).toBe(0)
  // 0 个时按钮的说明在只给读屏的 #post-convert-desc；按钮在 post-detail 的页头里
  const btn0 = page.getByTestId('post-to-signal')
  await expect(detail(page).locator('header').getByTestId('post-to-signal')).toHaveCount(1)
  await expect(btn0).toHaveAttribute('aria-describedby', 'post-convert-desc')
  await expect(page.locator('#post-convert-desc')).toHaveText('选个切片，按这篇发一条信号')
  await expect(page.getByTestId('post-convert-hint')).toHaveCount(0)

  await page.getByTestId('post-to-signal').click() // 1
  const d = drawer(page)
  const slices = d.getByRole('list', { name: '话题' })
  await expect(slices).toBeVisible()
  await expect(d.getByTestId('emit-summary')).toHaveCount(0)
  await slices.getByRole('button', { name: /^咖啡/ }).click() // 2：选了切片直接到第 ③ 步
  await expect(d.getByTestId('emit-summary')).toBeVisible()
  await expect(d.getByTestId('emit-summary-note')).not.toHaveText('')
  await d.getByRole('button', { name: '发出信号' }).click() // 3
  await expect(drawer(page)).toHaveCount(0)

  await pinned(page).getByTestId('signal-source').click()
  await expect(page).toHaveURL(/\/plaza\/demo-p-sh-9$/)
  await expect(page.getByTestId('post-signal-count')).toHaveAttribute('data-count', '1')
  // ≥1 个时按钮的说明改指「已促成 N 个信号」，读屏说明那份不再存在
  await expect(page.getByTestId('post-to-signal')).toHaveAttribute('aria-describedby', 'post-signal-count')
  await expect(page.locator('#post-convert-desc')).toHaveCount(0)
})

test('3. 第 ③ 步「修改」回到第 ②（一句话与地标），改完再发；同切片已有进行中信号时沿用抽屉拦截', async ({ page }) => {
  await openPost(page, 'demo-p-sh-0')
  await page.getByTestId('post-to-signal').click()
  const d = drawer(page)
  await d.getByTestId('emit-summary-edit').click()
  const note = d.getByRole('textbox', { name: /^说一句/ })
  await expect(note).toBeVisible()
  await note.fill('改过的一句话')
  await d.getByRole('button', { name: '下一步' }).click()
  await expect(d.getByTestId('emit-summary-note')).toHaveText('改过的一句话')
  await d.getByRole('button', { name: '发出信号' }).click()
  await expect(drawer(page)).toHaveCount(0)
  await expect(pinned(page)).toContainText('改过的一句话')

  // 同一切片再转：沿用抽屉现有拦截（回到第 ① 步，咖啡标「进行中」），不新增行为
  await pinned(page).getByTestId('signal-source').click()
  await expect(detail(page)).toBeVisible()
  await page.getByTestId('post-to-signal').click()
  const d2 = drawer(page)
  await expect(d2).toBeVisible()
  await expect(d2.getByRole('list', { name: '话题' }).getByRole('button', { name: '咖啡 进行中' })).toBeVisible()
  await expect(d2.getByTestId('emit-summary')).toHaveCount(0)
})

test('4. 附近列表：默认切片「下楼放风」的第一条演示信号带「来自一篇帖子」，点了打开演示帖', async ({ page }, testInfo) => {
  const first = page.locator('#nearby-panel li').first()
  await expect(first).toBeVisible()
  await expect(first).toContainText('演示')
  const source = first.getByTestId('signal-source')
  await expect(source).toHaveCount(1)
  await expect(first.getByTestId('signal-source')).toHaveText('来自一篇帖子')
  await noOverflow(page)
  await shot(page, testInfo, 'convert-nearby-source')
  await source.click()
  await expect(page).toHaveURL(/\/plaza\/demo-p-sh-16$/)
  await expect(detail(page)).toBeVisible()
  await expect(detail(page).getByText('演示', { exact: true }).first()).toBeVisible()
  await expect(page.getByTestId('post-to-signal')).toBeVisible()
  // 返回回到附近页，不是广场
  await page.getByTestId('post-back').click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
})

test('5. 发帖「同时发起信号」：没选切片置灰并说明；选了切片后可开，开着显示摘要；发布后帖子与信号都发出', async ({ page }, testInfo) => {
  await openPlaza(page)
  const c = await openComposer(page)
  const sw = c.getByTestId('composer-signal')
  await expect(sw).toBeDisabled()
  await expect(c.getByTestId('composer-signal-blocked')).toHaveText('选个切片才能同时发信号')
  await expect(c.getByTestId('composer-signal-summary')).toHaveCount(0)

  await c.getByTestId('composer-slices').getByRole('radio', { name: /^咖啡/ }).click()
  await expect(sw).toBeEnabled()
  await expect(sw).toHaveAttribute('aria-checked', 'false')
  await expect(c.getByTestId('composer-signal-blocked')).toHaveCount(0)
  await c.getByTestId('composer-title').fill('周末想找人喝咖啡')
  await c.getByTestId('composer-text').fill('想去一家新开的店，有人一起吗')
  await sw.click()
  await expect(sw).toHaveAttribute('aria-checked', 'true')
  const summary = c.getByTestId('composer-signal-summary')
  await expect(summary).toBeVisible()
  await expect(summary).toContainText('咖啡')
  await expect(summary).toContainText('周末想找人喝咖啡')
  await expect(summary).toContainText('缺 1 人')
  await expect(summary).toContainText('30 分钟')
  await shot(page, testInfo, 'convert-composer-on')
  // 关掉再打开，摘要随开关出现与消失
  await sw.click()
  await expect(summary).toHaveCount(0)
  await sw.click()
  await expect(summary).toBeVisible()

  await c.getByTestId('composer-publish').click()
  await expect(drawer(page)).toHaveCount(0, { timeout: 15_000 })
  await expect(toasts(page).filter({ hasText: '帖子和信号都发出了' })).toBeVisible()
  await shot(page, testInfo, 'convert-composer-toast')
  await expect(toasts(page).getByRole('button', { name: '去看看' })).toBeVisible()
  // 帖子在列表里，且是自己的
  await expect(page.locator('[data-testid="post-card"][data-mine="true"]').first()).toBeVisible()

  // 去附近页：咖啡切片置顶卡片带引用，指回刚发的帖子
  await toasts(page).getByRole('button', { name: '去看看' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  const card = pinned(page)
  await expect(card).toBeVisible()
  await expect(card).toContainText('周末想找人喝咖啡')
  await card.getByTestId('signal-source').click()
  await expect(page).toHaveURL(/\/plaza\/[^/]+$/)
  await expect(page.getByTestId('post-title')).toHaveText('周末想找人喝咖啡')
  await expect(page.getByTestId('post-signal-count')).toHaveAttribute('data-count', '1')
})

test('6. 发帖时该切片已有进行中信号：开关置灰并说明；同时发起关着时只发帖', async ({ page }) => {
  // 先按演示帖转一条咖啡信号
  await openPost(page, 'demo-p-sh-0')
  await page.getByTestId('post-to-signal').click()
  await drawer(page).getByRole('button', { name: '发出信号' }).click()
  await expect(drawer(page)).toHaveCount(0)
  await openPlaza(page)
  const c = await openComposer(page)
  await c.getByTestId('composer-slices').getByRole('radio', { name: /^咖啡/ }).click()
  await expect(c.getByTestId('composer-signal')).toBeDisabled()
  await expect(c.getByTestId('composer-signal-blocked')).toContainText('咖啡')
  await expect(c.getByTestId('composer-signal-blocked')).toHaveText(/(结束它后再发|先结束一条再发)$/)
  await c.getByTestId('composer-text').fill('只发帖，不发信号')
  await c.getByTestId('composer-publish').click()
  await expect(drawer(page)).toHaveCount(0, { timeout: 15_000 })
  await expect(toasts(page).filter({ hasText: '信号' })).toHaveCount(0)
})

test('7. 刷新后「已促成 N 个信号」保留：本机存储只有 postId、signalId、at，不含坐标', async ({ page }) => {
  await openPost(page, 'demo-p-sh-0')
  const before = await countOf(page)
  await page.getByTestId('post-to-signal').click()
  await drawer(page).getByRole('button', { name: '发出信号' }).click()
  await expect(drawer(page)).toHaveCount(0)
  await expect(pinned(page)).toBeVisible()

  const ls = await readLocalStorage(page)
  const keys = Object.keys(ls).filter((k) => k.startsWith('gs.postConversions.'))
  expect(keys).toHaveLength(1)
  const records = JSON.parse(ls[keys[0] as string] as string) as Array<Record<string, unknown>>
  expect(records).toHaveLength(1)
  expect(Object.keys(records[0] as object).sort()).toEqual(['at', 'postId', 'signalId'])
  expect(records[0]).toMatchObject({ postId: 'demo-p-sh-0' })
  await assertPrivacy(page)

  await reload(page)
  await openPost(page, 'demo-p-sh-0')
  await expect.poll(() => countOf(page)).toBe(before + 1)
  // 信号本身刷新后不保留（M4-1），计数靠记录保留；再转一次不会因此重复计数
  await assertPrivacy(page)
})

test('8. 375 与 1280 版面：详情页「转成信号」可见可点，抽屉第 ③ 步不撑破；按钮在页头里', async ({ page }) => {
  await openPost(page, 'demo-p-sh-16')
  const btn = page.getByTestId('post-to-signal')
  await expect(btn).toBeVisible()
  await expect(btn).toBeEnabled()
  const box = await btn.boundingBox()
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(40)
  // 页头最右，任何宽度都一样：按钮在吸顶页头里，不再有窄屏独占的一行
  const header = detail(page).locator('header')
  await expect(header.getByTestId('post-to-signal')).toBeVisible()
  await expect(page.getByTestId('post-convert')).toHaveCount(0)
  const hb = await header.boundingBox()
  expect(hb && box && box.y >= hb.y && box.y + box.height <= hb.y + hb.height + 1).toBe(true)
  expect(box && box.x + box.width <= (page.viewportSize()?.width ?? 0)).toBe(true)
  // 键盘打开（WebKit 点按钮不会聚焦它，Esc 后回到触发按钮要从键盘打开才有意义）
  await btn.focus()
  await page.keyboard.press('Enter')
  await expect(drawer(page).getByTestId('emit-summary')).toBeVisible()
  await noOverflow(page)
  await page.keyboard.press('Escape')
  await expect(drawer(page)).toHaveCount(0)
  // 焦点回到触发按钮
  await expect(btn).toBeFocused()
})

test('9. 同时发起信号失败补发（?simulate=signal-fail）：帖子照发，轻提示带「去发起」，点后直达第 ③ 步并发出成功', async ({ page }) => {
  await page.goto('/plaza?simulate=signal-fail')
  await expect(page.getByRole('heading', { level: 1, name: '广场' })).toBeVisible()
  await expect(page.getByTestId('post-card').first()).toBeVisible()

  const c = await openComposer(page)
  await c.getByTestId('composer-slices').getByRole('radio', { name: /^咖啡/ }).click()
  await c.getByTestId('composer-title').fill('补发信号测试帖')
  await c.getByTestId('composer-text').fill('帖子照常发出，信号走补发路径')
  const sw = c.getByTestId('composer-signal')
  await sw.click()
  await expect(sw).toHaveAttribute('aria-checked', 'true')

  await c.getByTestId('composer-publish').click()
  await expect(drawer(page)).toHaveCount(0, { timeout: 15_000 })

  // 帖子照常出现在广场列表
  const mine = page.locator('[data-testid="post-card"][data-mine="true"]').first()
  await expect(mine).toBeVisible()
  await expect(mine).toContainText('补发信号测试帖')

  // 轻提示包含「帖子已发出，信号没发出」与「去发起」按钮
  const failToast = toasts(page).filter({ hasText: '帖子已发出，信号没发出' })
  await expect(failToast).toBeVisible()
  const retryBtn = failToast.getByRole('button', { name: '去发起' })
  await expect(retryBtn).toBeVisible()

  // 点「去发起」：打开按该帖预填的发起抽屉并直达第 ③ 步
  await retryBtn.click()
  const d = drawer(page)
  await expect(d).toBeVisible()
  await expect(d.getByTestId('emit-source')).toBeVisible()
  await expect(d.getByRole('heading', { name: '确认一下，就能发出' })).toBeVisible()
  await expect(d.getByTestId('emit-summary')).toBeVisible()
  await expect(d.getByTestId('emit-summary-note')).toContainText('补发信号测试帖')
  await expect(d.getByRole('list', { name: '话题' })).toHaveCount(0)

  // 发出成功：跳转附近页并带上「来自一篇帖子」回原帖，促成数 = 1
  await d.getByRole('button', { name: '发出信号' }).click()
  await expect(drawer(page)).toHaveCount(0)
  await expect(page).toHaveURL(/\/$/)
  const card = pinned(page)
  await expect(card).toBeVisible()
  await expect(card).toContainText('补发信号测试帖')
  await card.getByTestId('signal-source').click()
  await expect(page).toHaveURL(/\/plaza\/[^/]+$/)
  await expect(page.getByTestId('post-title')).toHaveText('补发信号测试帖')
  await expect(page.getByTestId('post-signal-count')).toHaveAttribute('data-count', '1')
  await assertPrivacy(page)
})
