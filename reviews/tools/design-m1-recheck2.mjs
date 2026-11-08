// design-reviewer 复核探针 2（M1，2026-11-08）：允许定位时 pending 条的可见时长、webkit 键盘开关抽屉后的焦点、半径焦点环。
// 运行：BASE=http://localhost:5174 node reviews/tools/design-m1-recheck2.mjs
import { chromium, webkit } from '@playwright/test'

const BASE = process.env.BASE ?? 'http://localhost:5173'
const OUT = 'reviews/design-2026-11-07-m1'
const cr = await chromium.launch()
const wk = await webkit.launch()

for (const [bName, b] of [['webkit', wk], ['chromium', cr]]) {
  // 1. 允许定位：pending 条可见多少毫秒（rAF 逐帧采样）
  {
    const ctx = await b.newContext({ viewport: { width: 375, height: 812 } })
    await ctx.grantPermissions(['geolocation'])
    await ctx.setGeolocation({ latitude: 31.23456, longitude: 121.47891 })
    const page = await ctx.newPage()
    await page.goto(BASE + '/')
    await page.evaluate(() => {
      window.__frames = []
      const tick = () => {
        const bar = [...document.querySelectorAll('[role=status]')].find((e) => e.querySelector('p'))
        window.__frames.push([performance.now(), !!bar])
        if (window.__frames.length < 120) requestAnimationFrame(tick)
      }
      document.querySelector('button').addEventListener('click', () => requestAnimationFrame(tick), { once: true })
    })
    await page.getByRole('button', { name: '进入' }).click()
    await page.waitForTimeout(2200)
    const frames = await page.evaluate(() => window.__frames)
    const on = frames.filter(([, v]) => v)
    console.log(`grantedFlash.${bName}`, on.length ? { framesVisible: on.length, ms: Math.round(on.at(-1)[0] - on[0][0]) } : 'never visible')
    await ctx.close()
  }
  // 2. 键盘打开地标抽屉再 Esc，焦点是否回到位置按钮
  {
    const ctx = await b.newContext({ viewport: { width: 375, height: 812 } })
    await ctx.addInitScript(() => {
      Geolocation.prototype.getCurrentPosition = function (_s, e) {
        setTimeout(() => e?.({ code: 1, message: 'd' }), 100)
      }
    })
    const page = await ctx.newPage()
    await page.goto(BASE + '/')
    await page.getByRole('button', { name: '进入' }).click()
    await page.locator('#plaza-panel li').first().waitFor()
    await page.getByRole('button', { name: /^当前位置/ }).focus()
    await page.keyboard.press('Enter')
    await page.waitForTimeout(450)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(450)
    console.log(`kbdDrawerFocusReturn.${bName}`, await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName))
    // 3. 半径焦点环（带外边距截图）
    await page.getByRole('radio', { name: '2km' }).focus()
    await page.keyboard.press('ArrowLeft')
    await page.waitForTimeout(400)
    const box = await page.locator('[role=radiogroup]').boundingBox()
    await page.screenshot({ path: `${OUT}/recheck-radius-focus-ring-${bName}-375-light.png`, clip: { x: box.x - 12, y: box.y - 12, width: box.width + 24, height: box.height + 24 } })
    await ctx.close()
  }
}
await cr.close()
await wk.close()
