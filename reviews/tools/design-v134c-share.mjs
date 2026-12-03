// design-v1.3-4c：分享卡预览抽屉截图 + 实际导出 PNG（api 模式 dev，游客只读）。
// 长昵称 / 长简介用 route 改写主页接口响应，不写库。
import { chromium, webkit } from '@playwright/test'
import { writeFileSync } from 'node:fs'

const BASE = process.env.BASE ?? 'http://localhost:5199'
const OUT = 'reviews/shots-v1.3-4c'
const CASES = [
  { key: 'profile-avatar', path: '/u/GS99999999', btn: 'profile-qr-btn' },
  { key: 'profile-noavatar', path: '/u/GS00000000', btn: 'profile-qr-btn', patch: (j) => { if (j.visitor) j.visitor.avatarUrl = null; return j } },
  {
    key: 'profile-longname',
    path: '/u/GS00000000',
    btn: 'profile-qr-btn',
    patch: (j) => {
      const v = j.visitor ?? j
      if (j.visitor) { j.visitor.name = '超长昵称测试一二三四五六七八九十甲乙丙'; j.visitor.avatarUrl = null }
      j.bio = '周末常在世纪公园和滨江一带跑步打球，工作日晚上偶尔出来喝杯咖啡，欢迎同城搭子一起约，新手也欢迎，不喝酒不熬夜，准时到。'
      return j
    },
  },
  { key: 'post-cover', path: '/plaza/60b07190-e7b9-5ace-8d4d-b76bb4c9ec1e', btn: 'post-share-card-btn' },
  { key: 'post-text', path: '/plaza/1e9e141c-2965-5751-be92-a7481fff4f6d', btn: 'post-share-card-btn' },
]

async function enter(page) {
  await page.goto(`${BASE}/`)
  await page.getByRole('checkbox', { name: '我已年满 18 岁' }).check()
  await page.getByRole('button', { name: '进入' }).click()
  await page.waitForTimeout(3000)
}

async function openCase(page, c) {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  if (c.patch) {
    await page.route(/\/api\/users\/GS00000000\?/, async (route) => {
      const res = await route.fetch()
      const j = await res.json()
      await route.fulfill({ response: res, json: c.patch(j) })
    })
  }
  await page.goto(`${BASE}${c.path}`)
  await page.getByTestId(c.btn).click({ timeout: 20000 })
  await page.getByTestId('share-card-preview').waitFor()
  await page.waitForTimeout(700)
}

const probe = []
async function run(type, name, viewport, colorScheme, exportPng) {
  const browser = await type.launch()
  const ctx = await browser.newContext({ viewport, colorScheme, deviceScaleFactor: 2, acceptDownloads: true })
  const page = await ctx.newPage()
  await enter(page)
  for (const c of CASES) {
    await openCase(page, c)
    await page.screenshot({ path: `${OUT}/${name}-share-${c.key}.png` })
    const sheet = page.getByTestId('share-card-sheet')
    const metrics = await sheet.evaluate((el) => {
      const pv = el.querySelector('[data-testid=share-card-preview]')
      const close = el.querySelector('[aria-label=关闭分享卡片]')?.getBoundingClientRect()
      return {
        sheetH: Math.round(el.getBoundingClientRect().height),
        previewH: Math.round(pv.getBoundingClientRect().height),
        scroll: pv.parentElement.scrollHeight > pv.parentElement.clientHeight,
        close: close && [Math.round(close.width), Math.round(close.height)],
        overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      }
    })
    probe.push({ name, key: c.key, ...metrics })
    if (exportPng) {
      const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('share-card-save-png').click()])
      await dl.saveAs(`${OUT}/export-${c.key}.png`)
    }
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
  }
  await browser.close()
}

await run(chromium, 'export', { width: 1280, height: 800 }, 'light', true)
await run(webkit, 'm-light', { width: 375, height: 812 }, 'light', false)
await run(webkit, 'm-dark', { width: 375, height: 812 }, 'dark', false)
writeFileSync(`${OUT}/share-probe.json`, JSON.stringify(probe, null, 2))
console.log(JSON.stringify(probe, null, 1))
