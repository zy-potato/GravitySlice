// design-reviewer 复核探针（M1，2026-11-08）。只读访问本地 dev server，不改业务代码。
// 运行：pnpm exec vite --port 5174 --strictPort 后 BASE=http://localhost:5174 node reviews/tools/design-m1-recheck.mjs
import { chromium, webkit } from '@playwright/test'
import fs from 'node:fs'

const BASE = process.env.BASE ?? 'http://localhost:5173'
const OUT = 'reviews/design-2026-11-07-m1'
const log = []
const note = (k, v) => {
  log.push([k, v])
  console.log(k, typeof v === 'string' ? v : JSON.stringify(v))
}
const MOBILE = { width: 375, height: 812 }
const DESKTOP = { width: 1280, height: 800 }
const PRECISE = { latitude: 31.23456, longitude: 121.47891, accuracy: 30 }

const geoInit = {
  denied: () => {
    Geolocation.prototype.getCurrentPosition = function (_s, e) {
      setTimeout(() => e?.({ code: 1, message: 'denied', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 }), 300)
    }
  },
  unavailable: () => {
    Geolocation.prototype.getCurrentPosition = function (_s, e) {
      setTimeout(() => e?.({ code: 2, message: 'unavailable', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 }), 300)
    }
  },
  late: () => {
    const orig = Geolocation.prototype.getCurrentPosition
    Geolocation.prototype.getCurrentPosition = function (s, e, o) {
      orig.call(this, (p) => setTimeout(() => s(p), 6000), (x) => setTimeout(() => e?.(x), 6000), o)
    }
  },
  hang: () => {
    Geolocation.prototype.getCurrentPosition = function () {}
  },
}

async function ctxFor(browser, { viewport, scheme = 'light', geo = 'granted', reduced = 'no-preference' }) {
  const ctx = await browser.newContext({ viewport, colorScheme: scheme, reducedMotion: reduced, hasTouch: viewport.width < 500 })
  if (geo === 'granted' || geo === 'late') {
    await ctx.grantPermissions(['geolocation'])
    await ctx.setGeolocation(PRECISE)
  }
  if (geo !== 'granted') await ctx.addInitScript(geoInit[geo])
  return ctx
}
async function enter(page, path = '/') {
  await page.goto(BASE + path)
  const t0 = Date.now()
  await page.getByRole('button', { name: '进入' }).click()
  return t0
}
// 胶囊与选中项的相对几何
const pillGeom = () => {
  const g = document.querySelector('[role=radiogroup]')
  const pill = g?.querySelector('span[aria-hidden]')
  const sel = g?.querySelector('[aria-checked=true]')
  const rows = document.querySelectorAll('#plaza-panel li').length
  if (!pill || !sel) return { rows }
  const a = pill.getBoundingClientRect()
  const c = sel.getBoundingClientRect()
  return {
    rows,
    dTop: +(a.top - c.top).toFixed(1),
    dBottom: +(c.bottom - a.bottom).toFixed(1),
    dLeft: +(a.left - c.left).toFixed(1),
    dW: +(a.width - c.width).toFixed(1),
    btnH: Math.round(c.height),
    pillH: Math.round(a.height),
  }
}
// 定位提示条与首条信号的位置
const noticeGeom = () => {
  const bar = [...document.querySelectorAll('[role=status]')].find((e) => e.querySelector('p'))
  const first = document.querySelector('#plaza-panel li')
  const nowrap = bar?.querySelector('span.whitespace-nowrap')
  const lh = nowrap ? parseFloat(getComputedStyle(nowrap).lineHeight) : 0
  return {
    barText: bar?.innerText.replace(/\n/g, ' / ') ?? null,
    barH: bar ? Math.round(bar.getBoundingClientRect().height) : null,
    placeOneLine: nowrap ? nowrap.getClientRects().length === 1 && nowrap.getBoundingClientRect().height <= lh + 1 : null,
    firstRowTop: first ? Math.round(first.getBoundingClientRect().top) : null,
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }
}

