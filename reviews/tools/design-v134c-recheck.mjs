// design-v1.3-4c 复审：只核对 H-1~H-4（后台数据总览 + 分享卡预览引言块）。api dev 需在 5199。
import { chromium, webkit } from '@playwright/test'

const BASE = process.env.BASE ?? 'http://localhost:5199'
const OUT = 'reviews/shots-v1.3-4c'

async function overview(type, name, viewport, colorScheme) {
  const b = await type.launch()
  const page = await (await b.newContext({ viewport, colorScheme, deviceScaleFactor: 2 })).newPage()
  await page.goto(`${BASE}/admin/`)
  await page.getByTestId('admin-token-input').fill('dev-local-admin-token')
  await page.getByTestId('admin-unlock-submit').click()
  await page.waitForSelector('[data-range="7d"]', { timeout: 15000 })
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${OUT}/recheck-${name}-overview.png`, fullPage: true })
  const sizes = await page.$$eval('[role=radio], [data-testid=admin-overview-refresh]', (els) =>
    els.map((e) => [Math.round(e.getBoundingClientRect().width), Math.round(e.getBoundingClientRect().height), e.tabIndex]),
  )
  const bar = await page.evaluate(() => {
    const r = document.querySelector('svg rect[class*=stroke-text-secondary]')
    return r ? { fill: getComputedStyle(r).fill, stroke: getComputedStyle(r).stroke } : null
  })
  const fonts = await page.evaluate(() =>
    [...new Set([...document.querySelectorAll('[data-testid=admin-overview-page] *')].map((e) => getComputedStyle(e).fontSize))].sort(),
  )
  let keys = null
  if (name === 'd-light') {
    await page.getByTestId('admin-overview-range-7d').focus()
    await page.keyboard.press('ArrowRight')
    await page.waitForSelector('[data-range="30d"]', { timeout: 15000 })
    keys = await page.evaluate(() => ({ focus: document.activeElement?.getAttribute('data-testid'), checked: [...document.querySelectorAll('[role=radio]')].map((x) => x.getAttribute('aria-checked')) }))
    await page.screenshot({ path: `${OUT}/recheck-${name}-overview-30d-key.png`, fullPage: true })
  }
  console.log(name, JSON.stringify({ sizes, bar, fonts, keys }))
  await b.close()
}

async function share(type, name, viewport, colorScheme) {
  const b = await type.launch()
  const page = await (await b.newContext({ viewport, colorScheme, deviceScaleFactor: 2 })).newPage()
  await page.goto(`${BASE}/`)
  await page.getByRole('checkbox', { name: '我已年满 18 岁' }).check()
  await page.getByRole('button', { name: '进入' }).click()
  await page.waitForTimeout(3000)
  const cases = [
    ['post-text', '/plaza/1e9e141c-2965-5751-be92-a7481fff4f6d', 'post-share-card-btn', null],
    ['profile-longname', '/u/GS00000000', 'profile-qr-btn', true],
  ]
  for (const [key, path, btn, patch] of cases) {
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    if (patch) {
      await page.route(/\/api\/users\/GS00000000\?/, async (route) => {
        const res = await route.fetch()
        const j = await res.json()
        if (j.visitor) { j.visitor.name = '超长昵称测试一二三四五六七八九十甲乙丙'; j.visitor.avatarUrl = null }
        j.bio = '周末常在世纪公园和滨江一带跑步打球，工作日晚上偶尔出来喝杯咖啡，欢迎同城搭子一起约，新手也欢迎，不喝酒不熬夜，准时到。'
        await route.fulfill({ response: res, json: j })
      })
    }
    await page.goto(`${BASE}${path}`)
    await page.getByTestId(btn).click({ timeout: 20000 })
    await page.getByTestId('share-card-preview').waitFor()
    await page.waitForTimeout(700)
    await page.screenshot({ path: `${OUT}/recheck-${name}-share-${key}.png` })
    const q = await page.evaluate(() => {
      const p = document.querySelector('[data-testid=share-card-preview] .bg-paper p')
      if (!p) return null
      const pr = p.getBoundingClientRect()
      const box = p.parentElement.getBoundingClientRect()
      return { pH: Math.round(pr.height), boxH: Math.round(box.height), bottomGap: Math.round(box.bottom - pr.bottom), clipped: p.scrollHeight > p.clientHeight }
    })
    console.log(name, key, JSON.stringify(q))
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
  }
  await b.close()
}

await overview(chromium, 'd-light', { width: 1280, height: 800 }, 'light')
await overview(chromium, 'd-dark', { width: 1280, height: 800 }, 'dark')
await overview(webkit, 'm-light', { width: 375, height: 812 }, 'light')
await share(webkit, 'm-light', { width: 375, height: 812 }, 'light')
await share(webkit, 'm-dark', { width: 375, height: 812 }, 'dark')
