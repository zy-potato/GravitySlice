// design-reviewer 一次性探针（M1）。只读访问本地 dev server，不改业务代码。
// 运行：pnpm dev（5173）后 node reviews/tools/design-m1-probe.mjs
import { chromium, webkit } from '@playwright/test'
import fs from 'node:fs'

const BASE = 'http://localhost:5173'
const OUT = 'reviews/design-2026-11-07-m1'
fs.mkdirSync(OUT, { recursive: true })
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

const browser = await chromium.launch()
const wk = await webkit.launch()

// ---------- 1. 首屏 + 广场：四种组合 ----------
for (const [vpName, viewport] of [['m', MOBILE], ['d', DESKTOP]]) {
  for (const scheme of ['light', 'dark']) {
    const ctx = await ctxFor(browser, { viewport, scheme })
    const page = await ctx.newPage()
    await page.goto(BASE + '/')
    await page.waitForTimeout(400)
    await page.screenshot({ path: `${OUT}/welcome-${vpName}-${scheme}.png` })
    if (vpName === 'm' && scheme === 'light') {
      const btn = await page.getByRole('button', { name: '进入' }).boundingBox()
      note('welcome.enterButton.box', btn)
      note('welcome.textLength', (await page.locator('main').innerText()).length)
    }
    const t0 = Date.now()
    await page.getByRole('button', { name: '进入' }).click()
    await page.locator('#plaza-panel li').first().waitFor()
    note(`plaza.firstRow.ms.${vpName}.${scheme}`, Date.now() - t0)
    await page.waitForTimeout(500)
    await page.screenshot({ path: `${OUT}/plaza-granted-${vpName}-${scheme}.png` })
    await page.screenshot({ path: `${OUT}/plaza-granted-${vpName}-${scheme}-full.png`, fullPage: true })
    await ctx.close()
  }
}

// ---------- 2. 定位分支（mobile，webkit 与 chromium 各一） ----------
for (const [bName, b] of [['chromium', browser], ['webkit', wk]]) {
  for (const geo of ['denied', 'unavailable', 'late']) {
    const ctx = await ctxFor(b, { viewport: MOBILE, geo })
    const page = await ctx.newPage()
    const t0 = await enter(page)
    // 胶囊相对「2km」选中项的纵向偏移采样
    const samples = []
    const end = Date.now() + (geo === 'late' ? 5200 : 900)
    while (Date.now() < end) {
      const s = await page.evaluate(() => {
        const g = document.querySelector('[role=radiogroup]')
        const pill = g?.querySelector('span[aria-hidden]')
        const sel = g?.querySelector('[aria-checked=true]')
        const rows = document.querySelectorAll('#plaza-panel li').length
        if (!pill || !sel) return { rows }
        const a = pill.getBoundingClientRect()
        const c = sel.getBoundingClientRect()
        return { rows, dy: Math.round(a.top - c.top), dx: Math.round(a.left - c.left) }
      })
      samples.push([Date.now() - t0, s.rows, s.dy ?? null, s.dx ?? null])
      await page.waitForTimeout(60)
    }
    note(`geo.${geo}.${bName}.samples(ms,rows,dy,dx)`, samples.filter((_, i) => i % 3 === 0))
    await page.screenshot({ path: `${OUT}/geo-${geo}-${bName}-m.png` })
    if (geo === 'late') {
      await page.waitForTimeout(2000)
      await page.screenshot({ path: `${OUT}/geo-late-after-${bName}-m.png` })
      note(`geo.late.${bName}.label`, await page.getByRole('button', { name: /^当前位置/ }).innerText())
    }
    if (bName === 'chromium' && geo === 'denied') {
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.screenshot({ path: `${OUT}/geo-denied-chromium-m-dark.png` })
      await page.emulateMedia({ colorScheme: 'light' })
      await page.getByRole('button', { name: '换个地方' }).click()
      await page.waitForTimeout(500)
      await page.screenshot({ path: `${OUT}/picker-m-light.png` })
      // 用我现在的位置（被拒）→ 叠词路径
      await page.getByRole('button', { name: '用我现在的位置' }).click()
      await page.waitForTimeout(1200)
      note('geo.denied.retryInPicker.notice', await page.locator('[role=status]').allInnerTexts())
    }
    await ctx.close()
  }
}

