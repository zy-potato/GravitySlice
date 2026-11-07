// Reviewer-only probe script (read-only against the app). Run: node reviews/tools/probe.mjs
import { chromium } from '@playwright/test'
import fs from 'node:fs'

const OUT = 'reviews/tools/shots'
fs.mkdirSync(OUT, { recursive: true })
const URL = 'http://localhost:5173/design'

const browser = await chromium.launch()

async function shoot(name, viewport, colorScheme) {
  const ctx = await browser.newContext({ viewport, colorScheme })
  const page = await ctx.newPage()
  await page.goto(URL, { waitUntil: 'networkidle' })
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true })
  await ctx.close()
}

await shoot('rev-mobile-light', { width: 375, height: 812 }, 'light')
await shoot('rev-mobile-dark', { width: 375, height: 812 }, 'dark')
await shoot('rev-desktop-light', { width: 1280, height: 800 }, 'light')
await shoot('rev-desktop-dark', { width: 1280, height: 800 }, 'dark')

// ---- interaction probes (mobile viewport) ----
const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, colorScheme: 'light' })
const page = await ctx.newPage()
await page.goto(URL, { waitUntil: 'networkidle' })

// 1) click-target audit: every button / input / textarea / a
const targets = await page.evaluate(() => {
  const els = [...document.querySelectorAll('button, input, textarea, a, [role="tab"]')]
  return els.map((el) => {
    const r = el.getBoundingClientRect()
    return { tag: el.tagName, text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 24), w: Math.round(r.width), h: Math.round(r.height) }
  }).filter((t) => t.h > 0)
})
const small = targets.filter((t) => t.h < 44 || t.w < 24)
console.log('CLICK_TARGETS<44h:', JSON.stringify(small))

// 2) keyboard: tab through first 12 stops, record focus visibility
const stops = []
for (let i = 0; i < 14; i++) {
  await page.keyboard.press('Tab')
  const info = await page.evaluate(() => {
    const el = document.activeElement
    if (!el || el === document.body) return null
    const cs = getComputedStyle(el)
    return {
      tag: el.tagName,
      text: (el.textContent || el.getAttribute('aria-label') || el.id || '').trim().slice(0, 24),
      outline: cs.outlineStyle + ' ' + cs.outlineWidth + ' ' + cs.outlineColor,
      boxShadow: cs.boxShadow === 'none' ? 'none' : cs.boxShadow.slice(0, 40),
    }
  })
  stops.push(info)
}
console.log('TAB_STOPS:', JSON.stringify(stops, null, 1))

// 3) drawer form: open, go to step 2, inspect input focus styles + validation
await page.getByRole('button', { name: '发起信号（打开抽屉）' }).click()
await page.waitForTimeout(500)
await page.getByRole('button', { name: '下一步' }).click()
await page.waitForTimeout(300)
const ta = page.locator('textarea')
await ta.focus()
const taFocus = await ta.evaluate((el) => {
  const cs = getComputedStyle(el)
  return { outline: cs.outlineStyle + ' ' + cs.outlineWidth, boxShadow: cs.boxShadow }
})
console.log('TEXTAREA_FOCUS:', JSON.stringify(taFocus))
// try publishing with empty landmark
await page.getByRole('button', { name: '下一步' }).click()
await page.waitForTimeout(300)
await page.getByRole('button', { name: '发布信号' }).click()
await page.waitForTimeout(600)
const toastText = await page.evaluate(() => [...document.querySelectorAll('[data-sonner-toast], [role="status"], [aria-live]')].map((n) => n.textContent).join('|'))
console.log('PUBLISH_EMPTY_TOAST:', JSON.stringify(toastText.slice(0, 200)))
await page.screenshot({ path: `${OUT}/rev-drawer-step2.png` })
await page.keyboard.press('Escape')
await page.waitForTimeout(400)

// 4) reduced motion: transition duration on a Button
const ctx2 = await browser.newContext({ viewport: { width: 375, height: 812 }, reducedMotion: 'reduce' })
const page2 = await ctx2.newPage()
await page2.goto(URL, { waitUntil: 'networkidle' })
const rm = await page2.evaluate(() => {
  const btn = document.querySelector('button')
  return getComputedStyle(btn).transitionDuration
})
console.log('REDUCED_MOTION_TRANSITION:', rm)
await ctx2.close()

// 5) font loading check
const fonts = await page.evaluate(() => document.fonts.check('15px "Geist Variable"'))
console.log('GEIST_LOADED:', fonts)

await ctx.close()
await browser.close()
console.log('PROBE_DONE')
