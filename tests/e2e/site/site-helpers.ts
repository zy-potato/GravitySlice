/**
 * 站点模式 E2E 公共工具（M2-4）。只在 site-mobile / site-desktop 项目里用：
 * 站点前端 5198（VITE_DATA_MODE=site）经 Vite 代理连本地假后端 5197，不触达任何线上站点。
 */
import type { Browser, BrowserContext, Locator, Page, TestInfo } from '@playwright/test'
import { test as base, expect } from '@playwright/test'

export { expect }
export { ageCheckbox, assertPrivacy, readLocalStorage, rows, shot, toasts, wide } from '../helpers'

/**
 * 每个用例自动收集 console error / pageerror，结束时断言为空。
 * 故意制造网络失败（429、断开、401）的用例通过 noise.allow 放行「资源加载失败」这类浏览器自己打的日志，
 * 其余错误（应用抛出的、React 报错）照常算失败。
 */
export interface NoiseGate {
  allow: RegExp[]
}

export const BROWSER_NETWORK_NOISE: RegExp[] = [
  /Failed to load resource/i,
  /Load failed/i,
  /NetworkError/i,
  /net::ERR_/i,
  /due to access control checks/i,
  /fetch/i,
]

export const test = base.extend<{ noise: NoiseGate; consoleErrors: string[] }>({
  noise: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      await use({ allow: [] })
    },
    { auto: false },
  ],
  consoleErrors: [
    async ({ page, noise }, use) => {
      const errors: string[] = []
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(`[console] ${msg.text()}`)
      })
      page.on('pageerror', (err) => errors.push(`[pageerror] ${String(err)}`))
      await use(errors)
      const unexpected = errors.filter((e) => !noise.allow.some((re) => re.test(e)))
      expect(unexpected, `发现 console 错误:\n${unexpected.join('\n')}`).toEqual([])
    },
    { auto: true },
  ],
})

export const API_PATH = /\/api\//

/** 给第二位访客开一个独立上下文（独立 localStorage），沿用当前项目的视口与设备设置 */
export async function newVisitorContext(browser: Browser, testInfo: TestInfo): Promise<BrowserContext> {
  const use = testInfo.project.use
  return browser.newContext({
    baseURL: use.baseURL,
    viewport: use.viewport ?? undefined,
    userAgent: use.userAgent,
    deviceScaleFactor: use.deviceScaleFactor,
    isMobile: use.isMobile,
    hasTouch: use.hasTouch,
  })
}

/** 一个测试内唯一的文案，避免多个项目并行时在同一份假数据库里串号 */
export function uniqueNote(testInfo: TestInfo, tag: string): string {
  const stamp = `${testInfo.project.name.replace('site-', '')[0]}${Math.random().toString(36).slice(2, 6)}`
  return `${tag}${stamp}`
}

export const enterButton = (page: Page) => page.getByRole('button', { name: /^(进入|正在进入…)$/ })
export const nav = (page: Page) => page.getByRole('navigation', { name: '主导航' })
export const drawer = (page: Page) => page.getByRole('dialog')
export const pinned = (page: Page) => page.getByRole('region', { name: /^我发起的「.+」信号$/ })
export const nearbyRow = (page: Page, text: string): Locator => page.locator('#nearby-panel li').filter({ hasText: text })
export const welcomeNotice = (page: Page) => page.getByTestId('welcome-notice')
/** 常驻说明：两种样式都在 DOM 里，按视口取可见的那个（<1024 条带，≥1024 左栏） */
export const localOnlyNote = (page: Page) =>
  page.getByTestId((page.viewportSize()?.width ?? 0) >= 1024 ? 'local-only-note-rail' : 'local-only-note')

/** 打开首屏 → 勾选 18 岁 → 点「进入」 */
export async function enterSite(page: Page): Promise<void> {
  await page.goto('/')
  await page.getByRole('checkbox', { name: '我已年满 18 岁' }).check()
  await enterButton(page).click()
}

/** 进入并等到附近页出现 */
export async function enterAndWait(page: Page): Promise<void> {
  await enterSite(page)
  await expect(page.getByRole('heading', { level: 1, name: '附近' })).toBeVisible({ timeout: 10_000 })
}

export async function openEmit(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: '发起', exact: true }).click()
  const d = drawer(page)
  await expect(d).toBeVisible()
  return d
}

/** 三步发一条；返回时抽屉已关闭 */
export async function emit(page: Page, slice: string, note: string, label = '楼下大堂'): Promise<void> {
  const d = await openEmit(page)
  await d.getByRole('list', { name: '话题' }).getByRole('button', { name: new RegExp(`^${slice}`) }).click()
  await d.getByRole('textbox', { name: /^说一句/ }).fill(note)
  await d.getByRole('textbox', { name: /^约在哪/ }).fill(label)
  await d.getByRole('button', { name: '下一步' }).click()
  await d.getByRole('button', { name: '发出信号' }).click()
  await expect(drawer(page)).toHaveCount(0, { timeout: 10_000 })
}

export interface ApiLog {
  method: string
  url: string
  body: string | null
  status?: number
  responseText?: string
}

/** 记录页面发出的全部 /api 请求（含响应体），便于断言隐私与「不再发请求」 */
export function recordApi(page: Page): ApiLog[] {
  const log: ApiLog[] = []
  page.on('request', (req) => {
    if (API_PATH.test(new URL(req.url()).pathname)) log.push({ method: req.method(), url: req.url(), body: req.postData() })
  })
  page.on('response', (res) => {
    const req = res.request()
    const entry = [...log].reverse().find((l) => l.url === req.url() && l.method === req.method() && l.status === undefined)
    if (!entry) return
    entry.status = res.status()
    void res.text().then((t) => {
      entry.responseText = t
    }, () => {})
  })
  return log
}