// ---------- 3. 切片/半径/演示提示条/隐藏演示/空状态（mobile light） ----------
{
  const ctx = await ctxFor(browser, { viewport: MOBILE })
  const page = await ctx.newPage()
  await enter(page)
  await page.locator('#plaza-panel li').first().waitFor()
  // 计数行与半径控件布局
  note('countRow', await page.evaluate(() => {
    const p = document.querySelector('[role=radiogroup]').parentElement
    return { text: p.innerText, h: p.getBoundingClientRect().height }
  }))
  // 第一行可访问名 / ARIA 快照（· 伪元素是否被暴露）
  note('ariaSnapshot.firstRow', await page.locator('#plaza-panel li').first().ariaSnapshot())
  note('innerText.firstRow', await page.locator('#plaza-panel li').first().innerText())
  const axTree = await page.accessibility?.snapshot?.({ root: await page.locator('#plaza-panel li').first().elementHandle() }).catch(() => null)
  note('ax.firstRow', axTree)
  // 卡片元信息
  note('rowHeights', await page.evaluate(() => [...document.querySelectorAll('#plaza-panel li')].slice(0, 6).map((l) => Math.round(l.getBoundingClientRect().height))))
  // 切片切换 → 截图
  await page.getByRole('tab', { name: '篮球' }).click()
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${OUT}/slice-basketball-m.png` })
  // 关闭提示条前后列表顶部 y
  const y0 = await page.locator('#plaza-panel').evaluate((e) => e.getBoundingClientRect().top)
  await page.getByRole('button', { name: '关闭演示模式提示' }).click()
  await page.waitForTimeout(50)
  const y1 = await page.locator('#plaza-panel').evaluate((e) => e.getBoundingClientRect().top)
  note('bannerClose.panelShift', { y0, y1 })
  // 500m
  await page.getByRole('radio', { name: '500m' }).click()
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${OUT}/radius-500m-m.png` })
  // 隐藏演示
  await page.getByRole('switch', { name: '显示演示信号' }).click()
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${OUT}/demo-hidden-empty-m.png`, fullPage: true })
  note('emptyState.text', await page.locator('#plaza-panel').innerText())
  // 半径 5km 后的空状态（演示仍隐藏）
  await page.getByRole('radio', { name: '5km' }).click()
  await page.waitForTimeout(300)
  note('emptyState.5km.text', await page.locator('#plaza-panel').innerText())
  // 滚动后 sticky 切片栏毛玻璃
  await page.getByRole('switch', { name: '显示演示信号' }).click()
  await page.waitForTimeout(300)
  await page.evaluate(() => window.scrollTo(0, 260))
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${OUT}/sticky-scrolled-m.png` })
  await ctx.close()
}

// ---------- 4. simulate=error / loading ----------
for (const sim of ['error', 'loading']) {
  for (const scheme of ['light', 'dark']) {
    const ctx = await ctxFor(browser, { viewport: MOBILE, scheme })
    const page = await ctx.newPage()
    await enter(page, `/?simulate=${sim}`)
    await page.waitForTimeout(900)
    await page.screenshot({ path: `${OUT}/simulate-${sim}-m-${scheme}.png` })
    if (scheme === 'light') note(`simulate.${sim}.panel`, await page.locator('#plaza-panel').innerText())
    if (sim === 'error' && scheme === 'light') {
      note('simulate.error.toasts', await page.locator('[data-sonner-toast]').allInnerTexts())
      note('simulate.error.countRow', await page.locator('[role=radiogroup]').locator('..').innerText())
    }
    await ctx.close()
  }
}

