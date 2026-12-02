/**
 * M3.5-2a2 帖子标题与文字封面 E2E（local 模式，DATA §22.3）。mobile（webkit 375）与 desktop（chromium 1280）各跑一遍。
 */
import type { Locator, Page } from '@playwright/test'

import { enterAsRegistered, expect, shot, test } from './helpers'
import { allCities, cards, composer, mineCards, narrow, noOverflow, openComposer, openPlaza } from './plaza-helpers'

async function expectTitleCount(count: Locator, n: number): Promise<void> {
  await expect(count.locator('[aria-hidden]')).toHaveText(`${n} / 20`)
  await expect(count.locator('.sr-only')).toHaveText(`已写 ${n} 字，最多 20 字`)
}

test.beforeEach(async ({ page }) => {
  await enterAsRegistered(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible()
  await openPlaza(page)
})

const cover = (page: Page) => page.getByTestId('post-text-cover')
/** 详情里的封面：不在卡片内（桌面详情下列表可能仍在） */
const detailCoverOf = (page: Page) => page.locator("xpath=//*[@data-testid='post-text-cover'][not(ancestor::*[@data-testid='post-card'])]")

/** 逐字取每个字所在行，返回每行首字的下标（只看 data-post-id 对应卡片里的封面） */
async function lineStarts(page: Page, postId: string): Promise<number[]> {
  return page.evaluate((id) => {
    const el = document.querySelector(`[data-testid="post-card"][data-post-id="${id}"] [data-testid="post-text-cover"]`)
    if (!el) return []
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const starts: number[] = []
    let idx = 0
    let lastTop = -1
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.textContent ?? ''
      for (let i = 0; i < text.length; i += 1) {
        const r = document.createRange()
        r.setStart(n, i)
        r.setEnd(n, i + 1)
        const rect = r.getClientRects()[0]
        if (rect && rect.width > 0) {
          const top = Math.round(rect.top)
          if (lastTop < 0 || Math.abs(top - lastTop) > 4) { starts.push(idx); lastTop = top }
        }
        idx += 1
      }
    }
    return starts
  }, postId)
}

test('T1. 文字封面与同列图片卡同宽，封面比例 3:4（瀑布流与网格）', async ({ page }, testInfo) => {
  await allCities(page)
  const covers = cover(page)
  expect(await covers.count(), '演示帖里应有文字封面').toBeGreaterThanOrEqual(2)
  const imgBox = (await cards(page).locator(':scope:has(img) img').first().locator('xpath=ancestor::span[1]').boundingBox())
  expect(imgBox).not.toBeNull()
  for (const c of await covers.all()) {
    const box = (await c.boundingBox())!
    expect(Math.abs(box.width / box.height - 0.75), `封面比例 ${(box.width / box.height).toFixed(3)}`).toBeLessThan(0.02)
    // 同宽：封面宽度等于其所在卡片宽度
    const card = (await c.locator('xpath=ancestor::*[@data-testid="post-card"]').boundingBox())!
    expect(Math.abs(card.width - box.width), '封面应与卡片同宽').toBeLessThanOrEqual(2)
    await expect(c).toHaveAttribute('aria-hidden', 'true')
  }
  // 与图片卡同宽（手机两列等宽；网格每格等宽）
  const widths = await cards(page).evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)))
  expect(Math.max(...widths) - Math.min(...widths), '所有卡片同宽').toBeLessThanOrEqual(2)
  expect(narrow(page) ? (await page.getByTestId('post-feed').getAttribute('data-layout')) : 'grid').toBe(narrow(page) ? 'masonry' : 'grid')
  await noOverflow(page)
  await shot(page, testInfo, 'title-covers-feed')
})

test('T2. 同一条文字帖的封面在 375 与 1280 下折行位置相同（标题封面一条、正文封面一条）', async ({ page }) => {
  await allCities(page)
  for (const source of ['title', 'text'] as const) {
    const c = page.locator(`[data-testid="post-text-cover"][data-source="${source}"]`).first()
    await expect(c, `应有 data-source=${source} 的演示封面`).toBeVisible()
    const id = (await c.locator('xpath=ancestor::*[@data-testid="post-card"]').getAttribute('data-post-id'))!
    const sizes = [{ width: 375, height: 812 }, { width: 1280, height: 800 }]
    const result: number[][] = []
    for (const s of sizes) {
      await page.setViewportSize(s)
      await expect(page.locator(`[data-testid="post-card"][data-post-id="${id}"]`)).toBeVisible()
      await page.evaluate(() => document.fonts.ready)
      result.push(await lineStarts(page, id))
    }
    expect(result[0]!.length, `${source} 封面应有文字`).toBeGreaterThan(0)
    expect(result[1], `${source} 封面折行位置`).toEqual(result[0])
  }
})

