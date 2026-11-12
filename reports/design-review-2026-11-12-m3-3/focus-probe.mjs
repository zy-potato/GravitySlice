// 「去看看」之后焦点去向探针：记录 focusin 序列
import { chromium } from '@playwright/test'
const BASE = 'http://localhost:5174'
const b = await chromium.launch()
const p = await (await b.newContext({ viewport: { width: 375, height: 812 } })).newPage()
await p.goto(BASE + '/')
await p.getByRole('checkbox', { name: '我已年满 18 岁' }).check()
await p.getByRole('button', { name: '进入' }).click()
await p.getByRole('heading', { level: 1, name: '附近' }).waitFor()
// 先去「我的」页再等提示：验证跨页「去看看」
await p.getByRole('button', { name: '发起', exact: true }).click()
const d = p.getByRole('dialog')
await d.getByRole('list', { name: '话题' }).getByRole('button').first().click()
await d.getByRole('textbox', { name: /^说一句/ }).fill('下楼透口气')
await d.getByRole('textbox', { name: /^约在哪/ }).fill('3 号楼大堂')
await d.getByRole('button', { name: '下一步' }).click()
await d.getByRole('button', { name: '发出信号' }).click()
await p.waitForTimeout(800)
const mode = process.argv[2] ?? 'same'
if (mode === 'messages') await p.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: /消息/ }).click()
await p.evaluate(() => {
  window.__f = []
  document.addEventListener('focusin', (e) => {
    const t = e.target
    window.__f.push(`${Math.round(performance.now()-(window.__t0||0))}ms ${t.tagName}[${t.getAttribute('aria-label') ?? (t.textContent ?? '').slice(0, 16)}]`)
  })
})
const toast = p.locator('[data-sonner-toast]').filter({ hasText: '想加入你的' })
await toast.waitFor({ timeout: 25000 })
await toast.getByRole('button', { name: '去看看' }).hover()
await p.evaluate(() => { window.__t0 = performance.now() })
await toast.getByRole('button', { name: '去看看' }).click()
await p.waitForTimeout(1500)
console.log(mode, 'url', p.url())
console.log(mode, 'focus sequence', await p.evaluate(() => window.__f.join(' -> ')))
console.log(mode, 'probe', await p.evaluate(() => {
  const cards = [...document.querySelectorAll('[data-testid="my-signal"]')]
  return cards.map((c) => `${c.tagName} sid=${c.getAttribute('data-signal-id')} hasResp=${!!c.querySelector('[data-testid="responders"]')} parentResp=${!!c.closest('[data-testid="responders"]')}`).join(' ; ') + ' | responders: ' + [...document.querySelectorAll('[data-testid="responders"]')].map((r) => `${r.tagName} insideCard=${!!r.closest('[data-testid="my-signal"]')}`).join(',')
}))
console.log(mode, 'lit rows', await p.locator('[data-testid="responder"][data-moment]').count())
await p.screenshot({ path: `375-light-probe-${mode}.png` })
await b.close()
