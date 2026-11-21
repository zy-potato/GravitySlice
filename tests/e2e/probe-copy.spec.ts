/**
 * M3.5-4a 探针页「复制地址」（code C-2）：做完 ③ 后点三个 data-copy 按钮，原始地址只进剪贴板（http 下为 #manual-url），
 * 结果区与「复制全部结果」里没有原始地址或 token，每次点击只多一条「复制地址」记录。
 * 页面由进程内的 routes.mjs（dev=true，假存储）经 page.route 提供，不触网；https://cdn.test 由 route 假装成存储。
 */
import type { Page } from '@playwright/test'

import { application } from '../../sites/functions/routes.mjs'
import { TestBackendError, createFakeSiteDb } from '../support/fake-site-db'
import { expect, test } from './helpers'

const TOKEN = 'SECRETtoken0123'

function fakeStorage() {
  const bucket = {
    upload: async (path: string) => ({ data: { path }, error: null }),
    createSignedUploadUrl: async (path: string) => ({ data: { signedUrl: `https://cdn.test/up/${path}?token=${TOKEN}`, token: TOKEN }, error: null }),
    getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.test/pub/gs-probe/${path}?v=${TOKEN}` } }),
    createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://cdn.test/sign/${path}?token=${TOKEN}` }, error: null }),
    list: async () => ({ data: [], error: null }),
    remove: async () => ({ data: [], error: null }),
  }
  return { from: () => bucket }
}

async function mount(page: Page, origin: string) {
  const fake = createFakeSiteDb()
  const storage = fakeStorage()
  const db = new Proxy(fake.client as object, { get: (t, k) => (k === 'storage' ? storage : Reflect.get(t, k)) })
  const handler = (application as (d: unknown) => (c: { request: Request }) => Promise<Response>)({
    db, BackendError: TestBackendError, now: () => Date.now(), dev: true, platform: null, fetch: async () => new Response('{}'),
  })
  await page.route(`${origin}/**`, async (route) => {
    const req = route.request()
    if (req.url().endsWith('/favicon.ico')) return route.fulfill({ status: 204 })
    const body = req.postDataBuffer()
    const res = await handler({ request: new Request(req.url(), { method: req.method(), headers: req.headers(), body: body ? new Uint8Array(body) : undefined }) })
    const headers: Record<string, string> = {}
    res.headers.forEach((v, k) => (headers[k] = v))
    await route.fulfill({ status: res.status, headers, body: Buffer.from(await res.arrayBuffer()) })
  })
  // 直传的 PUT 目标：假存储，允许跨源
  await page.route('https://cdn.test/**', (route) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'PUT', 'access-control-allow-headers': '*' } })
      : route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: 'ok' }),
  )
  // 记录「复制全部结果」走 execCommand 回退时选中的文本
  await page.addInitScript(() => {
    const w = window as unknown as { __copied: string[] }
    w.__copied = []
    const orig = document.execCommand.bind(document)
    document.execCommand = (cmd: string, ...rest: [boolean?, string?]) => {
      if (cmd === 'copy') {
        const a = document.activeElement as HTMLTextAreaElement | null
        w.__copied.push(a && 'value' in a ? a.value : String(window.getSelection()))
      }
      return orig(cmd, ...rest)
    }
  })
}

const copyRecords = (page: Page) => page.locator('#out-put').evaluate((el) => (el.textContent ?? '').split('"item": "复制地址"').length - 1)

async function doStepThree(page: Page) {
  await page.locator('button[data-run="put"]').click()
  await expect(page.locator('button[data-run="put"]')).toBeEnabled({ timeout: 15_000 })
  await expect(page.locator('#out-put')).toContainText('存储写入：图片')
  await expect(page.locator('#out-put')).toContainText('直传：浏览器 PUT')
}

test.describe('探针页复制地址（http，无 navigator.clipboard，走手动输入框）', () => {
  test('三个按钮：#manual-url 拿到原始地址，结果与复制全部里没有原始地址或 token', async ({ page }) => {
    await mount(page, 'http://gs.test')
    await page.goto('http://gs.test/api/_probe')
    await doStepThree(page)
    expect(await copyRecords(page)).toBe(0)

    const expected: Record<string, RegExp> = {
      public: /^https:\/\/cdn\.test\/pub\/gs-probe\/probe\/[\w-]{16}\.jpg\?v=SECRETtoken0123$/,
      signed: /^https:\/\/cdn\.test\/sign\/probe\/[\w-]{16}\.jpg\?token=SECRETtoken0123$/,
      function: /^http:\/\/gs\.test\/api\/_probe\/storage\/get\?path=probe%2F[\w-]{16}\.jpg$/,
    }
    let n = 0
    for (const which of ['public', 'signed', 'function']) {
      await page.locator(`button[data-copy="${which}"]`).click()
      n += 1
      await expect(page.locator('#manual-url')).toHaveValue(expected[which]!)
      await expect.poll(() => copyRecords(page)).toBe(n)
    }

    // 结果区所有文本：没有 token、没有原始地址
    const results = await page.locator('pre').evaluateAll((els) => els.map((e) => e.textContent ?? '').join('\n'))
    expect(results).not.toContain(TOKEN)
    expect(results).not.toMatch(/https:\/\/cdn\.test\/(pub|sign|up)\//)
    expect(results).not.toMatch(/probe\/[\w-]{16}\.jpg\?/)
    expect(results).toContain('"via": "manual"')

    // 「复制全部结果」
    await page.locator('#copy').click()
    await expect(page.locator('#copy')).toContainText('已复制')
    const copied = (await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied)).join('\n')
    expect(copied).toContain('复制地址')
    expect(copied).not.toContain(TOKEN)
    expect(copied).not.toMatch(/https:\/\/cdn\.test\/(pub|sign|up)\//)
    expect((copied.match(/"item": "复制地址"/g) ?? []).length).toBe(3)
  })

  test('没做 ③ 就点：不写剪贴板，记一条失败说明', async ({ page }) => {
    await mount(page, 'http://gs.test')
    await page.goto('http://gs.test/api/_probe')
    await page.locator('button[data-copy="public"]').click()
    await expect(page.locator('#manual-url')).toHaveValue('')
    await expect.poll(() => copyRecords(page)).toBe(1)
    await expect(page.locator('#out-put')).toContainText('先做 ③')
  })
})

test.describe('探针页复制地址（https，chromium 读真实剪贴板）', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'WebKit 无法授权读剪贴板')
  test('剪贴板拿到原始地址，结果区没有', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://gs.test' })
    await mount(page, 'https://gs.test')
    await page.goto('https://gs.test/api/_probe')
    await doStepThree(page)
    await page.locator('button[data-copy="signed"]').click()
    await expect.poll(() => copyRecords(page)).toBe(1)
    const clip = await page.evaluate(() => navigator.clipboard.readText())
    expect(clip).toMatch(/^https:\/\/cdn\.test\/sign\/probe\/[\w-]{16}\.jpg\?token=SECRETtoken0123$/)
    await expect(page.locator('#out-put')).toContainText('"via": "clipboard"')
    const results = await page.locator('pre').evaluateAll((els) => els.map((e) => e.textContent ?? '').join('\n'))
    expect(results).not.toContain(TOKEN)
    expect(results).not.toMatch(/https:\/\/cdn\.test\/(pub|sign|up)\//)
    await expect(page.locator('#manual-url')).toBeHidden()
  })
})