const cr = await chromium.launch()
const wk = await webkit.launch()
const BROWSERS = [['webkit', wk], ['chromium', cr]]

// ---------- A-1 对比度 + A-2 命中区 + 胶囊几何（两浏览器，浅/深） ----------
for (const [bName, b] of BROWSERS) {
  for (const scheme of ['light', 'dark']) {
    const viewport = bName === 'webkit' ? MOBILE : DESKTOP
    const ctx = await ctxFor(b, { viewport, scheme })
    const page = await ctx.newPage()
    await enter(page)
    await page.locator('#plaza-panel li').first().waitFor()
    await page.waitForTimeout(500)
    const res = await page.evaluate(() => {
      const parse = (c) => {
        const m = c.match(/[\d.]+/g).map(Number)
        return { r: m[0], g: m[1], b: m[2], a: m[3] ?? 1 }
      }
      const over = (fg, bg) => ({ r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 })
      const lum = ({ r, g, b }) => {
        const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
      }
      const ratio = (a, b) => {
        const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
        return +((x + 0.05) / (y + 0.05)).toFixed(2)
      }
      const bgOf = (el) => {
        const stack = []
        for (let e = el; e; e = e.parentElement) {
          const c = parse(getComputedStyle(e).backgroundColor)
          if (c.a > 0) stack.push(c)
        }
        let base = parse(getComputedStyle(document.body).backgroundColor)
        for (const c of stack.reverse()) base = over(c, base)
        return base
      }
      const out = {}
      const probe = (name, el) => {
        if (!el) return
        const fg = parse(getComputedStyle(el).color)
        out[name] = ratio(over(fg, bgOf(el)), bgOf(el))
      }
      probe('radioInactive(on subtle)', document.querySelector('[role=radio][aria-checked=false]'))
      probe('radioActive(on pill/surface)', document.querySelector('[role=radio][aria-checked=true]'))
      probe('countRow', document.querySelector('[role=radiogroup]').parentElement.querySelector('p'))
      probe('rowMeta', document.querySelector('#plaza-panel li p.text-xs'))
      probe('sliceTabInactive', document.querySelector('[role=tab][aria-selected=false]'))
      probe('bannerText', document.querySelector('[role=note] p'))
      out.textSecondary = getComputedStyle(document.documentElement).getPropertyValue('--text-secondary').trim()
      return out
    })
    note(`A1.contrast.${bName}.${scheme}`, res)
    note(`A2.pill.${bName}.${scheme}`, await page.evaluate(pillGeom))
    note(`A2.targets<44.${bName}.${scheme}`, await page.evaluate(() =>
      [...document.querySelectorAll('button,a,[role=switch],[role=tab],[role=radio]')]
        .map((e) => [e.getAttribute('aria-label') || e.textContent.trim().slice(0, 12), Math.round(e.getBoundingClientRect().width), Math.round(e.getBoundingClientRect().height)])
        .filter(([, w, h]) => w < 44 || h < 44)))
    await page.screenshot({ path: `${OUT}/recheck-plaza-${bName}-${viewport.width}-${scheme}.png` })
    // 键盘焦点环在半径控件上（是否被裁）
    await page.getByRole('radio', { name: '2km' }).focus()
    await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(400)
    note(`A2.afterArrow.${bName}.${scheme}`, await page.evaluate(pillGeom))
    await page.locator('[role=radiogroup]').screenshot({ path: `${OUT}/recheck-radius-focus-${bName}-${scheme}.png` })
    await ctx.close()
  }
}

