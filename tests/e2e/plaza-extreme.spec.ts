/**
 * 极端数据（break-ui）：往页面里同一个内存 store 单例注入 120 条最坏情况信号，
 * 检查广场列表不撑破、不横向滚动、倒计时与徽标不挤出行外。
 *
 * 注入方式：dev server 下 `import('/src/data/index.ts')` 拿到与页面相同的模块实例，调用 seed
 * （内存实现专属，§7.3）。只在本机浏览器内存里，不写任何线上数据；业务代码零改动。
 * 所有值都取契约上限：placeLabel 30 字、note 40 字、need 9、ttl 120，以及非中文、emoji、无空格长串。
 */
import type { Page } from '@playwright/test'

import { NEARBY_LIMIT } from '../../src/data/store'

import { demoRows, enter, expect, recordTiming, rows, shot, test, toasts } from './helpers'

const ORIGIN = { lat: 31.2304, lng: 121.4737 } // 拒绝定位 → 默认地标人民广场

/** 按码点截到上限（与数据层计数口径一致） */
const clamp = (text: string, max: number) => [...text].slice(0, max).join('')

const PLACE_LABELS = [
  '上海市黄浦区人民大道两百号人民广场地铁站十四号口旁边那家店', // 30 字中文
  'Aleksandra-Wiśniewska-Kowalczyk-Café', // 无空格拉丁长串
  'ＷｅｓｔＧａｔｅ　ＭａｌｌＢ２ｆｏｏｄｃｏｕｒｔ', // 全角
  'مقهى الحديقة الكبيرة قرب المحطة', // 阿拉伯文（RTL）
  '渋谷スクランブル交差点のスタバ前', // 日文
  '강남역 11번 출구 앞 카페', // 韩文
  '🏀🏀🏀🏀🏀🏀🏀🏀🏀🏀🏀🏀🏀🏀🏀🏀🏀🏀🏀🏀🏀🏀🏀🏀🏀🏀🏀🏀🏀🏀', // 30 个 emoji
  '楼',
].map((text) => clamp(text, 30))
const NOTES = [
  '下班之后想找个人一起去楼下那家新开的咖啡店坐一坐聊聊天顺便晒晒太阳然后各回各家吧', // 40 字
  'Supercalifragilisticexpialidocious_and_x', // 40 字无空格
  '',
  '👨‍👩‍👧‍👦👨‍👩‍👧‍👦👨‍👩‍👧‍👦👨‍👩‍👧‍👦', // ZWJ 组合 emoji
  'ok',
  'Ünïcödé façade naïve coöperate — résumé',
].map((text) => clamp(text, 40))

/** 马上到期那批的剩余时间：足够先做完 125 行的断言，再观察到期移除 */
const EXPIRING_MS = 6_000

async function injectWorstCase(page: Page, visitorCount: number): Promise<{ count: number; expiringAt: number; expiring: number }> {
  return page.evaluate(
    async ({ origin, placeLabels, notes, count, expiringMs }) => {
      // dev server 热更新后页面模块带 ?t= 时间戳，必须取页面实际加载的 URL 才是同一个单例
      const url =
        performance.getEntriesByType('resource').map((e) => e.name).find((n) => /\/src\/data\/index\.ts/.test(n)) ??
        '/src/data/index.ts'
      const mod = (await import(/* @vite-ignore */ url)) as {
        store: { seed: (input: unknown) => { signals: unknown[] } }
      }
      const now = Date.now()
      const visitors = Array.from({ length: count }, (_, i) => ({
        id: `worst-v-${i}`,
        name: i % 2 ? '躲进云里的超长代号火烈鸟猫头鹰水豚小恐' : 'J',
      }))
      const ttls = [15, 30, 60, 120] as const
      const signals = visitors.map((v, i) => {
        const ttl = ttls[i % 4]!
        // 剩余时间极端：6 秒（马上到期）、4 分 59 秒（紧急态，m:ss）、满 ttl（15/30 分钟 →「N 分钟」，60 →「1 小时」），
        // ttl 120 的那批给 95 分钟 →「1 小时 35 分」
        const remaining =
          i % 3 === 0 ? expiringMs : i % 3 === 1 ? 299_000 : ttl === 120 ? 95 * 60_000 : ttl * 60_000
        const expiresAt = now + remaining
        // 距离极端：0m、约 100m 边界、约 4.9km
        const meters = [0, 100, 4900][i % 3]!
        return {
          id: `worst-s-${i}`,
          visitorId: v.id,
          slice: 'coffee',
          lat: origin.lat + meters / 111320,
          lng: origin.lng,
          placeLabel: placeLabels[i % placeLabels.length],
          note: notes[i % notes.length],
          need: i % 2 ? 9 : 1,
          ttlMinutes: ttl,
          isDemo: i % 5 === 0,
          createdAt: new Date(expiresAt - ttl * 60_000).toISOString(),
          expiresAt: new Date(expiresAt).toISOString(),
        }
      })
      const seeded = mod.store.seed({ visitors, signals }).signals.length
      return { count: seeded, expiringAt: now + expiringMs, expiring: signals.filter((_, i) => i % 3 === 0).length }
    },
    { origin: ORIGIN, placeLabels: PLACE_LABELS, notes: NOTES, count: visitorCount, expiringMs: EXPIRING_MS },
  )
}

