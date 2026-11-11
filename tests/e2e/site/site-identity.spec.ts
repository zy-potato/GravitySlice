/**
 * M2-4 身份与进入失败的边界（DATA §13.4、§13.6 C-1 / C-2）：迟到 401、两个标签页换身份、
 * 部署类失败（403、一直 401）退回本机演示、回访者 401 换新身份。site-mobile / site-desktop 各跑一遍。
 */
import type { Page, Route } from '@playwright/test'
import {
  BROWSER_NETWORK_NOISE,
  enterAndWait,
  enterButton,
  enterSite,
  expect,
  localOnlyNote,
  readLocalStorage,
  recordApi,
  test,
  toasts,
  welcomeNotice,
} from './site-helpers'

const ID_KEYS = ['gs.visitorId', 'gs.visitorKey', 'gs.profile'] as const
const UNAUTH_BODY = JSON.stringify({ error: { code: 'unauthorized', reason: '身份校验失败，请重新进入' } })
const BAD_KEY = 'A'.repeat(43)
const heading = (page: Page) => page.getByRole('heading', { level: 1, name: '附近' })
const visitorPosts = (log: { method: string; url: string }[]) => log.filter((l) => l.method === 'POST' && l.url.endsWith('/api/visitors'))
const reject401 = (route: Route) => route.fulfill({ status: 401, contentType: 'application/json', body: UNAUTH_BODY })
const tamperKey = (route: Route) => route.continue({ headers: { ...route.request().headers(), 'x-gs-key': BAD_KEY } })

async function ids(page: Page) {
  const ls = await readLocalStorage(page)
  return Object.fromEntries(ID_KEYS.map((k) => [k, ls[k]]))
}

test.describe('迟到的 401（code C-1）', () => {
  for (const when of ['进入新身份之前', '进入新身份之后'] as const) {
    test(`A 被 401 回首屏后，A 的旧请求${when}才回 401：不影响新身份`, async ({ page, noise }) => {
      noise.allow.push(...BROWSER_NETWORK_NOISE)
      await page.context().grantPermissions([])
      await enterAndWait(page)
      const idA = (await ids(page))['gs.visitorId']
      expect(idA).toBeTruthy()

      // 旧请求：点切片触发的附近查询，扣住不放
      const held: Route[] = []
      let holdNext = false
      await page.route('**/api/signals/nearby', (route) => {
        if (holdNext) {
          holdNext = false
          held.push(route)
        } else void route.continue()
      })
      // 触发 401：打开发起抽屉会读「我的信号」，让这次带错密钥
      let tamper = false
      await page.route('**/api/me/signals', (route) => (tamper ? tamperKey(route) : route.continue()))

      holdNext = true
      await page.getByRole('tablist', { name: '话题' }).getByRole('tab', { name: /^咖啡/ }).click()
      await expect.poll(() => held.length).toBe(1)
      tamper = true
      await page.getByRole('button', { name: '发起', exact: true }).click()
      await expect(welcomeNotice(page)).toBeVisible({ timeout: 10_000 })
      tamper = false
      for (const k of ID_KEYS) expect((await ids(page))[k], k).toBeUndefined()

      if (when === '进入新身份之前') {
        await held[0]!.fulfill({ status: 401, contentType: 'application/json', body: UNAUTH_BODY })
        await page.waitForTimeout(600)
        await expect(welcomeNotice(page)).toBeVisible()
      }
      await page.getByRole('checkbox', { name: '我已年满 18 岁' }).check()
      await enterButton(page).click()
      await expect(heading(page)).toBeVisible({ timeout: 10_000 })
      const idB = await ids(page)
      expect(idB['gs.visitorId']).toBeTruthy()
      expect(idB['gs.visitorId']).not.toBe(idA)

      if (when === '进入新身份之后') {
        await held[0]!.fulfill({ status: 401, contentType: 'application/json', body: UNAUTH_BODY })
        await page.waitForTimeout(1000)
      }
      expect(await ids(page)).toEqual(idB)
      await expect(heading(page)).toBeVisible()
      await expect(welcomeNotice(page)).toHaveCount(0)
      await expect(localOnlyNote(page)).toHaveCount(0)
    })
  }
})

test.describe('两个标签页换身份', () => {
  test('标签页 2 换成 B：标签页 1 请求得 401 回首屏，但存储里的 B 不被清；再进入沿用 B', async ({ page, context, noise }) => {
    noise.allow.push(...BROWSER_NETWORK_NOISE)
    await context.grantPermissions([])
    await enterAndWait(page)
    const idA = (await ids(page))['gs.visitorId']

    const tab2 = await context.newPage()
    await tab2.goto('/')
    await expect(heading(tab2)).toBeVisible()
    // 标签页 2：向假后端注册 B，并把本机身份换成 B
    const b = await tab2.evaluate(async () => {
      const bytes = crypto.getRandomValues(new Uint8Array(32))
      const key = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
      const id = crypto.randomUUID()
      const res = await fetch('/api/visitors', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-gs-visitor': id, 'x-gs-key': key },
        body: JSON.stringify({ ageConfirmed: true }),
      })
      const v = (await res.json()) as { name: string; avatarSeed: string; ageConfirmedAt: string }
      localStorage.setItem('gs.visitorId', id)
      localStorage.setItem('gs.visitorKey', key)
      localStorage.setItem('gs.profile', JSON.stringify({ name: v.name, avatarSeed: v.avatarSeed, ageConfirmedAt: v.ageConfirmedAt }))
      return { id, key }
    })
    expect(b.id).not.toBe(idA)

    // 标签页 1 发请求（开抽屉读「我的信号」）：它手里是 A，存储里是 B → 401 → 回首屏
    await page.bringToFront()
    await page.getByRole('button', { name: '发起', exact: true }).click()
    await expect(welcomeNotice(page)).toBeVisible({ timeout: 10_000 })
    const stored = await ids(page)
    expect(stored['gs.visitorId']).toBe(b.id)
    expect(stored['gs.visitorKey']).toBe(b.key)
    expect(stored['gs.profile']).toBeTruthy()

    // 再进入：沿用 B
    await page.getByRole('checkbox', { name: '我已年满 18 岁' }).check()
    await enterButton(page).click()
    await expect(heading(page)).toBeVisible({ timeout: 10_000 })
    const after = await ids(page)
    expect(after['gs.visitorId']).toBe(b.id)
    expect(after['gs.visitorKey']).toBe(b.key)
    await expect(localOnlyNote(page)).toHaveCount(0)
  })
})