// ---------- D-1 / F-1：拒绝、不可用、迟到（375，两浏览器；浅色全测、深色截一张） ----------
for (const [bName, b] of BROWSERS) {
  for (const geo of ['denied', 'unavailable', 'late']) {
    const ctx = await ctxFor(b, { viewport: MOBILE, geo })
    const page = await ctx.newPage()
    const t0 = await enter(page)
    const samples = []
    const end = Date.now() + (geo === 'late' ? 6800 : 1200)
    while (Date.now() < end) {
      const s = await page.evaluate(pillGeom)
      samples.push([Date.now() - t0, s.rows, s.dTop ?? null, s.dLeft ?? null])
      await page.waitForTimeout(50)
    }
    const bad = samples.filter(([, , dT, dL]) => dT !== null && (Math.abs(dT - 2) > 0.6 || Math.abs(dL - 0) > 0.6))
    note(`F1.${geo}.${bName}`, { n: samples.length, misaligned: bad.length, firstBad: bad.slice(0, 3) })
    if (geo !== 'late') {
      note(`D1.${geo}.${bName}`, await page.evaluate(noticeGeom))
      await page.screenshot({ path: `${OUT}/recheck-${geo}-${bName}-375-light.png` })
      if (bName === 'webkit') {
        await page.emulateMedia({ colorScheme: 'dark' })
        await page.waitForTimeout(150)
        await page.screenshot({ path: `${OUT}/recheck-${geo}-${bName}-375-dark.png` })
        await page.emulateMedia({ colorScheme: 'light' })
      }
      // 半径切换时胶囊对齐（提示条在场）
      await page.getByRole('radio', { name: '5km' }).click()
      await page.waitForTimeout(450)
      note(`F1.${geo}.${bName}.after5km`, await page.evaluate(pillGeom))
    } else {
      note(`D1.late-after.${bName}`, await page.evaluate(noticeGeom))
      note(`D1.late-after.${bName}.label`, await page.getByRole('button', { name: /^当前位置/ }).innerText())
      await page.screenshot({ path: `${OUT}/recheck-late-after-${bName}-375-light.png` })
    }
    await ctx.close()
  }
}

// ---------- D-2：权限一直挂着（两浏览器 × 两尺寸，浅色；webkit 375 加深色） ----------
for (const [bName, b] of BROWSERS) {
  for (const [vName, viewport] of [['375', MOBILE], ['1280', DESKTOP]]) {
    for (const scheme of bName === 'webkit' && vName === '375' ? ['light', 'dark'] : ['light']) {
      const ctx = await ctxFor(b, { viewport, scheme, geo: 'hang' })
      const page = await ctx.newPage()
      const t0 = await enter(page)
      const timeline = []
      let shot1 = false
      let shot2 = false
      while (Date.now() - t0 < 5600) {
        const g = await page.evaluate(noticeGeom)
        const t = Date.now() - t0
        const last = timeline.at(-1)
        if (!last || last[1] !== g.barText || last[3] !== g.firstRowTop) timeline.push([t, g.barText, g.barH, g.firstRowTop])
        if (!shot1 && t > 1600) {
          await page.screenshot({ path: `${OUT}/recheck-pending-1.6s-${bName}-${vName}-${scheme}.png` })
          shot1 = true
        }
        if (!shot2 && t > 4800) {
          await page.screenshot({ path: `${OUT}/recheck-pending-4.8s-${bName}-${vName}-${scheme}.png` })
          shot2 = true
        }
        await page.waitForTimeout(80)
      }
      note(`D2.timeline.${bName}.${vName}.${scheme}(ms,text,barH,firstRowTop)`, timeline)
      note(`D2.label.${bName}.${vName}`, await page.getByRole('button', { name: /^当前位置/ }).innerText())
      await ctx.close()
    }
  }
}
// 允许定位时 pending 条是否闪一下
for (const [bName, b] of BROWSERS) {
  const ctx = await ctxFor(b, { viewport: MOBILE })
  const page = await ctx.newPage()
  await page.goto(BASE + '/')
  await page.evaluate(() => {
    window.__seen = []
    new MutationObserver(() => {
      const bar = [...document.querySelectorAll('[role=status]')].find((e) => e.querySelector('p'))
      if (bar) window.__seen.push([Math.round(performance.now()), bar.innerText.slice(0, 12)])
    }).observe(document.body, { childList: true, subtree: true })
  })
  await page.getByRole('button', { name: '进入' }).click()
  await page.locator('#plaza-panel li').first().waitFor()
  await page.waitForTimeout(500)
  const seen = await page.evaluate(() => window.__seen)
  note(`D2.grantedFlash.${bName}`, { mutationsWithBar: seen.length, first: seen[0], last: seen.at(-1) })
  note(`D2.grantedFlash.${bName}.barNow`, await page.evaluate(noticeGeom))
  await ctx.close()
}

