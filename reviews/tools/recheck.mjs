// Re-review probe 2026-11-06 (read-only against the app). Run: node reviews/tools/recheck.mjs
import { chromium } from '@playwright/test'
import fs from 'node:fs'

const OUT = 'reviews/tools/shots'
fs.mkdirSync(OUT, { recursive: true })
const URL = 'http://localhost:5173/design'

const browser = await chromium.launch()

function contrast(hex1, hex2) {
  const lum = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    const f = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
  }
  const [a, b] = [lum(hex1), lum(hex2)]
  return ((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2)
}
console.log('CONTRAST light ring #c2410c vs bg #f7f7f5:', contrast('#c2410c', '#f7f7f5'))
console.log('CONTRAST dark  ring #fb8c3c vs bg #0b0b0c:', contrast('#fb8c3c', '#0b0b0c'))
console.log('CONTRAST light ring vs surface #ffffff:', contrast('#c2410c', '#ffffff'))
console.log('CONTRAST dark  ring vs surface #161618:', contrast('#fb8c3c', '#161618'))
console.log('CONTRAST fallback text light #6b6b6b vs #f7f7f5:', contrast('#6b6b6b', '#f7f7f5'))
console.log('CONTRAST fallback text dark #9c9c9c vs #0b0b0c:', contrast('#9c9c9c', '#0b0b0c'))

// ---------- B-3: Tab sequence on /design (inert GroupListItems must be skipped) ----------
async function tabAudit(theme) {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, colorScheme: theme })
  const page = await ctx.newPage()
  await page.goto(URL, { waitUntil: 'networkidle' })
  const stops = []
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press('Tab')
    const info = await page.evaluate(() => {
      const el = document.activeElement
      if (!el || el === document.body || el === document.documentElement) return null
      const cs = getComputedStyle(el)
      return {
        tag: el.tagName,
        text: (el.textContent || el.getAttribute('aria-label') || el.id || '').trim().slice(0, 20),
        boxShadow: cs.boxShadow === 'none' ? 'none' : cs.boxShadow.slice(0, 90),
        outline: cs.outlineStyle,
      }
    })
    if (!info) break
    if (stops.some((s) => s.text === info.text && s.tag === info.tag)) break // wrapped around
    stops.push(info)
  }
  console.log(`TAB_STOPS(${theme}):`, stops.length)
  for (const s of stops) console.log('  ', s.tag, JSON.stringify(s.text), '| ring:', s.boxShadow !== 'none' ? 'YES ' + s.boxShadow.slice(0, 60) : 'NONE', '| outline:', s.outline)
  // inert-row labels that must NOT be tab stops
  const inert = ['底色 bg', '文字 text', '按压反馈', '入场', '搜索半径', '演示模式', '在线状态']
  const polluted = stops.filter((s) => inert.some((label) => s.text.startsWith(label)))
  console.log(`B3_INERT_ROWS_FOCUSED(${theme}):`, polluted.length, JSON.stringify(polluted.map((p) => p.text)))
  // verify inert rows are divs
  const rowTags = await page.evaluate(() => {
    const spans = [...document.querySelectorAll('span')].filter((n) => n.textContent === '底色 bg' || n.textContent === '按压反馈')
    return spans.map((n) => n.parentElement.tagName + ':' + n.parentElement.getAttribute('tabindex'))
  })
  console.log('B3_INERT_ROW_TAGS:', JSON.stringify(rowTags))
  await ctx.close()
}
await tabAudit('light')

