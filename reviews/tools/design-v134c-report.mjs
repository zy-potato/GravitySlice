// design-v1.3-4c：举报详情里的加精控件。队列为空，列表与详情都用 route 注入，加精 PUT 也拦截，不落库。
import { chromium, webkit } from '@playwright/test'

const BASE = process.env.BASE ?? 'http://localhost:5199'
const OUT = 'reviews/shots-v1.3-4c'
const POST_ID = '60b07190-e7b9-5ace-8d4d-b76bb4c9ec1e'
const now = new Date().toISOString()
const group = { targetType: 'post', targetId: POST_ID, reportCount: 2, reasons: ['spam'], firstAt: now, lastAt: now, preview: '周六下午世纪公园有人一起打羽毛球吗' }
const detail = (featuredAt) => ({
  targetType: 'post',
  targetId: POST_ID,
  targetUserId: '9a0bcf40-e505-4745-9592-bd69a1a07514',
  target: { authorName: '测试001', authorSliceId: 'GS99999999', createdAt: now, title: '世纪公园羽毛球', text: '周六下午世纪公园有人一起打羽毛球吗，自带球拍，新手友好。', placeLabel: '上海 · 世纪公园', category: 'sports', autoHidden: false, featuredAt },
  media: [],
  reporters: [{ userId: 'u1', name: '路人甲', sliceId: null, reason: 'spam', createdAt: now }],
  reports: [{ id: 'r1', reporterId: 'u1', reason: 'spam', status: 'open', handledAt: null, handledAction: null, penaltyId: null, createdAt: now }],
  activePenalty: null,
})

async function run(type, name, viewport, colorScheme, featuredAt) {
  const browser = await type.launch()
  const page = await (await browser.newContext({ viewport, colorScheme, deviceScaleFactor: 2 })).newPage()
  await page.route(/\/api\/admin\/reports(\?|$)/, (r) => r.fulfill({ json: { items: [group], nextCursor: null } }).catch(() => {}))
  await page.route(/\/api\/admin\/reports\/post\/[^/]+$/, (r) => r.fulfill({ json: detail(featuredAt) }).catch(() => {}))
  await page.route('**/api/admin/posts/*/featured', (r) =>
    r.fulfill({ json: { postId: POST_ID, featuredAt: r.request().postDataJSON()?.featured ? now : null } }).catch(() => {}),
  )
  await page.goto(`${BASE}/admin/`)
  await page.getByTestId('admin-token-input').fill('dev-local-admin-token')
  await page.getByTestId('admin-unlock-submit').click()
  await page.getByTestId('admin-overview-page').waitFor()
  const nav = viewport.width < 1024 ? 'admin-mobile-nav-reports' : 'admin-nav-reports'
  await page.getByTestId(nav).click()
  await page.getByTestId('report-row').first().click()
  await page.getByTestId('admin-feature-control').waitFor()
  await page.screenshot({ path: `${OUT}/${name}-20-report-feature.png` })
  const btn = await page.getByTestId('admin-feature-toggle').boundingBox()
  console.log(name, 'toggle box', btn)
  await page.getByTestId('admin-feature-toggle').click()
  await page.waitForTimeout(250)
  await page.screenshot({ path: `${OUT}/${name}-21-report-feature-confirm.png` })
  await page.getByTestId('admin-confirm-submit').click()
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${OUT}/${name}-22-report-feature-done.png` })
  console.log(name, 'state', await page.getByTestId('admin-feature-state').textContent(), 'focus', await page.evaluate(() => document.activeElement?.tagName + ':' + (document.activeElement?.textContent ?? '').slice(0, 10)))
  await browser.close()
}

await run(chromium, 'd-light', { width: 1280, height: 800 }, 'light', null)
await run(chromium, 'd-dark', { width: 1280, height: 800 }, 'dark', now)
await run(webkit, 'm-light', { width: 375, height: 812 }, 'light', null)