// ---------- C-1：抽屉与遮罩时长（两浏览器） ----------
for (const [bName, b] of BROWSERS) {
  const ctx = await ctxFor(b, { viewport: MOBILE, geo: 'denied' })
  const page = await ctx.newPage()
  await enter(page)
  await page.locator('#plaza-panel li').first().waitFor()
  await page.getByRole('button', { name: /^当前位置/ }).click()
  await page.waitForTimeout(20)
  const read = () => {
    const d = document.querySelector('[data-vaul-drawer]')
    const o = document.querySelector('[data-vaul-overlay]')
    if (!d) return 'gone'
    const a = getComputedStyle(d)
    const b = o ? getComputedStyle(o) : null
    return {
      state: d.dataset.state,
      drawer: [a.animationName, a.animationDuration, a.animationTimingFunction],
      overlay: b ? [b.animationName, b.animationDuration] : null,
      classes: d.className.includes('animate-') ? 'has animate-*' : 'no animate-*',
    }
  }
  note(`C1.open.${bName}`, await page.evaluate(read))
  // 进场实际完成时间：采样 transform 到稳定
  const t0 = Date.now()
  let settled = null
  let prev = null
  while (Date.now() - t0 < 800) {
    const y = await page.evaluate(() => Math.round(document.querySelector('[data-vaul-drawer]').getBoundingClientRect().top))
    if (y === prev && settled === null) settled = Date.now() - t0
    if (y !== prev) settled = null
    prev = y
    await page.waitForTimeout(16)
  }
  note(`C1.open.settledAfterMs.${bName}`, settled)
  await page.screenshot({ path: `${OUT}/recheck-picker-${bName}-375-light.png` })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(20)
  note(`C1.close.${bName}`, await page.evaluate(read))
  const t1 = Date.now()
  let goneAt = null
  while (Date.now() - t1 < 900) {
    if (!(await page.evaluate(() => !!document.querySelector('[data-vaul-drawer]')))) {
      goneAt = Date.now() - t1
      break
    }
    await page.waitForTimeout(16)
  }
  note(`C1.close.unmountedAfterMs.${bName}`, goneAt)
  note(`C1.focusAfterClose.${bName}`, await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName))
  await ctx.close()
}

// ---------- B-1：从首屏按 Enter 进入后的焦点 ----------
for (const [bName, b] of BROWSERS) {
  const ctx = await ctxFor(b, { viewport: DESKTOP })
  const page = await ctx.newPage()
  await page.goto(BASE + '/')
  await page.getByRole('button', { name: '进入' }).focus()
  await page.keyboard.press('Enter')
  await page.locator('#plaza-panel li').first().waitFor()
  await page.waitForTimeout(200)
  note(`B1.focusAfterEnter.${bName}`, await page.evaluate(() => {
    const a = document.activeElement
    return `${a.tagName} "${a.textContent.trim().slice(0, 10)}" outline=${getComputedStyle(a).outlineStyle}`
  }))
  await page.keyboard.press('Tab')
  note(`B1.nextTab.${bName}`, await page.evaluate(() => document.activeElement.getAttribute('aria-label') || document.activeElement.textContent.trim().slice(0, 12)))
  await page.screenshot({ path: `${OUT}/recheck-kbd-after-enter-${bName}-1280-light.png` })
  await ctx.close()
}
// 回访者（直接进广场）焦点不应被抢
{
  const ctx = await ctxFor(cr, { viewport: DESKTOP })
  const page = await ctx.newPage()
  await enter(page)
  await page.locator('#plaza-panel li').first().waitFor()
  await page.reload()
  await page.locator('#plaza-panel li').first().waitFor()
  note('B1.returningVisitor.focus', await page.evaluate(() => document.activeElement.tagName))
  await ctx.close()
}