// ---------- 5. 键盘全流程 ----------
{
  const ctx = await ctxFor(browser, { viewport: DESKTOP })
  const page = await ctx.newPage()
  await page.goto(BASE + '/')
  const seq = []
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Tab')
    seq.push(await page.evaluate(() => document.activeElement?.textContent?.trim().slice(0, 20) + ' <' + document.activeElement?.tagName + '>'))
  }
  note('kbd.welcome.tabSeq', seq)
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await page.screenshot({ path: `${OUT}/kbd-welcome-focus-d.png` })
  await page.keyboard.press('Enter')
  await page.locator('#plaza-panel li').first().waitFor()
  await page.waitForTimeout(300)
  note('kbd.afterEnter.active', await page.evaluate(() => document.activeElement?.tagName + ' ' + (document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent?.slice(0, 20))))
  const seq2 = []
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press('Tab')
    const info = await page.evaluate(() => {
      const a = document.activeElement
      const cs = getComputedStyle(a)
      return `${a.tagName}[${a.getAttribute('role') ?? ''}] ${(a.getAttribute('aria-label') || a.textContent || '').trim().slice(0, 18)} ring=${cs.boxShadow !== 'none'}`
    })
    seq2.push(info)
    if (i === 1 || i === 3 || i === 5) await page.screenshot({ path: `${OUT}/kbd-plaza-tab${i + 1}-d.png` })
  }
  note('kbd.plaza.tabSeq', seq2)
  await ctx.close()
}
{
  // 深色下焦点环
  const ctx = await ctxFor(browser, { viewport: MOBILE, scheme: 'dark' })
  const page = await ctx.newPage()
  await enter(page)
  await page.locator('#plaza-panel li').first().waitFor()
  for (let i = 0; i < 3; i++) await page.keyboard.press('Tab')
  await page.screenshot({ path: `${OUT}/kbd-plaza-dark-m.png` })
  await ctx.close()
}

// ---------- 6. reduced motion ----------
{
  const ctx = await ctxFor(browser, { viewport: MOBILE, geo: 'denied', reduced: 'reduce' })
  const page = await ctx.newPage()
  await enter(page)
  await page.locator('#plaza-panel li').first().waitFor()
  note('reduced.skeletonAnim', await page.evaluate(() => getComputedStyle(document.querySelector('button')).transitionDuration))
  const t = Date.now()
  await page.getByRole('radio', { name: '5km' }).click()
  const pill = []
  for (let i = 0; i < 4; i++) {
    pill.push(await page.evaluate(() => document.querySelector('[role=radiogroup] span[aria-hidden]').style.transform))
    await page.waitForTimeout(30)
  }
  note('reduced.pillTransform', { ms: Date.now() - t, pill })
  await ctx.close()
}

// ---------- 7. 对比度实测 ----------
{
  for (const scheme of ['light', 'dark']) {
    const ctx = await ctxFor(browser, { viewport: MOBILE, scheme })
    const page = await ctx.newPage()
    await enter(page)
    await page.locator('#plaza-panel li').first().waitFor()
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
        const bg = bgOf(el)
        out[name] = ratio(over(fg, bg), bg)
      }
      probe('rowMeta(text-secondary on surface)', document.querySelector('#plaza-panel li p.text-xs'))
      probe('countdown', [...document.querySelectorAll('#plaza-panel li span')].find((s) => s.textContent.includes('还剩')))
      probe('demoBadge', [...document.querySelectorAll('#plaza-panel li span')].find((s) => s.textContent === '演示'))
      probe('countRow(text-secondary on bg)', document.querySelector('[role=radiogroup]').parentElement.querySelector('p'))
      probe('radioInactive(on subtle)', document.querySelector('[role=radio][aria-checked=false]'))
      probe('sliceTabInactive(on glass)', document.querySelector('[role=tab][aria-selected=false]'))
      probe('bannerText', document.querySelector('[role=note] p'))
      // 非文本：开关轨道（关）对 surface、徽章描边对 surface、胶囊描边
      const sw = document.querySelector('[role=switch] span[aria-hidden]')
      out['switchTrack(on)'] = ratio(over(parse(getComputedStyle(sw).backgroundColor), bgOf(sw.parentElement)), bgOf(sw.parentElement))
      const badge = [...document.querySelectorAll('#plaza-panel li span')].find((s) => s.textContent === '演示')
      if (badge) out['demoBadgeBorder'] = ratio(over(parse(getComputedStyle(badge).borderTopColor), bgOf(badge)), bgOf(badge))
      const acc = document.querySelector('[role=tab][aria-selected=true] span.bg-accent')
      if (acc) out['sliceIndicator(on glass)'] = ratio(parse(getComputedStyle(acc).backgroundColor), bgOf(acc.parentElement))
      return out
    })
    note(`contrast.${scheme}`, res)
    await ctx.close()
  }
}