// ---------- B-1: focus ring visibility via real Tab, light + dark ----------
async function focusRingCheck(theme) {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, colorScheme: theme })
  const page = await ctx.newPage()
  await page.goto(URL, { waitUntil: 'networkidle' })
  // Tab to a Button (theme toggle / 重播入场) and record ring
  let btnRing = null
  for (let i = 0; i < 15 && !btnRing; i++) {
    await page.keyboard.press('Tab')
    btnRing = await page.evaluate(() => {
      const el = document.activeElement
      if (el?.tagName !== 'BUTTON') return null
      const cs = getComputedStyle(el)
      return { text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 16), boxShadow: cs.boxShadow, outline: cs.outlineStyle + ' ' + cs.outlineWidth }
    })
  }
  console.log(`B1_BUTTON_RING(${theme}):`, JSON.stringify(btnRing))
  // open drawer, tab into slice buttons, then step 1 inputs
  await page.getByRole('button', { name: '发起信号（打开抽屉）' }).click()
  await page.waitForTimeout(500)
  // focus first slice button via Tab inside drawer
  let sliceRing = null
  for (let i = 0; i < 8 && !sliceRing; i++) {
    await page.keyboard.press('Tab')
    sliceRing = await page.evaluate(() => {
      const el = document.activeElement
      if (el?.tagName !== 'BUTTON') return null
      const txt = (el.textContent || '').trim()
      if (!/咖啡|透气|吃饭|运动|拼一杯|下楼/.test(txt)) return null
      const cs = getComputedStyle(el)
      return { text: txt.slice(0, 12), boxShadow: cs.boxShadow.slice(0, 90), outline: cs.outlineStyle }
    })
  }
  console.log(`B1_DRAWER_SLICE_RING(${theme}):`, JSON.stringify(sliceRing))
  await page.screenshot({ path: `${OUT}/recheck-focus-slice-${theme}.png` })
  // step 1: textarea + input focus via keyboard
  await page.getByRole('button', { name: '下一步' }).click()
  await page.waitForTimeout(300)
  await page.keyboard.press('Tab') // drawer focus trap: first focusable inside
  let taRing = null
  for (let i = 0; i < 6 && !taRing; i++) {
    taRing = await page.evaluate(() => {
      const el = document.activeElement
      if (el?.tagName !== 'TEXTAREA') return null
      const cs = getComputedStyle(el)
      return { boxShadow: cs.boxShadow.slice(0, 90), outline: cs.outlineStyle + ' ' + cs.outlineWidth }
    })
    if (!taRing) await page.keyboard.press('Tab')
  }
  console.log(`B1_TEXTAREA_RING(${theme}):`, JSON.stringify(taRing))
  await page.screenshot({ path: `${OUT}/recheck-focus-textarea-${theme}.png` })
  let inputRing = null
  for (let i = 0; i < 12 && !inputRing; i++) {
    await page.keyboard.press('Tab')
    inputRing = await page.evaluate(() => {
      const el = document.activeElement
      if (el?.tagName !== 'INPUT') return null
      const cs = getComputedStyle(el)
      return { id: el.id, boxShadow: cs.boxShadow.slice(0, 90), outline: cs.outlineStyle }
    })
  }
  console.log(`B1_INPUT_RING(${theme}):`, JSON.stringify(inputRing))
  await page.screenshot({ path: `${OUT}/recheck-focus-input-${theme}.png` })
  await ctx.close()
}
await focusRingCheck('light')
await focusRingCheck('dark')