// ---------- B-2：可访问树（chromium 真实 AX 树 + Playwright ariaSnapshot；webkit @supports） ----------
for (const [bName, b] of BROWSERS) {
  const ctx = await ctxFor(b, { viewport: MOBILE })
  const page = await ctx.newPage()
  await enter(page)
  await page.locator('#plaza-panel li').first().waitFor()
  note(`B2.supportsAltText.${bName}`, await page.evaluate(() => CSS.supports("content: '·' / ''")))
  note(`B2.pseudoContent.${bName}`, await page.evaluate(() => getComputedStyle(document.querySelector('#plaza-panel li .meta-item'), '::before').content))
  note(`B2.ariaSnapshot.row.${bName}`, await page.locator('#plaza-panel li').first().ariaSnapshot())
  note(`B2.ariaSnapshot.banner.${bName}`, await page.locator('[role=note]').ariaSnapshot())
  if (bName === 'chromium') {
    const cdp = await ctx.newCDPSession(page)
    const { nodes } = await cdp.send('Accessibility.getFullAXTree')
    const texts = nodes
      .filter((n) => !n.ignored && (n.role?.value === 'StaticText' || n.role?.value === 'paragraph' || n.role?.value === 'note'))
      .map((n) => n.name?.value)
      .filter((t) => t && (t.includes('还缺') || t.includes('·') || t.includes('演示模式') || t === '，' || t === '：'))
    note('B2.cdpAX.chromium', texts.slice(0, 20))
  }
  await ctx.close()
}

// ---------- A-3：一句话为空时地标只出现一次 ----------
for (const [bName, b] of BROWSERS) {
  const ctx = await ctxFor(b, { viewport: MOBILE, geo: 'denied' })
  const page = await ctx.newPage()
  await enter(page)
  await page.locator('#plaza-panel li').first().waitFor()
  await page.evaluate(async () => {
    const mod = await import('/src/data/index.ts')
    const now = Date.now()
    const o = { lat: 31.2304, lng: 121.4737 }
    const mk = (i, placeLabel, note, isDemo, remainMs) => ({
      id: `rc-s-${i}`, visitorId: `rc-v-${i}`, slice: 'fresh-air', lat: o.lat + 0.0005 * i, lng: o.lng,
      placeLabel, note, need: 2, ttlMinutes: 30, isDemo,
      createdAt: new Date(now - 60_000).toISOString(), expiresAt: new Date(now + remainMs).toISOString(),
    })
    mod.store.seed({
      visitors: [0, 1, 2].map((i) => ({ id: `rc-v-${i}`, name: 'R' })),
      signals: [
        mk(0, '人民广场地铁站十四号口旁边那家便利店门口', '', false, 25 * 60_000),
        mk(1, '东门', '透口气', true, 40 * 60_000),
        mk(2, '人民广场地铁站十四号口旁边那家便利店门口', '下班之后想找个人一起去楼下那家新开的咖啡店坐一坐聊聊天', false, 4 * 60_000),
      ],
    })
  })
  await page.getByRole('tab', { name: '篮球' }).click()
  await page.getByRole('tab', { name: '下楼放风' }).click()
  await page.waitForTimeout(400)
  const rows = await page.evaluate(() => [...document.querySelectorAll('#plaza-panel li')].slice(0, 4).map((l) => l.innerText.replace(/\n/g, ' / ')))
  note(`A3.rows.${bName}`, rows)
  note(`A3.emptyNoteRow.${bName}.landmarkCount`, rows.map((r) => r.split('人民广场地铁站十四号口').length - 1))
  if (bName === 'webkit') await page.screenshot({ path: `${OUT}/recheck-empty-note-webkit-375-light.png`, fullPage: true })
  await ctx.close()
}

fs.writeFileSync(`${OUT}/recheck-log.json`, JSON.stringify(log, null, 2))
await cr.close()
await wk.close()
