// design-reviewer 一次性探针（M1 第二轮）：权限挂起期、进入瞬间、横向滚动、轮询重渲染。
// 运行：pnpm dev（5173）后 node reviews/tools/design-m1-probe2.mjs
import { chromium } from '@playwright/test'

const BASE = 'http://localhost:5173'
const OUT = 'reviews/design-2026-11-07-m1'
const browser = await chromium.launch()

// 权限挂起：getCurrentPosition 永不回调（用户没理会弹窗）
for (const [name, viewport] of [['m', { width: 375, height: 812 }], ['d', { width: 1280, height: 800 }]]) {
  const ctx = await browser.newContext({ viewport })
  await ctx.addInitScript(() => {
    Geolocation.prototype.getCurrentPosition = function () {}
  })
  const page = await ctx.newPage()
  await page.goto(BASE + '/')
  await page.getByRole('button', { name: '进入' }).click()
  await page.waitForTimeout(60)
  await page.screenshot({ path: `${OUT}/pending-60ms-${name}.png` })
  await page.waitForTimeout(2000)
  await page.screenshot({ path: `${OUT}/pending-2s-${name}.png` })
  console.log(name, 'pending 2s label:', await page.getByRole('button', { name: /^当前位置/ }).innerText())
  await page.waitForTimeout(2600)
  await page.screenshot({ path: `${OUT}/pending-4.6s-${name}.png` })
  console.log(name, 'scrollWidth', await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]))
  await ctx.close()
}

// 进入后焦点 + 轮询时列表是否整体重挂（闪烁）
{
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 } })
  await ctx.grantPermissions(['geolocation'])
  await ctx.setGeolocation({ latitude: 31.23456, longitude: 121.47891 })
  const page = await ctx.newPage()
  await page.goto(BASE + '/')
  await page.getByRole('button', { name: '进入' }).focus()
  await page.keyboard.press('Enter')
  await page.locator('#plaza-panel li').first().waitFor()
  console.log('focus after Enter:', await page.evaluate(() => document.activeElement === document.body ? 'body' : document.activeElement.outerHTML.slice(0, 80)))
  // 标记第一行 DOM 节点，跨过一次 15s 轮询看是否被替换
  await page.evaluate(() => {
    document.querySelector('#plaza-panel li').dataset.mark = '1'
    window.__opacityDips = 0
    const wrap = document.querySelector('#plaza-panel > div')
    const obs = new MutationObserver(() => {
      const w = document.querySelector('#plaza-panel > div')
      if (w && parseFloat(getComputedStyle(w).opacity) < 1) window.__opacityDips++
    })
    obs.observe(document.querySelector('#plaza-panel'), { childList: true, subtree: true, attributes: true })
    void wrap
  })
  await page.waitForTimeout(16000)
  console.log('after poll: first row same node =', await page.evaluate(() => document.querySelector('#plaza-panel li')?.dataset.mark === '1'), 'opacity dips', await page.evaluate(() => window.__opacityDips))
  // 读屏：定位按钮/开关/半径的可访问名
  console.log(await page.locator('body').ariaSnapshot())
  await ctx.close()
}
await browser.close()
