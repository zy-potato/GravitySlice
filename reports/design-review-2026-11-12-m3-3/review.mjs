// M3-3 设计审查走查脚本（独立 chromium.launch，不用 playwright test）
// 用法：node review.mjs <width> <light|dark> [reduce]
import { chromium } from '@playwright/test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const BASE = process.env.BASE ?? 'http://localhost:5174'
const width = Number(process.argv[2] ?? 375)
const scheme = process.argv[3] ?? 'light'
const reduce = process.argv[4] === 'reduce'
const height = width < 768 ? 812 : 800
const dir = path.dirname(fileURLToPath(import.meta.url))
const tag = `${width}-${scheme}${reduce ? '-reduce' : ''}`
const log = (...a) => console.log(`[${tag}]`, ...a)

const browser = await chromium.launch()
async function ctx() {
  const c = await browser.newContext({
    viewport: { width, height },
    colorScheme: scheme,
    reducedMotion: reduce ? 'reduce' : 'no-preference',
    deviceScaleFactor: 2,
    locale: 'zh-CN',
  })
  await c.grantPermissions([])
  const p = await c.newPage()
  p.on('pageerror', (e) => log('PAGEERROR', String(e)))
  p.on('console', (m) => m.type() === 'error' && log('CONSOLE', m.text()))
  return { c, p }
}
const shot = (p, name, full = false) => p.screenshot({ path: path.join(dir, `${tag}-${name}.png`), fullPage: full })
const focusInfo = (p) =>
  p.evaluate(() => {
    const el = document.activeElement
    if (!el || el === document.body) return 'body'
    return `${el.tagName.toLowerCase()} label=${el.getAttribute('aria-label') ?? ''} testid=${el.getAttribute('data-testid') ?? ''} text=${(el.textContent ?? '').slice(0, 30)}`
  })
const box = async (loc) => ((await loc.count()) ? loc.first().boundingBox() : null)

async function enter(p) {
  await p.goto(BASE + '/')
  await p.getByRole('checkbox', { name: '我已年满 18 岁' }).check()
  await p.getByRole('button', { name: '进入' }).click()
  await p.getByRole('heading', { level: 1, name: '附近' }).waitFor()
  await p.waitForTimeout(600)
}

async function toastGeom(p) {
  const t = p.locator('[data-sonner-toast]').first()
  const tb = await box(t)
  const nav = await box(p.getByRole('navigation', { name: '主导航' }))
  const emit = await box(p.getByRole('button', { name: '发起', exact: true }))
  log('toast', JSON.stringify(tb), 'nav', JSON.stringify(nav), 'emit', JSON.stringify(emit))
  const ab = await box(t.locator('[data-button]'))
  log('toast action box', JSON.stringify(ab))
}

// ---------- 流程 A：回应演示信号 ----------
{
  const { c, p } = await ctx()
  await enter(p)
  await shot(p, 'A01-nearby')
  const row = p.locator('#nearby-panel article').filter({ has: p.getByTestId('join-button') }).first()
  const sid = await row.getAttribute('data-signal-id')
  log('signal', sid, await row.innerText())
  const btn = row.getByTestId('join-button')
  await btn.focus()
  const t0 = Date.now()
  await p.keyboard.press('Enter')
  await p.waitForTimeout(150)
  await shot(p, 'A02-waiting')
  log('focus after join', await focusInfo(p))
  // 等「对方同意了」
  const toast = p.locator('[data-sonner-toast]').filter({ hasText: '对方同意了' })
  await toast.waitFor({ timeout: 10000 })
  log('accepted toast after ms', Date.now() - t0)
  const r = p.locator(`article[data-signal-id="${sid}"]`)
  log('row moment', await r.getAttribute('data-moment'), 'row text', (await r.innerText()).replace(/\n/g, ' | '))
  await p.waitForTimeout(220)
  await shot(p, 'A03-accepted-toast')
  await toastGeom(p)
  log('focus at accept', await focusInfo(p))
  const live = await p.evaluate(() =>
    [...document.querySelectorAll('[aria-live]')].map((e) => `${e.tagName}:${e.getAttribute('aria-live')}:${(e.textContent ?? '').slice(0, 40)}`),
  )
  log('live regions', JSON.stringify(live))
  await p.waitForTimeout(2000)
  await shot(p, 'A04-after-moment')
  log('row moment later', await r.getAttribute('data-moment'))
  // 点「去接头」
  await toast.getByRole('button', { name: '去接头' }).click()
  const t1 = Date.now()
  await p.waitForURL(/\/meet\//)
  await p.waitForTimeout(300)
  await shot(p, 'A05-room')
  log('focus in room', await focusInfo(p))
  const header = await p.locator('header').first().innerText().catch(() => '')
  log('room header', header.replace(/\n/g, ' | '))
  // 等开场白
  const msgs = p.locator('[data-testid="meet-message"], [data-testid^="meet-msg"]')
  await p.waitForFunction(() => !document.querySelector('[data-testid="meet-empty"]'), null, { timeout: 8000 }).catch(() => log('opener not arrived'))
  log('opener after ms (since room)', Date.now() - t1)
  await p.waitForTimeout(300)
  await shot(p, 'A06-room-opener')
  // 回一句
  const phrase = p.getByTestId('meet-phrase').first()
  log('phrase', await phrase.innerText())
  await phrase.click()
  const t2 = Date.now()
  const before = await p.locator('main li, [role="log"] > *').count()
  await p.waitForTimeout(400)
  await shot(p, 'A07-room-sent')
  await p.waitForFunction((n) => document.querySelectorAll('main li, [role="log"] > *').length >= n + 2, before, { timeout: 8000 }).catch(() => log('reply not arrived'))
  log('reply after ms', Date.now() - t2)
  await p.waitForTimeout(300)
  await shot(p, 'A08-room-reply')
  log('room body', (await p.locator('main').innerText()).replace(/\n/g, ' | ').slice(0, 600))
  // 返回附近
  await p.getByRole('button', { name: /返回/ }).first().click().catch(async () => p.getByRole('link', { name: /返回/ }).first().click())
  await p.waitForTimeout(500)
  log('url after back', p.url())
  await shot(p, 'A09-back')
  // 消息页
  await p.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: /消息/ }).click()
  await p.waitForTimeout(500)
  await shot(p, 'A10-messages')
  await c.close()
}