/** 列表面板布局检查：行不超出面板、行内元素不溢出、倒计时不换行、页面无横向滚动 */
async function expectListLayoutIntact(page: Page) {
  const layout = await page.evaluate(() => {
    const doc = document.documentElement
    const panel = document.querySelector('#nearby-panel')!.getBoundingClientRect()
    const problems: string[] = []
    document.querySelectorAll('#nearby-panel li').forEach((li, i) => {
      const box = li.getBoundingClientRect()
      if (box.left < panel.left - 0.5 || box.right > panel.right + 0.5) problems.push(`row ${i} 超出面板`)
      li.querySelectorAll('article *').forEach((el) => {
        const r = el.getBoundingClientRect()
        if (r.width <= 1 || r.height <= 1) return
        if (r.right > box.right + 0.5 || r.left < box.left - 0.5) {
          problems.push(`row ${i} <${el.tagName.toLowerCase()}> "${(el.textContent ?? '').slice(0, 20)}" 溢出行`)
        }
      })
      const countdown = [...li.querySelectorAll('span')].find((s) => /还剩|已到期/.test(s.textContent ?? ''))
      if (countdown && countdown.getBoundingClientRect().height > 24) problems.push(`row ${i} 倒计时换行`)
    })
    return { scrollWidth: doc.scrollWidth, clientWidth: doc.clientWidth, problems: problems.slice(0, 20), problemCount: problems.length }
  })
  expect(layout.scrollWidth, '页面出现横向滚动').toBeLessThanOrEqual(layout.clientWidth)
  expect(layout.problems, `布局问题 ${layout.problemCount} 处`).toEqual([])
}

test('超过上限（120 条注入 + 5 条演示）：列表截断为 NEARBY_LIMIT 条，布局不撑破', async ({ page }) => {
  await enter(page)
  await expect(demoRows(page).first()).toBeVisible({ timeout: 10_000 })
  const injected = await injectWorstCase(page, 120)
  expect(injected.count).toBe(120)
  await page.getByRole('radiogroup', { name: '搜索半径' }).getByRole('radio', { name: '5km' }).click()
  await page.getByRole('tab', { name: '咖啡' }).click()
  await expect(rows(page)).toHaveCount(NEARBY_LIMIT)
  await expect(page.getByTestId('nearby-count').filter({ hasText: `5km 内 · ${NEARBY_LIMIT} 条` })).toBeVisible()
  await expectListLayoutIntact(page)
  expect(await page.locator('body').innerText()).not.toMatch(/还剩 -/)
})