// ---------- 8. 长文案 375 下（注入 30 字地标 + 40 字一句话 + 空一句话） ----------
{
  const ctx = await ctxFor(browser, { viewport: MOBILE, geo: 'denied' })
  const page = await ctx.newPage()
  await enter(page)
  await page.locator('#plaza-panel li').first().waitFor()
  await page.evaluate(async () => {
    const mod = await import('/src/data/index.ts')
    const now = Date.now()
    const o = { lat: 31.2304, lng: 121.4737 }
    const mk = (i, placeLabel, note, isDemo, remainMs) => ({
      id: `rv-s-${i}`, visitorId: `rv-v-${i}`, slice: 'fresh-air', lat: o.lat + 0.0005 * i, lng: o.lng,
      placeLabel, note, need: 2, ttlMinutes: 30, isDemo,
      createdAt: new Date(now - 60_000).toISOString(), expiresAt: new Date(now + remainMs).toISOString(),
    })
    mod.store.seed({
      visitors: [0, 1, 2, 3].map((i) => ({ id: `rv-v-${i}`, name: 'R' })),
      signals: [
        mk(0, '上海市黄浦区人民大道两百号人民广场地铁站十四号口旁边那家店', '下班之后想找个人一起去楼下那家新开的咖啡店坐一坐聊聊天顺便晒晒太阳然后各回各家吧', true, 25 * 60_000),
        mk(1, '上海市黄浦区人民大道两百号人民广场地铁站十四号口旁边那家店', '', false, 4 * 60_000),
        mk(2, '楼下', '有人一起绕园区走两圈吗', false, 8_000),
        mk(3, '东门', '透口气', true, 90 * 60_000),
      ],
    })
  })
  await page.getByRole('tab', { name: '篮球' }).click()
  await page.getByRole('tab', { name: '下楼放风' }).click()
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${OUT}/long-text-m.png`, fullPage: true })
  note('longText.rows', await page.evaluate(() => [...document.querySelectorAll('#plaza-panel li')].slice(0, 5).map((l) => l.innerText.replace(/\n/g, ' / '))))
  // 到期淡出：8 秒那条
  const before = await page.locator('#plaza-panel li').count()
  await page.waitForTimeout(9500)
  const after = await page.locator('#plaza-panel li').count()
  note('expiry.rows', { before, after, countText: await page.locator('[role=radiogroup]').locator('..').innerText() })
  await ctx.close()
}

// ---------- 9. 触控区 ----------
{
  const ctx = await ctxFor(browser, { viewport: MOBILE })
  const page = await ctx.newPage()
  await enter(page)
  await page.locator('#plaza-panel li').first().waitFor()
  note('targets<44', await page.evaluate(() =>
    [...document.querySelectorAll('button,a,[role=switch],[role=tab],[role=radio]')]
      .map((e) => [e.getAttribute('aria-label') || e.textContent.trim().slice(0, 12), Math.round(e.getBoundingClientRect().width), Math.round(e.getBoundingClientRect().height)])
      .filter(([, w, h]) => w < 44 || h < 44),
  ))
  await ctx.close()
}

fs.writeFileSync(`${OUT}/probe-log.json`, JSON.stringify(log, null, 2))
await browser.close()
await wk.close()