test.describe('进入时的部署类失败退回本机演示（code C-2）', () => {
  test('访客接口 403 forbidden（新访客）→ 退回本机：「没能连上，先带你看演示」+ 常驻说明，之后无 /api 请求', async ({ page, noise }) => {
    noise.allow.push(...BROWSER_NETWORK_NOISE)
    await page.context().grantPermissions([])
    const log = recordApi(page)
    await page.route('**/api/visitors', (route) =>
      route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: { code: 'forbidden', reason: '请求来源不被允许' } }) }),
    )
    await enterSite(page)
    await expect(heading(page)).toBeVisible({ timeout: 10_000 })
    await expect(toasts(page).filter({ hasText: '没能连上，先带你看演示' })).toBeVisible()
    await expect(localOnlyNote(page)).toBeVisible()
    await expect(page.getByRole('button', { name: '发起', exact: true })).toBeVisible()
    const n = log.length
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的', exact: true }).first().click()
    await page.waitForTimeout(1500)
    expect(log.length).toBe(n)
  })

  test('回访者自动进入遇 403 同样退回本机', async ({ page, noise }) => {
    noise.allow.push(...BROWSER_NETWORK_NOISE)
    await page.context().grantPermissions([])
    await enterAndWait(page)
    const log = recordApi(page)
    await page.route('**/api/visitors', (route) =>
      route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: { code: 'forbidden', reason: '请求来源不被允许' } }) }),
    )
    await page.reload()
    await expect(heading(page)).toBeVisible({ timeout: 10_000 })
    await expect(toasts(page).filter({ hasText: '没能连上，先带你看演示' })).toBeVisible()
    await expect(localOnlyNote(page)).toBeVisible()
    const n = log.length
    await page.waitForTimeout(1500)
    expect(log.length).toBe(n)
    // 开发模式 StrictMode 下回访自动进入的首次请求会发两遍（第一遍结果被丢弃）；退回之后不再增加
    expect(visitorPosts(log).length).toBeLessThanOrEqual(2)
  })

  test('全新访客进入即 401（访客接口一直 401）→ 只发 1 次访客请求就退回本机；提示是「你的随机代号」', async ({ page, noise }) => {
    noise.allow.push(...BROWSER_NETWORK_NOISE)
    await page.context().grantPermissions([])
    const log = recordApi(page)
    await page.route('**/api/visitors', reject401)
    await enterSite(page)
    await expect(heading(page)).toBeVisible({ timeout: 10_000 })
    await expect(toasts(page).filter({ hasText: '你的随机代号：' })).toBeVisible()
    await expect(toasts(page).filter({ hasText: '身份已失效' })).toHaveCount(0)
    await expect(localOnlyNote(page)).toBeVisible()
    await page.waitForTimeout(1000)
    expect(visitorPosts(log)).toHaveLength(1)
  })

  test('存储有旧 id 和密钥、访客接口一直 401：点进入共发 2 次访客请求后退回本机，不循环', async ({ page, noise }) => {
    noise.allow.push(...BROWSER_NETWORK_NOISE)
    await page.context().grantPermissions([])
    await page.addInitScript(() => {
      if (!localStorage.getItem('gs.visitorId')) {
        localStorage.setItem('gs.visitorId', crypto.randomUUID())
        localStorage.setItem('gs.visitorKey', 'B'.repeat(43))
      }
    })
    const log = recordApi(page)
    await page.route('**/api/visitors', reject401)
    await enterSite(page)
    await expect(heading(page)).toBeVisible({ timeout: 10_000 })
    await expect(localOnlyNote(page)).toBeVisible()
    await expect(toasts(page).filter({ hasText: '你的随机代号：' })).toBeVisible()
    await page.waitForTimeout(1000)
    expect(visitorPosts(log)).toHaveLength(2)
  })
})

test.describe('回访者 401 换新身份（回归）', () => {
  test('回访自动进入第一次 401 → 回首屏；点进入得到新身份，轻提示「身份已失效，已为你换一个新代号」，模式仍是 site', async ({ page, noise }) => {
    noise.allow.push(...BROWSER_NETWORK_NOISE)
    await page.context().grantPermissions([])
    await enterAndWait(page)
    const before = (await ids(page))['gs.visitorId']

    let tamper = true
    await page.route('**/api/visitors', (route) => (tamper ? tamperKey(route) : route.continue()))
    await page.reload()
    await expect(welcomeNotice(page)).toBeVisible({ timeout: 10_000 })
    tamper = false
    await page.getByRole('checkbox', { name: '我已年满 18 岁' }).check()
    await enterButton(page).click()
    await expect(heading(page)).toBeVisible({ timeout: 10_000 })
    await expect(toasts(page).filter({ hasText: '身份已失效，已为你换一个新代号' })).toBeVisible()
    expect((await ids(page))['gs.visitorId']).not.toBe(before)
    await expect(localOnlyNote(page)).toHaveCount(0)
  })
})