// ---------- 流程 B：发起 need=1 ----------
{
  const { c, p } = await ctx()
  await enter(p)
  await p.getByRole('button', { name: '发起', exact: true }).click()
  const d = p.getByRole('dialog')
  await d.getByRole('list', { name: '话题' }).getByRole('button').first().click()
  await d.getByRole('textbox', { name: /^说一句/ }).fill('下楼透口气，有人一起吗')
  await d.getByRole('textbox', { name: /^约在哪/ }).fill('3 号楼大堂')
  await d.getByRole('button', { name: '下一步' }).click()
  await p.waitForTimeout(300)
  await shot(p, 'B01-step3')
  await d.getByRole('button', { name: '发出信号' }).click()
  const t0 = Date.now()
  await p.waitForTimeout(600)
  await shot(p, 'B02-emitted')
  const toast = p.locator('[data-sonner-toast]').filter({ hasText: '想加入你的' })
  await toast.waitFor({ timeout: 25000 })
  log('someone-wants toast after ms', Date.now() - t0, await toast.innerText())
  await p.waitForTimeout(220)
  await shot(p, 'B03-someone-wants')
  await toastGeom(p)
  const moment = await p.locator('[data-testid="responder"][data-moment]').count()
  log('responder rows lit at arrival', moment)
  // 滚到顶部之外再点「去看看」，看滚动与焦点
  await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await p.waitForTimeout(200)
  await toast.getByRole('button', { name: '去看看' }).click()
  await p.waitForTimeout(800)
  log('focus after 去看看', await focusInfo(p))
  await shot(p, 'B04-revealed')
  const responder = p.getByTestId('responder').first()
  log('responder row', (await responder.innerText()).replace(/\n/g, ' | '))
  await responder.getByRole('button', { name: /^同意/ }).click()
  await p.waitForTimeout(250)
  await shot(p, 'B05-agreed')
  log('focus after agree (mouse)', await focusInfo(p))
  log('remaining', await p.getByTestId('remaining').first().innerText())
  log('card', (await p.getByTestId('my-signal').first().innerText()).replace(/\n/g, ' | '))
  await p.waitForTimeout(2000)
  await shot(p, 'B06-agreed-settled')
  // 去接头
  await p.getByTestId('my-signal').first().getByRole('link', { name: /去接头/ }).click()
  await p.waitForURL(/\/meet\//)
  await p.waitForTimeout(3500)
  await shot(p, 'B07-room-from-demo')
  log('room B header', (await p.locator('header').first().innerText()).replace(/\n/g, ' | '))
  await c.close()
}

// ---------- 设计页：人齐了 / 置灰 ----------
{
  const { c, p } = await ctx()
  await p.goto(BASE + '/design')
  await p.waitForTimeout(500)
  const full = p.locator('article').filter({ hasText: '咖啡外带，路上聊两句' }).first()
  await full.scrollIntoViewIfNeeded()
  await p.waitForTimeout(200)
  await shot(p, 'D01-full-row')
  const jb = full.getByTestId('join-button')
  const info = await jb.evaluate((el) => {
    const cs = getComputedStyle(el)
    return { color: cs.color, bg: cs.backgroundColor, opacity: cs.opacity, label: el.getAttribute('aria-label'), dis: el.getAttribute('aria-disabled') }
  })
  log('full join button', JSON.stringify(info))
  await c.close()
}

await browser.close()
