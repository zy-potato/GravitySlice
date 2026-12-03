// design-v1.3-4c 审查截图脚本（后台）：只读真实后端；写操作（加精 PUT）一律用 route 拦截，不落库。
// 用法：node reviews/tools/design-v134c-admin.mjs  （需 pnpm dev:api --port 5191 已起）
import { chromium, webkit } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'

const BASE = process.env.BASE ?? 'http://localhost:5199'
const OUT = 'reviews/shots-v1.3-4c'
const TOKEN = 'dev-local-admin-token'
const POST_ID = '60b07190-e7b9-5ace-8d4d-b76bb4c9ec1e'
mkdirSync(OUT, { recursive: true })
const log = []
const note = (k, v) => {
  log.push({ k, v })
  console.log(k, JSON.stringify(v))
}

async function unlock(page) {
  await page.goto(`${BASE}/admin/`)
  await page.getByTestId('admin-token-input').fill(TOKEN)
  await page.getByTestId('admin-unlock-submit').click()
  await page.getByTestId('admin-overview-page').waitFor({ timeout: 15000 })
}

async function measure(page, sel) {
  return page.$$eval(sel, (els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect()
      return { t: (e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 20), w: Math.round(r.width), h: Math.round(r.height) }
    }),
  )
}

const EMPTY = {
  range: '7d',
  timezone: 'Asia/Shanghai',
  generatedAt: new Date().toISOString(),
  cards: { dau: null, wau: null, mau: null, registeredTotal: 0, newRegistered: 0, inviteRedeemRate: null, signalsCreated: 0, signalMatchRate: null, postsCreated: 0, postToSignal: 0 },
  series: Array.from({ length: 7 }, (_, i) => ({ day: `2026-11-2${i + 1}`, dau: null, newRegistered: 0, signalsCreated: 0, signalsMatched: 0, postsCreated: 0, postToSignal: 0 })),
  sliceDistribution: [],
  categoryDistribution: [],
  cityTop: [],
  health: { activeConnections: null, videoQueueBacklog: null, videoQueuePending: null, requests1h: null, errorRate1h: null },
}
// 大数字 + 高错误率，压一下指标卡宽度与告警色
const BIG = JSON.parse(JSON.stringify(EMPTY))
BIG.cards = { dau: 1234567, wau: 9876543, mau: 12345678, registeredTotal: 23456789, newRegistered: 345678, inviteRedeemRate: 0.4567, signalsCreated: 1234567, signalMatchRate: 0.0123, postsCreated: 987654, postToSignal: 123456 }
BIG.series = Array.from({ length: 7 }, (_, i) => ({ day: `2026-11-2${i + 1}`, dau: 900000 + i * 50000, newRegistered: 1000, signalsCreated: 40000 + i * 3000, signalsMatched: 20000 + i * 2000, postsCreated: 30000, postToSignal: 3000 }))
BIG.sliceDistribution = [{ slice: 'coffee', count: 500000 }, { slice: 'meal', count: 300000 }, { slice: 'gaming', count: 10 }]
BIG.categoryDistribution = [{ category: 'sports', count: 2000 }]
BIG.cityTop = [{ cityId: 'sh', cityName: '上海', count: 54000 }, { cityId: 'xjbt', cityName: '新疆生产建设兵团第十二师', count: 100 }, { cityId: '_other', cityName: '其他城市', count: 2 }]
BIG.health = { activeConnections: 12345, videoQueueBacklog: 4567, videoQueuePending: 12, requests1h: 1234567, errorRate1h: 0.034 }

