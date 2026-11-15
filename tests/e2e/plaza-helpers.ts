/**
 * 广场帖子 E2E 公共工具（M3.5-1，DATA §20.5）。local 与 site 两组用例共用；只依赖页面，不依赖具体 test 对象。
 */
import path from 'node:path'

import type { Locator, Page } from '@playwright/test'
import { expect } from '@playwright/test'

const FIX = path.join(process.cwd(), 'tests', 'fixtures', 'plaza')
export const IMAGES = {
  land: { file: path.join(FIX, 'land-800x600.png'), width: 800, height: 600 },
  port: { file: path.join(FIX, 'port-600x800.jpg'), width: 600, height: 800 },
  square: { file: path.join(FIX, 'square-500x500.webp'), width: 500, height: 500 },
  tall: { file: path.join(FIX, 'tall-300x1200.png'), width: 300, height: 1200 },
  wide: { file: path.join(FIX, 'wide-1200x300.png'), width: 1200, height: 300 },
  huge: { file: path.join(FIX, 'huge-2400x1200.jpg'), width: 2400, height: 1200 },
  notImage: { file: path.join(FIX, 'not-an-image.txt') },
} as const

export const cards = (page: Page): Locator => page.getByTestId('post-card')
export const demoCards = (page: Page): Locator => page.locator('[data-testid="post-card"][data-demo="true"]')
export const mineCards = (page: Page): Locator => page.locator('[data-testid="post-card"][data-mine="true"]')
export const composer = (page: Page): Locator => page.getByTestId('post-composer')
export const narrow = (page: Page): boolean => (page.viewportSize()?.width ?? 0) < 768

/** 从任意已进入的页面点导航「广场」，等列表出现 */
export async function openPlaza(page: Page): Promise<void> {
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '广场', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: '广场' })).toBeVisible()
  await expect(cards(page).first()).toBeVisible()
}

export async function allCities(page: Page): Promise<void> {
  await page.getByTestId('plaza-city').selectOption('')
}

/** 打开发帖抽屉，选图（可空），等缩略图处理完 */
export async function openComposer(page: Page, files: string[] = []): Promise<Locator> {
  await page.getByTestId('plaza-compose').click()
  const c = composer(page)
  await expect(c).toBeVisible()
  if (files.length > 0) {
    await page.getByTestId('composer-file').setInputFiles(files)
    await expect(c.getByTestId('composer-thumb')).toHaveCount(Math.min(files.length, 9), { timeout: 15_000 })
  }
  return c
}

/** 发帖：点发帖 → 选图 → 发布；返回时抽屉已关闭 */
export async function publish(page: Page, opts: { files?: string[]; text?: string } = {}): Promise<void> {
  const c = await openComposer(page, opts.files)
  if (opts.text !== undefined) await c.getByTestId('composer-text').fill(opts.text)
  await c.getByTestId('composer-publish').click()
  await expect(composer(page)).toHaveCount(0, { timeout: 15_000 })
}

/** 详情页里每张图的自然宽高（按顺序）。非首张图可能是懒加载，所以逐张用键盘翻到再读 */
export async function slideSizes(page: Page, count: number): Promise<Array<{ w: number; h: number }>> {
  const out: Array<{ w: number; h: number }> = []
  const scroller = page.getByTestId('post-carousel').locator('[tabindex="0"]').first()
  for (let i = 0; i < count; i += 1) {
    if (i > 0 && count > 1) {
      await scroller.focus()
      await page.keyboard.press('ArrowRight')
    }
    const img = page.getByTestId('post-slide').nth(i).locator('img')
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 10_000 }).toBe(true)
    out.push(await img.evaluate((el: HTMLImageElement) => ({ w: el.naturalWidth, h: el.naturalHeight })))
  }
  return out
}

/** gs-plaza 库里图片与帖子记录的条数；库不可用返回 null */
export async function plazaDbCounts(page: Page): Promise<{ images: number; posts: number; recordKeys: string[] } | null> {
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        const req = indexedDB.open('gs-plaza')
        req.onerror = () => resolve(null)
        req.onsuccess = () => {
          const db = req.result
          if (!db.objectStoreNames.contains('images') || !db.objectStoreNames.contains('posts')) {
            db.close()
            resolve({ images: 0, posts: 0, recordKeys: [] })
            return
          }
          const tx = db.transaction(['images', 'posts'], 'readonly')
          const imgs = tx.objectStore('images').count()
          const posts = tx.objectStore('posts').getAll()
          tx.oncomplete = () => {
            const keys = new Set<string>()
            const walk = (v: unknown) => {
              if (Array.isArray(v)) v.forEach(walk)
              else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { keys.add(k); walk(x) }
            }
            walk(posts.result)
            db.close()
            resolve({ images: imgs.result, posts: posts.result.length, recordKeys: [...keys] })
          }
        }
      }),
  )
}

export const noOverflow = async (page: Page): Promise<void> => {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(over, '页面出现横向滚动').toBeLessThanOrEqual(0)
}