test('T3. 标题加正文发帖：caption 是标题、封面取标题；详情 post-title 在 post-text 上方；刷新后还在', async ({ page }, testInfo) => {
  const c = await openComposer(page)
  await c.getByTestId('composer-title').fill('周六去江边骑车')
  await c.getByTestId('composer-text').fill('带了水和面包，下午三点在桥头集合，慢慢骑。')
  await c.getByTestId('composer-publish').click()
  await expect(composer(page)).toHaveCount(0, { timeout: 15_000 })
  const check = async () => {
    const card = mineCards(page).first()
    await expect(card).toBeVisible()
    await expect(card.getByTestId('post-card-caption')).toHaveText('周六去江边骑车')
    await expect(card.getByTestId('post-text-cover')).toHaveAttribute('data-source', 'title')
    await expect(card.getByTestId('post-text-cover')).toContainText('周六去江边骑车')
    return card
  }
  const card = await check()
  await shot(page, testInfo, 'title-card-mine')
  await card.click()
  await expect(page).toHaveURL(/\/plaza\/[^/]+$/)
  const title = page.getByTestId('post-title')
  const text = page.getByTestId('post-text')
  await expect(title).toHaveText('周六去江边骑车')
  await expect(text).toContainText('带了水和面包')
  const tb = (await title.boundingBox())!
  const xb = (await text.boundingBox())!
  expect(tb.y + tb.height, '标题应在正文上方').toBeLessThanOrEqual(xb.y + 1)
  expect(await title.evaluate((el) => el.tagName)).toBe('H2')
  await shot(page, testInfo, 'title-detail')
  await page.reload()
  await expect(page.getByTestId('post-title')).toHaveText('周六去江边骑车')
  await page.goBack()
  await openPlaza(page)
  await check()
})

test('T4. 只有标题发帖成功，详情没有 post-text；只有正文发帖封面 data-source=text 且无 post-title', async ({ page }, testInfo) => {
  let c = await openComposer(page)
  await c.getByTestId('composer-title').fill('只写标题的一条')
  await c.getByTestId('composer-publish').click()
  await expect(composer(page)).toHaveCount(0, { timeout: 15_000 })
  const t = mineCards(page).first()
  await expect(t.getByTestId('post-text-cover')).toHaveAttribute('data-source', 'title')
  await t.click()
  await expect(page.getByTestId('post-title')).toHaveText('只写标题的一条')
  await expect(page.getByTestId('post-text')).toHaveCount(0)
  await expect(detailCoverOf(page)).toBeVisible()
  await shot(page, testInfo, 'title-only-detail')
  await page.goBack()
  await openPlaza(page)

  c = await openComposer(page)
  await c.getByTestId('composer-text').fill('这条只有正文，没有标题。')
  await c.getByTestId('composer-publish').click()
  await expect(composer(page)).toHaveCount(0, { timeout: 15_000 })
  const x = mineCards(page).first()
  await expect(x.getByTestId('post-text-cover')).toHaveAttribute('data-source', 'text')
  await expect(x.getByTestId('post-card-caption')).toContainText('这条只有正文')
  await x.click()
  await expect(page.getByTestId('post-title')).toHaveCount(0)
  await expect(page.getByTestId('post-text')).toContainText('这条只有正文')
})