test('95 条最坏情况信号（未触顶）：列表不撑破、无横向滚动、倒计时与徽标留在行内', async ({ page }, testInfo) => {
  await enter(page)
  await expect(demoRows(page).first()).toBeVisible({ timeout: 10_000 })

  // 95 条注入 + 5 条演示 = 100 条，恰好不超过 NEARBY_LIMIT，才能看到全部倒计时格式
  const injected = await injectWorstCase(page, 95)
  expect(injected.count).toBe(95)
  await page.getByRole('radiogroup', { name: '搜索半径' }).getByRole('radio', { name: '5km' }).click()
  await page.getByRole('tab', { name: '咖啡' }).click()
  await expect(rows(page)).toHaveCount(100)
  await expect(page.getByTestId('nearby-count').filter({ hasText: '5km 内 · 100 条' })).toBeVisible()

  // 倒计时格式（设计审查 A-4）：<10 分钟 m:ss；10–59 分钟「N 分钟」；≥1 小时「H 小时 M 分」或「H 小时」
  const countdowns = await rows(page).evaluateAll((items) =>
    items.map((li) => [...li.querySelectorAll('span')].find((s) => /^还剩 /.test(s.textContent ?? ''))?.textContent ?? ''),
  )
  for (const text of countdowns) {
    expect(text).toMatch(/^还剩 (\d:\d\d|[1-5]\d 分钟|\d+ 小时( [1-5]?\d 分)?)$/)
  }
  expect(countdowns.some((t) => /^还剩 [0-4]:\d\d$/.test(t)), 'm:ss').toBe(true)
  expect(countdowns, 'N 分钟').toContain('还剩 15 分钟')
  expect(countdowns, 'N 分钟').toContain('还剩 30 分钟')
  expect(countdowns, 'H 小时 M 分').toContain('还剩 1 小时 35 分')
  expect(countdowns, 'H 小时').toContain('还剩 1 小时')
  expect(await page.locator('body').innerText()).not.toMatch(/还剩 -/)

  await expectListLayoutIntact(page)

  // F-3：倒计时归零的行在展示层即时移除（≤2 秒），计数同步，不停留在「已到期」
  const remaining = 100 - injected.expiring
  await expect
    .poll(() => rows(page).count(), { timeout: EXPIRING_MS + 5000, intervals: [50] })
    .toBe(remaining)
  const lagMs = Date.now() - injected.expiringAt
  recordTiming(testInfo, 'expired-row-removal-lag', lagMs)
  expect(lagMs, '到期行移除延迟').toBeLessThanOrEqual(2000)
  expect(lagMs, '到期前被提前移除').toBeGreaterThanOrEqual(-50)
  await expect(page.getByTestId('nearby-count').filter({ hasText: `5km 内 · ${remaining} 条` })).toBeVisible()
  await expect(page.getByText('已到期')).toHaveCount(0)

  await shot(page, testInfo, 'plaza-worst-case', true)
  // 切片栏仍可用（列表很长时 sticky 切片栏不被挤掉）
  await page.evaluate(() => window.scrollTo(0, 4000))
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(1000)
  await expect(page.getByRole('tab', { name: '咖啡' })).toBeInViewport()
})

test('当前切片唯一一条信号到期：≤2 秒移除并进入空状态', async ({ page }) => {
  await enter(page)
  await expect(demoRows(page).first()).toBeVisible({ timeout: 10_000 })
  await page.mouse.move(0, 0)
  await expect(toasts(page)).toHaveCount(0, { timeout: 6_000 })
  await page.getByRole('switch', { name: '显示演示信号' }).click()
  await page.getByRole('tab', { name: '开黑' }).click()
  await expect(page.getByText('附近还没有真实的「开黑」信号')).toBeVisible()

  const expiringAt = await page.evaluate(async (origin) => {
    // dev server 热更新后页面模块带 ?t= 时间戳，必须取页面实际加载的 URL 才是同一个单例
    const url =
      performance.getEntriesByType('resource').map((e) => e.name).find((n) => /\/src\/data\/index\.ts/.test(n)) ??
      '/src/data/index.ts'
    const mod = (await import(/* @vite-ignore */ url)) as { store: { seed: (input: unknown) => unknown } }
    const expiresAt = Date.now() + 4000
    mod.store.seed({
      visitors: [{ id: 'last-v', name: '最后一位' }],
      signals: [
        {
          id: 'last-s',
          visitorId: 'last-v',
          slice: 'gaming',
          lat: origin.lat,
          lng: origin.lng,
          placeLabel: '楼下网咖',
          note: '最后一把',
          need: 1,
          ttlMinutes: 15,
          createdAt: new Date(expiresAt - 15 * 60_000).toISOString(),
          expiresAt: new Date(expiresAt).toISOString(),
        },
      ],
    })
    return expiresAt
  }, ORIGIN)
  // 半径变更立即重查，拿到注入的信号
  await page.getByRole('radiogroup', { name: '搜索半径' }).getByRole('radio', { name: '500m' }).click()
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).first()).toContainText(/还剩 0:0\d/)

  await expect.poll(() => rows(page).count(), { timeout: 8000, intervals: [50] }).toBe(0)
  const lag = Date.now() - expiringAt
  expect(lag).toBeLessThanOrEqual(2000)
  expect(lag).toBeGreaterThanOrEqual(-50)
  await expect(page.getByText('附近还没有真实的「开黑」信号')).toBeVisible()
  await expect(page.getByTestId('nearby-count').filter({ hasText: '500m 内 · 0 条' })).toBeVisible()
})