// ---------- B-2: validation flow ----------
{
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, colorScheme: 'light' })
  const page = await ctx.newPage()
  await page.goto(URL, { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: '发起信号（打开抽屉）' }).click()
  await page.waitForTimeout(500)
  await page.getByRole('button', { name: '下一步' }).click() // -> step 1, leave empty
  await page.waitForTimeout(300)
  await page.getByRole('button', { name: '下一步' }).click() // -> step 2
  await page.waitForTimeout(300)
  const pubState = await page.getByRole('button', { name: '发布信号' }).evaluate((el) => ({
    disabled: el.disabled,
    ariaDisabled: el.getAttribute('aria-disabled'),
    opacity: getComputedStyle(el).opacity,
    pointerEvents: getComputedStyle(el).pointerEvents,
  }))
  console.log('B2_PUBLISH_EMPTY_STATE:', JSON.stringify(pubState))
  // attempt click on disabled button (should be inert; dispatch natively to bypass actionability)
  await page.getByRole('button', { name: '发布信号' }).evaluate((el) => el.click())
  await page.waitForTimeout(700)
  const toasts = await page.evaluate(() => [...document.querySelectorAll('[data-sonner-toast]')].map((n) => n.textContent))
  console.log('B2_TOASTS_AFTER_EMPTY_CLICK:', JSON.stringify(toasts))
  const drawerStillOpen = await page.locator('textarea').count() === 0 // step 2 has no textarea; check drawer presence instead
  const hint = await page.evaluate(() => [...document.querySelectorAll('p')].map((n) => n.textContent).find((t) => t && t.includes('都填好才能发布')))
  console.log('B2_INLINE_HINT:', JSON.stringify(hint))
  await page.screenshot({ path: `${OUT}/recheck-b2-disabled.png` })
  // recover: go back to step 1, fill valid data
  await page.getByRole('button', { name: '上一步' }).click() // step2 -> step1
  await page.waitForTimeout(300)
  await page.locator('textarea').fill('下楼买杯咖啡，有人拼单吗')
  await page.locator('#landmark').fill('3 号楼咖啡机旁')
  await page.getByRole('button', { name: '下一步' }).click()
  await page.waitForTimeout(300)
  const pubEnabled = await page.getByRole('button', { name: '发布信号' }).evaluate((el) => ({ disabled: el.disabled }))
  console.log('B2_PUBLISH_FILLED_STATE:', JSON.stringify(pubEnabled))
  const hintGone = await page.evaluate(() => ![...document.querySelectorAll('p')].some((n) => n.textContent && n.textContent.includes('都填好才能发布')))
  console.log('B2_HINT_GONE_WHEN_VALID:', hintGone)
  await page.getByRole('button', { name: '发布信号' }).click()
  await page.waitForTimeout(700)
  const toasts2 = await page.evaluate(() => [...document.querySelectorAll('[data-sonner-toast]')].map((n) => n.textContent))
  console.log('B2_TOASTS_AFTER_VALID_PUBLISH:', JSON.stringify(toasts2))
  await page.screenshot({ path: `${OUT}/recheck-b2-success.png` })
  await ctx.close()
}

// ---------- maxLength / placeholder (D-1) ----------
{
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, colorScheme: 'light' })
  const page = await ctx.newPage()
  await page.goto(URL, { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: '发起信号（打开抽屉）' }).click()
  await page.waitForTimeout(400)
  await page.getByRole('button', { name: '下一步' }).click()
  await page.waitForTimeout(250)
  const d1 = await page.evaluate(() => ({
    textareaMaxLength: document.querySelector('textarea')?.maxLength,
    textareaPlaceholder: document.querySelector('textarea')?.placeholder,
    inputMaxLength: document.querySelector('#landmark')?.maxLength,
    textareaLabel: document.querySelector('textarea')?.getAttribute('aria-label') || (document.querySelector('label[for="message"]') ? 'label[for=message]' : 'NONE'),
  }))
  console.log('D1_LIMITS:', JSON.stringify(d1))
  await ctx.close()
}

// ---------- Low fixes: fallback route contrast + safe-area ----------
{
  for (const theme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, colorScheme: theme })
    const page = await ctx.newPage()
    await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' })
    const st = await page.evaluate(() => {
      const p = document.querySelector('main p')
      const cs = getComputedStyle(p)
      return { color: cs.color, bg: getComputedStyle(document.body).backgroundColor }
    })
    console.log(`LOW_FALLBACK_TEXT(${theme}):`, JSON.stringify(st))
    await ctx.close()
  }
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, colorScheme: 'light' })
  const page = await ctx.newPage()
  await page.goto(URL, { waitUntil: 'networkidle' })
  const pb = await page.evaluate(() => getComputedStyle(document.querySelector('main')).paddingBottom)
  console.log('LOW_SAFEAREA_PB:', pb)
  await ctx.close()
}

// ---------- click target regression ----------
{
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, colorScheme: 'light' })
  const page = await ctx.newPage()
  await page.goto(URL, { waitUntil: 'networkidle' })
  const small = await page.evaluate(() =>
    [...document.querySelectorAll('button, input, textarea, a, [role="tab"]')]
      .map((el) => { const r = el.getBoundingClientRect(); return { tag: el.tagName, text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 16), w: Math.round(r.width), h: Math.round(r.height) } })
      .filter((t) => t.h > 0 && (t.h < 44 || t.w < 24)),
  )
  console.log('CLICK_TARGETS<44h:', JSON.stringify(small))
  await ctx.close()
}

await browser.close()
console.log('RECHECK_DONE')