test('T5. 标题 20 字上限：输入与粘贴都只留 20 字，计数「20 / 20」；表情按一个字', async ({ page }) => {
  const c = await openComposer(page)
  const input = c.getByTestId('composer-title')
  const count = c.getByTestId('composer-title-count')
  await expectTitleCount(count, 0)
  await input.click()
  await page.keyboard.insertText('字'.repeat(25))
  expect([...(await input.inputValue())].length).toBe(20)
  await expectTitleCount(count, 20)
  // 粘贴：用真实 paste 事件
  await input.fill('')
  await input.evaluate((el, text) => {
    el.focus()
    const dt = new DataTransfer()
    dt.setData('text/plain', text)
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, '粘贴来的很长很长很长很长很长很长很长很长很长的一段话')
  await page.keyboard.insertText('')
  expect([...(await input.inputValue())].length).toBeLessThanOrEqual(20)
  await input.fill('😀'.repeat(30))
  expect([...(await input.inputValue())].length).toBe(20)
  await expectTitleCount(count, 20)
  await noOverflow(page)
})

test('T6. 旧本机纯文字帖（记录没有 title）显示为文字封面，字取正文开头', async ({ page }, testInfo) => {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const visitorId = localStorage.getItem('gs.visitorId') ?? ''
        const open = indexedDB.open('gs-plaza')
        open.onupgradeneeded = () => {
          const db = open.result
          if (!db.objectStoreNames.contains('images')) db.createObjectStore('images')
          if (!db.objectStoreNames.contains('posts')) db.createObjectStore('posts', { keyPath: 'id' }).createIndex('visitorId', 'visitorId')
        }
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction(['posts'], 'readwrite')
          tx.objectStore('posts').put({
            id: 'legacy-text-1',
            visitorId,
            post: {
              id: 'legacy-text-1', text: '旧版本发的纯文字，没有标题字段', images: [],
              slice: null, cityId: 'sh', placeId: null, createdAt: new Date(Date.now() - 60_000).toISOString(),
            },
          })
          tx.oncomplete = () => { db.close(); resolve() }
          tx.onerror = () => reject(tx.error)
        }
      }),
  )
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: '广场' })).toBeVisible()
  const card = mineCards(page).first()
  await expect(card).toContainText('旧版本发的纯文字', { timeout: 10_000 })
  await expect(card.getByTestId('post-text-cover')).toHaveAttribute('data-source', 'text')
  await expect(card.getByTestId('post-card-caption')).toContainText('旧版本发的纯文字')
  await shot(page, testInfo, 'title-legacy-text')
  await card.click()
  await expect(page.getByTestId('post-title')).toHaveCount(0)
  // 桌面详情下列表仍在底下：只取不在卡片里的封面
  const detailCover = page.locator("xpath=//*[@data-testid='post-text-cover'][not(ancestor::*[@data-testid='post-card'])]")
  await expect(detailCover).toBeVisible()
  await expect(detailCover).toHaveAttribute('data-source', 'text')
  await expect(page.getByTestId('post-text')).toContainText('旧版本发的纯文字')
})

test('T7. 标题满 20 字后再打字：值与计数不变，composer-title-limit 出现「标题最多 20 字」；删到 19 字提示清空', async ({ page }) => {
  const c = await openComposer(page)
  const input = c.getByTestId('composer-title')
  const count = c.getByTestId('composer-title-count')
  const limit = c.getByTestId('composer-title-limit')
  await input.fill('一二三四五六七八九十一二三四五六七八九十')
  await expectTitleCount(count, 20)
  await input.press('End')
  await page.keyboard.type('多')
  await page.keyboard.type('余')
  expect([...(await input.inputValue())].length).toBe(20)
  expect(await input.inputValue()).toBe('一二三四五六七八九十一二三四五六七八九十')
  await expectTitleCount(count, 20)
  await expect(limit).toHaveText('标题最多 20 字')
  await page.keyboard.press('Backspace')
  await expectTitleCount(count, 19)
  await expect(limit).toHaveText('')
})

test('T8. 纯文字帖删除确认文案为「删除这篇帖子？删了找不回来。」且不含「图片」字样', async ({ page }) => {
  const c = await openComposer(page)
  await c.getByTestId('composer-text').fill('一条没有图片的纯文字帖')
  await c.getByTestId('composer-publish').click()
  await expect(composer(page)).toHaveCount(0, { timeout: 15_000 })
  await mineCards(page).first().click()
  await expect(page.getByTestId('post-detail')).toBeVisible()
  await page.getByTestId('post-delete').click()
  const owner = page.getByTestId('post-owner')
  await expect(owner.locator('p').first()).toHaveText('删除这篇帖子？删了找不回来。')
  await expect(owner).not.toContainText('图片')
})