async function run(browserType, name, viewport, colorScheme) {
  const browser = await browserType.launch()
  const ctx = await browser.newContext({ viewport, colorScheme, deviceScaleFactor: 2 })
  const page = await ctx.newPage()
  await unlock(page)
  await page.waitForSelector('[data-range="7d"]', { timeout: 15000 })
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${OUT}/${name}-01-overview-7d.png`, fullPage: true })
  note(`${name} range buttons`, await measure(page, '[role=radio]'))
  note(`${name} refresh`, await measure(page, '[data-testid=admin-overview-refresh]'))
  note(`${name} overflow`, await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })))
  await page.getByTestId('admin-overview-range-30d').click()
  await page.waitForSelector('[data-range="30d"]', { timeout: 15000 })
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${OUT}/${name}-02-overview-30d.png`, fullPage: true })
  await page.getByTestId('admin-overview-range-today').click()
  await page.waitForSelector('[data-range="today"]', { timeout: 15000 })
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${OUT}/${name}-03-overview-today.png`, fullPage: true })

  if (name === 'd-light') {
    // 读屏：svg 摘要与 radiogroup
    const svgs = await page.$$eval('svg[role=img] title', (ts) => ts.map((t) => t.textContent))
    note('svg titles (today)', svgs)
    await page.getByTestId('admin-overview-range-7d').click()
    await page.waitForSelector('[data-range="7d"]')
    note('svg titles (7d)', await page.$$eval('svg[role=img] title', (ts) => ts.map((t) => t.textContent)))
    // 键盘：Tab 到区间切换，方向键是否能切（radiogroup 约定）
    await page.getByTestId('admin-overview-range-7d').focus()
    await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(300)
    note('after ArrowRight focused', await page.evaluate(() => document.activeElement?.getAttribute('data-testid')))
    note('checked after ArrowRight', await page.$$eval('[role=radio]', (b) => b.map((x) => x.getAttribute('aria-checked'))))
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    await page.screenshot({ path: `${OUT}/${name}-04-range-focus.png`, clip: { x: 600, y: 0, width: 680, height: 120 } })
    // 对比度：总量柱 / 分布条
    note(
      'bar fills',
      await page.evaluate(() => {
        const r = document.querySelector('rect.fill-line-strong')
        const a = document.querySelector('rect.fill-accent')
        const card = r?.closest('.bg-surface')
        return { total: r && getComputedStyle(r).fill, part: a && getComputedStyle(a).fill, card: card && getComputedStyle(card).backgroundColor }
      }),
    )

    // 状态：骨架（延迟）、错误、空、极值
    for (const [label, handler] of [
      ['05-skeleton', async (route) => { await new Promise((r) => setTimeout(r, 6000)); await route.fulfill({ json: EMPTY }).catch(() => {}) }],
      ['06-error', (route) => route.fulfill({ status: 500, json: { error: 'internal', message: '服务器开小差了' } }).catch(() => {})],
      ['07-empty', (route) => route.fulfill({ json: EMPTY }).catch(() => {})],
      ['08-big', (route) => route.fulfill({ json: BIG }).catch(() => {})],
    ]) {
      await page.route('**/api/admin/metrics/overview**', handler)
      await page.reload()
      await page.getByTestId('admin-token-input').isVisible().then(async (v) => {
        if (v) {
          await page.getByTestId('admin-token-input').fill(TOKEN)
          await page.getByTestId('admin-unlock-submit').click()
        }
      })
      await page.getByTestId('admin-overview-page').waitFor()
      await page.waitForTimeout(label === '05-skeleton' ? 800 : 800)
      await page.screenshot({ path: `${OUT}/${name}-${label}.png`, fullPage: true })
      if (label === '06-error') note('error text', await page.getByTestId('admin-overview-error').textContent().catch(() => null))
      await page.unroute('**/api/admin/metrics/overview**')
    }
    // 切区间时 stale 态
    await page.route('**/api/admin/metrics/overview**', async (route) => { await new Promise((r) => setTimeout(r, 3000)); await route.continue().catch(() => {}) })
    await page.reload()
    if (await page.getByTestId('admin-token-input').isVisible().catch(() => false)) {
      await page.getByTestId('admin-token-input').fill(TOKEN)
      await page.getByTestId('admin-unlock-submit').click()
    }
    await page.waitForSelector('[data-range="7d"]', { timeout: 15000 })
    await page.getByTestId('admin-overview-range-30d').click()
    await page.waitForTimeout(500)
    await page.screenshot({ path: `${OUT}/${name}-09-stale-switch.png` })
    await page.unroute('**/api/admin/metrics/overview**')

    // 漏斗按分区
    await page.getByTestId('admin-nav-ops').click()
    await page.waitForTimeout(2500)
    await page.screenshot({ path: `${OUT}/${name}-10-ops-funnel.png`, fullPage: true })

    // 精选专题：单帖加精
    await page.route('**/api/admin/posts/*/featured', (route) =>
      route.fulfill({ json: { postId: POST_ID, featuredAt: route.request().postDataJSON()?.featured ? new Date().toISOString() : null } }),
    )
    await page.getByTestId('admin-nav-collections').click()
    await page.getByTestId('admin-feature-by-id').waitFor()
    await page.screenshot({ path: `${OUT}/${name}-11-collections.png`, fullPage: true })
    await page.getByTestId('admin-feature-post-id').fill('abc')
    await page.getByTestId('admin-feature-by-id').screenshot({ path: `${OUT}/${name}-12-feature-invalid.png` })
    await page.getByTestId('admin-feature-post-id').fill(POST_ID)
    await page.getByTestId('admin-feature-by-id-on').click()
    await page.waitForTimeout(300)
    await page.screenshot({ path: `${OUT}/${name}-13-feature-confirm-on.png` })
    note('confirm focus', await page.evaluate(() => document.activeElement?.textContent))
    await page.keyboard.press('Escape')
    await page.getByTestId('admin-feature-by-id-off').click()
    await page.waitForTimeout(300)
    await page.screenshot({ path: `${OUT}/${name}-14-feature-confirm-off.png` })
    await page.getByTestId('admin-confirm-cancel').click()
    note('focus after cancel', await page.evaluate(() => document.activeElement?.tagName + ' ' + (document.activeElement?.getAttribute('data-testid') ?? '')))

    // 举报详情（队列为空：列表用拦截注入一条指向真实帖子的分组，详情走真实接口）
    await page.route('**/api/admin/reports?**', (route) =>
      route.fulfill({
        json: {
          items: [{ targetType: 'post', targetId: POST_ID, reportCount: 2, reasons: ['spam'], firstAt: new Date().toISOString(), lastAt: new Date().toISOString(), preview: '审查用注入的一条举报分组' }],
          nextCursor: null,
        },
      }),
    )
    await page.route('**/api/admin/reports', (route) => route.fulfill({ json: { items: [{ targetType: 'post', targetId: POST_ID, reportCount: 2, reasons: ['spam'], firstAt: new Date().toISOString(), lastAt: new Date().toISOString(), preview: '审查用注入的一条举报分组' }], nextCursor: null } }))
    await page.getByTestId('admin-nav-reports').click()
    await page.waitForTimeout(1500)
    await page.screenshot({ path: `${OUT}/${name}-15-reports.png`, fullPage: true })
    const row = page.locator('[data-testid=report-row]').first()
    if (await row.count()) {
      await row.click()
      await page.waitForTimeout(1500)
    }
    await page.screenshot({ path: `${OUT}/${name}-16-report-detail.png`, fullPage: true })
    const fc = page.getByTestId('admin-feature-control')
    note('feature control present', await fc.count())
    if (await fc.count()) {
      await fc.scrollIntoViewIfNeeded()
      await fc.screenshot({ path: `${OUT}/${name}-17-feature-control.png` }).catch(() => {})
      await page.getByTestId('admin-feature-toggle').click()
      await page.waitForTimeout(300)
      await page.screenshot({ path: `${OUT}/${name}-18-feature-control-confirm.png` })
      await page.getByTestId('admin-confirm-submit').click().catch(async () => {
        await page.locator('[data-testid=admin-confirm-dialog] button').last().click()
      })
      await page.waitForTimeout(600)
      await page.screenshot({ path: `${OUT}/${name}-19-feature-control-done.png` })
    }
  }
  if (name === 'm-light') {
    await page.getByTestId('admin-mobile-nav-collections').click()
    await page.getByTestId('admin-feature-by-id').waitFor()
    await page.screenshot({ path: `${OUT}/${name}-11-collections.png`, fullPage: true })
    await page.getByTestId('admin-mobile-nav-ops').click()
    await page.waitForTimeout(2500)
    await page.screenshot({ path: `${OUT}/${name}-10-ops-funnel.png`, fullPage: true })
    note('m ops overflow', await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })))
  }
  await browser.close()
}

await run(chromium, 'd-light', { width: 1280, height: 800 }, 'light')
await run(chromium, 'd-dark', { width: 1280, height: 800 }, 'dark')
await run(webkit, 'm-light', { width: 375, height: 812 }, 'light')
await run(webkit, 'm-dark', { width: 375, height: 812 }, 'dark')
writeFileSync(`${OUT}/admin-probe.json`, JSON.stringify(log, null, 2))
